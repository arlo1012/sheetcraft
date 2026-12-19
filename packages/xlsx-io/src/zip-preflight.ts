import { XMLValidator } from "fast-xml-parser";
import type { ArchiveEntries } from "./ooxml-package.js";
import { CompatibilityReportBuilder } from "./report.js";
import { collectSupportedPivotParts } from "./pivot-package-parts.js";
import {
  collectNativeChartParts,
  UnsupportedChartDrawingError,
  type NativeChartPackage,
} from "./chart-package-parts.js";
import {
  XlsxAbortError,
  XlsxCompatibilityError,
  type AbortSignalLike,
  type XlsxCompatibilityReport,
} from "./types.js";
import { decodeXmlEntities } from "./xml-text.js";

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_EOCD_SIGNATURE = 0x06064b50;
const ZIP64_EOCD_LOCATOR_SIGNATURE = 0x07064b50;
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
const LOCAL_FILE_SIGNATURE = 0x04034b50;
const ZIP64_EXTRA_HEADER_ID = 0x0001;
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const MAX_ENTRIES = 10_000;
const MAX_ENTRY_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;
const MAX_METADATA_ENTRY_BYTES = 2 * 1024 * 1024;
const MAX_METADATA_TOTAL_BYTES = 8 * 1024 * 1024;
const MACRO_CONTENT = /macroenabled|vbaproject|oleobject|activex|embeddedpackage/i;
const PACKAGE_ATTRIBUTE_NAMES = new Set([
  "contenttype",
  "partname",
  "extension",
  "type",
  "target",
  "uri",
  "progid",
  "classid",
]);

type ZipEntry = Readonly<{
  name: string;
  compression: number;
  localOffset: number;
  compressedOffset: number;
  compressedSize: number;
  uncompressedSize: number;
}>;

type Utf8FatalDecoder = { decode: (input?: Uint8Array) => string };
let cachedUtf8Decoder: Utf8FatalDecoder | null | undefined;

function getUtf8Decoder(): Utf8FatalDecoder | null {
  if (cachedUtf8Decoder === undefined) {
    const TextDecoderConstructor = (
      globalThis as unknown as {
        TextDecoder?: new (label?: string, options?: { fatal?: boolean }) => Utf8FatalDecoder;
      }
    ).TextDecoder;
    cachedUtf8Decoder = TextDecoderConstructor
      ? new TextDecoderConstructor("utf-8", { fatal: true })
      : null;
  }
  return cachedUtf8Decoder;
}

function assertNotAborted(signal: AbortSignalLike | undefined): void {
  if (signal?.aborted) throw new XlsxAbortError();
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let value = "";
  for (let index = 0; index < length; index += 1)
    value += String.fromCharCode(bytes[offset + index] ?? 0);
  return value;
}

function readEntryName(
  bytes: Uint8Array,
  offset: number,
  length: number,
  utf8: boolean,
): string | null {
  if (!utf8) return readAscii(bytes, offset, length);
  const decoder = getUtf8Decoder();
  if (!decoder) return null;
  try {
    return decoder.decode(bytes.subarray(offset, offset + length));
  } catch {
    return null;
  }
}

function fail(
  code: Parameters<CompatibilityReportBuilder["add"]>[0],
  report: CompatibilityReportBuilder,
  issueLocation?: string,
): never {
  report.add(code, "block", issueLocation);
  throw new XlsxCompatibilityError("The XLSX archive is not supported.", report.build());
}

function findEndOfCentralDirectory(view: DataView): number | null {
  const start = Math.max(0, view.byteLength - 65_557);
  for (let offset = view.byteLength - 22; offset >= start; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) return offset;
  }
  return null;
}

function readSafeUint64(view: DataView, offset: number): number | null {
  const value = view.getBigUint64(offset, true);
  return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
}

function findExtraField(
  view: DataView,
  start: number,
  end: number,
  targetId: number,
): { offset: number; size: number } | null | "invalid" {
  let pos = start;
  let found: { offset: number; size: number } | null = null;
  while (pos < end) {
    if (pos + 4 > end) return "invalid";
    const headerId = view.getUint16(pos, true);
    const dataSize = view.getUint16(pos + 2, true);
    const dataStart = pos + 4;
    const dataEnd = dataStart + dataSize;
    if (dataEnd > end) return "invalid";
    if (headerId === targetId) {
      if (found !== null) return "invalid";
      found = { offset: dataStart, size: dataSize };
    }
    pos = dataEnd;
  }
  return found;
}

function resolveCentralDirectoryMetadata(
  view: DataView,
  eocdOffset: number,
  report: CompatibilityReportBuilder,
): {
  entries: number;
  directorySize: number;
  directoryOffset: number;
  directoryEndLimit: number;
} {
  const disk = view.getUint16(eocdOffset + 4, true);
  const directoryDisk = view.getUint16(eocdOffset + 6, true);
  const entriesOnDisk = view.getUint16(eocdOffset + 8, true);
  const entries32 = view.getUint16(eocdOffset + 10, true);
  const directorySize32 = view.getUint32(eocdOffset + 12, true);
  const directoryOffset32 = view.getUint32(eocdOffset + 16, true);
  const hasZip64Sentinel =
    disk === 0xffff ||
    directoryDisk === 0xffff ||
    entriesOnDisk === 0xffff ||
    entries32 === 0xffff ||
    directorySize32 === 0xffffffff ||
    directoryOffset32 === 0xffffffff;
  const hasZip64Locator =
    eocdOffset >= 20 &&
    view.getUint32(eocdOffset - 20, true) === ZIP64_EOCD_LOCATOR_SIGNATURE &&
    (hasZip64Sentinel || directoryOffset32 + directorySize32 < eocdOffset);

  if (hasZip64Sentinel && !hasZip64Locator) fail("archive-invalid", report);

  let entries: number;
  let directorySize: number;
  let directoryOffset: number;
  let directoryEndLimit: number;

  if (hasZip64Locator) {
    const locatorOffset = eocdOffset - 20;
    const locatorDisk = view.getUint32(locatorOffset + 4, true);
    const zip64EocdOffset = readSafeUint64(view, locatorOffset + 8);
    const totalDisks = view.getUint32(locatorOffset + 16, true);
    if (
      locatorDisk !== 0 ||
      totalDisks !== 1 ||
      zip64EocdOffset === null ||
      zip64EocdOffset + 56 > locatorOffset ||
      view.getUint32(zip64EocdOffset, true) !== ZIP64_EOCD_SIGNATURE
    )
      fail("archive-invalid", report);

    const zip64RecordBodySize = readSafeUint64(view, zip64EocdOffset + 4);
    const zip64Disk = view.getUint32(zip64EocdOffset + 16, true);
    const zip64DirDisk = view.getUint32(zip64EocdOffset + 20, true);
    const zip64EntriesOnDisk = readSafeUint64(view, zip64EocdOffset + 24);
    const zip64Entries = readSafeUint64(view, zip64EocdOffset + 32);
    const zip64DirSize = readSafeUint64(view, zip64EocdOffset + 40);
    const zip64DirOffset = readSafeUint64(view, zip64EocdOffset + 48);
    if (
      zip64RecordBodySize === null ||
      zip64RecordBodySize < 44 ||
      zip64EocdOffset + 12 + zip64RecordBodySize > locatorOffset ||
      zip64Disk !== 0 ||
      zip64DirDisk !== 0 ||
      zip64EntriesOnDisk === null ||
      zip64Entries === null ||
      zip64DirSize === null ||
      zip64DirOffset === null ||
      zip64EntriesOnDisk !== zip64Entries ||
      (disk !== 0xffff && disk !== zip64Disk) ||
      (directoryDisk !== 0xffff && directoryDisk !== zip64DirDisk) ||
      (entriesOnDisk !== 0xffff && entriesOnDisk !== zip64EntriesOnDisk) ||
      (entries32 !== 0xffff && entries32 !== zip64Entries) ||
      (directorySize32 !== 0xffffffff && directorySize32 !== zip64DirSize) ||
      (directoryOffset32 !== 0xffffffff && directoryOffset32 !== zip64DirOffset)
    )
      fail("archive-invalid", report);

    entries = zip64Entries;
    directorySize = zip64DirSize;
    directoryOffset = zip64DirOffset;
    directoryEndLimit = zip64EocdOffset;
  } else {
    if (disk !== 0 || directoryDisk !== 0 || entriesOnDisk !== entries32)
      fail("archive-invalid", report);
    entries = entries32;
    directorySize = directorySize32;
    directoryOffset = directoryOffset32;
    directoryEndLimit = eocdOffset;
  }

  if (directoryOffset + directorySize > directoryEndLimit) fail("archive-invalid", report);
  if (entries < 1 || entries > MAX_ENTRIES) fail("archive-limit", report);
  return { entries, directorySize, directoryOffset, directoryEndLimit };
}

function isUnsafePath(name: string): boolean {
  return (
    !name ||
    name.startsWith("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    name.split("/").some((part) => part === "..")
  );
}

function decodeXml(bytes: Uint8Array): string | null {
  const hasUtf16Bom =
    (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  if (hasUtf16Bom) return null;
  const decoder = getUtf8Decoder();
  if (!decoder) return null;
  let xml: string;
  try {
    xml = decoder.decode(bytes);
  } catch {
    return null;
  }
  const declaration = /^\s*<\?xml\s+[^>]*encoding\s*=\s*(["'])(.*?)\1[^>]*\?>/i.exec(xml);
  if (declaration && !/^utf-?8$/i.test(declaration[2] ?? "")) return null;
  if (/<!doctype\b|<!entity\b/i.test(xml)) return null;
  if (/&(?!(?:#x[0-9a-f]+|#\d+|amp|apos|gt|lt|quot);)/i.test(xml)) return null;
  return xml;
}

function hasXmlElement(xml: string, localName: string): boolean {
  return new RegExp(`<\\s*(?:[a-z_][\\w.-]*:)?${localName}(?:\\s|/|>)`, "i").test(xml);
}

function hasMacroDeclaration(xml: string): boolean {
  // Scan raw tags so escaped text and quotes in attribute values cannot create markup.
  const markup =
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<([^\s<>"'!?=/]+)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^"'<>])*)>/g;
  const attributes = /\s+([^\s<>"'!?=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const [, name, fields] of xml.matchAll(markup)) {
    if (name === undefined || fields === undefined) continue;
    if (MACRO_CONTENT.test(name)) return true;
    if (!MACRO_CONTENT.test(fields) && !fields.includes("&#")) continue;
    for (const [, key, doubleQuoted, singleQuoted] of fields.matchAll(attributes)) {
      const qualified = key!.toLowerCase();
      if (MACRO_CONTENT.test(qualified)) return true;
      const localName = qualified.split(":").at(-1)!;
      if (
        (PACKAGE_ATTRIBUTE_NAMES.has(localName) ||
          qualified === "xmlns" ||
          qualified.startsWith("xmlns:")) &&
        MACRO_CONTENT.test(decodeXmlEntities(doubleQuoted ?? singleQuoted ?? ""))
      )
        return true;
    }
  }
  return false;
}

function inspectXmlPart(name: string, xml: string, report: CompatibilityReportBuilder): void {
  const normalized = decodeXmlEntities(xml);
  const externalRelationship = /<(?:[a-z_][\w.-]*:)?Relationship\b([^>]*)\/?\s*>/gi;
  const hasExternalNonHyperlinkRelationship = [...normalized.matchAll(externalRelationship)].some(
    (entry) => {
      const attrs = entry[1] ?? "";
      const targetMode = /\bTargetMode\s*=\s*(["'])External\1/i.test(attrs);
      const isHyperlink = /\bType\s*=\s*(["'])[^"']*\/hyperlink\1/i.test(attrs);
      return targetMode && !isHyperlink;
    },
  );
  if (hasExternalNonHyperlinkRelationship) report.add("external-content", "block", name);
  if (MACRO_CONTENT.test(normalized)) {
    if (hasMacroDeclaration(xml)) report.add("macro-content", "block", name);
    else if (XMLValidator.validate(xml) !== true) fail("archive-invalid", report, name);
  }

  const lowerName = name.toLowerCase();
  const workbookPart = lowerName === "xl/workbook.xml";
  if (workbookPart && ["fileSharing"].some((feature) => hasXmlElement(xml, feature)))
    report.add("feature-omitted", "warning", name);
  if (lowerName === "xl/metadata.xml") {
    const metadataTypes = [
      ...normalized.matchAll(
        /<(?:[a-z_][\w.-]*:)?metadataType\b((?:"[^"]*"|'[^']*'|[^'">])*)\/?\s*>/gi,
      ),
    ];
    const hasUnsupportedMetadataType = metadataTypes.some((entry) => {
      const typeName = /\bname\s*=\s*(["'])(.*?)\1/i.exec(entry[1] ?? "")?.[2];
      return typeName !== "XLDAPR" && typeName !== "XLRICHVALUE";
    });
    if (hasUnsupportedMetadataType) report.add("feature-omitted", "warning", name);
  }
}

async function verifyActualUncompressedSize(
  entry: ZipEntry,
  bytes: Uint8Array,
  signal: AbortSignalLike | undefined,
  capture: boolean,
): Promise<Uint8Array | undefined> {
  assertNotAborted(signal);
  const compressed = bytes.slice(
    entry.compressedOffset,
    entry.compressedOffset + entry.compressedSize,
  );
  if (entry.compression === 0) {
    if (compressed.byteLength !== entry.uncompressedSize)
      throw new Error("Stored entry size mismatch.");
    return capture ? compressed : undefined;
  }
  const Constructor = (
    globalThis as unknown as {
      DecompressionStream?: new (format: string) => {
        writable: {
          getWriter: () => {
            write: (value: Uint8Array) => Promise<void>;
            close: () => Promise<void>;
            abort: (reason?: unknown) => Promise<void>;
          };
        };
        readable: {
          getReader: () => {
            read: () => Promise<{ done: boolean; value?: Uint8Array }>;
            cancel: (reason?: unknown) => Promise<void>;
          };
        };
      };
    }
  ).DecompressionStream;
  if (!Constructor) throw new Error("Deflate verification is unavailable.");
  const stream = new Constructor("deflate-raw");
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const write = writer.write(compressed).then(() => writer.close());
  void write.catch(() => undefined);
  let actualSize = 0;
  const captured: Uint8Array[] = [];
  try {
    while (true) {
      assertNotAborted(signal);
      const chunk = await reader.read();
      if (chunk.done) break;
      const value = chunk.value ?? new Uint8Array();
      actualSize += value.byteLength;
      if (actualSize > MAX_ENTRY_UNCOMPRESSED_BYTES || actualSize > entry.uncompressedSize)
        throw new Error("Deflated entry exceeds its declared size.");
      if (capture) captured.push(value);
    }
    await write;
  } catch (error) {
    await Promise.allSettled([reader.cancel(error), writer.abort(error), write]);
    throw error;
  }
  if (actualSize !== entry.uncompressedSize) throw new Error("Deflated entry size mismatch.");
  if (!capture) return undefined;
  if (actualSize === 0) return new Uint8Array(0);
  if (captured.length === 1 && captured[0]!.byteLength === actualSize) return captured[0]!;
  const result = new Uint8Array(actualSize);
  let offset = 0;
  for (const chunk of captured) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function readZipDirectory(
  bytes: Uint8Array,
  signal: AbortSignalLike | undefined,
  report: CompatibilityReportBuilder,
): readonly ZipEntry[] {
  assertNotAborted(signal);
  if (bytes.byteLength < 22 || bytes.byteLength > MAX_ARCHIVE_BYTES) fail("archive-limit", report);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEndOfCentralDirectory(view);
  if (eocdOffset === null) fail("archive-invalid", report);
  const { entries, directorySize, directoryOffset } = resolveCentralDirectoryMetadata(
    view,
    eocdOffset,
    report,
  );
  const directoryEnd = directoryOffset + directorySize;

  const archiveEntries: ZipEntry[] = [];
  const entryNames = new Set<string>();
  let cursor = directoryOffset;
  let totalUncompressed = 0;
  for (let index = 0; index < entries; index += 1) {
    assertNotAborted(signal);
    if (cursor + 46 > directoryEnd || view.getUint32(cursor, true) !== CENTRAL_DIRECTORY_SIGNATURE)
      fail("archive-invalid", report);
    const flags = view.getUint16(cursor + 8, true);
    const utf8Name = (flags & 0x0800) !== 0;
    const compression = view.getUint16(cursor + 10, true);
    const compressedSize32 = view.getUint32(cursor + 20, true);
    const uncompressedSize32 = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const diskNumberStart = view.getUint16(cursor + 34, true);
    const localOffset32 = view.getUint32(cursor + 42, true);
    const extraStart = cursor + 46 + nameLength;
    const extraEnd = extraStart + extraLength;
    const recordEnd = extraEnd + commentLength;
    if (recordEnd > directoryEnd) fail("archive-invalid", report);
    if (diskNumberStart !== 0 && diskNumberStart !== 0xffff) fail("archive-invalid", report);

    const name = readEntryName(bytes, cursor + 46, nameLength, utf8Name);
    if (name === null) fail("archive-invalid", report);
    if (isUnsafePath(name)) fail("archive-unsafe-path", report, name);
    if (entryNames.has(name.toLowerCase())) fail("archive-invalid", report, name);
    entryNames.add(name.toLowerCase());

    let compressedSize = compressedSize32;
    let uncompressedSize = uncompressedSize32;
    let localOffset = localOffset32;
    const cdNeedsZip64 =
      compressedSize32 === 0xffffffff ||
      uncompressedSize32 === 0xffffffff ||
      localOffset32 === 0xffffffff ||
      diskNumberStart === 0xffff;
    const cdZip64Extra = findExtraField(view, extraStart, extraEnd, ZIP64_EXTRA_HEADER_ID);
    if (cdZip64Extra === "invalid") fail("archive-invalid", report, name);
    if (cdNeedsZip64) {
      if (!cdZip64Extra) fail("archive-invalid", report, name);
      let pos = cdZip64Extra.offset;
      const cdZip64End = cdZip64Extra.offset + cdZip64Extra.size;
      if (uncompressedSize32 === 0xffffffff) {
        if (pos + 8 > cdZip64End) fail("archive-invalid", report, name);
        const value = readSafeUint64(view, pos);
        if (value === null) fail("archive-invalid", report, name);
        uncompressedSize = value;
        pos += 8;
      }
      if (compressedSize32 === 0xffffffff) {
        if (pos + 8 > cdZip64End) fail("archive-invalid", report, name);
        const value = readSafeUint64(view, pos);
        if (value === null) fail("archive-invalid", report, name);
        compressedSize = value;
        pos += 8;
      }
      if (localOffset32 === 0xffffffff) {
        if (pos + 8 > cdZip64End) fail("archive-invalid", report, name);
        const value = readSafeUint64(view, pos);
        if (value === null) fail("archive-invalid", report, name);
        localOffset = value;
        pos += 8;
      }
      if (diskNumberStart === 0xffff) {
        if (pos + 4 > cdZip64End) fail("archive-invalid", report, name);
        if (view.getUint32(pos, true) !== 0) fail("archive-invalid", report, name);
        pos += 4;
      }
      if (pos !== cdZip64End) fail("archive-invalid", report, name);
    } else if (cdZip64Extra && cdZip64Extra.size !== 0) {
      if (cdZip64Extra.size !== 16 && cdZip64Extra.size !== 24 && cdZip64Extra.size !== 28)
        fail("archive-invalid", report, name);
      const uncomp = readSafeUint64(view, cdZip64Extra.offset);
      const comp = readSafeUint64(view, cdZip64Extra.offset + 8);
      if (uncomp !== uncompressedSize32 || comp !== compressedSize32)
        fail("archive-invalid", report, name);
      if (cdZip64Extra.size >= 24) {
        const off = readSafeUint64(view, cdZip64Extra.offset + 16);
        if (off !== localOffset32) fail("archive-invalid", report, name);
      }
      if (cdZip64Extra.size === 28 && view.getUint32(cdZip64Extra.offset + 24, true) !== 0)
        fail("archive-invalid", report, name);
    }

    if ((flags & 1) !== 0) fail("archive-encrypted", report, name);
    if (compression !== 0 && compression !== 8)
      fail("archive-unsupported-compression", report, name);
    if (
      uncompressedSize > MAX_ENTRY_UNCOMPRESSED_BYTES ||
      totalUncompressed + uncompressedSize > MAX_TOTAL_UNCOMPRESSED_BYTES
    )
      fail("archive-limit", report, name);
    if (
      localOffset + 30 > directoryOffset ||
      view.getUint32(localOffset, true) !== LOCAL_FILE_SIGNATURE
    )
      fail("archive-invalid", report, name);
    const localFlags = view.getUint16(localOffset + 6, true);
    const localCompression = view.getUint16(localOffset + 8, true);
    const localCompressedSize32 = view.getUint32(localOffset + 18, true);
    const localUncompressedSize32 = view.getUint32(localOffset + 22, true);
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const localExtraStart = localOffset + 30 + localNameLength;
    const compressedOffset = localExtraStart + localExtraLength;
    if (
      (localFlags & 1) !== 0 ||
      (localFlags & 0x0800) !== (flags & 0x0800) ||
      localCompression !== compression ||
      compressedOffset > directoryOffset ||
      compressedOffset + compressedSize > directoryOffset
    )
      fail("archive-invalid", report, name);
    if (readEntryName(bytes, localOffset + 30, localNameLength, utf8Name) !== name)
      fail("archive-invalid", report, name);

    const localZip64Extra = findExtraField(
      view,
      localExtraStart,
      compressedOffset,
      ZIP64_EXTRA_HEADER_ID,
    );
    if (localZip64Extra === "invalid") fail("archive-invalid", report, name);
    let localCompressedSize = localCompressedSize32;
    let localUncompressedSize = localUncompressedSize32;
    const localHasSentinel =
      localCompressedSize32 === 0xffffffff || localUncompressedSize32 === 0xffffffff;
    if (localHasSentinel) {
      if (!localZip64Extra) fail("archive-invalid", report, name);
      const bothSentinels =
        localUncompressedSize32 === 0xffffffff && localCompressedSize32 === 0xffffffff;
      if (localZip64Extra.size === 16) {
        const uncomp = readSafeUint64(view, localZip64Extra.offset);
        const comp = readSafeUint64(view, localZip64Extra.offset + 8);
        if (uncomp === null || comp === null) fail("archive-invalid", report, name);
        if (localUncompressedSize32 !== 0xffffffff && uncomp !== localUncompressedSize32)
          fail("archive-invalid", report, name);
        if (localCompressedSize32 !== 0xffffffff && comp !== localCompressedSize32)
          fail("archive-invalid", report, name);
        localUncompressedSize = uncomp;
        localCompressedSize = comp;
      } else if (!bothSentinels && localZip64Extra.size === 8) {
        const value = readSafeUint64(view, localZip64Extra.offset);
        if (value === null) fail("archive-invalid", report, name);
        if (localUncompressedSize32 === 0xffffffff) localUncompressedSize = value;
        else localCompressedSize = value;
      } else {
        fail("archive-invalid", report, name);
      }
    } else if (localZip64Extra) {
      if (localZip64Extra.size !== 0 && localZip64Extra.size !== 16)
        fail("archive-invalid", report, name);
      if (localZip64Extra.size === 16) {
        const uncomp = readSafeUint64(view, localZip64Extra.offset);
        const comp = readSafeUint64(view, localZip64Extra.offset + 8);
        if (uncomp !== localUncompressedSize32 || comp !== localCompressedSize32)
          fail("archive-invalid", report, name);
      }
    }
    const usesDataDescriptor = (localFlags & 0x0008) !== 0;
    if (usesDataDescriptor) {
      if (
        (localUncompressedSize !== 0 && localUncompressedSize !== uncompressedSize) ||
        (localCompressedSize !== 0 && localCompressedSize !== compressedSize)
      )
        fail("archive-invalid", report, name);
    } else if (
      localUncompressedSize !== uncompressedSize ||
      localCompressedSize !== compressedSize
    ) {
      fail("archive-invalid", report, name);
    }

    archiveEntries.push({
      name,
      compression,
      localOffset,
      compressedOffset,
      compressedSize,
      uncompressedSize,
    });
    totalUncompressed += uncompressedSize;
    cursor = recordEnd;
  }
  if (cursor !== directoryEnd) fail("archive-invalid", report);
  return archiveEntries;
}

function materialZipEntries(entries: readonly ZipEntry[]): ZipEntry[] {
  return entries.filter(
    (entry) =>
      !(entry.name.endsWith("/") && entry.compressedSize === 0 && entry.uncompressedSize === 0),
  );
}

/** Bounds the same ZIP headers as XLSX import while leaving non-metadata part data opaque. */
export function openZipMetadata(bytes: Uint8Array, signal?: AbortSignalLike) {
  const report = new CompatibilityReportBuilder();
  const directory = readZipDirectory(bytes, signal, report);
  const parts = new Map(materialZipEntries(directory).map((entry) => [entry.name, entry]));
  let priorEnd = 0;
  for (const entry of [...directory].sort((left, right) => left.localOffset - right.localOffset)) {
    if (entry.localOffset < priorEnd) fail("archive-invalid", report, entry.name);
    priorEnd = entry.compressedOffset + entry.compressedSize;
  }
  let totalRead = 0;
  return {
    parts: [...parts.keys()],
    hasPart: (name: string) => parts.has(name),
    async readXmlPart(name: string): Promise<string | undefined> {
      assertNotAborted(signal);
      if (!/\.(?:xml|rels)$/i.test(name)) fail("archive-invalid", report, name);
      const entry = parts.get(name);
      if (!entry) return undefined;
      if (
        entry.uncompressedSize > MAX_METADATA_ENTRY_BYTES ||
        totalRead + entry.uncompressedSize > MAX_METADATA_TOTAL_BYTES
      )
        fail("archive-limit", report, name);
      totalRead += entry.uncompressedSize;
      try {
        const content = await verifyActualUncompressedSize(entry, bytes, signal, true);
        const xml = content && decodeXml(content);
        if (xml === undefined || xml === null) fail("archive-invalid", report, name);
        return xml;
      } catch (error) {
        if (error instanceof XlsxAbortError || error instanceof XlsxCompatibilityError) throw error;
        fail("archive-invalid", report, name);
      }
    },
  };
}

async function runZipPreflight(
  bytes: Uint8Array,
  signal: AbortSignalLike | undefined,
  captureAll: boolean,
): Promise<{
  report: XlsxCompatibilityReport;
  entries: ArchiveEntries;
  nativeCharts: NativeChartPackage;
  decodedTexts: Map<string, string>;
}> {
  const report = new CompatibilityReportBuilder();
  const archiveEntries = readZipDirectory(bytes, signal, report);
  const extractedEntries: ArchiveEntries = {};
  const decodedTexts = new Map<string, string>();
  const inspectedContents: Array<{ name: string; lowerName: string; content: Uint8Array }> = [];
  const relationshipEntries: Record<string, Uint8Array> = {};
  const inspectedParts = new Set<string>();
  for (const entry of archiveEntries) {
    try {
      const lowerName = entry.name.toLowerCase();
      const inspect =
        lowerName === "[content_types].xml" ||
        lowerName.endsWith(".rels") ||
        lowerName === "xl/workbook.xml" ||
        lowerName === "xl/metadata.xml" ||
        /^xl\/pivot[^/]*\/[^/]+\.xml$/.test(lowerName) ||
        /^xl\/worksheets\/[^/]+\.xml$/.test(lowerName);
      const content = await verifyActualUncompressedSize(
        entry,
        bytes,
        signal,
        inspect || captureAll,
      );
      if (content) {
        if (captureAll) {
          Object.defineProperty(extractedEntries, entry.name, {
            value: content,
            enumerable: true,
            writable: true,
            configurable: true,
          });
        }
        if (inspect) {
          inspectedContents.push({ name: entry.name, lowerName, content });
          Object.defineProperty(relationshipEntries, entry.name, {
            value: content,
            enumerable: true,
            writable: true,
            configurable: true,
          });
          inspectedParts.add(entry.name);
        }
      }
    } catch (error) {
      if (error instanceof XlsxAbortError) throw error;
      fail("archive-invalid", report, entry.name);
    }
  }
  const materialEntries = materialZipEntries(archiveEntries);
  const names = new Set(materialEntries.map((entry) => entry.name.toLowerCase()));
  if ([...names].some((name) => name === "xl/vbaproject.bin" || name.endsWith(".xlsm")))
    fail("macro-content", report);
  if (
    [...names].some(
      (name) => name.startsWith("xl/externallinks/") || name.includes("encryptedpackage"),
    )
  )
    fail("external-content", report);
  for (const { name, lowerName, content } of inspectedContents) {
    const xml = decodeXml(content);
    if (xml === null) fail("archive-invalid", report, lowerName);
    if (captureAll) decodedTexts.set(name, xml);
    inspectXmlPart(lowerName, xml, report);
  }
  const archiveParts = new Map(materialEntries.map((entry) => [entry.name, entry]));
  let supportedPivotParts: ReadonlySet<string>;
  let nativeCharts: NativeChartPackage;
  let supportedChartParts: ReadonlySet<string>;
  try {
    const readPart = async (part: string) => {
      const entry = archiveParts.get(part);
      if (!entry) return undefined;
      const content =
        (Object.hasOwn(relationshipEntries, part) ? relationshipEntries[part] : undefined) ??
        (captureAll && Object.hasOwn(extractedEntries, part)
          ? extractedEntries[part]
          : undefined) ??
        (await verifyActualUncompressedSize(entry, bytes, signal, true));
      if (!content) return undefined;
      if (
        !inspectedParts.has(part) &&
        (part.toLowerCase().endsWith(".xml") || part.toLowerCase().endsWith(".rels"))
      ) {
        const xml = decodeXml(content);
        if (xml === null) fail("archive-invalid", report, part);
        if (captureAll) decodedTexts.set(part, xml);
        inspectXmlPart(part, xml, report);
        inspectedParts.add(part);
      }
      if (!Object.hasOwn(relationshipEntries, part)) {
        Object.defineProperty(relationshipEntries, part, {
          value: content,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      return content;
    };
    supportedPivotParts = await collectSupportedPivotParts(relationshipEntries, readPart);
    nativeCharts = await collectNativeChartParts(
      relationshipEntries,
      readPart,
      materialEntries.map((entry) => entry.name),
      captureAll ? decodedTexts : undefined,
    );
    supportedChartParts = nativeCharts.parts;
  } catch (error) {
    if (error instanceof XlsxAbortError || error instanceof XlsxCompatibilityError) throw error;
    if (error instanceof UnsupportedChartDrawingError) fail("drawing-or-media", report, error.part);
    fail("archive-invalid", report);
  }
  if (
    [...names].some(
      (name) =>
        !name.endsWith("/") &&
        name.startsWith("xl/drawings/") &&
        !/^xl\/drawings\/vmldrawing\d+\.vml$/i.test(name) &&
        !supportedChartParts.has(name),
    )
  )
    fail("drawing-or-media", report);
  for (const entry of materialEntries) {
    const name = entry.name.toLowerCase();
    if (name.startsWith("xl/embeddings/") || name.startsWith("xl/activex/"))
      report.add("macro-content", "block", entry.name);
    if (
      (name.startsWith("xl/charts") && !supportedChartParts.has(name)) ||
      name.startsWith("customxml/") ||
      name.startsWith("xl/connections")
    )
      report.add("feature-omitted", "warning", entry.name);
    const knownPart =
      name === "[content_types].xml" ||
      name === "_rels/.rels" ||
      name.startsWith("docprops/") ||
      name === "xl/workbook.xml" ||
      name === "xl/styles.xml" ||
      name === "xl/sharedstrings.xml" ||
      name === "xl/calcchain.xml" ||
      name === "xl/metadata.xml" ||
      name === "xl/persons/person.xml" ||
      name.startsWith("xl/_rels/") ||
      name.startsWith("xl/worksheets/") ||
      name.startsWith("xl/theme/") ||
      /^xl\/drawings\/vmldrawing\d+\.vml$/i.test(name) ||
      name.startsWith("xl/tables/") ||
      name.startsWith("xl/comments") ||
      /^xl\/threadedcomments\/threadedcomment\d+\.xml$/.test(name) ||
      name.startsWith("xl/pivot") ||
      name.startsWith("xl/charts") ||
      name.startsWith("xl/connections") ||
      name.startsWith("customxml/") ||
      supportedPivotParts.has(name) ||
      supportedChartParts.has(name);
    if (!knownPart) report.add("feature-omitted", "warning", entry.name);
  }
  if (report.hasBlocks())
    throw new XlsxCompatibilityError(
      "The XLSX archive contains unsupported content.",
      report.build(),
    );
  return { report: report.build(), entries: extractedEntries, nativeCharts, decodedTexts };
}

/**
 * Checks ZIP structure and verifies every entry's actual inflated byte count before workbook decoding loads it.
 * It bounds ordinary ZIP bombs, but malformed compression implementations still require worker isolation.
 */
export async function preflightXlsxArchive(
  bytes: Uint8Array,
  signal?: AbortSignalLike,
): Promise<XlsxCompatibilityReport> {
  return (await runZipPreflight(bytes, signal, false)).report;
}

/**
 * Verifies ZIP structure and actual inflated byte counts while extracting every entry once for downstream OOXML decoding.
 */
export async function preflightAndExtractXlsxArchive(
  bytes: Uint8Array,
  signal?: AbortSignalLike,
): Promise<{
  report: XlsxCompatibilityReport;
  entries: ArchiveEntries;
  nativeCharts: NativeChartPackage;
  decodedTexts: Map<string, string>;
}> {
  return runZipPreflight(bytes, signal, true);
}
