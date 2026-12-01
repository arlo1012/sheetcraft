<script setup lang="ts">
import { RotateCw } from "lucide-vue-next";
import type { FloatingImageResizeDirection } from "@sheetcraft/sheet-engine/floating-image-layout";
import { directionalResizeCursor, nudgeRotationFromKey } from "./handle-geometry";

export interface FloatingObjectResizeHandleItem {
  direction: FloatingImageResizeDirection;
  left: number;
  top: number;
  ariaLabel: string;
}

export interface FloatingObjectRotateHandleItem {
  left: number;
  top: number;
  ariaLabel: string;
  title?: string;
}

const props = withDefaults(
  defineProps<{
    resizeHandles: readonly FloatingObjectResizeHandleItem[];
    rotateHandle?: FloatingObjectRotateHandleItem;
    angleDeg?: number;
    disabled?: boolean;
    attrKind: "image" | "shape" | "shape-group";
    rotateTabIndex?: number;
  }>(),
  {
    angleDeg: 0,
    disabled: false,
    rotateTabIndex: 0,
  },
);

const emit = defineEmits<{
  resize: [direction: FloatingImageResizeDirection, event: PointerEvent];
  rotate: [event: PointerEvent];
  rotateKey: [deltaDeg: number, event: KeyboardEvent];
}>();

function onRotateKeydown(event: KeyboardEvent): void {
  if (props.disabled) return;
  const delta = nudgeRotationFromKey(event);
  if (delta === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  emit("rotateKey", delta, event);
}
</script>

<template>
  <button
    v-for="handle in resizeHandles"
    :key="handle.direction"
    type="button"
    tabindex="-1"
    :disabled="disabled"
    class="floating-object-handle floating-object-handle--resize"
    :style="{
      left: `${handle.left}px`,
      top: `${handle.top}px`,
      cursor: disabled ? 'default' : directionalResizeCursor(handle.direction, angleDeg),
    }"
    :aria-label="handle.ariaLabel"
    :data-direction="handle.direction"
    :data-image-resize="attrKind === 'image' ? handle.direction : undefined"
    :data-shape-resize="attrKind === 'shape' ? handle.direction : undefined"
    :data-shape-group-resize="attrKind === 'shape-group' ? handle.direction : undefined"
    @pointerdown.prevent.stop="!disabled && emit('resize', handle.direction, $event)"
    @dblclick.prevent.stop
  />
  <button
    v-if="rotateHandle"
    type="button"
    :tabindex="disabled ? -1 : rotateTabIndex"
    :disabled="disabled"
    class="floating-object-handle floating-object-handle--rotate"
    :style="{
      left: `${rotateHandle.left}px`,
      top: `${rotateHandle.top}px`,
    }"
    :aria-label="rotateHandle.ariaLabel"
    :title="rotateHandle.title"
    :data-image-rotate="attrKind === 'image' ? '' : undefined"
    :data-shape-rotate="attrKind === 'shape' ? '' : undefined"
    :data-shape-group-rotate="attrKind === 'shape-group' ? '' : undefined"
    @pointerdown.prevent.stop="!disabled && emit('rotate', $event)"
    @keydown="onRotateKeydown"
    @dblclick.prevent.stop
  >
    <RotateCw :size="12" aria-hidden="true" />
  </button>
</template>

<style scoped lang="scss">
.floating-object-handle {
  position: absolute;
  padding: 0;
  border: 0;
  background: transparent;
  transform: translate(-50%, -50%);
  pointer-events: auto;
  touch-action: none;

  &--resize {
    width: 16px;
    height: 16px;

    &::after {
      position: absolute;
      inset: 3px;
      box-sizing: border-box;
      border: 2px solid var(--sheetcraft-surface-panel);
      border-radius: 50%;
      background: var(--sheetcraft-action-primary);
      box-shadow: 0 0 1px 1px rgb(0 0 0 / 16%);
      content: "";
    }

    &:hover:not(:disabled)::after {
      transform: scale(1.12);
    }
  }

  &--rotate {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    color: var(--sheetcraft-surface-panel);
    background: var(--sheetcraft-action-primary);
    border: 2px solid var(--sheetcraft-surface-panel);
    border-radius: 50%;
    box-shadow: 0 0 1px 1px rgb(0 0 0 / 16%);
    cursor: grab;

    &:active:not(:disabled) {
      cursor: grabbing;
    }

    &:hover:not(:disabled) {
      transform: translate(-50%, -50%) scale(1.06);
    }
  }

  &:focus-visible {
    outline: 2px solid var(--sheetcraft-action-primary);
    outline-offset: 2px;
    border-radius: 50%;
  }

  &:disabled {
    cursor: default;
    opacity: 0.45;
    pointer-events: none;
  }
}
</style>
