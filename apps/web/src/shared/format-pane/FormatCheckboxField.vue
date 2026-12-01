<script setup lang="ts">
import { useId } from "vue";
import { Checkbox as TCheckbox } from "tdesign-vue-next/es/checkbox";
import { vNativeControl } from "../tdesign/native-control";

const props = withDefaults(
  defineProps<{
    label: string;
    modelValue: boolean;
    indeterminate?: boolean;
    mixed?: boolean;
    disabled?: boolean;
    reason?: string;
    error?: string;
    describedById?: string;
  }>(),
  {
    indeterminate: false,
    mixed: false,
    disabled: false,
  },
);

const emit = defineEmits<{ change: [value: boolean] }>();
const fallbackId = `format-checkbox-description-${useId()}`;
const messageId = props.describedById ?? fallbackId;

function onChange(value: unknown): void {
  if (typeof value === "boolean") emit("change", value);
}
</script>

<template>
  <div class="format-checkbox-field">
    <TCheckbox
      data-format-pane-history-control="discrete"
      v-native-control="{
        attributes: {
          'aria-describedby': error || reason ? messageId : undefined,
        },
      }"
      :model-value="modelValue"
      :indeterminate="indeterminate"
      :disabled="disabled"
      :aria-label="label"
      :aria-checked="mixed ? 'mixed' : undefined"
      :onChange="onChange"
      >{{ label }}</TCheckbox
    >
    <p
      v-if="error || reason"
      :id="messageId"
      class="format-checkbox-field__message"
      :role="error ? 'alert' : undefined"
    >
      {{ error || reason }}
    </p>
  </div>
</template>

<style scoped lang="scss">
.format-checkbox-field {
  min-width: 0;

  &__message {
    margin: 4px 0 0;
    color: var(--sheetcraft-text-secondary);
    font-size: 12px;
    line-height: 18px;
    overflow-wrap: anywhere;
  }
}
</style>
