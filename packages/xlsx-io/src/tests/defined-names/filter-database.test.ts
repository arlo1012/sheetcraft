import { createBuiltinTableStyles } from "@sheetcraft/core/table-styles";
import {
  createSheet,
  createWorkbook,
  getActiveSheet,
  insertSheet,
  setCellValue,
  type CellRange,
} from "@sheetcraft/core/workbook";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { expect, test } from "vitest";
import { decodeXlsx, encodeXlsx } from "../../index.js";

const name = "_xlnm._FilterDatabase";
const range: CellRange = { start: { row: 0, column: 0 }, end: { row: 5, column: 1 } };

function fixture() {
  const workbook = createWorkbook({
    id: "filter-database",
    sheetId: "first",
    sheetName: "月份 数据",
  });
  const sheet = getActiveSheet(workbook);
  const second = createSheet("Manager's data", "second");
  insertSheet(workbook, second);
  sheet.filter = { range, columns: [] };
  second.filter = {
    range: { start: { row: 1, column: 1 }, end: { row: 3, column: 2 } },
    columns: [],
  };
  return { workbook, sheet, second };
}

function workbookXml(bytes: Uint8Array) {
  return strFromU8(unzipSync(bytes)["xl/workbook.xml"]!);
}

function withDefinedNames(bytes: Uint8Array, xml: string) {
  const entries = unzipSync(bytes);
  entries["xl/workbook.xml"] = strToU8(
    strFromU8(entries["xl/workbook.xml"]!)
      .replace(/<definedNames>[\s\S]*?<\/definedNames>/u, "")
      .replace(/<calcPr\b/u, (start) => `<definedNames>${xml}</definedNames>${start}`),
  );
  return zipSync(entries);
}

function definition(attrs: string, reference: string) {
  return `<definedName name="${name}" ${attrs}>${reference}</definedName>`;
}

function omissionCount(result: Awaited<ReturnType<typeof decodeXlsx>>) {
  return (
    result.report.issues
      .find((issue) => issue.code === "feature-omitted")
      ?.locations.filter((location) => location === `definedName:${name}`).length ?? 0
  );
}

test("rebuilds hidden workbook names from worksheet filters with accurate local scopes", async () => {
  const { workbook, sheet, second } = fixture();
  const original = await encodeXlsx(workbook);
  const imported = await decodeXlsx(
    withDefinedNames(
      original.bytes,
      [
        definition('localSheetId="0" hidden="1"', "'月份 数据'!$A$1:$B$6"),
        definition('localSheetId="1" hidden="true"', "'Manager''s data'!$B$2:$C$4"),
        "<definedName name=\"FilterDatabase\" localSheetId=\"1\">'Manager''s data'!$B$2:$C$4</definedName>",
      ].join(""),
    ),
  );
  expect(omissionCount(imported)).toBe(0);
  expect([...imported.workbook.definedNames.values()].map(({ name }) => name)).toEqual([
    "FilterDatabase",
  ]);
  const output = await encodeXlsx(imported.workbook);
  const entries = unzipSync(output.bytes);
  const xml = workbookXml(output.bytes);
  expect(xml).toContain(
    definition('localSheetId="0" hidden="1"', "&apos;月份 数据&apos;!$A$1:$B$6"),
  );
  expect(xml).toContain(
    definition('localSheetId="1" hidden="1"', "&apos;Manager&apos;&apos;s data&apos;!$B$2:$C$4"),
  );
  expect(xml).toContain('<definedName name="FilterDatabase" localSheetId="1">');
  expect(xml).toMatch(/<\/definedNames><calcPr\b/u);
  expect(strFromU8(entries["xl/worksheets/sheet1.xml"]!)).toContain('<autoFilter ref="A1:B6">');
  expect(strFromU8(entries["xl/worksheets/sheet2.xml"]!)).toContain('<autoFilter ref="B2:C4">');
  const restored = await decodeXlsx(output.bytes);
  expect([...restored.workbook.sheets.values()].map((entry) => entry.filter?.range)).toEqual([
    sheet.filter!.range,
    second.filter!.range,
  ]);
  expect(omissionCount(restored)).toBe(0);

  const [firstSheet, secondSheet] = [...restored.workbook.sheets.values()];
  firstSheet!.filter = null;
  secondSheet!.filter!.range.end.row += 1;
  restored.workbook.sheets = new Map([...restored.workbook.sheets].reverse());
  const edited = workbookXml((await encodeXlsx(restored.workbook)).bytes);
  expect(edited.match(/_xlnm\._FilterDatabase/gu)).toHaveLength(1);
  expect(edited).toContain(
    definition('localSheetId="0" hidden="1"', "&apos;Manager&apos;&apos;s data&apos;!$B$2:$C$5"),
  );
});

test("keeps diagnostics for names that cannot be represented by the worksheet filter", async () => {
  const { workbook } = fixture();
  const output = await encodeXlsx(workbook);
  const matching = definition('localSheetId="0" hidden="1"', "'月份 数据'!$A$1:$B$6");
  const unsupported = [
    matching,
    definition('localSheetId="0" hidden="1"', "'月份 数据'!$A$1:$B$5"),
    definition('localSheetId="0" hidden="1"', "'Manager''s data'!$B$2:$C$4"),
    definition('localSheetId="0" hidden="0"', "'月份 数据'!$A$1:$B$6"),
    definition('hidden="1"', "'月份 数据'!$A$1:$B$6"),
    definition('localSheetId="0" hidden="1" comment="Keep this"', "'月份 数据'!$A$1:$B$6"),
    definition('localSheetId="8" hidden="1"', "'月份 数据'!$A$1:$B$6"),
    definition('localSheetId="0" hidden="1"', "'月份 数据'!A1:B6"),
    definition('localSheetId="0" hidden="1"', "#REF!"),
  ];
  const imported = await decodeXlsx(
    withDefinedNames(output.bytes, [matching, ...unsupported].join("")),
  );
  expect(omissionCount(imported)).toBe(unsupported.length);
  expect(imported.workbook.definedNames.size).toBe(0);
});

test("omits generated names for table-owned and advanced filters", async () => {
  const { workbook, sheet, second } = fixture();
  setCellValue(sheet, { row: 0, column: 0 }, "Region");
  setCellValue(sheet, { row: 0, column: 1 }, "Sales");
  sheet.tables = [
    {
      id: "sales-table",
      name: "SalesTable",
      range,
      columns: [
        { id: "region", name: "Region" },
        { id: "sales", name: "Sales" },
      ],
      style: createBuiltinTableStyles()[1]!,
      headerRow: true,
      totalRow: false,
      firstColumn: false,
      lastColumn: false,
      bandedRows: true,
      bandedColumns: false,
      filterButton: true,
      filter: null,
    },
  ];
  second.filter!.advanced = { uniqueOnly: true, hiddenRows: [] };
  const output = await encodeXlsx(workbook);
  const entries = unzipSync(output.bytes);
  expect(workbookXml(output.bytes)).not.toContain(name);
  expect(strFromU8(entries["xl/worksheets/sheet1.xml"]!)).not.toContain("<autoFilter");
  expect(strFromU8(entries["xl/tables/table1.xml"]!)).toContain('<autoFilter ref="A1:B6">');
  const imported = await decodeXlsx(
    withDefinedNames(
      output.bytes,
      definition('localSheetId="0" hidden="1"', "'月份 数据'!$A$1:$B$6"),
    ),
  );
  expect(omissionCount(imported)).toBe(1);
  expect(getActiveSheet(imported.workbook).filter).toBeNull();
});
