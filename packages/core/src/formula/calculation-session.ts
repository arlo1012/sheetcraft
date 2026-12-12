import { isCellInRange, normalizeCellRange } from "../coordinates.js";
import { createCellKey, type CellAddress, type CellRange, type Workbook } from "../workbook.js";
import {
  createWorkbookEvaluator,
  needsFullInvalidation,
  type FormulaDependencyRange,
  type SheetEvaluator,
} from "./evaluator.js";
import { isFormulaArray } from "./runtime.js";
import type { FormulaRuntimeValue } from "./types.js";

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

function rangesOverlap(a: CellRange, b: CellRange): boolean {
  return (
    a.start.row <= b.end.row &&
    a.end.row >= b.start.row &&
    a.start.column <= b.end.column &&
    a.end.column >= b.start.column
  );
}

/** Tracks forward/reverse formula dependencies, range dependencies, spills, and volatile formulas. */
export class DependencyGraph {
  private readonly forwardDeps = new Map<string, Set<string>>();
  private readonly reverseDeps = new Map<string, Set<string>>();
  private readonly rangeDeps = new Map<string, readonly FormulaDependencyRange[]>();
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
    const next = new Set<string>();
    for (const dep of dependencies) {
      const depKey = keyFor(dep.sheetId, dep.address);
      next.add(depKey);
      let rev = this.reverseDeps.get(depKey);
      if (!rev) {
        rev = new Set();
        this.reverseDeps.set(depKey, rev);
      }
      rev.add(formulaKey);
    }
    this.forwardDeps.set(formulaKey, next);
    if (ranges.length > 0) this.rangeDeps.set(formulaKey, ranges);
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
    this.rangeDeps.delete(formulaKey);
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
    // Direct references use the reverse index. Only ranges scan the changed cells.
    let comparisons = smallBatch * formulas;
    for (const ranges of this.rangeDeps.values()) {
      comparisons -= ranges.length * count;
      if (comparisons < 0) return false;
    }
    return true;
  }

  collectDirty(
    changedCells: ReadonlyArray<{ sheetId: string; address: CellAddress }>,
    changedRanges: ReadonlyArray<{ sheetId: string; range: CellRange }> = [],
  ): Set<string> {
    const dirty = new Set<string>();
    const queue: string[] = [];
    const enqueue = (nodeKey: string) => {
      if (dirty.has(nodeKey)) return;
      dirty.add(nodeKey);
      queue.push(nodeKey);
    };

    for (const cell of changedCells) enqueue(keyFor(cell.sheetId, cell.address));
    for (const volatileKey of this.volatileFormulas) enqueue(volatileKey);

    const edits = normalizeRanges(changedRanges);
    if (edits.length) {
      // Seed from sparse dependency keys, including deleted cells and references to blanks.
      // A whole-column edit must not enumerate every address in the column.
      const enqueueIfEdited = (key: string) => {
        if (dirty.has(key)) return;
        const sheetId = key.slice(0, key.lastIndexOf("|"));
        const address = addressFromKey(key);
        if (edits.some((edit) => edit.sheetId === sheetId && isCellInRange(address, edit.range)))
          enqueue(key);
      };
      for (const key of this.reverseDeps.keys()) enqueueIfEdited(key);
      for (const key of this.forwardDeps.keys()) enqueueIfEdited(key);
      for (const targets of this.spillTargets.values())
        for (const target of targets) enqueueIfEdited(target);
    }
    for (const [formulaKey, ranges] of this.rangeDeps) {
      if (dirty.has(formulaKey)) continue;
      for (const dep of ranges) {
        if (
          changedCells.some(
            (cell) => cell.sheetId === dep.sheetId && isCellInRange(cell.address, dep),
          ) ||
          edits.some((edit) => edit.sheetId === dep.sheetId && rangesOverlap(dep, edit.range))
        ) {
          enqueue(formulaKey);
          break;
        }
      }
    }

    // Include spill roots whose previously projected spill cells overlap changed cells/ranges
    for (const [rootKey, targets] of this.spillTargets) {
      if (dirty.has(rootKey)) {
        for (const targetKey of targets) enqueue(targetKey);
        continue;
      }
      for (const targetKey of targets) {
        if (dirty.has(targetKey)) {
          enqueue(rootKey);
          break;
        }
      }
    }

    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const current = queue[cursor]!;
      const dependents = this.reverseDeps.get(current);
      if (dependents) {
        for (const dep of dependents) enqueue(dep);
      }
      const targets = this.spillTargets.get(current);
      if (targets) {
        for (const targetKey of targets) enqueue(targetKey);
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
  const evaluators = new Map<string, SheetEvaluator>();
  const dependencyGraph = new DependencyGraph();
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
        onCircularReference: () => {
          if (isCurrent()) requiresFullCycle = true;
        },
        getCachedFormulaValue: (targetSheetId, address, source) => {
          if (!isCurrent()) return undefined;
          const previous = cached.get(keyFor(targetSheetId, address));
          return previous?.source === source ? previous.value : undefined;
        },
        onFormulaEvaluated: (entry) => {
          if (!isCurrent()) return;
          const formulaKey = keyFor(entry.sheetId, entry.address);
          cached.set(formulaKey, { source: entry.source, value: entry.value });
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
    requiresFullCycle = false;
    cached.clear();
    dependencyGraph.clear();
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

  function invalidateCycle(target?: TargetedInvalidation): void {
    evaluators.clear();
    if (workbook.calculation.mode === "manual") {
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
      !cached.size ||
      workbook.calculation.iterative ||
      requiresFullCycle ||
      hasNewDynamicFormula(target)
    ) {
      clearCycle();
      return;
    }
    for (const key of dependencyGraph.collectDirty(target.cells ?? [], target.ranges)) forget(key);
  }

  /** Target only complete cell-content edits. Structural and metadata changes need a full cycle. */
  function invalidate(target?: TargetedInvalidation): void {
    invalidateCycle(target?.cells?.length || target?.ranges?.length ? target : undefined);
  }

  function invalidateCells(cells: ReadonlyArray<{ sheetId: string; address: CellAddress }>): void {
    invalidateCycle({ cells });
  }

  function invalidateRange(sheetId: string, range: CellRange): void {
    invalidateCycle({ ranges: [{ sheetId, range }] });
  }

  function recalculate(): void {
    evaluators.clear();
    clearCycle();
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
    invalidateRange,
    recalculate,
  };
}
