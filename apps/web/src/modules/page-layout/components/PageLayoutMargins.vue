<script setup lang="ts">
import { computed, type CSSProperties } from "vue";
import { getPagePaperSize, type SheetPageSetup } from "@sheetcraft/core/page-setup";
import type { SheetPageMargin } from "@sheetcraft/sheet-engine/page-layout";
import type { SheetRenderFrame } from "../../sheet-rendering/sheet-render-frame";
import type { PageViewPage, PageViewPaintState } from "../../sheet-rendering/page-view-types";
import type { PageMarginDragStart } from "../usePageMarginDrag";
import { useAppI18n } from "../../../shared/i18n";

type MarginUnit = "mm" | "cm" | "in";
const MILLIMETRES_PER_UNIT: Record<MarginUnit, number> = { mm: 1, cm: 10, in: 25.4 };

const SIDE_MARGINS = ["left", "right"] as const;
const PAGE_MARGINS = [...SIDE_MARGINS, "top", "bottom", "header", "footer"] as const;

const props = withDefaults(
  defineProps<{
    state: PageViewPaintState;
    frame: SheetRenderFrame;
    setup: SheetPageSetup;
    disabled: boolean;
    activeMargin?: SheetPageMargin;
    dragPoint?: { x: number; y: number };
    showHandles?: boolean;
    showDragValue?: boolean;
    unit?: MarginUnit;
  }>(),
  { showHandles: true, showDragValue: true, unit: "mm" },
);
const emit = defineEmits<{
  start: [payload: PageMarginDragStart];
  adjust: [payload: { margin: SheetPageMargin; valueMm: number }];
}>();
const { locale, t } = useAppI18n();
const handleMargins = computed<readonly SheetPageMargin[]>(() => {
  if (!props.showHandles) return [];
  return props.state.showWhiteSpace === false ? SIDE_MARGINS : PAGE_MARGINS;
});
const unitLabel = computed(() =>
  t(
    props.unit === "cm"
      ? "pageLayout.unitCentimetres"
      : props.unit === "in"
        ? "pageLayout.unitInches"
        : "pageLayout.unitMillimetres",
  ),
);
const dragValue = computed(() => {
  if (!props.activeMargin) return undefined;
  const value = props.setup.margins[props.activeMargin] / MILLIMETRES_PER_UNIT[props.unit];
  return t("pageLayout.marginDragValue", {
    value: new Intl.NumberFormat(locale.value, { maximumFractionDigits: 2 }).format(value),
    unit: unitLabel.value,
  });
});
function marginName(margin: SheetPageMargin): string {
  return t(
    margin === "left"
      ? "pageLayout.marginLeft"
      : margin === "right"
        ? "pageLayout.marginRight"
        : margin === "top"
          ? "pageLayout.marginTop"
          : margin === "bottom"
            ? "pageLayout.marginBottom"
            : margin === "header"
              ? "pageLayout.marginHeader"
              : "pageLayout.marginFooter",
  );
}
function label(margin: SheetPageMargin): string {
  return t("pageLayout.marginValue", {
    margin: marginName(margin),
    value: props.setup.margins[margin].toFixed(1),
  });
}
function isSideMargin(margin: SheetPageMargin): boolean {
  return margin === "left" || margin === "right";
}

function minimum(margin: SheetPageMargin): number {
  if (margin === "top") return props.setup.margins.header;
  if (margin === "bottom") return props.setup.margins.footer;
  return 0;
}

function position(page: PageViewPage, margin: SheetPageMargin): CSSProperties {
  const paper = page.paperRect;
  const { bodyScrollPosition: scroll } = props.frame.layout;
  const thickness = 8 * (props.state.uiScale ?? 1);
  const vertical = isSideMargin(margin);
  const distance = props.setup.margins[margin] / props.state.millimetresPerUnit;
  const offset = vertical
    ? margin === "left"
      ? paper.x + distance
      : paper.x + paper.width - distance
    : margin === "top" || margin === "header"
      ? paper.y + distance
      : paper.y + paper.height - distance;
  return {
    left: `${(vertical ? offset - thickness / 2 : paper.x) - scroll.x}px`,
    top: `${(vertical ? paper.y : offset - thickness / 2) - scroll.y}px`,
    width: `${vertical ? thickness : paper.width}px`,
    height: `${vertical ? paper.height : thickness}px`,
  };
}
function maximum(margin: SheetPageMargin): number {
  const paper = getPagePaperSize(props.setup);
  const m = props.setup.margins;
  return margin === "left"
    ? paper.width - m.right - 1
    : margin === "right"
      ? paper.width - m.left - 1
      : margin === "top"
        ? paper.height - m.bottom - 1
        : margin === "bottom"
          ? paper.height - m.top - 1
          : margin === "header"
            ? m.top
            : m.bottom;
}
function keydown(margin: SheetPageMargin, event: KeyboardEvent): void {
  const value = props.setup.margins[margin];
  const amount = event.shiftKey ? 1 : 0.1;
  const direction =
    event.key === "ArrowRight" || event.key === "ArrowDown"
      ? 1
      : event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? -1
        : 0;
  if (!direction && event.key !== "Home" && event.key !== "End") return;
  event.preventDefault();
  event.stopPropagation();
  emit("adjust", {
    margin,
    valueMm:
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? maximum(margin)
          : Math.round((value + direction * amount) * 10) / 10,
  });
}
</script>

<template>
  <div
    class="page-layout-margins"
    :style="{
      left: `${frame.body.x}px`,
      top: `${frame.body.y}px`,
      width: `${frame.body.width}px`,
      height: `${frame.body.height}px`,
    }"
    data-page-layout-margins
  >
    <template v-for="page in state.pages" :key="`${page.paperRect.x}:${page.paperRect.y}`">
      <div
        v-if="activeMargin"
        class="page-layout-margins__guide"
        :class="{ 'is-vertical': isSideMargin(activeMargin) }"
        :style="position(page, activeMargin)"
        aria-hidden="true"
        data-page-margin-guide
      />
      <button
        v-for="margin in handleMargins"
        :key="margin"
        type="button"
        role="slider"
        class="page-layout-margins__handle"
        :class="{
          'is-vertical': isSideMargin(margin),
          'is-header-footer': margin === 'header' || margin === 'footer',
          'is-active': activeMargin === margin,
        }"
        :style="position(page, margin)"
        :disabled="disabled"
        :aria-label="marginName(margin)"
        :aria-orientation="isSideMargin(margin) ? 'horizontal' : 'vertical'"
        :aria-valuemin="minimum(margin)"
        :aria-valuemax="maximum(margin)"
        :aria-valuenow="setup.margins[margin]"
        :aria-valuetext="label(margin)"
        :title="`${label(margin)} — ${t('pageLayout.marginDragHint')}`"
        :data-page-margin="margin"
        @pointerdown="emit('start', { margin, page, event: $event })"
        @keydown="keydown(margin, $event)"
      />
    </template>
    <output
      v-if="showDragValue && dragPoint && dragValue"
      class="page-layout-margins__drag-value"
      :style="{
        left: `${dragPoint.x - frame.body.x + 8 / (state.uiScale ?? 1)}px`,
        top: `${dragPoint.y - frame.body.y - 24 / (state.uiScale ?? 1)}px`,
        fontSize: `${12 / (state.uiScale ?? 1)}px`,
      }"
      data-page-margin-drag-value
      >{{ dragValue }}</output
    >
  </div>
</template>

<style scoped lang="scss">
.page-layout-margins {
  position: absolute;
  z-index: 4;
  overflow: hidden;
  pointer-events: none;
  &__handle {
    position: absolute;
    border: 0;
    padding: 0;
    outline-offset: -1px;
    background: transparent;
    pointer-events: auto;
    cursor: row-resize;
    &::after {
      content: "";
      position: absolute;
      left: 0;
      right: 0;
      top: 50%;
      border-top: 1px dashed var(--sheetcraft-text-muted);
    }
    &.is-vertical {
      cursor: col-resize;
      &::after {
        top: 0;
        bottom: 0;
        left: 50%;
        right: auto;
        border-top: 0;
        border-left: 1px dashed var(--sheetcraft-text-muted);
      }
    }
    &.is-header-footer::after {
      opacity: 0.6;
    }
    &:hover,
    &:focus-visible,
    &.is-active {
      background: color-mix(in srgb, var(--sheetcraft-action-primary) 12%, transparent);
      &::after {
        border-color: var(--sheetcraft-action-primary);
        opacity: 1;
      }
    }
    &:disabled {
      pointer-events: none;
    }
  }
  &__guide {
    position: absolute;
    z-index: 1;
    pointer-events: none;
    background: color-mix(in srgb, var(--sheetcraft-action-primary) 12%, transparent);
    &::after {
      content: "";
      position: absolute;
      left: 0;
      right: 0;
      top: 50%;
      border-top: 1px solid var(--sheetcraft-action-primary);
    }
    &.is-vertical::after {
      left: 50%;
      right: auto;
      top: 0;
      bottom: 0;
      border-top: 0;
      border-left: 1px solid var(--sheetcraft-action-primary);
    }
  }
  &__drag-value {
    position: absolute;
    z-index: 2;
    pointer-events: none;
    padding: 2px 5px;
    border-radius: 2px;
    border: 1px solid var(--sheetcraft-border-strong);
    background: var(--sheetcraft-surface-panel);
    color: var(--sheetcraft-text-primary);
    white-space: nowrap;
  }
}
</style>
