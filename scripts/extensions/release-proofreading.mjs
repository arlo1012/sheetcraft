// A site operator can publish a new reviewed algorithm without rebuilding the app.
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build } from "vite";

const { values } = parseArgs({
  options: {
    version: { type: "string", default: "1.0.0" },
    "build-dir": { type: "string" },
  },
});
if (!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(values.version)) throw new Error("Invalid version");
const root = fileURLToPath(new URL("../../apps/web", import.meta.url));
const directory = resolve(values["build-dir"] ?? resolve(root, "dist"), "extensions/proofreading");
const output = await build({
  root,
  configFile: false,
  envDir: false,
  build: {
    write: false,
    target: "es2022",
    lib: {
      formats: ["iife"],
      name: "SheetcraftProofreading",
      entry: resolve(root, "src/modules/text-proofreading/proofreading.worker.ts"),
    },
  },
});
const chunks = (Array.isArray(output) ? output : [output]).flatMap((bundle) => bundle.output);
if (chunks.length !== 1 || chunks[0].type !== "chunk") throw new Error("Expected one worker");
const code = chunks[0].code;
const sha256 = createHash("sha256").update(code).digest("hex");
const entry = `proofreading-${values.version}-${sha256.slice(0, 12)}.js`;
const release = {
  id: "sheetcraft.proofreading",
  version: values.version,
  apiVersion: 1,
  dictionaryVersion: 3,
  permissions: ["review.text", "review.dictionary"],
  dependencies: [],
  entry,
  sha256,
};
await mkdir(directory, { recursive: true });
await writeFile(resolve(directory, entry), code);
await writeFile(resolve(directory, "release.json"), JSON.stringify(release, null, 2) + "\n");
console.log("Published", entry, "in", directory);
