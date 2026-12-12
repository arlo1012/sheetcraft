<script setup lang="ts">
import type { SelectionBorderState } from "@sheetcraft/core/style-state";
import CellBorderPresetIcon from "../../../shared/borders/CellBorderPresetIcon.vue";
import { vIconAction } from "../../../shared/focus/icon-action";

type BorderSide = keyof SelectionBorderState;
defineProps<{
  sides: readonly BorderSide[];
  state: SelectionBorderState;
  labels: Readonly<Record<BorderSide, string>>;
  disabledSides: Readonly<Partial<Record<BorderSide, boolean>>>;
  toggle: (side: BorderSide) => void;
}>();
</script>

<template>
  <div class="cell-format-border-controls">
    <span
      v-for="side in sides"
      :key="side"
      v-icon-action="disabledSides[side]"
      :data-border-side="side"
      :aria-label="labels[side]"
      :title="labels[side]"
      :aria-pressed="state[side].mixed ? 'mixed' : Boolean(state[side].value)"
      @click="toggle(side)"
    >
      <CellBorderPresetIcon :preset="side" />
    </span>
  </div>
</template>

<style scoped lang="scss">
.cell-format-border-controls {
  > span {
    display: grid;
    flex: none;
    place-items: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 1px solid var(--sheetcraft-border-divider);
    border-radius: var(--sheetcraft-radius-floating-item);
    background: var(--sheetcraft-surface-panel);
    color: var(--sheetcraft-text-primary);
    cursor: pointer;
    transition:
      background-color 0.12s ease,
      border-color 0.12s ease;

    &[aria-pressed="true"] {
      border-color: var(--sheetcraft-action-primary);
      background: var(--sheetcraft-action-primary-subtle);
      color: var(--sheetcraft-action-primary);
    }
    &[aria-pressed="mixed"] {
      border-style: dashed;
      color: var(--sheetcraft-text-muted);
    }

    &[aria-disabled="true"] {
      opacity: 0.45;
      cursor: not-allowed;
    }
  }
}
</style>
