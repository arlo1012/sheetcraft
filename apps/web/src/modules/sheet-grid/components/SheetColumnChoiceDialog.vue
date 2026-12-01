<script setup lang="ts">
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Input as TInput } from "tdesign-vue-next/es/input";
import { computed, ref, watch } from "vue";
import type { CellAddress, Sheet, SheetEvaluator } from "@sheetcraft/core/workbook";
import { useAppI18n } from "../../../shared/i18n";
import OptionList from "../../../shared/option-list/OptionList.vue";
import { getColumnChoices } from "../column-context-data";

const props = defineProps<{
  sheet: Sheet;
  evaluator: SheetEvaluator;
  address: CellAddress;
  readOnly?: boolean;
}>();
const emit = defineEmits<{ choose: [value: string]; close: [] }>();
const { t } = useAppI18n();
const search = ref("");
const selectedChoice = ref<string>();
const choices = computed(() => getColumnChoices(props.sheet, props.address, props.evaluator));
const filteredChoices = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  return query === ""
    ? choices.value
    : choices.value.filter((choice) => choice.value.toLocaleLowerCase().includes(query));
});
const options = computed(() =>
  filteredChoices.value.map((choice) => ({
    value: choice.value,
    label: choice.value,
    count: choice.count,
    disabled: Boolean(props.readOnly),
  })),
);

function choose(value: string): void {
  if (props.readOnly) return;
  selectedChoice.value = value;
  emit("choose", value);
}

watch(
  () => props.address,
  () => {
    search.value = "";
    selectedChoice.value = undefined;
  },
  { deep: true },
);
</script>

<template>
  <Dialog
    role="dialog"
    aria-modal="true"
    :aria-label="t('contextMenu.chooseFromColumn')"
    :visible="true"
    :header="t('contextMenu.chooseFromColumn')"
    :footer="false"
    :close-on-overlay-click="false"
    :destroy-on-close="true"
    width="min(420px, calc(100vw - 32px))"
    placement="center"
    class="sheet-column-choice-dialog"
    @close="emit('close')"
  >
    <div class="sheet-column-choice-dialog__body">
      <TInput
        v-model="search"
        clearable
        :placeholder="t('contextMenu.searchChoices')"
        :aria-label="t('contextMenu.searchChoices')"
        data-column-choice-search
      />
      <div class="sheet-column-choice-dialog__list">
        <OptionList
          :model-value="selectedChoice"
          :options="options"
          :label="t('contextMenu.chooseFromColumn')"
          :search-text="search"
          item-data-attribute="data-column-choice"
          overflow="ellipsis"
          @select="selectedChoice = $event"
          @activate="choose($event)"
        >
          <template #option="{ option }">
            <span class="sheet-column-choice-dialog__option">
              <span class="sheet-column-choice-dialog__label" :title="option.label">{{
                option.label
              }}</span>
              <small class="sheet-column-choice-dialog__count">{{ option.count }}</small>
            </span>
          </template>
          <template #empty>
            <span class="sheet-column-choice-dialog__empty">{{ t("contextMenu.noChoices") }}</span>
          </template>
        </OptionList>
      </div>
    </div>
  </Dialog>
</template>

<style scoped lang="scss">
.sheet-column-choice-dialog {
  &__body {
    display: grid;
    gap: var(--sheetcraft-space-3);
  }

  &__list {
    max-height: min(360px, 48vh);
    min-height: 120px;
    display: grid;
    overflow: hidden;
    border: 1px solid var(--sheetcraft-border-control);
    border-radius: var(--sheetcraft-radius-small);
  }

  &__option {
    display: flex;
    width: 100%;
    min-width: 0;
    align-items: center;
    gap: var(--sheetcraft-space-2);
  }

  &__label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__count {
    margin-left: auto;
    color: var(--sheetcraft-text-secondary);
    font-variant-numeric: tabular-nums;
  }

  &__empty {
    display: block;
    padding: var(--sheetcraft-space-4);
    color: var(--sheetcraft-text-secondary);
    text-align: center;
  }
}
</style>
