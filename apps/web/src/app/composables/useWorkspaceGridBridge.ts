import { computed, nextTick, type ComponentPublicInstance, type ComputedRef, type Ref } from "vue";
import {
  createSetSheetOutlineGroupCollapsedCommand,
  createSetSheetOutlineLevelCommand,
  createUpsertDefinedNameCommand,
  isDefinedNameValid,
} from "@sheetcraft/core/commands";
import { canEditPictureSelection } from "@sheetcraft/core/picture-protection";
import { DEFAULT_SHEET_PAGE_SETUP } from "@sheetcraft/core/page-setup";
import type { SheetDrawing } from "@sheetcraft/core/sheet-drawings";
import type { CellStylePatch } from "@sheetcraft/core/style";
import { createWorkbookEvaluator, type SheetDimensionAxis } from "@sheetcraft/core/workbook";
import type { WorkspaceNotifier } from "../../shared/runtime/workspace-runtime";
import type { useDataToolsController } from "../../modules/data-tools/useDataToolsController";
import type { useFormulaToolsController } from "../../modules/formula-tools/useFormulaToolsController";
import type { useHyperlinksController } from "../../modules/hyperlinks/useHyperlinksController";
import type { useProtectionController } from "../../modules/review-tools/useProtectionController";
import type { useReviewController } from "../../modules/review-tools/useReviewController";
import { createAxisToolActions } from "../../modules/sheet-grid/axis-tool-actions";
import { createCellFillActions } from "../../modules/sheet-grid/cell-fill-actions";
import { createCellOperationActions } from "../../modules/sheet-grid/cell-operation-actions";
import type { SheetContextMenuState } from "../../modules/sheet-grid/context-menu-contracts";
import type { GridFillFeedback } from "../../modules/sheet-grid/auto-fill-contracts";
import type { SheetGridActions } from "../../modules/sheet-grid/sheet-grid-actions";
import {
  gridClipboardMessageKey,
  type GridClipboardFeedback,
} from "../../modules/sheet-grid/useGridClipboard";
import type { useTableStylesController } from "../../modules/table-styles/useTableStylesController";
import type ChartFormatPaneType from "../../modules/charts/components/ChartFormatPane.vue";
import type PivotFieldsPaneType from "../../modules/pivot-tables/components/PivotFieldsPane.vue";
import type PictureFormatPaneType from "../../modules/sheet-images/components/format-pane/PictureFormatPane.vue";
import { pictureFormatOwnerKey } from "../../modules/sheet-images/picture-format-pane-model";
import type { usePictureTools } from "../../modules/sheet-images/usePictureTools";
import type { useSheetImageActions } from "../../modules/sheet-images/useSheetImageActions";
import type ShapeFormatPaneType from "../../modules/sheet-drawings/components/shape-format/ShapeFormatPane.vue";
import type { WorkbookFindMode } from "../../modules/workbook/workbook-find-types";
import type { useWorkbookFileActions } from "../../modules/workbook-persistence/useWorkbookFileActions";
import type { useWorkbookPersistence } from "../../modules/workbook-persistence/useWorkbookPersistence";
import type { useWorkbookXlsxActions } from "../../modules/workbook-xlsx/useWorkbookXlsxActions";
import type { useCellEditSession } from "../../shared/cell-editing/useCellEditSession";
import { browserCellTextMeasurer } from "../../shared/cell-text/text-metrics";
import { formatRangeReference } from "../../shared/range-reference/formatRangeReference";
import { normalizeSheetZoom, SHEET_ZOOM_STEP } from "../../shared/sheet-view/zoom";
import { useSheetContextActions } from "./useSheetContextActions";
import type { useSpreadsheetWorkspaceController } from "./useSpreadsheetWorkspaceController";
import type { useWorkspaceCellErrorBridge } from "./useWorkspaceCellErrorBridge";
import type { useWorkspaceCellFormatting } from "./useWorkspaceCellFormatting";
import type { useWorkspaceCharts } from "./useWorkspaceCharts";
import type { useWorkspaceEquationEditing } from "./useWorkspaceEquationEditing";
import type { useWorkspaceFindAndGoTo } from "./useWorkspaceFindAndGoTo";
import type { useWorkspaceInertState } from "./useWorkspaceInertState";
import type { useWorkspaceInsertCapture } from "./useWorkspaceInsertCapture";
import type { useWorkspacePageLayout } from "./useWorkspacePageLayout";
import type { useWorkspacePictureFormat } from "./useWorkspacePictureFormat";
import type { useWorkspacePivotAndObjects } from "./useWorkspacePivotAndObjects";
import type { useWorkspaceRangePickers } from "./useWorkspaceRangePickers";
import type { useWorkspaceShapeClipboard } from "./useWorkspaceShapeClipboard";
import type { useWorkspaceShapeFormat } from "./useWorkspaceShapeFormat";
import type { useWorkspaceViewState } from "./useWorkspaceViewState";
import { useWorkspaceKeyboardShortcuts } from "./useWorkspaceKeyboardShortcuts";
import type { MessageKey } from "../../shared/i18n";

type WorkspaceGridBridgeOptions = {
  notify: WorkspaceNotifier;
  controller: ReturnType<typeof useSpreadsheetWorkspaceController>;
  viewState: ReturnType<typeof useWorkspaceViewState>;
  cellEditSession: ReturnType<typeof useCellEditSession>;
  locale: Ref<string>;
  isWorkspaceBusy: () => boolean;
  imageBusy: ComputedRef<boolean>;
  persistence: ReturnType<typeof useWorkbookPersistence>;
  fileActions: ReturnType<typeof useWorkbookFileActions>;
  xlsxActions: ReturnType<typeof useWorkbookXlsxActions>;
  formulaTools: ReturnType<typeof useFormulaToolsController>;
  dataTools: ReturnType<typeof useDataToolsController>;
  tableActions: ReturnType<typeof useTableStylesController>;
  hyperlinkActions: ReturnType<typeof useHyperlinksController>;
  protectionActions: ReturnType<typeof useProtectionController>;
  reviewActions: ReturnType<typeof useReviewController>;
  cellFormatting: ReturnType<typeof useWorkspaceCellFormatting>;
  pageLayout: ReturnType<typeof useWorkspacePageLayout>;
  imageActions: ReturnType<typeof useSheetImageActions>;
  pictureTools: ReturnType<typeof usePictureTools>;
  pictureFormat: ReturnType<typeof useWorkspacePictureFormat>;
  pictureEffectsFocusReturn: ReturnType<
    typeof useWorkspacePictureFormat
  >["pictureEffectsFocusReturn"];
  pivotAndObjects: ReturnType<typeof useWorkspacePivotAndObjects>;
  charts: ReturnType<typeof useWorkspaceCharts>;
  shapeFormat: ReturnType<typeof useWorkspaceShapeFormat>;
  shapeRibbonFormat: ReturnType<typeof useWorkspaceShapeFormat>["shapeRibbonFormat"];
  equationEditing: ReturnType<typeof useWorkspaceEquationEditing>;
  shapeClipboard: ReturnType<typeof useWorkspaceShapeClipboard>["shapeClipboard"];
  shapeClipboardController: ReturnType<typeof useWorkspaceShapeClipboard>;
  insertCapture: ReturnType<typeof useWorkspaceInsertCapture>;
  findAndGoTo: ReturnType<typeof useWorkspaceFindAndGoTo>;
  cellErrorBridge: ReturnType<typeof useWorkspaceCellErrorBridge>;
  rangePickers: ReturnType<typeof useWorkspaceRangePickers>;
  inertState: ReturnType<typeof useWorkspaceInertState>;
  applyCellOrSelectionStyle: (patch: CellStylePatch) => void;
};

/** Owns sheet-grid action/context bridges, sheet navigation, keyboard shortcuts, print snapshots, and dialog host prop groups. */
export function useWorkspaceGridBridge(options: WorkspaceGridBridgeOptions) {
  const {
    controller,
    viewState,
    cellEditSession,
    locale,
    formulaTools,
    dataTools,
    tableActions,
    hyperlinkActions,
    protectionActions,
    reviewActions,
    cellFormatting,
    pageLayout,
    imageActions,
    pictureTools,
    pictureFormat,
    pivotAndObjects,
    charts,
    shapeFormat,
    equationEditing,
    shapeClipboard,
    shapeClipboardController,
    insertCapture,
    findAndGoTo,
    cellErrorBridge,
    rangePickers,
    inertState,
  } = options;
  const {
    session,
    activeSheet,
    activeAddress,
    activeSelectionRange,
    workbookGeneration,
    workbookRevision,
    t,
  } = controller;

  function setPivotFieldsPaneRef(el: Element | ComponentPublicInstance | null): void {
    pivotAndObjects.pivotFieldsPaneRef.value =
      (el as InstanceType<typeof PivotFieldsPaneType> | null) ?? undefined;
  }

  function setPictureFormatComponentRef(el: Element | ComponentPublicInstance | null): void {
    viewState.pictureFormatComponentRef.value = el as InstanceType<
      typeof PictureFormatPaneType
    > | null;
  }

  function setChartFormatPaneRef(el: Element | ComponentPublicInstance | null): void {
    charts.chartFormatPaneRef.value =
      (el as InstanceType<typeof ChartFormatPaneType> | null) ?? undefined;
  }

  function setShapeObjectFormatPaneRef(el: Element | ComponentPublicInstance | null): void {
    viewState.shapeObjectFormatPaneRef.value =
      (el as InstanceType<typeof ShapeFormatPaneType> | null) ?? undefined;
  }

  function onSelectSheet(sheetId: string): void {
    if (pivotAndObjects.sparklineActions.pickerOwner.value) {
      const target = pivotAndObjects.sparklineDialog.value?.workbook.sheets.get(sheetId);
      if (target && !target.dashboard && !target.properties.hidden) controller.selectSheet(sheetId);
      return;
    }
    if (pivotAndObjects.pickingControlRange.value) {
      const target = pivotAndObjects.controlDialog.value?.workbook.sheets.get(sheetId);
      if (target && !target.dashboard && !target.properties.hidden) controller.selectSheet(sheetId);
      return;
    }
    if (pivotAndObjects.sparklineDates.picking.value) {
      pivotAndObjects.sparklineDates.selectPickerSheet(sheetId);
      return;
    }
    if (viewState.sheetGridRef.value?.flushPendingShapeTextEdit() === false) return;
    if (cellEditSession.state.composing) return;
    if (cellEditSession.state.active && cellEditSession.state.draft.startsWith("=")) {
      cellEditSession.activateSurface("formula-bar");
      controller.selectSheet(sheetId);
      void nextTick(viewState.focusFormulaBarOrGrid);
      return;
    }
    if (cellEditSession.finish()) controller.selectSheet(sheetId);
  }

  async function onTraverseFromFormulaBar(payload: {
    address: { row: number; column: number };
    direction: "up" | "down" | "left" | "right";
    sheetId?: string;
  }): Promise<void> {
    if (payload.sheetId && payload.sheetId !== activeSheet.value.id) {
      controller.selectSheet(payload.sheetId);
      await nextTick();
    }
    controller.traverseFromFormulaBar(payload);
  }

  function onCancelFormulaEdit(sheetId?: string): void {
    if (sheetId && sheetId !== activeSheet.value.id) controller.selectSheet(sheetId);
    void nextTick(controller.focusCellEditor);
  }

  const nameBoxDefinedNames = computed(() => {
    void workbookRevision.value;
    const currentSheetId = activeSheet.value.id;
    return [...session.workbook.definedNames.values()]
      .filter((entry) => entry.scopeSheetId === undefined || entry.scopeSheetId === currentSheetId)
      .map((entry) => {
        const targetSheet = session.workbook.sheets.get(entry.reference.sheetId);
        return {
          name: entry.name,
          reference: targetSheet
            ? formatRangeReference(targetSheet.name, {
                start: entry.reference.start,
                end: entry.reference.end,
              }).replace(/^=/, "")
            : undefined,
        };
      });
  });

  const selectionDimensionLabel = computed(() => {
    if (!controller.selectionDragging.value || controller.activeSelectionMode.value !== "cells")
      return "";
    const range = activeSelectionRange.value;
    const rows = Math.abs(range.end.row - range.start.row) + 1;
    const cols = Math.abs(range.end.column - range.start.column) + 1;
    return rows > 1 || cols > 1 ? `${rows}R × ${cols}C` : "";
  });

  function createDefinedNameFromNameBox(rawName: string): void {
    const name = rawName.trim();
    if (!name || !isDefinedNameValid(name)) {
      options.notify("warning", t("nameBox.invalidName"));
      return;
    }
    const sheet = activeSheet.value;
    const range = activeSelectionRange.value;
    try {
      const executed = controller.executeCommand(
        createUpsertDefinedNameCommand(session.workbook, {
          name,
          reference: formatRangeReference(sheet.name, range),
        }),
        "formulas.names",
      );
      if (executed) {
        options.notify("success", t("nameBox.created", { name }));
      }
    } catch {
      options.notify("warning", t("nameBox.invalidName"));
    }
    controller.focusCellEditor();
  }

  const fillActions = createCellFillActions({
    getWorkbook: () => session.workbook,
    getSheetId: () => activeSheet.value.id,
    getRevision: () => workbookRevision.value,
    getLocale: () => locale.value,
    execute: controller.executeReplaceableCommand,
  });

  const axisTools = createAxisToolActions({
    getSheet: () => activeSheet.value,
    getEvaluator: () => controller.activeSheetEvaluator.value,
    getLocale: () => locale.value,
    getDateSystem: () => session.workbook.dateSystem,
    getGeneration: () => workbookGeneration.value,
    getRevision: () => workbookRevision.value,
    getTheme: () => session.workbook.theme,
    getCellStyle: (address) => viewState.activeSheetDisplay.value.getCellStyle(address),
    measurer: browserCellTextMeasurer,
    flushPendingEdits: () => cellEditSession.finish(),
    execute: controller.executeCommand,
    onError: () => {
      options.notify("warning", t("axisMenu.operationFailed"));
    },
  });

  const cellOperationActions = createCellOperationActions({
    getSheet: () => activeSheet.value,
    flushPendingEdits: () => cellEditSession.finish(),
    execute: controller.executeCommand,
    onError: () => {
      options.notify("warning", t("axisMenu.operationFailed"));
    },
  });

  const contextMenuState = computed<SheetContextMenuState>(() => ({
    format: controller.activeSelectionStyle.value,
    formattingDisabled:
      !controller.isFormattingSupported.value || inertState.protectedFormatting.value,
    data: controller.dataToolState.value,
    merge: controller.mergeState.value,
  }));

  const contextActions = useSheetContextActions({
    getSheet: () => activeSheet.value,
    getRange: () => activeSelectionRange.value,
    getAddress: () => activeAddress.value,
    getState: () => contextMenuState.value,
    getGeneration: () => workbookGeneration.value,
    flush: () => cellEditSession.finish(),
    execute: controller.executeCommand,
    axis: axisTools,
    cells: cellOperationActions,
    focus: controller.focusCellEditor,
    onError: () => {
      options.notify("warning", t("axisMenu.operationFailed"));
    },
    applyFilter: controller.applyFilter,
    runExisting: ({ action, range }) => {
      switch (action.type) {
        case "insert": {
          const address = action.direction === "before" ? range.start : range.end;
          const index =
            (action.axis === "row" ? address.row : address.column) +
            (action.direction === "after" ? 1 : 0);
          controller.insertAxis({ axis: action.axis, index, count: action.count });
          break;
        }
        case "delete": {
          const index = action.axis === "row" ? range.start.row : range.start.column;
          const count = (action.axis === "row" ? range.end.row : range.end.column) - index + 1;
          controller.deleteAxis({ axis: action.axis, index, count });
          break;
        }
        case "formatCells":
          cellFormatting.openCellFormat("number");
          break;
        case "formatPainter":
          controller.activateFormatPainter();
          break;
        case "sort":
          controller.sortSelection(action.direction);
          break;
        case "clearFilter":
          controller.clearFilter();
          break;
        case "applyStyle":
          options.applyCellOrSelectionStyle(action.patch);
          break;
        case "applyBorders":
          controller.applyCellBorders(action.action);
          break;
        case "updateBorderFormat":
          controller.updateBorderFormat(action.patch);
          break;
        case "merge":
          controller.mergeSelection(action.mode);
          break;
        case "unmerge":
          controller.unmergeSelection();
          break;
        case "autoSum":
          formulaTools.aggregate("SUM");
          break;
      }
    },
  });

  function editSheetDrawing(drawing: SheetDrawing): void {
    if (drawing.kind !== "equation") equationEditing.cancelPendingEquationOpen();
    if (drawing.kind === "shapeGroup") {
      shapeFormat.openShapeGroupFormat(drawing, [drawing.id]);
      return;
    }
    if (drawing.kind === "chart") charts.chartActions.edit(drawing);
    else if (drawing.kind === "control") pivotAndObjects.controlActions.open(drawing);
    else if (drawing.kind === "attachment") {
      if (
        !pivotAndObjects.flowcharts.open("gallery", drawing) &&
        !pivotAndObjects.mindMaps.open("workbook", drawing)
      )
        pivotAndObjects.attachmentActions.viewing.value = drawing;
    } else if (drawing.kind === "camera") pivotAndObjects.cameraActions.open(drawing);
    else if (drawing.kind === "slicer") {
      viewState.sheetGridRef.value?.selectDrawing(drawing.id);
      pivotAndObjects.tableSlicers.openSettings(drawing);
    } else if (drawing.kind === "equation") equationEditing.beginEquationEdit(drawing);
    else shapeFormat.drawingActions.edit(drawing);
  }

  function toggleOutline(payload: { id: string; collapsed: boolean }): void {
    if (dataTools.disabled.value || !cellEditSession.finish()) return;
    controller.executeCommand(
      createSetSheetOutlineGroupCollapsedCommand(
        activeSheet.value.id,
        payload.id,
        payload.collapsed,
      ),
    );
  }

  function showOutlineLevel(payload: { axis: SheetDimensionAxis; level: number }): void {
    if (dataTools.disabled.value || !cellEditSession.finish()) return;
    controller.executeCommand(
      createSetSheetOutlineLevelCommand(activeSheet.value.id, payload.axis, payload.level),
    );
  }

  function onWorkspaceWheel(event: WheelEvent): void {
    if (!(event.ctrlKey || event.metaKey) || event.deltaY === 0 || inertState.gridInert.value)
      return;
    event.preventDefault();
    event.stopPropagation();
    viewState.zoom.value = normalizeSheetZoom(
      viewState.zoom.value + (event.deltaY < 0 ? SHEET_ZOOM_STEP : -SHEET_ZOOM_STEP),
    );
  }

  function onClipboardFeedback(event: GridClipboardFeedback): void {
    switch (event) {
      case "copied":
      case "readyToMove":
      case "moved":
      case "pasted":
      case "valuesPasted":
      case "formatsPasted":
        return;
      default:
        options.notify("warning", t(gridClipboardMessageKey(event)));
    }
  }

  function onFillFeedback(event: GridFillFeedback): void {
    options.notify(
      "warning",
      t(
        event === "pivotResultProtected"
          ? "pivot.resultProtected"
          : event === "duplicate"
            ? "dataTools.duplicates.duplicateRejected"
            : (`autoFill.${event}` as MessageKey),
      ),
    );
  }

  const workbookPrintSheets = computed(() => {
    void workbookRevision.value;
    return [...session.workbook.sheets.values()]
      .filter((sheet) => !sheet.dashboard)
      .map((sheet) => ({
        sheet,
        evaluator:
          controller.activeSheetEvaluator.value.forSheet?.(sheet.id) ??
          createWorkbookEvaluator(session.workbook, sheet.id),
        setup: sheet.pageSetup ?? DEFAULT_SHEET_PAGE_SETUP,
        displayedNoteKeys: reviewActions.getDisplayedNoteKeys(sheet),
      }));
  });

  const chartPrintSheetResolver = computed(() => {
    void workbookRevision.value;
    const workbook = session.workbook;
    return (id: string) => workbook.sheets.get(id);
  });

  const { onWorkspaceShapeTextOutsideAction, onWorkspaceNativeTextCopy, onWorkspaceKeydown } =
    useWorkspaceKeyboardShortcuts({
      notify: options.notify,
      getWorkbook: () => session.workbook,
      getActiveSheet: () => activeSheet.value,
      getActiveAddress: () => activeAddress.value,
      workbookGeneration,
      workbookRevision,
      cellEditSession,
      gridInert: inertState.gridInert,
      imageBusy: options.imageBusy,
      showFormulaBar: viewState.showFormulaBar,
      formatPainterActive: controller.formatPainterActive,
      selectedShapeObjectPaths: shapeFormat.selectedShapeObjectPaths,
      isEditingDashboard: () => Boolean(pivotAndObjects.editingDashboard.value),
      isShortcutsSuppressedByDialog: () =>
        inertState.gridInert.value || Boolean(reviewActions.draft.value),
      isBusy: options.isWorkspaceBusy,
      hasChartModalOpen: () => Boolean(charts.chartDialog.value || charts.chartSourceDialog.value),
      hasCellFormatOpen: () => Boolean(cellFormatting.cellFormatSelection.value),
      getActiveRangePicker: () => rangePickers.activeRangePicker.value,
      getEquationSnapshot: () => equationEditing.equationEdit.snapshot.value,
      getShapeTextEditSnapshot: () => shapeFormat.shapeTextEdit.snapshot.value,
      getShapeRibbonFormatSnapshot: () => options.shapeRibbonFormat.snapshot.value,
      ownsSelectedShapeFieldTarget: shapeFormat.ownsSelectedShapeFieldTarget,
      flushSelectedShapeFieldDrafts: (selected) =>
        shapeFormat.flushSelectedShapeFieldDrafts(
          selected as NonNullable<typeof options.shapeRibbonFormat.snapshot.value>,
        ),
      cancelPendingEquationOpen: equationEditing.cancelPendingEquationOpen,
      flushPendingEquationEdit: () => viewState.sheetGridRef.value?.flushPendingEquationEdit(),
      flushPendingShapeTextEdit: () => viewState.sheetGridRef.value?.flushPendingShapeTextEdit(),
      hasActivePictureCrop: () => viewState.sheetGridRef.value?.hasActivePictureCrop() ?? false,
      getSelectedShapeObjects: () => viewState.sheetGridRef.value?.getSelectedShapeObjects() ?? [],
      getPictureEffectsFocusReturn: () => options.pictureEffectsFocusReturn.value,
      getChartFormatContext: () => charts.chartFormatContext.value,
      chartFormatPaneRef: charts.chartFormatPaneRef,
      getSelectedShapePaneFieldLease: () => shapeFormat.selectedShapePaneFieldLease(),
      getPictureFormatHistoryLease: () => {
        const element = viewState.pictureFormatComponentRef.value?.getHistoryElement();
        const snapshot = pictureFormat.pictureFormatPane.snapshot.value;
        if (!pictureFormat.pictureFormatVisible.value || !element || !snapshot) return undefined;
        const workbook = session.workbook;
        const sheet = activeSheet.value;
        const generation = viewState.pictureOwnerGeneration.value;
        const ownerKey = pictureFormatOwnerKey(snapshot.owner);
        return {
          element,
          ownerKey,
          current: () => {
            const latest = pictureFormat.pictureFormatPane.snapshot.value;
            return (
              pictureFormat.pictureFormatVisible.value &&
              session.workbook === workbook &&
              activeSheet.value === sheet &&
              viewState.pictureOwnerGeneration.value === generation &&
              !options.persistence.loading.value &&
              !options.fileActions.busy.value &&
              !options.xlsxActions.busy.value &&
              !options.imageBusy.value &&
              viewState.pictureFormatComponentRef.value?.getHistoryElement() === element &&
              viewState.pictureFormatComponentRef.value?.hasActiveNumericDraft() !== true &&
              !!latest &&
              pictureFormatOwnerKey(latest.owner) === ownerKey &&
              canEditPictureSelection(sheet, viewState.selectedPictureIds.value)
            );
          },
        };
      },
      shapeClipboard,
      shapeClipboardEpoch: shapeClipboardController.shapeClipboardEpoch,
      symbolPreferences: insertCapture.symbolPreferences,
      insertSymbol: insertCapture.insertSymbol,
      editOwnedDrawing: equationEditing.editOwnedDrawing,
      beginEquationEdit: equationEditing.beginEquationEdit,
      insertScreenCapture: insertCapture.insertScreenCapture,
      openHyperlinkEdit: () => hyperlinkActions.edit(),
      requestCreateTable: () => tableActions.requestCreate(),
      openCellFormat: () => cellFormatting.openCellFormat(),
      focusCellEditor: controller.focusCellEditor,
      focusFormulaBar: () => viewState.formulaBarRef.value?.focus({ preserveSelection: true }),
      cancelFormatPainter: controller.cancelFormatPainter,
      undo: controller.undo,
      redo: controller.redo,
      t,
    });

  const gridActions: SheetGridActions = {
    drawings: {
      updateDrawing: shapeFormat.drawingActions.update,
      deleteDrawing: shapeFormat.drawingActions.remove,
      editDrawing: editSheetDrawing,
      editOwnedShape: equationEditing.editOwnedDrawing,
      formatDrawing: shapeFormat.openShapeFormat,
      formatShapeGroup: shapeFormat.openShapeGroupFormat,
      selectChartElement: charts.selectChartFormatElement,
      changeControl: pivotAndObjects.controlActions.change,
    },
    pictures: {
      formatOwnedPicture: pictureFormat.openOwnedPictureFormat,
      updateFloatingImage: controller.setFloatingImage,
      updateFloatingImages: pictureTools.updateMany,
      groupFloatingImages: (ids) => pictureFormat.performPictureGroup(false, ids),
      deleteFloatingImages: pictureTools.remove,
      deleteFloatingImage: controller.deleteFloatingImage,
      convertCellImageToFloating: imageActions.convertCellImageToFloating,
      pictureSourceAction: pictureFormat.performPictureContextSourceAction,
      pasteImageFile: imageActions.pasteImageFile,
      pasteFloatingImage: imageActions.pasteFloatingImage,
      pasteFloatingImages: imageActions.pasteFloatingImages,
    },
    pivots: {
      configurePivot: pivotAndObjects.openPivotFields,
      updatePivot: pivotAndObjects.pivotActions.update,
      configurePivotFilter: (id, index) => {
        pivotAndObjects.openPivotFields(id);
        void nextTick(() =>
          pivotAndObjects.pivotFieldsPaneRef.value?.openFieldSettings({
            area: "filters",
            index,
          }),
        );
      },
      showPivotDetails: (id, address) => pivotAndObjects.pivotActions.showDetails(id, address),
      groupPivotField: pivotAndObjects.pivotGrouping.open,
      ungroupPivotField: pivotAndObjects.pivotGrouping.ungroup,
    },
    notes: {
      edit: reviewActions.edit,
      save: reviewActions.save,
      cancel: () => reviewActions.close(false),
      updateBox: reviewActions.updateBox,
      remove: reviewActions.remove,
    },
    errors: {
      convertCellToNumber: () => cellErrorBridge.convertCellErrorValues("cell"),
      convertSelectionToNumber: () => cellErrorBridge.convertCellErrorValues("selection"),
      correctSheetErrors: () => cellErrorBridge.convertCellErrorValues("sheet"),
      ignoreSelectedCellErrors: cellErrorBridge.ignoreSelectedDuplicateErrors,
      dismissInputError: cellErrorBridge.retryValidationInput,
      ignoreAllCellErrors: cellErrorBridge.ignoreAllDuplicateErrors,
      editErrorInFormulaBar: cellErrorBridge.editErrorInFormulaBar,
      errorCheckOptions: cellErrorBridge.openDuplicateErrorOptions,
    },
    cells: {
      commitCell: controller.commitCell,
      clearCells: controller.clearCells,
      clearSelections: controller.clearSelections,
      resizeDimension: controller.resizeDimension,
      setDimensionSizes: controller.setDimensionSizes,
      insertAxis: controller.insertAxis,
      deleteAxis: controller.deleteAxis,
      freezeChange: controller.setFreezePanes,
      formatPainterTarget: controller.applyFormatPainterTarget,
      cancelFormatPainter: controller.cancelFormatPainter,
      moveSelectionRange: controller.moveSelectionRange,
      toggleStyle: controller.toggleSelectionStyle,
      unlockRange: protectionActions.requestRangeUnlock,
      contextAction: contextActions.request,
    },
    data: {
      flashFill: dataTools.flashFill,
      autoSum: () => formulaTools.aggregate("SUM"),
      toggleFilter: dataTools.toggleFilter,
      recalculate: formulaTools.recalculate,
      filterColumnRequest: dataTools.openColumnFilter,
      tableExpandRequest: tableActions.expandTable,
      validationChoose: cellErrorBridge.chooseValidationValue,
      outlineToggle: toggleOutline,
      outlineLevel: showOutlineLevel,
    },
    links: {
      openHyperlink: hyperlinkActions.open,
      editHyperlink: hyperlinkActions.edit,
      removeHyperlink: hyperlinkActions.removeFromMenu,
    },
    workbook: {
      openHeaderFooter: pageLayout.openHeaderFooter,
      insertSheet: controller.addSheet,
      switchSheet: controller.switchVisibleSheet,
      repeatLastAction: controller.repeatLastAction,
      undo: controller.undo,
      redo: controller.redo,
    },
  };

  const findDialogHostProps = computed(() => {
    const workbookFind = controller.workbookFind;
    return {
      mounted: findAndGoTo.findDialogMounted.value,
      visible:
        viewState.findDialogVisible.value &&
        !findAndGoTo.pickingFindFormat.value &&
        !findAndGoTo.findFormatDraft.value,
      mode: viewState.findMode.value,
      replacement: workbookFind.replacement.value,
      replacementFormat: workbookFind.replacementFormat.value,
      replacementFormatSummary: workbookFind.replacementFormatSummary.value,
      query: controller.searchQuery.value,
      history: workbookFind.history.value,
      options: workbookFind.options.value,
      optionsExpanded: workbookFind.optionsExpanded.value,
      results: workbookFind.results.value,
      resultCount: workbookFind.resultCount.value,
      hasSearchedAll: workbookFind.hasSearchedAll.value,
      canSelectAll: workbookFind.canSelectAll.value,
      status: workbookFind.status.value,
      format: workbookFind.format.value,
      formatSummary: workbookFind.formatSummary.value,
      formatDraft: findAndGoTo.findFormatDraft.value,
      formatTarget: findAndGoTo.findFormatTarget.value,
      pickingFormat: findAndGoTo.pickingFindFormat.value,
      workbookGoTo: controller.workbookGoTo,
      setDialogRef: viewState.setFindDialogRef,
      onUpdateQuery: controller.updateSearchQuery,
      onUpdateMode: (mode: WorkbookFindMode) => {
        viewState.findMode.value = mode;
      },
      onUpdateReplacement: (replacement: string) => {
        workbookFind.replacement.value = replacement;
      },
      onUpdateOptions: workbookFind.updateOptions,
      onUpdateExpanded: workbookFind.setOptionsExpanded,
      onFind: findAndGoTo.runFind,
      onFindAll: findAndGoTo.runFindAll,
      onReplace: () => findAndGoTo.runReplace(),
      onReplaceAll: () => findAndGoTo.runReplace(true),
      onGoTo: findAndGoTo.runGoTo,
      onSelectGoToResult: findAndGoTo.selectGoToResult,
      onSelectResult: findAndGoTo.selectFindResult,
      onSelectAll: findAndGoTo.selectAllFindResults,
      onSelectAllGoTo: findAndGoTo.selectAllGoToResults,
      onPickFormat: findAndGoTo.pickFindFormat,
      onConfigureFormat: (target?: "find" | "replace") => findAndGoTo.configureFindFormat(target),
      onClearReplacementFormat: () => workbookFind.setReplacementFormat(),
      onClearFormat: () => workbookFind.setFormat(),
      onConfirmFormat: findAndGoTo.confirmFindFormat,
      onCancelFormat: () => {
        findAndGoTo.findFormatDraft.value = undefined;
      },
      onClose: () => {
        viewState.findDialogVisible.value = false;
      },
      onClosed: viewState.restoreSearchFocus,
    };
  });

  const pageLayoutHostProps = computed(() => ({
    printPreviewVisible: pageLayout.printPreviewVisible.value,
    returnToPrintPreview: pageLayout.returnToPrintPreview.value,
    watermarkVisible: pageLayout.watermarkVisible.value,
    pageSetupVisible: pageLayout.pageSetupVisible.value,
    displayedNoteKeys: reviewActions.displayedNoteKeys.value,
    workbookPrintSheets: workbookPrintSheets.value,
    chartPrintSheetResolver: chartPrintSheetResolver.value,
    textBoxReferenceResolver: shapeFormat.textBoxReferenceResolver.value,
    activePageSetup: pageLayout.activePageSetup.value,
    pageSetupTab: pageLayout.pageSetupTab.value,
    headerFooterTarget: pageLayout.headerFooterTarget.value,
    pickingPageSetupRange: pageLayout.pickingPageSetupRange.value,
    watermarkDialogValue: pageLayout.watermarkDialogValue.value,
    selectPageSetupReference: pageLayout.selectPageSetupReference,
    onUpdatePrintPreviewVisible: (v: boolean) => {
      pageLayout.printPreviewVisible.value = v;
    },
    closeWatermark: () => {
      pageLayout.watermarkVisible.value = false;
    },
    closePageSetup: () => {
      pageLayout.pageSetupVisible.value = false;
    },
    onOpenPrintPageSetup: pageLayout.openPrintPageSetup,
    onSaveCustomWatermark: pageLayout.saveCustomWatermark,
    onSavePageSetup: pageLayout.savePageSetup,
  }));

  const captureHostProps = computed(() => ({
    recordingToolOpen: insertCapture.recordingToolOpen.value,
    canCaptureScreen: insertCapture.canCaptureScreen,
    screenCapture: insertCapture.screenCapture.value,
    requestingCapture: insertCapture.requestingCapture.value,
    preparingFrame: insertCapture.preparingFrame.value,
    captureBusy: insertCapture.captureBusy.value,
    onRecordingModal: (v: boolean) => {
      insertCapture.recordingModal.value = v;
    },
    onInsertRecording: insertCapture.insertRecording,
    onCloseRecorder: insertCapture.closeRecorder,
    onAcquireScreenCapture: insertCapture.acquireScreenCapture,
    onSetScreenCaptureFile: (file: File) => {
      if (insertCapture.screenCapture.value)
        insertCapture.screenCapture.value = { ...insertCapture.screenCapture.value, file };
    },
    onInsertCapturedRegion: insertCapture.insertCapturedRegion,
    onCloseScreenCapture: () => {
      insertCapture.screenCapture.value = undefined;
    },
  }));

  const watchWindowHostProps = computed(() => ({
    visible: formulaTools.watchWindowVisible.value,
    workbookGeneration: workbookGeneration.value,
    rows: formulaTools.watchRows.value,
    selectionLabel: controller.activeAddressLabel.value,
    disabled: formulaTools.disabled.value,
    editSessionId: cellEditSession.id,
    referenceEditor: formulaTools.watchReferenceEditor,
    onDeleteWatch: formulaTools.deleteWatch,
    onNavigateWatch: formulaTools.navigateWatch,
    onClose: () => formulaTools.toggleWatchWindow(false),
  }));

  return {
    setPivotFieldsPaneRef,
    setPictureFormatComponentRef,
    setChartFormatPaneRef,
    setShapeObjectFormatPaneRef,
    onSelectSheet,
    onTraverseFromFormulaBar,
    onCancelFormulaEdit,
    nameBoxDefinedNames,
    selectionDimensionLabel,
    createDefinedNameFromNameBox,
    fillActions,
    axisTools,
    cellOperationActions,
    contextMenuState,
    contextActions,
    editSheetDrawing,
    onWorkspaceWheel,
    onClipboardFeedback,
    onFillFeedback,
    onWorkspaceShapeTextOutsideAction,
    onWorkspaceNativeTextCopy,
    onWorkspaceKeydown,
    gridActions,
    findDialogHostProps,
    pageLayoutHostProps,
    captureHostProps,
    watchWindowHostProps,
  };
}
