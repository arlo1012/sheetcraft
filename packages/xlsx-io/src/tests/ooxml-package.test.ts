import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { describe, expect, test, vi } from "vitest";
import {
  createSheet,
  createWorkbook,
  getActiveSheet,
  insertSheet,
  setCellContent,
  setCellNote,
  setCellStyle,
  setColumnWidth,
  setRowHeight,
} from "@sheetcraft/core/workbook";
import { nativeColumnFixture } from "./charts/native-column-fixture.js";

describe("OoxmlPackage single-pass codec & P0 optimizations", () => {
  test("decodeWithNativeXlsx unzips once and encodeWithNativeXlsx zips once", async () => {
    vi.resetModules();
    const actualFflate = await vi.importActual<typeof import("fflate/browser")>("fflate/browser");
    const unzipSpy = vi.fn(actualFflate.unzipSync);
    const zipSpy = vi.fn(actualFflate.zipSync);
    vi.doMock("fflate/browser", () => ({
      ...actualFflate,
      unzipSync: unzipSpy,
      zipSync: zipSpy,
    }));

    try {
      const { encodeWithNativeXlsx, decodeWithNativeXlsx } = await import("../codec.js");

      const workbook = createWorkbook({ id: "w", sheetId: "s", sheetName: "Data" });
      const sheet = getActiveSheet(workbook);
      for (let row = 0; row < 20; row += 1) {
        setCellContent(sheet, { row, column: 0 }, { kind: "literal", value: row });
      }
      setRowHeight(sheet, 1, 30);
      setColumnWidth(sheet, 0, 120);
      setCellNote(
        sheet,
        { row: 10, column: 2 },
        {
          text: "Positioned note",
          box: { offsetX: 12, offsetY: 18, width: 160, height: 80 },
        },
      );

      unzipSpy.mockClear();
      zipSpy.mockClear();
      const encoded = await encodeWithNativeXlsx(workbook);
      expect(zipSpy).toHaveBeenCalledTimes(1);
      expect(unzipSpy).toHaveBeenCalledTimes(0);

      unzipSpy.mockClear();
      zipSpy.mockClear();
      const decoded = await decodeWithNativeXlsx(encoded.bytes);
      expect(unzipSpy).toHaveBeenCalledTimes(1);
      expect(zipSpy).toHaveBeenCalledTimes(0);

      const restored = getActiveSheet(decoded.workbook);
      expect(restored.cells.get("10:2")?.note?.box).toEqual({
        offsetX: 12,
        offsetY: 18,
        width: 160,
        height: 80,
      });
    } finally {
      vi.doUnmock("fflate/browser");
      vi.resetModules();
    }
  }, 15_000);

  test("decodeXlsx skips fflate.unzipSync while matching output and enforcing XML/rels checks", async () => {
    vi.resetModules();
    const actualFflate = await vi.importActual<typeof import("fflate/browser")>("fflate/browser");
    const unzipSpy = vi.fn(actualFflate.unzipSync);
    vi.doMock("fflate/browser", () => ({
      ...actualFflate,
      unzipSync: unzipSpy,
    }));

    try {
      const { decodeXlsx, encodeXlsx, XlsxCompatibilityError } = await import("../index.js");
      const { decodeWithNativeXlsx } = await import("../codec.js");

      const workbook = createWorkbook({ id: "w-single", sheetId: "s-single", sheetName: "Data" });
      const sheet = getActiveSheet(workbook);
      setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: "Hello" });
      setCellContent(
        sheet,
        { row: 1, column: 0 },
        { kind: "formula", formula: { source: "=1+2" } },
      );
      setRowHeight(sheet, 1, 30);
      setColumnWidth(sheet, 0, 120);
      setCellNote(
        sheet,
        { row: 2, column: 1 },
        { text: "Note", box: { offsetX: 10, offsetY: 12, width: 120, height: 60 } },
      );

      const encoded = await encodeXlsx(workbook);

      unzipSpy.mockClear();
      const decoded = await decodeXlsx(encoded.bytes);
      expect(unzipSpy).toHaveBeenCalledTimes(0);

      const direct = await decodeWithNativeXlsx(encoded.bytes);
      const { id: _decodedId, ...decodedSnapshot } = serializeWorkbook(decoded.workbook);
      const { id: _directId, ...directSnapshot } = serializeWorkbook(direct.workbook);
      expect(decodedSnapshot).toEqual(directSnapshot);
      expect(decoded.report).toEqual(direct.report);

      const baseEntries = actualFflate.unzipSync(encoded.bytes);

      const deepOpen = Array.from({ length: 130 }, (_, index) => `<n${index}>`).join("");
      const deepClose = Array.from({ length: 130 }, (_, index) => `</n${129 - index}>`).join("");
      const deepBytes = actualFflate.zipSync({
        ...baseEntries,
        "xl/styles.xml": actualFflate.strToU8(
          `<?xml version="1.0" encoding="UTF-8"?><styleSheet>${deepOpen}${deepClose}</styleSheet>`,
        ),
      });
      unzipSpy.mockClear();
      await expect(decodeXlsx(deepBytes)).rejects.toThrow(/nesting limit/i);
      expect(unzipSpy).toHaveBeenCalledTimes(0);

      const controlBytes = actualFflate.zipSync({
        ...baseEntries,
        "xl/styles.xml": actualFflate.strToU8(
          `<?xml version="1.0" encoding="UTF-8"?><styleSheet>\x01</styleSheet>`,
        ),
      });
      unzipSpy.mockClear();
      await expect(decodeXlsx(controlBytes)).rejects.toThrow(/Unsupported XLSX XML encoding/i);
      expect(unzipSpy).toHaveBeenCalledTimes(0);

      const externalRelEntries = {
        ...baseEntries,
        "xl/_rels/workbook.xml.rels": actualFflate.strToU8(
          `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="https://example.com/sheet.xml" TargetMode="External"/></Relationships>`,
        ),
      };
      const externalRelBytes = actualFflate.zipSync(externalRelEntries);
      unzipSpy.mockClear();
      await expect(decodeXlsx(externalRelBytes)).rejects.toBeInstanceOf(XlsxCompatibilityError);
      await expect(decodeWithNativeXlsx(externalRelEntries)).rejects.toThrow(
        /External XLSX content/i,
      );
      expect(unzipSpy).toHaveBeenCalledTimes(0);
    } finally {
      vi.doUnmock("fflate/browser");
      vi.resetModules();
    }
  }, 15_000);

  test("computes sparse note box offsets accurately for high row indices", async () => {
    const { encodeXlsx, decodeXlsx } = await import("../index.js");
    const workbook = createWorkbook({ id: "w2", sheetId: "s2", sheetName: "Notes" });
    const sheet = getActiveSheet(workbook);
    setRowHeight(sheet, 2, 42);
    setRowHeight(sheet, 500, 36);
    setColumnWidth(sheet, 1, 150);
    setCellNote(
      sheet,
      { row: 10_000, column: 3 },
      {
        text: "High row note",
        box: { offsetX: 15, offsetY: 25, width: 180, height: 90 },
      },
    );

    const encoded = await encodeXlsx(workbook);
    const decoded = await decodeXlsx(encoded.bytes);
    const restored = getActiveSheet(decoded.workbook);
    expect(restored.cells.get("10000:3")?.note?.box).toEqual({
      offsetX: 15,
      offsetY: 25,
      width: 180,
      height: 90,
    });
  });

  test("preflightAndExtractXlsxArchive handles UTF-8 filenames and rejects null-byte or mismatched UTF-8 flags", async () => {
    const { strToU8, zipSync } = await import("fflate/browser");
    const { preflightAndExtractXlsxArchive } = await import("../zip-preflight.js");
    const { XlsxCompatibilityError } = await import("../index.js");

    const utf8Zip = zipSync({
      "docProps/信息.xml": strToU8('<?xml version="1.0" encoding="UTF-8"?><Properties/>'),
    });
    const extracted = await preflightAndExtractXlsxArchive(utf8Zip);
    expect(Object.hasOwn(extracted.entries, "docProps/信息.xml")).toBe(true);

    const mismatch = new Uint8Array(utf8Zip);
    // Flip bit 11 (0x0800) in the local file header flags at offset 6.
    const view = new DataView(mismatch.buffer);
    view.setUint16(6, view.getUint16(6, true) ^ 0x0800, true);
    await expect(preflightAndExtractXlsxArchive(mismatch)).rejects.toBeInstanceOf(
      XlsxCompatibilityError,
    );

    const nullNameZip = zipSync({
      "xl/work\0book.xml": strToU8("<workbook/>"),
    });
    await expect(preflightAndExtractXlsxArchive(nullNameZip)).rejects.toBeInstanceOf(
      XlsxCompatibilityError,
    );
  });

  test("seeds OoxmlPackage textCache and avoids duplicate parseXml calls across decodeXlsx", async () => {
    vi.resetModules();
    const actualFflate = await vi.importActual<typeof import("fflate/browser")>("fflate/browser");
    const actualPivotXml =
      await vi.importActual<typeof import("../pivot-xml.js")>("../pivot-xml.js");
    const strFromU8Spy = vi.fn(actualFflate.strFromU8);
    const parseXmlSpy = vi.fn(actualPivotXml.parseXml);

    vi.doMock("fflate/browser", () => ({
      ...actualFflate,
      strFromU8: strFromU8Spy,
    }));
    vi.doMock("../pivot-xml.js", () => ({
      ...actualPivotXml,
      parseXml: parseXmlSpy,
    }));

    try {
      const { encodeXlsx, decodeXlsx } = await import("../index.js");
      const { OoxmlPackage } = await import("../ooxml-package.js");
      const { preflightAndExtractXlsxArchive } = await import("../zip-preflight.js");
      const { collectNativeChartParts } = await import("../chart-package-parts.js");

      const workbook = createWorkbook({ id: "w-cache", sheetId: "s1", sheetName: "First" });
      const first = getActiveSheet(workbook);
      setCellContent(first, { row: 0, column: 0 }, { kind: "literal", value: 42 });
      setCellStyle(first, { row: 0, column: 0 }, { bold: true, textColor: "#112233" });
      const second = createSheet("Second", "s2");
      insertSheet(workbook, second);
      setCellContent(
        second,
        { row: 0, column: 0 },
        { kind: "formula", formula: { source: "=1+1" } },
      );

      const encoded = await encodeXlsx(workbook);
      const rawEntries = actualFflate.unzipSync(encoded.bytes);
      const preDecoded = new Map([
        ["xl/workbook.xml", actualFflate.strFromU8(rawEntries["xl/workbook.xml"]!)],
      ]);

      // 1. Constructor, fromValidatedEntries, and fromValidatedBytes seed textCache without strFromU8.
      strFromU8Spy.mockClear();
      const seeded = new OoxmlPackage(rawEntries, undefined, preDecoded);
      expect(seeded.getText("xl/workbook.xml")).toBe(preDecoded.get("xl/workbook.xml"));
      expect(strFromU8Spy).not.toHaveBeenCalled();

      strFromU8Spy.mockClear();
      const validated = OoxmlPackage.fromValidatedEntries(rawEntries, preDecoded);
      expect(validated.getText("xl/workbook.xml")).toBe(preDecoded.get("xl/workbook.xml"));
      expect(validated.getText("xl/worksheets/sheet1.xml")).toContain("<worksheet");
      expect(validated.getText("xl/styles.xml")).toContain("<styleSheet");
      expect(validated.getValidatedXml("xl/styles.xml")).toBeDefined();
      expect(validated.getValidatedXml("xl/theme/theme1.xml")).toBeDefined();
      expect(strFromU8Spy).not.toHaveBeenCalled();

      strFromU8Spy.mockClear();
      const validatedFromBytes = OoxmlPackage.fromValidatedBytes(encoded.bytes);
      expect(validatedFromBytes.getText("xl/workbook.xml")).toContain("<workbook");
      expect(validatedFromBytes.getText("xl/worksheets/sheet1.xml")).toContain("<worksheet");
      expect(validatedFromBytes.getValidatedXml("xl/styles.xml")).toBeDefined();
      expect(strFromU8Spy).not.toHaveBeenCalled();

      // 2. preflightAndExtractXlsxArchive preserves exact-case keys in decodedTexts.
      const preflighted = await preflightAndExtractXlsxArchive(encoded.bytes);
      expect(preflighted.decodedTexts.has("[Content_Types].xml")).toBe(true);
      expect(preflighted.decodedTexts.has("[content_types].xml")).toBe(false);
      expect(preflighted.decodedTexts.has("xl/worksheets/sheet1.xml")).toBe(true);

      // 3. collectNativeChartParts parses each worksheet at most once in hasDrawing and uses decodedTexts.
      strFromU8Spy.mockClear();
      parseXmlSpy.mockClear();
      await collectNativeChartParts(
        preflighted.entries,
        async (part) => preflighted.entries[part],
        undefined,
        preflighted.decodedTexts,
      );
      const worksheetParsesInHasDrawing = parseXmlSpy.mock.calls.filter(
        ([input]) => typeof input === "string" && input.includes("<worksheet"),
      );
      expect(worksheetParsesInHasDrawing).toHaveLength(2);
      expect(strFromU8Spy).not.toHaveBeenCalled();

      // 4. Full decodeXlsx parses styles/theme once and each worksheet once per stage (no duplicate hasDrawing/styles/theme parses).
      parseXmlSpy.mockClear();
      const decoded = await decodeXlsx(encoded.bytes);
      const parseInputs = parseXmlSpy.mock.calls.map(([input]) => String(input));
      expect(parseInputs.filter((source) => source.includes("<styleSheet"))).toHaveLength(1);
      expect(parseInputs.filter((source) => source.includes("<a:theme"))).toHaveLength(1);
      expect(parseInputs.filter((source) => source.includes("<worksheet"))).toHaveLength(4);
      expect(decoded.workbook.sheets.size).toBe(2);
    } finally {
      vi.doUnmock("../pivot-xml.js");
      vi.doUnmock("fflate/browser");
      vi.resetModules();
    }
  }, 15_000);

  test("reuses preflight nativeCharts in decodeXlsx without re-running collectNativeChartParts", async () => {
    vi.resetModules();
    const actualChartParts = await vi.importActual<typeof import("../chart-package-parts.js")>(
      "../chart-package-parts.js",
    );
    const collectChartsSpy = vi.fn(actualChartParts.collectNativeChartParts);

    vi.doMock("../chart-package-parts.js", () => ({
      ...actualChartParts,
      collectNativeChartParts: collectChartsSpy,
    }));

    try {
      const { encodeXlsx, decodeXlsx } = await import("../index.js");
      const { workbook } = nativeColumnFixture();
      const encoded = await encodeXlsx(workbook);

      collectChartsSpy.mockClear();
      const decoded = await decodeXlsx(encoded.bytes);
      expect(collectChartsSpy).toHaveBeenCalledTimes(1);
      expect(getActiveSheet(decoded.workbook).drawings).toHaveLength(1);
    } finally {
      vi.doUnmock("../chart-package-parts.js");
      vi.resetModules();
    }
  }, 15_000);
});
