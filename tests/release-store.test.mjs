import assert from "node:assert/strict";
import test from "node:test";
import { createReleaseStore } from "../scripts/release-store.mjs";

const digest = "a".repeat(64);
const prefix = `apps/haas.mockups/releases/${digest}/`;
const receipt = `artifacts/images/mockups/${digest}/${digest}.json`;
const file = { immutable: true, value: "bytes" };
const release = {
  [receipt]: file,
  [prefix + "manifest.json"]: file,
  [prefix + "release.json"]: file,
  [prefix + "skills/mockups/SKILL.md"]: file,
  [prefix + "skills/mockups/agents/openai.yaml"]: file,
  [prefix + "assets/icon.svg"]: file,
  [prefix + "assets/viewer.png"]: { immutable: true, value: Buffer.from([1, 2, 3]) },
};

function fixture() {
  const writes = new Map();
  class Store {
    constructor(root, branch) {
      this.branch = branch;
    }

    async update(message, changesForHead) {
      const changes = await changesForHead("head");
      if (this.branch === "app-packages" && writes.size === 0) throw new Error("Missing metadata");
      writes.set(this.branch, changes);
      return this.branch + "-sha";
    }
  }
  return { writes, store: createReleaseStore(Store, ".", "app-releases") };
}

test("the manifest SHA points to install files without long registry receipt paths", async () => {
  const { store, writes } = fixture();
  const sha = await store.update("retain", () => release);
  assert.equal(sha, "app-packages-sha");
  assert.deepEqual(writes.get("app-releases"), release);
  const expected = { ...release };
  delete expected[receipt];
  assert.deepEqual(writes.get("app-packages"), expected);
  assert.ok(119 + receipt.length >= 260);
  assert.ok(Object.keys(expected).every((path) => 119 + path.length < 260));
});

test("feed and candidate updates stay on the original branch", async () => {
  const { store, writes } = fixture();
  const changes = { "apps/haas.mockups/feeds.json": { value: "feed" } };
  assert.equal(await store.update("promote", async () => changes), "app-releases-sha");
  assert.deepEqual([...writes], [["app-releases", changes]]);
  assert.equal(await store.update("retry", () => ({})), "app-releases-sha");
});

test("invalid install trees stop publication", async () => {
  const { store, writes } = fixture();
  const missing = { ...release };
  delete missing[prefix + "skills/mockups/SKILL.md"];
  await assert.rejects(store.update("retain", () => missing), /Incomplete/);
  const tooLong = { ...release, [prefix + digest]: file };
  await assert.rejects(store.update("retain", () => tooLong), /oversized/);
  assert.equal(writes.size, 0);
});
