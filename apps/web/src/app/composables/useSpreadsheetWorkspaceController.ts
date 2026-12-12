import {
  assertWorkbookShapeSupport,
  assertShapeCommandSupport,
  UnsupportedShapeFrameDocumentError,
} from "../../modules/sheet-drawings/shape-document-support";
import { normalizeCellImage, type CellImage } from "@sheetcraft/core/cell-picture-frame";
import type { ConvertFloatingImageToCellCommand } from "@sheetcraft/core/commands";
import {
  assertWorkbookPictureSupport,
  assertPictureCommandSupport,
} from "../../modules/sheet-images/picture-document-support";
import { UnsupportedPicturePaintError } from "../../modules/sheet-images/picture-paint-effects";
import { canEditCell, canEditRange } from "@sheetcraft/core";
import type { FillDirection } from "@sheetcraft/sheet-engine/fill-selection";
import {
  computed,
  nextTick,
  onScopeDispose,
  reactive,
  readonly,
  ref,
  shallowRef,
  toRaw,
  type ComponentPublicInstance,
} from "vue";
import {
  createAdjustCellIndentCommand,
  createAdjustCellNumberFormatDecimalsCommand,
  createApplyCellBordersCommand,
  createApplyCellFormatCommand,
  createApplyCellStyleCommand,
  createBatchSetCellContentsCommand,
  createClearCellRangeCommand,
  createDeleteSheetAxisCommand,
  createInsertSheetAxisCommand,
  createMoveCellRangeCommand,
  createPasteCellContentsCommand,
  createSetCellContentCommand,
  createSetFloatingImageCommand,
  createDeleteFloatingImageCommand,
  createConvertFloatingImageToCellCommand,
  planFloatingPictureToCell,
  createConvertCellImageToFloatingCommand,
  getWorkbookOperation,
  type SetCellContentsCommand,
  type WorkbookCommand,
  type WorkbookOperation,
} from "@sheetcraft/core/commands";
import { formatCellAddress, parseCellAddress } from "@sheetcraft/core/coordinates";
import {
  createWorkbookSession,
  createWorkbookHistory,
  executeWorkbookCommand,
  executeReplaceableWorkbookCommand,
  redoWorkbookCommand,
  undoWorkbookCommand,
  type WorkbookSession,
  type ReplaceableWorkbookCommandToken,
} from "@sheetcraft/core/history";
import { formatCellContentForInput, parseCellContent } from "@sheetcraft/core/input";
import { isTextCellNumberFormat } from "@sheetcraft/core/number-format";
import type { CellEditCommit } from "../../shared/cell-editing/useCellEditSession";
import { applyInputFontRuns } from "../../shared/cell-editing/input-font-runs";
import { createAutoSumFormula, createWorkbookCalculationSession } from "@sheetcraft/core/formula";
import {
  getCellDataValidation,
  resolveDataValidationListValues,
  validateCellContentDataValidation,
} from "@sheetcraft/core/data-validation";
import { validateDuplicateEntries } from "@sheetcraft/core/duplicate-values";
import { WorkbookDomainError } from "@sheetcraft/core/errors";
import type { IdFactory } from "@sheetcraft/core/runtime";
import { useWorkbookFindController } from "../../modules/workbook/composables/useWorkbookFindController";
import { useWorkbookGoToController } from "../../modules/workbook/composables/useWorkbookGoToController";
import { getSelectionSummary } from "@sheetcraft/core/selection-summary";
import { mergeCellStyle, type CellStylePatch } from "@sheetcraft/core/style";
import {
  getSelectionCellStyleState,
  isCellStyleRangeSupported,
} from "@sheetcraft/core/style-state";
import {
  createCellKey,
  getCellStyle,
  getCellHyperlink,
  getCellNamedStyle,
  getCellNote,
  getCellSparkline,
  getActiveSheet,
  getCellContent,
  getWorkbookSheets,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  type FloatingImage,
  type CellAddress,
  type CellRange,
  type Workbook,
} from "@sheetcraft/core/workbook";
import { getMergedCellAnchor } from "@sheetcraft/core/merged-cells";
import { resolveRangeReference } from "../../shared/range-reference/formatRangeReference";
import {
  createCellSelection,
  getSelectionMode,
  getSelectionRange,
  moveCellSelection,
  type SelectionMode,
} from "@sheetcraft/sheet-engine/selection";
import {
  createSheetGridViewState,
  type SheetGridViewState,
} from "@sheetcraft/sheet-engine/view-state";
import type {
  GridClipboardFeedback,
  GridPastePayload,
  GridPasteResult,
} from "../../modules/sheet-grid/useGridClipboard";
import {
  createGridPasteCommand,
  GridPasteError,
} from "../../modules/sheet-grid/createGridPasteCommand";
import { useAppI18n, type MessageKey, type MessageParams } from "../../shared/i18n";
import { createBrowserIdFactory } from "../../shared/runtime/browser-id-factory";
import type { TypedEventBus } from "../../shared/runtime/typed-event-bus";
import type { WorkspaceEvents } from "../../shared/runtime/workspace-runtime";
import { useDeferredSelectionSnapshot } from "../../modules/workbook/composables/useDeferredSelectionSnapshot";
import { useDataValidationInput } from "../../modules/data-tools/useDataValidationInput";
import { useWorkspaceControllerDataTools } from "./useWorkspaceControllerDataTools";
import {
  useWorkspaceControllerFormatting,
  type CellFormatSelection,
  type ConditionalFormattingSelection,
  type FormatPainterSource,
} from "./useWorkspaceControllerFormatting";
import { useWorkspaceControllerSheets } from "./useWorkspaceControllerSheets";

export type { CellFormatSelection, ConditionalFormattingSelection };

type FeedbackState = {
  key: MessageKey;
  params?: MessageParams;
};

export type SheetGridNavigator = {
  fillSelection?(direction: FillDirection): boolean;
  clearClipboard?(): void;
  flushPendingEdit?(): boolean;
  hasPendingEdit?(): boolean;
  focusGrid(): void;
  handleReferenceKeydown?(event: KeyboardEvent): boolean;
  navigateToCell(address: CellAddress): void;
  navigateToRange?(range: CellRange): void;
  selectDrawing?(id: string | null): void;
  selectFloatingImage?(id: string | null): void;
  scrollHorizontally?(position: number, allowExpansion?: boolean): void;
  fitSelectionToViewport?(): void;
};

export type SpreadsheetWorkspaceControllerOptions = {
  idFactory?: IdFactory;
  statusDuration?: number;
  events?: TypedEventBus<WorkspaceEvents>;
};

function numericChanges(command?: WorkbookCommand) {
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
      change.content?.kind !== "literal" ||
      !Number.isFinite(change.content.value) ||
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

function numericOverwrites(session: WorkbookSession, command: WorkbookCommand) {
  const next = numericChanges(command);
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

  // Core records actual writes in reverse order, omitting unchanged cells.
  const previous = numericChanges(toRaw(session.history).undoStack.at(-1)?.command);
  if (!previous || previous.length > next.length || previous[0]!.sheetId !== sheet.id) return;
  const targets = new Set<string>();
  for (const { address } of next) targets.add(createCellKey(address));
  if (targets.size !== next.length) return;
  for (const { address } of previous) {
    if (!targets.delete(createCellKey(address))) return;
  }
  return previous;
}

export function useSpreadsheetWorkspaceController(
  options: SpreadsheetWorkspaceControllerOptions = {},
) {
  const { t, locale } = useAppI18n();
  const idFactory = options.idFactory ?? createBrowserIdFactory();
  const session = reactive(createWorkbookSession({ idFactory })) as WorkbookSession;
  let calculation = createWorkbookCalculationSession(toRaw(session.workbook));
  const viewStates = reactive(new Map<string, SheetGridViewState>());
  const gridRef = shallowRef<SheetGridNavigator>();
  const workbookVersion = ref(0);
  const calculationVersion = ref(0);
  const workbookGeneration = ref(0);
  const selectionDragging = ref(false);
  const formatPainterSource = ref<FormatPainterSource>();
  const formatPainterSticky = ref(false);
  let lastRepeatableAction: { command: WorkbookCommand; operation?: WorkbookOperation } | undefined;
  const workspaceStatus = ref<FeedbackState>();
  let workspaceStatusTimer: ReturnType<typeof setTimeout> | undefined;

  const activeSheet = computed(() => {
    void workbookVersion.value;
    return getActiveSheet(session.workbook);
  });
  const sheets = computed(() => {
    void workbookVersion.value;
    return getWorkbookSheets(session.workbook);
  });
  const activeSheetViewState = computed(() => viewStates.get(activeSheet.value.id));
  const activeAddress = computed(
    () => activeSheetViewState.value?.selection.active ?? { row: 0, column: 0 },
  );
  const activeAddressLabel = computed(() => formatCellAddress(activeAddress.value));
  const activeCellInput = computed(() =>
    formatCellContentForInput(getCellContent(activeSheet.value, activeAddress.value)),
  );
  const activeSheetEvaluator = computed(() => {
    void workbookVersion.value;
    void calculationVersion.value;
    return calculation.getEvaluator(activeSheet.value.id);
  });
  const activeSelectionRange = computed<CellRange>(() => {
    const selection = activeSheetViewState.value?.selection;
    return selection
      ? getSelectionRange(selection)
      : { start: { ...activeAddress.value }, end: { ...activeAddress.value } };
  });
  const activeSelectionMode = computed<SelectionMode>(() =>
    activeSheetViewState.value ? getSelectionMode(activeSheetViewState.value.selection) : "cells",
  );
  const toolbarSelection = useDeferredSelectionSnapshot({
    activeAddress,
    isDragging: selectionDragging,
    range: activeSelectionRange,
    selectionMode: activeSelectionMode,
  });
  const isFormattingSupported = computed(() =>
    isCellStyleRangeSupported(activeSelectionRange.value),
  );
  const activeSelectionStyle = computed(() => {
    void workbookVersion.value;
    const address = toolbarSelection.value.activeAddress;
    return getSelectionCellStyleState(activeSheet.value, {
      start: address,
      end: address,
    });
  });
  const activeSelectionSummary = computed(() =>
    getSelectionSummary(
      activeSheet.value,
      toolbarSelection.value.range,
      activeSheetEvaluator.value,
    ),
  );
  const {
    dataToolState,
    mergeState,
    getCellFormatMergeState,
    sortSelection,
    applyFilter,
    clearFilter,
    freeze,
    unfreeze,
    setFreezePanes,
  } = useWorkspaceControllerDataTools({
    activeSheet,
    activeAddress,
    activeSelectionRange,
    activeSelectionMode,
    toolbarSelection,
    activeSheetEvaluator,
    workbookVersion,
    calculationVersion,
    t,
    executeFeature,
    showWorkspaceStatus,
    clearGridClipboard: () => gridRef.value?.clearClipboard?.(),
  });
  const workspaceStatusText = computed(() =>
    workspaceStatus.value ? t(workspaceStatus.value.key, workspaceStatus.value.params) : "",
  );
  const formatPainterActive = computed(() => formatPainterSource.value !== undefined);
  const validationInput = useDataValidationInput({
    getWorkbook: () => session.workbook,
    getGeneration: () => workbookGeneration.value,
    execute: (command, options) => execute(command, "cells.edit", options),
    getDuplicateRejectionFeedback: () => ({
      title: t("dataTools.duplicates.rejectionTitle"),
      message: t("dataTools.duplicates.duplicateRejected"),
    }),
  });
  const activeValidationInfo = computed(() => {
    void workbookVersion.value;
    const sheet = activeSheet.value;
    const address = activeAddress.value;
    const rule = getCellDataValidation(sheet, address);
    if (!rule) return undefined;
    return {
      values:
        rule.type === "list" && rule.showDropdown !== false
          ? resolveDataValidationListValues(rule, {
              workbook: session.workbook,
              sheet,
              address,
            })
          : [],
      prompt:
        rule.prompt && rule.showInput !== false
          ? { title: rule.promptTitle, message: rule.prompt }
          : undefined,
    };
  });

  function collectCommandSheetIds(command: WorkbookCommand, sheetIds: Set<string>): void {
    if (command.type === "setCellContents") {
      for (const change of command.changes) {
        sheetIds.add(change.sheetId);
      }
      if (command.clearRange) sheetIds.add(command.clearRange.sheetId);
      if (command.tableColumnFill) sheetIds.add(command.tableColumnFill.sheetId);
      for (const item of command.conditionalFormats ?? []) sheetIds.add(item.sheetId);
    } else if (command.type === "addSheet") {
      sheetIds.add(command.sheet.id);
    } else if (command.type === "setSheetsWatermark") {
      for (const sheetId of command.sheetIds) sheetIds.add(sheetId);
    } else if (command.type === "restoreTableTransaction") {
      for (const state of command.states) sheetIds.add(state.sheetId);
    } else if (command.type === "replaceSheetDrawingCollections") {
      for (const collection of command.collections) sheetIds.add(collection.sheetId);
    } else if ("sheetId" in command) {
      sheetIds.add(command.sheetId);
    }
  }

  function pruneViewStates(): void {
    // Only deleted sheets can leave view state whose lifetime depends on history.
    if (!Array.from(viewStates.keys()).some((id) => !session.workbook.sheets.has(id))) return;
    const retainedSheetIds = new Set(session.workbook.sheets.keys());
    for (const entry of [...session.history.undoStack, ...session.history.redoStack]) {
      collectCommandSheetIds(entry.command, retainedSheetIds);
    }
    for (const sheetId of viewStates.keys()) {
      if (!retainedSheetIds.has(sheetId)) {
        viewStates.delete(sheetId);
      }
    }
  }

  function publishMutation(
    source: WorkspaceEvents["command:executed"]["source"],
    command: WorkbookCommand,
    operation = getWorkbookOperation(command),
    replaced?: WorkbookCommand,
  ): void {
    const overwrites =
      source === "execute" &&
      command.type === "setCellContents" &&
      calculation.shouldTargetCells(command.changes.length) &&
      numericOverwrites(session, command);
    if (overwrites) calculation.invalidateCells(overwrites);
    else calculation.invalidate();
    workbookVersion.value += 1;
    pruneViewStates();
    if (!options.events) return;
    const targets = new Set<string>();
    if (replaced) collectCommandSheetIds(replaced, targets);
    collectCommandSheetIds(command, targets);
    options.events.emit(
      "command:executed",
      Object.freeze({
        source,
        operation,
        sheetId: session.workbook.activeSheetId,
        activeSheetId: session.workbook.activeSheetId,
        targetSheetIds: Object.freeze([...targets]),
        generation: workbookGeneration.value,
        revision: workbookVersion.value,
      }),
    );
  }

  function canApplyVisuals(command: WorkbookCommand, replaced?: WorkbookCommand): boolean {
    try {
      // Read the current document on every admission, without proxying every
      // cell in a read-only scan. All writes still go through the reactive session.
      const workbook = toRaw(session.workbook);
      assertWorkbookShapeSupport(workbook);
      assertShapeCommandSupport(command);
      if (replaced) assertShapeCommandSupport(replaced);
      assertWorkbookPictureSupport(workbook);
      assertPictureCommandSupport(command, workbook);
      return true;
    } catch (error) {
      if (error instanceof UnsupportedShapeFrameDocumentError) {
        showWorkspaceStatus({ key: "persistence.unsupportedShapes" });
      } else if (error instanceof UnsupportedPicturePaintError) {
        showWorkspaceStatus({ key: "picture.groupReflectionUnsupported" });
      } else {
        throw error;
      }
      return false;
    }
  }

  function execute(
    command: WorkbookCommand,
    operation?: WorkbookOperation,
    executeOptions: { allowDuplicateEntry?: boolean; suppressRepeat?: boolean } = {},
  ): boolean {
    let changed: boolean;
    try {
      if (!canApplyVisuals(command)) return false;
      if (
        !(
          executeOptions.allowDuplicateEntry &&
          command.type === "setCellContents" &&
          command.changes.length === 1
        )
      )
        assertDuplicateEntriesAreAllowed(command);
      calculation.prepareMutation(
        command.type === "setWorkbookCalculation" ? command.calculation.mode : undefined,
      );
      changed = executeWorkbookCommand(session, command, operation);
    } catch (error) {
      if (
        error instanceof WorkbookDomainError &&
        (error.data.code === "sheet_protected" ||
          error.data.code === "workbook_protected" ||
          error.data.code === "pivot_result_protected")
      ) {
        showWorkspaceStatus({
          key:
            error.data.code === "pivot_result_protected"
              ? "pivot.resultProtected"
              : error.data.code === "workbook_protected"
                ? "review.workbookProtected"
                : "review.cellsProtected",
        });
        return false;
      }
      throw error;
    }
    if (changed) {
      if (executeOptions.suppressRepeat) {
        lastRepeatableAction = undefined;
      } else if (repeatableCommandTypes.has(command.type)) {
        lastRepeatableAction = { command, operation };
      }
      publishMutation("execute", command, operation);
    }
    return changed;
  }

  function executeReplaceableCommand(
    command: WorkbookCommand,
    token?: ReplaceableWorkbookCommandToken,
  ) {
    const previous = session.history.undoStack.at(-1);
    const replaced =
      token && previous?.replacementToken === token.id ? previous.command : undefined;
    if (!canApplyVisuals(command, replaced)) return { changed: false, accepted: false };
    assertDuplicateEntriesAreAllowed(command);
    calculation.prepareMutation();
    const result = executeReplaceableWorkbookCommand(session, token, command);
    if (result.changed) publishMutation("replaceable", command, undefined, replaced);
    return result;
  }

  const repeatableCommandTypes = new Set<WorkbookCommand["type"]>([
    "applyCellStyle",
    "applyCellBorders",
    "applyCellFormat",
    "adjustCellNumberFormatDecimals",
    "adjustCellIndent",
    "insertSheetAxis",
    "deleteSheetAxis",
    "setCellContents",
  ]);
  function assertDuplicateEntriesAreAllowed(command: WorkbookCommand): void {
    const changes =
      command.type === "setCellContents"
        ? command.changes
        : command.type === "convertFloatingImageToCell"
          ? (() => {
              const sheet = session.workbook.sheets.get(command.sheetId);
              const plan = sheet
                ? planFloatingPictureToCell(sheet, command.id, command.path)
                : null;
              return plan
                ? [
                    {
                      sheetId: command.sheetId,
                      address: plan.address,
                      content: { kind: "image" as const, image: plan.image },
                    },
                  ]
                : [];
            })()
          : [];
    if (!changes.length) return;
    const result = validateDuplicateEntries(session.workbook, changes);
    if (!result.valid) {
      throw new WorkbookDomainError(
        {
          code: "invalid_command_payload",
          details: { field: "duplicate", sheetId: result.sheetId, ruleId: result.ruleId },
        },
        "A duplicate value is not allowed in this range.",
      );
    }
  }

  function clearWorkspaceStatus(): void {
    if (workspaceStatusTimer !== undefined) {
      clearTimeout(workspaceStatusTimer);
      workspaceStatusTimer = undefined;
    }
    workspaceStatus.value = undefined;
  }

  function showWorkspaceStatus(status: FeedbackState): void {
    clearWorkspaceStatus();
    workspaceStatus.value = status;
    workspaceStatusTimer = setTimeout(() => {
      workspaceStatus.value = undefined;
      workspaceStatusTimer = undefined;
    }, options.statusDuration ?? 2_800);
  }

  function executeFeature(
    createCommand: () => WorkbookCommand,
    operation: WorkbookOperation,
    failureKey: MessageKey,
  ): boolean {
    try {
      clearWorkspaceStatus();
      const changed = execute(createCommand(), operation);
      if (changed) clearWorkspaceStatus();
      return changed;
    } catch {
      showWorkspaceStatus({ key: failureKey });
      return false;
    }
  }

  function commitCell(payload: CellEditCommit): boolean {
    const sheetId = payload.sheetId ?? activeSheet.value.id;
    const sheet = session.workbook.sheets.get(sheetId);
    if (!sheet || !canEditCell(sheet, payload.address)) return false;
    try {
      const accepted = validationInput.commit(
        {
          sheetId,
          address: payload.address,
          ...(payload.inputOrigin === "paste" ? {} : { inputIntent: "manual" as const }),
          content: applyInputFontRuns(
            payload.input,
            payload.inputFontRuns,
            parseCellContent(payload.input, {
              asText: isTextCellNumberFormat(getCellStyle(sheet, payload.address)?.numberFormat),
            }) ?? null,
          ),
        },
        { confirmPendingWarning: payload.confirmPendingWarning },
      );
      if (accepted) clearWorkspaceStatus();
      return accepted;
    } catch {
      showWorkspaceStatus({ key: "workspace.cellEditUnavailable" });
      return false;
    }
  }

  function commitCellValue(payload: {
    address: CellAddress;
    value: string | number | boolean;
    sheetId?: string;
  }): boolean {
    return validationInput.commit({
      sheetId: payload.sheetId ?? activeSheet.value.id,
      address: payload.address,
      content: { kind: "literal", value: payload.value },
    });
  }

  function acceptValidationInput(): boolean {
    try {
      return validationInput.accept();
    } catch {
      showWorkspaceStatus({ key: "workspace.cellEditUnavailable" });
      return false;
    }
  }

  function setCellImage(payload: CellImage & { sheetId: string; address: CellAddress }): boolean {
    const { sheetId, address, ...image } = payload;
    return execute(
      createSetCellContentCommand(sheetId, address, {
        kind: "image",
        image: normalizeCellImage(image),
      }),
      "cells.edit",
    );
  }

  function setFloatingImage(image: FloatingImage, sheetId = activeSheet.value.id): boolean {
    return execute(createSetFloatingImageCommand(sheetId, image));
  }

  function deleteFloatingImage(id: string): void {
    execute(createDeleteFloatingImageCommand(activeSheet.value.id, id));
  }

  function convertFloatingImageToCell(
    id: string,
    options?: Omit<ConvertFloatingImageToCellCommand, "type" | "id">,
  ): boolean {
    try {
      const changed = execute(
        createConvertFloatingImageToCellCommand(
          options?.sheetId ?? activeSheet.value.id,
          id,
          options,
        ),
      );
      if (changed) showWorkspaceStatus({ key: "image.converted" });
      return changed;
    } catch {
      showWorkspaceStatus({ key: "image.convertFailed" });
      return false;
    }
  }

  function convertCellImageToFloating(payload: {
    sheetId: string;
    address: CellAddress;
    imageId: string;
    size: { width: number; height: number };
  }): boolean {
    return execute(
      createConvertCellImageToFloatingCommand(
        payload.sheetId,
        payload.address,
        payload.imageId,
        payload.size,
      ),
    );
  }

  function pasteCells(payload: GridPastePayload): GridPasteResult {
    if (
      !canEditRange(activeSheet.value, payload.plan.range) ||
      (activeSheet.value.properties.protected &&
        (payload.kind === "formats" || (payload.kind === "all" && payload.moveSource)))
    )
      return { ok: false, reason: "pasteRejected" };
    try {
      clearWorkspaceStatus();
      const changed = execute(
        createGridPasteCommand(activeSheet.value, payload, activeSheetEvaluator.value),
        payload.kind === "all" && payload.moveSource ? "cells.move" : "cells.paste",
      );
      if (!changed && workspaceStatus.value?.key === "pivot.resultProtected")
        return { ok: false, reason: "pasteRejected" };
      clearWorkspaceStatus();
      return { ok: true };
    } catch (error) {
      if (isDuplicateEntryError(error)) {
        showWorkspaceStatus({ key: "dataTools.duplicates.duplicateRejected" });
      }
      return {
        ok: false,
        reason: error instanceof GridPasteError ? error.reason : "pasteRejected",
      };
    }
  }

  function showClipboardFeedback(feedback: GridClipboardFeedback): void {
    if (
      feedback === "pasteRejected" &&
      (workspaceStatus.value?.key === "dataTools.duplicates.duplicateRejected" ||
        workspaceStatus.value?.key === "pivot.resultProtected")
    )
      return;
    showWorkspaceStatus({ key: `clipboard.${feedback}` });
  }

  function isDuplicateEntryError(error: unknown): boolean {
    return (
      error instanceof WorkbookDomainError &&
      error.data.code === "invalid_command_payload" &&
      error.data.details?.field === "duplicate"
    );
  }

  function clearCells(range: CellRange): void {
    execute(createClearCellRangeCommand(activeSheet.value.id, range), "cells.clear");
  }

  function autoSum(): void {
    const target = activeAddress.value;
    const evaluator = activeSheetEvaluator.value;
    const formula = createAutoSumFormula(target, evaluator.getComputedValue);
    if (!formula) {
      showWorkspaceStatus({ key: "workspace.autoSumUnavailable" });
      return;
    }
    if (
      execute(
        createSetCellContentCommand(activeSheet.value.id, target, {
          kind: "formula",
          formula: { source: formula },
        }),
        "cells.edit",
      )
    ) {
      showWorkspaceStatus({
        key: "workspace.autoSumApplied",
        params: { formula },
      });
    }
  }

  const {
    mergeSelection,
    unmergeSelection,
    applyCellStyle,
    convertNumberType,
    applyCellBorders,
    captureCellFormatSelection,
    captureConditionalFormattingSelection,
    setConditionalFormats,
    setConditionalFormatsForSheets,
    clearConditionalFormats,
    applyCellFormat,
    updateBorderFormat,
    adjustNumberFormatDecimals,
    adjustIndent,
    activateFormatPainter,
    cancelFormatPainter,
    applyFormatPainterTarget,
  } = useWorkspaceControllerFormatting({
    getWorkbook: () => session.workbook,
    activeSheet,
    activeAddress,
    activeSelectionRange,
    activeSheetEvaluator,
    isFormattingSupported,
    mergeState,
    workbookGeneration,
    formatPainterSource,
    formatPainterSticky,
    locale,
    getCellFormatMergeState,
    execute,
    executeFeature,
    pasteCells,
    flushPendingGridEdit,
    clearGridClipboard: () => gridRef.value?.clearClipboard?.(),
    focusGrid: () => gridRef.value?.focusGrid(),
    showWorkspaceStatus,
    clearWorkspaceStatus,
  });

  const {
    resizeDimension,
    insertAxis,
    deleteAxis,
    moveAxis,
    selectSheet,
    updateSheetProperties,
    restoreSheet,
    addSheet,
    duplicateSheet,
    renameSheet,
    deleteSheet,
    moveSheet,
  } = useWorkspaceControllerSheets({
    session,
    activeSheet,
    sheets,
    workbookVersion,
    events: options.events,
    execute,
    executeFeature,
    cancelFormatPainter,
    showWorkspaceStatus,
    clearWorkspaceStatus,
  });

  function areViewSelectionsEqual(
    left: SheetGridViewState["selection"],
    right: SheetGridViewState["selection"],
  ): boolean {
    return (
      left.mode === right.mode &&
      left.active.row === right.active.row &&
      left.active.column === right.active.column &&
      left.anchor.row === right.anchor.row &&
      left.anchor.column === right.anchor.column &&
      left.focus.row === right.focus.row &&
      left.focus.column === right.focus.column
    );
  }

  function updateActiveSheetViewState(viewState: SheetGridViewState): void {
    const next = createSheetGridViewState(viewState);
    const sheetId = activeSheet.value.id;
    const current = viewStates.get(sheetId);
    if (!current) {
      viewStates.set(sheetId, next);
      return;
    }

    if (!areViewSelectionsEqual(current.selection, next.selection)) {
      current.selection = next.selection;
    }
    if (current.scrollPosition.x !== next.scrollPosition.x) {
      current.scrollPosition.x = next.scrollPosition.x;
    }
    if (current.scrollPosition.y !== next.scrollPosition.y) {
      current.scrollPosition.y = next.scrollPosition.y;
    }
    if (current.gridExtent.rowCount !== next.gridExtent.rowCount) {
      current.gridExtent.rowCount = next.gridExtent.rowCount;
    }
    if (current.gridExtent.columnCount !== next.gridExtent.columnCount) {
      current.gridExtent.columnCount = next.gridExtent.columnCount;
    }
  }

  function replaceWorkbook(workbook: Workbook): void {
    assertWorkbookShapeSupport(workbook);
    assertWorkbookPictureSupport(workbook);
    gridRef.value?.clearClipboard?.();
    session.workbook = workbook;
    calculation = createWorkbookCalculationSession(toRaw(session.workbook));
    session.history = createWorkbookHistory(session.history.maxEntries);
    viewStates.clear();
    workbookFind.reset();
    formatPainterSource.value = undefined;
    formatPainterSticky.value = false;
    lastRepeatableAction = undefined;
    clearWorkspaceStatus();
    workbookGeneration.value += 1;
    workbookVersion.value += 1;
    options.events?.emit("workbook:replaced", { generation: workbookGeneration.value });
  }

  function flushPendingGridEdit(): boolean {
    return gridRef.value?.flushPendingEdit?.() ?? true;
  }

  function hasPendingGridEdit(): boolean {
    return gridRef.value?.hasPendingEdit?.() ?? false;
  }

  function focusCellEditor(): void {
    gridRef.value?.focusGrid();
  }

  function handleFormulaReferenceKeydown(event: KeyboardEvent): boolean {
    return gridRef.value?.handleReferenceKeydown?.(event) ?? false;
  }

  function navigateToAddress(input: string): void {
    const trimmed = input.trim();
    const resolved =
      resolveRangeReference(session.workbook, trimmed, activeSheet.value.id) ??
      (() => {
        const parsed = parseCellAddress(trimmed);
        return parsed
          ? { sheetId: activeSheet.value.id, range: { start: parsed, end: parsed } }
          : undefined;
      })();
    if (!resolved) {
      showWorkspaceStatus({ key: "workspace.invalidAddress" });
      return;
    }
    clearWorkspaceStatus();
    const switchedSheet = resolved.sheetId !== activeSheet.value.id;
    if (switchedSheet) {
      selectSheet(resolved.sheetId);
    }
    gridRef.value?.selectFloatingImage?.(null);
    gridRef.value?.selectDrawing?.(null);
    const navigate = () => {
      const { start, end } = resolved.range;
      if (start.row === end.row && start.column === end.column) {
        gridRef.value?.navigateToCell(start);
      } else if (gridRef.value?.navigateToRange) {
        gridRef.value.navigateToRange(resolved.range);
      } else {
        gridRef.value?.navigateToCell(start);
      }
    };
    if (switchedSheet) {
      void nextTick(navigate);
    } else {
      navigate();
    }
  }

  function traverseFromFormulaBar(payload: {
    address: CellAddress;
    direction: "up" | "down" | "left" | "right";
    sheetId?: string;
  }): void {
    if (payload.sheetId && payload.sheetId !== activeSheet.value.id) return;
    const sheet = activeSheet.value;
    const delta = {
      rows: payload.direction === "up" ? -1 : payload.direction === "down" ? 1 : 0,
      columns: payload.direction === "left" ? -1 : payload.direction === "right" ? 1 : 0,
    };
    const nextSelection = moveCellSelection(
      createCellSelection(payload.address),
      delta,
      {
        rowCount: MAX_SHEET_ROWS,
        columnCount: MAX_SHEET_COLUMNS,
      },
      false,
      sheet.mergedCells,
    );
    gridRef.value?.navigateToCell(nextSelection.active);
  }

  function fillSelectionRange(payload: {
    range: CellRange;
    input: string;
    asText?: boolean;
  }): void {
    const sheet = activeSheet.value;
    const startRow = Math.min(payload.range.start.row, payload.range.end.row);
    const endRow = Math.max(payload.range.start.row, payload.range.end.row);
    const startCol = Math.min(payload.range.start.column, payload.range.end.column);
    const endCol = Math.max(payload.range.start.column, payload.range.end.column);
    const textMode =
      payload.asText ||
      isTextCellNumberFormat(getCellStyle(sheet, activeAddress.value)?.numberFormat);
    const content = parseCellContent(payload.input, { asText: textMode });
    const changes: { sheetId: string; address: CellAddress; content: typeof content }[] = [];
    const seenMergedOrigins = new Set<string>();
    for (let row = startRow; row <= endRow; row++) {
      for (let column = startCol; column <= endCol; column++) {
        const address = { row, column };
        const origin = getMergedCellAnchor(sheet.mergedCells, address) ?? address;
        if (origin.row !== row || origin.column !== column) {
          const originKey = `${origin.row}:${origin.column}`;
          if (seenMergedOrigins.has(originKey)) continue;
          seenMergedOrigins.add(originKey);
          if (!canEditCell(sheet, origin)) continue;
          changes.push({ sheetId: sheet.id, address: origin, content });
          continue;
        }
        if (!canEditCell(sheet, address)) continue;
        changes.push({ sheetId: sheet.id, address, content });
      }
    }
    if (changes.length > 0) {
      execute(createBatchSetCellContentsCommand(changes), "cells.edit");
    }
  }

  function moveSelectionRange(payload: {
    source: CellRange;
    target: CellRange;
    copy: boolean;
  }): void {
    const sheet = activeSheet.value;
    if (
      !canEditRange(sheet, payload.target) ||
      (!payload.copy && !canEditRange(sheet, payload.source))
    )
      return;
    if (!payload.copy) {
      execute(
        createMoveCellRangeCommand(sheet.id, payload.source, payload.target.start),
        "cells.move",
      );
      return;
    }
    const startRow = Math.min(payload.source.start.row, payload.source.end.row);
    const endRow = Math.max(payload.source.start.row, payload.source.end.row);
    const startCol = Math.min(payload.source.start.column, payload.source.end.column);
    const endCol = Math.max(payload.source.start.column, payload.source.end.column);
    const contents = [];
    const styles = [];
    const namedStyles = [];
    const hyperlinks = [];
    const notes = [];
    const sparklines = [];
    for (let row = startRow; row <= endRow; row++) {
      const contentRow = [];
      const styleRow = [];
      const namedStyleRow = [];
      const hyperlinkRow = [];
      const noteRow = [];
      const sparklineRow = [];
      for (let column = startCol; column <= endCol; column++) {
        const addr = { row, column };
        contentRow.push(getCellContent(sheet, addr));
        styleRow.push(getCellStyle(sheet, addr) ?? null);
        namedStyleRow.push(getCellNamedStyle(sheet, addr) ?? null);
        hyperlinkRow.push(getCellHyperlink(sheet, addr) ?? null);
        noteRow.push(getCellNote(sheet, addr) ?? null);
        sparklineRow.push(getCellSparkline(sheet, addr) ?? null);
      }
      contents.push(contentRow);
      styles.push(styleRow);
      namedStyles.push(namedStyleRow);
      hyperlinks.push(hyperlinkRow);
      notes.push(noteRow);
      sparklines.push(sparklineRow);
    }
    execute(
      createPasteCellContentsCommand(sheet.id, payload.target.start, contents, {
        styles,
        namedStyles,
        hyperlinks,
        notes,
        sparklines,
      }),
      "cells.paste",
    );
  }

  function toggleSelectionStyle(style: "bold" | "italic" | "underline" | "strikethrough"): void {
    const active = activeSelectionStyle.value[style] === "on";
    applyCellStyle({ [style]: !active });
  }

  function switchVisibleSheet(direction: -1 | 1): void {
    const visible = sheets.value.filter((sheet) => !sheet.properties.hidden);
    if (visible.length <= 1) return;
    const index = visible.findIndex((sheet) => sheet.id === activeSheet.value.id);
    if (index < 0) return;
    const next = visible[(index + direction + visible.length) % visible.length]!;
    selectSheet(next.id);
  }

  function repeatLastAction(): void {
    const last = lastRepeatableAction;
    if (!last) return;
    const sheetId = activeSheet.value.id;
    const range = activeSelectionRange.value;
    const address = activeAddress.value;
    switch (last.command.type) {
      case "applyCellStyle":
        execute(createApplyCellStyleCommand(sheetId, range, last.command.patch), "format.cells");
        break;
      case "applyCellBorders":
        execute(
          createApplyCellBordersCommand(sheetId, range, last.command.action),
          "format.borders",
        );
        break;
      case "applyCellFormat":
        execute(createApplyCellFormatCommand(sheetId, range, last.command.change), "format.cells");
        break;
      case "adjustCellNumberFormatDecimals":
        execute(
          createAdjustCellNumberFormatDecimalsCommand(sheetId, range, last.command.delta),
          "format.cells",
        );
        break;
      case "adjustCellIndent":
        execute(createAdjustCellIndentCommand(sheetId, range, last.command.delta), "format.cells");
        break;
      case "insertSheetAxis":
        execute(
          createInsertSheetAxisCommand(
            sheetId,
            last.command.axis,
            last.command.axis === "row" ? address.row : address.column,
            last.command.count,
          ),
          "structure.insert",
        );
        break;
      case "deleteSheetAxis":
        execute(
          createDeleteSheetAxisCommand(
            sheetId,
            last.command.axis,
            last.command.axis === "row" ? address.row : address.column,
            last.command.count,
          ),
          "structure.delete",
        );
        break;
      case "setCellContents":
        if (last.command.changes.length === 1 && canEditCell(activeSheet.value, address)) {
          execute(
            createSetCellContentCommand(sheetId, address, last.command.changes[0]!.content),
            "cells.edit",
          );
        }
        break;
    }
  }

  const workbookFind = useWorkbookFindController({
    getWorkbook: () => session.workbook,
    getRevision: () => [workbookVersion.value, calculationVersion.value],
    getAddress: () => activeAddress.value,
    getEvaluator: (sheetId) => calculation.getEvaluator(sheetId),
    applyReplacements: (changes, replacementFormat) => {
      const changesWithFormat = changes.map((change) => {
        if (!replacementFormat) return change;
        const sheet = session.workbook.sheets.get(change.sheetId);
        const patch = Object.fromEntries(
          replacementFormat.keys.map((key) => [key, replacementFormat.style[key] ?? null]),
        ) as CellStylePatch;
        return {
          ...change,
          style: sheet ? mergeCellStyle(getCellStyle(sheet, change.address), patch) : null,
        };
      });
      for (const change of changesWithFormat) {
        const sheet = session.workbook.sheets.get(change.sheetId);
        if (!sheet || !canEditCell(sheet, change.address)) return false;
        const rule = getCellDataValidation(sheet, change.address);
        if (
          rule &&
          rule.showError !== false &&
          !validateCellContentDataValidation(rule, change.content, {
            workbook: session.workbook,
            sheet,
            address: change.address,
          }).valid
        )
          return false;
      }
      return execute(
        createBatchSetCellContentsCommand(changesWithFormat, {
          reconcileBorders: Boolean(
            replacementFormat?.keys.some((key) => key.startsWith("border")),
          ),
        }),
        "cells.edit",
      );
    },
    navigate: (result) => {
      if (result.sheetId === activeSheet.value.id) {
        gridRef.value?.navigateToCell(result.address);
        return;
      }
      selectSheet(result.sheetId);
      const generation = workbookGeneration.value;
      void nextTick(() => {
        if (generation === workbookGeneration.value && activeSheet.value.id === result.sheetId)
          gridRef.value?.navigateToCell(result.address);
      });
    },
    feedback: (feedback) => (feedback ? showWorkspaceStatus(feedback) : clearWorkspaceStatus()),
  });
  const searchQuery = workbookFind.query;
  const workbookGoTo = useWorkbookGoToController({
    getWorkbook: () => session.workbook,
    getRevision: () => [workbookVersion.value, calculationVersion.value],
    getSelection: () => activeSelectionRange.value,
    getAddress: () => activeAddress.value,
    getEvaluator: (sheetId) => calculation.getEvaluator(sheetId),
    navigate: (sheetId, target) => {
      const navigate = () => {
        if (gridRef.value?.navigateToRange) gridRef.value.navigateToRange(target.range);
        else gridRef.value?.navigateToCell(target.range.start);
        if (target.imageId) gridRef.value?.selectFloatingImage?.(target.imageId);
      };
      if (sheetId === activeSheet.value.id) navigate();
      else {
        selectSheet(sheetId);
        const generation = workbookGeneration.value;
        void nextTick(() => {
          if (generation === workbookGeneration.value && sheetId === activeSheet.value.id)
            navigate();
        });
      }
    },
  });
  const updateSearchQuery = workbookFind.updateQuery;
  const findCell = workbookFind.find;

  function canApplyShapeHistoryCommand(command: WorkbookCommand | undefined): boolean {
    try {
      assertWorkbookShapeSupport(session.workbook);
      if (command) assertShapeCommandSupport(command);
      return true;
    } catch (error) {
      if (!(error instanceof UnsupportedShapeFrameDocumentError)) throw error;
      showWorkspaceStatus({ key: "persistence.unsupportedShapes" });
      return false;
    }
  }

  function applyHistory(source: "undo" | "redo"): boolean {
    const undoing = source === "undo";
    const { undoStack, redoStack } = session.history;
    const entry = (undoing ? undoStack : redoStack).at(-1);
    if (!entry || !canApplyShapeHistoryCommand(entry.command)) return false;
    const { command } = entry;
    calculation.prepareMutation(
      command.type === "setWorkbookCalculation" ? command.calculation.mode : undefined,
    );
    const changed = undoing ? undoWorkbookCommand(session) : redoWorkbookCommand(session);
    if (changed) {
      // Core can skip stale history entries before transferring the actual edit.
      const applied = (undoing ? redoStack : undoStack).at(-1) ?? entry;
      publishMutation(source, applied.command, applied.operation);
    }
    return changed;
  }

  const undo = () => applyHistory("undo");
  const redo = () => applyHistory("redo");

  function setGridNavigator(navigator: Element | ComponentPublicInstance | null): void {
    gridRef.value =
      navigator && "navigateToCell" in navigator && "focusGrid" in navigator
        ? (navigator as unknown as SheetGridNavigator)
        : undefined;
  }

  function scrollGridHorizontally(position: number, allowExpansion = false): void {
    gridRef.value?.scrollHorizontally?.(position, allowExpansion);
  }

  function fitSelectionToViewport(): void {
    gridRef.value?.fitSelectionToViewport?.();
  }

  function setSelectionDragging(dragging: boolean): void {
    selectionDragging.value = dragging;
  }

  onScopeDispose(clearWorkspaceStatus);

  return {
    session,
    executeCommand: (command: WorkbookCommand, operation?: WorkbookOperation) =>
      execute(command, operation),
    // A numeric result must not become an F4 paste action on an unrelated cell.
    applyExtensionEdit: (command: SetCellContentsCommand) =>
      execute(command, "cells.edit", { suppressRepeat: true }),
    executeReplaceableCommand,
    recalculate: () => {
      calculation.recalculate();
      calculationVersion.value += 1;
      options.events?.emit(
        "calculation:recalculated",
        Object.freeze({
          generation: workbookGeneration.value,
          revision: workbookVersion.value,
          calculationRevision: calculationVersion.value,
        }),
      );
    },
    workbookRevision: readonly(workbookVersion),
    workbookGeneration: readonly(workbookGeneration),
    replaceWorkbook,
    flushPendingGridEdit,
    hasPendingGridEdit,
    focusCellEditor,
    handleFormulaReferenceKeydown,
    viewStates,
    searchQuery,
    workbookFind,
    workbookGoTo,
    t,
    activeSheet,
    sheets,
    activeSheetViewState,
    activeAddress,
    activeAddressLabel,
    activeCellInput,
    activeSheetEvaluator,
    activeSelectionRange,
    activeSelectionMode,
    selectionDragging: readonly(selectionDragging),
    setSelectionDragging,
    isFormattingSupported,
    activeSelectionStyle,
    activeSelectionSummary,
    dataToolState,
    activeValidationInfo,
    validationFeedback: validationInput.feedback,
    acceptValidationInput,
    dismissValidationInput: validationInput.dismiss,
    mergeState,
    workspaceStatusText,
    formatPainterActive,
    formatPainterSticky,
    commitCell,
    commitCellValue,
    setCellImage,
    setFloatingImage,
    deleteFloatingImage,
    convertFloatingImageToCell,
    convertCellImageToFloating,
    pasteCells,
    showClipboardFeedback,
    clearCells,
    autoSum,
    sortSelection,
    applyFilter,
    clearFilter,
    freeze,
    unfreeze,
    setFreezePanes,
    mergeSelection,
    unmergeSelection,
    applyCellStyle,
    convertNumberType,
    applyCellBorders,
    captureCellFormatSelection,
    captureConditionalFormattingSelection,
    setConditionalFormats,
    setConditionalFormatsForSheets,
    clearConditionalFormats,
    applyCellFormat,
    updateBorderFormat,
    adjustNumberFormatDecimals,
    adjustIndent,
    activateFormatPainter,
    applyFormatPainterTarget,
    cancelFormatPainter,
    resizeDimension,
    insertAxis,
    deleteAxis,
    moveAxis,
    selectSheet,
    updateSheetProperties,
    restoreSheet,
    addSheet,
    duplicateSheet,
    renameSheet,
    deleteSheet,
    moveSheet,
    updateActiveSheetViewState,
    navigateToAddress,
    traverseFromFormulaBar,
    fillSelectionRange,
    moveSelectionRange,
    toggleSelectionStyle,
    switchVisibleSheet,
    repeatLastAction,
    updateSearchQuery,
    findCell,
    undo,
    redo,
    setGridNavigator,
    fillSelection: (direction: FillDirection) => gridRef.value?.fillSelection?.(direction) ?? false,
    clearGridClipboard: () => gridRef.value?.clearClipboard?.(),
    fitSelectionToViewport,
    scrollGridHorizontally,
  };
}
