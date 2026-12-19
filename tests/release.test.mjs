import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const manifest = JSON.parse(read("manifest.json"));
const publisher = JSON.parse(read("distribution/release-publisher.json"));
const entry = JSON.parse(read("distribution/marketplace/haas.mockups/entry.json"));
const service = manifest.services.find((item) => item.key === "web");

test("the default Hosty runtime uses the release image and the existing library", () => {
  const { docker, dev } = service.runtimes;
  assert.equal(manifest.defaultRuntime, "docker");
  assert.deepEqual(manifest.runtimeProfiles.filter((p) => p.default).map((p) => p.key), ["docker"]);
  assert.equal(manifest.runtimeProfiles.find((p) => p.key === "dev").development, true);
  assert.equal(docker.image.tag, manifest.version);
  for (const key of ["setup", "command", "sourceMount", "build"]) assert.ok(!(key in docker));
  assert.deepEqual(docker.ports, dev.ports);
  for (const runtime of ["docker", "dev"]) {
    assert.ok(manifest.data.targets.some((target) => target.runtime === runtime &&
      target.service === service.key && target.containerPath === "/app/data" &&
      target.environment === "HOSTY_APP_DATA_DIR"));
  }
  assert.equal(JSON.parse(read("package.json")).version, manifest.version);
  assert.equal(JSON.parse(read("package-lock.json")).packages[""].version, manifest.version);
  assert.equal(read("Cargo.toml").match(/^version = "(.+)"$/m)[1], manifest.version);
  assert.equal(read("Cargo.lock").match(/name = "mockups"\r?\nversion = "(.+)"/)[1], manifest.version);
});

test("publisher covers the service, platforms and bases used by the Dockerfile", () => {
  const image = publisher.images.find((i) => i.appId === manifest.id && i.services.includes(service.key));
  assert.equal(image.repository, service.runtimes.docker.image.repository);
  assert.deepEqual(image.platforms.toSorted(), ["linux/amd64", "linux/arm64"]);
  const dockerfile = read(image.dockerfile);
  for (const [, arg] of dockerfile.matchAll(/^FROM \$\{(\w+)\}/gm)) {
    const { repository, tag } = image.resolveBases[arg];
    assert.ok(dockerfile.split(/\r?\n/).includes("ARG " + arg + "=" + repository + ":" + tag));
  }
  const app = publisher.apps.find((item) => item.id === manifest.id);
  assert.ok(app.profiles.includes(manifest.defaultRuntime));
  assert.equal(app.manifest, "manifest.json");
  assert.equal(publisher.sourceBranch, manifest.source.branch);
});

test("the Marketplace submission leads to the app feed and all advertised assets exist", () => {
  assert.equal(entry.id, manifest.id);
  assert.equal(entry.name, manifest.name);
  assert.equal(entry.license, JSON.parse(read("package.json")).license);
  const repo = new URL(manifest.source.repository).pathname.replace(/\.git$/, "");
  assert.equal(entry.feedsUrl, "https://raw.githubusercontent.com" + repo + "/" +
    publisher.metadataBranch + "/apps/" + entry.id + "/feeds.json");
  assert.equal(publisher.feeds.filter((f) => f.default && f.policy === "validated-source").length, 1);
  const metadata = manifest.catalogMetadata;
  assert.equal(entry.category, metadata.category);
  assert.equal(entry.display.summary, metadata.summary);
  assert.equal(manifest.ui.navigation[0].iconAsset, metadata.icon);
  assert.match(read(metadata.icon), /<svg\b/);
  assert.match(read(metadata.descriptionFile), /^# Mockups/);
  for (const path of metadata.screenshots) {
    const png = readFileSync(new URL("../" + path, import.meta.url));
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.ok(png.readUInt32BE(16) >= 320 && png.readUInt32BE(20) >= 480);
  }
  for (const skill of manifest.agent.skills) assert.ok(read(skill.path + "/SKILL.md").startsWith("---"));
});
