<script setup lang="ts">
import type { CellStyleDefinition } from "@sheetcraft/core/cell-styles";
import { computed } from "vue";
import type { SelectionCellStyleState } from "@sheetcraft/core/style-state";
import type { TableStyleDefinition } from "@sheetcraft/core/table-styles";
import type { PivotTableStyleDefinition } from "@sheetcraft/core/pivot-table-styles";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import { useAppI18n } from "../../../shared/i18n";
import RibbonToolbar from "../../../shared/ribbon/RibbonToolbar.vue";
import HomeAlignmentGroup from "./HomeAlignmentGroup.vue";
import HomeCellFormatGroup from "./HomeCellFormatGroup.vue";
import HomeDataGroup from "./HomeDataGroup.vue";
import HomeHistoryGroup from "./HomeHistoryGroup.vue";
import HomeInsertGroup from "./HomeInsertGroup.vue";
import HomeNumberGroup from "./HomeNumberGroup.vue";
import HomeStylesGroup from "./HomeStylesGroup.vue";
import HomeUtilityGroup from "./HomeUtilityGroup.vue";
import {
  createDefaultHomeDataToolState,
  createDefaultMergeCellsState,
  type HomeDataToolState,
  type MergeCellsState,
} from "./data-tool-state";

const props = withDefaults(
  defineProps<{
    state: SelectionCellStyleState;
    disabled: boolean;
    openDataTools: () => void;
    printDisabled?: boolean;
    hyperlinkDisabled?: boolean;
    imageDisabled?: boolean;
    conditionalFormattingDisabled?: boolean;
    readOnly?: boolean;
    editSessionId?: string;
    formatPainterActive?: boolean;
    formatPainterSticky?: boolean;
    dataState?: HomeDataToolState;
    mergeState?: MergeCellsState;
    cellStyles?: readonly CellStyleDefinition[];
    tableStyles?: readonly TableStyleDefinition[];
    pivotTableStyles?: readonly PivotTableStyleDefinition[];
    selectedTableStyleId?: string;
    selectedTableStyleColor?: string;
    hasTable?: boolean;
    theme?: WorkbookTheme;
  }>(),
  { conditionalFormattingDisabled: undefined },
);

defineSlots<{ "row-column-tools"?: () => unknown; "worksheet-tools"?: () => unknown }>();

const { t } = useAppI18n();
const defaultDataState = createDefaultHomeDataToolState();
const defaultMergeState = createDefaultMergeCellsState();
const dataState = computed(() => props.dataState ?? defaultDataState);
const mergeState = computed(() => props.mergeState ?? defaultMergeState);
</script>

<template>
  <RibbonToolbar class="home-format-toolbar" :label="t('format.toolbar')">
    <HomeHistoryGroup
      :disabled="disabled"
      :format-painter-active="formatPainterActive"
      :format-painter-sticky="formatPainterSticky"
    />
    <HomeCellFormatGroup :state="state" :disabled="disabled" />
    <HomeAlignmentGroup :state="state" :disabled="disabled" :merge-state="mergeState" />
    <HomeNumberGroup :state="state" :disabled="disabled" :conversion-disabled="readOnly" />
    <section
      v-if="$slots['row-column-tools'] || $slots['worksheet-tools']"
      class="home-format-toolbar__structure"
      data-ribbon-group="structure"
      role="group"
      :aria-label="t('ribbon.structureTools')"
    >
      <div class="home-format-toolbar__structure-row" data-ribbon-row="1">
        <slot name="row-column-tools" />
      </div>
      <div class="home-format-toolbar__structure-row" data-ribbon-row="2">
        <slot name="worksheet-tools" />
      </div>
    </section>
    <HomeStylesGroup
      :cell-styles-disabled="disabled"
      :disabled="conditionalFormattingDisabled ?? disabled"
      :edit-session-id="editSessionId"
      :cell-styles="cellStyles"
      :table-styles="tableStyles"
      :pivot-table-styles="pivotTableStyles"
      :selected-table-style-id="selectedTableStyleId"
      :selected-table-style-color="selectedTableStyleColor"
      :has-table="hasTable"
      :theme="theme"
    />
    <HomeDataGroup
      :edit-session-id="editSessionId"
      :state="dataState"
      :read-only="readOnly"
      :open-data-tools="openDataTools"
    />
    <HomeInsertGroup
      :disabled="disabled"
      :hyperlink-disabled="hyperlinkDisabled"
      :image-disabled="imageDisabled"
    />
    <HomeUtilityGroup :disabled="printDisabled" />
  </RibbonToolbar>
</template>

<style scoped lang="scss">
@use "../../../shared/ribbon/ribbon-layout" as ribbon;
.home-format-toolbar {
  &__structure {
    @include ribbon.compact;
  }

  &__structure-row {
    @include ribbon.row;
  }
}
</style>
