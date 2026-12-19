<script setup lang="ts">
import { useAppI18n } from "../../shared/i18n";
const { t } = useAppI18n();
const emit = defineEmits<{ restore: [] }>();
</script>
<template>
  <button type="button" data-workspace-restore @click="emit('restore')">
    {{ t("extensions.restore") }}
  </button>
</template>

<style scoped lang="scss">
button {
  min-height: 24px;
  flex: none;
  margin: 3px 6px;
  padding: 0 8px;
  background: var(--sheetcraft-surface-button-secondary);
  color: var(--sheetcraft-text-secondary);
  font-size: var(--sheetcraft-font-size-body-small);
  border: 1px solid var(--sheetcraft-border-control);
  border-radius: var(--sheetcraft-radius-small);
  cursor: pointer;
  white-space: nowrap;
  &:hover {
    background: var(--sheetcraft-surface-button-secondary-hover);
  }
}
</style>
