<script setup lang="ts">
import { TableProperties, ChartColumnIncreasing } from "lucide-vue-next";
import RibbonButton from "../../../shared/ribbon/RibbonButton.vue";
import { useAppI18n } from "../../../shared/i18n";
defineProps<{
  disabled: boolean;
  chartDisabled?: boolean;
  hasPivot?: boolean;
  manageDisabled?: boolean;
}>();
const emit = defineEmits<{ insert: [chart: boolean]; refresh: []; edit: []; remove: [] }>();
const { t } = useAppI18n();
</script>
<template>
  <section class="pivot-insert-tools" role="group" :aria-label="t('pivot.title')">
    <RibbonButton
      variant="tall"
      :label="t('pivot.title')"
      :text="t('pivot.title')"
      :disabled="disabled"
      data-insert-tool="pivot-table"
      @activate="emit('insert', false)"
      ><TableProperties /></RibbonButton
    ><RibbonButton
      variant="tall"
      :label="t('pivot.chart')"
      :text="t('pivot.chart')"
      :disabled="chartDisabled ?? disabled"
      data-insert-tool="pivot-chart"
      @activate="emit('insert', true)"
      ><ChartColumnIncreasing
    /></RibbonButton>
  </section>
</template>
<style scoped lang="scss">
@use "../../../shared/ribbon/ribbon-layout" as ribbon;
.pivot-insert-tools {
  @include ribbon.columns;
}
</style>
