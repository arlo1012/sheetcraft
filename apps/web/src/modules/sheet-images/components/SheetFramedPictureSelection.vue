<script setup lang="ts">
import { computed } from "vue";
import type { PictureSelectionFrameFragment } from "../picture-selection-frame";
import { isPictureHandleOwnedByPane } from "../picture-selection-handle";
import type { FloatingImageResizeDirection } from "@sheetcraft/sheet-engine/floating-image-layout";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { useAppI18n, type MessageKey } from "../../../shared/i18n";
import FloatingObjectHandles from "../../../shared/sheet-objects/FloatingObjectHandles.vue";

const props = defineProps<{
  fragment: PictureSelectionFrameFragment;
  layout: SheetViewportLayout;
  readOnly?: boolean;
  /** A faint owner outline must not steal member hits or display active handles. */
  passiveOutline?: boolean;
  /** Enabled only by a host that owns a real rotation transaction. */
  rotatable?: boolean;
  /** Global surface hit routing can own body hits while local handles remain active. */
  bodyInteractive?: boolean;
}>();
const emit = defineEmits<{
  resize: [direction: FloatingImageResizeDirection, event: PointerEvent];
  move: [event: PointerEvent];
  rotate: [event: PointerEvent];
  nudgeRotation: [deltaDeg: number];
}>();
const { t } = useAppI18n();
const labels: Record<FloatingImageResizeDirection, MessageKey> = {
  n: "image.resizeTop",
  s: "image.resizeBottom",
  w: "image.resizeLeft",
  e: "image.resizeRight",
  nw: "image.resizeTopLeft",
  ne: "image.resizeTopRight",
  sw: "image.resizeBottomLeft",
  se: "image.resizeBottomRight",
};
const directions: readonly FloatingImageResizeDirection[] = [
  "n",
  "s",
  "w",
  "e",
  "nw",
  "ne",
  "sw",
  "se",
];
const points = computed(() =>
  props.fragment.geometry.corners
    .map((p) => `${p.x - props.fragment.clippedBounds.x},${p.y - props.fragment.clippedBounds.y}`)
    .join(" "),
);
const resizeHandles = computed(() => {
  if (props.readOnly || props.passiveOutline) return [];
  const [nw, ne, se, sw] = props.fragment.geometry.corners;
  const midpoint = (a: typeof nw, b: typeof nw) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const coords: Record<FloatingImageResizeDirection, typeof nw> = {
    nw,
    ne,
    se,
    sw,
    n: midpoint(nw, ne),
    e: midpoint(ne, se),
    s: midpoint(sw, se),
    w: midpoint(nw, sw),
  };
  return directions
    .map((direction) => ({ direction, point: coords[direction] }))
    .filter(({ point }) => isPictureHandleOwnedByPane(props.fragment, props.layout, point))
    .map(({ direction, point }) => ({
      direction,
      left: point.x - props.fragment.clippedBounds.x,
      top: point.y - props.fragment.clippedBounds.y,
      ariaLabel: t(labels[direction]),
    }));
});
const rotateHandle = computed(() => {
  if (props.readOnly || props.passiveOutline || !props.rotatable) return undefined;
  const [nw, ne] = props.fragment.geometry.corners;
  const angle = (props.fragment.geometry.angleDeg * Math.PI) / 180;
  const point = {
    x: (nw.x + ne.x) / 2 + Math.sin(angle) * 26,
    y: (nw.y + ne.y) / 2 - Math.cos(angle) * 26,
  };
  if (!isPictureHandleOwnedByPane(props.fragment, props.layout, point)) return undefined;
  return {
    left: point.x - props.fragment.clippedBounds.x,
    top: point.y - props.fragment.clippedBounds.y,
    ariaLabel: t("image.rotate"),
  };
});
</script>
<template>
  <svg
    class="picture-frame-outline"
    :width="fragment.clippedBounds.width"
    :height="fragment.clippedBounds.height"
    aria-hidden="true"
  >
    <polygon
      class="picture-frame-outline__body"
      :class="{
        'is-read-only': readOnly,
        'is-passive': passiveOutline,
        'is-surface-routed': bodyInteractive === false,
      }"
      :points="points"
      @pointerdown.stop="!passiveOutline && bodyInteractive !== false && emit('move', $event)"
    />
  </svg>
  <FloatingObjectHandles
    v-if="!readOnly && !passiveOutline"
    attr-kind="image"
    :resize-handles="resizeHandles"
    :rotate-handle="rotateHandle"
    :angle-deg="fragment.geometry.angleDeg"
    @resize="(direction, event) => emit('resize', direction, event)"
    @rotate="(event) => emit('rotate', event)"
    @rotate-key="(delta) => emit('nudgeRotation', delta)"
  />
</template>
<style scoped lang="scss">
.picture-frame-outline {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  &__body {
    fill: transparent;
    stroke: var(--sheetcraft-action-primary);
    stroke-width: 1;
    stroke-dasharray: var(--picture-frame-focus-dash, none);
    pointer-events: fill;
    cursor: move;
    touch-action: none;
    &.is-read-only {
      cursor: default;
    }
    &.is-passive {
      opacity: 0.4;
      pointer-events: none;
    }
    &.is-surface-routed {
      pointer-events: none;
    }
  }
}
</style>
