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

    vi.doUnmock("fflate/browser");
    vi.resetModules();
  });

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
});
