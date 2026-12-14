import type { CellContent } from "../formula/types.js";
import type { CellAddress } from "../workbook.js";

export type CellCoordinateRef = Readonly<{ sheetId: string; address: CellAddress }>;

export type WorkbookCommandMutation = Readonly<{
  calculationInvalidation: "none" | "cells" | "full";
  changedContentCells?: readonly CellCoordinateRef[];
  layoutStable: boolean;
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

export function mergeWorkbookCommandMutations(
  first: WorkbookCommandMutation,
  second: WorkbookCommandMutation,
): WorkbookCommandMutation {
  const layoutStable = first.layoutStable && second.layoutStable;
  if (first.calculationInvalidation === "full" || second.calculationInvalidation === "full") {
    return { calculationInvalidation: "full", layoutStable };
  }
  const bySheet = new Map<string, Map<string, CellCoordinateRef>>();
  const changedContentCells: CellCoordinateRef[] = [];
  for (const mutation of [first, second]) {
    if (mutation.calculationInvalidation !== "cells") continue;
    if (!mutation.changedContentCells) {
      return { calculationInvalidation: "full", layoutStable };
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
    };
  }
  return { calculationInvalidation: "none", layoutStable };
}
