<script setup lang="ts">
import { Button } from "tdesign-vue-next/es/button";
import { Checkbox } from "tdesign-vue-next/es/checkbox";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-vue-next";
import { useAppI18n } from "../../../shared/i18n";
import type {
  ChartSourceOrderedSeriesEntry,
  ChartSourceVisibilityTarget,
} from "../composables/useChartSourceDialogSession";

defineProps<{
  series: readonly ChartSourceOrderedSeriesEntry[];
  selectedId?: string;
  selectedIndex: number;
  blocked: boolean;
}>();

const emit = defineEmits<{
  add: [];
  edit: [];
  remove: [];
  move: [delta: -1 | 1];
  select: [id: string];
  toggleVisibility: [target: ChartSourceVisibilityTarget, visible: unknown];
}>();

const { t } = useAppI18n();
</script>

<template>
  <section class="chart-source-panel">
    <div class="chart-source-panel__title">
      <h3>{{ t("chart.sourceLegendEntries") }}</h3>
      <span>{{ series.length }}</span>
    </div>
    <div class="chart-source-panel__toolbar">
      <Button
        size="small"
        variant="text"
        :disabled="blocked || series.length >= 256"
        :aria-label="t('chart.sourceAddSeries')"
        data-source-add
        @click="emit('add')"
        ><template #icon><Plus class="sheetcraft-action-icon" aria-hidden="true" /></template
        >{{ t("chart.sourceAdd") }}</Button
      >
      <Button
        size="small"
        variant="text"
        :disabled="blocked || selectedIndex < 0"
        :aria-label="t('chart.sourceEditSeries')"
        data-source-edit
        @click="emit('edit')"
        ><template #icon><Pencil class="sheetcraft-action-icon" aria-hidden="true" /></template
        >{{ t("chart.sourceEdit") }}</Button
      >
      <Button
        size="small"
        variant="text"
        :disabled="blocked || selectedIndex < 0"
        :aria-label="t('chart.sourceRemoveSeries')"
        data-source-remove
        @click="emit('remove')"
        ><template #icon><Trash2 class="sheetcraft-action-icon" aria-hidden="true" /></template
        >{{ t("chart.sourceRemove") }}</Button
      >
      <span class="chart-source-panel__spacer" />
      <Button
        size="small"
        variant="text"
        :disabled="blocked || selectedIndex <= 0"
        :aria-label="t('chart.sourceMoveUp')"
        data-source-up
        @click="emit('move', -1)"
        ><ArrowUp
      /></Button>
      <Button
        size="small"
        variant="text"
        :disabled="blocked || selectedIndex < 0 || selectedIndex >= series.length - 1"
        :aria-label="t('chart.sourceMoveDown')"
        data-source-down
        @click="emit('move', 1)"
        ><ArrowDown
      /></Button>
    </div>
    <div class="chart-source-panel__list" role="list" :aria-label="t('chart.sourceLegendEntries')">
      <div
        v-for="(entry, index) in series"
        :key="entry.visibilityKey"
        role="listitem"
        class="chart-source-panel__series"
        :class="{ 'is-selected': entry.id === selectedId }"
      >
        <Checkbox
          :checked="entry.visible"
          :disabled="blocked"
          :aria-label="t('chart.sourceSeriesVisibility', { name: entry.label })"
          :data-source-visibility="entry.visibilityKey"
          @click.stop
          @dblclick.stop
          @change="emit('toggleVisibility', entry.target, $event)"
        />
        <button
          type="button"
          :aria-pressed="entry.id === selectedId"
          :disabled="blocked"
          class="chart-source-panel__series-select"
          :data-source-series="entry.id"
          @click="emit('select', entry.id)"
          @dblclick="emit('edit')"
        >
          <span class="chart-source-panel__ordinal">{{ index + 1 }}</span
          ><span class="chart-source-panel__series-label">{{ entry.label }}</span>
        </button>
      </div>
      <p v-if="!series.length" class="chart-source-panel__empty">
        {{ t("chart.sourceNoSeries") }}
      </p>
    </div>
  </section>
</template>

<style scoped lang="scss">
.chart-source-panel {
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

  &__spacer {
    flex: 1;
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
  }

  &__series {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 0 10px;
    border: 0;
    border-radius: var(--sheetcraft-radius-default);
    text-align: left;
    background: transparent;
    color: inherit;
    font: inherit;

    &:hover {
      background: var(--sheetcraft-surface-hover);
    }

    &.is-selected {
      background: var(--sheetcraft-action-primary-subtle);
    }
  }

  &__series-select {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: 1;
    min-width: 0;
    padding: 7px 0;
    border: 0;
    text-align: left;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;

    &:disabled {
      color: var(--sheetcraft-text-disabled);
      cursor: default;
    }
  }

  &__series-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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
  .chart-source-panel__list {
    height: 150px;
  }
}
</style>
