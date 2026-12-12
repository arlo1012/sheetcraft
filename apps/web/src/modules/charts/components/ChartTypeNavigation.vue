<script setup lang="ts">
import { computed } from "vue";
import type { ChartType } from "@sheetcraft/core/sheet-charts";
import { useAppI18n } from "../../../shared/i18n";
import OptionList from "../../../shared/option-list/OptionList.vue";
import ChartTypeIcon from "./ChartTypeIcon.vue";
import type { OptionListOption } from "../../../shared/option-list/option-list";
const props = defineProps<{ value: ChartType; disabled: (type: ChartType) => boolean }>();
const emit = defineEmits<{ select: [type: ChartType] }>();
const { t } = useAppI18n();
const types = [
  "column",
  "line",
  "pie",
  "doughnut",
  "bar",
  "area",
  "scatter",
  "bubble",
  "stock",
  "radar",
  "treemap",
  "combo",
  "sankey",
  "river",
  "rose",
  "funnel",
  "gauge",
  "liquid",
  "waterfall",
  "venn",
  "wordCloud",
] as const satisfies readonly ChartType[];

const options = computed<readonly OptionListOption<ChartType>[]>(() =>
  types.map((value) => ({
    value,
    label: t(value === "combo" ? "chart.comboCategory" : `chart.${value}`),
    disabled: props.disabled(value),
  })),
);
function choose(type: ChartType): void {
  if (!props.disabled(type)) emit("select", type);
}
</script>
<template>
  <OptionList
    :model-value="value"
    :options="options"
    :label="t('chart.type')"
    variant="navigation"
    item-data-attribute="data-chart-type"
    @select="choose"
  >
    <template #icon="{ option }">
      <ChartTypeIcon :type="option.value" />
    </template>
  </OptionList>
</template>
