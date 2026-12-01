import { createCellKey, type CellAddress, type CellRange, type Workbook } from "../workbook.js";
import {
  createWorkbookEvaluator,
  type FormulaDependencyRange,
  type SheetEvaluator,
} from "./evaluator.js";
import type { FormulaRuntimeValue } from "./types.js";

type CachedFormula = { source: string; value: FormulaRuntimeValue };
type TargetedInvalidation = {
  cells?: ReadonlyArray<{ sheetId: string; address: CellAddress }>;
  ranges?: ReadonlyArray<{ sheetId: string; range: CellRange }>;
};

function keyFor(sheetId: string, address: CellAddress): string {
  return `${sheetId}|${createCellKey(address)}`;
}

function addressInRange(address: CellAddress, start: CellAddress, end: CellAddress): boolean {
  return (
    address.row >= start.row &&
    address.row <= end.row &&
    address.column >= start.column &&
    address.column <= end.column
  );
}

function rangesOverlap(aStart: CellAddress, aEnd: CellAddress, b: CellRange): boolean {
  const bMinRow = Math.min(b.start.row, b.end.row);
  const bMaxRow = Math.max(b.start.row, b.end.row);
  const bMinCol = Math.min(b.start.column, b.end.column);
  const bMaxCol = Math.max(b.start.column, b.end.column);
  return (
    aStart.row <= bMaxRow &&
    aEnd.row >= bMinRow &&
    aStart.column <= bMaxCol &&
    aEnd.column >= bMinCol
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
    const previous = this.forwardDeps.get(formulaKey);
    if (previous) {
      for (const dep of previous) {
        const rev = this.reverseDeps.get(dep);
        if (rev) {
          rev.delete(formulaKey);
          if (rev.size === 0) this.reverseDeps.delete(dep);
        }
      }
    }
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
    if (next.size > 0) this.forwardDeps.set(formulaKey, next);
    else this.forwardDeps.delete(formulaKey);

    if (ranges.length > 0) this.rangeDeps.set(formulaKey, ranges);
    else this.rangeDeps.delete(formulaKey);

    if (volatile) this.volatileFormulas.add(formulaKey);
    else this.volatileFormulas.delete(formulaKey);

    if (spillTargetKeys.length > 0) this.spillTargets.set(formulaKey, spillTargetKeys);
    else this.spillTargets.delete(formulaKey);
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

    if (changedCells.length > 0 || changedRanges.length > 0) {
      for (const [formulaKey, ranges] of this.rangeDeps) {
        if (dirty.has(formulaKey)) continue;
        let hit = false;
        for (const depRange of ranges) {
          for (const cell of changedCells) {
            if (
              cell.sheetId === depRange.sheetId &&
              addressInRange(cell.address, depRange.start, depRange.end)
            ) {
              hit = true;
              break;
            }
          }
          if (hit) break;
          for (const changed of changedRanges) {
            if (
              changed.sheetId === depRange.sheetId &&
              rangesOverlap(depRange.start, depRange.end, changed.range)
            ) {
              hit = true;
              break;
            }
          }
          if (hit) break;
        }
        if (hit) enqueue(formulaKey);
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

  const sourceAt = (sheetId: string, address: CellAddress) => {
    const content = workbook.sheets.get(sheetId)?.cells.get(createCellKey(address))?.content;
    return content?.kind === "formula" ? content.formula.source : undefined;
  };

  function getEvaluator(sheetId: string): SheetEvaluator {
    const existing = evaluators.get(sheetId);
    if (existing) return existing;
    const shared = evaluators.values().next().value as SheetEvaluator | undefined;
    const evaluator =
      shared?.forSheet?.(sheetId) ??
      createWorkbookEvaluator(workbook, sheetId, {
        getCachedFormulaValue: (targetSheetId, address, source) => {
          const previous = cached.get(keyFor(targetSheetId, address));
          return previous?.source === source ? previous.value : undefined;
        },
        onFormulaEvaluated: (entry) => {
          const formulaKey = keyFor(entry.sheetId, entry.address);
          cached.set(formulaKey, { source: entry.source, value: entry.value });
          dependencyGraph.updateFormula(
            formulaKey,
            entry.dependencies,
            entry.ranges,
            entry.volatile,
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
        const separator = cellKey.indexOf(":");
        const address = {
          row: Number(cellKey.slice(0, separator)),
          column: Number(cellKey.slice(separator + 1)),
        };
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

  function invalidateTargeted(target: TargetedInvalidation): void {
    evaluators.clear();
    const cells = target.cells ?? [];
    const ranges = target.ranges ?? [];
    if (workbook.calculation.mode === "manual") {
      // Manual mode retains frozen formula results until recalculate(), dropping only edited formulas.
      for (const cell of cells) {
        const cacheKey = keyFor(cell.sheetId, cell.address);
        const entry = cached.get(cacheKey);
        if (entry && sourceAt(cell.sheetId, cell.address) !== entry.source) {
          cached.delete(cacheKey);
          dependencyGraph.removeFormula(cacheKey);
        }
      }
      for (const { sheetId, range } of ranges) {
        const minRow = Math.min(range.start.row, range.end.row);
        const maxRow = Math.max(range.start.row, range.end.row);
        const minCol = Math.min(range.start.column, range.end.column);
        const maxCol = Math.max(range.start.column, range.end.column);
        for (const [cacheKey, entry] of cached) {
          const divider = cacheKey.lastIndexOf("|");
          if (cacheKey.slice(0, divider) !== sheetId) continue;
          const parts = cacheKey.slice(divider + 1).split(":");
          const address = { row: Number(parts[0]), column: Number(parts[1]) };
          if (
            address.row >= minRow &&
            address.row <= maxRow &&
            address.column >= minCol &&
            address.column <= maxCol &&
            sourceAt(sheetId, address) !== entry.source
          ) {
            cached.delete(cacheKey);
            dependencyGraph.removeFormula(cacheKey);
          }
        }
      }
      return;
    }

    const dirty = dependencyGraph.collectDirty(cells, ranges);
    for (const dirtyKey of dirty) {
      cached.delete(dirtyKey);
      const divider = dirtyKey.lastIndexOf("|");
      const sheetId = dirtyKey.slice(0, divider);
      const sep = dirtyKey.indexOf(":", divider + 1);
      const address = {
        row: Number(dirtyKey.slice(divider + 1, sep)),
        column: Number(dirtyKey.slice(sep + 1)),
      };
      if (sourceAt(sheetId, address) === undefined) {
        dependencyGraph.removeFormula(dirtyKey);
      }
    }
  }

  function invalidate(target?: TargetedInvalidation): void {
    if (target && (target.cells?.length || target.ranges?.length)) {
      invalidateTargeted(target);
      return;
    }
    evaluators.clear();
    if (workbook.calculation.mode === "automatic") {
      cached.clear();
      dependencyGraph.clear();
    } else {
      for (const [cacheKey, entry] of cached) {
        const divider = cacheKey.lastIndexOf("|");
        const sheetId = cacheKey.slice(0, divider);
        const parts = cacheKey.slice(divider + 1).split(":");
        const address = { row: Number(parts[0]), column: Number(parts[1]) };
        if (sourceAt(sheetId, address) !== entry.source) {
          cached.delete(cacheKey);
          dependencyGraph.removeFormula(cacheKey);
        }
      }
    }
  }

  function invalidateCells(cells: ReadonlyArray<{ sheetId: string; address: CellAddress }>): void {
    invalidateTargeted({ cells });
  }

  function invalidateRange(sheetId: string, range: CellRange): void {
    invalidateTargeted({ ranges: [{ sheetId, range }] });
  }

  function recalculate(): void {
    cached.clear();
    evaluators.clear();
    dependencyGraph.clear();
    capture();
  }

  return {
    getEvaluator,
    prepareMutation,
    invalidate,
    invalidateCells,
    invalidateRange,
    recalculate,
  };
}
