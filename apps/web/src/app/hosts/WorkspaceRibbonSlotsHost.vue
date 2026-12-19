<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from "vue";
import { canUseSheetPermission, isPictureGroup } from "@sheetcraft/core";
import type { CellAddress, CellRange, Sheet } from "@sheetcraft/core/workbook";
import type { SelectionMode } from "@sheetcraft/sheet-engine/selection";
import type { useCellStylesController } from "../../modules/cell-styles/useCellStylesController";
import type { useDataToolsController } from "../../modules/data-tools/useDataToolsController";
import type { useFormulaToolsController } from "../../modules/formula-tools/useFormulaToolsController";
import HomeFormatToolbar from "../../modules/home-tools/components/HomeFormatToolbar.vue";
import type { usePageDecorationActions } from "../../modules/page-decorations/usePageDecorationActions";
import type { usePageThemeController } from "../../modules/page-layout/usePageThemeController";
import type { useProtectionController } from "../../modules/review-tools/useProtectionController";
import type { useReviewController } from "../../modules/review-tools/useReviewController";
import type { createAxisToolActions } from "../../modules/sheet-grid/axis-tool-actions";
import type { createCellOperationActions } from "../../modules/sheet-grid/cell-operation-actions";
import RowColumnOperationsMenu from "../../modules/sheet-grid/components/RowColumnOperationsMenu.vue";
import type PictureOwnedLeafRibbonType from "../../modules/sheet-images/components/PictureOwnedLeafRibbon.vue";
import type PictureToolbarType from "../../modules/sheet-images/components/PictureToolbar.vue";
import type { usePictureAssetTools } from "../../modules/sheet-images/usePictureAssetTools";
import type { usePictureCellConversion } from "../../modules/sheet-images/usePictureCellConversion";
import type { usePictureTools } from "../../modules/sheet-images/usePictureTools";
import type { useSheetImageActions } from "../../modules/sheet-images/useSheetImageActions";
import type { useTableStylesController } from "../../modules/table-styles/useTableStylesController";
import type { useWordProofreading } from "../../modules/text-proofreading/useWordProofreading";
import CsvFileActions from "../../modules/workbook-csv/components/CsvFileActions.vue";
import type { useWorkbookCsvActions } from "../../modules/workbook-csv/useWorkbookCsvActions";
import WorkbookFileActions from "../../modules/workbook-persistence/components/WorkbookFileActions.vue";
import type { useWorkbookFileActions } from "../../modules/workbook-persistence/useWorkbookFileActions";
import type { useWorkbookPersistence } from "../../modules/workbook-persistence/useWorkbookPersistence";
import XlsxFileActions from "../../modules/workbook-xlsx/components/XlsxFileActions.vue";
import type { useWorkbookXlsxActions } from "../../modules/workbook-xlsx/useWorkbookXlsxActions";
import WorksheetOperationsMenu from "../../modules/workbook/components/WorksheetOperationsMenu.vue";
import type { useCellEditSession } from "../../shared/cell-editing/useCellEditSession";
import type { MessageKey } from "../../shared/i18n";
import SpreadsheetRibbon from "../SpreadsheetRibbon.vue";
import type { useSpreadsheetWorkspaceController } from "../composables/useSpreadsheetWorkspaceController";
import type { useWorkspaceCharts } from "../composables/useWorkspaceCharts";
import type { useWorkspaceEquationEditing } from "../composables/useWorkspaceEquationEditing";
import type { useWorkspaceInertState } from "../composables/useWorkspaceInertState";
import type { useWorkspaceInsertCapture } from "../composables/useWorkspaceInsertCapture";
import type { useWorkspacePageLayout } from "../composables/useWorkspacePageLayout";
import type { useWorkspacePictureFormat } from "../composables/useWorkspacePictureFormat";
import type { useWorkspacePivotAndObjects } from "../composables/useWorkspacePivotAndObjects";
import type { useWorkspaceRibbonActions } from "../composables/useWorkspaceRibbonActions";
import type { useWorkspaceShapeClipboard } from "../composables/useWorkspaceShapeClipboard";
import type { useWorkspaceShapeFormat } from "../composables/useWorkspaceShapeFormat";
import type { useWorkspaceViewState } from "../composables/useWorkspaceViewState";

const loadFormulaToolbar = () =>
  import("../../modules/formula-tools/components/FormulaToolbar.vue");
const FormulaToolbar = defineAsyncComponent(loadFormulaToolbar);
const ProofreadingToolbar = defineAsyncComponent(
  () => import("../../modules/text-proofreading/components/ProofreadingToolbar.vue"),
);
const ReviewToolbar = defineAsyncComponent(
  () => import("../../modules/review-tools/components/ReviewToolbar.vue"),
);
const TableToolsToolbar = defineAsyncComponent(
  () => import("../../modules/table-styles/components/TableToolsToolbar.vue"),
);
const DataToolbar = defineAsyncComponent(
  () => import("../../modules/data-tools/components/DataToolbar.vue"),
);
const ViewToolbar = defineAsyncComponent(
  () => import("../../modules/view-tools/components/ViewToolbar.vue"),
);
const PageThemeMenu = defineAsyncComponent(
  () => import("../../modules/page-layout/components/PageThemeMenu.vue"),
);
const PageBackgroundMenu = defineAsyncComponent(
  () => import("../../modules/page-decorations/components/PageBackgroundMenu.vue"),
);
const PictureToolbar = defineAsyncComponent(
  () => import("../../modules/sheet-images/components/PictureToolbar.vue"),
);
const PictureGroupRibbon = defineAsyncComponent(
  () => import("../../modules/sheet-images/components/PictureGroupRibbon.vue"),
);
const PictureOwnedLeafRibbon = defineAsyncComponent(
  () => import("../../modules/sheet-images/components/PictureOwnedLeafRibbon.vue"),
);
const SparklineToolsToolbar = defineAsyncComponent(
  () => import("../../modules/sparklines/components/SparklineToolsToolbar.vue"),
);
const PivotAnalysisToolbar = defineAsyncComponent(
  () => import("../../modules/pivot-tables/components/PivotAnalysisToolbar.vue"),
);
const PivotDesignToolbar = defineAsyncComponent(
  () => import("../../modules/pivot-tables/components/PivotDesignToolbar.vue"),
);
const TableStyleGallery = defineAsyncComponent(
  () => import("../../modules/table-styles/components/TableStyleGallery.vue"),
);
const SlicerToolbar = defineAsyncComponent(
  () => import("../../modules/slicers/components/SlicerToolbar.vue"),
);
const ChartElementsToolbar = defineAsyncComponent(
  () => import("../../modules/charts/components/ChartElementsToolbar.vue"),
);
const ShapeTextRibbonTools = defineAsyncComponent(
  () => import("../../modules/sheet-drawings/components/ShapeTextRibbonTools.vue"),
);
const ShapeToolsToolbar = defineAsyncComponent(
  () => import("../../modules/sheet-drawings/components/ShapeToolsToolbar.vue"),
);
const EquationTools = defineAsyncComponent(
  () => import("../../modules/sheet-drawings/equation/EquationTools.vue"),
);
const InsertToolbar = defineAsyncComponent(
  () => import("../../modules/insert-tools/components/InsertToolbar.vue"),
);
const PageWatermarkMenu = defineAsyncComponent(
  () => import("../../modules/page-decorations/components/PageWatermarkMenu.vue"),
);
const PageToolbar = defineAsyncComponent(
  () => import("../../modules/page-layout/components/PageToolbar.vue"),
);
const TableStylesMenu = defineAsyncComponent(
  () => import("../../modules/table-styles/components/TableStylesMenu.vue"),
);

const props = defineProps<{
  activeSheet: Sheet;
  sheets: Sheet[];
  activeAddress: CellAddress;
  activeSelectionRange: CellRange;
  activeSelectionMode: SelectionMode;
  workbookGeneration: number;
  workbookRevision: number;
  locale: string;
  t: (key: MessageKey) => string;
  cellEditSession: ReturnType<typeof useCellEditSession>;
  controller: ReturnType<typeof useSpreadsheetWorkspaceController>;
  viewState: ReturnType<typeof useWorkspaceViewState>;
  inertState: ReturnType<typeof useWorkspaceInertState>;
  ribbonActions: ReturnType<typeof useWorkspaceRibbonActions>;
  axisTools: ReturnType<typeof createAxisToolActions>;
  cellOperationActions: ReturnType<typeof createCellOperationActions>;
  cellStyleActions: ReturnType<typeof useCellStylesController>;
  tableActions: ReturnType<typeof useTableStylesController>;
  formulaTools: ReturnType<typeof useFormulaToolsController>;
  pivotAndObjects: ReturnType<typeof useWorkspacePivotAndObjects>;
  equationEditing: ReturnType<typeof useWorkspaceEquationEditing>;
  shapeFormat: ReturnType<typeof useWorkspaceShapeFormat>;
  shapeClipboard: ReturnType<typeof useWorkspaceShapeClipboard>;
  pictureTools: ReturnType<typeof usePictureTools>;
  pictureAssetTools: ReturnType<typeof usePictureAssetTools>;
  pictureCellConversion: ReturnType<typeof usePictureCellConversion>;
  pictureFormat: ReturnType<typeof useWorkspacePictureFormat>;
  selectedOwnedPictureLeaf: ReturnType<
    typeof useWorkspacePictureFormat
  >["selectedOwnedPictureLeaf"]["value"];
  pictureSourceRibbonOwner: ReturnType<
    typeof useWorkspacePictureFormat
  >["pictureSourceRibbonOwner"]["value"];
  wordArtInsertHandler: ReturnType<
    typeof useWorkspaceShapeClipboard
  >["wordArtInsertHandler"]["value"];
  imageActions: ReturnType<typeof useSheetImageActions>;
  imageAssetUrls: ReadonlyMap<string, string>;
  imageBusy: boolean;
  charts: ReturnType<typeof useWorkspaceCharts>;
  insertCapture: ReturnType<typeof useWorkspaceInsertCapture>;
  wordProofreading: ReturnType<typeof useWordProofreading>;
  reviewActions: ReturnType<typeof useReviewController>;
  protectionActions: ReturnType<typeof useProtectionController>;
  pageLayout: ReturnType<typeof useWorkspacePageLayout>;
  pageThemeController: ReturnType<typeof usePageThemeController>;
  decorations: ReturnType<typeof usePageDecorationActions>;
  dataTools: ReturnType<typeof useDataToolsController>;
  openDuplicateErrorOptions: () => void;
  persistence: ReturnType<typeof useWorkbookPersistence>;
  saveError: ReturnType<typeof useWorkbookPersistence>["error"]["value"];
  fileActions: ReturnType<typeof useWorkbookFileActions>;
  xlsxActions: ReturnType<typeof useWorkbookXlsxActions>;
  csvActions: ReturnType<typeof useWorkbookCsvActions>;
}>();

const pictureToolbarRef = ref<InstanceType<typeof PictureToolbarType> | null>(null);
const pictureOwnedLeafRibbonRef = ref<InstanceType<typeof PictureOwnedLeafRibbonType> | null>(null);

defineExpose({
  getEffectsTrigger(mode: "owned" | "standalone"): HTMLElement | null {
    return mode === "owned"
      ? (pictureOwnedLeafRibbonRef.value?.getEffectsTrigger() ?? null)
      : (pictureToolbarRef.value?.getEffectsTrigger() ?? null);
  },
});

const {
  controller,
  viewState,
  inertState,
  ribbonActions,
  cellStyleActions,
  tableActions,
  formulaTools,
  pivotAndObjects,
  equationEditing,
  shapeFormat,
  shapeClipboard,
  pictureTools,
  pictureAssetTools,
  pictureCellConversion,
  pictureFormat,
  imageActions,
  charts,
  insertCapture,
  wordProofreading,
  reviewActions,
  protectionActions,
  pageLayout,
  pageThemeController,
  decorations,
  dataTools,
  persistence,
  fileActions,
  xlsxActions,
  csvActions,
  cellEditSession,
} = props;

const ribbonStyle = computed(() => {
  const cell = controller.activeSelectionStyle.value;
  const { active, surface, owner } = cellEditSession.state;
  if (!active || surface !== "grid" || !owner) return cell;
  const base = viewState.activeSheetDisplay.value.getCellStyle(owner.address);
  const selection = cellEditSession.getSelectionFormatState(base);
  if (!selection.canFormat) return cell;
  const toggle = (
    key: "bold" | "italic" | "underline" | "strikethrough",
  ): "on" | "off" | "mixed" =>
    selection.mixed[key] ? "mixed" : selection.style[key] ? "on" : "off";
  return {
    ...cell,
    bold: toggle("bold"),
    italic: toggle("italic"),
    underline: toggle("underline"),
    strikethrough: toggle("strikethrough"),
  };
});
</script>

<template>
  <SpreadsheetRibbon
    :has-chart="!!charts.chartObjectContext.value"
    :has-slicer="!!pivotAndObjects.selectedSlicer.value"
    :has-sparkline="!!pivotAndObjects.sparklineToolContext.value"
    :has-image="!!viewState.selectedPicture.value"
    :has-shape="!!shapeFormat.shapeObjectControls.snapshot.value?.paths.length"
    :before-shape-context-change="shapeFormat.beforeShapeContextChange"
    :has-shape-text="
      !!shapeFormat.shapeRibbonSnapshot.value &&
      (shapeFormat.shapeRibbonSnapshot.value.values.fontSizePt !== undefined ||
        shapeFormat.shapeRibbonSnapshot.value.mixedFields?.includes('fontSizePt') === true)
    "
    :shape-text-session-id="shapeFormat.shapeTextEdit.snapshot.value?.sessionId"
    :shape-context-key="
      JSON.stringify([
        activeSheet.id,
        workbookGeneration,
        shapeFormat.selectedShapeObjectPaths.value,
      ])
    "
    :has-equation="!!equationEditing.equationEdit.snapshot.value"
    :pivot-id="pivotAndObjects.activePivot.value?.id"
    :has-table="!!tableActions.activeTable.value"
    :edit-session-id="cellEditSession.id"
    :prefetch-formulas="loadFormulaToolbar"
    :inert="inertState.ribbonInert.value"
  >
    <template v-if="$slots['quick-actions']" #quick-actions>
      <slot
        name="quick-actions"
        :bold="ribbonStyle.bold === 'on'"
        :italic="ribbonStyle.italic === 'on'"
      />
    </template>
    <template #recovery><slot name="recovery" /></template>
    <template #home-tools="{ openDataTools }">
      <HomeFormatToolbar
        :open-data-tools="openDataTools"
        :has-table="!!tableActions.activeTable.value"
        :print-disabled="inertState.workspaceBusy.value"
        :hyperlink-disabled="inertState.hyperlinkInsertDisabled.value"
        :image-disabled="inertState.objectEditDisabled.value"
        :theme="inertState.workbookTheme.value"
        :state="ribbonStyle"
        :disabled="!controller.isFormattingSupported.value || inertState.protectedFormatting.value"
        :conditional-formatting-disabled="inertState.activeSheetProtected.value"
        :read-only="inertState.activeSheetProtected.value"
        :format-painter-active="controller.formatPainterActive.value"
        :format-painter-sticky="controller.formatPainterSticky.value"
        :data-state="controller.dataToolState.value"
        :merge-state="controller.mergeState.value"
        :edit-session-id="cellEditSession.id"
        :cell-styles="cellStyleActions.customStyles.value"
        :table-styles="tableActions.customStyles.value"
        :pivot-table-styles="tableActions.customPivotStyles.value"
        :selected-table-style-id="tableActions.activeTable.value?.style.id"
        :selected-table-style-color="tableActions.activeTable.value?.style.accentColor"
      >
        <template #row-column-tools>
          <RowColumnOperationsMenu
            :sheet="activeSheet"
            :range="activeSelectionRange"
            :edit-session-id="cellEditSession.id"
            :disabled="inertState.axisToolsDisabled.value"
            @resize="axisTools.resize"
            @auto-fit="axisTools.autoFit"
            @standard-width="axisTools.standardWidth"
            @visibility="axisTools.visibility"
            @cell-operation="cellOperationActions.cellOperation"
            @delete-empty-rows="cellOperationActions.deleteEmptyRows"
            @insert="cellEditSession.finish() && controller.insertAxis($event)"
            @delete="cellEditSession.finish() && controller.deleteAxis($event)"
          />
        </template>
        <template #worksheet-tools>
          <WorksheetOperationsMenu
            :sheets="sheets"
            :active-sheet-id="activeSheet.id"
            :disabled="inertState.workspaceBusy.value || protectionActions.structureProtected.value"
            @add="cellEditSession.finish() && controller.addSheet()"
            @duplicate="cellEditSession.finish() && controller.duplicateSheet($event)"
            @rename="cellEditSession.finish() && controller.renameSheet($event)"
            @move="cellEditSession.finish() && controller.moveSheet($event)"
            @delete="cellEditSession.finish() && controller.deleteSheet($event)"
            @update-properties="ribbonActions.changeSheetProperties"
            @restore="cellEditSession.finish() && controller.restoreSheet($event)"
            @unhide-multiple="cellEditSession.finish() && controller.unhideSelectedSheets($event)"
          />
        </template>
      </HomeFormatToolbar>
    </template>
    <template #formulas-tools>
      <FormulaToolbar
        :actions="formulaTools"
        :disabled="formulaTools.disabled.value"
        :edit-session-id="cellEditSession.id"
        :recent-functions="formulaTools.recentFunctions.value"
        :name-creation-enabled="!formulaTools.disabled.value"
        :calculation-settings="formulaTools.calculationSettings.value"
        :show-formulas="formulaTools.showFormulas.value"
        :has-audit-arrows="formulaTools.hasAuditArrows.value"
        :watch-window-open="formulaTools.watchWindowVisible.value"
      />
    </template>
    <template #pivot-analysis-tools>
      <PivotAnalysisToolbar
        :actions="ribbonActions.pivotAnalysisActions"
        v-if="pivotAndObjects.activePivot.value"
        :table="pivotAndObjects.activePivot.value"
        :disabled="pivotAndObjects.pivotDisabled.value"
        :fields-visible="pivotAndObjects.pivotFieldsVisible.value"
        :active-field="pivotAndObjects.pivotActiveField.value?.name ?? ''"
        :group-enabled="pivotAndObjects.pivotGroupField.value !== undefined"
        :ungroup-enabled="
          pivotAndObjects.activePivot.value.groups?.some(
            (group) => group.field === pivotAndObjects.pivotGroupField.value,
          )
        "
        :slicer-disabled="!inertState.activeSheetCanEditObjects.value"
      />
    </template>
    <template #pivot-design-tools>
      <PivotDesignToolbar
        v-if="pivotAndObjects.activePivot.value"
        :table="pivotAndObjects.activePivot.value"
        :disabled="pivotAndObjects.pivotDisabled.value"
        @update="pivotAndObjects.pivotActions.update($event)"
      >
        <template #styles
          ><TableStyleGallery
            kind="pivot"
            :styles="pivotAndObjects.pivotStyles.value"
            :selected-style-id="
              pivotAndObjects.activePivot.value.styleId ?? pivotAndObjects.pivotStyles.value[0]?.id
            "
            compact
            layout="ribbon"
            :disabled="pivotAndObjects.pivotDisabled.value"
            @select="
              pivotAndObjects.pivotActions.update({
                ...pivotAndObjects.activePivot.value,
                styleId: $event.id,
              })
            "
            @edit="tableActions.openPivotStyle($event)"
            @delete="tableActions.deletePivotStyle"
        /></template>
      </PivotDesignToolbar>
    </template>
    <template #equation-tools>
      <EquationTools
        v-if="equationEditing.equationEdit.snapshot.value"
        :owner-id="equationEditing.equationEdit.snapshot.value.ownerId"
        :session-id="equationEditing.equationEdit.snapshot.value.sessionId"
        :locale="locale === 'zh-CN' ? 'zh-CN' : 'en-US'"
        :disabled="
          inertState.workspaceBusy.value || equationEditing.equationEdit.snapshot.value.composing
        "
        :restore-structured-available="!!equationEditing.equationEdit.snapshot.value.draft"
        :normal-text-active="equationEditing.equationEdit.snapshot.value.normalText"
        :source-mode="equationEditing.equationEdit.snapshot.value.mode"
        :selected-structure="equationEditing.equationEdit.selectedStructure.value"
        :selected-matrix-row="equationEditing.equationMatrixCell.value.row"
        :selected-matrix-column="equationEditing.equationMatrixCell.value.column"
        :placeholders-hidden="equationEditing.equationPlaceholdersHidden.value"
        :insert-template="equationEditing.insertEquationTemplate"
        :insert-symbol="equationEditing.insertEquationSymbol"
        :convert-fraction="
          (intent) => equationEditing.editEquationMathOption({ type: 'fraction-style', ...intent })
        "
        :edit-matrix="equationEditing.editEquationMathOption"
        :edit-source="() => equationEditing.equationEdit.callbacks.value?.sourceMode() ?? false"
        :edit-normal-text="equationEditing.insertEquationNormalText"
        :reload-structured="
          () => equationEditing.equationEdit.callbacks.value?.reloadStructured() ?? false
        "
        :hide-placeholders="
          (hidden) => {
            equationEditing.equationPlaceholdersHidden.value = hidden;
            return true;
          }
        "
        :finish="() => equationEditing.equationEdit.callbacks.value?.commit() ?? false"
      />
      <div
        v-if="equationEditing.equationEdit.snapshot.value?.sourceWarning"
        role="alert"
        data-equation-source-warning
        :data-equation-session="equationEditing.equationEdit.snapshot.value.sessionId"
        class="spreadsheet-workspace__equation-warning"
      >
        <p>{{ t("equation.sourceNotice") }}</p>
        <button
          type="button"
          @click="equationEditing.equationEdit.callbacks.value?.confirmSourceMode()"
        >
          {{ t("equation.source") }}
        </button>
        <button
          type="button"
          @click="equationEditing.equationEdit.callbacks.value?.dismissSourceWarning()"
        >
          {{ t("equation.cancel") }}
        </button>
      </div>
    </template>
    <template #shape-tools>
      <ShapeTextRibbonTools
        v-if="shapeFormat.shapeRibbonSnapshot.value"
        mode="drawing"
        :snapshot="shapeFormat.shapeRibbonSnapshot.value"
        :capabilities="shapeFormat.shapeRibbonCapabilities.value"
        :on-intent="shapeFormat.shapeRibbonIntent"
        :session-id="shapeFormat.shapeTextEdit.snapshot.value?.sessionId"
        :locale="locale === 'zh-CN' ? 'zh-CN' : 'en-US'"
        :t="pictureFormat.pictureFormatLabel"
        :load-paint-asset="shapeFormat.shapePaintAssets.load"
        :object-tools="shapeFormat.shapeRibbonObjectTools.value"
      />
      <ShapeToolsToolbar
        v-else-if="shapeFormat.shapeObjectControls.snapshot.value"
        :owner-key="shapeFormat.shapeObjectControls.snapshot.value.ownerKey"
        :disabled="shapeFormat.shapeObjectControls.snapshot.value.disabled"
        :can-flip="shapeFormat.shapeObjectControls.snapshot.value.canFlip"
        :can-rotate="shapeFormat.shapeObjectControls.snapshot.value.canRotate"
        :can-order="shapeFormat.shapeObjectControls.snapshot.value.canOrder"
        :can-format="shapeFormat.shapeObjectControls.snapshot.value.canFormat"
        :locale="locale === 'zh-CN' ? 'zh-CN' : 'en-US'"
        :unavailable-reason="t('common.unsupportedObjectOperation')"
        :action-handler="shapeFormat.shapeObjectControls.snapshot.value.actionHandler"
        :format-handler="shapeFormat.shapeObjectControls.snapshot.value.formatHandler"
        :selection-pane-handler="
          shapeFormat.shapeObjectControls.snapshot.value.selectionPaneHandler
        "
      />
    </template>
    <template #shape-text-tools>
      <ShapeTextRibbonTools
        v-if="shapeFormat.shapeRibbonSnapshot.value"
        mode="text"
        :snapshot="shapeFormat.shapeRibbonSnapshot.value"
        :capabilities="shapeFormat.shapeRibbonCapabilities.value"
        :on-intent="shapeFormat.shapeRibbonIntent"
        :session-id="shapeFormat.shapeTextEdit.snapshot.value?.sessionId"
        :locale="locale === 'zh-CN' ? 'zh-CN' : 'en-US'"
        :t="pictureFormat.pictureFormatLabel"
        :load-paint-asset="shapeFormat.shapePaintAssets.load"
      />
    </template>
    <template #image-tools>
      <PictureToolbar
        ref="pictureToolbarRef"
        :actions="ribbonActions.pictureToolbarActions"
        :restore-effects-focus-target="pictureFormat.pictureEffectsFocusReturn.value"
        :can-restore="pictureFormat.pictureOriginalResetOwner.value.available"
        :restore-handler="pictureFormat.pictureOriginalResetOwner.value.apply"
        :restore-unavailable-reason="pictureFormat.pictureOriginalResetOwner.value.reason"
        :alignment-reference="viewState.pictureAlignmentReference.value"
        v-if="viewState.selectedPicture.value && !isPictureGroup(viewState.selectedPicture.value)"
        :key="pictureFormat.pictureToolbarOwner.value?.key"
        :image="viewState.selectedPicture.value"
        :geometry="pictureFormat.pictureToolbarOwner.value?.geometry"
        :draft-owner-key="pictureFormat.pictureToolbarOwner.value?.draftKey"
        :appearance-draft-key="pictureFormat.pictureToolbarOwner.value?.appearanceDraftKey"
        :error="
          pictureTools.sizeFeedback.value
            ? t(pictureTools.sizeFeedback.value)
            : pictureTools.operationFeedback.value
              ? t(pictureTools.operationFeedback.value)
              : undefined
        "
        :selection-count="viewState.selectedPictureIds.value.length"
        :group-create-disabled="!canUseSheetPermission(activeSheet, 'editObjects')"
        :preview-on-double-click="viewState.picturePreviewOnDoubleClick.value"
        :busy="inertState.workspaceOrImageBusy.value"
        :disabled="
          inertState.workspaceBusy.value ||
          imageBusy ||
          pivotAndObjects.attachmentBusy.value ||
          insertCapture.captureBusy.value ||
          !inertState.selectedPicturesEditable.value
        "
        :resize-handler="pictureFormat.pictureToolbarOwner.value?.resize"
        :aspect-ratio-handler="pictureFormat.pictureToolbarOwner.value?.aspectRatio"
        :appearance-handler="pictureFormat.pictureToolbarOwner.value?.appearance"
        :pick-transparent-color="
          viewState.sheetGridRef.value?.canPickTransparentColor()
            ? viewState.sheetGridRef.value.startPictureTransparentColor
            : undefined
        "
        :effect-handler="pictureFormat.pictureToolbarOwner.value?.effect"
        :convert-handler="pictureFormat.pictureSourceRibbonOwner.value?.convert"
        :can-convert="pictureFormat.pictureSourceRibbonOwner.value?.canConvert"
        :replace-handler="pictureFormat.pictureSourceRibbonOwner.value?.replace"
        :can-replace="pictureFormat.pictureSourceRibbonOwner.value?.canReplace"
        :can-preview="pictureFormat.pictureSourceRibbonOwner.value?.canPreview"
        :preview-handler="pictureFormat.pictureSourceRibbonOwner.value?.preview"
        :can-annotate="pictureFormat.pictureSourceRibbonOwner.value?.canAnnotate"
        :annotate-handler="pictureFormat.pictureSourceRibbonOwner.value?.annotate"
        :can-crop="pictureFormat.pictureSourceRibbonOwner.value?.canCrop"
        :crop-handler="pictureFormat.pictureSourceRibbonOwner.value?.crop"
        @crop="viewState.sheetGridRef.value?.cropImage()"
        @restore="viewState.sheetGridRef.value?.restoreImage()"
        @replace="imageActions.requestReplace(viewState.selectedPicture.value.id)"
        @annotate="pictureFormat.pictureDialogs.openAnnotation"
        @preview="viewState.sheetGridRef.value?.previewSelectedPicture()"
        @convert-to-cell="pictureCellConversion.request(viewState.selectedPicture.value.id)"
      />
      <PictureOwnedLeafRibbon
        ref="pictureOwnedLeafRibbonRef"
        :restore-effects-focus-target="pictureFormat.pictureEffectsFocusReturn.value"
        :can-restore="pictureFormat.pictureOriginalResetOwner.value.available"
        :restore-handler="pictureFormat.pictureOriginalResetOwner.value.apply"
        :restore-unavailable-reason="pictureFormat.pictureOriginalResetOwner.value.reason"
        v-if="selectedOwnedPictureLeaf && pictureSourceRibbonOwner"
        :key="pictureSourceRibbonOwner.displayKey"
        :display-owner-key="pictureSourceRibbonOwner.displayKey"
        :image="selectedOwnedPictureLeaf.node"
        :busy="inertState.workspaceOrImageBusy.value"
        :owner-key="pictureSourceRibbonOwner.key"
        :appearance-handler="pictureSourceRibbonOwner.appearance"
        :pick-transparent-color="
          viewState.sheetGridRef.value?.canPickTransparentColor()
            ? viewState.sheetGridRef.value.startPictureTransparentColor
            : undefined
        "
        :effect-handler="pictureSourceRibbonOwner.effect"
        :replace-handler="pictureSourceRibbonOwner.replace"
        :format-handler="pictureSourceRibbonOwner.format"
        :can-replace="pictureSourceRibbonOwner.canReplace"
        :can-preview="pictureSourceRibbonOwner.canPreview"
        :preview-handler="pictureSourceRibbonOwner.preview"
        :convert-handler="pictureSourceRibbonOwner.convert"
        :can-convert="pictureSourceRibbonOwner.canConvert"
        :can-annotate="pictureSourceRibbonOwner.canAnnotate"
        :annotate-handler="pictureSourceRibbonOwner.annotate"
        :can-crop="pictureSourceRibbonOwner.canCrop"
        :crop-handler="pictureSourceRibbonOwner.crop"
        @compress="pictureFormat.pictureDialogs.openCompression"
        @batch-size="pictureFormat.pictureDialogs.openBatchSize"
        @export="pictureAssetTools.exportPictures"
        :disabled="
          inertState.workspaceBusy.value || imageBusy || !inertState.selectedPicturesEditable.value
        "
      />
      <PictureGroupRibbon
        :alignment-reference="viewState.pictureAlignmentReference.value"
        @reference="viewState.pictureAlignmentReference.value = $event"
        v-if="
          viewState.selectedPicture.value &&
          isPictureGroup(viewState.selectedPicture.value) &&
          (viewState.selectedOwnedPicturePath.value?.length ?? 0) <= 1
        "
        :key="pictureFormat.pictureToolbarOwner.value?.key"
        :image="viewState.selectedPicture.value"
        :geometry="pictureFormat.pictureToolbarOwner.value?.geometry"
        :draft-owner-key="pictureFormat.pictureToolbarOwner.value?.draftKey"
        :error="
          pictureTools.sizeFeedback.value
            ? t(pictureTools.sizeFeedback.value)
            : pictureTools.operationFeedback.value
              ? t(pictureTools.operationFeedback.value)
              : undefined
        "
        :selection-count="viewState.selectedPictureIds.value.length"
        :group-create-disabled="!inertState.activeSheetCanEditObjects.value"
        @compress="pictureFormat.pictureDialogs.openCompression"
        @batch-size="pictureFormat.pictureDialogs.openBatchSize"
        :disabled="
          inertState.workspaceBusy.value || imageBusy || !inertState.selectedPicturesEditable.value
        "
        :resize-handler="pictureFormat.pictureToolbarOwner.value?.resize"
        :aspect-ratio-handler="pictureFormat.pictureToolbarOwner.value?.aspectRatio"
        @group="pictureFormat.performPictureGroup()"
        @ungroup="pictureFormat.performPictureGroup(true)"
        @layer="pictureTools.layer"
        @align="
          (action, reference) =>
            viewState.sheetGridRef.value?.arrangePictures(
              viewState.selectedPictureIds.value,
              action,
              reference,
            )
        "
        @rotate="viewState.sheetGridRef.value?.rotateImage($event)"
        @flip="viewState.sheetGridRef.value?.flipImage($event)"
        @selection-pane="pictureTools.paneVisible.value = !pictureTools.paneVisible.value"
        @format="pictureFormat.openOwnedPictureFormat()"
      />
    </template>
    <template #chart-tools>
      <ChartElementsToolbar
        v-if="charts.chartObjectContext.value"
        :key="charts.chartObjectContext.value.drawing.id"
        :chart="charts.chartObjectContext.value.drawing.chart"
        :disabled="inertState.workspaceBusy.value || charts.chartObjectContext.value.disabled"
        :apply="charts.chartObjectContext.value.apply"
        :apply-design="charts.chartObjectContext.value.applyDesign"
        :apply-layout="charts.chartObjectContext.value.applyLayout"
        :preview-layout="charts.chartObjectContext.value.previewLayout"
        :apply-and-run="charts.chartObjectContext.value.applyAndRun"
        :on-edit="charts.chartObjectContext.value.edit"
        :on-source="charts.chartObjectContext.value.source"
        :on-switch-direction="charts.chartObjectContext.value.switchDirection"
        :on-format="charts.chartObjectContext.value.format"
        :apply-and-format="charts.chartObjectContext.value.applyAndFormat"
        :format-target="charts.chartFormatTarget.value"
        :format-targets="charts.chartFormatChoices.value"
      />
    </template>
    <template #slicer-tools>
      <SlicerToolbar
        v-if="pivotAndObjects.selectedSlicer.value"
        :drawing="pivotAndObjects.selectedSlicer.value"
        :state="pivotAndObjects.selectedSlicerState.value"
        :disabled="inertState.objectEditDisabled.value"
        :filter-editable="
          (workbookRevision,
          pivotAndObjects.tableSlicers.editable(activeSheet, pivotAndObjects.selectedSlicer.value))
        "
        @update="
          pivotAndObjects.tableSlicers.updateOptions(
            activeSheet,
            pivotAndObjects.selectedSlicer.value.id,
            $event,
          )
        "
        @clear-filter="
          pivotAndObjects.tableSlicers.clearFilter(
            activeSheet,
            pivotAndObjects.selectedSlicer.value,
          )
        "
        @open-settings="
          pivotAndObjects.tableSlicers.openSettings(pivotAndObjects.selectedSlicer.value)
        "
      />
    </template>
    <template #sparkline-tools>
      <SparklineToolsToolbar
        v-if="pivotAndObjects.sparklineToolContext.value"
        :key="pivotAndObjects.sparklineToolContext.value.key"
        :context="pivotAndObjects.sparklineToolContext.value"
        @data-options="pivotAndObjects.sparklineDataOptions.open"
        @custom-axis="pivotAndObjects.sparklineAxisLimit.open"
        @date-axis="pivotAndObjects.sparklineDates.open"
      />
    </template>
    <template #insert-tools>
      <InsertToolbar
        :actions="ribbonActions.insertToolbarActions"
        :theme-colors="inertState.workbookTheme.value.accentColors"
        :pivot-disabled="inertState.workspaceBusy.value"
        :pivot-chart-disabled="
          inertState.workspaceBusy.value ||
          (!!pivotAndObjects.activePivot.value && !inertState.activeSheetCanEditObjects.value)
        "
        :pivot-manage-disabled="
          inertState.workspaceBusy.value || !inertState.activeSheetCanPivotTables.value
        "
        :has-pivot="!!pivotAndObjects.activePivot.value"
        :insert-icon-handler="shapeFormat.drawingActions.insertIcon"
        :insert-shape-handler="shapeClipboard.shapeInsertHandler.value"
        :insert-word-art-handler="wordArtInsertHandler"
        :insert-equation-handler="equationEditing.equationInsertHandler.value"
        :shape-owner-id="`${workbookGeneration}:${activeSheet.id}:${workbookRevision}`"
        :dashboard-disabled="
          inertState.workspaceBusy.value || protectionActions.structureProtected.value
        "
        :sparkline-disabled="
          inertState.workspaceBusy.value || !inertState.activeSheetCanFormatCells.value
        "
        :symbol-disabled="
          inertState.workspaceBusy.value || !inertState.activeSheetCanEditActiveCell.value
        "
        :insert-symbol-text-handler="insertCapture.quickSymbolInsert.value"
        :disabled="inertState.sheetToolsDisabled.value"
        :image-disabled="
          inertState.objectEditDisabled.value || imageBusy || pivotAndObjects.attachmentBusy.value
        "
        :hyperlink-disabled="inertState.hyperlinkInsertDisabled.value"
        :header-footer-disabled="inertState.sheetToolsDisabled.value"
        :slicer-disabled="
          inertState.workspaceBusy.value ||
          !inertState.activeSheetCanEditObjects.value ||
          pivotAndObjects.tableSlicers.availableTargets.value.length === 0
        "
        :has-table="!!tableActions.activeTable.value"
        :edit-session-id="cellEditSession.id"
      />
    </template>
    <template #table-tools>
      <TableToolsToolbar
        :actions="tableActions"
        :insert-slicer="pivotAndObjects.tableSlicers.open"
        :remove-duplicates="dataTools.openTableRemoveDuplicates"
        v-if="tableActions.activeTable.value"
        :table="tableActions.activeTable.value"
        :custom-styles="tableActions.customStyles.value"
        :custom-pivot-styles="tableActions.customPivotStyles.value"
        :disabled="inertState.sheetToolsDisabled.value"
        :edit-session-id="cellEditSession.id"
      />
    </template>
    <template #proofreading-tools="{ close }">
      <ProofreadingToolbar
        :busy="inertState.workspaceBusy.value"
        @open="wordProofreading.open"
        @close="
          wordProofreading.panel.value = undefined;
          close();
        "
      />
    </template>
    <template #review-tools="{ openProofreading }">
      <ReviewToolbar
        :actions="ribbonActions.reviewToolbarActions"
        :proofread="openProofreading"
        :objects-read-only="!inertState.activeSheetCanEditObjects.value"
        :busy="inertState.workspaceBusy.value"
        :read-only="inertState.activeSheetProtected.value"
        :can-lock-cells="protectionActions.canLockCells.value"
        :locked-state="protectionActions.lockedState.value"
        :structure-protected="protectionActions.structureProtected.value"
        :has-note="reviewActions.hasNote.value"
        :has-selected-notes="reviewActions.hasSelectedNotes.value"
        :has-notes="reviewActions.notes.value.length > 0"
        :show-active-note="reviewActions.showActiveNote.value"
        :has-comment="reviewActions.hasComment.value"
        :has-comments="reviewActions.hasComments.value"
        :has-selected-comments="reviewActions.hasSelectedComments.value"
        :is-comment-resolved="reviewActions.isCommentResolved.value"
        :edit-session-id="cellEditSession.id"
      />
    </template>
    <template #page-tools>
      <PageToolbar
        :actions="ribbonActions.pageToolbarActions"
        :setup="pageLayout.activePageSetup.value"
        :last-custom-margins="pageLayout.lastCustomMargins.value"
        :disabled="inertState.sheetToolsDisabled.value"
        :busy="inertState.workspaceBusy.value"
        :active-cell="activeAddress"
        :selection-mode="activeSelectionMode"
        :view-mode="pageLayout.activeViewMode.value"
        v-model:show-page-breaks="pageLayout.showPageBreaks.value"
        :edit-session-id="cellEditSession.id"
      >
        <template #appearance>
          <PageThemeMenu
            :theme="inertState.workbookTheme.value"
            :context-key="String(workbookGeneration)"
            @update:dialog-visible="inertState.themeDialogVisible.value = $event"
            :disabled="inertState.isPageThemeDisabled()"
            @apply="pageThemeController.apply"
          />
          <PageBackgroundMenu
            :background-conflict="
              !!decorations.current.value.watermark &&
              decorations.current.value.watermark.mode !== 'independent'
            "
            :context-key="`${workbookGeneration}:${activeSheet.id}`"
            @update:conflict-visible="pageLayout.backgroundConflictVisible.value = $event"
            :has-background="!!decorations.current.value.backgroundAssetId"
            :disabled="inertState.sheetToolsDisabled.value"
            :busy="decorations.busy.value"
            @select-file="decorations.setBackgroundFile"
            @remove="decorations.removeBackground"
          />
          <PageWatermarkMenu
            :watermark="decorations.current.value.watermark"
            :presets="inertState.workbookWatermarkPresets.value"
            :image-asset-urls="imageAssetUrls"
            :disabled="inertState.sheetToolsDisabled.value || decorations.busy.value"
            @apply="pageLayout.applyWatermark"
            @custom="pageLayout.openWatermark"
            @edit-document="
              pageLayout.openWatermark(undefined, decorations.current.value.watermark)
            "
            @apply-preset="pageLayout.applyWatermarkPreset"
            @edit-preset="pageLayout.openWatermark"
            @delete-preset="decorations.deletePreset"
            @remove="decorations.removeWatermark"
          />
        </template>
        <template #beautify>
          <TableStylesMenu
            variant="tall"
            :label="t('pageTools.beautify')"
            :theme-accent-color="inertState.workbookTheme.value.accentColors[0]"
            :custom-styles="tableActions.customStyles.value"
            :custom-pivot-styles="tableActions.customPivotStyles.value"
            :selected-style-id="tableActions.activeTable.value?.style.id"
            :selected-accent-color="tableActions.activeTable.value?.style.accentColor"
            :has-table="!!tableActions.activeTable.value"
            :disabled="inertState.sheetToolsDisabled.value"
            :edit-session-id="cellEditSession.id"
            :actions="tableActions"
          />
        </template>
      </PageToolbar>
    </template>
    <template #view-tools>
      <ViewToolbar
        :actions="ribbonActions.viewToolbarActions"
        :view-mode="pageLayout.activeViewMode.value"
        v-model:show-page-rulers="pageLayout.showPageRulers.value"
        v-model:show-page-margins="pageLayout.showPageMargins.value"
        :show-page-white-space="pageLayout.showPageWhiteSpace.value"
        @update:show-page-white-space="pageLayout.setPageWhiteSpace"
        v-model:page-ruler-unit="pageLayout.pageRulerUnit.value"
        :edit-session-id="cellEditSession.id"
        :show-formula-bar="viewState.showFormulaBar.value"
        @update:show-formula-bar="viewState.setShowFormulaBar"
        v-model:show-headers="viewState.showHeaders.value"
        v-model:show-grid-lines="viewState.showGridLines.value"
        v-model:eye-comfort-enabled="viewState.eyeComfortEnabled.value"
        v-model:highlight-enabled="viewState.highlightEnabled.value"
        v-model:highlight-color="viewState.highlightColor.value"
        v-model:zoom="viewState.zoom.value"
        :fullscreen="viewState.fullscreen.value"
        :fullscreen-available="viewState.fullscreenAvailable.value"
        :freeze-disabled="
          pageLayout.activeViewMode.value !== 'normal' ||
          inertState.activeSheetProtected.value ||
          !controller.dataToolState.value.freezeEnabled
        "
        :active-cell="activeAddress"
        :freeze-panes="inertState.activeSheetFreezePanes.value"
        :split-active="viewState.splitActive.value"
      />
    </template>
    <template #data-tools>
      <DataToolbar
        :actions="dataTools"
        :error-check-options="openDuplicateErrorOptions"
        :fill="ribbonActions.fillFromDataToolbar"
        :sort-disabled="inertState.workspaceBusy.value || !inertState.activeSheetCanSort.value"
        :filter-criteria-disabled="
          inertState.workspaceBusy.value || !inertState.activeSheetCanAutoFilter.value
        "
        :disabled="dataTools.disabled.value"
        :comparison-disabled="inertState.workspaceOrImageBusy.value"
        :capabilities="dataTools.capabilities.value"
        :fill-disabled="controller.formatPainterActive.value"
        :can-fill-rows="ribbonActions.canFillRows.value"
        :can-fill-columns="ribbonActions.canFillColumns.value"
        :filter-active="dataTools.filterActive.value"
        :edit-session-id="cellEditSession.id"
      />
    </template>
    <template #file-actions>
      <WorkbookFileActions
        :status="persistence.status.value"
        :error="saveError"
        :feedback="fileActions.feedback.value"
        :can-reset="fileActions.canReset.value"
        :has-history="
          !!persistence.history &&
          saveError !== 'unsupported-picture-frame' &&
          saveError !== 'unsupported-shape-frame'
        "
        :disabled="
          inertState.workspaceBusy.value ||
          !!xlsxActions.confirmation.value ||
          !!csvActions.importPreview.value
        "
        @save="fileActions.save"
        @import-json="fileActions.importJson"
        @export-json="fileActions.exportJson"
        @export-original="fileActions.exportOriginal"
        @reload="fileActions.requestReload"
        @reset="fileActions.requestReset"
        @history="fileActions.requestHistory"
      >
        <template v-if="$slots['file-commands']" #file-commands="actions">
          <slot name="file-commands" v-bind="actions" />
        </template>
        <template #extra-menu-actions="{ close }">
          <XlsxFileActions
            :disabled="
              persistence.loading.value ||
              fileActions.busy.value ||
              csvActions.busy.value ||
              imageBusy ||
              !!fileActions.confirmation.value ||
              !!xlsxActions.confirmation.value ||
              !!csvActions.importPreview.value
            "
            :busy="xlsxActions.busy.value"
            @close="close"
            @import-xlsx="xlsxActions.importXlsx"
            @export-xlsx="xlsxActions.exportXlsx"
          />
          <CsvFileActions
            :disabled="
              persistence.loading.value ||
              fileActions.busy.value ||
              xlsxActions.busy.value ||
              imageBusy ||
              !!fileActions.confirmation.value ||
              !!xlsxActions.confirmation.value ||
              !!csvActions.importPreview.value
            "
            :busy="csvActions.busy.value"
            @close="close"
            @import-csv="csvActions.openImportFile"
            @export-csv="csvActions.exportCsv('csv')"
            @export-tsv="csvActions.exportCsv('tsv')"
          />
          <slot name="workspace-actions" :close="close" />
        </template>
      </WorkbookFileActions>
    </template>
  </SpreadsheetRibbon>
</template>
