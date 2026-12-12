<script setup lang="ts">
import { computed } from "vue";
import { Alert as TAlert } from "tdesign-vue-next/es/alert";
import { Checkbox as TCheckbox } from "tdesign-vue-next/es/checkbox";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { DatePicker as TDatePicker, type DatePickerProps } from "tdesign-vue-next/es/date-picker";
import { InputNumber as TInputNumber } from "tdesign-vue-next/es/input-number";
import { Radio as TRadio, RadioGroup as TRadioGroup } from "tdesign-vue-next/es/radio";
import { useAppI18n } from "../../../shared/i18n";
import { useFillDraft, type FillDialogProps } from "../useFillDraft";
import type { FillSeriesDraft } from "../fill-tool-types";

const props = defineProps<FillDialogProps<FillSeriesDraft>>();
const { t } = useAppI18n();
const { draft, canApply, applyDraft } = useFillDraft(props, isValidSeries);
const isAuto = computed(() => draft.type === "auto");
const isDate = computed(() => draft.type === "date");
const datePickerMode = computed(() =>
  draft.dateUnit === "year" ? "year" : draft.dateUnit === "month" ? "month" : "date",
);
const datePickerFormat = computed(() =>
  datePickerMode.value === "year"
    ? "YYYY"
    : datePickerMode.value === "month"
      ? "YYYY-MM"
      : "YYYY-MM-DD",
);
const stepLabel = computed(() => {
  if (!isDate.value) return t("dataTools.fill.step");
  switch (draft.dateUnit) {
    case "day":
      return t("dataTools.fill.stepDays");
    case "weekday":
      return t("dataTools.fill.stepWeekdays");
    case "month":
      return t("dataTools.fill.stepMonths");
    case "year":
      return t("dataTools.fill.stepYears");
  }
});

function isValidSeries({ type, step, trend, stop, dateUnit }: FillSeriesDraft): boolean {
  if (type === "auto") return true;
  if (!trend && (!Number.isFinite(step) || (type === "date" && !Number.isInteger(step))))
    return false;
  const limit = stop.trim();
  if (!limit) return true;
  if (type !== "date") return Number.isFinite(Number(limit));
  return dateUnit === "year"
    ? /^\d{4}$/u.test(limit)
    : dateUnit === "month"
      ? /^\d{4}-\d{2}$/u.test(limit)
      : /^\d{4}-\d{2}-\d{2}$/u.test(limit);
}

const seriesType = computed({
  get: () => draft.type,
  set(type) {
    if (isDate.value !== (type === "date")) draft.stop = "";
    draft.type = type;
    if (type !== "linear" && type !== "growth") draft.trend = false;
  },
});
const dateUnit = computed({
  get: () => draft.dateUnit,
  set(unit) {
    if (unit === draft.dateUnit) return;
    draft.dateUnit = unit;
    if (!isDate.value || !draft.stop) return;
    const match = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/u.exec(draft.stop);
    if (!match) {
      draft.stop = "";
      return;
    }
    const date = `${match[1]}-${match[2] ?? "01"}-${match[3] ?? "01"}`;
    draft.stop = date.slice(
      0,
      datePickerMode.value === "year" ? 4 : datePickerMode.value === "month" ? 7 : 10,
    );
  },
});
const updateDateStop: NonNullable<DatePickerProps["onChange"]> = (value) => {
  draft.stop = typeof value === "string" ? value : "";
};
function updateNumericStop(value: number | string): void {
  draft.stop = String(value);
}
</script>

<template>
  <Dialog
    visible
    :header="t('dataTools.fill.seriesTitle')"
    width="min(480px, calc(100vw - 32px))"
    :confirm-btn="{ content: t('dataTools.fill.apply'), disabled: !canApply }"
    :cancel-btn="t('dataTools.fill.cancel')"
    :close-on-overlay-click="false"
    :confirm-on-enter="false"
    @close="close()"
    @confirm="applyDraft"
  >
    <div class="fill-dialog">
      <div class="fill-dialog__options">
        <div
          class="fill-dialog__group fill-dialog__axis"
          role="group"
          :aria-label="t('dataTools.fill.seriesAxis')"
        >
          <span>{{ t("dataTools.fill.seriesAxis") }}</span>
          <TRadioGroup v-model="draft.axis" direction="vertical">
            <TRadio value="rows">{{ t("dataTools.fill.rows") }}</TRadio>
            <TRadio value="columns">{{ t("dataTools.fill.columns") }}</TRadio>
          </TRadioGroup>
          <div class="fill-dialog__trend">
            <TCheckbox v-model="draft.trend" :disabled="isAuto || isDate">{{
              t("dataTools.fill.trend")
            }}</TCheckbox>
          </div>
        </div>
        <div class="fill-dialog__group" role="group" :aria-label="t('dataTools.fill.seriesType')">
          <span>{{ t("dataTools.fill.seriesType") }}</span>
          <TRadioGroup v-model="seriesType" direction="vertical">
            <TRadio value="linear">{{ t("dataTools.fill.linear") }}</TRadio>
            <TRadio value="growth">{{ t("dataTools.fill.growth") }}</TRadio>
            <TRadio value="date">{{ t("dataTools.fill.date") }}</TRadio>
            <TRadio value="auto">{{ t("dataTools.fill.auto") }}</TRadio>
          </TRadioGroup>
        </div>
        <div
          class="fill-dialog__group"
          :class="{ 'is-disabled': !isDate }"
          role="group"
          :aria-label="t('dataTools.fill.dateUnit')"
          :aria-disabled="!isDate"
        >
          <span>{{ t("dataTools.fill.dateUnit") }}</span>
          <TRadioGroup v-model="dateUnit" direction="vertical" :disabled="!isDate">
            <TRadio value="day">{{ t("dataTools.fill.day") }}</TRadio>
            <TRadio value="weekday">{{ t("dataTools.fill.weekday") }}</TRadio>
            <TRadio value="month">{{ t("dataTools.fill.month") }}</TRadio>
            <TRadio value="year">{{ t("dataTools.fill.year") }}</TRadio>
          </TRadioGroup>
        </div>
      </div>
      <div class="fill-dialog__fields">
        <div role="group" :aria-label="stepLabel" class="fill-dialog__field">
          <span>{{ stepLabel }}</span>
          <TInputNumber
            v-model="draft.step"
            :disabled="isAuto || draft.trend"
            :decimal-places="isDate ? 0 : undefined"
            :aria-label="stepLabel"
            theme="column"
            class="sheetcraft-input-number--persistent-controls"
            style="width: 100%; min-width: 0"
          />
        </div>
        <div class="fill-dialog__field" role="group" :aria-label="t('dataTools.fill.stop')">
          <span>{{ t("dataTools.fill.stop") }}</span>
          <TDatePicker
            v-if="isDate"
            :key="datePickerMode"
            :value="draft.stop"
            :mode="datePickerMode"
            :format="datePickerFormat"
            :value-type="datePickerFormat"
            allow-input
            clearable
            :aria-label="t('dataTools.fill.stop')"
            style="width: 100%; min-width: 0"
            @change="updateDateStop"
          />
          <TInputNumber
            v-else
            :model-value="isAuto || draft.stop === '' ? '' : Number(draft.stop)"
            :disabled="isAuto"
            :aria-label="t('dataTools.fill.stop')"
            theme="column"
            class="sheetcraft-input-number--persistent-controls"
            style="width: 100%; min-width: 0"
            @update:model-value="updateNumericStop"
          />
        </div>
      </div>
      <TAlert v-if="error" theme="error" :message="error" role="alert" />
    </div>
  </Dialog>
</template>
<style scoped lang="scss">
@use "./fill-dialog";

.fill-dialog {
  @include fill-dialog.surface;

  &__error {
    @include fill-dialog.auxiliary-text;
    color: var(--sheetcraft-status-error);
  }

  &__options {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--sheetcraft-space-6);
  }

  &__group {
    @include fill-dialog.group;
    align-content: start;

    > span {
      font-weight: var(--sheetcraft-font-weight-medium);
    }

    &.is-disabled > span {
      color: var(--sheetcraft-text-disabled);
    }
  }

  &__axis {
    grid-template-rows: auto auto 1fr;
  }

  &__trend {
    align-self: end;
  }

  &__fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sheetcraft-space-6);
  }

  &__field {
    @include fill-dialog.field-label;
    grid-template-columns: max-content minmax(0, 1fr);
    align-items: center;
    gap: var(--sheetcraft-space-4);
    min-width: 0;
  }

  @media (max-width: 440px) {
    &__options {
      gap: var(--sheetcraft-space-4);
    }

    &__fields {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--sheetcraft-space-4);
    }
  }
}
</style>
