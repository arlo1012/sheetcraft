import { isCellInRange, normalizeCellRange } from "../coordinates.js";
import { createCellKey, type CellAddress, type CellRange, type Workbook } from "../workbook.js";
import {
  createWorkbookEvaluator,
  needsFullInvalidation,
  type FormulaDependencyRange,
  type SheetEvaluator,
} from "./evaluator.js";
import { RangeDependencyIndex } from "./range-dependency-index.js";
import { isFormulaArray, scalarize } from "./runtime.js";
import type { FormulaRuntimeValue, FormulaValue } from "./types.js";

type CachedFormula = { source: string; value: FormulaRuntimeValue };
type TargetedInvalidation = {
  cells?: ReadonlyArray<{ sheetId: string; address: CellAddress }>;
  ranges?: ReadonlyArray<{ sheetId: string; range: CellRange }>;
};

function keyFor(sheetId: string, address: CellAddress): string {
  return `${sheetId}|${createCellKey(address)}`;
}

function addressFromKey(key: string): CellAddress {
  const start = key.lastIndexOf("|") + 1;
  const separator = key.indexOf(":", start);
  return { row: Number(key.slice(start, separator)), column: Number(key.slice(separator + 1)) };
}

function normalizeRanges(ranges: TargetedInvalidation["ranges"]) {
  return ranges?.map(({ sheetId, range }) => ({ sheetId, range: normalizeCellRange(range) })) ?? [];
}

/** Tracks forward/reverse formula dependencies, range dependencies, spills, and volatile formulas. */
export class DependencyGraph {
  private readonly forwardDeps = new Map<string, Set<string>>();
  private readonly reverseDeps = new Map<string, Set<string>>();
  private readonly rangeDeps = new RangeDependencyIndex();
  private readonly volatileFormulas = new Set<string>();
  private readonly spillTargets = new Map<string, readonly string[]>();

  updateFormula(
    formulaKey: string,
    dependencies: ReadonlyArray<{ sheetId: string; address: CellAddress }>,
    ranges: ReadonlyArray<FormulaDependencyRange>,
    volatile: boolean,
    spillTargetKeys: readonly string[],
  ): void {
    this.removeFormula(formulaKey);
    // An edit to a projection also invalidates its root.
    const next = new Set(spillTargetKeys);
    for (const dep of dependencies) next.add(keyFor(dep.sheetId, dep.address));
    for (const depKey of next) {
      let rev = this.reverseDeps.get(depKey);
      if (!rev) {
        rev = new Set();
        this.reverseDeps.set(depKey, rev);
      }
      rev.add(formulaKey);
    }
    this.forwardDeps.set(formulaKey, next);
    this.rangeDeps.add(formulaKey, ranges);
    if (volatile) this.volatileFormulas.add(formulaKey);
    if (spillTargetKeys.length > 0) this.spillTargets.set(formulaKey, spillTargetKeys);
  }

  removeFormula(formulaKey: string): void {
    const previous = this.forwardDeps.get(formulaKey);
    if (previous) {
      for (const dep of previous) {
        const rev = this.reverseDeps.get(dep);
        if (rev) {
          rev.delete(formulaKey);
          if (rev.size === 0) this.reverseDeps.delete(dep);
        }
      }
      this.forwardDeps.delete(formulaKey);
    }
    this.rangeDeps.remove(formulaKey);
    this.volatileFormulas.delete(formulaKey);
    this.spillTargets.delete(formulaKey);
  }

  /** Estimate whether verifying a batch is worthwhile before building its address set. */
  shouldTargetCells(count: number): boolean {
    const formulas = this.forwardDeps.size;
    if (!formulas || count <= 0) return false;
    // Small batches stay cheap even if the graph only has a few expensive formulas.
    const smallBatch = 64;
    if (count <= smallBatch) return true;
    if (count > formulas) return false;
    // Each cell probes one block per active level on its sheet.
    return count * this.rangeDeps.estimatedChecksPerCell <= smallBatch * formulas;
  }

  collectDirty(
    changedCells: ReadonlyArray<{ sheetId: string; address: CellAddress }>,
    changedRanges: ReadonlyArray<{ sheetId: string; range: CellRange }> = [],
  ): Set<string> {
    const dirty = new Set<string>();
    const query = this.rangeDeps.createQuery(dirty);
    for (const cell of changedCells) dirty.add(keyFor(cell.sheetId, cell.address));
    for (const volatileKey of this.volatileFormulas) dirty.add(volatileKey);

    const edits = normalizeRanges(changedRanges);
    if (edits.length) {
      for (const { sheetId, range } of edits) query?.(sheetId, range.start, range.end);
      // Seed from sparse dependency keys, including deleted cells and references to blanks.
      // A whole-column edit must not enumerate every address in the column.
      const enqueueIfEdited = (key: string) => {
        if (dirty.has(key)) return;
        const sheetId = key.slice(0, key.lastIndexOf("|"));
        const address = addressFromKey(key);
        if (edits.some((edit) => edit.sheetId === sheetId && isCellInRange(address, edit.range)))
          dirty.add(key);
      };
      for (const key of this.reverseDeps.keys()) enqueueIfEdited(key);
      for (const key of this.forwardDeps.keys()) enqueueIfEdited(key);
    }

    // Set iteration visits newly added nodes once, including transitive range hits.
    for (const current of dirty) {
      query?.(current.slice(0, current.lastIndexOf("|")), addressFromKey(current));
      const dependents = this.reverseDeps.get(current);
      if (dependents) {
        for (const dep of dependents) dirty.add(dep);
      }
      const targets = this.spillTargets.get(current);
      if (targets) {
        for (const targetKey of targets) dirty.add(targetKey);
      }
    }

    return dirty;
  }

  clear(): void {
    this.forwardDeps.clear();
    this.reverseDeps.clear();
    this.rangeDeps.clear();
    this.volatileFormulas.clear();
    this.spillTargets.clear();
  }
}

/** Owns one workbook's calculation cycles; persisted cells contain only source content. */
export function createWorkbookCalculationSession(workbook: Workbook) {
  const cached = new Map<string, CachedFormula>();
  const priorIterativeValues = new Map<string, { source: string; value: FormulaValue }>();
  const evaluators = new Map<string, SheetEvaluator>();
  const dependencyGraph = new DependencyGraph();
  let spillFreeSheets = new Set<string>();
  let filterReadSheets = new Set<string>();
  let requiresFullCycle = false;

  const sourceAt = (sheetId: string, address: CellAddress) => {
    const content = workbook.sheets.get(sheetId)?.cells.get(createCellKey(address))?.content;
    return content?.kind === "formula" ? content.formula.source : undefined;
  };

  function getEvaluator(sheetId: string): SheetEvaluator {
    const existing = evaluators.get(sheetId);
    if (existing) return existing;
    const shared = evaluators.values().next().value as SheetEvaluator | undefined;
    // All sheet views share the creating evaluator's callbacks. Discard accesses
    // from views retained by a consumer after invalidation or recalculation.
    const isCurrent = (): boolean => evaluators.get(sheetId) === evaluator;
    const evaluator: SheetEvaluator =
      shared?.forSheet?.(sheetId) ??
      createWorkbookEvaluator(workbook, sheetId, {
        spillFreeSheets,
        filterReadSheets,
        onCircularReference: () => {
          if (isCurrent()) requiresFullCycle = true;
        },
        getCachedFormulaValue: (targetSheetId, address, source) => {
          if (!isCurrent()) return undefined;
          const previous = cached.get(keyFor(targetSheetId, address));
          return previous?.source === source ? previous.value : undefined;
        },
        getPriorIterativeValue: (targetSheetId, address, source) => {
          if (!isCurrent() || !workbook.calculation.iterative) return undefined;
          const prior = priorIterativeValues.get(keyFor(targetSheetId, address));
          return prior?.source === source ? prior.value : undefined;
        },
        onFormulaEvaluated: (entry) => {
          if (!isCurrent()) return;
          const formulaKey = keyFor(entry.sheetId, entry.address);
          cached.set(formulaKey, { source: entry.source, value: entry.value });
          if (entry.iterative === true) {
            priorIterativeValues.set(formulaKey, {
              source: entry.source,
              value: scalarize(entry.value),
            });
          }
          // A blocked, single-cell, or unselected spill may expand on a later edit.
          requiresFullCycle ||= isFormulaArray(entry.value) || needsFullInvalidation(entry.source);
          if (requiresFullCycle) return;
          dependencyGraph.updateFormula(
            formulaKey,
            entry.dependencies,
            entry.ranges,
            entry.volatile || !!entry.implicitDependencies,
            entry.spillTargets.map((target) => keyFor(entry.sheetId, target)),
          );
        },
      });
    evaluators.set(sheetId, evaluator);
    return evaluator;
  }

  function capture(): void {
    const next = new Map<string, CachedFormula>();
    for (const sheet of workbook.sheets.values()) {
      const evaluator = getEvaluator(sheet.id);
      for (const [cellKey, cell] of sheet.cells) {
        if (cell.content?.kind !== "formula") continue;
        const address = addressFromKey(cellKey);
        const value = evaluator.getRuntimeValue?.(address) ?? evaluator.getComputedValue(address);
        next.set(keyFor(sheet.id, address), { source: cell.content.formula.source, value });
      }
    }
    cached.clear();
    for (const [cacheKey, value] of next) cached.set(cacheKey, value);
  }

  /** Call before mutating workbook content, including switching into manual calculation. */
  function prepareMutation(nextMode = workbook.calculation.mode): void {
    if (workbook.calculation.mode === "manual" || nextMode === "manual") capture();
  }

  function forget(key: string): void {
    cached.delete(key);
    dependencyGraph.removeFormula(key);
  }

  function clearCycle(): void {
    // A view retained by an earlier cycle must not populate a new cycle's index.
    spillFreeSheets = new Set();
    filterReadSheets = new Set();
    requiresFullCycle = false;
    cached.clear();
    dependencyGraph.clear();
  }

  function prunePriorIterativeValues(): void {
    if (!workbook.calculation.iterative) {
      priorIterativeValues.clear();
      return;
    }
    for (const [key, entry] of priorIterativeValues) {
      const divider = key.lastIndexOf("|");
      const sheetId = key.slice(0, divider);
      const address = addressFromKey(key);
      if (sourceAt(sheetId, address) !== entry.source) {
        priorIterativeValues.delete(key);
      }
    }
  }

  function hasNewDynamicFormula(target: TargetedInvalidation): boolean {
    for (const { sheetId, address } of target.cells ?? []) {
      const source = sourceAt(sheetId, address);
      if (source && needsFullInvalidation(source)) return true;
    }
    for (const { sheetId, range } of target.ranges ?? []) {
      const bounds = normalizeCellRange(range);
      for (const [key, cell] of workbook.sheets.get(sheetId)?.cells ?? []) {
        if (
          cell.content?.kind === "formula" &&
          isCellInRange(addressFromKey(key), bounds) &&
          needsFullInvalidation(cell.content.formula.source)
        )
          return true;
      }
    }
    return false;
  }

  function invalidateCycle(
    target?: TargetedInvalidation,
    filterSheetId?: string,
  ): Set<string> | undefined {
    // A filter changes no inputs or spill roots. An active view with no cached
    // results has no evaluated formulas to invalidate, even if unread formulas
    // exist. Keep the full fallback between edits when no view has reopened.
    const filteringActiveView = filterSheetId !== undefined && evaluators.has(filterSheetId);
    evaluators.clear();
    prunePriorIterativeValues();
    if (workbook.calculation.mode === "manual") {
      spillFreeSheets = new Set();
      // Keep frozen values until explicit recalculation unless the formula itself was edited.
      for (const { sheetId, address } of target?.cells ?? []) {
        const key = keyFor(sheetId, address);
        const entry = cached.get(key);
        if (entry && sourceAt(sheetId, address) !== entry.source) forget(key);
      }
      const ranges = normalizeRanges(target?.ranges);
      if (target && !ranges.length) return;
      for (const [cacheKey, entry] of cached) {
        const sheetId = cacheKey.slice(0, cacheKey.lastIndexOf("|"));
        const address = addressFromKey(cacheKey);
        if (
          target &&
          !ranges.some((edit) => edit.sheetId === sheetId && isCellInRange(address, edit.range))
        )
          continue;
        if (sourceAt(sheetId, address) !== entry.source) forget(cacheKey);
      }
      return;
    }
    if (
      !target ||
      (!cached.size && !filteringActiveView) ||
      workbook.calculation.iterative ||
      requiresFullCycle ||
      hasNewDynamicFormula(target)
    ) {
      clearCycle();
      return;
    }
    const dirty = dependencyGraph.collectDirty(target.cells ?? [], target.ranges);
    for (const key of dirty) forget(key);
    return dirty;
  }

  /** Target only complete cell-content edits. Structural and metadata changes need a full cycle. */
  function invalidate(target?: TargetedInvalidation): void {
    invalidateCycle(target?.cells?.length || target?.ranges?.length ? target : undefined);
  }

  function boundedReport(dirty: Set<string> | undefined, reportLimit?: number) {
    if (!dirty || reportLimit === undefined || dirty.size > reportLimit) return undefined;
    return Array.from(dirty, (key) => ({
      sheetId: key.slice(0, key.lastIndexOf("|")),
      address: addressFromKey(key),
    }));
  }

  /** Report a bounded set of invalidated values, including inputs, when all dependencies
   * of previously evaluated formulas are known. An absent report requires a full refresh. */
  function invalidateCells(
    cells: ReadonlyArray<{ sheetId: string; address: CellAddress }>,
    reportLimit?: number,
  ) {
    return boundedReport(invalidateCycle({ cells }), reportLimit);
  }

  function invalidateRange(sheetId: string, range: CellRange): void {
    invalidateCycle({ ranges: [{ sheetId, range }] });
  }

  /** Filter metadata alone cannot change ordinary arithmetic. If any cached formula
   * consulted the filtered sheet's row visibility, refresh all transitive readers. */
  function invalidateFilter(sheetId: string, reportLimit?: number) {
    if (!filterReadSheets.has(sheetId))
      return boundedReport(invalidateCycle({}, sheetId), reportLimit);
    invalidate();
    return undefined;
  }

  function recalculate(): void {
    evaluators.clear();
    clearCycle();
    prunePriorIterativeValues();
    capture();
  }

  return {
    getEvaluator,
    prepareMutation,
    shouldTargetCells: (count: number) =>
      workbook.calculation.mode === "automatic" &&
      !workbook.calculation.iterative &&
      !requiresFullCycle &&
      dependencyGraph.shouldTargetCells(count),
    invalidate,
    invalidateCells,
    invalidateFilter,
    invalidateRange,
    recalculate,
  };
}
