import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { describe, expect, test, vi } from "vitest";
import {
  createWorkbook,
  getActiveSheet,
  setCellContent,
  setCellNote,
  setColumnWidth,
  setRowHeight,
} from "@sheetcraft/core/workbook";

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
});
