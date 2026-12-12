<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { SheetChart } from "@sheetcraft/core/sheet-charts";
import { useAppI18n } from "../../../shared/i18n";
import type { ChartQuickLayoutId, PieQuickLayoutId } from "../chart-quick-layout";

import BarLayoutThumbnail from "./BarLayoutThumbnail.vue";
import ColumnLayoutThumbnail from "./ColumnLayoutThumbnail.vue";
import LineLayoutThumbnail from "./LineLayoutThumbnail.vue";
import PieLayoutThumbnail from "./PieLayoutThumbnail.vue";

const props = defineProps<{
  chart: SheetChart;
  disabled: boolean;
  selected?: ChartQuickLayoutId;
  preview: (id?: ChartQuickLayoutId) => boolean;
  apply: (id: ChartQuickLayoutId) => boolean;
}>();
const { t } = useAppI18n();
const root = ref<HTMLElement | null>(null);
const failed = ref(false);
const previewFailed = ref(false);
let active = true;
let previewLease: { callback: typeof props.preview; id: ChartQuickLayoutId } | undefined;

function clearPreview(): void {
  const lease = previewLease;
  previewLease = undefined;
  if (!lease) return;
  try {
    // Cleanup belongs to the callback that created this transient preview.
    lease.callback(undefined);
  } catch {
    // The owner can have been removed while the gallery was being dismissed.
  }
}
watch(
  () => [props.chart, props.chart.type, props.apply, props.preview, props.disabled],
  () => {
    clearPreview();
    failed.value = false;
    previewFailed.value = false;
  },
  { flush: "sync" },
);
onBeforeUnmount(() => {
  active = false;
  clearPreview();
});

function leaveFocus(event: FocusEvent): void {
  if (event.relatedTarget instanceof Node && root.value?.contains(event.relatedTarget)) return;
  clearPreview();
}

const pieChart = computed(() => props.chart.type === "pie" || props.chart.type === "doughnut");
const layoutIds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

function isPieLayout(id: ChartQuickLayoutId): id is PieQuickLayoutId {
  return id <= 7;
}

const choices = computed(() => {
  const chart = props.chart,
    type = props.chart.type,
    apply = props.apply,
    preview = props.preview;
  const current = () =>
    active &&
    !props.disabled &&
    props.chart === chart &&
    props.chart.type === type &&
    props.apply === apply &&
    props.preview === preview;

  function choice(id: ChartQuickLayoutId) {
    function showPreview(): void {
      if (!current()) return;
      if (previewLease?.callback === preview && previewLease.id === id) return;
      const lease = { callback: preview, id };
      previewLease = lease;
      let accepted = false;
      try {
        accepted = preview(id);
      } catch {
        accepted = false;
      }
      if (!current() || previewLease !== lease) return;
      previewFailed.value = !accepted;
      if (!accepted) clearPreview();
    }
    function select(): void {
      if (!current()) return;
      let accepted = false;
      try {
        accepted = apply(id);
      } catch {
        accepted = false;
      }
      clearPreview();
      if (current()) failed.value = !accepted;
    }
    function keydown(event: KeyboardEvent): void {
      if (event.key !== "Enter" && event.key !== " ") return;
      // Prevent the native button click: one key activation is one owner command.
      event.preventDefault();
      if (event.repeat || event.isComposing) return;
      select();
    }
    function leavePreview(): void {
      if (current() && previewLease?.callback === preview && previewLease.id === id) clearPreview();
    }
    return {
      click: select,
      keydown,
      pointerenter: showPreview,
      focus: showPreview,
      pointerleave: leavePreview,
    };
  }

  const count = pieChart.value ? 7 : type === "column" ? 11 : 10;
  return layoutIds.slice(0, count).map((id) => ({ id, listeners: choice(id) }));
});
</script>

<template>
  <div
    ref="root"
    class="chart-quick-layout-gallery"
    role="group"
    :aria-label="t('chart.quickLayout')"
    @pointerleave="clearPreview"
    @focusout="leaveFocus"
  >
    <div class="chart-quick-layout-gallery__choices">
      <button
        v-for="{ id, listeners } in choices"
        :key="id"
        type="button"
        role="menuitemradio"
        :aria-checked="selected === id"
        :aria-disabled="disabled"
        :disabled="disabled"
        :title="t(`chart.quickLayout${id}`)"
        :data-chart-quick-layout="String(id)"
        v-on="listeners"
      >
        <BarLayoutThumbnail
          v-if="chart.type === 'bar' && id !== 11"
          :layout="id"
          :stacked="chart.stacked || chart.presentation?.percentStacked === true"
        />
        <LineLayoutThumbnail v-else-if="chart.type === 'line' && id !== 11" :layout="id" />
        <PieLayoutThumbnail
          v-else-if="pieChart && isPieLayout(id)"
          :layout="id"
          :doughnut="chart.type === 'doughnut'"
        />
        <ColumnLayoutThumbnail v-else :layout="id" />
        <span>{{ t(`chart.quickLayout${id}`) }}</span>
      </button>
    </div>
    <p class="chart-quick-layout-gallery__hint">{{ t("chart.quickLayoutHint") }}</p>
    <p v-if="selected === undefined" class="chart-quick-layout-gallery__hint">
      {{ t("chart.quickLayoutCustomHint") }}
    </p>
    <p v-if="previewFailed" class="chart-quick-layout-gallery__error" role="alert">
      {{ t("chart.quickLayoutPreviewFailed") }}
    </p>
    <p v-if="failed" class="chart-quick-layout-gallery__error" role="alert">
      {{ t("chart.quickLayoutApplyFailed") }}
    </p>
  </div>
</template>

<style scoped lang="scss">
@use "../../../shared/gallery/gallery-choice" as gallery;
.chart-quick-layout-gallery {
  width: min(396px, calc(100vw - 48px));
  max-width: 100%;

  &__choices {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }

  button {
    @include gallery.choice(6px);
    display: grid;
    justify-items: center;
    gap: 4px;
    min-width: 0;
    font-size: var(--sheetcraft-font-size-body-medium);
    line-height: var(--sheetcraft-line-height-body-medium);
  }

  svg {
    width: 100%;
    max-width: 112px;
    height: 76px;
  }

  span {
    white-space: nowrap;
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

@media (max-width: 360px) {
  .chart-quick-layout-gallery__choices {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
