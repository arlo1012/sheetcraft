<script setup lang="ts">
import { computed, ref, useId, watch, onBeforeUnmount } from "vue";
import { X, GripVertical, Search } from "lucide-vue-next";
import { Alert as TAlert } from "tdesign-vue-next/es/alert";
import { Button as TButton } from "tdesign-vue-next/es/button";
import { Input } from "tdesign-vue-next/es/input";
import { Checkbox } from "tdesign-vue-next/es/checkbox";
import { RadioGroup, RadioButton } from "tdesign-vue-next/es/radio";
import { Select as TSelect } from "tdesign-vue-next/es/select";
import {
  getPivotTableSource,
  normalizePivotTable,
  type PivotAggregate,
  type SheetPivotTable,
} from "@sheetcraft/core/pivot-tables";
import { isFormulaError } from "@sheetcraft/core/formula";
import type { Workbook } from "@sheetcraft/core/workbook";
import { useAppI18n } from "../../../shared/i18n";
import { vNativeControl } from "../../../shared/tdesign/native-control";
import PivotFieldArea from "./PivotFieldArea.vue";
import PivotFieldSettingsDialog from "./PivotFieldSettingsDialog.vue";
import {
  placePivotField,
  pivotAreaFields,
  removePivotField,
  setPivotValuesPlacement,
  type PivotArea,
  type PivotFieldChoice,
  type PivotFieldDrag,
} from "../pivot-field-edits";
const props = defineProps<{
  table: SheetPivotTable;
  workbook: Workbook;
  revision: number;
  disabled: boolean;
}>();
const emit = defineEmits<{
  update: [table: SheetPivotTable];
  close: [];
  settingsOpen: [value: boolean];
}>();
const { t } = useAppI18n();
const searchInputId = `pivot-fields-search-${useId()}`;
const search = ref("");
const dragging = ref<PivotFieldDrag>();
const settings = ref<{ area: PivotArea; index: number }>();
const source = computed(() => {
  void props.revision;
  try {
    return getPivotTableSource(props.workbook, props.table);
  } catch {
    return undefined;
  }
});
const choices = computed<PivotFieldChoice[]>(() => {
  const info = source.value;
  if (!info) return [];
  const types = info.headers.map(() => ({ number: false, other: false }));
  for (const record of info.records())
    record.forEach((value, field) => {
      if (typeof value === "number") types[field]!.number = true;
      else types[field]!.other = true;
    });
  return info.headers.map((label, field) => ({
    field,
    label,
    numeric: types[field]!.number && !types[field]!.other,
    hasNumbers: types[field]!.number,
  }));
});
const filtered = computed(() =>
  choices.value.filter((choice) =>
    choice.label.toLocaleLowerCase().includes(search.value.toLocaleLowerCase()),
  ),
);
const used = computed(
  () =>
    new Set([
      ...props.table.rowFields,
      ...props.table.columnFields,
      ...props.table.values.filter((value) => !value.calculatedField).map((value) => value.field),
      ...props.table.filters.map((filter) => filter.field),
    ]),
);
const filteredCalculatedFields = computed(() =>
  (props.table.calculatedFields ?? []).filter((field) =>
    field.name.toLocaleLowerCase().includes(search.value.toLocaleLowerCase()),
  ),
);
const usedCalculated = computed(
  () =>
    new Set(
      props.table.values
        .map((value) => value.calculatedField?.trim().toLowerCase())
        .filter((name): name is string => !!name),
    ),
);
const items = (area: PivotArea) =>
  pivotAreaFields(props.table, area).map((field, index) => ({
    field,
    label:
      area === "values"
        ? props.table.values[index]!.caption
        : (choices.value.find((choice) => choice.field === field)?.label ?? String(field + 1)),
  }));
const caption = (aggregate: PivotAggregate, label: string) =>
  aggregate === "sum" || aggregate === "count"
    ? t(aggregate === "sum" ? "pivot.sumOf" : "pivot.countOf", { field: label })
    : `${t(`pivot.${aggregate}`)} · ${label}`;
function place(drag: PivotFieldDrag, area: PivotArea, index: number): void {
  if (props.disabled) return;
  const choice = choices.value.find((choice) => choice.field === drag.field);
  if (!choice) return;
  if (area === "values" && props.table.values.length >= 16 && drag.area !== "values") return;
  emit("update", placePivotField(props.table, drag, area, index, choice, caption));
}
function add(area: PivotArea, field: number): void {
  place({ field }, area, pivotAreaFields(props.table, area).length);
}
function remove(area: PivotArea, index: number): void {
  if (!props.disabled) emit("update", removePivotField(props.table, area, index));
}
function move(from: PivotArea, index: number, to: PivotArea, at: number): void {
  const field = pivotAreaFields(props.table, from)[index];
  if (field !== undefined) place({ field, area: from, index }, to, at);
}
function toggle(field: number, checked: boolean): void {
  if (props.disabled) return;
  if (checked) {
    const choice = choices.value.find((entry) => entry.field === field);
    if (choice) add((choice.hasNumbers ?? choice.numeric) ? "values" : "rows", field);
  } else {
    let next = normalizePivotTable(props.table);
    for (const area of ["rows", "columns", "values", "filters"] as const) {
      for (let index = pivotAreaFields(next, area).length - 1; index >= 0; index--) {
        if (
          pivotAreaFields(next, area)[index] === field &&
          !(area === "values" && next.values[index]?.calculatedField)
        )
          next = removePivotField(next, area, index);
      }
    }
    emit("update", next);
  }
}
function toggleCalculated(name: string, checked: boolean): void {
  if (props.disabled) return;
  const key = name.trim().toLowerCase();
  if (checked) {
    if (props.table.values.length >= 16) return;
    const next = normalizePivotTable(props.table);
    const cf = next.calculatedFields?.find((entry) => entry.name.trim().toLowerCase() === key);
    if (!cf) return;
    next.values.push({
      field: -1,
      calculatedField: cf.name,
      aggregate: "sum",
      caption: cf.name,
      ...(cf.numberFormat ? { numberFormat: { ...cf.numberFormat } } : {}),
    });
    emit("update", normalizePivotTable(next));
  } else {
    let next = normalizePivotTable(props.table);
    for (let index = next.values.length - 1; index >= 0; index--) {
      if (next.values[index]?.calculatedField?.trim().toLowerCase() === key)
        next = removePivotField(next, "values", index);
    }
    emit("update", next);
  }
}
const valuesDataPosition = computed(() =>
  Math.min(props.table.dataPosition ?? props.table.rowFields.length, props.table.rowFields.length),
);
const valuesPositionOptions = computed(() => [
  ...props.table.rowFields.map((field, index) => ({
    value: index,
    label: t("pivot.beforeField", {
      field: choices.value.find((choice) => choice.field === field)?.label ?? String(field + 1),
    }),
  })),
  { value: props.table.rowFields.length, label: t("pivot.afterRowFields") },
]);
function setValuesOnRows(onRows: boolean): void {
  if (!props.disabled) emit("update", setPivotValuesPlacement(props.table, onRows));
}
function setValuesDataPosition(value: unknown): void {
  if (props.disabled || typeof value !== "number" || !Number.isInteger(value)) return;
  emit("update", setPivotValuesPlacement(props.table, true, value));
}
function drop(area: PivotArea, index: number): void {
  if (dragging.value) place(dragging.value, area, index);
  dragging.value = undefined;
}
function start(event: DragEvent, choice: PivotFieldChoice): void {
  if (props.disabled) {
    event.preventDefault();
    return;
  }
  event.dataTransfer?.setData("text/plain", choice.label);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = "copyMove";
  dragging.value = { field: choice.field };
}
function dropRemove(event: DragEvent): void {
  if (!dragging.value?.area || dragging.value.index === undefined || props.disabled) return;
  event.preventDefault();
  remove(dragging.value.area, dragging.value.index);
  dragging.value = undefined;
}
const settingField = computed(() =>
  settings.value
    ? pivotAreaFields(props.table, settings.value.area)[settings.value.index]
    : undefined,
);
const settingName = computed(() => {
  if (settings.value?.area === "values") {
    const entry = props.table.values[settings.value.index];
    if (entry?.calculatedField) return entry.calculatedField;
  }
  return choices.value.find((choice) => choice.field === settingField.value)?.label ?? "";
});
const settingChoices = computed(() => {
  const info = source.value,
    field = settingField.value;
  if (!info || field === undefined || settings.value?.area !== "filters") return [];
  const values = new Map<string, string>();
  for (const record of info.records()) {
    const value = record[field] ?? null;
    if (!isFormulaError(value))
      values.set(
        JSON.stringify(value),
        value === null || value === "" ? t("pivot.empty") : String(value),
      );
  }
  return [...values].map(([value, label]) => ({ value, label }));
});
watch(
  () => props.table.id,
  () => {
    search.value = "";
    dragging.value = undefined;
    settings.value = undefined;
  },
);
watch(settings, (value) => emit("settingsOpen", !!value));
onBeforeUnmount(() => emit("settingsOpen", false));
watch(
  () => props.table,
  () => {
    settings.value = undefined;
  },
);
function confirmSettings(table: SheetPivotTable): void {
  if (!props.disabled && table.id === props.table.id) emit("update", table);
  settings.value = undefined;
}
defineExpose({
  openFieldSettings: (field?: { area: PivotArea; index: number }) => {
    if (field) {
      settings.value = field;
      return;
    }
    const area: PivotArea = props.table.values.length
      ? "values"
      : props.table.rowFields.length
        ? "rows"
        : props.table.columnFields.length
          ? "columns"
          : "filters";
    if (pivotAreaFields(props.table, area).length) settings.value = { area, index: 0 };
  },
});
</script>
<template>
  <aside class="pivot-fields-pane" :aria-label="t('pivot.fieldList')">
    <header class="pivot-fields-pane__header">
      <div class="pivot-fields-pane__heading">
        <strong>{{ t("pivot.title") }}</strong>
        <span :title="table.name">{{ table.name }}</span>
      </div>
      <TButton
        variant="text"
        shape="square"
        size="small"
        :aria-label="t('common.close')"
        :title="t('common.close')"
        @click="emit('close')"
      >
        <template #icon><X class="sheetcraft-action-icon" aria-hidden="true" /></template>
      </TButton>
    </header>
    <div class="pivot-fields-pane__body">
      <section
        class="pivot-fields-pane__available"
        @dragover="dragging?.area && !disabled && $event.preventDefault()"
        @drop="dropRemove"
      >
        <h3>{{ t("pivot.fieldList") }}</h3>
        <p>{{ t("pivot.dragHint") }}</p>
        <Input
          v-model="search"
          size="small"
          v-native-control="{
            attributes: {
              id: searchInputId,
              name: searchInputId,
              'aria-label': t('pivot.searchFields'),
            },
          }"
          :placeholder="t('pivot.searchFields')"
          :aria-label="t('pivot.searchFields')"
          clearable
        >
          <template #prefixIcon
            ><Search class="sheetcraft-action-icon" aria-hidden="true"
          /></template>
        </Input>
        <ul class="pivot-fields-pane__fields">
          <li
            v-for="choice in filtered"
            :key="choice.field"
            :draggable="!disabled"
            :data-pivot-source-field="choice.field"
            @dragstart="start($event, choice)"
            @dragend="dragging = undefined"
          >
            <GripVertical
              class="sheetcraft-action-icon pivot-fields-pane__grip"
              aria-hidden="true"
            />
            <Checkbox
              class="pivot-fields-pane__field-check"
              :checked="used.has(choice.field)"
              :disabled="disabled"
              @change="toggle(choice.field, Boolean($event))"
              ><span class="pivot-fields-pane__field-label" :title="choice.label">{{
                choice.label
              }}</span></Checkbox
            >
          </li>
          <li
            v-for="calc in filteredCalculatedFields"
            :key="`calc:${calc.name}`"
            :data-pivot-calculated-field="calc.name"
          >
            <Checkbox
              class="pivot-fields-pane__field-check"
              :checked="usedCalculated.has(calc.name.toLowerCase())"
              :disabled="disabled"
              @change="toggleCalculated(calc.name, Boolean($event))"
              ><span class="pivot-fields-pane__field-label" :title="calc.name">{{
                calc.name
              }}</span></Checkbox
            >
          </li>
        </ul>
        <TAlert v-if="!source" theme="error" :message="t('pivot.sourceUnavailable')" role="alert" />
      </section>
      <section class="pivot-fields-pane__configuration">
        <h3>{{ t("pivot.areas") }}</h3>
        <p>{{ t("pivot.areaHint") }}</p>
        <div class="pivot-fields-pane__areas">
          <PivotFieldArea
            area="filters"
            :items="items('filters')"
            :choices="choices"
            :disabled="disabled"
            :dragging="!!dragging"
            @add="add('filters', $event)"
            @remove="remove('filters', $event)"
            @move="(index, to, at) => move('filters', index, to, at)"
            @settings="settings = { area: 'filters', index: $event }"
            @drag-start="dragging = $event"
            @drag-end="dragging = undefined"
            @drop-field="drop('filters', $event)"
          />
          <PivotFieldArea
            area="columns"
            :items="items('columns')"
            :choices="choices"
            :disabled="disabled"
            :dragging="!!dragging"
            @add="add('columns', $event)"
            @remove="remove('columns', $event)"
            @move="(index, to, at) => move('columns', index, to, at)"
            @settings="settings = { area: 'columns', index: $event }"
            @drag-start="dragging = $event"
            @drag-end="dragging = undefined"
            @drop-field="drop('columns', $event)"
          />
          <PivotFieldArea
            area="rows"
            :items="items('rows')"
            :choices="choices"
            :disabled="disabled"
            :dragging="!!dragging"
            @add="add('rows', $event)"
            @remove="remove('rows', $event)"
            @move="(index, to, at) => move('rows', index, to, at)"
            @settings="settings = { area: 'rows', index: $event }"
            @drag-start="dragging = $event"
            @drag-end="dragging = undefined"
            @drop-field="drop('rows', $event)"
          />
          <PivotFieldArea
            area="values"
            :items="items('values')"
            :choices="choices"
            :disabled="disabled"
            :dragging="!!dragging"
            @add="add('values', $event)"
            @remove="remove('values', $event)"
            @move="(index, to, at) => move('values', index, to, at)"
            @settings="settings = { area: 'values', index: $event }"
            @drag-start="dragging = $event"
            @drag-end="dragging = undefined"
            @drop-field="drop('values', $event)"
          />
        </div>
        <div
          v-if="table.values.length > 0"
          class="pivot-fields-pane__values-placement"
          data-pivot-values-placement
        >
          <span class="pivot-fields-pane__placement-label">{{ t("pivot.valuesPlacement") }}</span>
          <RadioGroup
            variant="default-filled"
            size="small"
            :value="table.dataOnRows ? 'rows' : 'columns'"
            :disabled="disabled"
            :aria-label="t('pivot.valuesPlacement')"
            @change="setValuesOnRows($event === 'rows')"
          >
            <RadioButton value="columns">{{ t("pivot.columns") }}</RadioButton>
            <RadioButton value="rows">{{ t("pivot.rows") }}</RadioButton>
          </RadioGroup>
          <TSelect
            v-if="table.dataOnRows && table.rowFields.length > 0"
            size="small"
            :value="valuesDataPosition"
            :options="valuesPositionOptions"
            :disabled="disabled"
            :aria-label="t('pivot.valuesPosition')"
            data-pivot-values-position
            @change="setValuesDataPosition($event)"
          />
        </div>
      </section>
    </div>
    <PivotFieldSettingsDialog
      v-if="settings && settingField !== undefined"
      :key="`${table.id}-${settings.area}-${settings.index}`"
      :table="table"
      :area="settings.area"
      :index="settings.index"
      :name="settingName"
      :choices="settingChoices"
      :headers="source?.headers ?? []"
      :records="
        settings.area === 'values'
          ? (table.dataCache?.records ?? [...(source?.records() ?? [])])
          : []
      "
      :date-system="workbook.dateSystem"
      :disabled="disabled"
      @confirm="confirmSettings"
      @close="settings = undefined"
    />
  </aside>
</template>
<style scoped lang="scss">
@use "../../../shared/format-pane/side-pane" as sidePane;

.pivot-fields-pane {
  @include sidePane.shell;
  @include sidePane.mobile-width;

  &__header {
    @include sidePane.header;
  }

  &__heading {
    @include sidePane.heading;
  }

  &__body {
    @include sidePane.body;
    display: grid;
    grid-template-rows: minmax(180px, 1.1fr) minmax(240px, 1fr);
    gap: 14px;
  }

  h3 {
    margin: 0;
    font-size: inherit;
    font-weight: var(--sheetcraft-font-weight-semibold);
  }
  p {
    margin: 0;
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
  }
  &__available {
    display: grid;
    grid-template-rows: auto auto auto minmax(0, 1fr);
    min-height: 0;
    gap: 8px;
  }
  &__fields {
    list-style: none;
    margin: 0;
    padding: 6px;
    min-height: 0;
    overflow: auto;
    border: 1px solid var(--sheetcraft-border-control);
    border-radius: var(--sheetcraft-radius-default);
    background: var(--sheetcraft-surface-panel);
    li {
      display: flex;
      align-items: center;
      gap: 6px;
      min-height: 28px;
      padding: 0 4px;
      cursor: grab;
      border-radius: var(--sheetcraft-radius-small);
      &:hover {
        background: var(--sheetcraft-surface-hover);
      }
    }
  }
  &__grip {
    flex-shrink: 0;
    color: var(--sheetcraft-text-secondary);
  }
  &__field-check {
    flex: 1;
    min-width: 0;
  }
  &__field-label {
    display: block;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  &__configuration {
    display: grid;
    grid-template-rows: auto auto minmax(0, 1fr) auto;
    min-height: 0;
    gap: 8px;
  }
  &__values-placement {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding-top: 4px;
    border-top: 1px solid var(--sheetcraft-border-subtle);
  }
  &__placement-label {
    font-size: var(--sheetcraft-font-size-body-small);
    color: var(--sheetcraft-text-secondary);
  }
  &__areas {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    grid-template-rows: repeat(2, minmax(0, 1fr));
    min-height: 0;
    gap: 10px 12px;
  }
}
</style>
