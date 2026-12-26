import {
  applySheetDefaultsToSheet,
  applySheetDefaultsToWorkbook,
  SHEET_DEFAULTS_PRESETS,
  useSheetDefaults,
  type SheetDefaultsPresetId,
} from "../../shared/workbook/sheet-defaults";
import { assertWorkbookShapeSupport } from "../../modules/sheet-drawings/shape-document-support";
import { assertWorkbookPictureSupport } from "../../modules/sheet-images/picture-document-support";
import { normalizeCellImage, type CellImage } from "@sheetcraft/core/cell-picture-frame";
import type { ConvertFloatingImageToCellCommand } from "@sheetcraft/core/commands";
import { canEditCell, canEditRange } from "@sheetcraft/core";
import type { FillDirection } from "@sheetcraft/sheet-engine/fill-selection";
import {
  computed,
  markRaw,
  nextTick,
  onScopeDispose,
  reactive,
  readonly,
  ref,
  shallowReactive,
  shallowRef,
  toRaw,
  type ComponentPublicInstance,
} from "vue";
import {
  createBatchCommandsCommand,
  createBatchSetCellContentsCommand,
  createFillSelectionContentCommand,
  DataFillError,
  createClearCellRangeCommand,
  createDeleteCellsCommand,
  createInsertCellsCommand,
  createMoveCellRangeCommand,
  createPasteCellContentsCommand,
  createSetCellContentCommand,
  createSetFloatingImageCommand,
  createDeleteFloatingImageCommand,
  createConvertFloatingImageToCellCommand,
  createConvertCellImageToFloatingCommand,
  type SetCellContentsCommand,
  type WorkbookCommand,
  type WorkbookOperation,
} from "@sheetcraft/core/commands";
import { formatCellAddress, parseCellAddress } from "@sheetcraft/core/coordinates";
import {
  createWorkbookSession,
  createWorkbookHistory,
  type WorkbookSession,
} from "@sheetcraft/core/history";
import { formatCellContentForInput, parseCellContent } from "@sheetcraft/core/input";
import { calendarDateFormat, isTextCellNumberFormat } from "@sheetcraft/core/number-format";
import type { CellEditCommit } from "../../shared/cell-editing/useCellEditSession";
import { applyInputFontRuns } from "../../shared/cell-editing/input-font-runs";
import { createAutoSumFormula } from "@sheetcraft/core/formula";
import {
  getCellDataValidation,
  resolveDataValidationListValues,
  validateCellContentDataValidation,
} from "@sheetcraft/core/data-validation";
import { WorkbookDomainError } from "@sheetcraft/core/errors";
import type { IdFactory } from "@sheetcraft/core/runtime";
import { useWorkbookFindController } from "../../modules/workbook/composables/useWorkbookFindController";
import { useWorkbookGoToController } from "../../modules/workbook/composables/useWorkbookGoToController";
import { getSelectionSummary } from "@sheetcraft/core/selection-summary";
import { mergeCellStyle, type CellStylePatch } from "@sheetcraft/core/style";
import {
  getMultiRangeSelectionCellStyleState,
  isCellStyleRangeSupported,
} from "@sheetcraft/core/style-state";
import {
  getCellStyle,
  getEffectiveCellStyle,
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
import { resolveRangeReference } from "../../shared/range-reference/formatRangeReference";
import {
  areCellAddressesEqual,
  createCellSelection,
  getSelectionMode,
  getSelectionRange,
  getSelectionRanges,
  isSingleLogicalCellSelection,
  moveCellSelection,
  type SelectionMode,
} from "@sheetcraft/sheet-engine/selection";
import {
  createSheetGridViewState,
  type SheetGridViewState,
} from "@sheetcraft/sheet-engine/view-state";
import type { GridPastePayload, GridPasteResult } from "../../modules/sheet-grid/useGridClipboard";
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
import { useWorkspaceCommands } from "./useWorkspaceCommands";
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
  navigateToRanges?(ranges: readonly CellRange[], active?: CellAddress): void;
  toggleSplit?(): void;
  clearSplit?(): void;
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

export function useSpreadsheetWorkspaceController(
  options: SpreadsheetWorkspaceControllerOptions = {},
) {
  const { t, locale } = useAppI18n();
  const idFactory = options.idFactory ?? createBrowserIdFactory();
  const initialSession = createWorkbookSession({ idFactory });
  applySheetDefaultsToWorkbook(initialSession.workbook);
  initialSession.workbook = markRaw(initialSession.workbook);
  const session = shallowReactive(initialSession) as WorkbookSession;
  const viewStates = reactive(new Map<string, SheetGridViewState>());
  const gridRef = shallowRef<SheetGridNavigator>();
  const {
    workbookVersion,
    structureRevision,
    calculationVersion,
    workbookGeneration,
    historyRevision,
    getSheetMutationDelta,
    execute,
    executeReplaceableCommand,
    undo,
    redo,
    recalculate,
    getEvaluator,
    repeatLastAction,
    onWorkbookReplaced,
  } = useWorkspaceCommands({ session, viewStates, events: options.events, showWorkspaceStatus });
  const canUndo = computed(() => {
    void historyRevision.value;
    return session.history.undoStack.length > 0;
  });
  const canRedo = computed(() => {
    void historyRevision.value;
    return session.history.redoStack.length > 0;
  });
  const selectionDragging = ref(false);
  const formatPainterSource = ref<FormatPainterSource>();
  const formatPainterSticky = ref(false);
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
  const activeCellInput = computed(() => {
    void workbookVersion.value;
    const format = getEffectiveCellStyle(activeSheet.value, activeAddress.value)?.numberFormat;
    return formatCellContentForInput(getCellContent(activeSheet.value, activeAddress.value), {
      calendarDateSystem: format ? session.workbook.dateSystem : undefined,
      numberFormat: format,
    });
  });
  const activeSheetEvaluator = computed(() => {
    void workbookVersion.value;
    void calculationVersion.value;
    return getEvaluator(activeSheet.value.id);
  });
  const activeSelectionRange = computed<CellRange>(() => {
    const selection = activeSheetViewState.value?.selection;
    return selection
      ? getSelectionRange(selection)
      : { start: { ...activeAddress.value }, end: { ...activeAddress.value } };
  });
  const activeSelectionRanges = computed<CellRange[]>(() => {
    const selection = activeSheetViewState.value?.selection;
    return selection
      ? getSelectionRanges(selection)
      : [{ start: { ...activeAddress.value }, end: { ...activeAddress.value } }];
  });
  const activeSelectionMode = computed<SelectionMode>(() =>
    activeSheetViewState.value ? getSelectionMode(activeSheetViewState.value.selection) : "cells",
  );
  const toolbarSelection = useDeferredSelectionSnapshot({
    activeAddress,
    isDragging: selectionDragging,
    range: activeSelectionRange,
    ranges: activeSelectionRanges,
    selectionMode: activeSelectionMode,
  });
  const isFormattingSupported = computed(() =>
    activeSelectionRanges.value.every((range) => isCellStyleRangeSupported(range)),
  );
  const activeSelectionStyle = computed(() => {
    void workbookVersion.value;
    const snapshot = toolbarSelection.value;
    const ranges = snapshot.ranges?.length ? snapshot.ranges : [snapshot.range];
    return getMultiRangeSelectionCellStyleState(activeSheet.value, ranges);
  });
  const activeSelectionSummary = computed(() => {
    void workbookVersion.value;
    const snapshot = toolbarSelection.value;
    const target = snapshot.ranges && snapshot.ranges.length > 1 ? snapshot.ranges : snapshot.range;
    return getSelectionSummary(activeSheet.value, target, activeSheetEvaluator.value);
  });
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
      const format = getCellStyle(sheet, payload.address)?.numberFormat;
      const calendarDateSystem = format ? session.workbook.dateSystem : undefined;
      const existing = calendarDateSystem ? getCellContent(sheet, payload.address) : undefined;
      // The editor hides fractional noise beyond milliseconds. A no-op keeps the original serial.
      const preservesDateValue =
        existing?.kind === "literal" &&
        typeof existing.value === "number" &&
        calendarDateFormat(format, existing.value) !== undefined &&
        payload.inputOrigin !== "paste" &&
        payload.input ===
          formatCellContentForInput(existing, { calendarDateSystem, numberFormat: format });
      const content = applyInputFontRuns(
        payload.input,
        payload.inputFontRuns,
        preservesDateValue
          ? existing
          : parseCellContent(payload.input, {
              asText: isTextCellNumberFormat(format),
              calendarDateSystem:
                payload.inputOrigin === "paste" || payload.inputFontRuns?.length
                  ? undefined
                  : calendarDateSystem,
              numberFormat: format,
            }),
      );
      const view = activeSheetViewState.value;
      if (
        payload.fillSelection &&
        view &&
        sheetId === activeSheet.value.id &&
        areCellAddressesEqual(payload.address, view.selection.active) &&
        !isSingleLogicalCellSelection(view.selection, sheet.mergedCells)
      ) {
        const range = getSelectionRange(view.selection, view.gridExtent);
        const command = createFillSelectionContentCommand(
          toRaw(session.workbook),
          sheetId,
          range,
          content,
        );
        if (!execute(command, "cells.edit", { acceptUnchanged: true })) return false;
        clearWorkspaceStatus();
        validationInput.dismiss();
        return true;
      }
      const accepted = validationInput.commit(
        {
          sheetId,
          address: payload.address,
          ...(payload.inputOrigin === "paste" ? {} : { inputIntent: "manual" as const }),
          content,
        },
        { confirmPendingWarning: payload.confirmPendingWarning },
      );
      if (accepted) clearWorkspaceStatus();
      return accepted;
    } catch (error) {
      if (error instanceof DataFillError)
        showWorkspaceStatus({ key: `dataTools.fill.errors.${error.reason}` });
      else if (isDuplicateEntryError(error))
        showWorkspaceStatus({ key: "dataTools.duplicates.duplicateRejected" });
      else showWorkspaceStatus({ key: "workspace.cellEditUnavailable" });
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
        return { ok: false, reason: "pivotResultProtected" };
      clearWorkspaceStatus();
      return { ok: true };
    } catch (error) {
      if (isDuplicateEntryError(error)) {
        showWorkspaceStatus({ key: "dataTools.duplicates.duplicateRejected" });
        return { ok: false, reason: "duplicate" };
      }
      return {
        ok: false,
        reason: error instanceof GridPasteError ? error.reason : "pasteRejected",
      };
    }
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

  function clearSelections(ranges: readonly CellRange[]): void {
    if (ranges.length <= 1) {
      clearCells(ranges[0] ?? activeSelectionRange.value);
      return;
    }
    const sheetId = activeSheet.value.id;
    execute(
      createBatchCommandsCommand(
        ranges.map((range) => createClearCellRangeCommand(sheetId, range)),
      ),
      "cells.clear",
    );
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
    activeSelectionRanges,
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
    setDimensionSizes,
    insertAxis,
    deleteAxis,
    moveAxis,
    groupedSheetIds,
    sheetGroupAnchorId,
    isGrouped,
    selectSheet,
    selectSheetGroup,
    selectAllVisibleSheets,
    ungroupSheets,
    hideGroupedSheets,
    deleteGroupedSheets,
    colorGroupedSheets,
    unhideSelectedSheets,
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
    if (
      left.mode !== right.mode ||
      left.active.row !== right.active.row ||
      left.active.column !== right.active.column ||
      left.anchor.row !== right.anchor.row ||
      left.anchor.column !== right.anchor.column ||
      left.focus.row !== right.focus.row ||
      left.focus.column !== right.focus.column
    ) {
      return false;
    }
    const leftAdditional = left.additionalRanges ?? [];
    const rightAdditional = right.additionalRanges ?? [];
    if (leftAdditional.length !== rightAdditional.length) {
      return false;
    }
    return leftAdditional.every((range, index) => {
      const other = rightAdditional[index]!;
      return (
        range.start.row === other.start.row &&
        range.start.column === other.start.column &&
        range.end.row === other.end.row &&
        range.end.column === other.end.column
      );
    });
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
    session.workbook = markRaw(workbook);
    session.history = createWorkbookHistory(session.history.maxEntries);
    viewStates.clear();
    workbookFind.reset();
    formatPainterSource.value = undefined;
    formatPainterSticky.value = false;
    clearWorkspaceStatus();
    onWorkbookReplaced();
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

  const { config: sheetDefaultsConfig, setPreset: setSheetDefaultsPresetRaw } = useSheetDefaults();
  const sheetDefaultsPreset = computed<SheetDefaultsPresetId>(
    () => sheetDefaultsConfig.value.preset,
  );

  function setSheetDefaultsPreset(preset: SheetDefaultsPresetId): void {
    const previous = sheetDefaultsConfig.value;
    const next = setSheetDefaultsPresetRaw(preset);
    const sheet = activeSheet.value;
    const matchesPreviousDefault =
      (sheet.defaultRowHeight === undefined ||
        sheet.defaultRowHeight === previous.defaultRowHeight) &&
      (sheet.defaultColumnWidth === undefined ||
        sheet.defaultColumnWidth === previous.defaultColumnWidth);
    const isBlank =
      sheet.cells.size === 0 && sheet.rowHeights.size === 0 && sheet.columnWidths.size === 0;
    if (isBlank || matchesPreviousDefault) {
      applySheetDefaultsToSheet(sheet, next);
      workbookVersion.value += 1;
      structureRevision.value += 1;
    }
    // Keep non-active untouched sheets synced to the preset as well.
    for (const candidate of session.workbook.sheets.values()) {
      if (candidate.id === sheet.id) continue;
      if (
        candidate.cells.size === 0 &&
        candidate.rowHeights.size === 0 &&
        candidate.columnWidths.size === 0 &&
        (candidate.defaultRowHeight === undefined ||
          candidate.defaultRowHeight === previous.defaultRowHeight ||
          candidate.defaultRowHeight === SHEET_DEFAULTS_PRESETS.wps.defaultRowHeight)
      ) {
        applySheetDefaultsToSheet(candidate, next);
      }
    }
  }

  function moveSelectionRange(payload: {
    source: CellRange;
    target: CellRange;
    copy: boolean;
    insert?: boolean;
  }): void {
    const sheet = activeSheet.value;
    if (
      !canEditRange(sheet, payload.target) ||
      (!payload.copy && !canEditRange(sheet, payload.source))
    )
      return;
    if (!payload.copy && payload.insert) {
      const s = {
        start: {
          row: Math.min(payload.source.start.row, payload.source.end.row),
          column: Math.min(payload.source.start.column, payload.source.end.column),
        },
        end: {
          row: Math.max(payload.source.start.row, payload.source.end.row),
          column: Math.max(payload.source.start.column, payload.source.end.column),
        },
      };
      const t = {
        start: {
          row: Math.min(payload.target.start.row, payload.target.end.row),
          column: Math.min(payload.target.start.column, payload.target.end.column),
        },
        end: {
          row: Math.max(payload.target.start.row, payload.target.end.row),
          column: Math.max(payload.target.start.column, payload.target.end.column),
        },
      };
      const overlaps =
        s.start.row <= t.end.row &&
        s.end.row >= t.start.row &&
        s.start.column <= t.end.column &&
        s.end.column >= t.start.column;
      if (!overlaps) {
        const horizontal = t.start.row === s.start.row && t.start.column !== s.start.column;
        const insertDir = horizontal ? "right" : "down";
        const deleteDir = horizontal ? "left" : "up";
        const rowSpan = s.end.row - s.start.row + 1;
        const colSpan = s.end.column - s.start.column + 1;
        const adjustedSource: CellRange =
          !horizontal &&
          t.start.row <= s.start.row &&
          s.start.column <= t.end.column &&
          s.end.column >= t.start.column
            ? {
                start: { row: s.start.row + rowSpan, column: s.start.column },
                end: { row: s.end.row + rowSpan, column: s.end.column },
              }
            : horizontal &&
                t.start.column <= s.start.column &&
                s.start.row <= t.end.row &&
                s.end.row >= t.start.row
              ? {
                  start: { row: s.start.row, column: s.start.column + colSpan },
                  end: { row: s.end.row, column: s.end.column + colSpan },
                }
              : s;
        execute(
          createBatchCommandsCommand(
            [
              createInsertCellsCommand(sheet.id, t, insertDir),
              createMoveCellRangeCommand(sheet.id, adjustedSource, t.start),
              createDeleteCellsCommand(sheet.id, adjustedSource, deleteDir),
            ],
            sheet.id,
          ),
          "cells.move",
        );
        return;
      }
    }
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

  const workbookFind = useWorkbookFindController({
    getWorkbook: () => session.workbook,
    getRevision: () => [workbookVersion.value, calculationVersion.value],
    getAddress: () => activeAddress.value,
    getEvaluator,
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
    selectSheet,
    navigateToRanges: (ranges, active) => gridRef.value?.navigateToRanges?.(ranges, active),
    feedback: (feedback) => (feedback ? showWorkspaceStatus(feedback) : clearWorkspaceStatus()),
  });
  const searchQuery = workbookFind.query;
  const workbookGoTo = useWorkbookGoToController({
    getWorkbook: () => session.workbook,
    getRevision: () => [workbookVersion.value, calculationVersion.value],
    getSelection: () => activeSelectionRange.value,
    getAddress: () => activeAddress.value,
    getEvaluator,
    navigateToRanges: (ranges, active) => gridRef.value?.navigateToRanges?.(ranges, active),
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

  function toggleSplit(): void {
    gridRef.value?.toggleSplit?.();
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
    recalculate,
    workbookRevision: readonly(workbookVersion),
    calculationRevision: readonly(calculationVersion),
    structureRevision: readonly(structureRevision),
    workbookGeneration: readonly(workbookGeneration),
    historyRevision: readonly(historyRevision),
    canUndo,
    canRedo,
    getSheetMutationDelta,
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
    activeSelectionRanges,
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
    clearCells,
    clearSelections,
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
    setDimensionSizes,
    insertAxis,
    deleteAxis,
    moveAxis,
    groupedSheetIds,
    sheetGroupAnchorId,
    isGrouped,
    selectSheet,
    selectSheetGroup,
    selectAllVisibleSheets,
    ungroupSheets,
    hideGroupedSheets,
    deleteGroupedSheets,
    colorGroupedSheets,
    unhideSelectedSheets,
    updateSheetProperties,
    restoreSheet,
    addSheet,
    duplicateSheet,
    renameSheet,
    deleteSheet,
    moveSheet,
    toggleSplit,
    updateActiveSheetViewState,
    navigateToAddress,
    traverseFromFormulaBar,
    moveSelectionRange,
    toggleSelectionStyle,
    switchVisibleSheet,
    repeatLastAction: () =>
      repeatLastAction(activeSheet.value, activeAddress.value, activeSelectionRange.value),
    updateSearchQuery,
    findCell,
    undo,
    redo,
    setGridNavigator,
    fillSelection: (direction: FillDirection) => gridRef.value?.fillSelection?.(direction) ?? false,
    clearGridClipboard: () => gridRef.value?.clearClipboard?.(),
    fitSelectionToViewport,
    scrollGridHorizontally,
    sheetDefaultsPreset,
    setSheetDefaultsPreset,
  };
}
