import { describe, expect, test } from "vitest";
import { createFormulaEvaluationSession, evaluateFormulaSelection } from "../../formula/index.js";
import {
  createSheet,
  getActiveSheet,
  insertSheet,
  setCellContent,
  setCellValue,
  type Sheet,
} from "../../workbook.js";
import { createTestWorkbook } from "../helpers.js";

const formula = (sheet: Sheet, row: number, column: number, source: string) =>
  setCellContent(sheet, { row, column }, { kind: "formula", formula: { source } });

describe("partial F9 formula selection evaluation", () => {
  test("evaluates exact AST sub-expressions, sheet-qualified refs, parenthesized expressions, and 2D arrays", () => {
    const workbook = createTestWorkbook();
    const sheet1 = getActiveSheet(workbook);
    const sheet2 = createSheet("Rates", "sheet-2");
    insertSheet(workbook, sheet2);
    setCellValue(sheet2, { row: 0, column: 0 }, 4);
    setCellValue(sheet1, { row: 0, column: 0 }, 10);

    const src1 = "=SUM(A1 + Rates!A1, 2 * 3)";
    const ratesStart = src1.indexOf("Rates!A1");
    expect(
      evaluateFormulaSelection(
        workbook,
        sheet1.id,
        { row: 1, column: 0 },
        src1,
        ratesStart,
        ratesStart + "Rates!A1".length,
      ),
    ).toEqual({
      ok: true,
      start: ratesStart,
      end: ratesStart + "Rates!A1".length,
      replacementText: "4",
    });

    const addStart = src1.indexOf("A1 + Rates!A1");
    expect(
      evaluateFormulaSelection(
        workbook,
        sheet1.id,
        { row: 1, column: 0 },
        src1,
        addStart,
        addStart + "A1 + Rates!A1".length,
      ),
    ).toEqual({
      ok: true,
      start: addStart,
      end: addStart + "A1 + Rates!A1".length,
      replacementText: "14",
    });

    // Collapsed or full selection evaluates the whole root expression.
    expect(
      evaluateFormulaSelection(workbook, sheet1.id, { row: 1, column: 0 }, src1, 0, 0),
    ).toEqual({
      ok: true,
      start: 1,
      end: src1.length,
      replacementText: "20",
    });
    expect(
      evaluateFormulaSelection(workbook, sheet1.id, { row: 1, column: 0 }, src1, 0, src1.length),
    ).toEqual({
      ok: true,
      start: 1,
      end: src1.length,
      replacementText: "20",
    });

    // 2D array constant literal serialization.
    const arrSrc = "=SUM(SEQUENCE(2, 2))";
    const seqStart = arrSrc.indexOf("SEQUENCE(2, 2)");
    expect(
      evaluateFormulaSelection(
        workbook,
        sheet1.id,
        { row: 1, column: 0 },
        arrSrc,
        seqStart,
        seqStart + "SEQUENCE(2, 2)".length,
      ),
    ).toEqual({
      ok: true,
      start: seqStart,
      end: seqStart + "SEQUENCE(2, 2)".length,
      replacementText: "{1,2;3,4}",
    });

    // Parenthesized sub-expression selection inside =(1+2)*3.
    const parenSrc = "=(1+2)*3";
    expect(
      evaluateFormulaSelection(workbook, sheet1.id, { row: 1, column: 0 }, parenSrc, 2, 5),
    ).toEqual({
      ok: true,
      start: 2,
      end: 5,
      replacementText: "3",
    });
  });

  test("binds enclosing LET variables when evaluating nested selections", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    const src = "=LET(x, 10, y, x * 2, x + y + 5)";
    const bodyStart = src.indexOf("x + y + 5");

    expect(
      evaluateFormulaSelection(
        workbook,
        sheet.id,
        { row: 0, column: 0 },
        src,
        bodyStart,
        bodyStart + "x + y + 5".length,
      ),
    ).toEqual({
      ok: true,
      start: bodyStart,
      end: bodyStart + "x + y + 5".length,
      replacementText: "35",
    });

    // Selecting parameter declaration `x` must fail rather than replacing the variable name.
    const declRes = evaluateFormulaSelection(workbook, sheet.id, { row: 0, column: 0 }, src, 5, 6);
    expect(declRes.ok).toBe(false);
  });

  test("rejects invalid syntax, precedence-violating slices, and partial tokens", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);

    expect(
      evaluateFormulaSelection(workbook, sheet.id, { row: 0, column: 0 }, "=SUM(1+", 0, 0).ok,
    ).toBe(false);
    // `1+2` inside `=1+2*3` is not a valid AST node because `*` binds tighter.
    expect(
      evaluateFormulaSelection(workbook, sheet.id, { row: 0, column: 0 }, "=1+2*3", 1, 4).ok,
    ).toBe(false);
    // Function name alone without arguments.
    expect(
      evaluateFormulaSelection(workbook, sheet.id, { row: 0, column: 0 }, "=SUM(1,2)", 1, 4).ok,
    ).toBe(false);
    // Whitespace-only non-collapsed slice.
    expect(
      evaluateFormulaSelection(workbook, sheet.id, { row: 0, column: 0 }, "=1 + 2", 2, 3).ok,
    ).toBe(false);
    // Unbound LAMBDA parameter expression.
    const mapSrc = "=MAP(A1:A2, LAMBDA(p, p + 1))";
    const pPlus = mapSrc.indexOf("p + 1");
    expect(
      evaluateFormulaSelection(
        workbook,
        sheet.id,
        { row: 0, column: 0 },
        mapSrc,
        pPlus,
        pPlus + "p + 1".length,
      ).ok,
    ).toBe(false);
  });

  test("formats string quotes, booleans, and errors cleanly", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    const src = '="a""b" & "!"';
    expect(
      evaluateFormulaSelection(workbook, sheet.id, { row: 0, column: 0 }, src, 1, src.length),
    ).toEqual({
      ok: true,
      start: 1,
      end: src.length,
      replacementText: '"a""b!"',
    });

    const errSrc = "=1/0";
    expect(
      evaluateFormulaSelection(workbook, sheet.id, { row: 0, column: 0 }, errSrc, 1, errSrc.length),
    ).toEqual({
      ok: true,
      start: 1,
      end: errSrc.length,
      replacementText: "#DIV/0!",
    });
  });
});

describe("step-by-step formula evaluation session", () => {
  test("steps left-to-right innermost-first with reference-before-dereference", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    setCellValue(sheet, { row: 0, column: 0 }, 2); // A1
    setCellValue(sheet, { row: 0, column: 1 }, 3); // B1
    const source = "=A1+B1*4";
    formula(sheet, 0, 2, source);

    const session = createFormulaEvaluationSession(
      workbook,
      sheet.id,
      { row: 0, column: 2 },
      source,
    );
    let snap = session.getSnapshot();
    expect(snap).toMatchObject({
      expressionText: "=A1+B1*4",
      isComplete: false,
      canEvaluate: true,
      canStepIn: false,
      canStepOut: false,
      stackDepth: 0,
    });
    expect(snap.expressionText.slice(snap.underlineStart, snap.underlineEnd)).toBe("A1");

    snap = session.evaluateNext();
    expect(snap.expressionText).toBe("=2+B1*4");
    expect(snap.expressionText.slice(snap.underlineStart, snap.underlineEnd)).toBe("B1");

    snap = session.evaluateNext();
    expect(snap.expressionText).toBe("=2+3*4");
    expect(snap.expressionText.slice(snap.underlineStart, snap.underlineEnd)).toBe("3*4");

    snap = session.evaluateNext();
    expect(snap.expressionText).toBe("=2+12");
    expect(snap.expressionText.slice(snap.underlineStart, snap.underlineEnd)).toBe("2+12");

    snap = session.evaluateNext();
    expect(snap).toMatchObject({
      expressionText: "=14",
      resultText: "14",
      isComplete: true,
      canEvaluate: false,
      canStepIn: false,
      canStepOut: false,
      stackDepth: 0,
    });

    snap = session.restart();
    expect(snap.expressionText).toBe("=A1+B1*4");
    expect(snap.isComplete).toBe(false);
  });

  test("short-circuits IF, IFS, SWITCH, CHOOSE, IFERROR, and IFNA without evaluating untaken branches", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    setCellValue(sheet, { row: 0, column: 0 }, 1); // A1
    setCellValue(sheet, { row: 0, column: 1 }, 20); // B1

    const ifSrc = "=IF(A1>0, B1+5, 1/0)";
    const ifSession = createFormulaEvaluationSession(
      workbook,
      sheet.id,
      { row: 0, column: 2 },
      ifSrc,
    );
    expect(
      ifSession
        .getSnapshot()
        .expressionText.slice(
          ifSession.getSnapshot().underlineStart,
          ifSession.getSnapshot().underlineEnd,
        ),
    ).toBe("A1");
    expect(ifSession.evaluateNext().expressionText).toBe("=IF(1>0, B1+5, 1/0)");
    expect(ifSession.evaluateNext().expressionText).toBe("=IF(TRUE, B1+5, 1/0)");
    // Taken branch B1+5 is stepped before IF collapses; untaken 1/0 is never touched.
    expect(ifSession.evaluateNext().expressionText).toBe("=IF(TRUE, 20+5, 1/0)");
    expect(ifSession.evaluateNext().expressionText).toBe("=IF(TRUE, 25, 1/0)");
    const ifDone = ifSession.evaluateNext();
    expect(ifDone).toMatchObject({ expressionText: "=25", resultText: "25", isComplete: true });

    const ifsSession = createFormulaEvaluationSession(
      workbook,
      sheet.id,
      { row: 1, column: 0 },
      "=IFS(FALSE, 1/0, A1=1, B1*2, TRUE, 999)",
    );
    expect(ifsSession.evaluateNext().expressionText).toBe("=IFS(FALSE, 1/0, 1=1, B1*2, TRUE, 999)");
    expect(ifsSession.evaluateNext().expressionText).toBe(
      "=IFS(FALSE, 1/0, TRUE, B1*2, TRUE, 999)",
    );
    expect(ifsSession.evaluateNext().expressionText).toBe(
      "=IFS(FALSE, 1/0, TRUE, 20*2, TRUE, 999)",
    );
    expect(ifsSession.evaluateNext().expressionText).toBe("=IFS(FALSE, 1/0, TRUE, 40, TRUE, 999)");
    expect(ifsSession.evaluateNext().resultText).toBe("40");

    const switchSession = createFormulaEvaluationSession(
      workbook,
      sheet.id,
      { row: 2, column: 0 },
      "=SWITCH(A1, 2, 1/0, 1, B1+1, 99)",
    );
    expect(switchSession.evaluateNext().expressionText).toBe("=SWITCH(1, 2, 1/0, 1, B1+1, 99)");
    expect(switchSession.evaluateNext().expressionText).toBe("=SWITCH(1, 2, 1/0, 1, 20+1, 99)");
    expect(switchSession.evaluateNext().expressionText).toBe("=SWITCH(1, 2, 1/0, 1, 21, 99)");
    expect(switchSession.evaluateNext().resultText).toBe("21");

    const chooseSession = createFormulaEvaluationSession(
      workbook,
      sheet.id,
      { row: 3, column: 0 },
      "=CHOOSE(A1+1, 1/0, B1+2)",
    );
    expect(chooseSession.evaluateNext().expressionText).toBe("=CHOOSE(1+1, 1/0, B1+2)");
    expect(chooseSession.evaluateNext().expressionText).toBe("=CHOOSE(2, 1/0, B1+2)");
    expect(chooseSession.evaluateNext().expressionText).toBe("=CHOOSE(2, 1/0, 20+2)");
    expect(chooseSession.evaluateNext().expressionText).toBe("=CHOOSE(2, 1/0, 22)");
    expect(chooseSession.evaluateNext().resultText).toBe("22");

    const ifErrSession = createFormulaEvaluationSession(
      workbook,
      sheet.id,
      { row: 4, column: 0 },
      "=IFERROR(B1/2, 1/0)",
    );
    expect(ifErrSession.evaluateNext().expressionText).toBe("=IFERROR(20/2, 1/0)");
    expect(ifErrSession.evaluateNext().expressionText).toBe("=IFERROR(10, 1/0)");
    expect(ifErrSession.evaluateNext().resultText).toBe("10");

    const ifNaSession = createFormulaEvaluationSession(
      workbook,
      sheet.id,
      { row: 5, column: 0 },
      "=IFNA(#N/A, B1+3)",
    );
    expect(ifNaSession.evaluateNext().expressionText).toBe("=IFNA(#N/A, 20+3)");
    expect(ifNaSession.evaluateNext().expressionText).toBe("=IFNA(#N/A, 23)");
    expect(ifNaSession.evaluateNext().resultText).toBe("23");
  });

  test("supports cross-sheet stepIn / stepOut and spill reference stepIn", () => {
    const workbook = createTestWorkbook();
    const sheet1 = getActiveSheet(workbook);
    const sheet2 = createSheet("Helper", "sheet-2");
    insertSheet(workbook, sheet2);

    setCellValue(sheet2, { row: 0, column: 2 }, 5); // Helper!C1
    formula(sheet2, 0, 1, "=C1 * 2"); // Helper!B1 = 10
    formula(sheet1, 0, 1, "=SEQUENCE(2)"); // Sheet1!B1 spills {1;2}
    formula(sheet1, 0, 0, "=Helper!B1 + SUM(B1#)");

    const session = createFormulaEvaluationSession(
      workbook,
      sheet1.id,
      { row: 0, column: 0 },
      "=Helper!B1 + SUM(B1#)",
    );

    let snap = session.getSnapshot();
    expect(snap.canStepIn).toBe(true);
    expect(snap.expressionText.slice(snap.underlineStart, snap.underlineEnd)).toBe("Helper!B1");
    expect(snap.activeLocation).toEqual({
      sheetId: sheet1.id,
      sheetName: "Sheet1",
      address: { row: 0, column: 0 },
    });

    snap = session.stepIn();
    expect(snap).toMatchObject({
      expressionText: "=C1 * 2",
      stackDepth: 1,
      canStepOut: true,
      canStepIn: false,
      activeLocation: {
        sheetId: sheet2.id,
        sheetName: "Helper",
        address: { row: 0, column: 1 },
      },
    });
    expect(snap.expressionText.slice(snap.underlineStart, snap.underlineEnd)).toBe("C1");

    snap = session.evaluateNext();
    expect(snap.expressionText).toBe("=5 * 2");
    snap = session.evaluateNext();
    expect(snap).toMatchObject({
      expressionText: "=10",
      resultText: "10",
      canEvaluate: false,
      canStepOut: true,
      isComplete: false,
      stackDepth: 1,
    });

    snap = session.stepOut();
    expect(snap).toMatchObject({
      expressionText: "=10 + SUM(B1#)",
      stackDepth: 0,
      canStepOut: false,
      canStepIn: true,
      activeLocation: {
        sheetId: sheet1.id,
        sheetName: "Sheet1",
        address: { row: 0, column: 0 },
      },
    });
    expect(snap.expressionText.slice(snap.underlineStart, snap.underlineEnd)).toBe("B1#");

    snap = session.evaluateNext();
    expect(snap.expressionText).toBe("=10 + SUM({1;2})");
    snap = session.evaluateNext();
    expect(snap.expressionText).toBe("=10 + 3");
    snap = session.evaluateNext();
    expect(snap).toMatchObject({
      expressionText: "=13",
      resultText: "13",
      isComplete: true,
      canEvaluate: false,
    });
  });

  test("preserves reference slots in ROW/ISBLANK/OFFSET and steps LET cleanly", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    setCellValue(sheet, { row: 0, column: 0 }, 7);

    const rowSession = createFormulaEvaluationSession(
      workbook,
      sheet.id,
      { row: 1, column: 0 },
      "=ROW(B3) + IF(ISBLANK(C3), 10, 0)",
    );
    expect(rowSession.evaluateNext().expressionText).toBe("=3 + IF(ISBLANK(C3), 10, 0)");
    expect(rowSession.evaluateNext().expressionText).toBe("=3 + IF(TRUE, 10, 0)");
    expect(rowSession.evaluateNext().expressionText).toBe("=3 + 10");
    expect(rowSession.evaluateNext().resultText).toBe("13");

    const letSession = createFormulaEvaluationSession(
      workbook,
      sheet.id,
      { row: 2, column: 0 },
      "=LET(x, A1 + 3, x * 2)",
    );
    expect(letSession.evaluateNext().expressionText).toBe("=LET(x, 7 + 3, x * 2)");
    expect(letSession.evaluateNext().expressionText).toBe("=LET(x, 10, x * 2)");
    expect(letSession.evaluateNext().expressionText).toBe("=LET(x, 10, 10 * 2)");
    expect(letSession.evaluateNext().expressionText).toBe("=LET(x, 10, 20)");
    expect(letSession.evaluateNext().resultText).toBe("20");
  });

  test("handles DefinedName stepIn, early stepOut, blank concatenation, and parse errors", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    setCellValue(sheet, { row: 0, column: 0 }, 4); // A1
    formula(sheet, 0, 1, "=A1 * 3"); // B1 = 12
    workbook.definedNames.set("bonus", {
      id: "bonus",
      name: "Bonus",
      reference: { sheetId: sheet.id, start: { row: 0, column: 1 }, end: { row: 0, column: 1 } },
    });

    const session = createFormulaEvaluationSession(
      workbook,
      sheet.id,
      { row: 1, column: 0 },
      '=Bonus + 1 & C1 & ""',
    );
    expect(session.getSnapshot().canStepIn).toBe(true);
    expect(
      session
        .getSnapshot()
        .expressionText.slice(
          session.getSnapshot().underlineStart,
          session.getSnapshot().underlineEnd,
        ),
    ).toBe("Bonus");

    // Step into DefinedName target B1, then step out early before B1 completes.
    const steppedIn = session.stepIn();
    expect(steppedIn.stackDepth).toBe(1);
    expect(steppedIn.activeLocation.address).toEqual({ row: 0, column: 1 });
    expect(steppedIn.expressionText).toBe("=A1 * 3");

    const steppedOut = session.stepOut();
    expect(steppedOut.stackDepth).toBe(0);
    expect(steppedOut.expressionText).toBe('=12 + 1 & C1 & ""');

    expect(session.evaluateNext().expressionText).toBe('=13 & C1 & ""');
    // Blank C1 inside & evaluates to "" rather than "0".
    expect(session.evaluateNext().expressionText).toBe('=13 & "" & ""');
    expect(session.evaluateNext().expressionText).toBe('="13" & ""');
    const done = session.evaluateNext();
    expect(done).toMatchObject({
      expressionText: '="13"',
      resultText: "13",
      isComplete: true,
    });

    const badSession = createFormulaEvaluationSession(
      workbook,
      sheet.id,
      { row: 2, column: 0 },
      "=SUM(",
    );
    expect(badSession.getSnapshot()).toMatchObject({
      isComplete: true,
      canEvaluate: false,
      canStepIn: false,
      canStepOut: false,
      resultText: "#PARSE!",
    });
  });

  test("handles LET shadowing and array IFERROR fallback in partial and step evaluation", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    workbook.definedNames.set("x", {
      id: "x",
      name: "x",
      reference: { sheetId: sheet.id, start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
    });
    setCellValue(sheet, { row: 0, column: 0 }, 100);

    const shadowed = "=LET(x, x + 5, x, x * 2, x + 1)";
    const bodyStart = shadowed.lastIndexOf("x + 1");
    expect(
      evaluateFormulaSelection(
        workbook,
        sheet.id,
        { row: 1, column: 0 },
        shadowed,
        bodyStart,
        bodyStart + "x + 1".length,
      ),
    ).toEqual({
      ok: true,
      start: bodyStart,
      end: bodyStart + "x + 1".length,
      replacementText: "211",
    });

    const stepLet = createFormulaEvaluationSession(
      workbook,
      sheet.id,
      { row: 1, column: 0 },
      "=LET(x, x + 5, x * 2)",
    );
    expect(stepLet.evaluateNext().expressionText).toBe("=LET(x, 100 + 5, x * 2)");
    expect(stepLet.evaluateNext().expressionText).toBe("=LET(x, 105, x * 2)");
    expect(stepLet.evaluateNext().expressionText).toBe("=LET(x, 105, 105 * 2)");
    expect(stepLet.evaluateNext().expressionText).toBe("=LET(x, 105, 210)");
    expect(stepLet.evaluateNext().resultText).toBe("210");

    const arrIfErr = createFormulaEvaluationSession(
      workbook,
      sheet.id,
      { row: 2, column: 0 },
      "=IFERROR({1, #DIV/0!}, 50 + 5)",
    );
    expect(arrIfErr.evaluateNext().expressionText).toBe("=IFERROR({1, #DIV/0!}, 55)");
    const arrDone = arrIfErr.evaluateNext();
    expect(arrDone.expressionText).toBe("={1,55}");
    expect(arrDone.resultText).toBe("{1,55}");
    expect(arrDone.isComplete).toBe(true);
  });
});
