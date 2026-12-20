import { ref } from "vue";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createSetCellContentCommand } from "@sheetcraft/core/commands";
import { createWorkbookCalculationSession } from "@sheetcraft/core/formula";
import {
  createWorkbookSession,
  executeWorkbookCommand,
  undoWorkbookCommand,
} from "@sheetcraft/core/history";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import {
  createSheet,
  createWorkbook,
  createWorkbookEvaluator,
  getActiveSheet,
  setCellContent,
  setCellValue,
  type CellAddress,
  type SheetEvaluator,
} from "@sheetcraft/core/workbook";
import { DUPLICATE_ERROR_CHECKS_STORAGE_KEY } from "../../../../modules/data-tools/duplicate-error-preferences";
import type { ReadErrorCheckMutationDelta } from "../../../../modules/data-tools/error-check-index";
import { useDuplicateErrorChecks } from "../../../../modules/data-tools/useDuplicateErrorChecks";

type Delta = ReturnType<ReadErrorCheckMutationDelta>;

function at(row: number, column: number): CellAddress {
  return { row, column };
}

function fixture() {
  const workbook = createWorkbook({ id: "errors-test", sheetId: "targets", sheetName: "Targets" });
  const sheet = getActiveSheet(workbook);
  const revision = ref(0);
  const calculationRevision = ref(0);
  let delta: Delta;
  const options = {
    getWorkbook: () => workbook,
    getSheet: () => sheet,
    getRevision: () => revision.value,
    getCalculationRevision: () => calculationRevision.value,
    getEvaluator: () => createWorkbookEvaluator(workbook, sheet.id),
  };
  const checks = useDuplicateErrorChecks({
    ...options,
    getMutationDelta: () => delta,
  });
  function change(changedCells: CellAddress[], changedFormulaCells?: CellAddress[]) {
    delta = { full: false, nonCellChanged: false, changedCells, changedFormulaCells };
    revision.value += 1;
  }
  function formula(row: number, column: number, source: string) {
    setCellContent(sheet, at(row, column), { kind: "formula", formula: { source } });
  }
  return { workbook, sheet, checks, change, formula, options, calculationRevision };
}

describe("incremental background error checks", () => {
  afterEach(() => localStorage.removeItem(DUPLICATE_ERROR_CHECKS_STORAGE_KEY));

  test("the grid checks only requested addresses and shares results with the active cell", () => {
    const f = fixture();
    for (let row = 0; row < 5_000; row++) {
      f.formula(row, 0, "=1");
    }
    setCellValue(f.sheet, at(4_999, 3), " 72 ");
    const reads = vi.spyOn(f.sheet.cells, Symbol.iterator);
    const getComputedValue = vi.fn(() => 1);
    const checks = useDuplicateErrorChecks({
      ...f.options,
      getEvaluator: () => ({ getComputedValue }) as SheetEvaluator,
    });
    expect(checks.ignoredCount.value).toBe(0);
    const first = checks.gridErrorCells.value;
    expect(first.has("0:0")).toBe(false);
    expect(checks.getGridErrorKind("0:0")).toBeUndefined();
    expect(getComputedValue).toHaveBeenCalledTimes(1);
    expect(first.has("4999:3")).toBe(true);
    expect(checks.getGridErrorKind("4999:3")).toBe("number-stored-as-text");
    expect(first.has("5000:3")).toBe(false);
    expect(reads).not.toHaveBeenCalled();

    f.calculationRevision.value++;
    expect(checks.gridErrorCells.value).not.toBe(first);
    expect(checks.getGridErrorKind("0:0")).toBeUndefined();
    expect(getComputedValue).toHaveBeenCalledTimes(2);
    // Going past the cache limit evicts the original entry without a sheet scan.
    for (let row = 1; row < 5_000; row++) checks.getGridErrorKind(`${row}:0`);
    getComputedValue.mockClear();
    expect(checks.getGridErrorKind("0:0")).toBeUndefined();
    expect(getComputedValue).toHaveBeenCalledTimes(1);
    checks.applySettings({ ...checks.settings.value, numberStoredAsText: false });
    expect(checks.getGridErrorKind("4999:3")).toBe("leading-trailing-spaces");
    checks.setEnabled(false);
    expect(checks.gridErrorCells.value.has("4999:3")).toBe(false);
    checks.setEnabled(true);
    setCellValue(f.sheet, at(4_999, 3), 72);
    f.change([at(4_999, 3)]);
    expect(checks.gridErrorCells.value.has("4999:3")).toBe(false);
    expect(reads).not.toHaveBeenCalled();
  });

  test("grid warnings agree with the full scan and invalidate stale exceptions off screen", () => {
    const f = fixture();
    for (let row = 0; row < 5_000; row++) setCellValue(f.sheet, at(row, 0), row);
    const target = at(4_999, 0);
    setCellValue(f.sheet, target, " 52 ");
    f.formula(0, 1, "=A1/0");
    f.formula(1, 1, "=SUM(A1:A3)");
    const keys = ["0:1", "1:1", "4999:0", "5:0"];
    const seen = keys.map((key) => f.checks.getGridErrorKind(key));
    const report = f.checks.getAllErrorKinds();
    expect(seen).toEqual(keys.map((key) => report.get(key)));
    expect(f.checks.getAllErrorKinds()).toBe(report);
    expect(seen[0]).toBe("formula-error");
    expect(seen[3]).toBeUndefined();
    f.checks.ignoreCell(target);
    expect(f.checks.ignoredCount.value).toBe(1);
    expect(f.checks.gridErrorCells.value.has("4999:0")).toBe(false);
    expect(f.checks.getAllErrorKinds().has("4999:0")).toBe(false);
    expect(report.has("4999:0")).toBe(true);

    f.checks.setEnabled(false);
    setCellValue(f.sheet, target, 52);
    f.change([target]);
    expect(f.checks.ignoredCount.value).toBe(0);
    setCellValue(f.sheet, target, " 52 ");
    f.change([target]);
    f.checks.setEnabled(true);
    expect(f.checks.gridErrorCells.value.has("4999:0")).toBe(true);
    expect(f.checks.getGridErrorKind("4999:0")).toBe("number-stored-as-text");
  });

  test("switches between on-demand and whole-sheet checks as restrictions change", () => {
    const f = fixture();
    for (let row = 0; row < 5_000; row++) setCellValue(f.sheet, at(row, 0), row);
    const end = at(4_999, 0);
    setCellValue(f.sheet, end, 0);
    const reads = vi.spyOn(f.sheet.cells, Symbol.iterator);
    expect(f.checks.gridErrorCells.value.has("4999:0")).toBe(false);
    expect(reads).not.toHaveBeenCalled();

    f.sheet.duplicateRules = [{ id: "unique", kind: "reject", range: { start: at(0, 0), end } }];
    f.change([], []);
    expect(f.checks.getGridErrorKind("0:0")).toBe("duplicate");
    expect(f.checks.gridErrorCells.value.has("4999:0")).toBe(true);
    expect(reads).toHaveBeenCalled();
    reads.mockClear();

    f.sheet.duplicateRules = [];
    f.change([], []);
    expect(f.checks.gridErrorCells.value.has("0:0")).toBe(false);
    expect(f.checks.getGridErrorKind("4999:0")).toBeUndefined();
    expect(reads).not.toHaveBeenCalled();

    f.workbook.calculation.mode = "manual";
    f.formula(0, 1, "=1/0");
    f.change([at(0, 1)]);
    expect(f.checks.getGridErrorKind("0:1")).toBe("formula-error");
    expect(reads).toHaveBeenCalled();
  });

  test("reuses diagnostics for a filter only with a complete calculation report", () => {
    const f = fixture();
    f.formula(0, 0, "=1/0");
    const reads = vi.spyOn(f.sheet.cells, Symbol.iterator);
    let changedFormulaCells: CellAddress[] | undefined = [];
    const checks = useDuplicateErrorChecks({
      ...f.options,
      getMutationDelta: () => ({
        full: false,
        nonCellChanged: true,
        changedCells: [],
        changedFormulaCells,
      }),
    });
    expect(checks.getAllErrorKinds().size).toBe(1);
    reads.mockClear();
    f.sheet.filter = { range: { start: at(0, 0), end: at(10, 0) }, columns: [] };
    f.change([]);
    expect(checks.getAllErrorKinds().size).toBe(1);
    expect(reads).not.toHaveBeenCalled();
    f.formula(0, 0, "=1+2");
    changedFormulaCells = undefined;
    f.change([]);
    expect(checks.getAllErrorKinds().size).toBe(0);
    expect(reads).toHaveBeenCalled();
  });

  test("checks only changed cells and their formula neighbors on a large ordinary sheet", () => {
    const f = fixture();
    for (let row = 0; row < 1_000; row++) {
      setCellValue(f.sheet, at(row, 0), row + 1);
      f.formula(row, 2, "=A" + (row + 1) + "*2");
      f.formula(row, 4, "=A" + (row + 1) + "-1");
    }
    const getComputedValue = vi.fn(() => 1);
    const reads = vi.spyOn(f.sheet.cells, Symbol.iterator);
    const checks = useDuplicateErrorChecks({
      ...f.options,
      getEvaluator: () => ({ getComputedValue }) as SheetEvaluator,
      getMutationDelta: () => ({
        full: false,
        nonCellChanged: false,
        changedCells: [at(40, 0)],
        changedFormulaCells: [at(40, 0), at(40, 2), at(40, 4)],
      }),
    });

    expect(checks.getAllErrorKinds().size).toBe(0);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(getComputedValue).toHaveBeenCalledTimes(2_000);
    reads.mockClear();
    getComputedValue.mockClear();

    setCellValue(f.sheet, at(40, 0), " 21 ");
    f.change([at(40, 0)], [at(40, 0), at(40, 2), at(40, 4)]);
    expect(checks.getAllErrorKinds().get("40:0")).toBe("number-stored-as-text");
    expect(checks.ignoredCount.value).toBe(0);
    expect(reads).not.toHaveBeenCalled();
    expect(getComputedValue).toHaveBeenCalledTimes(2);
  });

  test("refreshes a formula on a different sheet and falls back when dependency data is missing", () => {
    const f = fixture();
    const other = createSheet("Other", "other");
    f.workbook.sheets.set(other.id, other);
    setCellValue(other, at(0, 0), 1);
    f.formula(0, 0, "=1/Other!A1");
    expect(f.checks.getAllErrorKinds().size).toBe(0);

    setCellValue(other, at(0, 0), 0);
    f.change([], [at(0, 0)]);
    expect(f.checks.getAllErrorKinds().get("0:0")).toBe("formula-error");

    setCellValue(other, at(0, 0), 1);
    f.change([]);
    expect(f.checks.getAllErrorKinds().size).toBe(0);
  });

  test("refreshes omission warnings when a numeric cell outside the formula range changes", () => {
    const f = fixture();
    setCellValue(f.sheet, at(0, 0), 2);
    setCellValue(f.sheet, at(1, 0), 3);
    f.formula(0, 3, "=SUM(A1:A2)");
    expect(f.checks.getAllErrorKinds().size).toBe(0);

    setCellValue(f.sheet, at(2, 0), 4);
    f.change([at(2, 0)], []);
    expect(f.checks.getAllErrorKinds().get("0:3")).toBe("formula-omitting-cells");
    f.checks.ignoreCell(at(0, 3));
    expect(f.checks.ignoredCount.value).toBe(1);

    setCellContent(f.sheet, at(2, 0), null);
    f.change([at(2, 0)], []);
    expect(f.checks.ignoredCount.value).toBe(0);
    setCellValue(f.sheet, at(2, 0), 4);
    f.change([at(2, 0)], []);
    expect(f.checks.getAllErrorKinds().get("0:3")).toBe("formula-omitting-cells");

    f.formula(0, 3, "=SUM(B1:B2)");
    f.change([at(0, 3)], [at(0, 3)]);
    expect(f.checks.getAllErrorKinds().has("0:3")).toBe(false);
    setCellValue(f.sheet, at(2, 1), 5);
    f.change([at(2, 1)], []);
    expect(f.checks.getAllErrorKinds().get("0:3")).toBe("formula-omitting-cells");
  });

  test.each([0, 1, 2])("finds the outlier at position %i along each axis", (outlier) => {
    const f = fixture();
    for (let i = 0; i < 3; i++) {
      const column = String.fromCharCode(65 + i);
      setCellValue(f.sheet, at(i, 0), 12);
      setCellValue(f.sheet, at(5, i), 10);
      f.formula(i, 4, `=Targets!$A${i + 1}*${i === outlier ? 3 : 2}`);
      f.formula(6, i, `=${column}$6+${i === outlier ? 2 : 1}`);
    }
    const outliers = [...f.checks.getAllErrorKinds()]
      .filter(([, kind]) => kind === "inconsistent-formula")
      .map(([key]) => key)
      .sort();
    expect(outliers).toEqual([`${outlier}:4`, `6:${outlier}`]);
  });

  test("ignores disconnected pairs and compares each side of a mixed run", () => {
    const f = fixture();
    for (const [row, source] of ["=1", "=2", null, "=1", "=1", "=2", "=2"].entries()) {
      if (source) f.formula(row, 0, source);
    }
    const issues = f.checks.getAllErrorKinds();
    expect(issues.has("0:0")).toBe(false);
    expect(issues.has("1:0")).toBe(false);
    expect(issues.get("4:0")).toBe("inconsistent-formula");
    expect(issues.get("5:0")).toBe("inconsistent-formula");
  });

  test("refreshes source consistency for a formula two rows from a changed formula", () => {
    const f = fixture();
    f.formula(0, 0, "=1");
    f.formula(1, 0, "=1");
    f.formula(2, 0, "=2");
    expect(f.checks.getAllErrorKinds().get("2:0")).toBe("inconsistent-formula");

    f.formula(0, 0, "=3");
    f.change([at(0, 0)], [at(0, 0)]);
    expect(f.checks.getAllErrorKinds().has("2:0")).toBe(false);
  });

  test("restores a mixed-reference formula's consistency after undoing an edit", () => {
    const f = fixture();
    for (let row = 0; row < 3; row++) setCellValue(f.sheet, at(row, 0), row + 1);
    f.formula(0, 2, "=Targets!$A1+$A$1");
    f.formula(1, 2, "=targets!$a2 + $a$1");
    f.formula(2, 2, "=Targets!$A3+$A$1");
    expect(f.checks.getAllErrorKinds().size).toBe(0);

    const address = at(1, 2);
    const session = createWorkbookSession({
      workbook: f.workbook,
      idFactory: createSequentialIdFactory(),
    });
    executeWorkbookCommand(
      session,
      createSetCellContentCommand(f.sheet.id, address, {
        kind: "formula",
        formula: { source: "=Targets!$A2+$A$2" },
      }),
    );
    f.change([address], [address]);
    expect([...f.checks.getAllErrorKinds()]).toEqual([["1:2", "inconsistent-formula"]]);

    expect(undoWorkbookCommand(session)).toBe(true);
    f.change([address], [address]);
    expect(f.checks.getAllErrorKinds().size).toBe(0);
  });

  test("updates a literal-only sheet with an incomplete formula delta and rebuilds when a formula is added", () => {
    const f = fixture();
    const reads = vi.spyOn(f.sheet.cells, Symbol.iterator);
    setCellValue(f.sheet, at(0, 0), " 321 ");
    expect(f.checks.getAllErrorKinds().get("0:0")).toBe("number-stored-as-text");
    reads.mockClear();
    setCellValue(f.sheet, at(0, 0), 321);
    f.change([at(0, 0)]);
    expect(f.checks.getAllErrorKinds().has("0:0")).toBe(false);
    expect(reads).not.toHaveBeenCalled();

    f.formula(0, 1, "=1/0");
    f.change([at(0, 1)]);
    expect(f.checks.getAllErrorKinds().get("0:1")).toBe("formula-error");
    expect(reads).toHaveBeenCalled();
  });

  test("re-evaluates cross-sheet empty references outside the calculation graph when enabled", () => {
    const f = fixture();
    const other = createSheet("Other", "other");
    f.workbook.sheets.set(other.id, other);
    f.formula(0, 0, "=IF(FALSE,Other!A1,1)");
    expect(f.checks.getAllErrorKinds().size).toBe(0);
    f.checks.applySettings({ ...f.checks.settings.value, formulaRefersToEmpty: true });
    expect(f.checks.getAllErrorKinds().get("0:0")).toBe("formula-refers-to-empty");

    setCellValue(other, at(0, 0), 3);
    f.change([], []);
    expect(f.checks.getAllErrorKinds().size).toBe(0);
  });

  test("rebuilds diagnostics after manual recalculation without a new document revision", () => {
    const f = fixture();
    f.workbook.calculation.mode = "manual";
    setCellValue(f.sheet, at(0, 0), 1);
    f.formula(0, 1, "=A1*2");
    const state = createWorkbookCalculationSession(f.workbook);
    const checks = useDuplicateErrorChecks({
      ...f.options,
      getEvaluator: () => state.getEvaluator(f.sheet.id),
    });
    expect(checks.getAllErrorKinds().size).toBe(0);

    setCellValue(f.sheet, at(0, 0), 2);
    state.invalidateCells([{ sheetId: f.sheet.id, address: at(0, 0) }]);
    f.change([at(0, 0)]);
    expect(checks.getAllErrorKinds().get("0:1")).toBe("calculation-incomplete");

    state.recalculate();
    f.calculationRevision.value += 1;
    expect(checks.getAllErrorKinds().size).toBe(0);
  });
});
