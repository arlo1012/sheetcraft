import { createWorkbook } from "@sheetcraft/core/workbook";
import { strFromU8, unzipSync } from "fflate/browser";
import { describe, expect, test } from "vitest";
import { encodeXlsx } from "../../index.js";
import type { NativeSheetData, NativeWorkbookData } from "../../native/model.js";
import { writeNativeWorkbook } from "../../native/writer.js";
import { assertNativeWorksheetName } from "../../native/writer-names.js";

function workbookWithNames(names: string[]): NativeWorkbookData {
  const sheets: NativeSheetData[] = names.map((name) => ({
    name,
    properties: {},
    rows: new Map(),
    columns: new Map(),
    merges: [],
    images: [],
  }));
  return { properties: {}, calcProperties: { fullCalcOnLoad: true }, sheets, images: [] };
}

describe("native XLSX worksheet titles", () => {
  test.each([
    "",
    "   ",
    "Data*2026",
    "Data?2026",
    "Data:2026",
    "Data\\2026",
    "Data/2026",
    "Data[2026",
    "Data]2026",
    "'Data",
    "Data'",
    "History",
    "hIsToRy",
    "A".repeat(32),
    "📊".repeat(16),
    "Data\u0001",
  ])("rejects incompatible title %j through both writer entry points", (name) => {
    expect(() => assertNativeWorksheetName(name)).toThrow(/XLSX worksheet name/);
    expect(() => writeNativeWorkbook(workbookWithNames([name]))).toThrow(/XLSX worksheet name/);
  });

  test("rejects case-insensitive duplicates before generating a package", () => {
    expect(() => assertNativeWorksheetName("dAtA", ["Data"])).toThrow(/unique/);
    expect(() => writeNativeWorkbook(workbookWithNames(["Data", "dAtA"]))).toThrow(/unique/);
  });

  test("preserves valid Unicode titles, internal apostrophes, and XML escaping", () => {
    const name = `${"📊".repeat(15)}中`;
    const entries = unzipSync(writeNativeWorkbook(workbookWithNames([name, "数据 & O'Brien"])));
    const xml = strFromU8(entries["xl/workbook.xml"]!);
    expect(xml).toContain(`name="${name}"`);
    expect(xml).toContain('name="数据 &amp; O&apos;Brien"');
  });

  test("fails public export clearly instead of returning an incompatible workbook", async () => {
    const workbook = createWorkbook({
      id: "invalid-title",
      sheetId: "sheet",
      sheetName: "Data/2026",
    });
    await expect(encodeXlsx(workbook)).rejects.toThrow(
      /XLSX worksheet name contains an invalid character/,
    );
  });
});
