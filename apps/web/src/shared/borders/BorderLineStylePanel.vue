<script setup lang="ts">
import type { CellBorderLineStyle } from "@sheetcraft/core/style";
import BorderLinePreview from "./BorderLinePreview.vue";
import { useAppI18n, type MessageKey } from "../i18n";
import { vIconAction } from "../focus/icon-action";

withDefaults(
  defineProps<{
    modelValue: CellBorderLineStyle | null;
    color?: string;
  }>(),
  { color: "currentColor" },
);

const emit = defineEmits<{
  select: [style: CellBorderLineStyle | null];
}>();

const { t } = useAppI18n();
const lineStyles = {
  hair: "format.borderLineHair",
  dotted: "format.borderLineDotted",
  dashDot: "format.borderLineDashDot",
  dashDotDot: "format.borderLineDashDotDot",
  dashed: "format.borderLineDashed",
  thin: "format.borderLineThin",
  slantDashDot: "format.borderLineSlantDashDot",
  mediumDashDotDot: "format.borderLineMediumDashDotDot",
  mediumDashDot: "format.borderLineMediumDashDot",
  mediumDashed: "format.borderLineMediumDashed",
  medium: "format.borderLineMedium",
  thick: "format.borderLineThick",
  double: "format.borderLineDouble",
} as const satisfies Record<CellBorderLineStyle, MessageKey>;
</script>

<template>
  <div class="border-line-style-panel" role="menu" :aria-label="t('format.borderLineStyle')">
    <button
      type="button"
      role="menuitemradio"
      data-border-line-option="none"
      :aria-label="t('format.borderNone')"
      :aria-checked="modelValue === null"
      @click="emit('select', null)"
    >
      {{ t("format.borderLineNone") }}
    </button>
    <span
      v-for="(label, style) in lineStyles"
      :key="style"
      v-icon-action
      role="menuitemradio"
      :data-border-line-option="style"
      :aria-label="t(label)"
      :aria-checked="modelValue === style"
      @click="emit('select', style)"
    >
      <BorderLinePreview :line-style="style" :color="color" />
    </span>
  </div>
</template>

<style scoped lang="scss">
.border-line-style-panel {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: repeat(7, 26px);
  grid-auto-flow: column;
  gap: 3px;

  > [role="menuitemradio"] {
    display: grid;
    place-items: center;
    width: 100%;
    height: 26px;
    padding: 0 10px;
    background: transparent;
    color: var(--sheetcraft-text-primary);
    border: 0;
    border-radius: var(--sheetcraft-radius-floating-item);
    cursor: pointer;
    font: inherit;
    font-size: var(--sheetcraft-font-size-body-medium);
    line-height: var(--sheetcraft-line-height-body-medium);

    &[aria-checked="true"] {
      --sheetcraft-icon-feedback-background: var(--sheetcraft-surface-panel);
      background: var(--sheetcraft-surface-panel);
      box-shadow: var(--sheetcraft-shadow-segmented-active);
    }
  }
}
</style>
