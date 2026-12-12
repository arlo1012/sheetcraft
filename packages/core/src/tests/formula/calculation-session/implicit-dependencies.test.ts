import { describe, expect, test } from "vitest";
import { createWorkbookCalculationSession } from "../../../formula/calculation-session.js";
import { getActiveSheet, setCellContent, setCellValue } from "../../../workbook.js";
import { createTestWorkbook } from "../../helpers.js";

function fixture() {
  const workbook = createTestWorkbook();
  const sheet = getActiveSheet(workbook);
  const session = createWorkbookCalculationSession(workbook);
  const formula = (column: number, source: string) =>
    setCellContent(sheet, { row: 0, column }, { kind: "formula", formula: { source } });
  const edit = (column: number, row: number, value: number) => {
    const address = { row, column };
    setCellValue(sheet, address, value);
    session.invalidateCells([{ sheetId: sheet.id, address }]);
  };
  const read = (...columns: number[]) =>
    columns.map((column) => session.getEvaluator(sheet.id).getComputedValue({ row: 0, column }));
  return { sheet, formula, edit, read };
}

describe("implicit formula dependencies", () => {
  test("retains earlier failed IFS tests and SWITCH cases when a later result wins", () => {
    const { formula, edit, read } = fixture();
    edit(0, 0, 0);
    formula(1, "=IFS(FALSE,B1,A1=1,2,TRUE,3)");
    formula(2, "=SWITCH(1,A1,10,20)");
    formula(3, "=SWITCH(1,A1,10,1,30,D1)");
    formula(4, "=B1+C1+D1");
    expect(read(4)).toEqual([53]);
    edit(0, 0, 1);
    expect(read(1, 2, 3, 4)).toEqual([2, 10, 10, 22]);
    edit(0, 0, 0);
    expect(read(4)).toEqual([53]);
  });

  test("does not follow self-references in unmatched results or after an error", () => {
    const { formula, edit, read } = fixture();
    edit(0, 0, 0);
    formula(1, "=IFERROR(IFS(A1,B1),12)");
    formula(2, "=IFERROR(SWITCH(1,A1,C1),13)");
    formula(3, "=IFERROR(IFS(A1,1,1/0,D1),14)");
    expect(read(1, 2, 3)).toEqual([12, 13, 14]);
    edit(0, 0, 1);
    expect(read(1, 2)).toMatchObject([{ code: "CYCLE" }, { code: "CYCLE" }]);
    expect(read(3)).toEqual([1]);
    edit(0, 0, 0);
    expect(read(1, 2, 3)).toEqual([12, 13, 14]);
  });

  test("tracks SUMIF and AVERAGEIF when their value argument expands beyond its anchor", () => {
    const { sheet, formula, edit, read } = fixture();
    edit(0, 0, 1);
    edit(0, 1, 1);
    edit(1, 0, 10);
    edit(1, 1, 20);
    formula(2, "=SUMIF(A1:A2,1,B1)");
    formula(3, "=AVERAGEIF(A1:A2,1,B1)");
    formula(4, "=C1+D1");
    edit(5, 0, 4);
    formula(6, "=SUMIF(A1:A2,1,F1:F2)");
    expect(read(4, 6)).toEqual([45, 4]);
    // An unreported change distinguishes retained explicit-range results from a full reset.
    setCellValue(sheet, { row: 0, column: 5 }, 9);
    edit(1, 1, 40);
    expect(read(2, 3, 4, 6)).toEqual([50, 25, 75, 4]);
  });

  test("updates a filtered subtotal when another row changes the filter threshold", () => {
    const { sheet, formula, edit, read } = fixture();
    edit(0, 1, 10);
    edit(0, 2, 5);
    edit(1, 1, 4);
    sheet.filter = {
      range: { start: { row: 0, column: 0 }, end: { row: 2, column: 1 } },
      columns: [{ column: 0, allowedValues: [], condition: { kind: "average", above: true } }],
    };
    formula(2, "=SUBTOTAL(9,B2:B2)");
    formula(3, "=AGGREGATE(9,0,B2:B2)");
    expect(read(2, 3)).toEqual([4, 4]);
    edit(0, 2, 15);
    expect(read(2, 3)).toEqual([0, 0]);
  });
});
