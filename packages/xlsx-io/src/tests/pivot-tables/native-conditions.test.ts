import { describe, expect, test } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { createSetPivotTableCommand } from "@sheetcraft/core/commands";
import { createWorkbookSession, executeWorkbookCommand } from "@sheetcraft/core/history";
import { datePartsToExcelSerial } from "@sheetcraft/core/formula";
import {
  buildPivotResult,
  type PivotLabelCondition,
  type PivotValueCondition,
  type SheetPivotTable,
} from "@sheetcraft/core/pivot-tables";
import {
  createWorkbook,
  createSheet,
  getActiveSheet,
  insertSheet,
  setCellContent,
} from "@sheetcraft/core/workbook";
import { canRefreshNativePivotOnLoad } from "../../pivot-native-filters.js";
import { encodeXlsx, decodeXlsx } from "../../index.js";

function fixture(
  labelCondition?: PivotLabelCondition,
  valueCondition?: PivotValueCondition,
  labels: Array<string | number | boolean> = ["A", "B", "C", "D"],
  dateSystem: "1900" | "1904" = "1900",
) {
  const idFactory = createSequentialIdFactory();
  const workbook = createWorkbook({ idFactory, dateSystem });
  const source = getActiveSheet(workbook);
  const output = createSheet("Report", "report");
  insertSheet(workbook, output);
  [["Label", "Amount"], ...labels.map((label, i) => [label, [80, 10, 5, 5][i]!])].forEach(
    (row, r) =>
      row.forEach((value, column) =>
        setCellContent(source, { row: r, column }, { kind: "literal", value }),
      ),
  );
  const table: SheetPivotTable = {
    id: "conditions",
    name: "Conditions",
    sourceSheetId: source.id,
    source: { start: { row: 0, column: 0 }, end: { row: labels.length, column: 1 } },
    anchor: { row: 0, column: 0 },
    outputRange: null,
    rowFields: [0],
    columnFields: [],
    values: [{ field: 1, aggregate: "sum", caption: "Sum of Amount" }],
    filters: [],
    axisFilters: [
      {
        axis: "rows",
        field: 0,
        ...(labelCondition ? { labelCondition } : {}),
        ...(valueCondition ? { valueCondition: { measure: 0, condition: valueCondition } } : {}),
      },
    ],
    sort: "source",
    rowTotals: true,
    columnTotals: true,
    includeHidden: true,
    totalLabel: "Grand Total",
    emptyLabel: "(blank)",
    reportLayout: {
      rowLabel: "Row Labels",
      columnLabel: "Column Labels",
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
  return { workbook, table: output.pivotTables![0]! };
}

function nativeOnly(bytes: Uint8Array) {
  const entries = unzipSync(bytes);
  const path = Object.keys(entries).find((name) => /^xl\/pivotTables\/[^/]+\.xml$/.test(name))!;
  const original = strFromU8(entries[path]!);
  const xml = original.replace(
    /<ext\b[^>]*\buri="urn:sheetcraft:pivot:1"[^>]*>[\s\S]*?<\/ext>/g,
    "",
  );
  expect(xml).not.toContain('uri="urn:sheetcraft:pivot:1"');
  expect(original).toContain("x14:pivotField");
  expect(xml).toContain("x14:pivotField");
  entries[path] = strToU8(xml);
  return { bytes: zipSync(entries), xml };
}

async function nativeRoundtrip(f: ReturnType<typeof fixture>) {
  const encoded = await encodeXlsx(f.workbook);
  expect(
    encoded.report.issues.filter((issue) =>
      ["filter-omitted", "feature-omitted"].includes(issue.code),
    ),
  ).toEqual([]);
  const native = nativeOnly(encoded.bytes);
  const decoded = await decodeXlsx(native.bytes);
  expect(
    decoded.report.issues.filter((issue) =>
      ["filter-omitted", "feature-omitted"].includes(issue.code),
    ),
  ).toEqual([]);
  const restored = [...decoded.workbook.sheets.values()].find((sheet) => sheet.name === "Report")!
    .pivotTables![0]!;
  expect(restored).toBeDefined();
  expect(buildPivotResult(decoded.workbook, restored).matrix).toEqual(
    buildPivotResult(f.workbook, f.table).matrix,
  );
  expect(restored.axisFilters).toEqual(f.table.axisFilters);
  return { ...native, restored };
}

describe("native XLSX pivot conditions", () => {
  test.each([
    ["doesNotBeginWith", "captionNotBeginsWith"],
    ["doesNotEndWith", "captionNotEndsWith"],
  ] as const)(
    "retains negative label %s without product metadata",
    async (operator, nativeType) => {
      const { xml } = await nativeRoundtrip(fixture({ kind: "text", operator, value: "A" }));
      expect(xml).toContain(`type="${nativeType}"`);
      expect(xml).toContain('operator="notEqual"');
    },
  );

  test("retains wildcard escapes and XML entities in label conditions", async () => {
    const { xml } = await nativeRoundtrip(
      fixture({ kind: "text", operator: "equals", value: "A~*&<" }, undefined, [
        "A*&<",
        "B",
        "C",
        "D",
      ]),
    );
    expect(xml).toContain('stringValue1="A~*&amp;&lt;"');
    expect(xml).toContain('val="A~*&amp;&lt;"');
  });

  test.each(["between", "notBetween"] as const)(
    "retains label %s bounds and native filter type",
    async (operator) => {
      const { xml } = await nativeRoundtrip(
        fixture({ kind: "text", operator, value: "B", value2: "C" }),
      );
      expect(xml).toContain(`type="caption${operator === "between" ? "Between" : "NotBetween"}"`);
      expect(xml).toContain('stringValue2="C"');
      expect(xml).toContain(`<customFilters and="${operator === "between" ? 1 : 0}">`);
    },
  );

  test.each(["between", "notBetween"] as const)(
    "retains aggregated numeric %s bounds",
    async (operator) => {
      const { xml } = await nativeRoundtrip(
        fixture(undefined, { kind: "number", operator, value: 5, value2: 10 }),
      );
      expect(xml).toContain(`type="value${operator === "between" ? "Between" : "NotBetween"}"`);
      expect(xml).toContain('iMeasureFld="0"');
      expect(xml).toContain('val="5"');
      expect(xml).toContain('val="10"');
    },
  );

  test.each([
    ["items", "count", 2],
    ["percent", "percent", 50],
    ["sum", "sum", 85],
  ] as const)("retains Top N %s mode using native rank attributes", async (mode, type, count) => {
    const { xml } = await nativeRoundtrip(
      fixture(undefined, { kind: "rank", bottom: false, percent: mode === "percent", mode, count }),
    );
    expect(xml).toContain(`type="${type}"`);
    expect(xml).toContain(
      `<top10 top="1" percent="${mode === "percent" ? 1 : 0}" val="${count}"/>`,
    );
  });

  test("reports unsupported compound native conditions while preserving the full product roundtrip", async () => {
    const f = fixture({
      kind: "compound",
      operator: "or",
      conditions: [
        { kind: "text", operator: "equals", value: "A" },
        { kind: "text", operator: "equals", value: "D" },
      ],
    });
    const encoded = await encodeXlsx(f.workbook);
    expect(encoded.report.issues.some((issue) => issue.code === "filter-omitted")).toBe(true);
    expect(
      strFromU8(unzipSync(encoded.bytes)["xl/pivotCache/pivotCacheDefinition1.xml"]!),
    ).toContain('refreshOnLoad="0"');
    const decoded = await decodeXlsx(encoded.bytes);
    const restored = [...decoded.workbook.sheets.values()].find((sheet) => sheet.name === "Report")!
      .pivotTables![0]!;
    expect(restored.axisFilters).toEqual(f.table.axisFilters);
    expect(buildPivotResult(decoded.workbook, restored).matrix).toEqual(
      buildPivotResult(f.workbook, f.table).matrix,
    );
  });
  test("warns about hidden-source exclusion and preserves its cached result on opening externally", async () => {
    const f = fixture();
    f.table.includeHidden = false;
    const encoded = await encodeXlsx(f.workbook);
    expect(
      encoded.report.issues.some(
        (issue) =>
          issue.code === "filter-omitted" &&
          issue.locations.some((location) => location.endsWith(".includeHidden")),
      ),
    ).toBe(true);
    expect(
      strFromU8(unzipSync(encoded.bytes)["xl/pivotCache/pivotCacheDefinition1.xml"]!),
    ).toContain('refreshOnLoad="0"');
    const decoded = await decodeXlsx(encoded.bytes);
    expect(
      [...decoded.workbook.sheets.values()].find((sheet) => sheet.name === "Report")!
        .pivotTables![0]!.includeHidden,
    ).toBe(false);
  });

  test.each([
    ["equals", 2, undefined, "captionEqual"],
    ["notEquals", 2, undefined, "captionNotEqual"],
    ["greaterThan", 2, undefined, "captionGreaterThan"],
    ["greaterThanOrEqual", 3, undefined, "captionGreaterThanOrEqual"],
    ["lessThan", 3, undefined, "captionLessThan"],
    ["lessThanOrEqual", 2, undefined, "captionLessThanOrEqual"],
    ["between", 2, 3, "captionBetween"],
    ["notBetween", 2, 3, "captionNotBetween"],
  ] as const)(
    "retains numeric label %s (%s) without product metadata",
    async (operator, value, value2, nativeType) => {
      const condition: PivotLabelCondition = {
        kind: "number",
        operator,
        value,
        ...(value2 !== undefined ? { value2 } : {}),
      };
      const f = fixture(condition, undefined, [1, 2, 3, 10]);
      expect(canRefreshNativePivotOnLoad(f.table)).toBe(true);
      const { xml, restored } = await nativeRoundtrip(f);
      expect(xml).toContain(`type="${nativeType}"`);
      expect(restored.axisFilters![0]!.labelCondition).toEqual(condition);
    },
  );

  test("keeps captionGreaterThan on string labels as kind=text instead of numeric", async () => {
    const condition: PivotLabelCondition = {
      kind: "text",
      operator: "greaterThan",
      value: "10",
    };
    const f = fixture(condition, undefined, ["1", "10", "2", "3"]);
    const { restored } = await nativeRoundtrip(f);
    expect(restored.axisFilters![0]!.labelCondition).toEqual(condition);
  });

  test.each([
    ["equals", "dateEqual"],
    ["notEquals", "dateNotEqual"],
    ["greaterThan", "dateNewerThan"],
    ["greaterThanOrEqual", "dateNewerThanOrEqual"],
    ["lessThan", "dateOlderThan"],
    ["lessThanOrEqual", "dateOlderThanOrEqual"],
    ["between", "dateBetween"],
    ["notBetween", "dateNotBetween"],
  ] as const)(
    "retains %s date label filter (%s) across 1900 and 1904 systems without product metadata",
    async (operator, nativeType) => {
      for (const dateSystem of ["1900", "1904"] as const) {
        const s = (month: number, day: number) =>
          datePartsToExcelSerial(
            { year: 2026, month, day, hour: 0, minute: 0, second: 0, millisecond: 0 },
            dateSystem,
          );
        const condition: PivotLabelCondition = {
          kind: "date",
          operator,
          value: s(1, 10),
          ...(operator === "between" || operator === "notBetween" ? { value2: s(1, 20) } : {}),
        };
        const f = fixture(
          condition,
          undefined,
          [s(1, 5), s(1, 10), s(1, 15), s(1, 25)],
          dateSystem,
        );
        expect(canRefreshNativePivotOnLoad(f.table, dateSystem)).toBe(true);
        const { xml, restored } = await nativeRoundtrip(f);
        expect(xml).toContain(`type="${nativeType}"`);
        expect(restored.axisFilters![0]!.labelCondition).toEqual(condition);
      }
    },
  );

  test("sets refreshOnLoad=1 for native-supported date/numeric label filters when cache is absent", async () => {
    const s = (day: number) =>
      datePartsToExcelSerial(
        { year: 2026, month: 3, day, hour: 0, minute: 0, second: 0, millisecond: 0 },
        "1900",
      );
    const f = fixture(
      { kind: "date", operator: "between", value: s(1), value2: s(15) },
      undefined,
      [s(1), s(10), s(20), s(25)],
    );
    delete f.table.dataCache;
    const encoded = await encodeXlsx(f.workbook);
    expect(
      strFromU8(unzipSync(encoded.bytes)["xl/pivotCache/pivotCacheDefinition1.xml"]!),
    ).toContain('refreshOnLoad="1"');
  });

  test("marks Excel-only 1900 serial date filters (0 and 60) as non-refreshable and omits natively", () => {
    const f = fixture({ kind: "date", operator: "equals", value: 60 }, undefined, [1, 60, 61, 62]);
    expect(canRefreshNativePivotOnLoad(f.table, "1900")).toBe(false);
    expect(canRefreshNativePivotOnLoad(f.table, "1904")).toBe(true);
  });

  test.each([
    "today",
    "yesterday",
    "tomorrow",
    "thisWeek",
    "lastWeek",
    "nextWeek",
    "thisMonth",
    "lastMonth",
    "nextMonth",
    "thisQuarter",
    "lastQuarter",
    "nextQuarter",
    "thisYear",
    "lastYear",
    "nextYear",
    "yearToDate",
  ] as const)(
    "deserializes OOXML dynamic date filter type %s with and without valIso",
    async (type) => {
      const s = (month: number, day: number) =>
        datePartsToExcelSerial(
          { year: 2026, month, day, hour: 0, minute: 0, second: 0, millisecond: 0 },
          "1900",
        );
      const f = fixture({ kind: "date", operator: "equals", value: s(1, 15) }, undefined, [
        s(1, 1),
        s(1, 15),
        s(2, 1),
        s(6, 1),
      ]);
      const encoded = await encodeXlsx(f.workbook);
      const baseEntries = unzipSync(encoded.bytes);
      const pivotPath = "xl/pivotTables/pivotTable1.xml";
      const baseXml = strFromU8(baseEntries[pivotPath]!).replace(
        /<ext\b[^>]*\buri="urn:sheetcraft:pivot:1"[^>]*>[\s\S]*?<\/ext>/g,
        "",
      );
      for (const dynamicTag of [
        `<dynamicFilter type="${type}"/>`,
        `<dynamicFilter type="${type}" valIso="2026-01-01T00:00:00" maxValIso="2026-02-01T00:00:00"/>`,
      ]) {
        const entries = { ...baseEntries };
        entries[pivotPath] = strToU8(
          baseXml.replace(
            /<filters count="1">[\s\S]*?<\/filters>/,
            `<filters count="1"><filter fld="0" id="0" type="${type}"><autoFilter ref="A1"><filterColumn colId="0">${dynamicTag}</filterColumn></autoFilter></filter></filters>`,
          ),
        );
        const decoded = await decodeXlsx(zipSync(entries));
        expect(decoded.report.issues.filter((i) => i.code === "feature-omitted")).toEqual([]);
        const restored = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!
          .pivotTables![0]!;
        expect(restored.axisFilters![0]!.labelCondition?.kind).toBe("date");
      }
    },
  );

  test("deserializes OOXML dateGroupItem inside dateEqual filter", async () => {
    const s = (month: number, day: number) =>
      datePartsToExcelSerial(
        { year: 2026, month, day, hour: 0, minute: 0, second: 0, millisecond: 0 },
        "1900",
      );
    const f = fixture({ kind: "date", operator: "equals", value: s(1, 15) }, undefined, [
      s(1, 1),
      s(1, 15),
      s(2, 1),
      s(3, 1),
    ]);
    const entries = unzipSync((await encodeXlsx(f.workbook)).bytes);
    const pivotPath = "xl/pivotTables/pivotTable1.xml";
    entries[pivotPath] = strToU8(
      strFromU8(entries[pivotPath]!)
        .replace(/<ext\b[^>]*\buri="urn:sheetcraft:pivot:1"[^>]*>[\s\S]*?<\/ext>/g, "")
        .replace(
          /<filters count="1">[\s\S]*?<\/filters>/,
          '<filters count="1"><filter fld="0" id="0" type="dateEqual"><autoFilter ref="A1"><filterColumn colId="0"><filters><dateGroupItem year="2026" month="2" day="1" dateTimeGrouping="day"/></filters></filterColumn></autoFilter></filter></filters>',
        ),
    );
    const decoded = await decodeXlsx(zipSync(entries));
    const restored = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!
      .pivotTables![0]!;
    expect(restored.axisFilters![0]!.labelCondition).toEqual({
      kind: "date",
      operator: "equals",
      value: s(2, 1),
    });
    expect(buildPivotResult(decoded.workbook, restored).matrix.at(-1)).toEqual(["Grand Total", 5]);
  });

  test.each([
    "M1",
    "M2",
    "M3",
    "M4",
    "M5",
    "M6",
    "M7",
    "M8",
    "M9",
    "M10",
    "M11",
    "M12",
    "Q1",
    "Q2",
    "Q3",
    "Q4",
  ] as const)(
    "deserializes OOXML period filter %s across single and multi-year caches",
    async (period) => {
      const s = (year: number, month: number, day: number) =>
        datePartsToExcelSerial(
          { year, month, day, hour: 0, minute: 0, second: 0, millisecond: 0 },
          "1900",
        );
      for (const dates of [
        [s(2026, 1, 15), s(2026, 4, 15), s(2026, 7, 15), s(2026, 10, 15)],
        [s(2024, 1, 15), s(2025, 1, 15), s(2026, 1, 15), s(2026, 6, 15)],
      ]) {
        const f = fixture({ kind: "date", operator: "equals", value: dates[0]! }, undefined, dates);
        const entries = unzipSync((await encodeXlsx(f.workbook)).bytes);
        const pivotPath = "xl/pivotTables/pivotTable1.xml";
        entries[pivotPath] = strToU8(
          strFromU8(entries[pivotPath]!)
            .replace(/<ext\b[^>]*\buri="urn:sheetcraft:pivot:1"[^>]*>[\s\S]*?<\/ext>/g, "")
            .replace(
              /<filters count="1">[\s\S]*?<\/filters>/,
              `<filters count="1"><filter fld="0" id="0" type="${period}"><autoFilter ref="A1"><filterColumn colId="0"><dynamicFilter type="${period}"/></filterColumn></autoFilter></filter></filters>`,
            ),
        );
        const decoded = await decodeXlsx(zipSync(entries));
        expect(decoded.report.issues.filter((i) => i.code === "feature-omitted")).toEqual([]);
        const restored = [...decoded.workbook.sheets.values()].find((s) => s.name === "Report")!
          .pivotTables![0]!;
        expect(restored.axisFilters).toHaveLength(1);
      }
    },
  );
});
