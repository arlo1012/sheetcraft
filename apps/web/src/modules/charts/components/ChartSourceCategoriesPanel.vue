<script setup lang="ts">
import { Button } from "tdesign-vue-next/es/button";
import { Pencil } from "lucide-vue-next";
import { useAppI18n } from "../../../shared/i18n";

defineProps<{
  categories: readonly string[];
  blocked: boolean;
}>();

const emit = defineEmits<{ edit: [] }>();
const { t } = useAppI18n();
</script>

<template>
  <section class="chart-source-categories">
    <div class="chart-source-categories__title">
      <h3>{{ t("chart.sourceAxisCategories") }}</h3>
      <span>{{ categories.length }}</span>
    </div>
    <div class="chart-source-categories__toolbar">
      <Button
        size="small"
        variant="text"
        :disabled="blocked"
        :aria-label="t('chart.sourceEditCategories')"
        data-source-categories
        @click="emit('edit')"
        ><template #icon><Pencil class="sheetcraft-action-icon" aria-hidden="true" /></template
        >{{ t("chart.sourceEdit") }}</Button
      >
    </div>
    <ol class="chart-source-categories__list" :aria-label="t('chart.sourceAxisCategories')">
      <li v-for="(category, index) in categories" :key="index">
        <span class="chart-source-categories__ordinal">{{ index + 1 }}</span
        ><span>{{ category }}</span>
      </li>
      <li v-if="!categories.length" class="chart-source-categories__empty">
        {{ t("chart.sourceNoCategories") }}
      </li>
    </ol>
  </section>
</template>

<style scoped lang="scss">
.chart-source-categories {
  min-width: 0;

  &__title {
    display: flex;
    align-items: center;
    gap: 8px;

    h3 {
      margin: 0;
      font-size: 14px;
      line-height: 22px;
      font-weight: 600;
      white-space: nowrap;
    }

    > span {
      color: var(--sheetcraft-text-secondary);
    }
  }

  &__toolbar {
    display: flex;
    align-items: center;
    gap: 2px;
    height: 38px;
    white-space: nowrap;
  }

  &__list {
    height: 200px;
    min-height: 0;
    overflow-y: auto;
    border: 1px solid var(--sheetcraft-border-subtle);
    border-radius: var(--sheetcraft-radius-default);
    margin: 0;
    padding: 6px;
    list-style: none;

    > li {
      display: flex;
      gap: 10px;
      padding: 7px 10px;

      > :last-child {
        overflow-wrap: anywhere;
        min-width: 0;
      }
    }
  }

  &__ordinal {
    color: var(--sheetcraft-text-secondary);
    flex: 0 0 22px;
  }

  &__empty {
    margin: 0;
    padding: 20px 10px;
    color: var(--sheetcraft-text-secondary);
    font-size: 12px;
    line-height: 18px;
  }
}

@media (max-width: 600px) {
  .chart-source-categories__list {
    height: 150px;
  }
}
</style>
