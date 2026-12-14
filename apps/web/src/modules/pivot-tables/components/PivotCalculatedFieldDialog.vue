<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import { Button } from "tdesign-vue-next/es/button";
import { Checkbox } from "tdesign-vue-next/es/checkbox";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Input } from "tdesign-vue-next/es/input";
import { InputNumber } from "tdesign-vue-next/es/input-number";
import { Select } from "tdesign-vue-next/es/select";
import { Tabs, TabPanel } from "tdesign-vue-next/es/tabs";
import {
  getPivotTableSource,
  normalizePivotCalculatedFields,
  normalizePivotCalculatedItems,
  normalizePivotTable,
  parsePivotFormula,
  type PivotCalculatedField,
  type PivotCalculatedItem,
  type PivotValueField,
  type SheetPivotTable,
} from "@sheetcraft/core/pivot-tables";
import { isFormulaError } from "@sheetcraft/core/formula";
import type { Workbook } from "@sheetcraft/core/workbook";
import DialogFooter from "../../../shared/dialog/DialogFooter.vue";
import OptionList from "../../../shared/option-list/OptionList.vue";
import { useAppI18n } from "../../../shared/i18n";
import { vNativeControl } from "../../../shared/tdesign/native-control";
import { reconcilePivotAxisFilters } from "../pivot-field-edits";

const props = defineProps<{
  table: SheetPivotTable;
  workbook: Workbook;
  revision?: number;
  disabled?: boolean;
  activeField?: number;
}>();
const emit = defineEmits<{ confirm: [table: SheetPivotTable]; close: [] }>();

const { t } = useAppI18n();
const idBase = useId().replaceAll(":", "");
const root = ref<HTMLElement>();
const popupProps = { attach: () => root.value ?? document.body };

const activeTab = ref<"fields" | "items">("fields");
const errorMessage = ref<string>();

const fieldsDraft = ref<PivotCalculatedField[]>([]);
const itemsDraft = ref<PivotCalculatedItem[]>([]);
const valuesDraft = ref<PivotValueField[]>([]);

const editingFieldIndex = ref<number | null>(null);
const fieldName = ref("");
const fieldFormula = ref("");
const fieldIncludeInValues = ref(true);
const selectedAvailableField = ref<string>();

const selectedItemField = ref<number>();
const editingItemIndex = ref<number | null>(null);
const itemName = ref("");
const itemFormula = ref("");
const itemSolveOrder = ref<number | undefined>();
const selectedAvailableItem = ref<string>();

const source = computed(() => {
  void props.revision;
  try {
    return getPivotTableSource(props.workbook, props.table);
  } catch {
    return undefined;
  }
});

const rawHeaders = computed(() => source.value?.headers ?? props.table.dataCache?.headers ?? []);
const calcFieldBase = computed(() =>
  Math.max(
    rawHeaders.value.length,
    ...(props.table.groups?.map((group) => group.field + 1) ?? [0]),
  ),
);

function formatFormulaRef(name: string): string {
  const trimmed = name.trim();
  if (
    /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(trimmed) &&
    trimmed.toUpperCase() !== "TRUE" &&
    trimmed.toUpperCase() !== "FALSE"
  )
    return trimmed;
  return `'${trimmed.replaceAll("'", "''")}'`;
}

function appendToken(current: string, token: string): string {
  const formatted = formatFormulaRef(token);
  const trimmed = current.trimEnd();
  if (!trimmed) return `=${formatted}`;
  return /[+\-*/^&=(,<>]$/.test(trimmed) ? `${trimmed} ${formatted}` : `${trimmed} + ${formatted}`;
}

function isFieldInValues(name: string, index: number | null = editingFieldIndex.value): boolean {
  const key = name.trim().toLowerCase();
  return valuesDraft.value.some(
    (value) =>
      value.calculatedField?.trim().toLowerCase() === key ||
      (index !== null &&
        value.calculatedField === undefined &&
        value.field === calcFieldBase.value + index),
  );
}

function resetFieldEditor(): void {
  editingFieldIndex.value = null;
  fieldName.value = "";
  fieldFormula.value = "";
  fieldIncludeInValues.value = true;
  errorMessage.value = undefined;
}

function resetItemEditor(): void {
  editingItemIndex.value = null;
  itemName.value = "";
  itemFormula.value = "";
  itemSolveOrder.value = undefined;
  errorMessage.value = undefined;
}

const axisFields = computed(() => {
  const seen = new Set<number>();
  const ordered: number[] = [];
  for (const field of [
    ...props.table.rowFields,
    ...props.table.columnFields,
    ...itemsDraft.value.map((item) => item.field),
  ]) {
    if (field >= 0 && field < rawHeaders.value.length && !seen.has(field)) {
      seen.add(field);
      ordered.push(field);
    }
  }
  return ordered.map((value) => ({ value, label: rawHeaders.value[value] ?? String(value + 1) }));
});

function initialize(): void {
  fieldsDraft.value = (props.table.calculatedFields ?? []).map((entry) => ({
    ...entry,
    ...(entry.numberFormat ? { numberFormat: { ...entry.numberFormat } } : {}),
  }));
  itemsDraft.value = (props.table.calculatedItems ?? []).map((entry) => ({ ...entry }));
  // Canonicalize legacy index-based calculated value entries so deletions never shift field indices.
  valuesDraft.value = props.table.values.map((entry) => {
    if (entry.calculatedField === undefined && entry.field >= calcFieldBase.value) {
      const calc = fieldsDraft.value[entry.field - calcFieldBase.value];
      if (calc) return { ...entry, field: -1, calculatedField: calc.name };
    }
    return {
      ...entry,
      ...(entry.display
        ? {
            display: {
              ...entry.display,
              ...(entry.display.baseItem ? { baseItem: { ...entry.display.baseItem } } : {}),
            },
          }
        : {}),
    };
  });
  resetFieldEditor();
  resetItemEditor();
  const available = axisFields.value;
  selectedItemField.value =
    props.activeField !== undefined && available.some((entry) => entry.value === props.activeField)
      ? props.activeField
      : available[0]?.value;
  selectedAvailableField.value = rawHeaders.value[0];
  selectedAvailableItem.value = undefined;
  errorMessage.value = undefined;
}

watch(() => [props.table, props.activeField], initialize, { immediate: true });

watch(selectedItemField, () => {
  resetItemEditor();
  selectedAvailableItem.value = availableItemOptions.value[0]?.value;
});

const existingFieldOptions = computed(() =>
  fieldsDraft.value.map((entry, index) => ({
    value: String(index),
    label: `${entry.name}  (${entry.formula})`,
  })),
);

const availableFieldOptions = computed(() => {
  const editedName =
    editingFieldIndex.value !== null
      ? fieldsDraft.value[editingFieldIndex.value]?.name.trim().toLowerCase()
      : undefined;
  const names = [
    ...rawHeaders.value,
    ...fieldsDraft.value
      .map((entry) => entry.name)
      .filter((name) => name.trim().toLowerCase() !== editedName),
  ];
  return names.map((name) => ({ value: name, label: name }));
});

const currentFieldItems = computed(() =>
  itemsDraft.value
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.field === selectedItemField.value),
);

const existingItemOptions = computed(() =>
  currentFieldItems.value.map(({ entry, index }) => ({
    value: String(index),
    label:
      entry.solveOrder !== undefined
        ? `${entry.name}  (${entry.formula}) [${entry.solveOrder}]`
        : `${entry.name}  (${entry.formula})`,
  })),
);

const availableItemOptions = computed(() => {
  const field = selectedItemField.value;
  if (field === undefined) return [];
  const members = new Set<string>();
  const records = source.value?.records() ?? props.table.dataCache?.records.values() ?? [];
  for (const record of records) {
    const value = record[field];
    if (value === null || value === undefined || value === "" || isFormulaError(value)) continue;
    members.add(String(value));
  }
  const editedName =
    editingItemIndex.value !== null
      ? itemsDraft.value[editingItemIndex.value]?.name.trim().toLowerCase()
      : undefined;
  for (const { entry } of currentFieldItems.value) {
    if (entry.name.trim().toLowerCase() !== editedName) members.add(entry.name);
  }
  return [...members].map((name) => ({ value: name, label: name }));
});

function selectExistingField(value: string): void {
  const index = Number(value);
  const entry = fieldsDraft.value[index];
  if (!entry) return;
  editingFieldIndex.value = index;
  fieldName.value = entry.name;
  fieldFormula.value = entry.formula;
  fieldIncludeInValues.value = isFieldInValues(entry.name, index);
  errorMessage.value = undefined;
}

function selectExistingItem(value: string): void {
  const index = Number(value);
  const entry = itemsDraft.value[index];
  if (!entry) return;
  editingItemIndex.value = index;
  itemName.value = entry.name;
  itemFormula.value = entry.formula;
  itemSolveOrder.value = entry.solveOrder;
  errorMessage.value = undefined;
}

function insertFieldToken(name: string): void {
  if (props.disabled) return;
  fieldFormula.value = appendToken(fieldFormula.value, name);
  errorMessage.value = undefined;
}

function insertItemToken(name: string): void {
  if (props.disabled) return;
  itemFormula.value = appendToken(itemFormula.value, name);
  errorMessage.value = undefined;
}

function saveField(): boolean {
  if (props.disabled) return false;
  errorMessage.value = undefined;
  const trimmedName = fieldName.value.trim();
  const trimmedFormula = fieldFormula.value.trim();
  if (!trimmedName || trimmedName.length > 200 || !trimmedFormula || trimmedFormula.length > 8192) {
    errorMessage.value = t("pivot.calcInvalidFormula");
    return false;
  }
  try {
    parsePivotFormula(trimmedFormula);
  } catch {
    errorMessage.value = t("pivot.calcInvalidFormula");
    return false;
  }
  const key = trimmedName.toLowerCase();
  const collisionWithHeader = rawHeaders.value.some(
    (header) => header.trim().toLowerCase() === key,
  );
  const collisionWithOther = fieldsDraft.value.some(
    (entry, index) => index !== editingFieldIndex.value && entry.name.trim().toLowerCase() === key,
  );
  if (collisionWithHeader || collisionWithOther) {
    errorMessage.value = t("pivot.calcDuplicateName");
    return false;
  }
  const previous =
    editingFieldIndex.value !== null ? fieldsDraft.value[editingFieldIndex.value] : undefined;
  const nextEntry: PivotCalculatedField = {
    name: trimmedName,
    formula: trimmedFormula,
    ...(previous?.numberFormat ? { numberFormat: { ...previous.numberFormat } } : {}),
  };
  const nextFields = [...fieldsDraft.value];
  if (editingFieldIndex.value !== null && previous) {
    nextFields[editingFieldIndex.value] = nextEntry;
  } else {
    nextFields.push(nextEntry);
  }
  try {
    normalizePivotCalculatedFields(nextFields);
  } catch {
    errorMessage.value = t("pivot.calcInvalidFormula");
    return false;
  }
  const oldKey = previous?.name.trim().toLowerCase();
  const nextValues = valuesDraft.value.map((value) =>
    oldKey && value.calculatedField?.trim().toLowerCase() === oldKey
      ? {
          ...value,
          calculatedField: trimmedName,
          caption: value.caption === previous?.name ? trimmedName : value.caption,
        }
      : value,
  );
  const existingValueIndex = nextValues.findIndex(
    (value) => value.calculatedField?.trim().toLowerCase() === key,
  );
  if (fieldIncludeInValues.value && existingValueIndex < 0 && nextValues.length < 16) {
    nextValues.push({
      field: -1,
      calculatedField: trimmedName,
      aggregate: "sum",
      caption: trimmedName,
    });
  } else if (!fieldIncludeInValues.value && existingValueIndex >= 0) {
    nextValues.splice(existingValueIndex, 1);
  }
  fieldsDraft.value = nextFields;
  valuesDraft.value = nextValues;
  resetFieldEditor();
  return true;
}

function deleteField(): void {
  if (props.disabled || editingFieldIndex.value === null) return;
  const index = editingFieldIndex.value;
  const removed = fieldsDraft.value[index];
  if (!removed) return;
  const removedKey = removed.name.trim().toLowerCase();
  fieldsDraft.value = fieldsDraft.value.filter((_, itemIndex) => itemIndex !== index);
  valuesDraft.value = valuesDraft.value.filter(
    (value) => value.calculatedField?.trim().toLowerCase() !== removedKey,
  );
  resetFieldEditor();
}

function saveItem(): boolean {
  if (props.disabled || selectedItemField.value === undefined) return false;
  errorMessage.value = undefined;
  const field = selectedItemField.value;
  const trimmedName = itemName.value.trim();
  const trimmedFormula = itemFormula.value.trim();
  const solveOrder = itemSolveOrder.value;
  if (
    !trimmedName ||
    trimmedName.length > 200 ||
    !trimmedFormula ||
    trimmedFormula.length > 8192 ||
    (solveOrder !== undefined &&
      (!Number.isInteger(solveOrder) || solveOrder < -100000 || solveOrder > 100000))
  ) {
    errorMessage.value = t("pivot.calcInvalidFormula");
    return false;
  }
  try {
    parsePivotFormula(trimmedFormula);
  } catch {
    errorMessage.value = t("pivot.calcInvalidFormula");
    return false;
  }
  const key = trimmedName.toLowerCase();
  const duplicate = itemsDraft.value.some(
    (entry, index) =>
      index !== editingItemIndex.value &&
      entry.field === field &&
      entry.name.trim().toLowerCase() === key,
  );
  if (duplicate) {
    errorMessage.value = t("pivot.calcDuplicateName");
    return false;
  }
  const nextEntry: PivotCalculatedItem = {
    field,
    name: trimmedName,
    formula: trimmedFormula,
    ...(solveOrder !== undefined ? { solveOrder } : {}),
  };
  const nextItems = [...itemsDraft.value];
  if (editingItemIndex.value !== null && nextItems[editingItemIndex.value]) {
    nextItems[editingItemIndex.value] = nextEntry;
  } else {
    nextItems.push(nextEntry);
  }
  try {
    normalizePivotCalculatedItems(
      nextItems,
      (index) => index >= 0 && index < rawHeaders.value.length,
    );
  } catch {
    errorMessage.value = t("pivot.calcInvalidFormula");
    return false;
  }
  itemsDraft.value = nextItems;
  resetItemEditor();
  return true;
}

function deleteItem(): void {
  if (props.disabled || editingItemIndex.value === null) return;
  const index = editingItemIndex.value;
  itemsDraft.value = itemsDraft.value.filter((_, itemIndex) => itemIndex !== index);
  resetItemEditor();
}

function confirm(): void {
  if (props.disabled) return;
  if (activeTab.value === "fields" && (fieldName.value.trim() || fieldFormula.value.trim())) {
    const current =
      editingFieldIndex.value !== null ? fieldsDraft.value[editingFieldIndex.value] : undefined;
    const dirty =
      !current ||
      fieldName.value.trim() !== current.name ||
      fieldFormula.value.trim() !== current.formula ||
      fieldIncludeInValues.value !== isFieldInValues(current.name, editingFieldIndex.value);
    if (dirty && !saveField()) return;
  }
  if (activeTab.value === "items" && (itemName.value.trim() || itemFormula.value.trim())) {
    const current =
      editingItemIndex.value !== null ? itemsDraft.value[editingItemIndex.value] : undefined;
    const dirty =
      !current ||
      selectedItemField.value !== current.field ||
      itemName.value.trim() !== current.name ||
      itemFormula.value.trim() !== current.formula ||
      itemSolveOrder.value !== current.solveOrder;
    if (dirty && !saveItem()) return;
  }
  try {
    const nextTable = normalizePivotTable(
      reconcilePivotAxisFilters({
        ...props.table,
        calculatedFields: fieldsDraft.value.length ? fieldsDraft.value : undefined,
        calculatedItems: itemsDraft.value.length ? itemsDraft.value : undefined,
        values: valuesDraft.value,
      }),
    );
    emit("confirm", nextTable);
  } catch {
    errorMessage.value = t("pivot.calcInvalidFormula");
  }
}
</script>

<template>
  <Dialog
    :visible="true"
    :header="t('pivot.calculatedFields')"
    width="min(560px, calc(100vw - 32px))"
    :close-on-overlay-click="false"
    :confirm-on-enter="false"
    @close="emit('close')"
  >
    <div ref="root" class="pivot-calc-dialog" data-pivot-calculated-dialog>
      <Tabs v-model="activeTab" size="medium" @change="errorMessage = undefined">
        <TabPanel value="fields" :label="t('pivot.calcFieldsTab')">
          <div class="pivot-calc-dialog__panel">
            <div class="pivot-calc-dialog__row">
              <label :for="`${idBase}-field-name`">{{ t("pivot.calcFieldName") }}</label>
              <Input
                v-model="fieldName"
                v-native-control="{ attributes: { id: `${idBase}-field-name` } }"
                size="small"
                :maxlength="200"
                :disabled="disabled"
                :aria-label="t('pivot.calcFieldName')"
                data-pivot-calc-field-name
              />
            </div>
            <div class="pivot-calc-dialog__row">
              <label :for="`${idBase}-field-formula`">{{ t("pivot.calcFieldFormula") }}</label>
              <Input
                v-model="fieldFormula"
                v-native-control="{ attributes: { id: `${idBase}-field-formula` } }"
                size="small"
                :maxlength="8192"
                :disabled="disabled"
                placeholder="=Amount * 0.1"
                :aria-label="t('pivot.calcFieldFormula')"
                data-pivot-calc-field-formula
              />
            </div>
            <div class="pivot-calc-dialog__controls">
              <Checkbox v-model="fieldIncludeInValues" :disabled="disabled">{{
                t("pivot.calcIncludeInValues")
              }}</Checkbox>
              <div class="pivot-calc-dialog__buttons">
                <Button
                  size="small"
                  variant="base"
                  theme="default"
                  :disabled="disabled"
                  data-pivot-calc-new="field"
                  @click="resetFieldEditor"
                  >{{ t("pivot.calcNew") }}</Button
                >
                <Button
                  size="small"
                  variant="base"
                  theme="primary"
                  :disabled="disabled || !fieldName.trim() || !fieldFormula.trim()"
                  data-pivot-calc-save="field"
                  @click="saveField"
                  >{{
                    t(editingFieldIndex !== null ? "pivot.calcModify" : "pivot.calcAdd")
                  }}</Button
                >
                <Button
                  size="small"
                  variant="base"
                  theme="danger"
                  :disabled="disabled || editingFieldIndex === null"
                  data-pivot-calc-delete="field"
                  @click="deleteField"
                  >{{ t("pivot.calcDelete") }}</Button
                >
              </div>
            </div>
            <div class="pivot-calc-dialog__lists">
              <div class="pivot-calc-dialog__list-box">
                <div class="pivot-calc-dialog__list-header">
                  <span>{{ t("pivot.calcAvailableFields") }}</span>
                  <Button
                    size="small"
                    variant="base"
                    theme="default"
                    :disabled="disabled || !selectedAvailableField"
                    data-pivot-calc-insert="field"
                    @click="selectedAvailableField && insertFieldToken(selectedAvailableField)"
                    >{{ t("pivot.calcInsertField") }}</Button
                  >
                </div>
                <OptionList
                  :model-value="selectedAvailableField"
                  :options="availableFieldOptions"
                  :label="t('pivot.calcAvailableFields')"
                  variant="compact"
                  overflow="ellipsis"
                  @select="selectedAvailableField = $event"
                  @activate="insertFieldToken"
                />
              </div>
              <div class="pivot-calc-dialog__list-box">
                <span class="pivot-calc-dialog__list-title">{{
                  t("pivot.calcExistingFields")
                }}</span>
                <OptionList
                  v-if="existingFieldOptions.length"
                  :model-value="editingFieldIndex !== null ? String(editingFieldIndex) : undefined"
                  :options="existingFieldOptions"
                  :label="t('pivot.calcExistingFields')"
                  variant="compact"
                  overflow="ellipsis"
                  @select="selectExistingField"
                />
                <p v-else class="pivot-calc-dialog__empty">{{ t("pivot.calcNoFields") }}</p>
              </div>
            </div>
          </div>
        </TabPanel>
        <TabPanel value="items" :label="t('pivot.calcItemsTab')">
          <div class="pivot-calc-dialog__panel">
            <template v-if="axisFields.length">
              <div class="pivot-calc-dialog__row">
                <label :for="`${idBase}-target-field`">{{ t("pivot.calcTargetField") }}</label>
                <Select
                  v-model="selectedItemField"
                  v-native-control="{ attributes: { id: `${idBase}-target-field` } }"
                  size="small"
                  :options="axisFields"
                  :popup-props="popupProps"
                  :disabled="disabled"
                  :aria-label="t('pivot.calcTargetField')"
                  data-pivot-calc-target-field
                />
              </div>
              <div class="pivot-calc-dialog__row">
                <label :for="`${idBase}-item-name`">{{ t("pivot.calcFieldName") }}</label>
                <Input
                  v-model="itemName"
                  v-native-control="{ attributes: { id: `${idBase}-item-name` } }"
                  size="small"
                  :maxlength="200"
                  :disabled="disabled"
                  :aria-label="t('pivot.calcFieldName')"
                  data-pivot-calc-item-name
                />
              </div>
              <div class="pivot-calc-dialog__row">
                <label :for="`${idBase}-item-formula`">{{ t("pivot.calcFieldFormula") }}</label>
                <Input
                  v-model="itemFormula"
                  v-native-control="{ attributes: { id: `${idBase}-item-formula` } }"
                  size="small"
                  :maxlength="8192"
                  :disabled="disabled"
                  placeholder="=East + West"
                  :aria-label="t('pivot.calcFieldFormula')"
                  data-pivot-calc-item-formula
                />
              </div>
              <div class="pivot-calc-dialog__row">
                <label :for="`${idBase}-solve-order`">{{ t("pivot.calcSolveOrder") }}</label>
                <InputNumber
                  v-model="itemSolveOrder"
                  v-native-control="{ attributes: { id: `${idBase}-solve-order` } }"
                  size="small"
                  theme="column"
                  class="sheetcraft-input-number--persistent-controls"
                  :min="-100000"
                  :max="100000"
                  :step="1"
                  :decimal-places="0"
                  :disabled="disabled"
                  :aria-label="t('pivot.calcSolveOrder')"
                  data-pivot-calc-solve-order
                />
              </div>
              <div class="pivot-calc-dialog__controls">
                <span />
                <div class="pivot-calc-dialog__buttons">
                  <Button
                    size="small"
                    variant="base"
                    theme="default"
                    :disabled="disabled"
                    data-pivot-calc-new="item"
                    @click="resetItemEditor"
                    >{{ t("pivot.calcNew") }}</Button
                  >
                  <Button
                    size="small"
                    variant="base"
                    theme="primary"
                    :disabled="disabled || !itemName.trim() || !itemFormula.trim()"
                    data-pivot-calc-save="item"
                    @click="saveItem"
                    >{{
                      t(editingItemIndex !== null ? "pivot.calcModify" : "pivot.calcAdd")
                    }}</Button
                  >
                  <Button
                    size="small"
                    variant="base"
                    theme="danger"
                    :disabled="disabled || editingItemIndex === null"
                    data-pivot-calc-delete="item"
                    @click="deleteItem"
                    >{{ t("pivot.calcDelete") }}</Button
                  >
                </div>
              </div>
              <div class="pivot-calc-dialog__lists">
                <div class="pivot-calc-dialog__list-box">
                  <div class="pivot-calc-dialog__list-header">
                    <span>{{ t("pivot.calcAvailableItems") }}</span>
                    <Button
                      size="small"
                      variant="base"
                      theme="default"
                      :disabled="disabled || !selectedAvailableItem"
                      data-pivot-calc-insert="item"
                      @click="selectedAvailableItem && insertItemToken(selectedAvailableItem)"
                      >{{ t("pivot.calcInsertItem") }}</Button
                    >
                  </div>
                  <OptionList
                    :model-value="selectedAvailableItem"
                    :options="availableItemOptions"
                    :label="t('pivot.calcAvailableItems')"
                    variant="compact"
                    overflow="ellipsis"
                    @select="selectedAvailableItem = $event"
                    @activate="insertItemToken"
                  />
                </div>
                <div class="pivot-calc-dialog__list-box">
                  <span class="pivot-calc-dialog__list-title">{{
                    t("pivot.calcExistingItems")
                  }}</span>
                  <OptionList
                    v-if="existingItemOptions.length"
                    :model-value="editingItemIndex !== null ? String(editingItemIndex) : undefined"
                    :options="existingItemOptions"
                    :label="t('pivot.calcExistingItems')"
                    variant="compact"
                    overflow="ellipsis"
                    @select="selectExistingItem"
                  />
                  <p v-else class="pivot-calc-dialog__empty">{{ t("pivot.calcNoItems") }}</p>
                </div>
              </div>
            </template>
            <p v-else class="pivot-calc-dialog__empty">{{ t("pivot.calcNoAxisFields") }}</p>
          </div>
        </TabPanel>
      </Tabs>
    </div>
    <template #footer>
      <DialogFooter :status="errorMessage" theme="error" status-role="alert">
        <Button variant="base" theme="default" @click="emit('close')">{{
          t("dataTools.common.cancel")
        }}</Button>
        <Button
          variant="base"
          theme="primary"
          :disabled="disabled"
          data-pivot-calc-confirm
          @click="confirm"
          >{{ t("dataTools.common.confirm") }}</Button
        >
      </DialogFooter>
    </template>
  </Dialog>
</template>

<style scoped lang="scss">
.pivot-calc-dialog {
  display: flex;
  flex-direction: column;
  gap: var(--sheetcraft-space-3);

  &__panel {
    display: flex;
    flex-direction: column;
    gap: var(--sheetcraft-space-3);
    padding-top: var(--sheetcraft-space-3);
  }

  &__row {
    display: grid;
    grid-template-columns: 96px minmax(0, 1fr);
    align-items: center;
    gap: var(--sheetcraft-space-3);
    font-size: var(--sheetcraft-font-size-body-medium);
  }

  &__controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--sheetcraft-space-2);
  }

  &__buttons {
    display: flex;
    align-items: center;
    gap: var(--sheetcraft-space-2);
  }

  &__lists {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sheetcraft-space-3);
  }

  &__list-box {
    display: flex;
    flex-direction: column;
    gap: var(--sheetcraft-space-2);
    min-height: 150px;
    max-height: 190px;
  }

  &__list-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sheetcraft-space-2);
    font-size: var(--sheetcraft-font-size-body-small);
    color: var(--sheetcraft-text-secondary);
  }

  &__list-title {
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
    color: var(--sheetcraft-text-secondary);
    padding: 4px 0;
  }

  &__empty {
    margin: 0;
    padding: var(--sheetcraft-space-3);
    border: 1px dashed var(--sheetcraft-border-subtle);
    border-radius: var(--sheetcraft-radius-default);
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
  }
}
</style>
