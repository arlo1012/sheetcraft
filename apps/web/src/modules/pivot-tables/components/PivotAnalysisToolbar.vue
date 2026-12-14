<script setup lang="ts">
import { useId } from "vue";
import { Input } from "tdesign-vue-next/es/input";
import {
  Settings2,
  RefreshCw,
  Database,
  Eraser,
  Move,
  Trash2,
  ChartColumnIncreasing,
  PanelRight,
  Table2,
  ListTree,
  ListX,
  ListFilter,
  Calculator,
} from "lucide-vue-next";
import type { SheetPivotTable } from "@sheetcraft/core/pivot-tables";
import { useAppI18n } from "../../../shared/i18n";
import { vNativeControl } from "../../../shared/tdesign/native-control";
import RibbonToolbar from "../../../shared/ribbon/RibbonToolbar.vue";
import RibbonButton from "../../../shared/ribbon/RibbonButton.vue";
export interface PivotAnalysisToolbarActions {
  rename(name: string): void;
  settings(): void;
  refresh(): void;
  source(): void;
  clear(): void;
  move(): void;
  remove(): void;
  chart(): void;
  insertSlicer(): void;
  fields(): void;
  convert(): void;
  group(): void;
  ungroup(): void;
  calculatedFields?(): void;
}

const props = defineProps<{
  actions: PivotAnalysisToolbarActions;

  table: SheetPivotTable;
  disabled: boolean;
  fieldsVisible: boolean;
  activeField: string;
  groupEnabled?: boolean;
  ungroupEnabled?: boolean;
  slicerDisabled?: boolean;
}>();

const { t } = useAppI18n();
const nameInputId = `pivot-analysis-name-${useId()}`;
function rename(value: string): void {
  const name = value.trim();
  if (name && name !== props.table.name && !props.disabled) props.actions.rename(name);
}
</script>
<template>
  <RibbonToolbar :label="t('pivot.analysis')">
    <section class="pivot-analysis__group">
      <div class="pivot-analysis__stack">
        <label :for="nameInputId">{{ t("pivot.name") }}</label>
        <Input
          :key="`${table.id}-${table.name}`"
          v-native-control="{
            attributes: {
              id: nameInputId,
              name: nameInputId,
              'aria-label': t('pivot.name'),
            },
          }"
          :default-value="table.name"
          size="small"
          :maxlength="200"
          :disabled="disabled"
          :aria-label="t('pivot.name')"
          @blur="rename(String($event))"
          @enter="rename(String($event))"
        />
      </div>
    </section>
    <section class="pivot-analysis__group">
      <div class="pivot-analysis__stack">
        <span>{{ t("pivot.activeField") }}</span>
        <span class="pivot-analysis__field">{{ activeField || "—" }}</span>
      </div>
      <RibbonButton
        variant="tall"
        :label="t('pivot.fieldSettings')"
        :text="t('pivot.fieldSettings')"
        :disabled="disabled || !activeField"
        @activate="actions.settings"
        ><Settings2
      /></RibbonButton>
    </section>
    <section class="pivot-analysis__group">
      <RibbonButton
        variant="tall"
        :label="t('pivot.group')"
        :text="t('pivot.group')"
        :disabled="disabled || !groupEnabled"
        @activate="actions.group"
        ><ListTree
      /></RibbonButton>
      <RibbonButton
        variant="tall"
        :label="t('pivot.ungroup')"
        :text="t('pivot.ungroup')"
        :disabled="disabled || !ungroupEnabled"
        @activate="actions.ungroup"
        ><ListX
      /></RibbonButton>
      <RibbonButton
        variant="tall"
        :label="t('pivot.calculatedFields')"
        :text="t('pivot.calculatedFields')"
        :disabled="disabled || !actions.calculatedFields"
        data-pivot-action="calculated-fields"
        @activate="actions.calculatedFields?.()"
        ><Calculator
      /></RibbonButton>
    </section>
    <section class="pivot-analysis__group">
      <RibbonButton
        variant="tall"
        :label="t('pivot.refresh')"
        :text="t('pivot.refresh')"
        :disabled="disabled"
        @activate="actions.refresh"
        ><RefreshCw
      /></RibbonButton>
      <RibbonButton
        variant="tall"
        :label="t('pivot.changeSource')"
        :text="t('pivot.changeSource')"
        :disabled="disabled"
        @activate="actions.source"
        ><Database
      /></RibbonButton>
    </section>
    <section class="pivot-analysis__group">
      <RibbonButton
        variant="tall"
        :label="t('pivot.clearFields')"
        :text="t('pivot.clearFields')"
        :disabled="disabled"
        @activate="actions.clear"
        ><Eraser
      /></RibbonButton>
      <div class="pivot-analysis__stack">
        <RibbonButton
          :label="t('pivot.move')"
          :text="t('pivot.move')"
          :disabled="disabled"
          @activate="actions.move"
          ><Move
        /></RibbonButton>
        <RibbonButton
          :label="t('pivot.delete')"
          :text="t('pivot.delete')"
          :disabled="disabled"
          @activate="actions.remove"
          ><Trash2
        /></RibbonButton>
      </div>
      <RibbonButton
        variant="tall"
        :label="t('pivot.convert')"
        :text="t('pivot.convert')"
        :disabled="disabled"
        @activate="actions.convert"
        ><Table2
      /></RibbonButton>
    </section>
    <section class="pivot-analysis__group">
      <RibbonButton
        variant="tall"
        :label="t('tables.insertSlicer')"
        :text="t('tables.insertSlicer')"
        :disabled="disabled || slicerDisabled"
        data-pivot-action="insert-slicer"
        @activate="actions.insertSlicer"
        ><ListFilter
      /></RibbonButton>
      <RibbonButton
        variant="tall"
        :label="t('pivot.chart')"
        :text="t('pivot.chart')"
        :disabled="disabled"
        @activate="actions.chart"
        ><ChartColumnIncreasing
      /></RibbonButton>
      <RibbonButton
        variant="tall"
        :label="t('pivot.fieldList')"
        :text="t('pivot.fieldList')"
        :pressed="fieldsVisible"
        @activate="actions.fields"
        ><PanelRight
      /></RibbonButton>
    </section>
  </RibbonToolbar>
</template>
<style scoped lang="scss">
@use "../../../shared/ribbon/ribbon-layout" as ribbon;
.pivot-analysis {
  &__group {
    @include ribbon.columns;
  }
  &__stack {
    @include ribbon.stack;
    min-width: 110px;
    max-width: 180px;
  }
  &__field {
    box-sizing: border-box;
    height: var(--ribbon-control-height, 26px);
    font-size: var(--sheetcraft-font-size-body-medium);
    line-height: var(--sheetcraft-line-height-body-medium);
    padding: 2px 6px;
    border: 1px solid var(--sheetcraft-border-control);
    border-radius: 3px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
}
</style>
