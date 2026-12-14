import { describe, expect, test } from "vitest";
import {
  applyPasteSpecialOperation,
  buildPasteLinkFormula,
  transposeMatrix,
  type GridPasteSpecialOptions,
  type PasteSpecialOperation,
  type PasteSpecialWhat,
} from "../../clipboard.js";
import { parseFormula } from "../../formula/parser.js";
import { createFormulaError } from "../../formula/types.js";
import { createSheetEvaluator, setCellContent, setCellValue } from "../../workbook.js";
import { createTestSheet } from "../helpers.js";

describe("clipboard paste special helpers", () => {
  test("exports paste special types and transposes rectangular matrices", () => {
    const what: PasteSpecialWhat = "all-except-borders";
    const operation: PasteSpecialOperation = "multiply";
    const options: GridPasteSpecialOptions = {
      what,
      operation,
      skipBlanks: true,
      transpose: true,
      link: false,
    };
    expect(options.what).toBe("all-except-borders");

    expect(
      transposeMatrix([
        [1, 2, 3],
        [4, 5, 6],
      ]),
    ).toEqual([
      [1, 4],
      [2, 5],
      [3, 6],
    ]);
    expect(transposeMatrix([[null, "x"]])).toEqual([[null], ["x"]]);
    expect(transposeMatrix([])).toEqual([]);
    expect(() => transposeMatrix([[]])).toThrow(RangeError);
    expect(() => transposeMatrix([[1, 2], [3]])).toThrow(RangeError);
  });

  test("builds Excel-compatible paste link formulas with proper sheet quoting", () => {
    const sameSheet = buildPasteLinkFormula("Sheet1", false, { row: 0, column: 0 });
    const simpleCross = buildPasteLinkFormula("Sheet2", true, { row: 2, column: 1 });
    const spacedCross = buildPasteLinkFormula("Sheet 2", true, { row: 0, column: 0 });
    const quotedCross = buildPasteLinkFormula("O'Brien's", true, { row: 4, column: 3 });
    const digitStartCross = buildPasteLinkFormula("2026", true, { row: 0, column: 26 });

    expect(sameSheet).toBe("=A1");
    expect(simpleCross).toBe("=Sheet2!B3");
    expect(spacedCross).toBe("='Sheet 2'!A1");
    expect(quotedCross).toBe("='O''Brien''s'!D5");
    expect(digitStartCross).toBe("='2026'!AA1");

    for (const formula of [sameSheet, simpleCross, spacedCross, quotedCross, digitStartCross]) {
      expect(parseFormula(formula).ok).toBe(true);
    }
  });

  test("applies arithmetic paste operations to numeric literals and blank destinations", () => {
    expect(
      applyPasteSpecialOperation(
        null,
        null,
        { content: { kind: "literal", value: 5 }, value: 5 },
        "add",
      ),
    ).toEqual({ kind: "literal", value: 5 });

    expect(
      applyPasteSpecialOperation(
        null,
        null,
        { content: { kind: "literal", value: 5 }, value: 5 },
        "subtract",
      ),
    ).toEqual({ kind: "literal", value: -5 });

    expect(
      applyPasteSpecialOperation(
        null,
        null,
        { content: { kind: "literal", value: -5 }, value: -5 },
        "multiply",
      ),
    ).toEqual({ kind: "literal", value: 0 });

    expect(
      applyPasteSpecialOperation(
        { kind: "literal", value: 20 },
        20,
        { content: { kind: "literal", value: 4 }, value: 4 },
        "divide",
      ),
    ).toEqual({ kind: "literal", value: 5 });

    expect(
      applyPasteSpecialOperation(
        { kind: "literal", value: 10 },
        10,
        { content: { kind: "literal", value: 0 }, value: 0 },
        "divide",
      ),
    ).toEqual({ kind: "error", error: createFormulaError("DIV0") });

    expect(
      applyPasteSpecialOperation(
        null,
        null,
        { content: { kind: "literal", value: 0 }, value: 0 },
        "divide",
      ),
    ).toEqual({ kind: "error", error: createFormulaError("DIV0") });
  });

  test("parenthesizes formula operands under arithmetic operations and evaluates accurately", () => {
    const destFormula = { kind: "formula" as const, formula: { source: "=A1+1" } };
    const srcFormula = { kind: "formula" as const, formula: { source: "=B1+2" } };

    expect(
      applyPasteSpecialOperation(
        destFormula,
        3,
        { content: { kind: "literal", value: 5 }, value: 5 },
        "multiply",
      ),
    ).toEqual({ kind: "formula", formula: { source: "=(A1+1)*5" } });

    expect(
      applyPasteSpecialOperation(
        destFormula,
        3,
        { content: { kind: "literal", value: -2 }, value: -2 },
        "add",
      ),
    ).toEqual({ kind: "formula", formula: { source: "=(A1+1)+(-2)" } });

    expect(
      applyPasteSpecialOperation(
        { kind: "literal", value: 10 },
        10,
        { content: srcFormula, value: 4 },
        "subtract",
        "=C1+2",
      ),
    ).toEqual({ kind: "formula", formula: { source: "=10-(C1+2)" } });

    expect(
      applyPasteSpecialOperation(null, null, { content: srcFormula, value: 4 }, "divide", "=C1+2"),
    ).toEqual({ kind: "formula", formula: { source: "=0/(C1+2)" } });

    const combined = applyPasteSpecialOperation(
      destFormula,
      3,
      { content: srcFormula, value: 4 },
      "multiply",
      "=B2+2",
    );
    expect(combined).toEqual({ kind: "formula", formula: { source: "=(A1+1)*(B2+2)" } });

    const sheet = createTestSheet();
    setCellValue(sheet, { row: 0, column: 0 }, 2); // A1
    setCellValue(sheet, { row: 1, column: 1 }, 4); // B2
    setCellContent(sheet, { row: 2, column: 0 }, combined);
    expect(createSheetEvaluator(sheet).getComputedValue({ row: 2, column: 0 })).toBe(18);
  });

  test("preserves non-numeric text, booleans, images, errors, and handles operation none", () => {
    const textDest = { kind: "literal" as const, value: "Total" };
    expect(
      applyPasteSpecialOperation(
        textDest,
        "Total",
        { content: { kind: "literal", value: 5 }, value: 5 },
        "add",
      ),
    ).toEqual(textDest);

    const textFormula = { kind: "formula" as const, formula: { source: '=CONCAT("a","b")' } };
    expect(
      applyPasteSpecialOperation(
        textFormula,
        "ab",
        { content: { kind: "literal", value: 5 }, value: 5 },
        "add",
      ),
    ).toEqual(textFormula);

    expect(
      applyPasteSpecialOperation(
        { kind: "literal", value: 10 },
        10,
        { content: { kind: "literal", value: "Label" }, value: "Label" },
        "add",
      ),
    ).toEqual({ kind: "literal", value: 10 });

    expect(
      applyPasteSpecialOperation(
        null,
        null,
        { content: { kind: "literal", value: "Label" }, value: "Label" },
        "add",
      ),
    ).toEqual({ kind: "literal", value: "Label" });

    expect(
      applyPasteSpecialOperation(
        { kind: "literal", value: 10 },
        10,
        { content: { kind: "formula", formula: { source: "=A1" } }, value: 5 },
        "none",
        "=B2",
      ),
    ).toEqual({ kind: "formula", formula: { source: "=B2" } });
  });
});
