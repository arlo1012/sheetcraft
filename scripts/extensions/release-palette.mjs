import { createOfficePaletteRelease } from "./office-palette.mjs";
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    version: { type: "string" },
    "palette-version": { type: "string", default: "2" },
    "build-dir": { type: "string" },
  },
});
const format = values["palette-version"];
if (format !== "1" && format !== "2") throw new Error("Invalid palette version");
const { release, data } = createOfficePaletteRelease(Number(format), values.version);
const { entry } = release;

const defaultBuildDir = fileURLToPath(new URL("../../apps/web/dist", import.meta.url));
const directory = resolve(values["build-dir"] ?? defaultBuildDir, "extensions/office-palette");
await mkdir(directory, { recursive: true });

async function publish(name, content) {
  const temporary = resolve(directory, `.${name}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, content, { flag: "wx" });
    await rename(temporary, resolve(directory, name));
  } finally {
    await rm(temporary, { force: true });
  }
}

await publish(entry, data);
await publish("release.json", JSON.stringify(release, null, 2) + "\n");
console.log("Published", entry, "in", directory);
