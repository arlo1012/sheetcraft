import { assertPivotResultsAreWritable } from "./pivot-result-guard.js";
import {
  applyInsertPictureBatchCommand,
  applyRestorePictureBatchCommand,
} from "./picture-batch.js";
import { prepareTableCalculatedColumnEdit } from "../table-calculated-columns.js";
import {
  applySetPivotTableCommand,
  applyRemovePivotTableCommand,
  applyRestorePivotTableStateCommand,
} from "./pivot-tables.js";
import { applySetCellSparklinesCommand } from "./sparklines.js";
import {
  applySetSheetDrawingsCommand,
  applyReplaceSheetDrawingCollectionsCommand,
  normalizeReplaceSheetDrawingCollectionsCommand,
} from "./drawings.js";
import { invalidCommandPayload } from "./helpers.js";
import {
  applySetSheetProtectionCommand,
  applySetWorkbookStructureProtectionCommand,
} from "./protection.js";
import {
  assertWorkbookStructureProtection,
  allowProtectedCellCommand,
} from "./protection-guard.js";
import { applyBatchCommandsCommandDetailed, applyBatchDeleteSheetAxesCommand } from "./batch.js";
import {
  WorkbookDomainError,
  toWorkbookErrorData,
  toWorkbookErrorDetail,
  type WorkbookErrorData,
} from "../errors.js";
import type { CellContent } from "../formula/types.js";
import { getMergedCellAnchor } from "../merged-cells.js";
import {
  areCellContentsEqual,
  getCellContent,
  type CellAddress,
  type Workbook,
} from "../workbook.js";
import {
  FULL_WORKBOOK_MUTATION,
  NON_CALC_WORKBOOK_MUTATION,
  type CellCoordinateRef,
  type WorkbookCommandMutation,
} from "./mutation.js";
import {
  applyCellBordersCommand,
  applyAdjustCellIndentCommand,
  applyAdjustCellNumberFormatDecimalsCommand,
  applyCellFormatCommand,
  applyCellStyleCommand,
  applyRestoreCellStylesCommand,
} from "./formatting.js";
import {
  applyResetSheetDimensionSizesCommand,
  applyResizeSheetDimensionCommand,
  applyResizeSheetDimensionsCommand,
  applyRestoreSheetDimensionStateCommand,
  applySetSheetDefaultColumnWidthCommand,
  applySetSheetDimensionHiddenCommand,
  applySetSheetDimensionSizesCommand,
} from "./dimensions.js";
import { applySetSheetFilterCommand } from "./filter.js";
import { applySetDashboardCommand } from "./dashboard.js";
import { applySetSheetPageSetupCommand } from "./page-setup.js";
import {
  applySetSheetPageDecorationCommand,
  applySetSheetsWatermarkCommand,
  applySetWorkbookWatermarkPresetsCommand,
} from "./page-decoration.js";
import { applyAdvancedFilterCommand } from "./advanced-filter.js";
import {
  applySplitColumnCommand,
  applyRemoveDuplicatesCommand,
  applyRestoreCellContentAndStyleCommand,
} from "./data-transforms.js";
import {
  applyApplySubtotalsCommand,
  applyRemoveSubtotalsCommand,
  applyRestoreSubtotalTransactionCommand,
} from "./subtotal.js";
import {
  applyClearSheetDataValidationsCommand,
  applySetSheetDataValidationsCommand,
} from "./validation.js";
import {
  applyClearSheetDuplicateRulesCommand,
  applySetSheetDuplicateRulesCommand,
} from "./duplicates.js";
import {
  applyClearSheetConditionalFormatsCommand,
  applySetSheetConditionalFormatsCommand,
} from "./conditional-formatting.js";
import {
  applyAddSheetOutlineGroupCommand,
  applyClearSheetOutlineCommand,
  applyRemoveSheetOutlineGroupCommand,
  applyRestoreSheetOutlineStateCommand,
  applySetSheetOutlineGroupCollapsedCommand,
  applySetSheetOutlineGroupsCollapsedCommand,
  applySetSheetOutlineLevelCommand,
  applyUngroupSheetRangeCommand,
} from "./outline.js";
import {
  applyMergeCellsCommand,
  applyRestoreMergedCellsCommand,
  applySetSheetFreezePanesCommand,
  applyUnmergeCellsCommand,
} from "./metadata.js";
import {
  applyAddSheetCommand,
  applyBatchDeleteSheetsCommand,
  applyBatchSetSheetPropertiesCommand,
  applyDeleteSheetCommand,
  applyMoveSheetCommand,
  applyRenameSheetCommand,
  applySetSheetPropertiesCommand,
} from "./sheets.js";
import {
  applyCellShiftCommand,
  applyRestoreCellShiftCommand,
  applyRestoreCellShiftDeltaCommand,
} from "./cell-shift.js";
import { applyRestoreMoveSheetAxisCommand } from "./axis-move.js";
import {
  applyMoveSheetAxisCommand,
  applyRestoreSheetStateCommand,
  applySheetAxisCommand,
} from "./structure.js";
import { applySortSheetRangeCommand } from "./sort.js";
import {
  applyConvertFloatingImageToCellCommand,
  applyConvertCellImageToFloatingCommand,
  applyDeleteFloatingImageCommand,
  applyRestoreFloatingImageToCellCommand,
  applyRestorePictureCellConversionCommand,
  applySetFloatingImageCommand,
  applySetSheetFloatingImagesCommand,
} from "./images.js";
import type { RestoreSheetDimensionStateCommand, WorkbookCommand } from "./contracts.js";
import {
  applySetWorkbookDateSystemCommand,
  applySetWorkbookCalculationCommand,
} from "./workbook-settings.js";
import { applySetWorkbookThemeCommand } from "./workbook-theme.js";
import { applySetWorkbookCellStylesCommand } from "./cell-styles.js";
import {
  applyMarkCellHyperlinkVisitedCommand,
  applySetCellHyperlinkCommand,
} from "./hyperlinks.js";
import { applySetCellNotesCommand } from "./notes.js";
import { applySetCellThreadedCommentsCommand } from "./threaded-comments.js";
import {
  applyDeleteDefinedNameCommand,
  applyUpsertDefinedNameCommand,
  applyReorderDefinedNamesCommand,
} from "./names.js";
import { applySetDefinedNamesCommand } from "./names-from-selection.js";
import {
  applyCreateTableCommand,
  applyApplyTableStyleToRangeCommand,
  applyRemoveTableCommand,
  applyRestoreTableEditCommand,
  applyRestoreTableTransactionCommand,
  applyResizeTableCommand,
  applySetWorkbookTableStylesCommand,
  applySetWorkbookPivotTableStylesCommand,
  applyUpdateTableCommand,
} from "../tables.js";
import {
  applyClearCellRangeCommandDetailed,
  applyMoveCellRangeCommand,
  applyRestoreMoveCellRangeCommand,
  applySetCellContentsCommandDetailed,
} from "./values.js";

export type ApplyWorkbookCommandResult =
  | { ok: true; changed: false }
  | { ok: true; changed: true; inverse: WorkbookCommand }
  | { ok: false; error: WorkbookErrorData };

export type ApplyWorkbookCommandDetailedResult = {
  inverse: WorkbookCommand;
  mutation: WorkbookCommandMutation;
};

function assertCommandDoesNotModifyProtectedSheet(
  workbook: Workbook,
  command: WorkbookCommand,
): void {
  if (allowProtectedCellCommand(workbook, command)) return;
  if (command.type === "setWorkbookTheme" && !command.cellStates && !command.tableStyles) {
    const affected = [...workbook.sheets.values()].find(
      (sheet) =>
        sheet.properties.protected &&
        ([...sheet.cells.values()].some((cell) =>
          Boolean(
            cell.style?.textColorTheme ||
            cell.style?.fillColorTheme ||
            cell.style?.fontTheme ||
            (cell.namedStyle &&
              (cell.namedStyle.styleId.startsWith("theme-") ||
                ["title", "heading-1", "heading-2", "heading-3", "heading-4", "total"].includes(
                  cell.namedStyle.styleId,
                ))),
          ),
        ) ||
          (sheet.tables ?? []).some((table) => table.style.id.startsWith("table-wps-"))),
    );
    if (affected) {
      throw new WorkbookDomainError(
        { code: "sheet_protected", details: { sheetId: toWorkbookErrorDetail(affected.id) } },
        `Sheet ${affected.id} is protected.`,
      );
    }
  }
  if (command.type === "setWorkbookCellStyles") {
    const currentById = new Map((workbook.cellStyles ?? []).map((style) => [style.id, style]));
    const nextById = new Map(command.styles.map((style) => [style.id, style]));
    const changedStyleIds = new Set<string>();
    for (const [id, current] of currentById) {
      if (JSON.stringify(current) !== JSON.stringify(nextById.get(id))) changedStyleIds.add(id);
    }
    if (changedStyleIds.size) {
      const affected = [...workbook.sheets.values()].find(
        (sheet) =>
          sheet.properties.protected &&
          [...sheet.cells.values()].some(
            (cell) => cell.namedStyle && changedStyleIds.has(cell.namedStyle.styleId),
          ),
      );
      if (affected) {
        throw new WorkbookDomainError(
          { code: "sheet_protected", details: { sheetId: toWorkbookErrorDetail(affected.id) } },
          `Sheet ${affected.id} is protected.`,
        );
      }
    }
  }
  if (command.type === "batchSetSheetProperties" && Array.isArray(command.updates)) {
    for (const entry of command.updates) {
      if (!entry || typeof entry !== "object") continue;
      const sheet = workbook.sheets.get(entry.sheetId);
      if (
        sheet?.properties.protected &&
        entry.patch?.protected === false &&
        sheet.protection?.password
      ) {
        throw new WorkbookDomainError(
          { code: "sheet_protected", details: { sheetId: toWorkbookErrorDetail(sheet.id) } },
          `Sheet ${sheet.id} is protected.`,
        );
      }
    }
  }
  const sheetIds =
    command.type === "setCellContents"
      ? [
          ...command.changes.map((change) => change.sheetId),
          ...(command.conditionalFormats ?? []).map((entry) => entry.sheetId),
        ]
      : command.type === "advancedFilter" && command.mode === "copy" && command.destination
        ? [command.destination.sheetId]
        : command.type === "restoreTableTransaction"
          ? command.states.map((state) => state.sheetId)
          : command.type === "restoreTableEdit"
            ? [
                ...(command.sheetTables ?? []).map((entry) => entry.sheetId),
                ...(command.cellDeltas ?? []).map((entry) => entry.sheetId),
                ...(command.drawings ?? []).map((entry) => entry.sheetId),
                ...(command.steps ?? []).flatMap((step) =>
                  step.kind === "cells"
                    ? step.cells.map((entry) => entry.sheetId)
                    : [step.command.sheetId],
                ),
              ]
            : command.type === "batchCommands"
              ? "sheetId" in command
                ? [command.sheetId]
                : []
              : command.type === "setSheetsWatermark"
                ? command.sheetIds
                : command.type === "replaceSheetDrawingCollections"
                  ? command.collections.map((entry) => entry.sheetId)
                  : "sheetId" in command
                    ? [command.sheetId]
                    : [];
  const blocked = sheetIds.find((sheetId) => workbook.sheets.get(sheetId)?.properties.protected);
  if (!blocked) return;
  switch (command.type) {
    case "setCellContents":
    case "clearCellRange":
    case "setPivotTable":
    case "removePivotTable":
    case "createTable":
    case "applyTableStyleToRange":
    case "updateTable":
    case "resizeTable":
    case "removeTable":
    case "moveCellRange":
    case "insertCells":
    case "deleteCells":
    case "restoreCellShift":
    case "restoreCellShiftDelta":
    case "restoreTableTransaction":
    case "restoreTableEdit":
    case "restorePivotTableState":
    case "restoreCellContentAndStyle":
    case "restoreSubtotalTransaction":
    case "restoreMoveSheetAxis":
    case "batchCommands":
    case "applyCellStyle":
    case "setCellHyperlink":
    case "markCellHyperlinkVisited":
    case "applyCellBorders":
    case "applyCellFormat":
    case "adjustCellNumberFormatDecimals":
    case "adjustCellIndent":
    case "restoreCellStyles":
    case "resizeSheetDimension":
    case "resizeSheetDimensions":
    case "setSheetDimensionSizes":
    case "setSheetDimensionHidden":
    case "resetSheetDimensionSizes":
    case "setSheetDefaultColumnWidth":
    case "restoreSheetDimensionState":
    case "setSheetFreezePanes":
    case "setDashboard":
    case "setSheetPageSetup":
    case "setSheetPageDecoration":
    case "setSheetsWatermark":
    case "setWorkbookWatermarkPresets":
    case "mergeCells":
    case "unmergeCells":
    case "restoreMergedCells":
    case "setSheetFilter":
    case "advancedFilter":
    case "sortSheetRange":
    case "splitColumn":
    case "removeDuplicates":
    case "applySubtotals":
    case "removeSubtotals":
    case "setSheetDataValidations":
    case "clearSheetDataValidations":
    case "setSheetDuplicateRules":
    case "clearSheetDuplicateRules":
    case "setSheetConditionalFormats":
    case "clearSheetConditionalFormats":
    case "addSheetOutlineGroup":
    case "removeSheetOutlineGroup":
    case "setSheetOutlineGroupCollapsed":
    case "setSheetOutlineGroupsCollapsed":
    case "setSheetOutlineLevel":
    case "clearSheetOutline":
    case "ungroupSheetRange":
    case "restoreSheetOutlineState":
    case "setSheetDrawings":
    case "replaceSheetDrawingCollections":
    case "setSheetFloatingImages":
    case "setFloatingImage":
    case "deleteFloatingImage":
    case "convertFloatingImageToCell":
    case "convertCellImageToFloating":
    case "restoreFloatingImageToCell":
    case "restorePictureCellConversion":
    case "insertSheetAxis":
    case "deleteSheetAxis":
    case "batchDeleteSheetAxes":
    case "moveSheetAxis":
    case "restoreMoveCellRange":
    case "restoreSheetState":
      throw new WorkbookDomainError(
        {
          code: "sheet_protected",
          details: { sheetId: toWorkbookErrorDetail(blocked) },
        },
        `Sheet ${blocked} is protected.`,
      );
  }
}

function doesRestoreDimensionChangeHiddenRows(
  workbook: Workbook,
  command: RestoreSheetDimensionStateCommand,
): boolean {
  if (command.axis !== "row") return false;
  const sheet = workbook.sheets.get(command.sheetId);
  if (!sheet || !Array.isArray(command.hiddenIndexes)) return true;
  const current = sheet.hiddenRows;
  if ((current?.size ?? 0) !== command.hiddenIndexes.length) return true;
  return command.hiddenIndexes.some((index) => !current?.has(index));
}

function isCoordinateAddress(value: unknown): value is CellAddress {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof (value as CellAddress).row === "number" &&
    typeof (value as CellAddress).column === "number"
  );
}

function captureCommandCellContents(
  workbook: Workbook,
  changes: ReadonlyArray<{ sheetId: string; address: CellAddress }>,
): Array<{ sheetId: string; address: CellAddress; content: CellContent | null }> {
  const snapshots: Array<{ sheetId: string; address: CellAddress; content: CellContent | null }> =
    [];
  const seen = new Set<string>();
  for (const change of changes) {
    if (!change || typeof change !== "object" || typeof change.sheetId !== "string") continue;
    if (!isCoordinateAddress(change.address)) continue;
    const sheet = workbook.sheets.get(change.sheetId);
    if (!sheet) continue;
    const address =
      changes.length === 1
        ? (getMergedCellAnchor(sheet.mergedCells, change.address) ?? change.address)
        : change.address;
    const key = `${change.sheetId}\0${address.row}:${address.column}`;
    if (seen.has(key)) continue;
    seen.add(key);
    snapshots.push({
      sheetId: change.sheetId,
      address: { row: address.row, column: address.column },
      content: getCellContent(sheet, address),
    });
  }
  return snapshots;
}

function collectChangedSnapshotCells(
  workbook: Workbook,
  snapshots: ReadonlyArray<{ sheetId: string; address: CellAddress; content: CellContent | null }>,
): CellCoordinateRef[] {
  const changed: CellCoordinateRef[] = [];
  for (const snapshot of snapshots) {
    const sheet = workbook.sheets.get(snapshot.sheetId);
    if (!sheet) continue;
    if (
      !areCellContentsEqual(
        snapshot.content ?? undefined,
        getCellContent(sheet, snapshot.address) ?? undefined,
      )
    ) {
      changed.push({
        sheetId: snapshot.sheetId,
        address: { row: snapshot.address.row, column: snapshot.address.column },
      });
    }
  }
  return changed;
}

function withMutation(
  inverse: WorkbookCommand | null,
  mutation: WorkbookCommandMutation,
): ApplyWorkbookCommandDetailedResult | null {
  return inverse ? { inverse, mutation } : null;
}

export type ApplyWorkbookCommandOptions = { fromHistory?: boolean };

export function applyWorkbookCommandDetailed(
  workbook: Workbook,
  command: WorkbookCommand,
  options: ApplyWorkbookCommandOptions = {},
): ApplyWorkbookCommandDetailedResult | null {
  try {
    const discriminator = Object.getOwnPropertyDescriptor(command, "type");
    if (!discriminator || !("value" in discriminator))
      throw invalidCommandPayload(
        "type",
        null,
        "Workbook commands require an own type data field.",
      );
    if (discriminator.value === "replaceSheetDrawingCollections")
      command = normalizeReplaceSheetDrawingCollectionsCommand(
        command as Extract<WorkbookCommand, { type: "replaceSheetDrawingCollections" }>,
      );
    const calculatedColumnPlan =
      !options.fromHistory && command.type === "setCellContents"
        ? prepareTableCalculatedColumnEdit(workbook, command)
        : undefined;
    if (calculatedColumnPlan) command = calculatedColumnPlan.command;
    if (!options.fromHistory) {
      assertWorkbookStructureProtection(workbook, command);
      if (workbook.structureProtected) {
        if (
          command.type === "batchDeleteSheets" ||
          (command.type === "batchSetSheetProperties" &&
            Array.isArray(command.updates) &&
            command.updates.some(
              (entry) =>
                entry?.patch?.hidden !== undefined &&
                entry.patch.hidden !== workbook.sheets.get(entry.sheetId)?.properties.hidden,
            ))
        ) {
          throw new WorkbookDomainError(
            { code: "workbook_protected" },
            "Workbook structure is protected.",
          );
        }
      }
      assertCommandDoesNotModifyProtectedSheet(workbook, command);
      assertPivotResultsAreWritable(workbook, command);
    }
    switch (command.type) {
      case "insertPictureBatch": {
        const snapshots =
          Array.isArray(command.cells) && command.cells.length > 0
            ? captureCommandCellContents(workbook, command.cells)
            : [];
        const inverse = applyInsertPictureBatchCommand(workbook, command, options.fromHistory);
        if (!inverse) return null;
        if (!snapshots.length) return { inverse, mutation: NON_CALC_WORKBOOK_MUTATION };
        if (
          inverse.commands.some(
            (step) => step.type === "restoreTableTransaction" || step.type === "restoreTableEdit",
          )
        ) {
          return { inverse, mutation: FULL_WORKBOOK_MUTATION };
        }
        const changedContentCells = collectChangedSnapshotCells(workbook, snapshots);
        return {
          inverse,
          mutation:
            changedContentCells.length > 0
              ? { calculationInvalidation: "cells", changedContentCells, layoutStable: false }
              : NON_CALC_WORKBOOK_MUTATION,
        };
      }
      case "restorePictureBatch": {
        const steps = Array.isArray(command.commands) ? command.commands : [];
        let conservativeFull = !Array.isArray(command.commands);
        const contentRefs: Array<{ sheetId: string; address: CellAddress }> = [];
        for (const step of steps) {
          if (step.type === "setSheetFloatingImages") continue;
          if (step.type === "restoreSheetDimensionState") {
            if (doesRestoreDimensionChangeHiddenRows(workbook, step)) {
              conservativeFull = true;
              break;
            }
            continue;
          }
          if (
            step.type === "setCellContents" &&
            !step.clearRange &&
            !step.tableColumnFill &&
            !step.conditionalFormats &&
            Array.isArray(step.changes)
          ) {
            contentRefs.push(...step.changes);
            continue;
          }
          conservativeFull = true;
          break;
        }
        const snapshots =
          !conservativeFull && contentRefs.length > 0
            ? captureCommandCellContents(workbook, contentRefs)
            : [];
        const inverse = applyRestorePictureBatchCommand(workbook, command, options.fromHistory);
        if (!inverse) return null;
        if (
          conservativeFull ||
          inverse.commands.some(
            (step) => step.type === "restoreTableTransaction" || step.type === "restoreTableEdit",
          )
        ) {
          return { inverse, mutation: FULL_WORKBOOK_MUTATION };
        }
        const changedContentCells = collectChangedSnapshotCells(workbook, snapshots);
        return {
          inverse,
          mutation:
            changedContentCells.length > 0
              ? { calculationInvalidation: "cells", changedContentCells, layoutStable: false }
              : NON_CALC_WORKBOOK_MUTATION,
        };
      }
      case "setSheetProtection":
        return withMutation(
          applySetSheetProtectionCommand(workbook, command, options.fromHistory),
          FULL_WORKBOOK_MUTATION,
        );
      case "setWorkbookStructureProtection":
        return withMutation(
          applySetWorkbookStructureProtectionCommand(workbook, command, options.fromHistory),
          FULL_WORKBOOK_MUTATION,
        );
      case "setWorkbookDateSystem":
        return withMutation(
          applySetWorkbookDateSystemCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "setWorkbookCalculation":
        return withMutation(
          applySetWorkbookCalculationCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "setWorkbookTheme":
        return withMutation(
          applySetWorkbookThemeCommand(workbook, command),
          !command.cellStates && !command.tableStyles
            ? NON_CALC_WORKBOOK_MUTATION
            : FULL_WORKBOOK_MUTATION,
        );
      case "setWorkbookCellStyles":
        return withMutation(
          applySetWorkbookCellStylesCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "reorderDefinedNames":
        return withMutation(
          applyReorderDefinedNamesCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "setDefinedNames":
        return withMutation(applySetDefinedNamesCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "upsertDefinedName":
        return withMutation(
          applyUpsertDefinedNameCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "deleteDefinedName":
        return withMutation(
          applyDeleteDefinedNameCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "setCellContents":
        return applySetCellContentsCommandDetailed(workbook, command, calculatedColumnPlan?.update);
      case "clearCellRange":
        return applyClearCellRangeCommandDetailed(workbook, command);
      case "setPivotTable":
        return withMutation(applySetPivotTableCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "removePivotTable":
        return withMutation(
          applyRemovePivotTableCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "restorePivotTableState":
        return withMutation(
          applyRestorePivotTableStateCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "createTable":
        return withMutation(applyCreateTableCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "applyTableStyleToRange":
        return withMutation(
          applyApplyTableStyleToRangeCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "updateTable":
        return withMutation(applyUpdateTableCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "resizeTable":
        return withMutation(applyResizeTableCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "removeTable":
        return withMutation(applyRemoveTableCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "setWorkbookTableStyles":
        return withMutation(
          applySetWorkbookTableStylesCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "setWorkbookPivotTableStyles":
        return withMutation(
          applySetWorkbookPivotTableStylesCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "restoreTableTransaction":
        return withMutation(
          applyRestoreTableTransactionCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "restoreTableEdit":
        return withMutation(
          applyRestoreTableEditCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "moveCellRange":
        return withMutation(applyMoveCellRangeCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "restoreMoveCellRange":
        return withMutation(
          applyRestoreMoveCellRangeCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "insertCells":
      case "deleteCells":
        return withMutation(applyCellShiftCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "restoreCellShift":
        return withMutation(
          applyRestoreCellShiftCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "restoreCellShiftDelta":
        return withMutation(
          applyRestoreCellShiftDeltaCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "batchDeleteSheetAxes":
        return withMutation(
          applyBatchDeleteSheetAxesCommand(workbook, command, options),
          FULL_WORKBOOK_MUTATION,
        );
      case "batchCommands":
        return applyBatchCommandsCommandDetailed(workbook, command, options);
      case "applyCellStyle":
        return withMutation(applyCellStyleCommand(workbook, command), NON_CALC_WORKBOOK_MUTATION);
      case "setCellHyperlink": {
        const inspectContent = command.displayText !== undefined || Boolean(command.restore);
        const sheet = inspectContent ? workbook.sheets.get(command.sheetId) : undefined;
        const canInspect = Boolean(sheet && isCoordinateAddress(command.address));
        const beforeContent = canInspect ? getCellContent(sheet!, command.address) : null;
        const inverse = applySetCellHyperlinkCommand(workbook, command);
        if (!inverse) return null;
        if (!canInspect) return { inverse, mutation: NON_CALC_WORKBOOK_MUTATION };
        const afterContent = getCellContent(sheet!, command.address);
        return {
          inverse,
          mutation: areCellContentsEqual(beforeContent ?? undefined, afterContent ?? undefined)
            ? NON_CALC_WORKBOOK_MUTATION
            : {
                calculationInvalidation: "cells",
                changedContentCells: [
                  {
                    sheetId: command.sheetId,
                    address: { row: command.address.row, column: command.address.column },
                  },
                ],
                layoutStable: false,
              },
        };
      }
      case "setCellSparklines":
        return withMutation(
          applySetCellSparklinesCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "setCellNotes":
        return withMutation(
          applySetCellNotesCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "setCellThreadedComments":
        return withMutation(
          applySetCellThreadedCommentsCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "markCellHyperlinkVisited":
        return withMutation(
          applyMarkCellHyperlinkVisitedCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "applyCellBorders":
        return withMutation(applyCellBordersCommand(workbook, command), NON_CALC_WORKBOOK_MUTATION);
      case "applyCellFormat":
        return withMutation(
          applyCellFormatCommand(workbook, command),
          command.change?.merge === undefined ? NON_CALC_WORKBOOK_MUTATION : FULL_WORKBOOK_MUTATION,
        );
      case "adjustCellNumberFormatDecimals":
        return withMutation(
          applyAdjustCellNumberFormatDecimalsCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "adjustCellIndent":
        return withMutation(
          applyAdjustCellIndentCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "restoreCellStyles": {
        const hasContent =
          Array.isArray(command.changes) && command.changes.some((change) => "content" in change);
        return withMutation(
          applyRestoreCellStylesCommand(workbook, command, options.fromHistory),
          hasContent ? FULL_WORKBOOK_MUTATION : NON_CALC_WORKBOOK_MUTATION,
        );
      }
      case "resizeSheetDimension":
        return withMutation(
          applyResizeSheetDimensionCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "resizeSheetDimensions":
        return withMutation(
          applyResizeSheetDimensionsCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "setSheetDimensionSizes":
        return withMutation(
          applySetSheetDimensionSizesCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "setSheetDimensionHidden":
        return withMutation(
          applySetSheetDimensionHiddenCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "resetSheetDimensionSizes":
        return withMutation(
          applyResetSheetDimensionSizesCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "setSheetDefaultColumnWidth":
        return withMutation(
          applySetSheetDefaultColumnWidthCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "restoreSheetDimensionState": {
        const changesHiddenRows = doesRestoreDimensionChangeHiddenRows(workbook, command);
        return withMutation(
          applyRestoreSheetDimensionStateCommand(workbook, command),
          changesHiddenRows ? FULL_WORKBOOK_MUTATION : NON_CALC_WORKBOOK_MUTATION,
        );
      }
      case "setSheetFreezePanes":
        return withMutation(
          applySetSheetFreezePanesCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "setDashboard":
        return withMutation(applySetDashboardCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "setSheetPageSetup":
        return withMutation(
          applySetSheetPageSetupCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "setSheetPageDecoration":
        return withMutation(
          applySetSheetPageDecorationCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "setSheetsWatermark":
        return withMutation(
          applySetSheetsWatermarkCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "setWorkbookWatermarkPresets":
        return withMutation(
          applySetWorkbookWatermarkPresetsCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "mergeCells":
        return withMutation(applyMergeCellsCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "unmergeCells":
        return withMutation(applyUnmergeCellsCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "restoreMergedCells":
        return withMutation(
          applyRestoreMergedCellsCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "setSheetFilter":
        return withMutation(applySetSheetFilterCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "advancedFilter":
        return withMutation(applyAdvancedFilterCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "sortSheetRange":
        return withMutation(applySortSheetRangeCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "splitColumn":
        return withMutation(applySplitColumnCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "removeDuplicates":
        return withMutation(
          applyRemoveDuplicatesCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "restoreCellContentAndStyle":
        return withMutation(
          applyRestoreCellContentAndStyleCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "applySubtotals":
        return withMutation(applyApplySubtotalsCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "removeSubtotals":
        return withMutation(applyRemoveSubtotalsCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "restoreSubtotalTransaction":
        return withMutation(
          applyRestoreSubtotalTransactionCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "setSheetDataValidations":
        return withMutation(
          applySetSheetDataValidationsCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "clearSheetDataValidations":
        return withMutation(
          applyClearSheetDataValidationsCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "setSheetDuplicateRules":
        return withMutation(
          applySetSheetDuplicateRulesCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "clearSheetDuplicateRules":
        return withMutation(
          applyClearSheetDuplicateRulesCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "setSheetConditionalFormats":
        return withMutation(
          applySetSheetConditionalFormatsCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "clearSheetConditionalFormats":
        return withMutation(
          applyClearSheetConditionalFormatsCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "addSheetOutlineGroup":
        return withMutation(
          applyAddSheetOutlineGroupCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "removeSheetOutlineGroup":
        return withMutation(
          applyRemoveSheetOutlineGroupCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "setSheetOutlineGroupCollapsed":
        return withMutation(
          applySetSheetOutlineGroupCollapsedCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "setSheetOutlineGroupsCollapsed":
        return withMutation(
          applySetSheetOutlineGroupsCollapsedCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "setSheetOutlineLevel":
        return withMutation(
          applySetSheetOutlineLevelCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "clearSheetOutline":
        return withMutation(
          applyClearSheetOutlineCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "ungroupSheetRange":
        return withMutation(
          applyUngroupSheetRangeCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "restoreSheetOutlineState":
        return withMutation(
          applyRestoreSheetOutlineStateCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "setSheetDrawings":
        return withMutation(
          applySetSheetDrawingsCommand(workbook, command, (edit) =>
            applyWorkbookCommand(workbook, edit, options),
          ),
          !command.radioLinkWrite ? NON_CALC_WORKBOOK_MUTATION : FULL_WORKBOOK_MUTATION,
        );
      case "replaceSheetDrawingCollections":
        return withMutation(
          applyReplaceSheetDrawingCollectionsCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "setSheetFloatingImages":
        return withMutation(
          applySetSheetFloatingImagesCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "setFloatingImage":
        return withMutation(
          applySetFloatingImageCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "deleteFloatingImage":
        return withMutation(
          applyDeleteFloatingImageCommand(workbook, command),
          NON_CALC_WORKBOOK_MUTATION,
        );
      case "convertFloatingImageToCell":
        return withMutation(
          applyConvertFloatingImageToCellCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "convertCellImageToFloating":
        return withMutation(
          applyConvertCellImageToFloatingCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "restoreFloatingImageToCell":
        return withMutation(
          applyRestoreFloatingImageToCellCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "restorePictureCellConversion":
        return withMutation(
          applyRestorePictureCellConversionCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "addSheet":
        return withMutation(applyAddSheetCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "deleteSheet":
        return withMutation(applyDeleteSheetCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "batchDeleteSheets":
        return withMutation(
          applyBatchDeleteSheetsCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "setSheetProperties":
        return withMutation(
          applySetSheetPropertiesCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "batchSetSheetProperties":
        return withMutation(
          applyBatchSetSheetPropertiesCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "renameSheet":
        return withMutation(applyRenameSheetCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "moveSheet":
        return withMutation(applyMoveSheetCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "insertSheetAxis":
      case "deleteSheetAxis":
        return withMutation(applySheetAxisCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "moveSheetAxis":
        return withMutation(applyMoveSheetAxisCommand(workbook, command), FULL_WORKBOOK_MUTATION);
      case "restoreMoveSheetAxis":
        return withMutation(
          applyRestoreMoveSheetAxisCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      case "restoreSheetState":
        return withMutation(
          applyRestoreSheetStateCommand(workbook, command),
          FULL_WORKBOOK_MUTATION,
        );
      default: {
        const unknownCommand = command as { type?: unknown };
        throw new WorkbookDomainError(
          {
            code: "invalid_command",
            details: {
              type: typeof unknownCommand.type === "string" ? unknownCommand.type : null,
            },
          },
          "Unknown workbook command.",
        );
      }
    }
  } catch (error) {
    if (error instanceof WorkbookDomainError) throw error;
    throw new WorkbookDomainError(
      toWorkbookErrorData(error),
      error instanceof Error ? error.message : undefined,
    );
  }
}

export function applyWorkbookCommand(
  workbook: Workbook,
  command: WorkbookCommand,
  options: { fromHistory?: boolean } = {},
): WorkbookCommand | null {
  return applyWorkbookCommandDetailed(workbook, command, options)?.inverse ?? null;
}

export function tryApplyWorkbookCommand(
  workbook: Workbook,
  command: WorkbookCommand,
): ApplyWorkbookCommandResult {
  try {
    const inverse = applyWorkbookCommand(workbook, command);
    return inverse ? { ok: true, changed: true, inverse } : { ok: true, changed: false };
  } catch (error) {
    return { ok: false, error: toWorkbookErrorData(error) };
  }
}
