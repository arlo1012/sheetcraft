<script setup lang="ts">
import { Equal, FunctionSquare } from "lucide-vue-next";
import { useAppI18n } from "../../shared/i18n";
defineProps<{ previewing: boolean; composing: boolean; disabled: boolean }>();
const emit = defineEmits<{ preview: []; insert: [] }>();
const { t } = useAppI18n();
</script>
<template>
  <button
    type="button"
    data-compact-formula
    data-formula-preview-trigger
    :disabled="composing"
    :aria-label="t(previewing ? 'formulaBar.showFormula' : 'formulaBar.previewResult')"
    :title="t(previewing ? 'formulaBar.showFormula' : 'formulaBar.previewResult')"
    :aria-pressed="previewing"
    @mousedown.prevent
    @click="emit('preview')"
  >
    <Equal :size="15" />
  </button>
  <button
    type="button"
    data-formula-insert-trigger
    :disabled="disabled"
    :aria-label="t('formulaTools.insertFunction')"
    :title="t('formulaTools.insertFunction')"
    aria-haspopup="dialog"
    @click="emit('insert')"
  >
    <FunctionSquare :size="15" />
  </button>
</template>
<style scoped lang="scss">
@use "./controls";
button {
  @include controls.action;
  min-width: 0;
  height: 100%;
  padding: 0;
  background: var(--sheetcraft-surface-canvas);
}
</style>
