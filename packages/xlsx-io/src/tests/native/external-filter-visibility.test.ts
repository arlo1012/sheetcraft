import {
  applyWorkbookCommand,
  createClearSheetFilterCommand,
  createSheetFilterHiddenRowIntervals,
} from "@sheetcraft/core/commands";
import { createWorkbookEvaluator, getActiveSheet } from "@sheetcraft/core/workbook";
import { strToU8, unzipSync, zipSync } from "fflate/browser";
import { expect, test } from "vitest";
import { decodeXlsx, encodeXlsx } from "../../index.js";
import { readExternalFixture } from "../external-fixtures.js";

// Minimal WPS worksheet. The formula determining the threshold is outside the subtotal range.
const source = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetPr filterMode="1"/><sheetData>
<row r="1"><c r="A1" t="str"><v>Rank</v></c><c r="B1" t="str"><v>Amount</v></c><c r="C1"><f>SUBTOTAL(109,B2:B3)</f><v>0</v></c></row>
<row r="2" hidden="1"><c r="A2"><v>1</v></c><c r="B2"><v>10</v></c></row>
<row r="3" hidden="1"><c r="A3"><v>2</v></c><c r="B3"><v>20</v></c></row>
<row r="4"><c r="A4"><f>100</f><v>100</v></c><c r="B4"><v>30</v></c></row>
<row r="6" hidden="1"><c r="B6"><v>50</v></c></row></sheetData>
<autoFilter ref="A1:B4"><filterColumn colId="0"><top10 val="1" filterVal="100"/></filterColumn></autoFilter>
</worksheet>`;

async function readSheet(xml: string) {
  const entries = unzipSync(await readExternalFixture("data-tools-base"));
  entries["xl/worksheets/sheet1.xml"] = strToU8(xml);
  return decodeXlsx(zipSync(entries));
}

test.each([
  { count: 1, manual: [5], subtotal: 30 },
  { count: 2, manual: [2, 5], subtotal: 10 },
])(
  "clearing an external top $count keeps extra manual hides through a round trip",
  async ({ count, manual, subtotal }) => {
    const first = await readSheet(source.replace('val="1"', `val="${count}"`));
    expect(first.report.issues).toContainEqual(
      expect.objectContaining({ code: "filter-row-visibility" }),
    );
    expect(getActiveSheet(first.workbook).hiddenRows).toEqual(new Set(manual));
    const again = await decodeXlsx((await encodeXlsx(first.workbook)).bytes);
    expect(again.report.issues.some(({ code }) => code === "filter-row-visibility")).toBe(false);
    const sheet = getActiveSheet(again.workbook);
    const read = () =>
      createWorkbookEvaluator(again.workbook, sheet.id).getComputedValue({ row: 0, column: 2 });
    expect(read()).toBe(0);
    applyWorkbookCommand(again.workbook, createClearSheetFilterCommand(sheet.id));
    expect(sheet.hiddenRows).toEqual(new Set(manual));
    expect(createSheetFilterHiddenRowIntervals(sheet)).toEqual([]);
    expect(read()).toBe(subtotal);
  },
);

test.each([
  ["greaterThan", "lessThan", 30],
  ["greaterThanOrEqual", "lessThan", 50],
  ["greaterThan", "lessThanOrEqual", 70],
  ["greaterThanOrEqual", "lessThanOrEqual", 90],
] as const)("keeps %s and %s boundaries when recalculating and clearing", async (lo, hi, sum) => {
  // Compare 1..5 against 2 and 4. Excluded endpoints are filtered, not manual hides.
  const rows = [1, 2, 3, 4, 5].map((value) => {
    const r = value + 1;
    const hidden =
      value === 1 ||
      value === 5 ||
      (value === 2 && lo === "greaterThan") ||
      (value === 4 && hi === "lessThan");
    return `<row r="${r}"${hidden ? ' hidden="1"' : ""}><c r="A${r}"><v>${value}</v></c><c r="B${r}"><v>${value * 10}</v></c></row>`;
  });
  const { workbook } =
    await readSheet(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
    <sheetPr filterMode="1"/><sheetData>
    <row r="1"><c r="A1" t="str"><v>Score</v></c><c r="B1" t="str"><v>Amount</v></c><c r="C1"><f>SUBTOTAL(9,B2:B6)</f><v>${sum}</v></c></row>
    ${rows.join("")}</sheetData>
    <autoFilter ref="A1:B6"><filterColumn colId="0"><customFilters and="1"><customFilter operator="${lo}" val="2"/><customFilter operator="${hi}" val="4"/></customFilters></filterColumn></autoFilter>
  </worksheet>`);
  for (const current of [
    workbook,
    (await decodeXlsx((await encodeXlsx(workbook)).bytes)).workbook,
  ]) {
    const sheet = getActiveSheet(current);
    const subtotal = () =>
      createWorkbookEvaluator(current, sheet.id).getComputedValue({ row: 0, column: 2 });
    expect(subtotal()).toBe(sum);
    expect(sheet.hiddenRows?.size ?? 0).toBe(0);
    applyWorkbookCommand(current, createClearSheetFilterCommand(sheet.id));
    expect(subtotal()).toBe(150);
  }
});

test.each([
  ["inactive worksheet", 'filterMode="1"', 'filterMode="0"'],
  ["missing formula cache", "<v>100</v>", ""],
  ["contradictory visible row", "<v>100</v>", "<v>0</v>"],
  ["oversized rank", 'ref="A1:B4"', 'ref="A1:B1048576"'],
])("retains source visibility when inference is unsafe (%s)", async (_case, before, after) => {
  const { workbook } = await readSheet(source.replace(before, after));
  expect(getActiveSheet(workbook).hiddenRows).toEqual(new Set([1, 2, 5]));
});
