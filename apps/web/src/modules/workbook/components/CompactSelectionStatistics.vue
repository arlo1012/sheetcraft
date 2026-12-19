<script setup lang="ts">
import { useAppI18n } from "../../../shared/i18n";

defineProps<{
  statistics: readonly Readonly<{ key: string; label: string; value: string }>[];
  copiedKey: string | null;
}>();
const emit = defineEmits<{ copy: [key: string, value: string] }>();
const { t } = useAppI18n();
</script>

<template>
  <div
    role="group"
    data-selection-summary
    class="compact-stats"
    :aria-label="t('statusBar.selectionSummary')"
  >
    <button
      v-for="stat in statistics"
      :key="stat.key"
      type="button"
      :title="stat.label + stat.value"
      :data-stat-key="stat.key"
      :data-copied="copiedKey === stat.key ? 'true' : undefined"
      @click="emit('copy', stat.key, stat.value)"
    >
      {{ stat.label }}<strong>{{ stat.value }}</strong>
    </button>
  </div>
</template>

<style scoped lang="scss">
.compact-stats {
  display: flex;
  min-width: 0;
  padding-inline: 4px;
  font-variant-numeric: tabular-nums;

  button {
    min-width: 0;
    overflow: hidden;
    padding: 1px 5px;
    border: 0;
    background: transparent;
    color: var(--sheetcraft-text-secondary);
    font: inherit;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;

    &:hover {
      background: var(--sheetcraft-surface-hover);
    }
    strong {
      color: var(--sheetcraft-text-primary);
    }
    &[data-copied] strong {
      color: var(--sheetcraft-action-primary);
    }
  }
}
</style>
