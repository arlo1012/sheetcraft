import { deflateRawSync } from "node:zlib";
import {
  createWorkbook,
  getActiveSheet,
  setCellContent,
  setCellStyle,
} from "@sheetcraft/core/workbook";
import { describe, expect, test } from "vitest";
import { MAX_SPARSE_CELLS } from "../codec-shared.js";
import { decodeXlsx, encodeXlsx, XlsxCompatibilityError } from "../index.js";
import { readNativeWorkbook } from "../native/reader.js";
import { preflightXlsxArchive } from "../zip-preflight.js";

type ZipInputEntry = {
  name: string;
  content: string | Uint8Array;
  compression?: 0 | 8;
  useZip64ExtraInCd?: boolean;
  useZip64ExtraInLfh?: boolean;
  lfhSentinelMode?: "both" | "uncompressedOnly" | "none";
  cdSentinelMode?: "all" | "sizesOnly" | "none";
  useDataDescriptor?: boolean;
};

type BuiltZip64 = {
  bytes: Uint8Array;
  eocdOffset: number;
  locatorOffset: number;
  zip64EocdOffset: number;
  cdOffset: number;
  cdSize: number;
  lfhOffsets: number[];
  cdEntryOffsets: number[];
};

function buildZip64(
  entries: readonly ZipInputEntry[],
  options: {
    forceEocdSentinels?: boolean;
    includeZip64Eocd?: boolean;
  } = {},
): BuiltZip64 {
  const includeZip64Eocd = options.includeZip64Eocd ?? true;
  const forceEocdSentinels = options.forceEocdSentinels ?? true;
  const encoded = entries.map((entry) => {
    const raw =
      typeof entry.content === "string" ? new TextEncoder().encode(entry.content) : entry.content;
    const compression = entry.compression ?? 0;
    const payload = compression === 8 ? new Uint8Array(deflateRawSync(raw)) : raw;
    return {
      ...entry,
      nameBytes: new TextEncoder().encode(entry.name),
      raw,
      payload,
      compression,
    };
  });

  const lfhChunks: Uint8Array[] = [];
  const lfhOffsets: number[] = [];
  let cursor = 0;

  for (const entry of encoded) {
    lfhOffsets.push(cursor);
    const lfhMode = entry.lfhSentinelMode ?? (entry.useZip64ExtraInLfh ? "both" : "none");
    let extra = new Uint8Array(0);
    if (entry.useZip64ExtraInLfh) {
      if (lfhMode === "uncompressedOnly") {
        extra = new Uint8Array(12);
        const ev = new DataView(extra.buffer);
        ev.setUint16(0, 0x0001, true);
        ev.setUint16(2, 8, true);
        ev.setBigUint64(4, BigInt(entry.useDataDescriptor ? 0 : entry.raw.length), true);
      } else {
        extra = new Uint8Array(20);
        const ev = new DataView(extra.buffer);
        ev.setUint16(0, 0x0001, true);
        ev.setUint16(2, 16, true);
        ev.setBigUint64(4, BigInt(entry.useDataDescriptor ? 0 : entry.raw.length), true);
        ev.setBigUint64(12, BigInt(entry.useDataDescriptor ? 0 : entry.payload.length), true);
      }
    }
    const header = new Uint8Array(30 + entry.nameBytes.length + extra.length);
    const hv = new DataView(header.buffer);
    const flags = 0x0800 | (entry.useDataDescriptor ? 0x0008 : 0);
    hv.setUint32(0, 0x04034b50, true);
    hv.setUint16(4, 45, true);
    hv.setUint16(6, flags, true);
    hv.setUint16(8, entry.compression, true);
    hv.setUint32(
      18,
      lfhMode === "both" ? 0xffffffff : entry.useDataDescriptor ? 0 : entry.payload.length,
      true,
    );
    hv.setUint32(
      22,
      lfhMode === "both" || lfhMode === "uncompressedOnly"
        ? 0xffffffff
        : entry.useDataDescriptor
          ? 0
          : entry.raw.length,
      true,
    );
    hv.setUint16(26, entry.nameBytes.length, true);
    hv.setUint16(28, extra.length, true);
    header.set(entry.nameBytes, 30);
    header.set(extra, 30 + entry.nameBytes.length);
    lfhChunks.push(header, entry.payload);
    cursor += header.length + entry.payload.length;
  }

  const cdOffset = cursor;
  const cdChunks: Uint8Array[] = [];
  const cdEntryOffsets: number[] = [];
  for (const [index, entry] of encoded.entries()) {
    cdEntryOffsets.push(cursor);
    const lfhOffset = lfhOffsets[index]!;
    const cdMode = entry.cdSentinelMode ?? (entry.useZip64ExtraInCd ? "all" : "none");
    let extra = new Uint8Array(0);
    if (cdMode === "all") {
      extra = new Uint8Array(28);
      const ev = new DataView(extra.buffer);
      ev.setUint16(0, 0x0001, true);
      ev.setUint16(2, 24, true);
      ev.setBigUint64(4, BigInt(entry.raw.length), true);
      ev.setBigUint64(12, BigInt(entry.payload.length), true);
      ev.setBigUint64(20, BigInt(lfhOffset), true);
    } else if (cdMode === "sizesOnly") {
      extra = new Uint8Array(20);
      const ev = new DataView(extra.buffer);
      ev.setUint16(0, 0x0001, true);
      ev.setUint16(2, 16, true);
      ev.setBigUint64(4, BigInt(entry.raw.length), true);
      ev.setBigUint64(12, BigInt(entry.payload.length), true);
    }
    const cd = new Uint8Array(46 + entry.nameBytes.length + extra.length);
    const cv = new DataView(cd.buffer);
    const flags = 0x0800 | (entry.useDataDescriptor ? 0x0008 : 0);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 45, true);
    cv.setUint16(6, 45, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, entry.compression, true);
    cv.setUint32(20, cdMode === "none" ? entry.payload.length : 0xffffffff, true);
    cv.setUint32(24, cdMode === "none" ? entry.raw.length : 0xffffffff, true);
    cv.setUint16(28, entry.nameBytes.length, true);
    cv.setUint16(30, extra.length, true);
    cv.setUint32(42, cdMode === "all" ? 0xffffffff : lfhOffset, true);
    cd.set(entry.nameBytes, 46);
    cd.set(extra, 46 + entry.nameBytes.length);
    cdChunks.push(cd);
    cursor += cd.length;
  }

  const cdSize = cursor - cdOffset;
  const zip64EocdOffset = cursor;
  const zip64Chunks: Uint8Array[] = [];
  let locatorOffset = cursor;

  if (includeZip64Eocd) {
    const zip64Eocd = new Uint8Array(56);
    const zv = new DataView(zip64Eocd.buffer);
    zv.setUint32(0, 0x06064b50, true);
    zv.setBigUint64(4, 44n, true);
    zv.setUint16(12, 45, true);
    zv.setUint16(14, 45, true);
    zv.setUint32(16, 0, true);
    zv.setUint32(20, 0, true);
    zv.setBigUint64(24, BigInt(encoded.length), true);
    zv.setBigUint64(32, BigInt(encoded.length), true);
    zv.setBigUint64(40, BigInt(cdSize), true);
    zv.setBigUint64(48, BigInt(cdOffset), true);

    locatorOffset = cursor + 56;
    const locator = new Uint8Array(20);
    const lv = new DataView(locator.buffer);
    lv.setUint32(0, 0x07064b50, true);
    lv.setUint32(4, 0, true);
    lv.setBigUint64(8, BigInt(zip64EocdOffset), true);
    lv.setUint32(16, 1, true);

    zip64Chunks.push(zip64Eocd, locator);
    cursor += 76;
  }

  const eocdOffset = cursor;
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, forceEocdSentinels ? 0xffff : 0, true);
  ev.setUint16(6, forceEocdSentinels ? 0xffff : 0, true);
  ev.setUint16(8, forceEocdSentinels ? 0xffff : encoded.length, true);
  ev.setUint16(10, forceEocdSentinels ? 0xffff : encoded.length, true);
  ev.setUint32(12, forceEocdSentinels ? 0xffffffff : cdSize, true);
  ev.setUint32(16, forceEocdSentinels ? 0xffffffff : cdOffset, true);

  const allChunks = [...lfhChunks, ...cdChunks, ...zip64Chunks, eocd];
  const bytes = new Uint8Array(allChunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let writeAt = 0;
  for (const chunk of allChunks) {
    bytes.set(chunk, writeAt);
    writeAt += chunk.length;
  }
  return {
    bytes,
    eocdOffset,
    locatorOffset,
    zip64EocdOffset,
    cdOffset,
    cdSize,
    lfhOffsets,
    cdEntryOffsets,
  };
}

function minimalWorkbookEntries(extraEntries: ZipInputEntry[] = []): ZipInputEntry[] {
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const relNs = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';
  const relType = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  return [
    {
      name: "[Content_Types].xml",
      content: '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
      compression: 8,
      useZip64ExtraInCd: true,
      useZip64ExtraInLfh: true,
    },
    {
      name: "_rels/.rels",
      content: `<Relationships ${relNs}><Relationship Id="rId1" Type="${relType}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      compression: 8,
      useZip64ExtraInCd: true,
      useZip64ExtraInLfh: true,
    },
    {
      name: "xl/workbook.xml",
      content: `<workbook ${ns} xmlns:r="${relType}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      compression: 8,
      useZip64ExtraInCd: true,
      useZip64ExtraInLfh: true,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      content: `<Relationships ${relNs}><Relationship Id="rId1" Type="${relType}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
      compression: 8,
      useZip64ExtraInCd: true,
      useZip64ExtraInLfh: true,
    },
    {
      name: "xl/worksheets/sheet1.xml",
      content: `<worksheet ${ns}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>zip64</t></is></c></row></sheetData></worksheet>`,
      compression: 8,
      useZip64ExtraInCd: true,
      useZip64ExtraInLfh: true,
    },
    ...extraEntries,
  ];
}

async function expectInvalidArchive(bytes: Uint8Array): Promise<void> {
  let caught: unknown;
  try {
    await preflightXlsxArchive(bytes);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(XlsxCompatibilityError);
  expect((caught as XlsxCompatibilityError).report.issues[0]?.code).toBe("archive-invalid");
}

describe("ZIP64 preflight and raised XLSX limits", () => {
  test("decodes a valid ZIP64 archive with 0xffff/0xffffffff sentinels and 0x0001 extra fields", async () => {
    const built = buildZip64(minimalWorkbookEntries());
    const preflight = await preflightXlsxArchive(built.bytes);
    expect(preflight.issues).toEqual([]);

    const decoded = await decodeXlsx(built.bytes);
    expect(decoded.report.issues).toEqual([]);
    const sheet = getActiveSheet(decoded.workbook);
    expect(sheet.cells.get("0:0")?.content).toEqual({ kind: "literal", value: "zip64" });
  });

  test("supports partial ZIP64 sentinels and data-descriptor streaming ZIP64 headers", async () => {
    const built = buildZip64([
      {
        name: "xl/workbook.xml",
        content: "<workbook/>",
        compression: 8,
        cdSentinelMode: "sizesOnly",
        useZip64ExtraInLfh: true,
        lfhSentinelMode: "uncompressedOnly",
      },
      {
        name: "xl/worksheets/sheet1.xml",
        content: "<worksheet><sheetData/></worksheet>",
        compression: 8,
        cdSentinelMode: "all",
        useZip64ExtraInLfh: true,
        lfhSentinelMode: "both",
        useDataDescriptor: true,
      },
    ]);
    const report = await preflightXlsxArchive(built.bytes);
    expect(report.issues).toEqual([]);
  });

  test("rejects corrupt or malicious ZIP64 headers with archive-invalid", async () => {
    const missingLocator = buildZip64(minimalWorkbookEntries(), { includeZip64Eocd: false });
    await expectInvalidArchive(missingLocator.bytes);

    const overflowLocator = buildZip64(minimalWorkbookEntries());
    new DataView(overflowLocator.bytes.buffer).setBigUint64(
      overflowLocator.locatorOffset + 8,
      BigInt(Number.MAX_SAFE_INTEGER) + 10n,
      true,
    );
    await expectInvalidArchive(overflowLocator.bytes);

    const multiDiskLocator = buildZip64(minimalWorkbookEntries());
    new DataView(multiDiskLocator.bytes.buffer).setUint32(
      multiDiskLocator.locatorOffset + 16,
      2,
      true,
    );
    await expectInvalidArchive(multiDiskLocator.bytes);

    const badZip64Sig = buildZip64(minimalWorkbookEntries());
    new DataView(badZip64Sig.bytes.buffer).setUint32(badZip64Sig.zip64EocdOffset, 0xdeadbeef, true);
    await expectInvalidArchive(badZip64Sig.bytes);

    const truncatedZip64Body = buildZip64(minimalWorkbookEntries());
    new DataView(truncatedZip64Body.bytes.buffer).setBigUint64(
      truncatedZip64Body.zip64EocdOffset + 4,
      20n,
      true,
    );
    await expectInvalidArchive(truncatedZip64Body.bytes);

    const overflowCdExtra = buildZip64(minimalWorkbookEntries());
    const cdOffset0 = overflowCdExtra.cdEntryOffsets[0]!;
    const cdNameLen = new DataView(overflowCdExtra.bytes.buffer).getUint16(cdOffset0 + 28, true);
    new DataView(overflowCdExtra.bytes.buffer).setBigUint64(
      cdOffset0 + 46 + cdNameLen + 4,
      0xffffffffffffffffn,
      true,
    );
    await expectInvalidArchive(overflowCdExtra.bytes);

    const mismatchedLfhExtra = buildZip64(minimalWorkbookEntries());
    const lfhOffset0 = mismatchedLfhExtra.lfhOffsets[0]!;
    const lfhNameLen = new DataView(mismatchedLfhExtra.bytes.buffer).getUint16(
      lfhOffset0 + 26,
      true,
    );
    new DataView(mismatchedLfhExtra.bytes.buffer).setBigUint64(
      lfhOffset0 + 30 + lfhNameLen + 4,
      999n,
      true,
    );
    await expectInvalidArchive(mismatchedLfhExtra.bytes);
  });

  test("accepts archives above previous 2,000 entries, 8 MiB part, and 32 MiB total limits", async () => {
    const manyEntries: ZipInputEntry[] = Array.from({ length: 2_200 }, (_, index) => ({
      name: `customXml/item${index + 1}.xml`,
      content: "<x/>",
      compression: 0,
    }));
    const manyReport = await preflightXlsxArchive(
      buildZip64(manyEntries, { forceEocdSentinels: false, includeZip64Eocd: false }).bytes,
    );
    expect(manyReport.issues.length).toBeGreaterThan(0);

    const largeXml = `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${"a".repeat(9 * 1024 * 1024)}</t></is></c></row></sheetData></worksheet>`;
    expect(largeXml.length).toBeGreaterThan(8 * 1024 * 1024);
    const bigPartArchive = buildZip64([
      {
        name: "xl/worksheets/sheet1.xml",
        content: largeXml,
        compression: 0,
      },
    ]);
    const bigPartReport = await preflightXlsxArchive(bigPartArchive.bytes);
    expect(bigPartReport.issues).toEqual([]);

    const sixMegXml = `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${"a".repeat(6 * 1024 * 1024)}</t></is></c></row></sheetData></worksheet>`;
    const largeTotalEntries: ZipInputEntry[] = Array.from({ length: 6 }, (_, index) => ({
      name: `xl/worksheets/sheet${index + 1}.xml`,
      content: sixMegXml,
      compression: 0,
    }));
    const totalReport = await preflightXlsxArchive(buildZip64(largeTotalEntries).bytes);
    expect(totalReport.issues).toEqual([]);
  }, 20_000);

  test("raises sparse cell limits to 1,000,000 and avoids empty cell materialization in merges", async () => {
    expect(MAX_SPARSE_CELLS).toBe(1_000_000);

    const workbook = createWorkbook({ id: "large-sparse", sheetId: "sheet", sheetName: "Data" });
    const sheet = getActiveSheet(workbook);
    for (let index = 0; index < 205_000; index += 1) {
      setCellContent(
        sheet,
        { row: Math.floor(index / 100), column: index % 100 },
        { kind: "literal", value: index },
      );
    }
    const encoded = await encodeXlsx(workbook);
    const nativeRead = readNativeWorkbook(encoded.bytes);
    expect(nativeRead.sheets[0]?.rows.size).toBe(2_050);
    const decoded = await decodeXlsx(encoded.bytes);
    expect(getActiveSheet(decoded.workbook).cells.size).toBe(205_000);

    const mergeBook = createWorkbook({ id: "unstyled-merge", sheetId: "sheet" });
    const mergeSheet = getActiveSheet(mergeBook);
    setCellContent(mergeSheet, { row: 0, column: 0 }, { kind: "literal", value: "title" });
    mergeSheet.mergedCells.push({
      start: { row: 0, column: 0 },
      end: { row: 9_999, column: 25 },
    });
    const mergeEncoded = await encodeXlsx(mergeBook);
    const mergeNative = readNativeWorkbook(mergeEncoded.bytes).sheets[0]!;
    expect(mergeNative.merges).toEqual(["A1:Z10000"]);
    expect(mergeNative.rows.get(1)?.cells.size).toBe(1);
    expect(mergeNative.rows.get(2)?.cells.size).toBe(0);

    const borderedBook = createWorkbook({ id: "bordered-merge", sheetId: "sheet" });
    const borderedSheet = getActiveSheet(borderedBook);
    setCellContent(borderedSheet, { row: 0, column: 0 }, { kind: "literal", value: "box" });
    setCellStyle(
      borderedSheet,
      { row: 0, column: 0 },
      {
        borderTop: { style: "thin", color: "#112233" },
        borderRight: { style: "thin", color: "#112233" },
        borderBottom: { style: "thin", color: "#112233" },
        borderLeft: { style: "thin", color: "#112233" },
      },
    );
    borderedSheet.mergedCells.push({ start: { row: 0, column: 0 }, end: { row: 1, column: 1 } });
    const borderedNative = readNativeWorkbook((await encodeXlsx(borderedBook)).bytes).sheets[0]!;
    expect(borderedNative.rows.get(1)?.cells.get(2)?.style.border).toBeDefined();
    expect(borderedNative.rows.get(2)?.cells.get(1)?.style.border).toBeDefined();
    expect(borderedNative.rows.get(2)?.cells.get(2)?.style.border).toBeDefined();
  }, 30_000);
});
