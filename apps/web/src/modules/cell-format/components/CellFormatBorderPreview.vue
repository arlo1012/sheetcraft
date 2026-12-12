<script setup lang="ts">
import { computed } from "vue";
import type { SelectionBorderState } from "@sheetcraft/core/style-state";
import { useAppI18n } from "../../../shared/i18n";
import CellFormatBorderControls from "./CellFormatBorderControls.vue";
import CellFormatBorderPreviewEdge from "./CellFormatBorderPreviewEdge.vue";
import type { CellFormatBorderCapabilities } from "../border-capabilities";

const props = defineProps<{
  state: SelectionBorderState;
  capabilities?: CellFormatBorderCapabilities;
}>();
const emit = defineEmits<{ toggle: [side: keyof SelectionBorderState] }>();
const { t } = useAppI18n();
type BorderSide = keyof SelectionBorderState;
const horizontalSides = [
  "top",
  "innerHorizontal",
  "bottom",
] as const satisfies readonly BorderSide[];
const verticalSides = [
  "diagonalUp",
  "left",
  "innerVertical",
  "right",
  "diagonalDown",
] as const satisfies readonly BorderSide[];
const previewSides = [
  "top",
  "right",
  "bottom",
  "left",
  "innerHorizontal",
  "innerVertical",
  "diagonalUp",
  "diagonalDown",
] as const satisfies readonly BorderSide[];

const labels = computed<Record<BorderSide, string>>(() => ({
  top: t("format.borderTop"),
  right: t("format.borderRight"),
  bottom: t("format.borderBottom"),
  left: t("format.borderLeft"),
  innerHorizontal: t("format.borderInnerHorizontal"),
  innerVertical: t("format.borderInnerVertical"),
  diagonalUp: t("format.borderDiagonalUp"),
  diagonalDown: t("format.borderDiagonalDown"),
}));
const hasRows = computed(() => props.capabilities?.innerHorizontal !== false);
const hasColumns = computed(() => props.capabilities?.innerVertical !== false);
const sampleCount = computed(() => (hasRows.value ? 2 : 1) * (hasColumns.value ? 2 : 1));
const disabledSides = computed<Partial<Record<BorderSide, boolean>>>(() => ({
  innerHorizontal: !hasRows.value,
  innerVertical: !hasColumns.value,
}));

function toggle(side: BorderSide): void {
  emit("toggle", side);
}
</script>

<template>
  <div class="cell-format-border-preview">
    <CellFormatBorderControls
      class="cell-format-border-preview__horizontal-controls"
      :sides="horizontalSides"
      :state="state"
      :labels="labels"
      :disabled-sides="disabledSides"
      :toggle="toggle"
    />
    <div class="cell-format-border-preview__surface">
      <div
        class="cell-format-border-preview__samples"
        :class="{
          'has-rows': hasRows,
          'has-columns': hasColumns,
        }"
        aria-hidden="true"
      >
        <span v-for="sample in sampleCount" :key="sample">{{ t("cellFormat.previewText") }}</span>
      </div>
      <svg
        viewBox="0 0 300 200"
        preserveAspectRatio="none"
        role="group"
        :aria-label="t('cellFormat.borderPreview')"
      >
        <g
          class="cell-format-border-preview__guides"
          fill="none"
          stroke="var(--sheetcraft-border-control)"
          stroke-width="1"
          vector-effect="non-scaling-stroke"
          aria-hidden="true"
        >
          <path
            d="M 18 24 V 18 H 24 M 276 18 H 282 V 24 M 18 176 V 182 H 24 M 276 182 H 282 V 176"
          />
          <path
            v-if="hasColumns"
            d="M 144 18 H 156 M 150 18 V 24 M 144 182 H 156 M 150 182 V 176"
          />
          <path v-if="hasRows" d="M 18 94 V 106 M 18 100 H 24 M 282 94 V 106 M 276 100 H 282" />
          <path v-if="hasRows && hasColumns" d="M 144 100 H 156 M 150 94 V 106" />
        </g>
        <CellFormatBorderPreviewEdge
          v-for="side in previewSides"
          :key="side"
          :side="side"
          :disabled="disabledSides[side]"
          :border="state[side].value"
          :mixed="state[side].mixed"
          :label="labels[side]"
          @toggle="toggle"
        />
      </svg>
    </div>
    <CellFormatBorderControls
      class="cell-format-border-preview__vertical-controls"
      :sides="verticalSides"
      :state="state"
      :labels="labels"
      :disabled-sides="disabledSides"
      :toggle="toggle"
    />
  </div>
</template>

<style scoped lang="scss">
.cell-format-border-preview {
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr);
  grid-template-rows: minmax(124px, 1fr) 30px;
  gap: 6px;
  padding: 8px;
  border: 0;
  border-radius: var(--sheetcraft-radius-dialog-card);
  background: var(--sheetcraft-surface-dialog-card);

  &__horizontal-controls {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  &__vertical-controls {
    display: flex;
    grid-column: 1 / -1;
    justify-content: space-between;
  }
  &__surface {
    position: relative;
    min-width: 0;
    overflow: hidden;
    border: 1px solid var(--sheetcraft-border-divider);
    border-radius: var(--sheetcraft-radius-floating-item);
    background: var(--sheetcraft-surface-panel);
    box-shadow: 0 1px 2px rgb(15 23 42 / 4%);

    > svg {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
    }
  }
  &__guides {
    pointer-events: none;
  }
  &__samples {
    position: absolute;
    inset: 9% 6%;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    place-items: center;
    overflow: hidden;
    color: var(--sheetcraft-text-primary);
    pointer-events: none;

    &.has-rows {
      grid-template-rows: repeat(2, minmax(0, 1fr));
    }
    &.has-columns {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    > span {
      max-width: 100%;
      overflow: hidden;
      white-space: nowrap;
    }
  }
}
</style>
