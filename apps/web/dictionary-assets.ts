import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const dictionaryNames = ["dictionary-en", "dictionary-en-gb"] as const;
type DictionaryName = (typeof dictionaryNames)[number];
type DictionaryExtension = "aff" | "dic";
type DictionaryPart = string | [start: number, end: number];

const regionalId = "virtual:sheetcraft/dictionary-en-gb";
const resolvedRegionalId = "\0" + regionalId;

function dictionaryFile(name: DictionaryName, extension: DictionaryExtension): string {
  return fileURLToPath(new URL(`./node_modules/${name}/index.${extension}`, import.meta.url));
}

// Load Hunspell data as browser assets; package entrypoints use node:fs.
export const dictionaryAliases = dictionaryNames.flatMap((name) =>
  (["aff", "dic"] as const).map((extension) => ({
    find: new RegExp(`^${name}/index\\.${extension}(?=\\?|$)`),
    replacement: dictionaryFile(name, extension),
  })),
);

function regionalDictionaryParts(base: string, regional: string): readonly DictionaryPart[] {
  // Retain line endings and Hunspell flags. Adjacent ranges collapse to one slice.
  const lines = /[^\n]*\n|[^\n]+$/g;
  const offsets = new Map<string, [number, number]>();
  for (const line of base.matchAll(lines)) {
    offsets.set(line[0], [line.index, line.index + line[0].length]);
  }
  const parts: DictionaryPart[] = [];
  for (const line of regional.matchAll(lines)) {
    const range = offsets.get(line[0]);
    const previous = parts.at(-1);
    if (range) {
      if (Array.isArray(previous) && previous[1] === range[0]) previous[1] = range[1];
      else parts.push([...range]);
    } else if (typeof previous === "string") {
      parts[parts.length - 1] = previous + line[0];
    } else {
      parts.push(line[0]);
    }
  }
  return parts;
}

/** Emits the exact British Hunspell files using shared slices of the American dictionary. */
export function regionalDictionaryAssets({ includeLicenses = false } = {}): Plugin {
  return {
    name: "sheetcraft-regional-dictionary",
    resolveId(id) {
      if (id === regionalId) return resolvedRegionalId;
    },
    load(id) {
      if (id !== resolvedRegionalId) return;
      const read = (name: DictionaryName, extension: DictionaryExtension) => {
        const file = dictionaryFile(name, extension);
        this.addWatchFile(file);
        return readFileSync(file, "utf8");
      };
      const parts = regionalDictionaryParts(
        read("dictionary-en", "dic"),
        read("dictionary-en-gb", "dic"),
      );
      const regionalAffix = read("dictionary-en-gb", "aff");
      const sharedAffix = read("dictionary-en", "aff") === regionalAffix;
      return `
        import base from "dictionary-en/index.dic?raw";
        ${sharedAffix ? 'import aff from "dictionary-en/index.aff?raw";' : `const aff = ${JSON.stringify(regionalAffix)};`}
        const parts = ${JSON.stringify(parts)};
        const dic = parts.map((part) => typeof part === "string" ? part : base.slice(part[0], part[1])).join("");
        export default { aff, dic };
      `;
    },
    generateBundle() {
      if (!includeLicenses) return;
      for (const name of dictionaryNames) {
        this.emitFile({
          type: "asset",
          fileName: `third-party/dictionaries/${name}-LICENSE.txt`,
          source: readFileSync(new URL(`./node_modules/${name}/license`, import.meta.url)),
        });
      }
    },
  };
}
