<script setup lang="ts">
import { useHomeToolActions } from "../home-tool-actions";
import type { CellStyleDefinition } from "@sheetcraft/core/cell-styles";
import type { TableStyleDefinition } from "@sheetcraft/core/table-styles";
import type { PivotTableStyleDefinition } from "@sheetcraft/core/pivot-table-styles";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import CellStylesMenu from "../../cell-styles/components/CellStylesMenu.vue";
import TableStylesMenu from "../../table-styles/components/TableStylesMenu.vue";
import { useAppI18n } from "../../../shared/i18n";
import ConditionalFormattingMenu from "../../conditional-formatting/components/ConditionalFormattingMenu.vue";

defineProps<{
  disabled?: boolean;
  cellStylesDisabled?: boolean;
  editSessionId?: string;
  cellStyles?: readonly CellStyleDefinition[];
  tableStyles?: readonly TableStyleDefinition[];
  pivotTableStyles?: readonly PivotTableStyleDefinition[];
  selectedTableStyleId?: string;
  selectedTableStyleColor?: string;
  hasTable?: boolean;
  theme?: WorkbookTheme;
}>();
const { conditionalFormatting, cellStyles: cells, tableStyles: tables } = useHomeToolActions();

const { t } = useAppI18n();
</script>

<template>
  <section
    class="home-styles-group"
    data-ribbon-group="styles"
    role="group"
    :aria-label="t('format.styleRuleTools')"
  >
    <ConditionalFormattingMenu
      :disabled="disabled"
      :edit-session-id="editSessionId"
      @create="conditionalFormatting.open"
      @manage="conditionalFormatting.open()"
      @clear="conditionalFormatting.clear"
    />
    <div class="home-styles-group__styles">
      <div class="home-styles-group__row" data-ribbon-row="1">
        <TableStylesMenu
          :disabled="disabled"
          :edit-session-id="editSessionId"
          :custom-styles="tableStyles"
          :custom-pivot-styles="pivotTableStyles"
          :selected-style-id="selectedTableStyleId"
          :selected-accent-color="selectedTableStyleColor"
          :theme-accent-color="theme?.accentColors[0]"
          :has-table="hasTable"
          @apply="tables.applyStyle"
          @create="tables.openStyle()"
          @edit="tables.openStyle"
          @delete="tables.deleteStyle"
          @create-pivot="tables.openPivotStyle()"
          @edit-pivot="tables.openPivotStyle"
          @delete-pivot="tables.deletePivotStyle"
          @clear="tables.clearStyle"
          @manage="tables.openSettings"
        />
      </div>
      <div class="home-styles-group__row" data-ribbon-row="2">
        <CellStylesMenu
          :disabled="cellStylesDisabled ?? disabled"
          :edit-session-id="editSessionId"
          :custom-styles="cellStyles ?? []"
          :theme="theme"
          @apply="cells.applyStyle"
          @create="cells.createStyle"
          @edit="cells.editStyle"
          @delete="cells.deleteStyle"
          @merge="cells.openMerge"
        />
      </div>
    </div>
  </section>
</template>

<style scoped lang="scss">
@use "../../../shared/ribbon/ribbon-layout" as ribbon;

.home-styles-group {
  @include ribbon.columns;

  &__styles {
    @include ribbon.two-rows;
  }

  &__row {
    @include ribbon.row;
  }
}
</style>
