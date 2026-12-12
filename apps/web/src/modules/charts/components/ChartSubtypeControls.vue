<script setup lang="ts">
import { computed, ref, watch } from "vue";
import ChartSubtypeThumbnail from "./ChartSubtypeThumbnail.vue";
import { useAppI18n } from "../../../shared/i18n";
import type { ChartDesignIntent, ChartVariant, CommonChartType } from "../chart-design-intents";

const props = defineProps<{
  type: CommonChartType;
  presentation?: "menu" | "dialog";
  variant?: ChartVariant;
  disabled: boolean;
  apply: (intent: ChartDesignIntent) => boolean;
}>();
const { t } = useAppI18n();
const failed = ref(false);
const root = ref<HTMLElement>();
function variantTabIndex(value: ChartVariant): number | undefined {
  return props.presentation === "dialog"
    ? props.variant === value || (!props.variant && value === "standard")
      ? 0
      : -1
    : undefined;
}

function onKeydown(event: KeyboardEvent): void {
  if (
    props.presentation !== "dialog" ||
    event.isComposing ||
    !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
  )
    return;
  const buttons = [
    ...(root.value?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []),
  ];
  if (!buttons.length) return;
  const index = buttons.indexOf(event.target as HTMLButtonElement);
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : (index + (["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : -1) + buttons.length) %
          buttons.length;
  event.preventDefault();
  buttons[next]?.focus();
  buttons[next]?.click();
}
watch(
  () => props.apply,
  () => {
    failed.value = false;
  },
);
const select = computed(() => {
  const apply = props.apply,
    type = props.type;
  return (variant: ChartVariant) => {
    if (props.disabled || props.apply !== apply || props.type !== type) return;
    try {
      failed.value = !apply({ kind: "variant", variant });
    } catch {
      failed.value = true;
    }
  };
});
const plainVariants = ["standard", "stacked", "percentStacked"] as const;
const lineVariants = [
  ...plainVariants,
  "standardMarkers",
  "stackedMarkers",
  "percentStackedMarkers",
] as const;
const choices = computed(() => {
  const { type } = props;
  if (type === "line") {
    return lineVariants.map((value) => ({ value, label: t(`chart.variant.line.${value}`) }));
  }
  return plainVariants.map((value) => ({ value, label: t(`chart.variant.${type}.${value}`) }));
});
</script>

<template>
  <div
    ref="root"
    class="chart-subtype-controls"
    :class="{ 'is-dialog': presentation === 'dialog' }"
    :role="presentation === 'dialog' ? 'radiogroup' : 'group'"
    :aria-label="t('chart.subtypes')"
    @keydown="onKeydown"
  >
    <p
      v-if="type === 'line' && presentation !== 'dialog'"
      class="chart-subtype-controls__group-label"
    >
      {{ t("chart.linePlainGroup") }}
    </p>
    <div class="chart-subtype-controls__choices">
      <template v-for="{ value, label } in choices" :key="value">
        <p
          v-if="value === 'standardMarkers' && presentation !== 'dialog'"
          class="chart-subtype-controls__group-label chart-subtype-controls__group-label--row"
        >
          {{ t("chart.lineMarkerGroup") }}
        </p>
        <button
          type="button"
          :role="presentation === 'dialog' ? 'radio' : 'menuitemradio'"
          :aria-checked="variant === value"
          :tabindex="variantTabIndex(value)"
          :aria-disabled="disabled"
          :disabled="disabled"
          :title="label"
          :data-chart-variant="value"
          @click="select(value)"
        >
          <ChartSubtypeThumbnail :type="type" :variant="value" />
          <span>{{ label }}</span>
        </button>
      </template>
    </div>
    <p
      v-if="variant === 'percentStacked' || variant === 'percentStackedMarkers'"
      class="chart-subtype-controls__hint"
    >
      {{ t("chart.percentStackedHint") }}
    </p>
    <p v-if="type === 'line'" class="chart-subtype-controls__hint">
      {{ t("chart.lineMarkersHint") }}
    </p>
    <p v-if="failed" class="chart-subtype-controls__error" role="alert">
      {{ t("chart.designApplyFailed") }}
    </p>
  </div>
</template>
<style scoped lang="scss">
@use "../../../shared/gallery/gallery-choice" as gallery;
.chart-subtype-controls {
  width: min(384px, calc(100vw - 48px));
  max-width: 100%;
  &__group-label {
    margin: 0 0 6px;
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
    font-weight: var(--sheetcraft-font-weight-medium);

    &--row {
      grid-column: 1 / -1;
      margin: 6px 0 0;
    }
  }
  &__choices {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }
  button {
    @include gallery.choice(6px);
    display: grid;
    justify-items: center;
    gap: 4px;
    min-width: 0;
    border-color: var(--sheetcraft-border-subtle);
    background: var(--sheetcraft-surface-panel);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);

    &:hover,
    &:focus-visible {
      border-color: var(--sheetcraft-action-primary);
    }
  }
  svg {
    width: 72px;
    height: 44px;
  }
  span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
  }
  &.is-dialog {
    width: 100%;
    .chart-subtype-controls__choices {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
    }
    button {
      flex: 0 0 108px;
      min-height: 76px;
      align-content: start;
    }
    svg {
      width: 66px;
      height: 40px;
    }
    span {
      white-space: normal;
      text-wrap: balance;
    }
    .chart-subtype-controls__hint {
      display: none;
    }
  }
  &__hint,
  &__error {
    margin: 8px 0 0;
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
  }
  &__hint {
    color: var(--sheetcraft-text-secondary);
  }
  &__error {
    color: var(--sheetcraft-status-error);
  }
}

@media (max-width: 560px) {
  .chart-subtype-controls__choices {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 440px) {
  .chart-subtype-controls__choices {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
