import {
  createWorkbook,
  createWorkbookEvaluator,
  getActiveSheet,
  setCellValue,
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
