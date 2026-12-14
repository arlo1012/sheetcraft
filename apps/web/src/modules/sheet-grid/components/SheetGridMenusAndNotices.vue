<script setup lang="ts">
import { defineAsyncComponent, ref } from "vue";
import type { CellFillMode } from "@sheetcraft/core/cell-autofill";
import type { GridPasteSpecialOptions } from "@sheetcraft/core/clipboard";
import {
  MAX_COLUMN_WIDTH,
  MAX_ROW_HEIGHT,
  MIN_COLUMN_WIDTH,
  MIN_ROW_HEIGHT,
  type CellAddress,
  type CellNote,
  type CellNoteBox,
  type CellRange,
  type ImageTransform,
  type Sheet,
  type SheetDimensionAxis,
} from "@sheetcraft/core/workbook";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import type { SheetGeometry } from "@sheetcraft/sheet-engine/geometry";
import { useAppI18n } from "../../../shared/i18n";
import type { PictureSourcePresentation } from "../../sheet-images/picture-source-presentation";
import type { SheetRenderFrame } from "../../sheet-rendering/sheet-render-frame";
import type { GridFillSession } from "../auto-fill-contracts";
import type { PendingContextFill } from "../composables/useSheetAutoFill";
import type {
  AxisContextMenuState,
  CellContextMenuState,
} from "../composables/useSheetGridContextMenus";
import type {
  SheetClipboardHandler,
  SheetContextAction,
  SheetContextMenuState,
} from "../context-menu-contracts";
import type { SheetNoteActions } from "../sheet-note-actions";
import SheetCellErrorMenu, { type CellErrorDescription } from "./SheetCellErrorMenu.vue";
import SheetCellNotice from "./SheetCellNotice.vue";
import type SheetNotePreviewType from "./SheetNotePreview.vue";

const SheetAxisContextMenu = defineAsyncComponent(() => import("./SheetAxisContextMenu.vue"));
const SheetCellContextMenu = defineAsyncComponent(() => import("./SheetCellContextMenu.vue"));
const SheetAutoFillOptions = defineAsyncComponent(() => import("./SheetAutoFillOptions.vue"));
const SheetFillDragContextMenu = defineAsyncComponent(
  () => import("./SheetFillDragContextMenu.vue"),
);
const PasteSpecialDialog = defineAsyncComponent(() => import("./PasteSpecialDialog.vue"));
const SheetImagePreview = defineAsyncComponent(
  () => import("../../sheet-images/components/SheetImagePreview.vue"),
);
const SheetNotePreview = defineAsyncComponent(() => import("./SheetNotePreview.vue"));

export type VisibleNotePreview = {
  key: string;
  address: CellAddress;
  origin: { x: number; y: number };
  note?: CellNote;
  draft?: { text: string; author: string; box?: CellNoteBox };
};

export type SheetGridImagePreviewView = {
  ownerId: number;
  altText: string;
  transform?: ImageTransform;
  frameSource?: PictureSourcePresentation;
};

defineProps<{
  renderFrame: SheetRenderFrame;
  sheet: Sheet;
  geometry: SheetGeometry;
  scale: number;
  readOnly: boolean;
  selectedRange: CellRange;
  activeCell: CellAddress;
  theme?: WorkbookTheme;
  contextMenuState?: SheetContextMenuState;
  inputError?: { address: CellAddress; title: string; message: string };
  activeCellError?: CellErrorDescription;
  errorMenuVisible: boolean;
  fillSession?: GridFillSession;
  fillOptionsPosition?: { x: number; y: number };
  pendingContextFill: PendingContextFill | null;
  pasteSpecialDialogOpen: boolean;
  pasteSpecialContext?: {
    localCopy: boolean;
    cutMode: boolean;
    canLink: boolean;
  };
  axisContextMenu?: AxisContextMenuState;
  cellContextMenu?: CellContextMenuState;
  clipboardMode: "copy" | "cut" | null;
  canPasteFormats: boolean;
  cutDisabledReason?: string;
  axisClipboard: SheetClipboardHandler;
  cellClipboard: SheetClipboardHandler;
  getAxisMaximum: (axis: SheetDimensionAxis) => number;
  dimensionReadOnly: (axis: SheetDimensionAxis) => boolean;
  axisOperationReadOnly: (axis: SheetDimensionAxis, operation: "insert" | "delete") => boolean;
  contextMenuHasHyperlink: boolean;
  hyperlinkEditDisabled: boolean;
  contextMenuGroupPivotField: boolean;
  contextMenuUngroupPivotField: boolean;
  contextMenuShowPivotDetails: boolean;
  contextMenuImageConversionDisabled: boolean;
  contextMenuHasNote: boolean;
  contextMenuHasComment: boolean;
  contextMenuCommentResolved: boolean;
  selectionReadOnly: boolean;
  objectsReadOnly: boolean;
  imagePreview?: SheetGridImagePreviewView;
  previewUrl?: string;
  imagePreviewCloseHandler: () => void;
  imageAssetUrls?: ReadonlyMap<string, string>;
  visibleNotes: readonly VisibleNotePreview[];
  noteError?: string;
  noteActions: SheetNoteActions;
}>();

const emit = defineEmits<{
  dismissInputError: [];
  convertErrorNumber: [];
  convertErrorNumberBatch: [];
  correctSheetErrors: [];
  ignoreCellErrors: [];
  ignoreAllCellErrors: [];
  editErrorFormulaBar: [];
  errorCheckOptions: [];
  selectFillMode: [mode: CellFillMode];
  fillDragContextMode: [mode: CellFillMode];
  fillDragContextTrend: [trend: "linear" | "growth"];
  fillDragContextFlashFill: [];
  fillDragContextClose: [restoreFocus: boolean];
  pasteSpecialConfirm: [options: GridPasteSpecialOptions];
  pasteSpecialCancel: [];
  contextAction: [action: SheetContextAction];
  axisInsert: [payload: { direction: "before" | "after"; count: number }];
  axisResize: [size: number];
  axisDelete: [];
  axisClear: [];
  axisClose: [restoreFocus: boolean];
  cellHyperlink: [action: "edit" | "open" | "remove"];
  pivotGroup: [ungroup: boolean];
  showPivotDetails: [];
  cellImageAction: [action: "float" | "preview"];
  cellNote: [action: "edit" | "delete"];
  cellComment: [action: "new" | "reply" | "resolve" | "delete"];
  cellClear: [];
  cellClose: [restoreFocus: boolean];
  notePreviewEnter: [];
  notePreviewLeave: [];
}>();

const { t } = useAppI18n();
const notePreviewRefs = ref<(InstanceType<typeof SheetNotePreviewType> | null)[]>([]);

defineExpose({
  notePreviewRefs,
});
</script>

<template>
  <SheetCellNotice
    v-if="inputError"
    tone="warning"
    data-sheet-input-error-notice
    :frame="renderFrame"
    :address="inputError.address"
    :title="inputError.title"
    :message="inputError.message"
    :close-label="t('dataTools.duplicates.closeRejection')"
    @close="emit('dismissInputError')"
  />
  <SheetCellErrorMenu
    :frame="renderFrame"
    :description="activeCellError"
    :active-cell="activeCell"
    :visible="errorMenuVisible"
    :read-only="readOnly"
    @convert-number="emit('convertErrorNumber')"
    @convert-number-batch="emit('convertErrorNumberBatch')"
    @correct-sheet="emit('correctSheetErrors')"
    @ignore="emit('ignoreCellErrors')"
    @ignore-all="emit('ignoreAllCellErrors')"
    @edit-formula-bar="emit('editErrorFormulaBar')"
    @options="emit('errorCheckOptions')"
  />
  <SheetAutoFillOptions
    v-if="fillSession && fillOptionsPosition"
    :position="fillOptionsPosition"
    :current-mode="fillSession.mode"
    :available-modes="fillSession.availableModes"
    :scale="scale"
    @select="emit('selectFillMode', $event)"
  />
  <SheetFillDragContextMenu
    v-if="pendingContextFill"
    :client-x="pendingContextFill.clientX"
    :client-y="pendingContextFill.clientY"
    :available-modes="pendingContextFill.plan.availableModes"
    :linear-trend-available="pendingContextFill.linearTrendAvailable"
    :growth-trend-available="pendingContextFill.growthTrendAvailable"
    :flash-fill-available="pendingContextFill.flashFillAvailable"
    @select-mode="emit('fillDragContextMode', $event)"
    @select-trend="emit('fillDragContextTrend', $event)"
    @select-flash-fill="emit('fillDragContextFlashFill')"
    @close="emit('fillDragContextClose', $event)"
  />
  <PasteSpecialDialog
    v-if="pasteSpecialDialogOpen && pasteSpecialContext"
    :visible="pasteSpecialDialogOpen"
    :local-copy="pasteSpecialContext.localCopy"
    :cut-mode="pasteSpecialContext.cutMode"
    :can-link="pasteSpecialContext.canLink"
    @confirm="emit('pasteSpecialConfirm', $event)"
    @cancel="emit('pasteSpecialCancel')"
  />
  <SheetAxisContextMenu
    v-if="axisContextMenu"
    :axis="axisContextMenu.axis"
    :state="contextMenuState"
    :sheet="sheet"
    :range="selectedRange"
    :paste-special-disabled="clipboardMode === 'cut'"
    :paste-formats-disabled="!canPasteFormats"
    :cut-disabled-reason="cutDisabledReason"
    @action="emit('contextAction', $event)"
    :clipboard="axisClipboard"
    :selection-count="axisContextMenu.count"
    :max-before-count="getAxisMaximum(axisContextMenu.axis) - axisContextMenu.index"
    :max-after-count="
      getAxisMaximum(axisContextMenu.axis) - axisContextMenu.index - axisContextMenu.count
    "
    :current-size="
      axisContextMenu.count === 1
        ? axisContextMenu.axis === 'row'
          ? geometry.getRowHeight(axisContextMenu.index)
          : geometry.getColumnWidth(axisContextMenu.index)
        : undefined
    "
    :minimum-size="axisContextMenu.axis === 'row' ? MIN_ROW_HEIGHT : MIN_COLUMN_WIDTH"
    :maximum-size="axisContextMenu.axis === 'row' ? MAX_ROW_HEIGHT : MAX_COLUMN_WIDTH"
    :anchor="axisContextMenu.anchor"
    :read-only="readOnly"
    :dimension-read-only="dimensionReadOnly(axisContextMenu.axis)"
    :insert-read-only="axisOperationReadOnly(axisContextMenu.axis, 'insert')"
    :delete-read-only="axisOperationReadOnly(axisContextMenu.axis, 'delete')"
    @insert="emit('axisInsert', $event)"
    @resize="emit('axisResize', $event)"
    @delete="emit('axisDelete')"
    @clear="emit('axisClear')"
    @close="emit('axisClose', $event)"
  />
  <SheetCellContextMenu
    v-if="cellContextMenu"
    :anchor="cellContextMenu.anchor"
    :has-hyperlink="contextMenuHasHyperlink"
    :hyperlink-disabled="hyperlinkEditDisabled"
    @hyperlink="emit('cellHyperlink', $event)"
    :state="contextMenuState"
    :sheet="sheet"
    :range="selectedRange"
    @action="emit('contextAction', $event)"
    :group-pivot-field="contextMenuGroupPivotField"
    :ungroup-pivot-field="contextMenuUngroupPivotField"
    @group-pivot-field="emit('pivotGroup', false)"
    @ungroup-pivot-field="emit('pivotGroup', true)"
    :show-pivot-details="contextMenuShowPivotDetails"
    @show-pivot-details="emit('showPivotDetails')"
    :has-image="Boolean(cellContextMenu.imageAddress)"
    :image-conversion-disabled="contextMenuImageConversionDisabled"
    :has-note="contextMenuHasNote"
    :has-comment="contextMenuHasComment"
    :comment-resolved="contextMenuCommentResolved"
    :read-only="readOnly"
    :content-read-only="selectionReadOnly"
    :paste-special-disabled="clipboardMode === 'cut'"
    :paste-formats-disabled="!canPasteFormats"
    :cut-disabled-reason="cutDisabledReason"
    :clipboard="cellClipboard"
    @convert-image-to-floating="emit('cellImageAction', 'float')"
    @preview-image="emit('cellImageAction', 'preview')"
    @edit-note="emit('cellNote', 'edit')"
    @delete-note="emit('cellNote', 'delete')"
    @new-comment="emit('cellComment', 'new')"
    @reply-comment="emit('cellComment', 'reply')"
    @toggle-comment-resolved="emit('cellComment', 'resolve')"
    @delete-comment="emit('cellComment', 'delete')"
    @clear="emit('cellClear')"
    @close="emit('cellClose', $event)"
  />
  <SheetImagePreview
    v-if="imagePreview && previewUrl"
    :key="imagePreview.ownerId"
    :src="previewUrl"
    :alt-text="imagePreview.altText"
    :transform="imagePreview.transform"
    :frame-source="imagePreview.frameSource"
    :theme="theme"
    :asset-urls="imageAssetUrls"
    @close="imagePreviewCloseHandler"
  />
  <SheetNotePreview
    v-for="preview in visibleNotes"
    :key="preview.key"
    ref="notePreviewRefs"
    :address="preview.address"
    :origin="preview.origin"
    :scale="scale"
    :note="preview.note"
    :draft="preview.draft"
    :error="preview.draft ? noteError : undefined"
    :read-only="objectsReadOnly"
    @enter="emit('notePreviewEnter')"
    @leave="emit('notePreviewLeave')"
    :actions="noteActions"
  />
</template>
