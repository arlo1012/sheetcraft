<script setup lang="ts">
import { Radio as TRadio } from "tdesign-vue-next/es/radio";
import MenuItem from "./MenuItem.vue";

defineOptions({ inheritAttrs: false });
withDefaults(
  defineProps<{ checked: boolean; disabled?: boolean; indicator?: "radio" | "check" | "none" }>(),
  { indicator: "radio" },
);
const emit = defineEmits<{ select: [event: MouseEvent | KeyboardEvent] }>();
defineSlots<{ default(): unknown; shortcut?(): unknown; icon?(): unknown }>();
</script>

<template>
  <MenuItem
    v-bind="$attrs"
    role="menuitemradio"
    :class="{ 'sheetcraft-menu-radio-text-selected': indicator === 'none' && checked }"
    :checked="checked"
    :show-state-icon="indicator === 'check'"
    :disabled="disabled"
    @select="emit('select', $event)"
  >
    <template v-if="$slots.icon || indicator === 'radio'" #icon>
      <slot name="icon">
        <!-- The menu row owns focus and activation; the radio supplies its visual state. -->
        <span v-if="indicator === 'radio'" class="sheetcraft-menu-radio" inert>
          <TRadio
            class="sheetcraft-menu-radio__control"
            :checked="checked"
            :disabled="disabled"
            readonly
          />
        </span>
      </slot>
    </template>
    <slot />
    <template v-if="$slots.shortcut" #shortcut><slot name="shortcut" /></template>
  </MenuItem>
</template>

<style scoped lang="scss">
.sheetcraft-menu-radio-text-selected {
  color: var(--sheetcraft-action-primary);
}

.sheetcraft-menu-radio {
  display: flex;
  align-items: center;

  &__control {
    display: inline-flex;
    align-items: center;
  }
}
</style>
