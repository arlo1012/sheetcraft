import { describe, expect, test } from "vitest";
import {
  buildPivotResult,
  evaluatePivotFormula,
  getPivotDetails,
  normalizePivotTable,
  parsePivotFormula,
  type SheetPivotTable,
} from "../../pivot-tables.js";
import { createSetPivotTableCommand } from "../../commands/pivot-tables.js";
import { createInsertSheetAxisCommand } from "../../commands/structure.js";
import { executeWorkbookCommand, undoWorkbookCommand } from "../../history.js";
import { createFormulaError } from "../../formula/types.js";
import { deserializeWorkbook, serializeWorkbook } from "../../serialization.js";
import { getCellStyle } from "../../workbook.js";
import { fixture } from "./fixture.js";

const currency = { kind: "currency", currency: "USD", fractionDigits: 2 } as const;

describe("pivot formula parser and evaluator", () => {
  test("parses and evaluates arithmetic, comparisons, quoted refs, and scalar/aggregate helpers", () => {
    const ctx = {
      resolveName: (name: string) => {
        const key = name.trim().toLowerCase();
        if (key === "total sales") return 125.5;
        if (key === "units") return 10;
        if (key === "zero") return 0;
        if (key === "flag") return true;
        return undefined;
      },
    };
    expect(evaluatePivotFormula("=('Total Sales' + 4.5) / Units * 2 ^ 2", ctx)).toBe(52);
    expect(evaluatePivotFormula("=IF(Zero = 0, 0, 'Total Sales' / Zero)", ctx)).toBe(0);
    expect(evaluatePivotFormula("=ROUND(TotalSales_Missing, 2)", ctx)).toEqual(
      createFormulaError("NAME"),
    );
    expect(evaluatePivotFormula("=ROUND('Total Sales' / 3, 2)", ctx)).toBe(41.83);
    expect(evaluatePivotFormula("=ROUND(-2.5, 0)", ctx)).toBe(-3);
    expect(evaluatePivotFormula("=ABS(-15.5) + MIN(10, 4, 20) + MAX(1, 7)", ctx)).toBe(26.5);
    expect(
      evaluatePivotFormula(
        "=SUM('Total Sales', Units) + AVERAGE(10, 20) + COUNT(1, \"x\", 3)",
        ctx,
      ),
    ).toBe(152.5);
    expect(evaluatePivotFormula('=IF(AND(Units > 5, Flag), "OK", "NO")', ctx)).toBe("OK");
    expect(evaluatePivotFormula("=Units / Zero", ctx)).toEqual(createFormulaError("DIV0"));
  });

  test.each(["", "=", "1 +", "('Amount'", "'unterminated", "SUM(1,,2)"])(
    "rejects invalid formula syntax %j",
    (formula) => {
      expect(() => parsePivotFormula(formula)).toThrow(RangeError);
    },
  );
});

describe("pivot calculated fields", () => {
  test("evaluates calculated fields over bucket sums, subtotals, and grand totals", () => {
    const f = fixture([
      ["Region", "Quarter", "Amount", "Units"],
      ["East", "Q1", 10, 2],
      ["East", "Q1", 20, 3],
      ["East", "Q2", 30, 5],
      ["West", "Q1", 40, 4],
    ]);
    const table: SheetPivotTable = {
      ...f.table,
      calculatedFields: [
        { name: "AvgPrice", formula: "=IF(Units = 0, 0, Amount / Units)", numberFormat: currency },
        { name: "DoublePrice", formula: "=AvgPrice * 2" },
      ],
      values: [
        { field: 2, aggregate: "sum", caption: "Amount" },
        { field: 4, aggregate: "sum", caption: "Avg Price" },
        { field: 0, calculatedField: "DoublePrice", aggregate: "sum", caption: "Double" },
      ],
    };
    const result = buildPivotResult(f.workbook, table);
    // East/Q1: 30 / 5 = 6; East/Q2: 30 / 5 = 6; East total: 60 / 10 = 6
    // West/Q1: 40 / 4 = 10; West/Q2: 0; West total: 40 / 4 = 10
    // Grand Total: Q1 70/9, Q2 30/5 = 6, Overall 100 / 14
    expect(result.matrix[1]!.slice(0, 4)).toEqual(["East", 30, 6, 12]);
    expect(result.matrix[1]!.slice(7, 10)).toEqual([60, 6, 12]);
    expect(result.matrix[2]!.slice(0, 7)).toEqual(["West", 40, 10, 20, 0, 0, 0]);
    expect(result.matrix[3]![7]).toBe(100);
    expect(result.matrix[3]![8]).toBeCloseTo(100 / 14);
    expect(result.matrix[3]![9]).toBeCloseTo((100 / 14) * 2);

    executeWorkbookCommand(f.session, createSetPivotTableCommand(f.destination.id, table));
    const installed = f.destination.pivotTables![0]!;
    expect(
      getCellStyle(f.destination, {
        row: installed.anchor.row + 1,
        column: installed.anchor.column + 2,
      })?.numberFormat,
    ).toEqual(currency);
  });

  test("supports bucket aggregate functions, valueCondition filters, and dataOnRows with calculated fields", () => {
    const f = fixture([
      ["Region", "Quarter", "Total Sales", "Units"],
      ["East", "Q1", 10, 2],
      ["East", "Q1", 30, 3],
      ["West", "Q1", 40, 2],
    ]);
    const table: SheetPivotTable = {
      ...f.table,
      columnFields: [],
      dataOnRows: true,
      calculatedFields: [
        { name: "AvgOrder", formula: "=AVERAGE('Total Sales')" },
        { name: "UnitPrice", formula: "='Total Sales' / Units" },
      ],
      values: [
        { field: 4, aggregate: "sum", caption: "Avg Order" },
        { field: 5, aggregate: "sum", caption: "Unit Price" },
      ],
      axisFilters: [
        {
          axis: "rows",
          field: 0,
          valueCondition: {
            measure: 1,
            condition: { kind: "number", operator: "greaterThan", value: 10 },
          },
        },
      ],
    };
    const result = buildPivotResult(f.workbook, table);
    // East UnitPrice = 40/5 = 8 (filtered out); West UnitPrice = 40/2 = 20 (kept)
    expect(result.matrix).toEqual([
      ["Region", "Values", "Grand Total"],
      ["West", "Avg Order", 40],
      ["West", "Unit Price", 20],
      ["Grand Total", "Avg Order", 40],
      ["Grand Total", "Unit Price", 20],
    ]);
  });

  test("detects cyclic calculated fields without crashing", () => {
    const f = fixture();
    const result = buildPivotResult(f.workbook, {
      ...f.table,
      columnFields: [],
      calculatedFields: [
        { name: "A", formula: "=B + 1" },
        { name: "B", formula: "=A + 1" },
      ],
      values: [{ field: 4, aggregate: "sum", caption: "A" }],
    });
    expect(result.matrix[1]![1]).toEqual(createFormulaError("CYCLE"));
  });
});

describe("pivot calculated items and solveOrder", () => {
  test("computes calculated items on rows and columns without altering grand totals", () => {
    const f = fixture();
    const table: SheetPivotTable = {
      ...f.table,
      calculatedItems: [
        { field: 0, name: "AllRegions", formula: "=East + West" },
        { field: 1, name: "DeltaQ", formula: "=Q2 - Q1" },
      ],
    };
    const result = buildPivotResult(f.workbook, table);
    expect(result.matrix).toEqual([
      ["Region", "Q1 / Amount", "Q2 / Amount", "DeltaQ / Amount", "Grand Total / Amount"],
      ["East", 30, 30, 0, 60],
      ["West", 40, 0, -40, 40],
      ["AllRegions", 70, 30, -40, 100],
      ["Grand Total", 70, 30, -40, 100],
    ]);

    executeWorkbookCommand(f.session, createSetPivotTableCommand(f.destination.id, table));
    const installed = f.destination.pivotTables![0]!;
    expect(
      getPivotDetails(f.workbook, installed, {
        row: installed.anchor.row + 3,
        column: installed.anchor.column + 1,
      }).records,
    ).toEqual([]);
  });

  test("applies solveOrder at intersecting row and column calculated items", () => {
    const f = fixture();
    // East: Q1=30, Q2=30 -> Growth=(30-30)/30 = 0
    // West: Q1=40, Q2=0  -> Growth=(0-40)/40 = -1
    // Delta = West - East: Q1=10, Q2=-30
    // If Delta solves first (1) and Growth second (2): at (Delta, Growth), (-30 - 10) / 10 = -4
    const rowFirst = buildPivotResult(f.workbook, {
      ...f.table,
      calculatedItems: [
        { field: 0, name: "Delta", formula: "=West - East", solveOrder: 1 },
        { field: 1, name: "Growth", formula: "=(Q2 - Q1) / Q1", solveOrder: 2 },
      ],
    });
    expect(rowFirst.matrix[3]).toEqual(["Delta", 10, -30, -4, -20]);

    // If Growth solves first (1) and Delta second (2): at (Delta, Growth), -1 - 0 = -1
    const colFirst = buildPivotResult(f.workbook, {
      ...f.table,
      calculatedItems: [
        { field: 0, name: "Delta", formula: "=West - East", solveOrder: 2 },
        { field: 1, name: "Growth", formula: "=(Q2 - Q1) / Q1", solveOrder: 1 },
      ],
    });
    expect(colFirst.matrix[3]).toEqual(["Delta", 10, -30, -1, -20]);
  });

  test("clones, serializes, validates, and remaps calculatedFields and calculatedItems", () => {
    const f = fixture();
    const table: SheetPivotTable = {
      ...f.table,
      calculatedFields: [{ name: "Avg", formula: "=Amount / Units", numberFormat: currency }],
      calculatedItems: [{ field: 0, name: "Combined", formula: "=East + West", solveOrder: 1 }],
      values: [{ field: 4, aggregate: "sum", caption: "Avg" }],
    };
    const cloned = normalizePivotTable(table);
    cloned.calculatedFields![0]!.name = "Other";
    cloned.calculatedItems![0]!.name = "OtherItem";
    expect(table.calculatedFields![0]!.name).toBe("Avg");
    expect(table.calculatedItems![0]!.name).toBe("Combined");

    executeWorkbookCommand(f.session, createSetPivotTableCommand(f.destination.id, table));
    const snapshot = serializeWorkbook(f.workbook);
    expect(serializeWorkbook(deserializeWorkbook(snapshot))).toEqual(snapshot);

    const before = serializeWorkbook(f.workbook);
    executeWorkbookCommand(f.session, createInsertSheetAxisCommand(f.source.id, "column", 1, 1));
    const shifted = f.destination.pivotTables![0]!;
    expect(shifted.values[0]!.field).toBe(5);
    expect(shifted.calculatedItems![0]!.field).toBe(0);
    expect(undoWorkbookCommand(f.session)).toBe(true);
    expect(serializeWorkbook(f.workbook)).toEqual(before);

    expect(() =>
      normalizePivotTable({
        ...f.table,
        calculatedFields: [
          { name: "Dup", formula: "=Amount" },
          { name: "dup", formula: "=Units" },
        ],
      }),
    ).toThrow(RangeError);
    expect(() =>
      normalizePivotTable({
        ...f.table,
        calculatedItems: [{ field: 99, name: "Bad", formula: "=East" }],
      }),
    ).toThrow(RangeError);
  });
});
