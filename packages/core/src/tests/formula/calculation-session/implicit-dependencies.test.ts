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
  return { workbook, sheet, session, formula, edit, read };
}

describe("implicit formula dependencies", () => {
  test("uses every array IF condition, including blanks, across simultaneous branch edits", () => {
    const { sheet, session, formula, edit, read } = fixture();
    edit(0, 0, 1);
    edit(1, 0, 10);
    edit(2, 0, 20);
    formula(3, "=SUM(IF(A1:A2,B1,C1))");
    formula(4, "=IFERROR(MAX(IF(A1:A2,B1+1,C1+1)),999)");
    formula(5, "=SUM(IF(A1:A2,B1:B2,C1:C2))");
    formula(6, "=SUM(IF(A1:A2,IF(B1>0,B1,C1),C1))");
    formula(7, "=D1+E1+F1+G1");
    expect(read(3, 4, 5, 6, 7)).toEqual([30, 21, 10, 30, 91]);

    const b = { row: 0, column: 1 };
    const c = { row: 0, column: 2 };
    setCellValue(sheet, b, 45);
    setCellValue(sheet, c, 14);
    session.invalidateCells([b, c].map((address) => ({ sheetId: sheet.id, address })));
    expect(read(7, 3, 4, 5, 6)).toEqual([209, 59, 46, 45, 59]);
    edit(0, 0, 0);
    expect(read(3, 4, 5, 6)).toEqual([28, 15, 14, 28]);
  });

  test("a formula referencing a blank remains blank on first read and in array IF", () => {
    const { sheet, formula, edit, read, session } = fixture();
    edit(0, 0, 1);
    edit(1, 0, 10);
    edit(2, 0, 20);
    const a2 = { row: 1, column: 0 };
    setCellContent(sheet, a2, { kind: "formula", formula: { source: "=A3" } });
    formula(3, "=SUM(IF(A1:A2,B1,C1))");
    const evaluator = session.getEvaluator(sheet.id);
    expect(evaluator.getComputedValue(a2)).toBeNull();
    expect(evaluator.getComputedValue(a2)).toBeNull();
    expect(read(3)).toEqual([30]);
    edit(2, 0, 14);
    expect(read(3)).toEqual([24]);
    edit(0, 2, 1);
    expect(read(3)).toEqual([20]);
  });

  test("checks unselected array shapes without following unused self-references", () => {
    const { formula, edit, read } = fixture();
    edit(0, 0, 1);
    edit(0, 1, 1);
    edit(1, 0, 10);
    edit(2, 0, 2);
    formula(3, "=SUM(IF(A1:A2>0,B1,SEQUENCE(C1)))");
    formula(4, "=SUM(IF(A1:A2,B1,E1))");
    formula(5, "=SUM(IF(A1>0,B1,SEQUENCE(C1)))");
    formula(6, "=IFERROR(D1,99)");
    expect(read(3, 4, 5, 6)).toEqual([20, 20, 10, 20]);
    edit(2, 0, 3);
    expect(read(3)).toMatchObject([{ code: "VALUE" }]);
    expect(read(4, 5, 6)).toEqual([20, 10, 99]);
    edit(2, 0, 2);
    expect(read(6)).toEqual([20]);
  });

  test("an error in an IF condition selects neither result for that element", () => {
    const { sheet, formula, edit, read } = fixture();
    edit(0, 0, 1);
    setCellContent(sheet, { row: 1, column: 0 }, { kind: "formula", formula: { source: "=1/0" } });
    edit(1, 0, 10);
    formula(2, "=IFERROR(SUM(IF(A1:A2,5,C1)),B1)");
    expect(read(2)).toEqual([10]);
    edit(1, 0, 15);
    expect(read(2)).toEqual([15]);
  });

  test("resolves computed dimensions before checking an unused array branch", () => {
    const { formula, edit, read } = fixture();
    edit(0, 0, 1);
    edit(0, 1, 1);
    edit(1, 0, 10);
    edit(1, 1, 3);
    formula(2, "=B2");
    formula(3, "=SUM(IF(A1:A2,B1,SEQUENCE(C1)+D1))");
    formula(4, "=SUM(IF(A1:A2,B1,IF(C1=3,SEQUENCE(C1),E1)))");
    formula(5, "=SUM(IF(A1:A2,B1,F1:F2))");
    formula(6, "=SUM(IF(A1:A2,B1,INDEX(G1:G2,1)))");
    expect(read(3, 4, 5, 6)).toMatchObject([{ code: "VALUE" }, { code: "VALUE" }, 20, 20]);
    edit(1, 1, 2);
    expect(read(4, 3, 5)).toEqual([20, 20, 20]);
    edit(1, 1, 3);
    expect(read(4, 3)).toMatchObject([{ code: "VALUE" }, { code: "VALUE" }]);
  });

  test("uses the runtime's range semantics for named arguments of lazy functions", () => {
    const { workbook, sheet, formula, edit, read } = fixture();
    const address = { row: 0, column: 0 };
    workbook.definedNames.set("source", {
      id: "source",
      name: "SourceValue",
      reference: { sheetId: sheet.id, start: address, end: address },
    });
    workbook.definedNames.set("multi", {
      id: "multi",
      name: "MultiSource",
      reference: { sheetId: sheet.id, start: address, end: { row: 1, column: 0 } },
    });
    edit(0, 0, 1);
    setCellContent(sheet, { row: 1, column: 0 }, { kind: "formula", formula: { source: "=1/0" } });
    edit(1, 0, 10);
    formula(2, "=SUM(IFERROR(SourceValue,B1))");
    formula(3, "=SUM(IFERROR(IFS(SourceValue,D1,TRUE,1),B1))");
    formula(4, "=SUM(IFERROR(SWITCH(SourceValue,1,E1,3),B1))");
    formula(5, "=SUM(IF(SourceValue,B1,F1))");
    formula(6, "=SUM(IFERROR(MultiSource,B1))");
    formula(7, "=SUM(IFERROR(IFS(MultiSource,B1,TRUE,1),B1))");
    formula(8, "=SUM(IFERROR(SWITCH(MultiSource,1,B1,3),B1))");
    expect(read(2, 3, 4, 5, 6, 7, 8)).toEqual([
      1,
      expect.objectContaining({ code: "CYCLE" }),
      expect.objectContaining({ code: "CYCLE" }),
      10,
      11,
      20,
      20,
    ]);
    edit(1, 0, 15);
    expect(read(2, 3, 4, 5, 6, 7, 8)).toEqual([
      1,
      expect.objectContaining({ code: "CYCLE" }),
      expect.objectContaining({ code: "CYCLE" }),
      15,
      16,
      30,
      30,
    ]);
    edit(0, 0, 0);
    expect(read(2, 3, 4, 5)).toEqual([0, 1, 3, expect.objectContaining({ code: "CYCLE" })]);
  });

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

  test.each(["=IFS(FALSE,99,IFERROR(B1,1),C1,TRUE,30)", "=SWITCH(1,IFERROR(B1,1),C1,30)"])(
    "waits for a computed candidate before selecting a result in %s",
    (source) => {
      const { formula, edit, read } = fixture();
      edit(0, 0, 0);
      formula(1, "=A1");
      formula(2, source);
      expect(read(2)).toEqual([30]);
      edit(0, 0, 1);
      expect(read(2)).toMatchObject([{ code: "CYCLE" }]);
      edit(0, 0, 0);
      expect(read(2)).toEqual([30]);
    },
  );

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

  test("resolves computed inputs beyond the SUMIF and AVERAGEIF value anchor before their dependents", () => {
    const { sheet, formula, edit, read } = fixture();
    edit(0, 0, 1);
    edit(0, 1, 1);
    edit(1, 0, 10);
    edit(3, 0, 2);
    setCellContent(sheet, { row: 1, column: 1 }, { kind: "formula", formula: { source: "=D1" } });
    formula(2, "=SUMIF(A1:A2,1,B1)");
    formula(4, "=SUM(C1:C2)");
    formula(5, "=AVERAGEIF(A2:A1,1,B1:B1)");
    expect(read(4, 5)).toEqual([12, 6]);
    edit(3, 0, 3);
    expect(read(5, 4)).toEqual([6.5, 13]);
  });

  test("only schedules matched rows in the extended SUMIF value range", () => {
    const { sheet, session, edit } = fixture();
    edit(0, 0, 1);
    edit(0, 1, 0);
    edit(1, 0, 10);
    const address = { row: 1, column: 1 };
    setCellContent(sheet, address, { kind: "formula", formula: { source: "=SUMIF(A1:A2,1,B1)" } });
    const read = () => session.getEvaluator(sheet.id).getComputedValue(address);
    expect(read()).toBe(10);
    edit(0, 1, 1);
    expect(read()).toMatchObject({ code: "CYCLE" });
    edit(0, 1, 0);
    expect(read()).toBe(10);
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
