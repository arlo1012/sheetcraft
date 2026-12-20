import {
  createWorkbook,
  createFilterDatePeriodCondition,
  createWorkbookEvaluator,
  getActiveSheet,
  setCellValue,
  setCellStyle,
  setCellContent,
  type SheetFilterColumn,
} from "@sheetcraft/core/workbook";
import {
  doesSheetFilterColumnMatch,
  applyWorkbookCommand,
  createClearSheetFilterCommand,
} from "@sheetcraft/core/commands";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { expect, test } from "vitest";
import { decodeXlsx, encodeXlsx } from "../../index.js";
import { readXlsxAutoFilter, writeXlsxAutoFilter } from "../../data-tools-metadata.js";
import { readExternalFixture } from "../external-fixtures.js";

const day = '<dateGroupItem year="2026" month="12" day="20" dateTimeGrouping="day"/>';
const next = '<dateGroupItem year="2027" month="1" day="1" dateTimeGrouping="day"/>';
const month = '<dateGroupItem year="2026" month="12" dateTimeGrouping="month"/>';
const year = '<dateGroupItem year="2026" dateTimeGrouping="year"/>';
const filter = (groups: string) =>
  `<autoFilter ref="A1:B8"><filterColumn colId="0"><filters>${groups}</filters></filterColumn></autoFilter>`;

for (const system of ["1900", "1904"] as const) {
  test.each([
    [day, 14],
    [month, 63],
    [year, 63],
    [day + next, 78],
    [month + next, 127],
  ] as const)(
    `${system} calendar group %s retains times through clear and reopen`,
    async (groups, total) => {
      const parts = unzipSync(await readExternalFixture("data-tools-base"));
      if (system === "1904") {
        const book = strFromU8(parts["xl/workbook.xml"]!).replace(/<workbookPr\b[^>]*\/>/, "");
        parts["xl/workbook.xml"] = strToU8(
          book.replace(/<workbook\b[^>]*>/, '$&<workbookPr date1904="1"/>'),
        );
      }
      const dates = [46375.99, 46376, 46376.49, 46376.99999, 46377, 46387.99999, 46388];
      const rows = dates.map((date, i) => {
        const r = i + 2;
        const amount = 2 ** i;
        return `<row r="${r}"${total & amount ? "" : ' hidden="1"'}><c r="A${r}"><v>${date - (system === "1904" ? 1462 : 0)}</v></c><c r="B${r}"><v>${amount}</v></c></row>`;
      });
      parts["xl/worksheets/sheet1.xml"] =
        strToU8(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <sheetPr filterMode="1"/><sheetData>
      <row r="1"><c r="A1" t="str"><v>Date</v></c><c r="B1" t="str"><v>Qty</v></c><c r="C1"><f>SUBTOTAL(9,B2:B8)</f><v>${total}</v></c></row>
      ${rows.join("")}</sheetData>${filter(groups)}</worksheet>`);
      const first = await decodeXlsx(zipSync(parts));
      expect(first.workbook.dateSystem).toBe(system);
      const out = await encodeXlsx(first.workbook);
      expect(strFromU8(unzipSync(out.bytes)["xl/worksheets/sheet1.xml"]!)).toContain(
        filter(groups),
      );
      for (const { workbook, report } of [first, await decodeXlsx(out.bytes)]) {
        const sheet = getActiveSheet(workbook);
        const subtotal = () =>
          createWorkbookEvaluator(workbook, sheet.id).getComputedValue({ row: 0, column: 2 });
        expect(subtotal()).toBe(total);
        expect(report.issues.some((item) => item.code === "filter-omitted")).toBe(false);
        expect(sheet.hiddenRows?.size ?? 0).toBe(0);
        applyWorkbookCommand(workbook, createClearSheetFilterCommand(sheet.id));
        expect(subtotal()).toBe(127);
      }
    },
  );
}

test.each([
  day.replace('month="12"', 'month="13"'),
  day.replace('month="12" day="20"', 'month="2" day="29"'),
  day.replace('dateTimeGrouping="day"', 'hour="1" dateTimeGrouping="hour"'),
  day + '<filter val="not a date"/>',
  day + next + month,
])("omits ambiguous or unsupported groups without narrowing to a partial list (%s)", (groups) => {
  const result = readXlsxAutoFilter(filter(groups));
  expect(result.unsupported).toBe(true);
  expect(result.value?.columns).toEqual([]);
});

test.each([
  ["1900", 1, 1, 1],
  ["1900", 60, 2, 29],
  ["1904", 0, 1, 1],
] as const)("%s legacy day %i uses the workbook epoch", (system, serial, m, d) => {
  const xml = filter(
    `<dateGroupItem year="${system}" month="${m}" day="${d}" dateTimeGrouping="day"/>`,
  );
  const read = readXlsxAutoFilter(xml, [], undefined, system);
  expect(read.value?.columns[0]?.condition).toEqual({
    kind: "date",
    operator: "equals",
    value: serial,
  });
  expect(writeXlsxAutoFilter(read.value!, { dateSystem: system })).toBe(xml);
});

test.each([
  ["equals", [2, 3]],
  ["notEquals", [1, 4, 5, 6]],
  ["lessThan", [1]],
  ["lessThanOrEqual", [1, 2, 3]],
  ["greaterThan", [4, 5, 6]],
  ["greaterThanOrEqual", [2, 3, 4, 5, 6]],
  ["between", [2, 3, 4, 5]],
  ["notBetween", [1, 6]],
] as const)(
  "day-level %s includes the same times after native criteria are read back",
  (operator, expected) => {
    const condition = {
      kind: "date" as const,
      operator,
      value: 46376,
      ...(operator === "between" || operator === "notBetween" ? { value2: 46377 } : {}),
    };
    const column = { column: 0, allowedValues: [], condition };
    const xml = writeXlsxAutoFilter({
      range: { start: { row: 0, column: 0 }, end: { row: 6, column: 0 } },
      columns: [column],
    });
    const restored = readXlsxAutoFilter(xml).value!.columns[0]!;
    const dates = [46375.999, 46376, 46376.999, 46377, 46377.875, 46378];
    for (const current of [column, restored]) {
      const visible = dates.flatMap((value, i) =>
        doesSheetFilterColumnMatch(current as SheetFilterColumn, { kind: "number", value })
          ? [i + 1]
          : [],
      );
      expect(visible).toEqual(expected);
    }
  },
);

function mixedDateWorkbook(column: SheetFilterColumn) {
  const workbook = createWorkbook({ id: "mixed-dates", sheetId: "mixed" });
  const sheet = getActiveSheet(workbook);
  setCellValue(sheet, { row: 0, column: 0 }, "Date");
  setCellValue(sheet, { row: 0, column: 1 }, "Qty");
  setCellContent(
    sheet,
    { row: 0, column: 2 },
    { kind: "formula", formula: { source: "=SUBTOTAL(9,B2:B6)" } },
  );
  [46376, 46376.5, null, "TBD", 46377].forEach((value, i) => {
    if (value !== null) setCellValue(sheet, { row: i + 1, column: 0 }, value);
    setCellValue(sheet, { row: i + 1, column: 1 }, 2 ** i);
  });
  sheet.filter = {
    range: { start: { row: 0, column: 0 }, end: { row: 5, column: 1 } },
    columns: [column],
  };
  return workbook;
}

const subtotal = (book: ReturnType<typeof mixedDateWorkbook>) =>
  createWorkbookEvaluator(book, getActiveSheet(book).id).getComputedValue({ row: 0, column: 2 });

test("excluding a day skips blank and text rows, unlike a numeric notEqual", async () => {
  for (const [kind, total] of [
    ["date", 16],
    ["number", 30],
  ] as const) {
    const source = mixedDateWorkbook({
      column: 0,
      allowedValues: [],
      condition: { kind, operator: "notEquals", value: 46376 },
    });
    expect(subtotal(source)).toBe(total);
    const output = await encodeXlsx(source);
    const { workbook } = await decodeXlsx(output.bytes);
    expect(subtotal(workbook)).toBe(total);
    applyWorkbookCommand(workbook, createClearSheetFilterCommand(getActiveSheet(workbook).id));
    expect(subtotal(workbook)).toBe(31);
  }
});

test.each([
  ["day", [46376, 46377], 1],
  ["day", [46376.5, 46377], 2],
  ["day", [46377], 0],
  ["month", [46376, 46377, 46388], 17],
  ["period", [46376.5, 46388], 2],
  ["pair", [46376.5, 46377, 46388], 18],
] as const)(
  "keeps the intersection of checked dates and a %s rule (%j)",
  async (kind, selected, expected) => {
    const first = { kind: "date", operator: "equals", value: 46376 } as const;
    const column: SheetFilterColumn = {
      column: 0,
      allowedValues: [
        { kind: "blank" },
        { kind: "string", value: "TBD" },
        ...selected.map((value) => ({ kind: "number" as const, value })),
      ],
      condition:
        kind === "day"
          ? first
          : kind === "period"
            ? createFilterDatePeriodCondition("thisMonth", new Date(2026, 11, 20), "1900")
            : kind === "month"
              ? { kind: "date", operator: "between", value: 46357, value2: 46387 }
              : {
                  kind: "compound",
                  operator: "or",
                  conditions: [first, { ...first, value: 46377 }],
                },
    };
    const book = mixedDateWorkbook(column);
    const initial = structuredClone(column);
    expect(subtotal(book)).toBe(expected);
    const output = await encodeXlsx(book);
    expect(output.report.issues).toContainEqual(
      expect.objectContaining({ code: "filter-omitted" }),
    );
    const xml = strFromU8(unzipSync(output.bytes)["xl/worksheets/sheet1.xml"]!);
    expect(xml).not.toMatch(/dateTimeGrouping="(?:day|month|year)"|<dynamicFilter/);
    if (kind === "month" || kind === "pair")
      expect(xml.match(/dateTimeGrouping="second"/g)).toHaveLength(2);
    expect(xml.match(/<(?:customFilters|filters)\b/g)).toHaveLength(1);
    expect(column).toEqual(initial);
    const { workbook } = await decodeXlsx(output.bytes);
    expect(subtotal(workbook)).toBe(expected);
    applyWorkbookCommand(workbook, createClearSheetFilterCommand(getActiveSheet(workbook).id));
    expect(subtotal(workbook)).toBe(31);
  },
);

test.each([false, true])(
  "respects checked and unchecked fractions of a second (include both: %s)",
  async (both) => {
    const early = 46376.5 + 0.18 / 86400;
    const late = 46376.5 + 0.9 / 86400;
    const dates = [46376.5, 46377, ...(both ? [early] : [])];
    const column = {
      column: 0,
      allowedValues: dates.map((value) => ({ kind: "number" as const, value })),
    };
    const book = mixedDateWorkbook(column);
    const sheet = getActiveSheet(book);
    setCellValue(sheet, { row: 3, column: 0 }, early);
    setCellValue(sheet, { row: 4, column: 0 }, late);
    for (let row = 1; row <= 5; row++)
      setCellStyle(
        sheet,
        { row, column: 0 },
        { numberFormat: { kind: "custom", code: "yyyy-mm-dd hh:mm:ss" } },
      );
    const expected = both ? 22 : 18;
    expect(subtotal(book)).toBe(expected);
    let reopened = book;
    for (let round = 0; round < 2; round++) {
      const output = await encodeXlsx(reopened);
      const xml = strFromU8(unzipSync(output.bytes)["xl/worksheets/sheet1.xml"]!);
      expect(output.report.issues.some((issue) => issue.code === "filter-omitted")).toBe(!both);
      expect(xml.match(/dateTimeGrouping="second"/g) ?? []).toHaveLength(both ? 2 : 0);
      reopened = (await decodeXlsx(output.bytes)).workbook;
      expect(subtotal(reopened)).toBe(expected);
    }
    expect(sheet.filter!.columns[0]).toBe(column);
  },
);

test.each(["1900", "1904"] as const)(
  "validates a complete %s second group and rejects mixed or invalid selections",
  (system) => {
    const second = day.replace(
      'dateTimeGrouping="day"',
      'hour="12" minute="0" second="0" dateTimeGrouping="second"',
    );
    const value = 46376.5 - (system === "1904" ? 1462 : 0);
    expect(
      readXlsxAutoFilter(filter(second), [], undefined, system).value?.columns[0]?.allowedValues,
    ).toEqual([{ kind: "number", value }]);
    for (const raw of [
      day + second,
      second + day,
      second.replace('hour="12"', 'hour="24"'),
      second.replace('second="0"', ""),
      second.replace('day="20"', 'day="0"'),
      second + '<filter val="TBD"/>',
    ]) {
      const result = readXlsxAutoFilter(filter(raw), [], undefined, system);
      expect(result.unsupported).toBe(true);
      expect(result.value?.columns).toEqual([]);
    }
  },
);

test("reports a date pair requiring more than two native bounds", async () => {
  const workbook = createWorkbook({ id: "nested-bounds", sheetId: "nested" });
  const sheet = getActiveSheet(workbook);
  sheet.filter = {
    range: { start: { row: 0, column: 0 }, end: { row: 7, column: 1 } },
    columns: [
      {
        column: 0,
        allowedValues: [],
        condition: {
          kind: "compound",
          operator: "or",
          conditions: [
            { kind: "date", operator: "equals", value: 46376 },
            { kind: "date", operator: "greaterThan", value: 46381 },
          ],
        },
      },
    ],
  };
  const { report, bytes } = await encodeXlsx(workbook);
  expect(report.issues).toContainEqual(expect.objectContaining({ code: "filter-omitted" }));
  expect(strFromU8(unzipSync(bytes)["xl/worksheets/sheet1.xml"]!)).not.toContain("<customFilters");
});
