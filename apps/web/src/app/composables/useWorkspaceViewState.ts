import {
  computed,
  nextTick,
  ref,
  shallowReactive,
  shallowRef,
  useId,
  watch,
  type ComponentPublicInstance,
  type Ref,
} from "vue";
import type { PictureGroupPath } from "@sheetcraft/core";
import type { Sheet, SheetEvaluator, Workbook } from "@sheetcraft/core/workbook";
import type { WorkspaceFeedbackLevel } from "../../shared/runtime/workspace-runtime";
import { useEyeComfortMode } from "../../modules/workbook/composables/useEyeComfortMode";
import { useWorkbookFullscreen } from "../../modules/workbook/composables/useWorkbookFullscreen";
import type WorkbookFindDialogType from "../../modules/workbook/components/WorkbookFindDialog.vue";
import type WorkbookFormulaBar from "../../modules/workbook/components/WorkbookFormulaBar.vue";
import type { WorkbookFindMode } from "../../modules/workbook/workbook-find-types";
import type SheetGrid from "../../modules/sheet-grid/components/SheetGrid.vue";
import type { SheetHorizontalScrollState } from "../../modules/sheet-grid/horizontal-scroll";
import { useSheetDisplaySnapshot } from "../../modules/sheet-rendering/canvas/sheet-display-snapshot";
import type ShapeFormatPaneType from "../../modules/sheet-drawings/components/shape-format/ShapeFormatPane.vue";
import type PictureFormatPaneType from "../../modules/sheet-images/components/format-pane/PictureFormatPane.vue";
import type { PictureAlignmentReference } from "../../modules/sheet-images/usePictureTools";
import type { useCellEditSession } from "../../shared/cell-editing/useCellEditSession";
import type { MessageKey } from "../../shared/i18n";
import type { SheetMutationDelta } from "./useWorkspaceCommands";

type WorkspaceViewStateOptions = {
  getWorkbook: () => Workbook;
  getActiveSheet: () => Sheet;
  getEvaluator: () => SheetEvaluator;
  getWorkbookRevision: () => number;
  getStructureRevision: () => number;
  getWorkbookGeneration: () => number;
  getSheetMutationDelta: (
    sheetId: string,
    fromRevision: number,
    toRevision: number,
  ) => SheetMutationDelta | undefined;
  cellEditSession: ReturnType<typeof useCellEditSession>;
  focusCellEditor: () => void;
  setGridNavigator: (navigator: Element | ComponentPublicInstance | null) => void;
  notify: (level: WorkspaceFeedbackLevel, message: string) => void;
  t: (key: MessageKey) => string;
};

/** Owns workspace view settings, component refs, picture selection state, and active sheet display snapshot. */
export function useWorkspaceViewState(options: WorkspaceViewStateOptions) {
  const { cellEditSession, focusCellEditor, t } = options;
  const gridId = `workbook-grid-${useId()}`;
  const zoom = ref(100);
  const showFormulaBar = ref(true);
  const showHeaders = ref(true);
  const showGridLines = ref(true);
  const showAxisQuickTools = ref(false);
  const eyeComfortEnabled = useEyeComfortMode();
  const highlightEnabled = ref(false);
  const highlightColor = ref("#22a06b");
  const splitActive = ref(false);
  const encryptDocumentVisible = ref(false);
  const { fullscreen, fullscreenAvailable, toggleFullscreen } = useWorkbookFullscreen(() => {
    options.notify("warning", t("statusBar.fullscreenFailed"));
  });

  const horizontalScrollState = shallowReactive<SheetHorizontalScrollState>({
    position: 0,
    viewportSize: 0,
    contentSize: 0,
  });

  function updateHorizontalScrollState(state: SheetHorizontalScrollState): void {
    Object.assign(horizontalScrollState, state);
  }

  const formulaBarRef = ref<InstanceType<typeof WorkbookFormulaBar> | null>(null);
  const findDialogVisible = ref(false);
  const findDialogRef = ref<InstanceType<typeof WorkbookFindDialogType>>();
  const findMode = ref<WorkbookFindMode>("find");
  const shapeObjectFormatPaneRef = ref<InstanceType<typeof ShapeFormatPaneType>>();
  const pictureFormatComponentRef = ref<InstanceType<typeof PictureFormatPaneType> | null>(null);

  function setFindDialogRef(el: Element | ComponentPublicInstance | null): void {
    findDialogRef.value = (el as InstanceType<typeof WorkbookFindDialogType> | null) ?? undefined;
  }

  function restoreSearchFocus(): void {
    if (!findDialogVisible.value) {
      focusCellEditor();
    }
  }

  const picturePreviewOnDoubleClick = ref(true);
  const selectedPictureId = ref<string | null>(null);
  const selectedPictureIds = ref<string[]>([]);
  const pictureAlignmentReference = ref<PictureAlignmentReference>("selection");
  const selectedOwnedPicturePath = shallowRef<PictureGroupPath | null>(null);
  const selectedPicture = computed(() => {
    void options.getWorkbookRevision();
    return options
      .getActiveSheet()
      .floatingImages.find((image) => image.id === selectedPictureId.value);
  });

  watch(options.getActiveSheet, () => {
    selectedPictureId.value = null;
    selectedPictureIds.value = [];
    selectedOwnedPicturePath.value = null;
  });

  const pictureOwnerGeneration = ref(0);
  watch(
    () => [options.getWorkbook(), options.getActiveSheet(), options.getWorkbookGeneration()],
    () => {
      pictureOwnerGeneration.value += 1;
    },
    { flush: "sync" },
  );

  const sheetGridRef = shallowRef<InstanceType<typeof SheetGrid> | null>(null);
  function setSheetGridRef(value: Element | ComponentPublicInstance | null): void {
    sheetGridRef.value = value as InstanceType<typeof SheetGrid> | null;
    options.setGridNavigator(value);
  }

  const activeSheetDisplay = useSheetDisplaySnapshot({
    getSheet: options.getActiveSheet,
    getEvaluator: options.getEvaluator,
    getRevision: options.getWorkbookRevision,
    getStructureRevision: options.getStructureRevision,
    getMutationDelta: options.getSheetMutationDelta,
    getDateSystem: () => options.getWorkbook().dateSystem,
    getTheme: () => options.getWorkbook().theme,
  });

  function showImageFeedback(key: MessageKey): void {
    if (key === "image.unchanged" || key === "clipboard.readyToMove") {
      options.notify("info", t(key));
    } else if (
      key === "image.inserted" ||
      key === "image.copied" ||
      key === "image.convertedToFloating"
    ) {
      options.notify("success", t(key));
    } else {
      options.notify("error", t(key));
    }
  }

  function focusFormulaBarOrGrid(): void {
    if (showFormulaBar.value) formulaBarRef.value?.focus({ preserveSelection: true });
    else focusCellEditor();
  }

  function setShowFormulaBar(visible: boolean): void {
    if (showFormulaBar.value === visible || (!visible && cellEditSession.state.composing)) return;
    const transferDraft =
      !visible && cellEditSession.state.active && cellEditSession.state.surface === "formula-bar";
    if (transferDraft) cellEditSession.activateSurface("grid");
    showFormulaBar.value = visible;
    if (transferDraft) void nextTick(focusCellEditor);
  }

  function setPictureSelection(id: string | null, ids: string[]): void {
    selectedPictureId.value = id;
    selectedPictureIds.value = ids;
  }

  function setOwnedPicturePathIfSheet(path: PictureGroupPath | null, owner: Sheet): void {
    if (owner === options.getActiveSheet()) selectedOwnedPicturePath.value = path;
  }

  return {
    gridId,
    zoom,
    showFormulaBar,
    showHeaders,
    showGridLines,
    showAxisQuickTools,
    eyeComfortEnabled,
    highlightEnabled,
    highlightColor,
    splitActive,
    encryptDocumentVisible,
    fullscreen,
    fullscreenAvailable,
    toggleFullscreen,
    horizontalScrollState,
    updateHorizontalScrollState,
    formulaBarRef,
    findDialogVisible,
    findDialogRef,
    findMode: findMode as Ref<WorkbookFindMode>,
    shapeObjectFormatPaneRef,
    pictureFormatComponentRef,
    setFindDialogRef,
    restoreSearchFocus,
    picturePreviewOnDoubleClick,
    selectedPictureId,
    selectedPictureIds,
    pictureAlignmentReference,
    selectedOwnedPicturePath,
    selectedPicture,
    pictureOwnerGeneration,
    sheetGridRef,
    setSheetGridRef,
    activeSheetDisplay,
    showImageFeedback,
    focusFormulaBarOrGrid,
    setShowFormulaBar,
    setPictureSelection,
    setOwnedPicturePathIfSheet,
  };
}
