<script setup lang="ts">
import { Eye, Grid2x2, Maximize2, Minimize2, FileText, Table2, RotateCcw } from "lucide-vue-next";
import { computed, useId } from "vue";
import { Checkbox as TCheckbox } from "tdesign-vue-next/es/checkbox";
import { Select as TSelect } from "tdesign-vue-next/es/select";
import { useAppI18n, type MessageKey, type MessageParams } from "../../../shared/i18n";
import { vNativeControl } from "../../../shared/tdesign/native-control";
import RibbonButton from "../../../shared/ribbon/RibbonButton.vue";
import RibbonToolbar from "../../../shared/ribbon/RibbonToolbar.vue";
import SheetPageBreakIcon from "../../../shared/sheet-view/SheetPageBreakIcon.vue";
import SheetFreezeMenu from "../../../shared/sheet-view/SheetFreezeMenu.vue";
import SheetHighlightControl from "../../../shared/sheet-view/SheetHighlightControl.vue";
import SheetZoomMenu from "../../../shared/sheet-view/SheetZoomMenu.vue";

import type { SheetViewMode } from "@sheetcraft/sheet-engine/page-layout";
import type { SheetDefaultsPresetId } from "../../../shared/workbook/sheet-defaults";

export interface ViewToolbarActions {
  setViewMode(mode: SheetViewMode): void;
  toggleFullscreen(): void;
  fitSelection(): void;
  freeze(mode: "panes" | "rows" | "columns" | "top-row" | "first-column"): void;
  unfreeze(): void;
  toggleSplit?: () => void;
  setSheetDefaultsPreset?: (preset: SheetDefaultsPresetId) => void;
}

const props = defineProps<{
  actions: ViewToolbarActions;
  editSessionId?: string;
  viewMode: SheetViewMode;
  fullscreen: boolean;
  fullscreenAvailable: boolean;
  freezeDisabled: boolean;
  activeCell: { row: number; column: number };
  freezePanes: { rows: number; columns: number };
  splitActive?: boolean;
  sheetDefaultsPreset?: SheetDefaultsPresetId;
}>();
const showFormulaBar = defineModel<boolean>("showFormulaBar", { required: true });
const showHeaders = defineModel<boolean>("showHeaders", { required: true });
const showGridLines = defineModel<boolean>("showGridLines", { required: true });
const eyeComfortEnabled = defineModel<boolean>("eyeComfortEnabled", { required: true });
const highlightEnabled = defineModel<boolean>("highlightEnabled", { required: true });
const highlightColor = defineModel<string>("highlightColor", { required: true });
const zoom = defineModel<number>("zoom", { required: true });
const showPageRulers = defineModel<boolean>("showPageRulers", { default: true });
const showPageMargins = defineModel<boolean>("showPageMargins", { default: false });
const showPageWhiteSpace = defineModel<boolean>("showPageWhiteSpace", { default: true });
const pageRulerUnit = defineModel<"mm" | "cm" | "in">("pageRulerUnit", { default: "cm" });
const { t } = useAppI18n();
function tr(key: string, params?: MessageParams): string {
  return t(key as unknown as MessageKey, params);
}
const rulerUnitSelectId = `view-ruler-unit-${useId()}`;
const presetSelectId = `view-grid-preset-${useId()}`;
const pageRulerUnitOptions = computed(() => [
  { label: t("pageLayout.unitMillimetres"), value: "mm" },
  { label: t("pageLayout.unitCentimetres"), value: "cm" },
  { label: t("pageLayout.unitInches"), value: "in" },
]);
const gridPresetOptions = computed(() => [
  { label: t("viewTools.gridPresetWps"), value: "wps" },
  { label: t("viewTools.gridPresetExcel"), value: "excel" },
  { label: t("viewTools.gridPresetComfortable"), value: "comfortable" },
]);
</script>

<template>
  <RibbonToolbar
    :label="t('viewTools.label')"
    :data-cell-edit-session="props.editSessionId"
    class="view-toolbar"
  >
    <section
      class="view-toolbar__group view-toolbar__group--display"
      data-ribbon-group="view-display"
      role="group"
      :aria-label="t('viewTools.display')"
    >
      <div class="view-toolbar__checks">
        <TCheckbox v-model="showFormulaBar" data-view-option="formula-bar">{{
          t("viewTools.formulaBar")
        }}</TCheckbox>
        <TCheckbox v-model="showGridLines" data-view-option="grid-lines">{{
          t("statusBar.showGridLines")
        }}</TCheckbox>
        <TCheckbox v-model="showHeaders" data-view-option="headers">{{
          t("statusBar.showHeaders")
        }}</TCheckbox>
      </div>
      <RibbonButton
        variant="tall"
        :label="t('statusBar.normalView')"
        :text="t('statusBar.normalView')"
        :pressed="viewMode === 'normal'"
        data-view-tool="normal-view"
        @activate="actions.setViewMode('normal')"
        ><Table2 aria-hidden="true"
      /></RibbonButton>
      <RibbonButton
        variant="tall"
        :label="t('viewTools.pageBreakPreview')"
        :text="t('viewTools.pageBreakPreview')"
        :pressed="viewMode === 'page-break-preview'"
        data-view-tool="page-break-preview"
        @activate="actions.setViewMode('page-break-preview')"
        ><SheetPageBreakIcon
      /></RibbonButton>
      <RibbonButton
        variant="tall"
        :label="t('statusBar.pageLayoutView')"
        :text="t('statusBar.pageLayoutView')"
        :pressed="viewMode === 'page-layout'"
        data-view-tool="page-layout-view"
        @activate="actions.setViewMode('page-layout')"
        ><FileText aria-hidden="true"
      /></RibbonButton>
    </section>

    <section
      v-if="viewMode === 'page-layout'"
      class="view-toolbar__group"
      data-ribbon-group="page-layout-rulers"
      role="group"
      :aria-label="t('pageLayout.rulers')"
    >
      <div class="view-toolbar__checks view-toolbar__checks--page-layout">
        <TCheckbox v-model="showPageRulers" data-page-layout-option="rulers">{{
          t("pageLayout.showRulers")
        }}</TCheckbox>
        <TCheckbox v-model="showPageMargins" data-page-layout-option="margins">{{
          t("pageLayout.showMargins")
        }}</TCheckbox>
        <TCheckbox v-model="showPageWhiteSpace" data-page-layout-option="white-space">{{
          t("pageLayout.showWhiteSpace")
        }}</TCheckbox>
        <label :for="rulerUnitSelectId">
          <span class="ui-visually-hidden">{{ t("pageLayout.rulerUnits") }}</span>
          <TSelect
            v-native-control="{
              attributes: {
                id: rulerUnitSelectId,
                name: rulerUnitSelectId,
                'aria-label': t('pageLayout.rulerUnits'),
              },
            }"
            v-model="pageRulerUnit"
            :options="pageRulerUnitOptions"
            data-page-layout-option="ruler-unit"
            size="small"
          />
        </label>
      </div>
    </section>

    <section
      class="view-toolbar__group"
      data-ribbon-group="view-reading"
      role="group"
      :aria-label="t('viewTools.reading')"
    >
      <RibbonButton
        variant="tall"
        :label="t('statusBar.eyeComfortMode')"
        :text="t('statusBar.eyeComfortMode')"
        :pressed="eyeComfortEnabled"
        data-view-tool="eye-comfort"
        @activate="eyeComfortEnabled = !eyeComfortEnabled"
        ><Eye aria-hidden="true"
      /></RibbonButton>
      <SheetHighlightControl
        variant="ribbon"
        v-model:highlight-enabled="highlightEnabled"
        v-model:highlight-color="highlightColor"
      />
      <RibbonButton
        variant="tall"
        :label="t(fullscreen ? 'statusBar.exitFullscreen' : 'statusBar.fullscreen')"
        :text="t(fullscreen ? 'statusBar.exitFullscreen' : 'statusBar.fullscreen')"
        :pressed="fullscreen"
        :disabled="!fullscreenAvailable"
        data-view-tool="fullscreen"
        @activate="actions.toggleFullscreen"
        ><Minimize2 v-if="fullscreen" aria-hidden="true" /><Maximize2 v-else aria-hidden="true"
      /></RibbonButton>
    </section>

    <section
      class="view-toolbar__group"
      data-ribbon-group="view-zoom"
      role="group"
      :aria-label="t('viewTools.zoom')"
    >
      <RibbonButton
        variant="tall"
        :label="t('statusBar.zoomLevel', { value: 100 })"
        :text="t('common.reset')"
        data-view-tool="zoom-100"
        @activate="zoom = 100"
        ><RotateCcw aria-hidden="true"
      /></RibbonButton>
      <SheetZoomMenu
        variant="ribbon"
        :zoom="zoom"
        @select="zoom = $event"
        @fit-selection="actions.fitSelection"
      />
    </section>
    <section
      class="view-toolbar__group"
      data-ribbon-group="view-freeze"
      role="group"
      :aria-label="t('viewTools.freeze')"
    >
      <SheetFreezeMenu
        variant="tall"
        :disabled="freezeDisabled"
        :active-cell="activeCell"
        :freeze="freezePanes"
        @freeze="actions.freeze"
        @unfreeze="actions.unfreeze"
      />
      <RibbonButton
        variant="tall"
        :label="tr(splitActive ? 'viewTools.unsplit' : 'viewTools.split')"
        :text="tr(splitActive ? 'viewTools.unsplit' : 'viewTools.split')"
        :title="tr('viewTools.splitTooltip')"
        :pressed="viewMode === 'normal' && Boolean(splitActive)"
        :disabled="viewMode !== 'normal'"
        data-view-tool="split"
        @activate="actions.toggleSplit?.()"
        ><Grid2x2 aria-hidden="true"
      /></RibbonButton>
    </section>
    <section
      v-if="actions.setSheetDefaultsPreset && sheetDefaultsPreset"
      class="view-toolbar__group view-toolbar__group--preset"
      data-ribbon-group="view-grid-preset"
      role="group"
      :aria-label="tr('viewTools.gridPreset')"
    >
      <label class="view-toolbar__preset-field" :for="presetSelectId">
        <span class="view-toolbar__preset-label">{{ tr("viewTools.gridPreset") }}</span>
        <TSelect
          v-native-control="{
            attributes: {
              id: presetSelectId,
              name: presetSelectId,
              'aria-label': tr('viewTools.gridPreset'),
            },
          }"
          :model-value="sheetDefaultsPreset"
          :options="gridPresetOptions"
          data-view-option="grid-preset"
          size="small"
          @update:model-value="
            (value) => actions.setSheetDefaultsPreset?.(value as SheetDefaultsPresetId)
          "
        />
      </label>
    </section>
  </RibbonToolbar>
</template>

<style scoped lang="scss">
@use "../../../shared/ribbon/ribbon-layout" as ribbon;
.view-toolbar {
  &__group {
    @include ribbon.columns;
  }
  &__preset-field {
    display: flex;
    flex-direction: column;
    gap: var(--sheetcraft-space-1);
    min-width: 132px;
    padding: 0 var(--sheetcraft-space-2);
    font-size: var(--sheetcraft-font-size-body-small);
  }
  &__preset-label {
    color: var(--sheetcraft-text-secondary);
  }
  &__checks {
    @include ribbon.two-rows;
    grid-template-columns: repeat(2, max-content);
    column-gap: var(--sheetcraft-space-3);
    min-width: 150px;
    padding: 0 var(--sheetcraft-space-2);
    font-size: var(--sheetcraft-font-size-body-small);
    &--page-layout {
      grid-template-columns: max-content minmax(88px, 1fr);
    }
  }
}
</style>
