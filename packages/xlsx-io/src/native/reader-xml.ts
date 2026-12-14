import { XMLParser } from "fast-xml-parser";
import { strFromU8, unzipSync } from "fflate/browser";
import type { ArchiveEntries } from "../ooxml-package.js";
import { attr, child, nodes, parseXml, type XmlNode } from "../pivot-xml.js";

const NUMERIC_WHITESPACE_ENTITY = /&#(?:0*(?:9|10|13)|x0*(?:9|a|d));/i;

const xmlParserWithEntities = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseAttributeValue: false,
  parseTagValue: false,
  trimValues: false,
  htmlEntities: true,
});

const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const MAX_ENTRIES = 10_000;
const MAX_PART_BYTES = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES = 256 * 1024 * 1024;

type Utf8Decoder = { decode(bytes: Uint8Array): string };
let cachedUtf8Decoder: Utf8Decoder | null | undefined;

function decodeUtf8Strict(bytes: Uint8Array): string {
  if (cachedUtf8Decoder === undefined) {
    const Decoder = (
      globalThis as unknown as {
        TextDecoder?: new (encoding: string, options: { fatal: boolean }) => Utf8Decoder;
      }
    ).TextDecoder;
    cachedUtf8Decoder = Decoder ? new Decoder("utf-8", { fatal: true }) : null;
  }
  return cachedUtf8Decoder ? cachedUtf8Decoder.decode(bytes) : strFromU8(bytes);
}

function isUnsafeArchiveEntryPath(name: string): boolean {
  return (
    !name ||
    name.startsWith("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    name.split("/").includes("..")
  );
}

/** Validates already-extracted archive entries and parses XML/relationship parts into caches. */
export function validateArchiveEntriesWithXmlCache(
  entries: ArchiveEntries,
  preDecodedTexts?: ReadonlyMap<string, string>,
): {
  entries: ArchiveEntries;
  xmlCache: Map<string, XmlNode>;
  textCache: Map<string, string>;
} {
  const xmlCache = new Map<string, XmlNode>();
  const textCache = new Map<string, string>();
  let count = 0;
  let total = 0;
  for (const [name, data] of Object.entries(entries)) {
    if (
      isUnsafeArchiveEntryPath(name) ||
      ++count > MAX_ENTRIES ||
      !(data instanceof Uint8Array) ||
      data.byteLength > MAX_PART_BYTES ||
      (total += data.byteLength) > MAX_TOTAL_BYTES
    )
      throw new Error("Invalid or oversized XLSX archive part.");
    if (/\.(?:xml|rels)$/i.test(name)) {
      const { xml: parsedXml, text } = readXmlWithText(data, preDecodedTexts?.get(name));
      xmlCache.set(name, parsedXml);
      textCache.set(name, text);
      if (/\.rels$/i.test(name)) {
        for (const relationship of nodes(child(parsedXml, "Relationships").Relationship)) {
          if (
            attr(relationship, "TargetMode").toLowerCase() === "external" &&
            !attr(relationship, "Type").endsWith("/hyperlink")
          )
            throw new Error("External XLSX content is not supported.");
        }
      }
    }
  }
  return { entries, xmlCache, textCache };
}

/** The public import path additionally verifies actual deflate sizes in ZIP preflight. */
export function readArchiveWithXmlCache(bytes: Uint8Array): {
  entries: Record<string, Uint8Array>;
  xmlCache: Map<string, XmlNode>;
  textCache: Map<string, string>;
} {
  if (bytes.byteLength < 22 || bytes.byteLength > MAX_ARCHIVE_BYTES)
    throw new Error("The XLSX archive exceeds the supported size.");
  const sizes = new Map<string, number>();
  let total = 0;
  const entries = unzipSync(bytes, {
    filter: (file) => {
      if (
        isUnsafeArchiveEntryPath(file.name) ||
        sizes.has(file.name) ||
        sizes.size >= MAX_ENTRIES ||
        file.originalSize > MAX_PART_BYTES ||
        (total += file.originalSize) > MAX_TOTAL_BYTES
      )
        throw new Error("Invalid or oversized XLSX archive part.");
      sizes.set(file.name, file.originalSize);
      return true;
    },
  });
  for (const [name, data] of Object.entries(entries)) {
    if (data.byteLength !== sizes.get(name)) throw new Error("Invalid XLSX archive part size.");
  }
  return validateArchiveEntriesWithXmlCache(entries);
}

/** The public import path additionally verifies actual deflate sizes in ZIP preflight. */
export function readArchive(bytes: Uint8Array): Record<string, Uint8Array> {
  return readArchiveWithXmlCache(bytes).entries;
}

export function readXmlWithText(
  bytes: Uint8Array | undefined,
  decodedText?: string,
): { xml: XmlNode; text: string } {
  if (!bytes) throw new Error("Missing XLSX XML part.");
  if (bytes.byteLength > MAX_PART_BYTES) throw new Error("Oversized XLSX XML part.");
  const source = decodedText ?? decodeUtf8Strict(bytes);
  if (
    // eslint-disable-next-line no-control-regex -- XML 1.0 forbids these literal control bytes.
    /[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(source) ||
    /^\s*<\?xml\s+[^>]*encoding\s*=\s*(["'])(?!utf-?8\1)[^"']+\1/i.test(source) ||
    /&(?!(?:#x[0-9a-f]+|#\d+|amp|apos|gt|lt|quot);)/i.test(source)
  )
    throw new Error("Unsupported XLSX XML encoding.");
  for (const match of source.matchAll(/&#(x[0-9a-f]+|\d+);/gi)) {
    const token = match[1]!;
    const point = Number.parseInt(
      token.startsWith("x") ? token.slice(1) : token,
      token.startsWith("x") ? 16 : 10,
    );
    if (
      !(
        point === 9 ||
        point === 10 ||
        point === 13 ||
        (point >= 0x20 && point <= 0xd7ff) ||
        (point >= 0xe000 && point <= 0xfffd) ||
        (point >= 0x10000 && point <= 0x10ffff)
      )
    )
      throw new Error("Invalid XLSX XML character reference.");
  }
  let depth = 0;
  for (const token of source.matchAll(
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/?([a-z_][\w.:-]*)\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi,
  )) {
    if (!token[1]) continue;
    if (token[0].startsWith("</")) depth--;
    else if (!token[0].endsWith("/>")) depth++;
    if (depth > 128) throw new Error("The XLSX XML nesting limit was exceeded.");
  }
  const parsed = parseXml(source);
  return {
    xml: NUMERIC_WHITESPACE_ENTITY.test(source)
      ? (xmlParserWithEntities.parse(source) as XmlNode)
      : parsed,
    text: source,
  };
}

export function readXml(bytes: Uint8Array | undefined): XmlNode {
  return readXmlWithText(bytes).xml;
}

export function textValue(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (value && typeof value === "object") return textValue((value as XmlNode)["#text"]);
  return "";
}

/** Single pass also preserves literal escaped strings such as _x005F_x0041_. */
export function decodeSpreadsheetText(value: string): string {
  return value.replace(/_x([0-9a-f]{4})_/gi, (_, digits: string) =>
    String.fromCharCode(Number.parseInt(digits, 16)),
  );
}

export type RawRichTextSegment = {
  start: number;
  end: number;
  rPr: XmlNode[];
};

export function extractRichTextSegments(value: unknown): {
  text: string;
  segments: RawRichTextSegment[];
} {
  const node = value && typeof value === "object" ? (value as XmlNode) : {};
  const runs = Array.isArray(node.r) ? node.r : node.r === undefined ? [] : [node.r];
  if (!runs.length) {
    return { text: decodeSpreadsheetText(textValue(node.t)), segments: [] };
  }
  let text = "";
  const segments: RawRichTextSegment[] = [];
  for (const rawRun of runs) {
    const run = rawRun && typeof rawRun === "object" ? (rawRun as XmlNode) : {};
    const runText = decodeSpreadsheetText(textValue(run.t));
    const start = text.length;
    text += runText;
    const end = text.length;
    const rPr = elements(run.rPr);
    if (rPr.length) segments.push({ start, end, rPr });
  }
  return { text, segments };
}

export function richText(value: unknown): string {
  return extractRichTextSegments(value).text;
}

/** OOXML indexed tables must retain empty elements, including <font/> and <xf/>. */
export function elements(value: unknown): XmlNode[] {
  if (value === undefined || value === null) return [];
  return (Array.isArray(value) ? value : [value]).map((node) =>
    node && typeof node === "object" ? (node as XmlNode) : {},
  );
}
