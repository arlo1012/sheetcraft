<script setup lang="ts">
import {
  SquarePlus,
  SquareMinus,
  Sigma,
  Columns3,
  Search,
  Combine,
  RefreshCw,
  FunnelX,
  ListChecks,
  ClipboardCheck,
} from "lucide-vue-next";
import RibbonToolbar from "../../../shared/ribbon/RibbonToolbar.vue";
import RibbonButton from "../../../shared/ribbon/RibbonButton.vue";
import { useAppI18n } from "../../../shared/i18n";
import type { DataToolCapabilities } from "../data-tools-types";
import DropdownListIcon from "./DropdownListIcon.vue";
import DataSimulationTool from "./DataSimulationTool.vue";
import DataOutlineTools from "./DataOutlineTools.vue";
import DataFilterTool from "./DataFilterTool.vue";
import DataDuplicatesTool from "./DataDuplicatesTool.vue";
import DataComparisonTool from "./DataComparisonTool.vue";
import type { DataComparisonAction } from "../data-comparison-types";
import type { FillDirection } from "@sheetcraft/sheet-engine/fill-selection";
import DataFillTool from "./DataFillTool.vue";
import DataSortTool from "./DataSortTool.vue";
import type { DuplicateToolMode } from "../duplicate-tools-types";
export interface DataToolbarActions {
  sort(direction: "ascending" | "descending"): void;
  openSort(): void;
  openGoalSeek(): void;
  openPlanning(): void;
  openDataTable(): void;
  openDataProofreading(): void;
  toggleFilter(): void;
  openAdvancedFilter(): void;
  clearFilter(): void;
  reapplyFilter(): void;
  openTextToColumns(): void;
  openRemoveDuplicates(): void;
  openDuplicateValues(mode: DuplicateToolMode): void;
  openConsolidate(): void;
  openLookupFill(): void;
  openComparison(action: DataComparisonAction): void;
  clearDuplicateHighlights(): void;
  clearDuplicateRejections(): void;
  openValidation(): void;
  openDropdownList(): void;
  openFillSeries(): void;
  fillCurrentDate(format: string): void;
  openFillBlanks(): void;
  openFillText(position: "start" | "end" | "index"): void;
  openFillNumberSequence(): void;
  openFillRank(): void;
  flashFill(): void;
  group(axis: "rows" | "columns"): void;
  ungroup(axis: "rows" | "columns"): void;
  clearOutline(): void;
  openSubtotal(): void;
  setGroupsCollapsed(collapsed: boolean): void;
}

const props = withDefaults(
  defineProps<{
    actions: DataToolbarActions;
    errorCheckOptions: () => void;
    fill: (direction: FillDirection) => void;

    disabled?: boolean;
    sortDisabled?: boolean;
    filterCriteriaDisabled?: boolean;
    comparisonDisabled?: boolean;
    fillDisabled?: boolean;
    canFillRows?: boolean;
    canFillColumns?: boolean;
    filterActive?: boolean;
    editSessionId?: string;
    capabilities: DataToolCapabilities;
  }>(),
  {
    disabled: false,
    comparisonDisabled: undefined,
    fillDisabled: false,
    canFillRows: false,
    canFillColumns: false,
    filterActive: false,
    editSessionId: undefined,
  },
);

const { t } = useAppI18n();
</script>
<template>
  <RibbonToolbar
    class="data-toolbar"
    :label="t('dataTools.toolbar')"
    :data-cell-edit-session="editSessionId"
  >
    <section
      class="data-toolbar__group"
      role="group"
      data-ribbon-group="data-sort-filter"
      :aria-label="t('dataTools.groups.sortFilter')"
    >
      <DataSortTool
        :disabled="(sortDisabled ?? disabled) || !capabilities.sort"
        @sort="actions.sort"
        @custom="actions.openSort"
      /><DataFilterTool
        :disabled="disabled"
        :active="filterActive"
        @toggle="actions.toggleFilter"
        @advanced="actions.openAdvancedFilter"
      />
      <div class="data-toolbar__stack">
        <RibbonButton
          :disabled="
            (filterCriteriaDisabled ?? disabled) || !filterActive || !capabilities.clearFilter
          "
          :label="t('dataTools.filter.showAll')"
          :text="t('dataTools.filter.showAll')"
          data-data-action="clear-filter"
          @activate="actions.clearFilter"
          ><FunnelX /></RibbonButton
        ><RibbonButton
          :disabled="(filterCriteriaDisabled ?? disabled) || !filterActive"
          :label="t('dataTools.filter.reapply')"
          :text="t('dataTools.filter.reapply')"
          data-data-action="reapply-filter"
          @activate="actions.reapplyFilter"
          ><RefreshCw
        /></RibbonButton>
      </div>
    </section>
    <section
      class="data-toolbar__group"
      role="group"
      data-ribbon-group="data-cleanup"
      :aria-label="t('dataTools.groups.cleanup')"
    >
      <DataFillTool
        :disabled="disabled || fillDisabled"
        :can-fill-rows="canFillRows"
        :can-fill-columns="canFillColumns"
        @fill="fill"
        @series="actions.openFillSeries"
        @current-date="actions.fillCurrentDate"
        @blanks="actions.openFillBlanks"
        @insert-text="actions.openFillText"
        @number-sequence="actions.openFillNumberSequence"
        @rank="actions.openFillRank"
        @flash-fill="actions.flashFill"
      />
      <div class="data-toolbar__stack">
        <RibbonButton
          :disabled="disabled || !capabilities.split"
          :label="t('dataTools.textToColumns.title')"
          :text="t('dataTools.textToColumns.title')"
          data-data-action="split"
          @activate="actions.openTextToColumns"
          ><Columns3
        /></RibbonButton>
        <RibbonButton
          :disabled="disabled"
          :label="t('dataTools.consolidate.title')"
          :text="t('dataTools.consolidate.title')"
          data-data-action="consolidate"
          @activate="actions.openConsolidate"
          ><Combine
        /></RibbonButton>
      </div>
      <div class="data-toolbar__stack">
        <DataDuplicatesTool
          variant="compact"
          :disabled="disabled"
          :remove-duplicates="capabilities.removeDuplicates"
          @open="actions.openDuplicateValues"
          @clear-highlights="actions.clearDuplicateHighlights"
          @clear-rejections="actions.clearDuplicateRejections"
          @remove="actions.openRemoveDuplicates"
          @error-check-options="errorCheckOptions"
        />
        <DataComparisonTool
          variant="compact"
          :disabled="comparisonDisabled ?? disabled"
          @open="actions.openComparison"
        />
      </div>
      <div class="data-toolbar__stack">
        <RibbonButton
          :disabled="disabled"
          :label="t('dataTools.lookupFill.title')"
          :text="t('dataTools.lookupFill.title')"
          data-data-action="lookup-fill"
          @activate="actions.openLookupFill"
          ><Search
        /></RibbonButton>
        <RibbonButton
          :disabled="disabled"
          :label="t('dataTools.dropdownList')"
          :text="t('dataTools.dropdownList')"
          data-data-action="dropdown-list"
          @activate="actions.openDropdownList"
          ><DropdownListIcon
        /></RibbonButton>
      </div>
      <RibbonButton
        variant="tall"
        :disabled="disabled"
        :label="t('dataTools.validation.title')"
        :text="t('dataTools.validation.title')"
        data-data-action="validation"
        @activate="actions.openValidation"
        ><ListChecks
      /></RibbonButton>
    </section>
    <section
      class="data-toolbar__group"
      role="group"
      data-ribbon-group="data-analysis"
      :aria-label="t('simulation.groupLabel')"
    >
      <DataSimulationTool
        :disabled="disabled"
        @goal-seek="actions.openGoalSeek"
        @planning="actions.openPlanning"
        @data-table="actions.openDataTable"
      />
      <RibbonButton
        variant="tall"
        :disabled="comparisonDisabled ?? disabled"
        :label="t('proofreading.title')"
        :text="t('proofreading.title')"
        data-data-action="proofreading"
        @activate="actions.openDataProofreading"
        ><ClipboardCheck
      /></RibbonButton>
    </section>
    <section
      class="data-toolbar__group"
      role="group"
      data-ribbon-group="data-outline"
      :aria-label="t('dataTools.groups.outline')"
    >
      <RibbonButton
        variant="tall"
        :disabled="disabled || !capabilities.subtotal"
        :label="t('dataTools.outline.subtotal')"
        :text="t('dataTools.outline.subtotal')"
        data-data-action="subtotal"
        @activate="actions.openSubtotal"
        ><Sigma /></RibbonButton
      ><DataOutlineTools
        :disabled="disabled"
        :ungroup-rows="capabilities.ungroupRows"
        :ungroup-columns="capabilities.ungroupColumns"
        :clear-outline="capabilities.clearOutline"
        @group="actions.group"
        @ungroup="actions.ungroup"
        @clear-outline="actions.clearOutline"
      />
      <div class="data-toolbar__stack data-toolbar__stack--outline">
        <RibbonButton
          :disabled="disabled || !capabilities.expand"
          :label="t('dataTools.outline.expand')"
          :text="t('dataTools.outline.expandShort')"
          data-data-action="expand"
          @activate="actions.setGroupsCollapsed(false)"
          ><SquarePlus /></RibbonButton
        ><RibbonButton
          :disabled="disabled || !capabilities.collapse"
          :label="t('dataTools.outline.collapse')"
          :text="t('dataTools.outline.collapseShort')"
          data-data-action="collapse"
          @activate="actions.setGroupsCollapsed(true)"
          ><SquareMinus
        /></RibbonButton>
      </div>
    </section>
  </RibbonToolbar>
</template>
<style scoped lang="scss">
@use "../../../shared/ribbon/ribbon-layout" as ribbon;
.data-toolbar {
  &__group {
    @include ribbon.columns;
  }
  &__stack {
    @include ribbon.stack;
    min-width: 64px;
    &--outline {
      min-width: 0;
    }
  }
}
</style>
