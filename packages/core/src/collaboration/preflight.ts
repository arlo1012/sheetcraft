import { assertFillDataValidation, type CellContentChange } from "../commands/index.js";
import { validateDuplicateEntries } from "../duplicate-values.js";
import { getMergedCellAnchor } from "../merged-cells.js";
import {
  createWorkbookEvaluator,
  getCell,
  getCellContent,
  type CellAddress,
  type Workbook,
} from "../workbook.js";
import {
  invalidOperation,
  type CollaborationCell,
  type CollaborationOperation,
  type CollaborationWriteCandidate,
} from "./protocol.js";

export function createWritePreflight(
  workbook: Workbook,
  previous: readonly CollaborationOperation[],
  ordered: readonly CollaborationOperation[],
) {
  const known = new Set(previous.map(({ id }) => id));
  const activated = new Map<string, number>();
  const oldUndos = new Set<string>();
  const newUndos = new Set<string>();
  let lastExisting = -1;
  // In causal order a previously pending operation becomes applicable exactly
  // when at least one of its dependencies has just become applicable.
  for (const [index, { id, dependencies, intent }] of ordered.entries()) {
    if (!known.has(id) || dependencies.some((parent) => activated.has(parent)))
      activated.set(id, index);
    else lastExisting = index;
    if (intent.kind === "undo-write")
      (activated.has(id) ? newUndos : oldUndos).add(intent.sourceOperationId);
  }
  const spillFreeSheets = new Set<string>();
  const recheck = new Set<string>();

  function checkDuplicates(changes: CellContentChange[]) {
    if (!validateDuplicateEntries(workbook, changes, { includeUnchanged: true }).valid)
      invalidOperation("The cell value violates a duplicate-entry rule.");
  }

  function checkRules(change: CellContentChange) {
    const changes = [change];
    assertFillDataValidation(workbook, { type: "setCellContents", changes });
    checkDuplicates(changes);
  }

  // Only the last previously visible write can expose a different value on undo.
  // Its replacement may come from the baseline, with no remaining candidate.
  const undoTargets = new Map<string, CollaborationCell>();
  function trackUndo(key: string, { id, target }: CollaborationWriteCandidate) {
    if (!newUndos.size || activated.has(id) || oldUndos.has(id)) return;
    if (newUndos.has(id)) undoTargets.set(key, target);
    else undoTargets.delete(key);
  }

  function checkUndo(sheetId: string, address: CellAddress, winner?: string) {
    if (winner && activated.has(winner)) return;
    const sheet = workbook.sheets.get(sheetId)!;
    if (!sheet.duplicateRules?.length) return;
    const content = getCellContent(sheet, address);
    if (content) checkDuplicates([{ sheetId, address, content }]);
  }

  function beforeWrite(id: string, change: CellContentChange) {
    const { sheetId, address, content } = change;
    const index = activated.get(id);
    if (index !== undefined) {
      const sheet = workbook.sheets.get(sheetId)!;
      const anchor = getMergedCellAnchor(sheet.mergedCells, address);
      if (anchor && (anchor.row !== address.row || anchor.column !== address.column))
        invalidOperation("A merged cell write must target its anchor.");
      if (!getCell(sheet, address)?.content && !spillFreeSheets.has(sheetId)) {
        const evaluator = createWorkbookEvaluator(workbook, sheetId, { spillFreeSheets });
        const region = evaluator.getSpillRegion?.(address);
        if (region?.status === "spilled")
          invalidOperation("A dynamic array spill cell cannot be edited.");
      }
      checkRules(change);
      // A concurrent operation may sort after the new one even though it arrived
      // first. Recheck only new, still-visible values affected by constraints.
      if (index < lastExisting && (sheet.dataValidations?.length || sheet.duplicateRules?.length))
        recheck.add(id);
    }
    if (content?.kind === "formula") spillFreeSheets.delete(sheetId);
  }

  function checkVisibleWrite(id: string, sheetId: string, address: CellAddress) {
    if (!recheck.has(id)) return;
    checkRules({
      sheetId,
      address,
      content: getCellContent(workbook.sheets.get(sheetId)!, address),
    });
  }

  return { beforeWrite, checkVisibleWrite, spillFreeSheets, trackUndo, undoTargets, checkUndo };
}
