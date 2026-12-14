import { describe, expect, test } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { XMLParser } from "fast-xml-parser";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { createSetPivotTableCommand } from "@sheetcraft/core/commands";
import { createWorkbookSession, executeWorkbookCommand } from "@sheetcraft/core/history";
import { datePartsToExcelSerial } from "@sheetcraft/core/formula";
import { buildPivotResult, type SheetPivotTable } from "@sheetcraft/core/pivot-tables";
import {
  createWorkbook,
  createSheet,
  getActiveSheet,
  getCellStyle,
  getCellValue,
  insertSheet,
  setCellContent,
} from "@sheetcraft/core/workbook";
import { decodeXlsx, encodeXlsx } from "../../index.js";

const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true });
const currency = { kind: "currency", currency: "USD", fractionDigits: 2 } as const;

function fixture(patch: Partial<SheetPivotTable> = {}) {
  const idFactory = createSequentialIdFactory();
  const workbook = createWorkbook({ idFactory });
  const source = getActiveSheet(workbook);
  source.name = "Source";
  const output = createSheet("Report", "report");
  insertSheet(workbook, output);
  [
    ["Region", "Quarter", "Amount", "Units"],
    ["East", "Q1", 10, 2],
    ["East", "Q1", 20, 3],
    ["East", "Q2", 30, 5],
    ["West", "Q1", 40, 4],
  ].forEach((row, r) =>
    row.forEach((value, column) =>
      setCellContent(source, { row: r, column }, { kind: "literal", value }),
    ),
  );
  const table: SheetPivotTable = {
    id: "calc-pivot",
    name: "CalcPivot",
    sourceSheetId: source.id,
    source: { start: { row: 0, column: 0 }, end: { row: 4, column: 3 } },
    anchor: { row: 0, column: 0 },
    outputRange: null,
    rowFields: [0],
    columnFields: [1],
    values: [{ field: 2, aggregate: "sum", caption: "Sum of Amount" }],
    filters: [],
    sort: "source",
    rowTotals: true,
    columnTotals: true,
    includeHidden: true,
    totalLabel: "Grand Total",
    emptyLabel: "(blank)",
    reportLayout: {
      rowLabel: "Row",
      columnLabel: "Column",
      allLabel: "(All)",
      multipleLabel: "(Multiple Items)",
    },
    presentation: {
      layout: "tabular",
      subtotals: "off",
      repeatLabels: true,
      blankRows: false,
      rowHeaders: true,
      columnHeaders: true,
      bandedRows: false,
      bandedColumns: false,
    },
    ...patch,
  };
  const session = createWorkbookSession({ workbook, idFactory });
  executeWorkbookCommand(session, createSetPivotTableCommand(output.id, table));
  return { workbook, source, output, table: output.pivotTables![0]! };
}

function stripExtension(bytes: Uint8Array) {
  const entries = unzipSync(bytes);
  const pivotPath = Object.keys(entries).find((name) =>
    /^xl\/pivotTables\/[^/]+\.xml$/.test(name),
  )!;
  entries[pivotPath] = strToU8(
    strFromU8(entries[pivotPath]!).replace(
      /<ext\b[^>]*\buri="urn:sheetcraft:pivot:1"[^>]*>[\s\S]*?<\/ext>/g,
      "",
    ),
  );
  return { entries, bytes: zipSync(entries) };
}

describe("native XLSX calculated fields and calculated items interop", () => {
  test.each([false, true])(
    "round trips calculatedFields linked via fld and calculatedField name (strip=%s)",
    async (strip) => {
      const f = fixture({
        calculatedFields: [
          {
            name: "AvgPrice",
            formula: "=IF(Units = 0, 0, Amount / Units)",
            numberFormat: currency,
          },
          { name: "DoublePrice", formula: "=AvgPrice * 2" },
        ],
        values: [
          { field: 2, aggregate: "sum", caption: "Sum of Amount" },
          { field: 4, aggregate: "sum", caption: "Avg Price" },
          { field: 0, calculatedField: "DoublePrice", aggregate: "sum", caption: "Double" },
        ],
      });
      const expected = buildPivotResult(f.workbook, f.table, { useCache: true });
      const encoded = await encodeXlsx(f.workbook);
      expect(encoded.report.issues.filter((i) => i.code === "feature-omitted")).toEqual([]);
      const entries = unzipSync(encoded.bytes);
      const cacheRoot = parser.parse(
        strFromU8(entries["xl/pivotCache/pivotCacheDefinition1.xml"]!),
      ).pivotCacheDefinition;
      expect(cacheRoot.cacheFields.cacheField).toHaveLength(6);
      expect(cacheRoot.cacheFields.cacheField[4]).toMatchObject({
        "@_name": "AvgPrice",
        "@_databaseField": "0",
        "@_formula": "IF(Units = 0, 0, Amount / Units)",
      });
      expect(Number(cacheRoot.cacheFields.cacheField[4]["@_numFmtId"])).toBeGreaterThanOrEqual(164);
      expect(cacheRoot.cacheFields.cacheField[5]).toMatchObject({
        "@_name": "DoublePrice",
        "@_databaseField": "0",
        "@_formula": "AvgPrice * 2",
      });
      const records = parser.parse(strFromU8(entries["xl/pivotCache/pivotCacheRecords1.xml"]!))
        .pivotCacheRecords.r;
      for (const r of records) expect(r.x).toHaveLength(4);
      const pivotRoot = parser.parse(
        strFromU8(entries["xl/pivotTables/pivotTable1.xml"]!),
      ).pivotTableDefinition;
      expect(
        pivotRoot.dataFields.dataField.map((df: Record<string, unknown>) => df["@_fld"]),
      ).toEqual(["2", "4", "5"]);

      const decoded = await decodeXlsx(strip ? stripExtension(encoded.bytes).bytes : encoded.bytes);
      expect(decoded.report.issues.filter((i) => i.code === "feature-omitted")).toEqual([]);
      const report = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!;
      const restored = report.pivotTables![0]!;
      expect(restored.calculatedFields).toEqual([
        { name: "AvgPrice", formula: "=IF(Units = 0, 0, Amount / Units)", numberFormat: currency },
        { name: "DoublePrice", formula: "=AvgPrice * 2" },
      ]);
      if (strip) {
        expect(restored.values[1]!.calculatedField).toBe("AvgPrice");
      } else {
        expect(restored.values[1]!.field).toBe(4);
      }
      expect(restored.values[2]!.calculatedField).toBe("DoublePrice");
      expect(buildPivotResult(decoded.workbook, restored, { useCache: true }).matrix).toEqual(
        expected.matrix,
      );
      expect(getCellStyle(report, { row: expected.dataRows[0]!, column: 2 })?.numberFormat).toEqual(
        currency,
      );
    },
  );

  test.each([false, true])(
    "round trips calculatedItems and solveOrder across rows and columns (strip=%s)",
    async (strip) => {
      const f = fixture({
        calculatedItems: [
          { field: 0, name: "Delta", formula: "=West - East", solveOrder: 1 },
          { field: 1, name: "Growth", formula: "=(Q2 - Q1) / Q1", solveOrder: 2 },
        ],
      });
      const expected = buildPivotResult(f.workbook, f.table, { useCache: true });
      expect(expected.matrix[4]).toEqual(["Delta", 10, -30, -4, -20]);
      const encoded = await encodeXlsx(f.workbook);
      expect(encoded.report.issues.filter((i) => i.code === "feature-omitted")).toEqual([]);
      const entries = unzipSync(encoded.bytes);
      const cacheRoot = parser.parse(
        strFromU8(entries["xl/pivotCache/pivotCacheDefinition1.xml"]!),
      ).pivotCacheDefinition;
      expect(Number(cacheRoot.calculatedItems["@_count"])).toBe(2);
      expect(cacheRoot.calculatedItems.calculatedItem[0]).toMatchObject({
        "@_field": "0",
        "@_formula": "West - East",
        "@_solveOrder": "1",
      });
      expect(cacheRoot.calculatedItems.calculatedItem[1]).toMatchObject({
        "@_field": "1",
        "@_formula": "(Q2 - Q1) / Q1",
        "@_solveOrder": "2",
      });

      const decoded = await decodeXlsx(strip ? stripExtension(encoded.bytes).bytes : encoded.bytes);
      expect(decoded.report.issues.filter((i) => i.code === "feature-omitted")).toEqual([]);
      const restored = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!
        .pivotTables![0]!;
      expect(restored.calculatedItems).toEqual(f.table.calculatedItems);
      expect(buildPivotResult(decoded.workbook, restored, { useCache: true }).matrix).toEqual(
        expected.matrix,
      );
    },
  );

  test("combines dataOnRows, multi-level date groups, calculated fields, and calculated items cleanly", async () => {
    const idFactory = createSequentialIdFactory();
    const workbook = createWorkbook({ idFactory });
    const source = getActiveSheet(workbook);
    source.name = "Source";
    const output = createSheet("Combined", "combined");
    insertSheet(workbook, output);
    const d1 = datePartsToExcelSerial(
      { year: 2024, month: 1, day: 15, hour: 0, minute: 0, second: 0, millisecond: 0 },
      "1900",
    );
    const d2 = datePartsToExcelSerial(
      { year: 2025, month: 1, day: 15, hour: 0, minute: 0, second: 0, millisecond: 0 },
      "1900",
    );
    [
      ["Region", "Date", "Amount", "Units"],
      ["East", d1, 10, 2],
      ["West", d2, 40, 4],
    ].forEach((row, r) =>
      row.forEach((value, column) =>
        setCellContent(source, { row: r, column }, { kind: "literal", value }),
      ),
    );
    const table: SheetPivotTable = {
      id: "combined",
      name: "Combined",
      sourceSheetId: source.id,
      source: { start: { row: 0, column: 0 }, end: { row: 2, column: 3 } },
      anchor: { row: 0, column: 0 },
      outputRange: null,
      groups: [
        { field: 4, baseField: 1, kind: "date", unit: "years", start: d1, end: d2, interval: 1 },
        {
          field: 5,
          baseField: 1,
          parentUnit: "years",
          kind: "date",
          unit: "months",
          start: d1,
          end: d2,
          interval: 1,
        },
      ],
      calculatedFields: [{ name: "UnitPrice", formula: "=Amount / Units" }],
      calculatedItems: [{ field: 0, name: "TotalRegions", formula: "=East + West" }],
      rowFields: [0, 4],
      columnFields: [5],
      dataOnRows: true,
      dataPosition: 1,
      values: [
        { field: 2, aggregate: "sum", caption: "Sum of Amount" },
        { field: 0, calculatedField: "UnitPrice", aggregate: "sum", caption: "Unit Price" },
      ],
      filters: [],
      sort: "source",
      rowTotals: true,
      columnTotals: true,
      includeHidden: true,
      totalLabel: "Grand Total",
      emptyLabel: "(blank)",
      reportLayout: {
        rowLabel: "Row",
        columnLabel: "Column",
        allLabel: "(All)",
        multipleLabel: "(Multiple Items)",
      },
      presentation: {
        layout: "tabular",
        subtotals: "off",
        repeatLabels: true,
        blankRows: false,
        rowHeaders: true,
        columnHeaders: true,
        bandedRows: false,
        bandedColumns: false,
      },
    };
    const session = createWorkbookSession({ workbook, idFactory });
    executeWorkbookCommand(session, createSetPivotTableCommand(output.id, table));
    const expected = buildPivotResult(workbook, output.pivotTables![0]!, { useCache: true });

    const stripped = stripExtension((await encodeXlsx(workbook)).bytes);
    const decoded = await decodeXlsx(stripped.bytes);
    expect(decoded.report.issues.filter((i) => i.code === "feature-omitted")).toEqual([]);
    const restored = [...decoded.workbook.sheets.values()].find((s) => s.name === "Combined")!
      .pivotTables![0]!;
    expect(buildPivotResult(decoded.workbook, restored, { useCache: true }).matrix).toEqual(
      expected.matrix,
    );
  });

  test("external native edits to calculated formulas override stale product metadata", async () => {
    const f = fixture({
      calculatedFields: [{ name: "Calc", formula: "=Amount * 2" }],
      values: [{ field: 4, aggregate: "sum", caption: "Calc" }],
    });
    const encoded = await encodeXlsx(f.workbook);
    const entries = unzipSync(encoded.bytes);
    const cachePath = "xl/pivotCache/pivotCacheDefinition1.xml";
    entries[cachePath] = strToU8(
      strFromU8(entries[cachePath]!).replace('formula="Amount * 2"', 'formula="Amount * 3"'),
    );
    const decoded = await decodeXlsx(zipSync(entries));
    const restored = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!
      .pivotTables![0]!;
    expect(restored.calculatedFields).toEqual([{ name: "Calc", formula: "=Amount * 3" }]);
    expect(
      getCellValue(
        [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!,
        { row: 2, column: 1 },
      ),
    ).toBe(60);
  });
});
