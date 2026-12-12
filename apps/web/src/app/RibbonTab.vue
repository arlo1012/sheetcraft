<script setup lang="ts">
import { computed } from "vue";
import { useRibbonTabNavigation, type RibbonCategory } from "./composables/useRibbonNavigation";

const props = defineProps<{ value: RibbonCategory; contextual?: boolean }>();
const { tabId, activeCategory, isTabVisible, selectTab } = useRibbonTabNavigation();
const selected = computed(() => activeCategory.value === props.value);
</script>

<template>
  <button
    v-if="isTabVisible(value)"
    :id="`${tabId}-${value}`"
    class="spreadsheet-ribbon__category"
    :class="{ 'spreadsheet-ribbon__category--contextual': contextual, 'is-active': selected }"
    :data-ribbon-category="value"
    type="button"
    role="tab"
    :aria-selected="selected"
    :aria-controls="`${tabId}-panel`"
    :tabindex="selected ? 0 : -1"
    @click="selectTab(value)"
  >
    <slot />
  </button>
</template>

<style scoped lang="scss">
.spreadsheet-ribbon__category {
  position: relative;
  display: inline-flex;
  align-items: center;
  padding: 0 10px;
  border: 0;
  background: transparent;
  color: var(--sheetcraft-text-primary);
  font: inherit;
  cursor: pointer;
  font-size: var(--sheetcraft-font-size-body-medium);
  font-weight: var(--sheetcraft-font-weight-medium);
  line-height: var(--sheetcraft-line-height-body-medium);
  white-space: nowrap;

  &--contextual {
    color: var(--sheetcraft-action-primary);
  }

  &.is-active {
    color: var(--sheetcraft-action-primary);
  }

  &.is-active::after {
    position: absolute;
    right: 8px;
    bottom: -1px;
    left: 8px;
    height: 2px;
    background: var(--sheetcraft-action-primary);
    content: "";
  }
}
</style>
