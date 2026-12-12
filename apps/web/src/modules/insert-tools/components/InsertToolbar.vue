<script setup lang="ts">
import { computed } from "vue";
import DrawingInsertTool from "./DrawingInsertTool.vue";
import EquationInsertMenu from "../../sheet-drawings/equation/EquationInsertMenu.vue";
import type { EquationPresetId } from "../../sheet-drawings/equation/equation-catalog";
import ScreenCaptureMenu from "./ScreenCaptureMenu.vue";
import type { CaptureShape } from "../capture-region";
import DiagramInsertMenu from "./DiagramInsertMenu.vue";
import type { MindMapStart } from "../../mind-maps/mind-map-document";
import type { FlowchartStart } from "../../flowcharts/flowchart-templates";
import SymbolInsertMenu from "./SymbolInsertMenu.vue";
import type { SymbolInsertion } from "../symbols/symbol-preferences";
import PivotInsertTools from "../../pivot-tables/components/PivotInsertTools.vue";
import ChartInsertTools, {
  type ChartInsertActions,
} from "../../charts/components/ChartInsertTools.vue";
import type { SheetIconId } from "@sheetcraft/core/sheet-icons";
import type { SheetGraphicDrawing } from "@sheetcraft/core/sheet-drawings";
import IconInsertMenu from "../../sheet-drawings/components/IconInsertMenu.vue";
import FormControlInsertMenu from "../../form-controls/components/FormControlInsertMenu.vue";
import type { FormControlType } from "@sheetcraft/core/form-controls";
import WordArtInsertMenu from "../../sheet-drawings/components/WordArtInsertMenu.vue";
import type { WordArtStylePreset } from "../../sheet-drawings/wordart-style-presets";
import ShapeInsertMenu from "../../sheet-drawings/components/ShapeInsertMenu.vue";
import TextBoxInsertMenu from "../../sheet-drawings/components/TextBoxInsertMenu.vue";
import type { ShapeGalleryChoice } from "../../sheet-drawings/shape-gallery";
import {
  Camera,
  Workflow,
  Network,
  FileText,
  Paperclip,
  Link2,
  Table2,
  ListFilter,
  Shapes,
  Type,
  ALargeSmall,
  Star,
  Sigma,
  PanelTop,
} from "lucide-vue-next";
import { useAppI18n } from "../../../shared/i18n";
import RibbonToolbar from "../../../shared/ribbon/RibbonToolbar.vue";
import RibbonButton from "../../../shared/ribbon/RibbonButton.vue";
import ImageInsertMenu from "../../../shared/images/ImageInsertMenu.vue";
import SparklineInsertMenu from "../../sparklines/components/SparklineInsertMenu.vue";
import type { CellSparkline } from "@sheetcraft/core/sparklines";

export interface InsertToolbarActions extends ChartInsertActions {
  insertPivot(chart: boolean): void;
  refreshPivot(): void;
  editPivot(): void;
  removePivot(): void;
  insertMindMap(start: MindMapStart): void;
  insertFlowchart(start: FlowchartStart): void;
  insertAttachment(display: "icon" | "document"): void;
  insertCamera(): void;
  insertControl(type: FormControlType): void;
  insertSymbol(): void;
  insertSparkline(type: CellSparkline["type"]): void;
  recordScreen(): void;
  captureScreen(shape: CaptureShape, tools: boolean, excludeSelf: boolean): void;
  insertDrawing(kind: SheetGraphicDrawing["kind"]): void;
  insertImage(mode: "cell" | "floating"): void;
  insertHyperlink(): void;
  insertHeaderFooter(): void;
  insertTable(): void;
  insertSlicer(): void;
  manageTable(): void;
}

const props = defineProps<{
  actions: InsertToolbarActions;

  disabled: boolean;
  dashboardDisabled?: boolean;
  pivotDisabled: boolean;
  pivotChartDisabled?: boolean;
  pivotManageDisabled: boolean;
  hasPivot: boolean;
  imageDisabled: boolean;
  symbolDisabled: boolean;
  sparklineDisabled: boolean;
  hyperlinkDisabled: boolean;
  headerFooterDisabled?: boolean;
  slicerDisabled?: boolean;
  hasTable: boolean;
  editSessionId?: string;
  insertSymbolTextHandler: (payload: SymbolInsertion) => boolean;
  insertShapeHandler?: (choice: ShapeGalleryChoice, continuous: boolean) => boolean;
  themeColors?: readonly string[];
  shapeOwnerId?: string | number;
  insertEquationHandler?: (choice: EquationPresetId | null) => boolean | Promise<boolean>;
  insertWordArtHandler?: (choice: WordArtStylePreset) => boolean | Promise<boolean>;
  insertIconHandler?: (id: SheetIconId) => boolean;
}>();

const { t, locale } = useAppI18n();
const drawingTool = computed(() => ({
  disabled: props.imageDisabled,
  ownerId: props.shapeOwnerId,
  insert: props.actions.insertDrawing,
}));
</script>

<template>
  <RibbonToolbar :label="t('ribbon.insertTools')" :data-cell-edit-session="editSessionId">
    <PivotInsertTools
      :disabled="pivotDisabled || hasPivot"
      :chart-disabled="pivotChartDisabled ?? pivotDisabled"
      :manage-disabled="pivotManageDisabled"
      :has-pivot="hasPivot"
      @insert="actions.insertPivot"
      @refresh="actions.refreshPivot"
      @edit="actions.editPivot"
      @remove="actions.removePivot"
    />
    <section
      class="insert-toolbar__group"
      :aria-label="t('tables.tools')"
      role="group"
      data-ribbon-group="insert-tables"
    >
      <RibbonButton
        variant="tall"
        :label="hasTable ? t('tables.settings') : t('tables.create')"
        :text="hasTable ? t('tables.settings') : t('tables.create')"
        :disabled="disabled || hasPivot"
        data-insert-tool="table"
        @activate="hasTable ? actions.manageTable() : actions.insertTable()"
        ><Table2
      /></RibbonButton>
      <RibbonButton
        variant="tall"
        :label="t('tables.insertSlicer')"
        :text="t('tables.slicer')"
        :title="slicerDisabled ? t('tables.slicerUnavailable') : t('tables.insertSlicer')"
        :disabled="slicerDisabled ?? true"
        data-insert-tool="slicer"
        @activate="actions.insertSlicer"
        ><ListFilter
      /></RibbonButton>
    </section>
    <section
      class="insert-toolbar__group"
      :aria-label="t('image.insertMenu')"
      role="group"
      data-ribbon-group="insert-illustrations"
    >
      <ImageInsertMenu :disabled="imageDisabled" @insert-image="actions.insertImage" />
      <DrawingInsertTool kind="shape" v-bind="drawingTool" :handler="insertShapeHandler">
        <template #menu="menu"
          ><ShapeInsertMenu v-bind="menu" :edit-session-id="editSessionId"
        /></template>
        <template #icon><Shapes /></template>
      </DrawingInsertTool>
      <div class="insert-toolbar__stack">
        <DrawingInsertTool kind="icon" v-bind="drawingTool" :handler="insertIconHandler">
          <template #menu="menu"><IconInsertMenu v-bind="menu" compact full-width /></template>
          <template #icon><Star /></template>
        </DrawingInsertTool>
        <ScreenCaptureMenu
          compact
          full-width
          :disabled="imageDisabled"
          @record="actions.recordScreen"
          @capture="actions.captureScreen"
        />
      </div>
      <div class="insert-toolbar__stack">
        <DiagramInsertMenu
          full-width
          tool="flowchart"
          :disabled="imageDisabled"
          :title="t('flowchart.title')"
          :workbook-label="t('flowchart.workbookMenu')"
          :local-label="t('flowchart.localMenu')"
          @workbook="actions.insertFlowchart('gallery')"
          @local="actions.insertFlowchart('local')"
          ><Workflow
        /></DiagramInsertMenu>
        <DiagramInsertMenu
          full-width
          tool="mind-map"
          :disabled="imageDisabled"
          :title="t('mindMap.title')"
          :workbook-label="t('mindMap.workbook')"
          :local-label="t('mindMap.local')"
          @workbook="actions.insertMindMap('workbook')"
          @local="actions.insertMindMap('local')"
          ><Network
        /></DiagramInsertMenu>
      </div>
    </section>
    <ChartInsertTools
      :theme-colors="themeColors"
      :disabled="imageDisabled"
      :dashboard-disabled="dashboardDisabled"
      :actions="actions"
    />
    <section
      class="insert-toolbar__group"
      role="group"
      :aria-label="t('sparkline.title')"
      data-ribbon-group="insert-sparklines"
    >
      <SparklineInsertMenu :disabled="sparklineDisabled" @insert="actions.insertSparkline" />
    </section>
    <section
      class="insert-toolbar__group"
      :aria-label="t('hyperlinks.insert')"
      role="group"
      data-ribbon-group="insert-links"
    >
      <RibbonButton
        variant="tall"
        :label="t('hyperlinks.insert')"
        :text="t('hyperlinks.insert')"
        :disabled="hyperlinkDisabled"
        data-insert-tool="hyperlink"
        @activate="actions.insertHyperlink"
        ><Link2
      /></RibbonButton>
      <div class="insert-toolbar__stack">
        <RibbonButton
          full-width
          :label="t('attachment.document')"
          :text="t('attachment.document')"
          :disabled="imageDisabled && hyperlinkDisabled"
          data-insert-tool="document"
          @activate="actions.insertAttachment('document')"
          ><FileText
        /></RibbonButton>
        <RibbonButton
          full-width
          :label="t('attachment.title')"
          :text="t('attachment.title')"
          :disabled="imageDisabled"
          data-insert-tool="attachment"
          @activate="actions.insertAttachment('icon')"
          ><Paperclip
        /></RibbonButton>
      </div>
      <div class="insert-toolbar__stack">
        <FormControlInsertMenu
          compact
          full-width
          :disabled="imageDisabled"
          :owner-id="shapeOwnerId"
          @insert="actions.insertControl"
        />
        <RibbonButton
          full-width
          :label="t('camera.title')"
          :text="t('camera.title')"
          :disabled="imageDisabled"
          data-insert-tool="camera"
          @activate="actions.insertCamera"
          ><Camera
        /></RibbonButton>
      </div>
    </section>
    <section
      class="insert-toolbar__group"
      :aria-label="t('drawing.textBox')"
      role="group"
      data-ribbon-group="insert-text"
    >
      <DrawingInsertTool kind="textBox" v-bind="drawingTool" :handler="insertShapeHandler">
        <template #menu="menu"
          ><TextBoxInsertMenu v-bind="menu" :edit-session-id="editSessionId"
        /></template>
        <template #icon><Type /></template>
      </DrawingInsertTool>
      <div class="insert-toolbar__stack">
        <DrawingInsertTool kind="wordArt" v-bind="drawingTool" :handler="insertWordArtHandler">
          <template #menu="menu"
            ><WordArtInsertMenu v-bind="menu" compact full-width :edit-session-id="editSessionId"
          /></template>
          <template #icon><ALargeSmall /></template>
        </DrawingInsertTool>
        <RibbonButton
          full-width
          :label="t('pageLayout.headerFooterTools')"
          :text="t('pageLayout.headerFooterTools')"
          :disabled="headerFooterDisabled ?? disabled"
          data-insert-tool="header-footer"
          @activate="actions.insertHeaderFooter"
          ><PanelTop
        /></RibbonButton>
      </div>
    </section>
    <section
      class="insert-toolbar__group"
      :aria-label="t('drawing.symbol')"
      role="group"
      data-ribbon-group="insert-symbols"
    >
      <div class="insert-toolbar__stack">
        <DrawingInsertTool kind="equation" v-bind="drawingTool" :handler="insertEquationHandler">
          <template #menu="menu"
            ><EquationInsertMenu
              v-bind="menu"
              compact
              full-width
              :edit-session-id="editSessionId"
              :locale="locale === 'zh-CN' ? 'zh-CN' : 'en-US'"
          /></template>
          <template #icon><Sigma /></template>
        </DrawingInsertTool>
        <SymbolInsertMenu
          compact
          full-width
          :disabled="symbolDisabled"
          :edit-session-id="editSessionId"
          :insert-text="insertSymbolTextHandler"
          @more="actions.insertSymbol"
        />
      </div>
    </section>
  </RibbonToolbar>
</template>

<style scoped lang="scss">
@use "../../../shared/ribbon/ribbon-layout" as ribbon;

.insert-toolbar__stack {
  @include ribbon.two-rows;
}

.insert-toolbar__group {
  @include ribbon.columns;
}
</style>
