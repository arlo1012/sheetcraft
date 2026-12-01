import { describe, expect, test } from "vitest";
import { createWorkbookCalculationSession } from "../../../formula/calculation-session.js";
import { DEFAULT_FORMULA_FUNCTION_REGISTRY } from "../../../formula/functions.js";
import { getActiveSheet, setCellContent } from "../../../workbook.js";
import { createTestWorkbook } from "../../helpers.js";

describe("incremental dependency graph in calculation session", () => {
  test("marks RAND, RANDBETWEEN, NOW, and TODAY as volatile metadata", () => {
    for (const name of ["RAND", "RANDBETWEEN", "NOW", "TODAY"]) {
      expect(DEFAULT_FORMULA_FUNCTION_REGISTRY.get(name)?.metadata.volatile).toBe(true);
    }
    expect(DEFAULT_FORMULA_FUNCTION_REGISTRY.get("SUM")?.metadata.volatile).toBeUndefined();
  });

  test("dirties only reverse-dependent and volatile formulas on targeted cell invalidation", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);

    // Unrelated formula that reads A1 and writes B1
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: 10 });
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "formula", formula: { source: "=A1*2" } });

    // Dependent chain: C1 -> D1 -> E1
    setCellContent(sheet, { row: 0, column: 2 }, { kind: "literal", value: 5 });
    setCellContent(sheet, { row: 0, column: 3 }, { kind: "formula", formula: { source: "=C1+1" } });
    setCellContent(
      sheet,
      { row: 0, column: 4 },
      { kind: "formula", formula: { source: "=D1*10" } },
    );

    // Range-dependent formula: F1 = SUM(C1:C3)
    setCellContent(
      sheet,
      { row: 0, column: 5 },
      { kind: "formula", formula: { source: "=SUM(C1:C3)" } },
    );

    // Volatile formula: G1 = RAND(), H1 = G1 + 1
    setCellContent(
      sheet,
      { row: 0, column: 6 },
      { kind: "formula", formula: { source: "=RAND()" } },
    );
    setCellContent(sheet, { row: 0, column: 7 }, { kind: "formula", formula: { source: "=G1+1" } });

    const session = createWorkbookCalculationSession(workbook);
    const eval1 = session.getEvaluator(sheet.id);
    expect(eval1.getComputedValue({ row: 0, column: 1 })).toBe(20);
    expect(eval1.getComputedValue({ row: 0, column: 3 })).toBe(6);
    expect(eval1.getComputedValue({ row: 0, column: 4 })).toBe(60);
    expect(eval1.getComputedValue({ row: 0, column: 5 })).toBe(5);
    const rand1 = eval1.getComputedValue({ row: 0, column: 6 }) as number;
    expect(eval1.getComputedValue({ row: 0, column: 7 })).toBe(rand1 + 1);

    // Directly mutate A1 WITHOUT invalidating A1 (proving B1 stays cached from dependency cache!)
    // and mutate C2 (inside C1:C3) + C1, then invalidate only C1 and C2.
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: 999 });
    setCellContent(sheet, { row: 0, column: 2 }, { kind: "literal", value: 7 });
    setCellContent(sheet, { row: 1, column: 2 }, { kind: "literal", value: 3 });
    session.invalidateCells([
      { sheetId: sheet.id, address: { row: 0, column: 2 } },
      { sheetId: sheet.id, address: { row: 1, column: 2 } },
    ]);

    const eval2 = session.getEvaluator(sheet.id);
    // B1 was NOT invalidated, so it retains its cached value 20!
    expect(eval2.getComputedValue({ row: 0, column: 1 })).toBe(20);
    // D1, E1, F1 were reverse-dependents of C1/C1:C3, so they recomputed!
    expect(eval2.getComputedValue({ row: 0, column: 3 })).toBe(8);
    expect(eval2.getComputedValue({ row: 0, column: 4 })).toBe(80);
    expect(eval2.getComputedValue({ row: 0, column: 5 })).toBe(10);
    // Volatile G1 and its dependent H1 recomputed!
    const rand2 = eval2.getComputedValue({ row: 0, column: 6 }) as number;
    expect(rand2).not.toBe(rand1);
    expect(eval2.getComputedValue({ row: 0, column: 7 })).toBe(rand2 + 1);
  });
});
