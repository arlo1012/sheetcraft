import { describe, expect, test, vi } from "vitest";
import * as formula from "@sheetcraft/core/formula";
import { createBuiltinTableStyles } from "@sheetcraft/core/table-styles";
import {
  createWorkbook,
  getActiveSheet,
  setCellContent,
  setCellValue,
} from "@sheetcraft/core/workbook";
import { collectSheetErrorIssues } from "../../../../modules/data-tools/error-check-rules";

function scan(values: (string | number | null)[], calculatedColumnFormula?: string) {
  const workbook = createWorkbook({ id: "book", sheetId: "sheet", sheetName: "Sales" });
  const sheet = getActiveSheet(workbook);
  sheet.tables = [
    {
      id: "sales",
      name: "Sales",
      range: { start: { row: 0, column: 2 }, end: { row: values.length + 1, column: 2 } },
      columns: [{ id: "total", name: "Total", calculatedColumnFormula }],
      style: createBuiltinTableStyles()[1]!,
      headerRow: true,
      totalRow: true,
      firstColumn: false,
      lastColumn: false,
      bandedRows: true,
      bandedColumns: false,
      filterButton: true,
      filter: null,
    },
  ];
  for (const [index, value] of values.entries()) {
    const address = { row: index + 1, column: 2 };
    if (typeof value === "string")
      setCellContent(sheet, address, { kind: "formula", formula: { source: value } });
    else if (value !== null) setCellValue(sheet, address, value);
  }
  return collectSheetErrorIssues(workbook, sheet, { getComputedValue: () => 0 }).filter(
    (issue) => issue.kind === "calculated-column",
  );
}

describe("calculated column diagnostics", () => {
  test("keeps the first matching source and each exception's original content in the signature", () => {
    const anchor = "= sum('FY 24'!a3:$B3) + $B$2 ";
    const issues = scan([
      "=1",
      anchor,
      "=SUM('FY 24'!A4:$B4)+$B$2",
      null,
      "=SUM('FY 24'!A6:$B6)+$B$2",
      5,
      "=SUM('FY 24'!A8:$B8)+$B$2",
    ]);
    expect(issues).toEqual(
      [
        [1, { kind: "formula", formula: { source: "=1" } }],
        [4, null],
        [6, { kind: "literal", value: 5 }],
      ].map(([row, content]) => ({
        address: { row, column: 2 },
        kind: "calculated-column",
        signature: JSON.stringify({ tableId: "sales", columnId: "total", anchor, content }),
      })),
    );
  });

  test("counts all data rows and requires a strict majority in at least three rows", () => {
    for (const values of [
      ["=A2", 7],
      ["=A2", "=A3", null, 7],
      ["=A2*2", "=A3*3", "=A4*2", "=A5*3"],
      ["=A1", "=A1", "=A1"],
      [null, null, null],
      [1, 2, 3],
    ])
      expect(scan(values)).toEqual([]);
  });

  test("shifts whole rows but keeps structured selectors, quoted digits and constants fixed", () => {
    const values = [2, 3, 4, 5, 6].map((row) => `=SUM(${row}:${row + 1})+Sales[@Q2]+LEN("A2")*2`);
    values[1] = '=SUM(3:4)+Sales[@Q3]+LEN("A2")*2';
    values[3] = '=SUM(5:6)+Sales[@Q2]+LEN("A5")*2';
    expect(scan(values).map((issue) => issue.address.row)).toEqual([2, 4]);
  });

  test.each([
    { values: ["=A 2", "=A3", "=A4", "=B5"], rows: [4], anchor: "=A3" },
    { values: ["=#REF!", "=#REF!", "=A1", "=B1", "=X7"], rows: [4, 5], anchor: "=A1" },
    { values: ["=A1048576", "=#REF!", "=#REF!", "=X2"], rows: [4], anchor: "=A1048576" },
  ])(
    "preserves directional matching and first winning anchor for $values",
    ({ values, rows, anchor }) => {
      const issues = scan(values);
      expect(issues.map((issue) => issue.address.row)).toEqual(rows);
      for (const issue of issues) expect(JSON.parse(issue.signature).anchor).toBe(anchor);
    },
  );

  test("an explicit template still overrides the observed pattern", () => {
    const issues = scan(["=B2", "=B3", "=B4"], "=A2");
    expect(issues.map((issue) => JSON.parse(issue.signature).expected)).toEqual([
      "=A2",
      "=A3",
      "=A4",
    ]);
  });

  test("keeps copy translations linear for a large column even without a majority", () => {
    const size = 10_000;
    const translate = formula.translateFormulaForCopy;
    let copies = 0;
    const spy = vi.spyOn(formula, "translateFormulaForCopy").mockImplementation((...args) => {
      if (++copies > size * 8) throw new Error("Unexpected pairwise formula comparisons");
      return translate(...args);
    });
    try {
      const values = Array.from({ length: size }, (_, i) => `=A${i + 2}*${i}`);
      expect(scan(values)).toEqual([]);
      copies = 0;
      const typical = values.map((_, i) => `=A${i + 2}*B${i + 2}`);
      typical[0] = "=#REF!";
      expect(scan(typical).map((issue) => issue.address.row)).toEqual([1]);
      expect(copies).toBeGreaterThan(0);
    } finally {
      spy.mockRestore();
    }
  });
});
