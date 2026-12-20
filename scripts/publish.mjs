import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MetadataStore } from "../.hosty-publisher/scripts/releases/metadata.mjs";
import { publishApps } from "../.hosty-publisher/scripts/releases/publish.mjs";
import { createReleaseStore } from "./release-store.mjs";

const root = process.cwd();
const plan = JSON.parse(readFileSync("release-plan/release-plan.json", "utf8"));
const store = createReleaseStore(MetadataStore, root, plan.config.metadataBranch);
await publishApps({ root, plan, artifacts: resolve("release-artifacts"), store });
