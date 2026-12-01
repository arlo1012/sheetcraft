<script setup lang="ts">
import type { SmartGuideLine } from "./smart-guides";

defineProps<{
  guides: readonly SmartGuideLine[];
}>();
</script>

<template>
  <div v-if="guides.length" class="sheet-smart-guides" aria-hidden="true" data-smart-guides>
    <div
      v-for="(guide, index) in guides"
      :key="`${guide.orientation}-${guide.kind}-${index}`"
      class="sheet-smart-guides__line"
      :class="[
        `sheet-smart-guides__line--${guide.orientation}`,
        `sheet-smart-guides__line--${guide.kind}`,
      ]"
      :style="
        guide.orientation === 'vertical'
          ? {
              left: `${guide.position}px`,
              top: `${guide.start}px`,
              height: `${Math.max(1, guide.end - guide.start)}px`,
            }
          : {
              top: `${guide.position}px`,
              left: `${guide.start}px`,
              width: `${Math.max(1, guide.end - guide.start)}px`,
            }
      "
    />
  </div>
</template>

<style scoped lang="scss">
.sheet-smart-guides {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 4;

  &__line {
    position: absolute;
    pointer-events: none;

    &--vertical {
      width: 1px;
      border-left: 1px solid var(--sheetcraft-action-primary);
    }

    &--horizontal {
      height: 1px;
      border-top: 1px solid var(--sheetcraft-action-primary);
    }

    &--grid {
      opacity: 0.55;

      &.sheet-smart-guides__line--vertical {
        border-left-style: dashed;
      }

      &.sheet-smart-guides__line--horizontal {
        border-top-style: dashed;
      }
    }
  }
}
</style>
