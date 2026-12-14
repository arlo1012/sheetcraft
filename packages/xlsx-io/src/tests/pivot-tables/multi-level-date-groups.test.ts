import { describe, expect, test } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { XMLParser } from "fast-xml-parser";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { createSetPivotTableCommand } from "@sheetcraft/core/commands";
import { createWorkbookSession, executeWorkbookCommand } from "@sheetcraft/core/history";
import { datePartsToExcelSerial } from "@sheetcraft/core/formula";
import {
  buildPivotResult,
  getPivotDetails,
  type PivotFieldGroup,
  type SheetPivotTable,
} from "@sheetcraft/core/pivot-tables";
import {
  createWorkbook,
  createSheet,
  getActiveSheet,
  getCellValue,
  insertSheet,
  setCellContent,
} from "@sheetcraft/core/workbook";
import { decodeXlsx, encodeXlsx } from "../../index.js";

const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true });

function serial(year: number, month: number, day: number, hour = 0, minute = 0, second = 0) {
  return datePartsToExcelSerial({ year, month, day, hour, minute, second, millisecond: 0 }, "1900");
}

function fixture(
  groups: PivotFieldGroup[],
  patch: Partial<SheetPivotTable> = {},
  headers = ["Region", "Date", "Amount"],
) {
  const idFactory = createSequentialIdFactory();
  const workbook = createWorkbook({ idFactory });
  const source = getActiveSheet(workbook);
  source.name = "Source";
  const output = createSheet("Report", "report");
  insertSheet(workbook, output);
  const rows = [
    headers,
    ["East", serial(2024, 1, 10, 9, 15, 30), 10],
    ["East", serial(2024, 4, 20, 14, 45, 10), 20],
    ["West", serial(2025, 1, 5, 9, 15, 30), 30],
  ];
  rows.forEach((row, r) =>
    row.forEach((value, column) =>
      setCellContent(source, { row: r, column }, { kind: "literal", value: value! }),
    ),
  );
  const table: SheetPivotTable = {
    id: "multi-date",
    name: "MultiDate",
    sourceSheetId: source.id,
    source: { start: { row: 0, column: 0 }, end: { row: 3, column: 2 } },
    anchor: { row: 0, column: 0 },
    outputRange: null,
    groups,
    rowFields: groups.map((g) => g.field),
    columnFields: [],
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
      subtotals: "bottom",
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

describe("native XLSX multi-level date auto-grouping interop", () => {
  test.each([false, true])(
    "round trips Years/Quarters/Months virtual hierarchy with par chain and physical-width records (strip=%s)",
    async (strip) => {
      const start = serial(2024, 1, 1);
      const end = serial(2025, 12, 31);
      const groups: PivotFieldGroup[] = [
        { field: 3, baseField: 1, kind: "date", unit: "years", start, end, interval: 1 },
        {
          field: 4,
          baseField: 1,
          parentUnit: "years",
          kind: "date",
          unit: "quarters",
          start,
          end,
          interval: 1,
        },
        {
          field: 5,
          baseField: 1,
          parentUnit: "quarters",
          kind: "date",
          unit: "months",
          start,
          end,
          interval: 1,
        },
      ];
      const f = fixture(groups, {
        rowFields: [3, 4],
        columnFields: [5],
        filters: [{ field: 0, all: false, values: ["East"] }],
        axisFilters: [{ axis: "rows", field: 4, values: ["Q1", "Q2"] }],
      });
      const expected = buildPivotResult(f.workbook, f.table, { useCache: true });
      const encoded = await encodeXlsx(f.workbook);
      expect(encoded.report.issues.filter((i) => i.code === "feature-omitted")).toEqual([]);
      const entries = unzipSync(encoded.bytes);
      const cacheXml = strFromU8(entries["xl/pivotCache/pivotCacheDefinition1.xml"]!);
      const recordsXml = strFromU8(entries["xl/pivotCache/pivotCacheRecords1.xml"]!);
      const pivotXml = strFromU8(entries["xl/pivotTables/pivotTable1.xml"]!);

      const cacheRoot = parser.parse(cacheXml).pivotCacheDefinition;
      const cacheFields = cacheRoot.cacheFields.cacheField;
      expect(cacheFields).toHaveLength(6);
      expect(cacheFields[1].sharedItems["@_containsDate"]).toBe("1");
      expect(cacheFields[3]["@_databaseField"]).toBe("0");
      expect(cacheFields[3]["@_name"]).toBe("Years");
      expect(cacheFields[3].fieldGroup["@_base"]).toBe("1");
      expect(cacheFields[3].fieldGroup["@_par"]).toBeUndefined();
      expect(cacheFields[4]["@_databaseField"]).toBe("0");
      expect(cacheFields[4].fieldGroup["@_base"]).toBe("1");
      expect(cacheFields[4].fieldGroup["@_par"]).toBe("3");
      expect(cacheFields[5]["@_databaseField"]).toBe("0");
      expect(cacheFields[5].fieldGroup["@_base"]).toBe("1");
      expect(cacheFields[5].fieldGroup["@_par"]).toBe("4");

      const records = parser.parse(recordsXml).pivotCacheRecords.r;
      expect(records).toHaveLength(3);
      for (const row of records) expect(row.x).toHaveLength(3);

      const pivotRoot = parser.parse(pivotXml).pivotTableDefinition;
      expect(pivotRoot.pivotFields.pivotField).toHaveLength(6);
      expect(pivotRoot.rowFields.field.map((item: Record<string, unknown>) => item["@_x"])).toEqual(
        ["3", "4"],
      );
      expect(pivotRoot.colFields.field["@_x"]).toBe("5");
      expect(pivotRoot.pageFields.pageField["@_fld"]).toBe("0");

      const decoded = await decodeXlsx(strip ? stripExtension(encoded.bytes).bytes : encoded.bytes);
      expect(decoded.report.issues.filter((i) => i.code === "feature-omitted")).toEqual([]);
      const report = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!;
      const restored = report.pivotTables![0]!;
      expect(restored.dataCache!.headers).toEqual(["Region", "Date", "Amount"]);
      expect(restored.dataCache!.records).toHaveLength(3);
      expect(restored.groups).toHaveLength(3);
      expect(restored.groups![0]).toMatchObject({ field: 3, baseField: 1, unit: "years" });
      expect(restored.groups![1]).toMatchObject({
        field: 4,
        baseField: 1,
        parentUnit: "years",
        unit: "quarters",
      });
      expect(restored.groups![2]).toMatchObject({
        field: 5,
        baseField: 1,
        parentUnit: "quarters",
        unit: "months",
      });
      expect(restored.rowFields).toEqual([3, 4]);
      expect(restored.columnFields).toEqual([5]);
      expect(restored.filters).toEqual([{ field: 0, all: false, values: ["East"] }]);
      expect(restored.axisFilters).toEqual([{ axis: "rows", field: 4, values: ["Q1", "Q2"] }]);
      expect(buildPivotResult(decoded.workbook, restored, { useCache: true }).matrix).toEqual(
        expected.matrix,
      );
      const dataRow = expected.dataRows[0]!;
      expect(
        getPivotDetails(decoded.workbook, restored, { row: dataRow, column: 2 }).records,
      ).toEqual([["East", serial(2024, 1, 10, 9, 15, 30), 10]]);
    },
  );

  test("round trips days, hours, minutes, seconds virtual date groups and collision-disambiguated names", async () => {
    const start = serial(2024, 1, 1);
    const end = serial(2025, 12, 31);
    const groups: PivotFieldGroup[] = [
      { field: 3, baseField: 1, kind: "date", unit: "days", start, end, interval: 1 },
      {
        field: 4,
        baseField: 1,
        parentUnit: "days",
        kind: "date",
        unit: "hours",
        start,
        end,
        interval: 1,
      },
      {
        field: 5,
        baseField: 1,
        parentUnit: "hours",
        kind: "date",
        unit: "minutes",
        start,
        end,
        interval: 1,
      },
      {
        field: 6,
        baseField: 1,
        parentUnit: "minutes",
        kind: "date",
        unit: "seconds",
        start,
        end,
        interval: 1,
      },
    ];
    // Physical column 0 is named "Days" to trigger virtual header disambiguation ("Date Days").
    const f = fixture(groups, {}, ["Days", "Date", "Amount"]);
    const expected = buildPivotResult(f.workbook, f.table, { useCache: true });
    const stripped = stripExtension((await encodeXlsx(f.workbook)).bytes);
    const decoded = await decodeXlsx(stripped.bytes);
    const restored = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!
      .pivotTables![0]!;
    expect(restored.groups![0]!.caption).toBe("Date Days");
    expect(buildPivotResult(decoded.workbook, restored, { useCache: true }).matrix).toEqual(
      expected.matrix,
    );
  });

  test("imports Excel-style hierarchy with finest unit on base field and derived parent fields", async () => {
    const start = serial(2024, 1, 1);
    const end = serial(2025, 12, 31);
    const f = fixture([
      { field: 3, baseField: 1, kind: "date", unit: "years", start, end, interval: 1 },
      {
        field: 4,
        baseField: 1,
        parentUnit: "years",
        kind: "date",
        unit: "quarters",
        start,
        end,
        interval: 1,
      },
      {
        field: 1,
        baseField: 1,
        parentUnit: "quarters",
        kind: "date",
        unit: "months",
        start,
        end,
        interval: 1,
      },
    ]);
    const expected = buildPivotResult(f.workbook, f.table, { useCache: true });
    const stripped = stripExtension((await encodeXlsx(f.workbook)).bytes);
    const decoded = await decodeXlsx(stripped.bytes);
    const restored = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!
      .pivotTables![0]!;
    expect(restored.rowFields).toEqual([3, 4, 1]);
    expect(restored.groups!.find((g) => g.field === 1)).toMatchObject({
      field: 1,
      baseField: 1,
      parentUnit: "quarters",
      unit: "months",
    });
    expect(buildPivotResult(decoded.workbook, restored, { useCache: true }).matrix).toEqual(
      expected.matrix,
    );
  });

  test("falls back to minDate/maxDate on rangePr when autoStart/autoEnd omits startDate/endDate", async () => {
    const start = serial(2024, 1, 1);
    const end = serial(2025, 12, 31);
    const f = fixture([
      {
        field: 3,
        baseField: 1,
        kind: "date",
        unit: "years",
        start,
        end,
        interval: 1,
        autoStart: true,
        autoEnd: true,
      },
    ]);
    const stripped = stripExtension((await encodeXlsx(f.workbook)).bytes);
    const cachePath = "xl/pivotCache/pivotCacheDefinition1.xml";
    stripped.entries[cachePath] = strToU8(
      strFromU8(stripped.entries[cachePath]!).replace(/ startDate="[^"]*" endDate="[^"]*"/, ""),
    );
    const decoded = await decodeXlsx(zipSync(stripped.entries));
    const restored = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!
      .pivotTables![0]!;
    expect(restored.groups![0]).toMatchObject({
      field: 3,
      baseField: 1,
      unit: "years",
      autoStart: true,
      autoEnd: true,
    });
  });

  test("rejects cyclic fieldGroup parent chains while preserving worksheet output cells", async () => {
    const start = serial(2024, 1, 1);
    const end = serial(2025, 12, 31);
    const f = fixture([
      { field: 3, baseField: 1, kind: "date", unit: "years", start, end, interval: 1 },
      {
        field: 4,
        baseField: 1,
        parentUnit: "years",
        kind: "date",
        unit: "quarters",
        start,
        end,
        interval: 1,
      },
    ]);
    const stripped = stripExtension((await encodeXlsx(f.workbook)).bytes);
    const cachePath = "xl/pivotCache/pivotCacheDefinition1.xml";
    stripped.entries[cachePath] = strToU8(
      strFromU8(stripped.entries[cachePath]!).replace(
        '<fieldGroup base="1">',
        '<fieldGroup base="1" par="4">',
      ),
    );
    const decoded = await decodeXlsx(zipSync(stripped.entries));
    const report = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!;
    expect(report.pivotTables ?? []).toEqual([]);
    expect(decoded.report.issues.some((i) => i.code === "feature-omitted")).toBe(true);
    expect(getCellValue(report, f.table.outputRange!.end)).toBe(60);
  });

  test("resolves pageFields referencing a virtual date group field", async () => {
    const start = serial(2024, 1, 1);
    const end = serial(2025, 12, 31);
    const f = fixture(
      [
        { field: 3, baseField: 1, kind: "date", unit: "years", start, end, interval: 1 },
        {
          field: 4,
          baseField: 1,
          parentUnit: "years",
          kind: "date",
          unit: "months",
          start,
          end,
          interval: 1,
        },
      ],
      {
        rowFields: [0],
        columnFields: [4],
        filters: [{ field: 3, all: false, values: ["2024"] }],
      },
    );
    const expected = buildPivotResult(f.workbook, f.table, { useCache: true });
    const stripped = stripExtension((await encodeXlsx(f.workbook)).bytes);
    const decoded = await decodeXlsx(stripped.bytes);
    const restored = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!
      .pivotTables![0]!;
    expect(restored.filters).toEqual([{ field: 3, all: false, values: ["2024"] }]);
    expect(buildPivotResult(decoded.workbook, restored, { useCache: true }).matrix).toEqual(
      expected.matrix,
    );
  });
});
