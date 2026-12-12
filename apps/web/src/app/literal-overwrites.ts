import type { WorkbookCommand } from "@sheetcraft/core/commands";
import type { WorkbookSession } from "@sheetcraft/core/history";
import { createCellKey } from "@sheetcraft/core/workbook";
import { isSingleLineLiteral } from "../modules/sheet-rendering/canvas/sheet-display-snapshot";

function literalChanges(command?: WorkbookCommand) {
  if (
    command?.type !== "setCellContents" ||
    !command.changes.length ||
    command.clearRange ||
    command.tableColumnFill ||
    command.conditionalFormats ||
    command.reconcileBorders
  )
    return;
  const { changes } = command;
  const sheetId = changes[0]!.sheetId;
  for (const change of changes) {
    if (
      change.sheetId !== sheetId ||
      !isSingleLineLiteral(change.content) ||
      "style" in change ||
      "namedStyle" in change ||
      "hyperlink" in change ||
      "sparkline" in change ||
      "note" in change
    )
      return;
  }
  return changes;
}

/** Inspect actual writes after Core resolves merges, tables and unchanged inputs. */
export function inspectLiteralOverwrites(session: WorkbookSession, command: WorkbookCommand) {
  const next = literalChanges(command);
  if (!next || session.history.maxEntries <= 0) return;
  const sheet = session.workbook.sheets.get(next[0]!.sheetId);
  if (
    !sheet ||
    sheet.tables?.length ||
    sheet.filter ||
    sheet.mergedCells.length ||
    sheet.conditionalFormats?.length
  )
    return;

  const previous = literalChanges(session.history.undoStack.at(-1)?.command);
  if (!previous || previous.length > next.length || previous[0]!.sheetId !== sheet.id) return;
  const targets = new Set<string>();
  for (const { address } of next) targets.add(createCellKey(address));
  if (targets.size !== next.length) return;
  let numeric = true;
  let stableLayout = !sheet.duplicateRules?.length;
  for (const { address, content } of previous) {
    const key = createCellKey(address);
    const cell = sheet.cells.get(key);
    if (!targets.delete(key) || !cell || !isSingleLineLiteral(cell.content)) return;
    // An existing style survives even if the command contains no style field.
    if (cell.style || cell.namedStyle) stableLayout = false;
    if (
      content?.kind !== "literal" ||
      !Number.isFinite(content.value) ||
      !Number.isFinite(cell.content.value)
    )
      numeric = false;
  }
  return { stableLayout, numericChanges: numeric ? previous : undefined };
}
