<script setup lang="ts">
import { Minus, Plus } from "lucide-vue-next";
import { useAppI18n } from "../../shared/i18n";
import {
  MIN_SHEET_ZOOM,
  MAX_SHEET_ZOOM,
  SHEET_ZOOM_STEP,
  normalizeSheetZoom,
} from "../../shared/sheet-view/zoom";
defineProps<{ zoom: number; gridLines: boolean }>();
const emit = defineEmits<{ zoom: [value: number]; toggleGrid: [] }>();
const { t } = useAppI18n();
</script>
<template>
  <div class="compact-zoom" data-compact-status role="group" :aria-label="t('statusBar.label')">
    <button type="button" :aria-pressed="gridLines" @click="emit('toggleGrid')">
      {{ t("statusBar.showGridLines") }}
    </button>
    <button
      type="button"
      :aria-label="t('statusBar.zoomOut')"
      :disabled="zoom <= MIN_SHEET_ZOOM"
      @click="emit('zoom', normalizeSheetZoom(zoom - SHEET_ZOOM_STEP))"
    >
      <Minus :size="13" />
    </button>
    <button type="button" :title="t('extensions.resetZoom')" @click="emit('zoom', 100)">
      {{ zoom }}%
    </button>
    <button
      type="button"
      :aria-label="t('statusBar.zoomIn')"
      :disabled="zoom >= MAX_SHEET_ZOOM"
      @click="emit('zoom', normalizeSheetZoom(zoom + SHEET_ZOOM_STEP))"
    >
      <Plus :size="13" />
    </button>
  </div>
</template>
<style scoped lang="scss">
@use "./controls";
.compact-zoom {
  display: flex;
  align-items: center;
  margin-inline-start: auto;
  button {
    @include controls.action;
    height: 19px;
    padding: 0 5px;
  }
}
</style>
