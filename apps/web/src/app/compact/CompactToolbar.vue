<script setup lang="ts">
import { Bold, Italic, Redo2, Search, Undo2, ListChecks } from "lucide-vue-next";
import { useAppI18n } from "../../shared/i18n";
defineProps<{
  canUndo: boolean;
  canRedo: boolean;
  canFormat: boolean;
  bold: boolean;
  italic: boolean;
  watching: boolean;
}>();
const emit = defineEmits<{ undo: []; redo: []; bold: []; italic: []; watch: []; search: [] }>();
const { t } = useAppI18n();
</script>
<template>
  <div class="quick-bar" data-compact-toolbar role="group" :aria-label="t('extensions.toolbar')">
    <button
      type="button"
      :disabled="!canUndo"
      :title="t('ribbon.undo')"
      :aria-label="t('ribbon.undo')"
      data-compact-undo
      @click="emit('undo')"
    >
      <Undo2 :size="15" />
    </button>
    <button
      type="button"
      :disabled="!canRedo"
      :title="t('ribbon.redo')"
      :aria-label="t('ribbon.redo')"
      @click="emit('redo')"
    >
      <Redo2 :size="15" />
    </button>
    <span aria-hidden="true" />
    <button
      type="button"
      :disabled="!canFormat"
      :aria-pressed="bold"
      :title="t('extensions.bold')"
      :aria-label="t('extensions.bold')"
      @click="emit('bold')"
    >
      <Bold :size="15" />
    </button>
    <button
      type="button"
      :disabled="!canFormat"
      :aria-pressed="italic"
      :title="t('extensions.italic')"
      :aria-label="t('extensions.italic')"
      @click="emit('italic')"
    >
      <Italic :size="15" />
    </button>
    <span aria-hidden="true" />
    <button type="button" data-compact-watch-toggle :aria-pressed="watching" @click="emit('watch')">
      <ListChecks :size="15" />{{ t("extensions.watch") }}
    </button>
    <button
      type="button"
      :aria-label="t('extensions.search')"
      :title="t('extensions.search')"
      @click="emit('search')"
    >
      <Search :size="15" />
    </button>
  </div>
</template>
<style lang="scss" scoped>
@use "./controls";
.quick-bar {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  padding: 0 6px;
  overflow-x: auto;
  scrollbar-width: none;
  font-size: var(--sheetcraft-font-size-body-small);
  button {
    @include controls.action;
    flex: none;
  }
  span {
    flex: none;
    width: 1px;
    height: 14px;
    margin: 0 4px;
    background: var(--sheetcraft-border-control);
  }
}
</style>
