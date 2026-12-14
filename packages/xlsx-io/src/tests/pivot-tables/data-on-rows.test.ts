import { describe, expect, test } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { XMLParser } from "fast-xml-parser";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { createSetPivotTableCommand } from "@sheetcraft/core/commands";
import { createWorkbookSession, executeWorkbookCommand } from "@sheetcraft/core/history";
import {
  buildPivotResult,
  getPivotDetails,
  type PivotPresentation,
  type SheetPivotTable,
} from "@sheetcraft/core/pivot-tables";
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
const percent = { kind: "percent", fractionDigits: 1 } as const;

const tabular: PivotPresentation = {
  layout: "tabular",
  subtotals: "off",
  repeatLabels: true,
  blankRows: false,
  rowHeaders: true,
  columnHeaders: true,
  bandedRows: false,
  bandedColumns: false,
};

function fixture(
  rows = [
    ["Region", "Team", "Quarter", "Amount", "Units"],
    ["East", "A", "Q1", 10, 2],
    ["East", "B", "Q1", 20, 3],
    ["East", "A", "Q2", 30, 4],
    ["West", "A", "Q1", 40, 5],
  ],
  patch: Partial<SheetPivotTable> = {},
) {
  const idFactory = createSequentialIdFactory();
  const workbook = createWorkbook({ idFactory });
  const source = getActiveSheet(workbook);
  source.name = "Source";
  const output = createSheet("Report", "report");
  insertSheet(workbook, output);
  rows.forEach((row, r) =>
    row.forEach((value, column) =>
      setCellContent(source, { row: r, column }, { kind: "literal", value }),
    ),
  );
  const table: SheetPivotTable = {
    id: "data-on-rows",
    name: "DataOnRows",
    sourceSheetId: source.id,
    source: {
      start: { row: 0, column: 0 },
      end: { row: rows.length - 1, column: rows[0]!.length - 1 },
    },
    anchor: { row: 0, column: 0 },
    outputRange: null,
    rowFields: [0],
    columnFields: [2],
    values: [
      { field: 3, aggregate: "sum", caption: "Sum of Amount", numberFormat: currency },
      { field: 4, aggregate: "sum", caption: "Sum of Units", numberFormat: percent },
    ],
    filters: [],
    dataOnRows: true,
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
    presentation: tabular,
    ...patch,
  };
  const session = createWorkbookSession({ workbook, idFactory });
  executeWorkbookCommand(session, createSetPivotTableCommand(output.id, table));
  return { workbook, source, output, session, table: output.pivotTables![0]! };
}

function stripExtension(bytes: Uint8Array) {
  const entries = unzipSync(bytes);
  const path = Object.keys(entries).find((name) => /^xl\/pivotTables\/[^/]+\.xml$/.test(name))!;
  const xml = strFromU8(entries[path]!);
  entries[path] = strToU8(
    xml.replace(/<ext\b[^>]*\buri="urn:sheetcraft:pivot:1"[^>]*>[\s\S]*?<\/ext>/g, ""),
  );
  return { entries, path, xml, bytes: zipSync(entries) };
}

describe("native XLSX pivot dataOnRows and dataPosition interop", () => {
  test.each([false, true])(
    "round trips dataOnRows with multiple measures and leaf rowItems (strip=%s)",
    async (strip) => {
      const f = fixture();
      const expected = buildPivotResult(f.workbook, f.table, { useCache: true });
      const encoded = await encodeXlsx(f.workbook);
      expect(encoded.report.issues.filter((i) => i.code === "feature-omitted")).toEqual([]);
      const rawEntries = unzipSync(encoded.bytes);
      const xml = strFromU8(rawEntries["xl/pivotTables/pivotTable1.xml"]!);
      const root = parser.parse(xml).pivotTableDefinition;
      expect(root["@_dataOnRows"]).toBe("1");
      expect(root["@_dataPosition"]).toBe("1");
      expect(root.rowFields.field.map((field: Record<string, unknown>) => field["@_x"])).toEqual([
        "0",
        "-2",
      ]);
      expect(root.colFields.field["@_x"]).toBe("2");
      expect(Number(root.location["@_firstDataCol"])).toBe(2);
      expect(Number(root.rowItems["@_count"])).toBe(6);

      const bytes = strip ? stripExtension(encoded.bytes).bytes : encoded.bytes;
      const decoded = await decodeXlsx(bytes);
      expect(decoded.report.issues.filter((i) => i.code === "feature-omitted")).toEqual([]);
      const report = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!;
      const restored = report.pivotTables![0]!;
      expect(restored.dataOnRows).toBe(true);
      expect(restored.resultLayout?.labelColumns).toBe(2);
      expect(restored.resultLayout?.rowMeasureIndices).toEqual(expected.rowMeasureIndices);
      expect(restored.values[0]!.numberFormat).toEqual(currency);
      expect(restored.values[1]!.numberFormat).toEqual(percent);
      expect(buildPivotResult(decoded.workbook, restored, { useCache: true }).matrix).toEqual(
        expected.matrix,
      );
      expect(getCellStyle(report, { row: 2, column: 2 })?.numberFormat).toEqual(currency);
      expect(getCellStyle(report, { row: 3, column: 2 })?.numberFormat).toEqual(percent);
      expect(
        getPivotDetails(decoded.workbook, restored, { row: 2, column: 2 }).records,
      ).toHaveLength(2);
    },
  );

  test.each([0, 1, 2] as const)(
    "preserves dataPosition=%s across multi-rowFields without product metadata",
    async (dataPosition) => {
      const f = fixture(undefined, {
        rowFields: [0, 1],
        columnFields: [],
        dataPosition,
      });
      const expected = buildPivotResult(f.workbook, f.table, { useCache: true });
      const encoded = await encodeXlsx(f.workbook);
      const stripped = stripExtension(encoded.bytes);
      const root = parser.parse(stripped.xml).pivotTableDefinition;
      expect(root["@_dataOnRows"]).toBe("1");
      expect(root["@_dataPosition"]).toBe(String(dataPosition));
      const rowTokens = root.rowFields.field.map((field: Record<string, unknown>) =>
        Number(field["@_x"]),
      );
      expect(rowTokens.indexOf(-2)).toBe(dataPosition);
      if (dataPosition === 0) expect(root["@_rowHeaderCaption"]).toBe("Values");

      const decoded = await decodeXlsx(stripped.bytes);
      const restored = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!
        .pivotTables![0]!;
      expect(restored.dataOnRows).toBe(true);
      expect(restored.dataPosition).toBe(dataPosition);
      expect(restored.rowFields).toEqual([0, 1]);
      expect(buildPivotResult(decoded.workbook, restored, { useCache: true }).matrix).toEqual(
        expected.matrix,
      );
    },
  );

  test.each(["compact", "tabular"] as const)(
    "round trips dataOnRows in %s layout with cached leaf layout restoration",
    async (layout) => {
      const f = fixture(undefined, {
        rowFields: [0],
        columnFields: [2],
        presentation: { ...tabular, layout },
      });
      const expected = buildPivotResult(f.workbook, f.table, { useCache: true });
      const stripped = stripExtension((await encodeXlsx(f.workbook)).bytes);
      const decoded = await decodeXlsx(stripped.bytes);
      const restored = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!
        .pivotTables![0]!;
      expect(restored.presentation?.layout).toBe(layout);
      expect(restored.resultLayout?.labelColumns).toBe(layout === "compact" ? 1 : 2);
      expect(restored.resultLayout?.rowMeasureIndices).toEqual(expected.rowMeasureIndices);
      expect(buildPivotResult(decoded.workbook, restored, { useCache: true }).matrix).toEqual(
        expected.matrix,
      );
    },
  );

  test("supports dataOnRows with empty rowFields and single measure", async () => {
    const f = fixture(undefined, {
      rowFields: [],
      columnFields: [2],
      values: [{ field: 3, aggregate: "sum", caption: "Sum of Amount" }],
      dataPosition: 0,
    });
    const expected = buildPivotResult(f.workbook, f.table, { useCache: true });
    const stripped = stripExtension((await encodeXlsx(f.workbook)).bytes);
    const decoded = await decodeXlsx(stripped.bytes);
    const restored = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!
      .pivotTables![0]!;
    expect(restored.dataOnRows).toBe(true);
    expect(restored.dataPosition).toBe(0);
    expect(restored.rowFields).toEqual([]);
    expect(buildPivotResult(decoded.workbook, restored, { useCache: true }).matrix).toEqual(
      expected.matrix,
    );
  });

  test("imports external Excel compressed repeat rowItems with dataOnRows", async () => {
    const f = fixture(undefined, {
      rowFields: [0],
      columnFields: [2],
    });
    const expected = buildPivotResult(f.workbook, f.table, { useCache: true });
    const stripped = stripExtension((await encodeXlsx(f.workbook)).bytes);
    // Replace uncompressed rowItems with Excel's r="1" repeated prefix form.
    stripped.entries[stripped.path] = strToU8(
      strFromU8(stripped.entries[stripped.path]!).replace(
        /<rowItems\b[^>]*>[\s\S]*?<\/rowItems>/,
        '<rowItems count="6"><i><x v="0"/><x v="0"/></i><i r="1" i="1"><x v="1"/></i><i><x v="1"/><x v="0"/></i><i r="1" i="1"><x v="1"/></i><i t="grand"><x/></i><i t="grand" i="1"><x v="1"/></i></rowItems>',
      ),
    );
    const decoded = await decodeXlsx(zipSync(stripped.entries));
    const report = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!;
    const restored = report.pivotTables![0]!;
    expect(restored.resultLayout?.rowMeasureIndices).toEqual(expected.rowMeasureIndices);
    expect(getCellValue(report, { row: 2, column: 2 })).toBe(30);
    expect(getCellValue(report, { row: 3, column: 2 })).toBe(5);
  });

  test("external native edits to dataOnRows and dataPosition override stale metadata", async () => {
    const f = fixture(undefined, {
      rowFields: [0, 1],
      columnFields: [],
      dataPosition: 2,
    });
    const encoded = await encodeXlsx(f.workbook);
    const entries = unzipSync(encoded.bytes);
    const pivotPath = "xl/pivotTables/pivotTable1.xml";
    const edited = strFromU8(entries[pivotPath]!)
      .replace('dataPosition="2"', 'dataPosition="0"')
      .replace(
        '<rowFields count="3"><field x="0"/><field x="1"/><field x="-2"/></rowFields>',
        '<rowFields count="3"><field x="-2"/><field x="0"/><field x="1"/></rowFields>',
      );
    entries[pivotPath] = strToU8(edited);
    const decoded = await decodeXlsx(zipSync(entries));
    const restored = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!
      .pivotTables![0]!;
    expect(restored.dataOnRows).toBe(true);
    expect(restored.dataPosition).toBe(0);
  });
});
