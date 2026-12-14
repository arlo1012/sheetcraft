<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { SheetSplitPanes } from "@sheetcraft/sheet-engine/frozen-layout";
import { useAppI18n, type MessageKey, type MessageParams } from "../../../shared/i18n";
import {
  startPointerSession,
  type GestureEvent,
  type PointerSession,
} from "../../../shared/sheet-input/pointer-session";
import {
  clientDistanceToSurface,
  getElementEffectiveScale,
} from "../../../shared/sheet-input/surface-coordinates";
import { snapSplitPosition } from "../composables/useSheetSplitPanes";

const DRAG_THRESHOLD = 3;
const SCROLLBAR_THICKNESS = 10;
const MIN_THUMB_SIZE = 24;
const KEYBOARD_SPLIT_STEP = 16;

type SplitDragMode = "row" | "column" | "both";
type ScrollbarBranch = "primary" | "secondary";
type ScrollbarAxis = "x" | "y";

type SplitDragState = {
  mode: SplitDragMode;
  startClientX: number;
  startClientY: number;
  startSplitX: number;
  startSplitY: number;
  previewSplitX: number;
  previewSplitY: number;
};

type ScrollbarMetric = {
  axis: ScrollbarAxis;
  branch: ScrollbarBranch;
  trackStyle: Record<string, string>;
  thumbStyle: Record<string, string>;
  trackLength: number;
  thumbSize: number;
  maxScroll: number;
  scrollOffset: number;
};

const props = withDefaults(
  defineProps<{
    split?: SheetSplitPanes;
    headerSize: { width: number; height: number };
    viewportSize: { width: number; height: number };
    contentSize: { width: number; height: number };
    rootElement?: HTMLElement | null;
    disabled?: boolean;
  }>(),
  {
    split: undefined,
    rootElement: null,
    disabled: false,
  },
);

const emit = defineEmits<{
  splitPositionChange: [position: { splitX?: number; splitY?: number }];
  clearAxis: [axis: "row" | "column"];
  scrollAxis: [payload: { axis: ScrollbarAxis; branch: ScrollbarBranch; offset: number }];
  dragChange: [active: boolean];
}>();

const { t } = useAppI18n();
function tr(key: string, params?: MessageParams): string {
  return t(key as unknown as MessageKey, params);
}

const dragState = ref<SplitDragState>();
let activeSession: PointerSession | undefined;

const hasVerticalSplit = computed(() => Boolean(props.split && props.split.splitX > 0));
const hasHorizontalSplit = computed(() => Boolean(props.split && props.split.splitY > 0));
const hasAnySplit = computed(() => hasVerticalSplit.value || hasHorizontalSplit.value);

const activeSplitX = computed(() => dragState.value?.previewSplitX ?? props.split?.splitX ?? 0);
const activeSplitY = computed(() => dragState.value?.previewSplitY ?? props.split?.splitY ?? 0);

const verticalHandleLeft = computed(() => props.headerSize.width + activeSplitX.value);
const horizontalHandleTop = computed(() => props.headerSize.height + activeSplitY.value);

function buildScrollbarMetric(
  axis: ScrollbarAxis,
  branch: ScrollbarBranch,
): ScrollbarMetric | null {
  const split = props.split;
  if (!split) return null;
  const isHorizontal = axis === "x";
  const splitPos = isHorizontal ? split.splitX : split.splitY;
  if (splitPos <= 0) return null;

  const viewportAxis = isHorizontal ? props.viewportSize.width : props.viewportSize.height;
  const contentAxis = isHorizontal ? props.contentSize.width : props.contentSize.height;
  const paneSize = branch === "primary" ? splitPos : Math.max(0, viewportAxis - splitPos);
  const maxScroll = Math.max(0, contentAxis - paneSize);
  if (paneSize <= 0 || maxScroll <= 0) return null;

  const reserveCorner =
    branch === "secondary" && (isHorizontal ? split.splitY > 0 : split.splitX > 0)
      ? SCROLLBAR_THICKNESS
      : 0;
  const trackLength = Math.max(0, paneSize - reserveCorner);
  if (trackLength <= 0) return null;

  const thumbSize = Math.min(
    trackLength,
    Math.max(MIN_THUMB_SIZE, (paneSize / Math.max(1, contentAxis)) * trackLength),
  );
  const scrollOffset = Math.min(
    maxScroll,
    Math.max(0, isHorizontal ? split.scrollX[branch] : split.scrollY[branch]),
  );
  const travel = Math.max(0, trackLength - thumbSize);
  const thumbOffset = travel > 0 ? (scrollOffset / maxScroll) * travel : 0;

  if (isHorizontal) {
    const trackLeft = props.headerSize.width + (branch === "primary" ? 0 : splitPos);
    return {
      axis,
      branch,
      trackLength,
      thumbSize,
      maxScroll,
      scrollOffset,
      trackStyle: {
        left: `${trackLeft}px`,
        bottom: "0px",
        width: `${trackLength}px`,
        height: `${SCROLLBAR_THICKNESS}px`,
      },
      thumbStyle: {
        left: `${thumbOffset}px`,
        top: "2px",
        width: `${thumbSize}px`,
        height: `${SCROLLBAR_THICKNESS - 4}px`,
      },
    };
  }

  const trackTop = props.headerSize.height + (branch === "primary" ? 0 : splitPos);
  return {
    axis,
    branch,
    trackLength,
    thumbSize,
    maxScroll,
    scrollOffset,
    trackStyle: {
      top: `${trackTop}px`,
      right: "0px",
      width: `${SCROLLBAR_THICKNESS}px`,
      height: `${trackLength}px`,
    },
    thumbStyle: {
      top: `${thumbOffset}px`,
      left: "2px",
      width: `${SCROLLBAR_THICKNESS - 4}px`,
      height: `${thumbSize}px`,
    },
  };
}

const scrollbars = computed<ScrollbarMetric[]>(() => {
  if (!props.split) return [];
  const list: ScrollbarMetric[] = [];
  for (const candidate of [
    buildScrollbarMetric("x", "primary"),
    buildScrollbarMetric("x", "secondary"),
    buildScrollbarMetric("y", "primary"),
    buildScrollbarMetric("y", "secondary"),
  ]) {
    if (candidate) list.push(candidate);
  }
  return list;
});

function getScale(): { x: number; y: number } {
  return props.rootElement ? getElementEffectiveScale(props.rootElement) : { x: 1, y: 1 };
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}

function stopSession(): void {
  activeSession?.cancel();
  activeSession = undefined;
  if (dragState.value) {
    dragState.value = undefined;
    emit("dragChange", false);
  }
}

function computeDragPosition(state: SplitDragState, event: GestureEvent): { x: number; y: number } {
  const scale = getScale();
  const nextX =
    state.mode === "column" || state.mode === "both"
      ? clamp(
          state.startSplitX + clientDistanceToSurface(state.startClientX, event.clientX, scale.x),
          0,
          props.viewportSize.width,
        )
      : state.startSplitX;
  const nextY =
    state.mode === "row" || state.mode === "both"
      ? clamp(
          state.startSplitY + clientDistanceToSurface(state.startClientY, event.clientY, scale.y),
          0,
          props.viewportSize.height,
        )
      : state.startSplitY;
  return { x: nextX, y: nextY };
}

function startSplitDrag(mode: SplitDragMode, event: PointerEvent): void {
  if (props.disabled || event.button !== 0 || !props.split) return;
  stopSession();
  const target = event.currentTarget as HTMLElement | null;
  const state: SplitDragState = {
    mode,
    startClientX: event.clientX,
    startClientY: event.clientY,
    startSplitX: props.split.splitX,
    startSplitY: props.split.splitY,
    previewSplitX: props.split.splitX,
    previewSplitY: props.split.splitY,
  };
  dragState.value = state;
  emit("dragChange", true);

  activeSession = startPointerSession({
    event,
    captureTarget: target,
    onMove: (moveEvent) => {
      if (!dragState.value) return;
      moveEvent.preventDefault();
      const next = computeDragPosition(dragState.value, moveEvent);
      dragState.value.previewSplitX = next.x;
      dragState.value.previewSplitY = next.y;
    },
    onEnd: (endEvent) => {
      const current = dragState.value;
      activeSession = undefined;
      dragState.value = undefined;
      emit("dragChange", false);
      if (!current) return;
      const scale = getScale();
      const distX = Math.abs(
        clientDistanceToSurface(current.startClientX, endEvent.clientX, scale.x),
      );
      const distY = Math.abs(
        clientDistanceToSurface(current.startClientY, endEvent.clientY, scale.y),
      );
      const moved =
        current.mode === "column"
          ? distX >= DRAG_THRESHOLD
          : current.mode === "row"
            ? distY >= DRAG_THRESHOLD
            : Math.hypot(distX, distY) >= DRAG_THRESHOLD;
      if (!moved) return;
      const next = computeDragPosition(current, endEvent);
      const payload: { splitX?: number; splitY?: number } = {};
      if (current.mode === "column" || current.mode === "both") {
        payload.splitX = snapSplitPosition(next.x, props.viewportSize.width);
      }
      if (current.mode === "row" || current.mode === "both") {
        payload.splitY = snapSplitPosition(next.y, props.viewportSize.height);
      }
      emit("splitPositionChange", payload);
    },
    onCancel: () => {
      activeSession = undefined;
      if (dragState.value) {
        dragState.value = undefined;
        emit("dragChange", false);
      }
    },
  });
}

function startScrollbarThumbDrag(metric: ScrollbarMetric, event: PointerEvent): void {
  if (props.disabled || event.button !== 0) return;
  stopSession();
  const target = event.currentTarget as HTMLElement | null;
  const startClient = metric.axis === "x" ? event.clientX : event.clientY;
  const startScroll = metric.scrollOffset;
  const travel = Math.max(0, metric.trackLength - metric.thumbSize);

  activeSession = startPointerSession({
    event,
    captureTarget: target,
    onMove: (moveEvent) => {
      moveEvent.preventDefault();
      if (travel <= 0) return;
      const scale = getScale();
      const scaleAxis = metric.axis === "x" ? scale.x : scale.y;
      const currentClient = metric.axis === "x" ? moveEvent.clientX : moveEvent.clientY;
      const deltaPx = clientDistanceToSurface(startClient, currentClient, scaleAxis);
      const nextOffset = clamp(
        startScroll + (deltaPx / travel) * metric.maxScroll,
        0,
        metric.maxScroll,
      );
      emit("scrollAxis", { axis: metric.axis, branch: metric.branch, offset: nextOffset });
    },
    onEnd: () => {
      activeSession = undefined;
    },
    onCancel: () => {
      activeSession = undefined;
    },
  });
}

function onScrollbarTrackPointerDown(metric: ScrollbarMetric, event: PointerEvent): void {
  if (props.disabled || event.button !== 0) return;
  const track = event.currentTarget as HTMLElement | null;
  if (!track) return;
  const rect = track.getBoundingClientRect();
  const scale = getScale();
  const local =
    metric.axis === "x"
      ? (event.clientX - rect.left) / scale.x
      : (event.clientY - rect.top) / scale.y;
  const travel = Math.max(0, metric.trackLength - metric.thumbSize);
  const nextOffset =
    travel > 0
      ? clamp(((local - metric.thumbSize / 2) / travel) * metric.maxScroll, 0, metric.maxScroll)
      : 0;
  emit("scrollAxis", { axis: metric.axis, branch: metric.branch, offset: nextOffset });
}

function onHandleKeydown(axis: "row" | "column", event: KeyboardEvent): void {
  if (props.disabled || !props.split) return;
  if (event.key === "Delete" || event.key === "Backspace") {
    event.preventDefault();
    emit("clearAxis", axis);
    return;
  }
  const decrease = axis === "row" ? event.key === "ArrowUp" : event.key === "ArrowLeft";
  const increase = axis === "row" ? event.key === "ArrowDown" : event.key === "ArrowRight";
  if (!decrease && !increase) return;
  event.preventDefault();
  const delta = increase ? KEYBOARD_SPLIT_STEP : -KEYBOARD_SPLIT_STEP;
  if (axis === "column") {
    const nextX = snapSplitPosition(
      clamp(props.split.splitX + delta, 0, props.viewportSize.width),
      props.viewportSize.width,
    );
    emit("splitPositionChange", { splitX: nextX });
  } else {
    const nextY = snapSplitPosition(
      clamp(props.split.splitY + delta, 0, props.viewportSize.height),
      props.viewportSize.height,
    );
    emit("splitPositionChange", { splitY: nextY });
  }
}

watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) stopSession();
  },
  { flush: "sync" },
);

watch(
  () => Boolean(props.split),
  (active) => {
    if (!active) stopSession();
  },
  { flush: "sync" },
);

onBeforeUnmount(stopSession);
</script>

<template>
  <div v-if="hasAnySplit" class="sheet-split-handles" data-split-handles>
    <button
      v-if="hasVerticalSplit"
      type="button"
      class="sheet-split-handles__divider sheet-split-handles__divider--column"
      :class="{ 'is-dragging': dragState?.mode === 'column' || dragState?.mode === 'both' }"
      :style="{
        left: `${verticalHandleLeft}px`,
        top: `${headerSize.height}px`,
      }"
      :disabled="disabled"
      :aria-label="tr('viewTools.split')"
      :title="tr('viewTools.unsplit')"
      data-split-handle="column"
      @pointerdown.prevent.stop="startSplitDrag('column', $event)"
      @dblclick.prevent.stop="emit('clearAxis', 'column')"
      @keydown="onHandleKeydown('column', $event)"
    />
    <button
      v-if="hasHorizontalSplit"
      type="button"
      class="sheet-split-handles__divider sheet-split-handles__divider--row"
      :class="{ 'is-dragging': dragState?.mode === 'row' || dragState?.mode === 'both' }"
      :style="{
        top: `${horizontalHandleTop}px`,
        left: `${headerSize.width}px`,
      }"
      :disabled="disabled"
      :aria-label="tr('viewTools.split')"
      :title="tr('viewTools.unsplit')"
      data-split-handle="row"
      @pointerdown.prevent.stop="startSplitDrag('row', $event)"
      @dblclick.prevent.stop="emit('clearAxis', 'row')"
      @keydown="onHandleKeydown('row', $event)"
    />
    <button
      v-if="hasVerticalSplit && hasHorizontalSplit"
      type="button"
      class="sheet-split-handles__intersection"
      :class="{ 'is-dragging': dragState?.mode === 'both' }"
      :style="{
        left: `${verticalHandleLeft}px`,
        top: `${horizontalHandleTop}px`,
      }"
      :disabled="disabled"
      :aria-label="tr('viewTools.split')"
      :title="tr('viewTools.unsplit')"
      data-split-handle="intersection"
      @pointerdown.prevent.stop="startSplitDrag('both', $event)"
      @dblclick.prevent.stop="(emit('clearAxis', 'row'), emit('clearAxis', 'column'))"
    />
    <div
      v-for="bar in scrollbars"
      :key="`${bar.axis}:${bar.branch}`"
      class="sheet-split-handles__scrollbar"
      :class="`sheet-split-handles__scrollbar--${bar.axis}`"
      :style="bar.trackStyle"
      :data-split-scrollbar="`${bar.axis}-${bar.branch}`"
      @pointerdown.prevent.stop="onScrollbarTrackPointerDown(bar, $event)"
    >
      <div
        class="sheet-split-handles__thumb"
        :style="bar.thumbStyle"
        :data-split-thumb="`${bar.axis}-${bar.branch}`"
        @pointerdown.prevent.stop="startScrollbarThumbDrag(bar, $event)"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.sheet-split-handles {
  position: absolute;
  inset: 0;
  z-index: 7;
  pointer-events: none;

  &__divider,
  &__intersection {
    position: absolute;
    pointer-events: auto;
    padding: 0;
    margin: 0;
    border: 0;
    outline: 0;
    appearance: none;
    touch-action: none;
    background: var(--sheetcraft-surface-secondary);
    transition: background-color 120ms ease;

    &:focus-visible {
      box-shadow: var(--sheetcraft-keyboard-focus-shadow);
    }

    &:disabled {
      pointer-events: none;
      opacity: 0.5;
    }
  }

  &__divider--column {
    bottom: 0;
    width: 5px;
    transform: translateX(-2px);
    border-left: 1px solid var(--sheetcraft-border-strong);
    border-right: 1px solid var(--sheetcraft-border-strong);
    cursor: ew-resize;

    &:hover,
    &.is-dragging {
      background: var(--sheetcraft-action-primary-subtle);
      border-color: var(--sheetcraft-action-primary);
    }
  }

  &__divider--row {
    right: 0;
    height: 5px;
    transform: translateY(-2px);
    border-top: 1px solid var(--sheetcraft-border-strong);
    border-bottom: 1px solid var(--sheetcraft-border-strong);
    cursor: ns-resize;

    &:hover,
    &.is-dragging {
      background: var(--sheetcraft-action-primary-subtle);
      border-color: var(--sheetcraft-action-primary);
    }
  }

  &__intersection {
    z-index: 1;
    width: 9px;
    height: 9px;
    transform: translate(-4px, -4px);
    border: 1px solid var(--sheetcraft-border-control);
    border-radius: var(--sheetcraft-radius-small);
    cursor: move;

    &:hover,
    &.is-dragging {
      background: var(--sheetcraft-action-primary);
      border-color: var(--sheetcraft-action-primary);
    }
  }

  &__scrollbar {
    position: absolute;
    z-index: 2;
    pointer-events: auto;
    background: var(--sheetcraft-sheet-bar-surface);
    box-sizing: border-box;

    &--x {
      border-top: 1px solid var(--sheetcraft-sheet-bar-border);
    }

    &--y {
      border-left: 1px solid var(--sheetcraft-sheet-bar-border);
    }
  }

  &__thumb {
    position: absolute;
    border-radius: var(--sheetcraft-radius-round);
    background: var(--sheetcraft-sheet-bar-thumb);

    &:hover {
      background: var(--sheetcraft-sheet-bar-thumb-hover);
    }
  }
}
</style>
