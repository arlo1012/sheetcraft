<script setup lang="ts">
import { computed, ref } from "vue";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Select } from "tdesign-vue-next/es/select";
import type { ExcelDateSystem } from "@sheetcraft/core/formula";
import {
  FILTER_DATE_PERIODS,
  createFilterDatePeriodCondition,
  type FilterDatePeriod,
  type SheetFilterCondition,
} from "@sheetcraft/core/workbook";
import { useAppI18n } from "../../../shared/i18n";

const props = defineProps<{
  initial?: FilterDatePeriod;
  dateSystem: ExcelDateSystem;
  disabled?: boolean;
}>();
const emit = defineEmits<{ close: []; apply: [condition: SheetFilterCondition] }>();
const { t } = useAppI18n();
const period = ref(props.initial);
const choices = computed(() =>
  FILTER_DATE_PERIODS.map((value) => ({
    value,
    label: t(`dataTools.filter.datePeriods.${value}`),
  })),
);

function apply(): void {
  if (!props.disabled && period.value)
    emit("apply", createFilterDatePeriodCondition(period.value, new Date(), props.dateSystem));
}
</script>

<template>
  <Dialog
    visible
    :header="t('dataTools.filter.relativeDatesTitle')"
    width="min(400px, calc(100vw - 32px))"
    placement="center"
    :close-on-overlay-click="false"
    :confirm-on-enter="false"
    :confirm-btn="{ content: t('dataTools.common.confirm'), disabled: disabled || !period }"
    :cancel-btn="t('dataTools.common.cancel')"
    @close="emit('close')"
    @confirm="apply"
  >
    <Select
      v-model="period"
      :options="choices"
      :placeholder="t('dataTools.filter.chooseDatePeriod')"
      :aria-label="t('dataTools.filter.chooseDatePeriod')"
      :disabled="disabled"
    />
  </Dialog>
</template>
