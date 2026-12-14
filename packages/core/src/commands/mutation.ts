import type { CellContent } from "../formula/types.js";
import type { CellAddress } from "../workbook.js";

export type CellCoordinateRef = Readonly<{ sheetId: string; address: CellAddress }>;

export type WorkbookChangedCellRef = Readonly<{ sheetId: string; row: number; column: number }>;

export type WorkbookChangedDimensionAxis = Readonly<{
  sheetId: string;
  axis: "row" | "column";
  indexes: readonly number[];
}>;

export type WorkbookCommandMutation = Readonly<{
  calculationInvalidation: "none" | "cells" | "full";
  changedContentCells?: readonly CellCoordinateRef[];
  layoutStable: boolean;
  changedCells?: readonly WorkbookChangedCellRef[];
  changedDimensionAxis?: WorkbookChangedDimensionAxis;
  nonCellChanged?: boolean;
}>;

export const FULL_WORKBOOK_MUTATION: WorkbookCommandMutation = Object.freeze({
  calculationInvalidation: "full",
  layoutStable: false,
});

export const NON_CALC_WORKBOOK_MUTATION: WorkbookCommandMutation = Object.freeze({
  calculationInvalidation: "none",
  layoutStable: false,
});

export function isSingleLineLiteralContent(
  content: CellContent | null | undefined,
): content is Extract<CellContent, { kind: "literal" }> {
  return (
    content?.kind === "literal" &&
    (typeof content.value !== "string" ||
      (!content.fontRuns?.length && !/[\r\n\v\f\u0085\u2028\u2029]/u.test(content.value)))
  );
}

function mergeChangedCells(
  first: readonly WorkbookChangedCellRef[] | undefined,
  second: readonly WorkbookChangedCellRef[] | undefined,
): WorkbookChangedCellRef[] | undefined {
  if (!first || !second) return undefined;
  const seen = new Set<string>();
  const merged: WorkbookChangedCellRef[] = [];
  for (const list of [first, second]) {
    for (const ref of list) {
      const key = `${ref.sheetId}\0${ref.row}:${ref.column}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({ sheetId: ref.sheetId, row: ref.row, column: ref.column });
    }
  }
  return merged;
}

function mergeChangedDimensionAxis(
  first: WorkbookCommandMutation,
  second: WorkbookCommandMutation,
): WorkbookChangedDimensionAxis | undefined {
  const firstAxis = first.changedDimensionAxis;
  const secondAxis = second.changedDimensionAxis;
  if (firstAxis && secondAxis) {
    if (firstAxis.sheetId !== secondAxis.sheetId || firstAxis.axis !== secondAxis.axis) {
      return undefined;
    }
    return {
      sheetId: firstAxis.sheetId,
      axis: firstAxis.axis,
      indexes: [...new Set([...firstAxis.indexes, ...secondAxis.indexes])],
    };
  }
  if (firstAxis && second.nonCellChanged === false) {
    return { sheetId: firstAxis.sheetId, axis: firstAxis.axis, indexes: [...firstAxis.indexes] };
  }
  if (secondAxis && first.nonCellChanged === false) {
    return {
      sheetId: secondAxis.sheetId,
      axis: secondAxis.axis,
      indexes: [...secondAxis.indexes],
    };
  }
  return undefined;
}

function mergeMutationHints(
  first: WorkbookCommandMutation,
  second: WorkbookCommandMutation,
): Pick<WorkbookCommandMutation, "changedCells" | "changedDimensionAxis" | "nonCellChanged"> {
  const changedCells = mergeChangedCells(first.changedCells, second.changedCells);
  const changedDimensionAxis = mergeChangedDimensionAxis(first, second);
  const nonCellChanged =
    first.nonCellChanged === true || second.nonCellChanged === true
      ? true
      : first.nonCellChanged === false && second.nonCellChanged === false
        ? false
        : undefined;
  return {
    ...(changedCells !== undefined ? { changedCells } : {}),
    ...(changedDimensionAxis !== undefined ? { changedDimensionAxis } : {}),
    ...(nonCellChanged !== undefined ? { nonCellChanged } : {}),
  };
}

export function mergeWorkbookCommandMutations(
  first: WorkbookCommandMutation,
  second: WorkbookCommandMutation,
): WorkbookCommandMutation {
  const layoutStable = first.layoutStable && second.layoutStable;
  const hints = mergeMutationHints(first, second);
  if (first.calculationInvalidation === "full" || second.calculationInvalidation === "full") {
    return { calculationInvalidation: "full", layoutStable, ...hints };
  }
  const bySheet = new Map<string, Map<string, CellCoordinateRef>>();
  const changedContentCells: CellCoordinateRef[] = [];
  for (const mutation of [first, second]) {
    if (mutation.calculationInvalidation !== "cells") continue;
    if (!mutation.changedContentCells) {
      return { calculationInvalidation: "full", layoutStable, ...hints };
    }
    let sheetSeen: Map<string, CellCoordinateRef> | undefined;
    for (const ref of mutation.changedContentCells) {
      let byAddress = bySheet.get(ref.sheetId);
      if (!byAddress) {
        byAddress = new Map();
        bySheet.set(ref.sheetId, byAddress);
      }
      sheetSeen = byAddress;
      const key = `${ref.address.row}:${ref.address.column}`;
      if (sheetSeen.has(key)) continue;
      const cloned: CellCoordinateRef = {
        sheetId: ref.sheetId,
        address: { row: ref.address.row, column: ref.address.column },
      };
      sheetSeen.set(key, cloned);
      changedContentCells.push(cloned);
    }
  }
  if (changedContentCells.length > 0) {
    return {
      calculationInvalidation: "cells",
      changedContentCells,
      layoutStable,
      ...hints,
    };
  }
  return { calculationInvalidation: "none", layoutStable, ...hints };
}
