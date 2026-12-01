import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate/browser";
import {
  attr,
  child,
  nodes,
  parseXml,
  relationshipPath,
  resolvePart,
  type XmlNode,
} from "./pivot-xml.js";
import { readArchiveWithXmlCache, readXml } from "./native/reader-xml.js";

export type ArchiveEntries = Record<string, Uint8Array>;
export type WorksheetPart = Readonly<{ path: string; xml: string }>;
export type PackageRelationship = Readonly<{ target: string; type: string }>;

const NAMED_XML_ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: '"',
};

/** Single-pass XML character and predefined entity decoder. */
export function decodeXmlEntities(value: string): string {
  if (!value.includes("&")) return value;
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|apos|gt|lt|quot);/gi, (entity, token: string) => {
    const normalized = token.toLowerCase();
    const named = NAMED_XML_ENTITIES[normalized];
    if (named !== undefined) return named;
    const codePoint = normalized.startsWith("#x")
      ? Number.parseInt(normalized.slice(2), 16)
      : Number.parseInt(normalized.slice(1), 10);
    return Number.isSafeInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
      ? String.fromCodePoint(codePoint)
      : entity;
  });
}

/**
 * Single-unzip OOXML archive facade with lazy text, XML, relationship, and
 * worksheet-target caches shared across all decode sub-readers.
 */
export class OoxmlPackage {
  readonly entries: ArchiveEntries;
  private readonly textCache = new Map<string, string>();
  private readonly xmlCache: Map<string, XmlNode>;
  private readonly relsCache = new Map<string, ReadonlyMap<string, PackageRelationship>>();
  private cachedWorksheetTargets?: readonly string[];
  private cachedWorksheetParts?: readonly WorksheetPart[];

  constructor(entries: ArchiveEntries, xmlCache?: Map<string, XmlNode>) {
    this.entries = entries;
    this.xmlCache = xmlCache ?? new Map<string, XmlNode>();
  }

  static fromBytes(bytes: Uint8Array): OoxmlPackage {
    return new OoxmlPackage(unzipSync(bytes));
  }

  static fromValidatedBytes(bytes: Uint8Array): OoxmlPackage {
    const { entries, xmlCache } = readArchiveWithXmlCache(bytes);
    return new OoxmlPackage(entries, xmlCache);
  }

  static fromEntries(entries: ArchiveEntries): OoxmlPackage {
    return new OoxmlPackage(entries);
  }

  static resolve(source: OoxmlPackage | ArchiveEntries | Uint8Array): OoxmlPackage {
    if (source instanceof OoxmlPackage) return source;
    if (source instanceof Uint8Array) return OoxmlPackage.fromBytes(source);
    return OoxmlPackage.fromEntries(source);
  }

  has(path: string): boolean {
    return Object.hasOwn(this.entries, path);
  }

  getBytes(path: string): Uint8Array | undefined {
    return Object.hasOwn(this.entries, path) ? this.entries[path] : undefined;
  }

  getText(path: string): string | undefined {
    const cached = this.textCache.get(path);
    if (cached !== undefined) return cached;
    const bytes = this.getBytes(path);
    if (!bytes) return undefined;
    const text = strFromU8(bytes);
    this.textCache.set(path, text);
    return text;
  }

  getXml(path: string): XmlNode | undefined {
    const cached = this.xmlCache.get(path);
    if (cached !== undefined) return cached;
    const bytes = this.getBytes(path);
    if (!bytes) return undefined;
    const parsed = parseXml(bytes);
    this.xmlCache.set(path, parsed);
    return parsed;
  }

  getValidatedXml(path: string): XmlNode {
    const cached = this.xmlCache.get(path);
    if (cached !== undefined) return cached;
    const parsed = readXml(this.getBytes(path));
    this.xmlCache.set(path, parsed);
    return parsed;
  }

  relationships(partPath: string): ReadonlyMap<string, PackageRelationship> {
    const cached = this.relsCache.get(partPath);
    if (cached !== undefined) return cached;
    const result = new Map<string, PackageRelationship>();
    const relsNode = this.getXml(relationshipPath(partPath));
    if (relsNode) {
      for (const rel of nodes(child(relsNode, "Relationships").Relationship)) {
        if (attr(rel, "TargetMode") === "External") continue;
        result.set(attr(rel, "Id"), {
          target: resolvePart(partPath, attr(rel, "Target")),
          type: attr(rel, "Type"),
        });
      }
    }
    this.relsCache.set(partPath, result);
    return result;
  }

  get workbookBytes(): Uint8Array | undefined {
    return this.getBytes("xl/workbook.xml");
  }

  get workbookText(): string | undefined {
    return this.getText("xl/workbook.xml");
  }

  get workbookXml(): XmlNode | undefined {
    return this.getXml("xl/workbook.xml");
  }

  get stylesBytes(): Uint8Array | undefined {
    return this.getBytes("xl/styles.xml");
  }

  get stylesText(): string | undefined {
    return this.getText("xl/styles.xml");
  }

  get stylesXml(): XmlNode | undefined {
    return this.getXml("xl/styles.xml");
  }

  get themeBytes(): Uint8Array | undefined {
    return this.getBytes("xl/theme/theme1.xml");
  }

  get themeText(): string | undefined {
    return this.getText("xl/theme/theme1.xml");
  }

  /** Workbook-order worksheet part names resolved through workbook relationships. */
  get worksheetTargets(): readonly string[] {
    if (this.cachedWorksheetTargets !== undefined) return this.cachedWorksheetTargets;
    const workbook = this.workbookXml;
    if (!workbook || !this.has("xl/_rels/workbook.xml.rels")) {
      this.cachedWorksheetTargets = [];
      return this.cachedWorksheetTargets;
    }
    const root = child(workbook, "workbook");
    const rels = this.relationships("xl/workbook.xml");
    const targets: string[] = [];
    for (const sheet of nodes(child(root, "sheets").sheet)) {
      const relation = rels.get(attr(sheet, "id"));
      if (
        relation?.type.endsWith("/worksheet") &&
        /^xl\/worksheets\/[^/]+\.xml$/i.test(relation.target)
      ) {
        targets.push(relation.target);
      }
    }
    this.cachedWorksheetTargets = targets;
    return targets;
  }

  /** Workbook-order materialized worksheet XML parts. */
  get worksheetParts(): readonly WorksheetPart[] {
    if (this.cachedWorksheetParts !== undefined) return this.cachedWorksheetParts;
    const parts: WorksheetPart[] = [];
    for (const path of this.worksheetTargets) {
      const xml = this.getText(path);
      if (xml !== undefined) parts.push({ path, xml });
    }
    this.cachedWorksheetParts = parts;
    return parts;
  }
}

/**
 * Mutable in-memory OOXML package builder used across native workbook generation
 * and export finalization so ZIP compression runs once at the very end.
 */
export class OoxmlPackageBuilder {
  readonly entries: ArchiveEntries;

  constructor(entries: ArchiveEntries = {}) {
    this.entries = entries;
  }

  static fromBytes(bytes: Uint8Array): OoxmlPackageBuilder {
    return new OoxmlPackageBuilder(unzipSync(bytes));
  }

  getBytes(path: string): Uint8Array | undefined {
    return Object.hasOwn(this.entries, path) ? this.entries[path] : undefined;
  }

  getText(path: string): string | undefined {
    const bytes = this.getBytes(path);
    return bytes ? strFromU8(bytes) : undefined;
  }

  setBytes(path: string, bytes: Uint8Array): void {
    this.entries[path] = bytes;
  }

  setText(path: string, text: string): void {
    this.entries[path] = strToU8(text);
  }

  toZipBytes(transform?: (name: string, content: Uint8Array) => Uint8Array): Uint8Array {
    const files: Zippable = {};
    for (const [name, content] of Object.entries(this.entries)) {
      if (name.endsWith("/")) continue;
      const output = transform ? transform(name, content) : content;
      // Image payloads are already compressed; do not compress them a second time.
      files[name] = [output, { level: name.startsWith("xl/media/") ? 0 : 6 }];
    }
    return zipSync(files);
  }
}
