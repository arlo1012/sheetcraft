import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { test, expect } from "vitest";
import {
  createWorkbook,
  getActiveSheet,
  getCellStyle,
  setCellStyle,
  setCellValue,
} from "@sheetcraft/core/workbook";
import { serializeWorkbook, deserializeWorkbook } from "@sheetcraft/core/serialization";
import { createBuiltinTableStyles } from "@sheetcraft/core/table-styles";
import { encodeXlsx, decodeXlsx } from "../../index.js";
import { readXlsxDxfEntries } from "../../conditional-formatting.js";

const tablePath = "xl/tables/table1.xml";
const stylesPath = "xl/styles.xml";
const date = "yyyy\\-mm\\-dd\\ hh:mm:ss";
const dateDxf = '<numFmt numFmtId="176" formatCode="' + date + '"/>';

function fixture() {
  const workbook = createWorkbook({ id: "table-num-fmt", sheetId: "s", sheetName: "Data" });
  const sheet = getActiveSheet(workbook);
  const fields = ["Day", "Time", "Progress"];
  for (const [column, name] of fields.entries()) {
    setCellValue(sheet, { row: 0, column }, name);
    setCellValue(sheet, { row: 1, column }, column === 2 ? 0.25 : 46357.5);
  }
  setCellStyle(sheet, { row: 1, column: 0 }, { numberFormat: { kind: "custom", code: "0.0000" } });
  sheet.tables = [
    {
      id: "sales",
      name: "Sales",
      headerRow: true,
      totalRow: false,
      firstColumn: false,
      lastColumn: false,
      bandedRows: true,
      bandedColumns: false,
      filterButton: true,
      filter: null,
      range: { start: { row: 0, column: 0 }, end: { row: 1, column: 2 } },
      columns: fields.map((name, index) => ({ name, id: String(index + 1) })),
      style: createBuiltinTableStyles()[1]!,
    },
  ];
  return workbook;
}

async function readNative(firstDxf = "<dxf>" + dateDxf + "</dxf>", ref?: string) {
  const pkg = unzipSync((await encodeXlsx(fixture())).bytes);
  const styles = strFromU8(pkg[stylesPath]!);
  const firstId = readXlsxDxfEntries(styles).length;
  const percent = '<dxf><numFmt formatCode="0.00%" numFmtId="10"/></dxf>';
  pkg[stylesPath] = strToU8(
    styles
      .replace(/<dxfs count="\d+">/, '<dxfs count="' + (firstId + 2) + '">')
      .replace("</dxfs>", () => firstDxf + percent + "</dxfs>"),
  );
  pkg[tablePath] = strToU8(
    strFromU8(pkg[tablePath]!)
      .replace('name="Day"', 'name="Day" dataDxfId="' + (ref ?? firstId) + '"')
      .replace('name="Time"', 'name="Time" dataDxfId="' + firstId + '"')
      .replace('name="Progress"', 'name="Progress" dataDxfId="' + (firstId + 1) + '"'),
  );
  return decodeXlsx(zipSync(pkg));
}

test("table formats keep their own DXFs and do not overwrite a cell exception", async () => {
  const input = await readNative();
  expect(JSON.stringify(input.report.issues)).not.toContain("columnMetadata");
  const restored = deserializeWorkbook(serializeWorkbook(input.workbook));
  const formats = [date, date, "0.00%"];
  expect(getActiveSheet(restored).tables![0]!.columns.map((c) => c.dataNumberFormatCode)).toEqual(
    formats,
  );
  const exported = await encodeXlsx(restored);
  const pkg = unzipSync(exported.bytes);
  const styles = strFromU8(pkg[stylesPath]!);
  const dxfs = readXlsxDxfEntries(styles);
  const ids = [...strFromU8(pkg[tablePath]!).matchAll(/dataDxfId="(\d+)"/g)].map((m) =>
    Number(m[1]),
  );
  expect(ids).toHaveLength(3);
  expect(ids[0]).toBe(ids[1]);
  expect(dxfs[ids[2]!]).toBe('<numFmt numFmtId="10" formatCode="0.00%"/>');
  const dataFormat = dxfs[ids[0]!]!;
  expect(dataFormat).toContain('formatCode="' + date + '"');
  expect(/<numFmts\b[^>]*>(.*?)<\/numFmts>/.exec(styles)?.[1]).toContain(dataFormat);
  const reread = await decodeXlsx(exported.bytes);
  const sheet = getActiveSheet(reread.workbook);
  expect(sheet.tables![0]!.columns.map((c) => c.dataNumberFormatCode)).toEqual(formats);
  expect(getCellStyle(sheet, { row: 1, column: 0 })?.numberFormat).toMatchObject({
    kind: "number",
    fractionDigits: 4,
  });
  expect(JSON.stringify(reread.report.issues)).not.toContain("columnMetadata");
});

test("writes literal format text once without reusing the numeric ID of another custom format", async () => {
  const book = fixture();
  const cols = getActiveSheet(book).tables![0]!.columns;
  const code = '0.00" $& <kg> $$"';
  cols[1]!.dataNumberFormatCode = code;
  const result = await encodeXlsx(book);
  const styles = strFromU8(unzipSync(result.bytes)[stylesPath]!);
  const defs = /<numFmts\b[^>]*>(.*?)<\/numFmts>/.exec(styles)?.[1] ?? "";
  const ids = [...defs.matchAll(/numFmtId="(\d+)"/g)].map((m) => m[1]);
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);
  const readBack = getActiveSheet((await decodeXlsx(result.bytes)).workbook);
  expect(readBack.tables![0]!.columns[1]!.dataNumberFormatCode).toBe(code);
});

test("reports an invalid in-memory column code and leaves it out of the output", async () => {
  const book = fixture();
  getActiveSheet(book).tables![0]!.columns[1]!.dataNumberFormatCode = "0\n0";
  const { bytes, report } = await encodeXlsx(book);
  expect(report.issues).toContainEqual(
    expect.objectContaining({
      code: "feature-omitted",
      locations: expect.arrayContaining(["Sales[Time].columnMetadata"]),
    }),
  );
  expect(strFromU8(unzipSync(bytes)[tablePath]!)).not.toContain("dataDxfId");
});

test.each([
  ["missing reference", undefined, "99999"],
  ["bad reference", undefined, "1e0"],
  ["additional formatting", "<dxf>" + dateDxf + "<font><b/></font></dxf>"],
  ["unknown property", '<dxf vendor="x">' + dateDxf + "</dxf>"],
  ["unsupported number code", '<dxf><numFmt formatCode="[NatNum1]0" numFmtId="179"/></dxf>'],
  ["mismatched built-in", '<dxf><numFmt formatCode="0.00%" numFmtId="14"/></dxf>'],
])("keeps the loss warning for a %s", async (_why, dxf, ref?: string) => {
  const input = await readNative(dxf, ref);
  const columns = getActiveSheet(input.workbook).tables![0]!.columns;
  expect(columns[0]!.dataNumberFormatCode).toBeUndefined();
  expect(columns[2]!.dataNumberFormatCode).toBe("0.00%");
  expect(input.report.issues).toContainEqual(
    expect.objectContaining({
      code: "feature-omitted",
      locations: expect.arrayContaining(["Sales[Day].columnMetadata"]),
    }),
  );
});
