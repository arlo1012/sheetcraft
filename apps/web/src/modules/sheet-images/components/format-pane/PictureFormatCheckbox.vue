<script setup lang="ts">
import { computed, ref, watch } from "vue";
import FormatCheckboxField from "../../../../shared/format-pane/FormatCheckboxField.vue";
import type { PictureFormatBooleanField } from "../../picture-format-pane-model";
import type { PictureFormatPaneController } from "./usePictureFormatPane";

const props = defineProps<{
  controller: PictureFormatPaneController;
  field: PictureFormatBooleanField;
}>();

const binding = computed(() => props.controller.boolean(props.field));
const handlerEpoch = ref(0);
watch(
  () => props.controller.numericLease.value.handler,
  () => {
    handlerEpoch.value++;
  },
  { flush: "sync" },
);
const bindingEntry = computed(() => {
  const lease = props.controller.numericLease.value;
  const current = binding.value;
  return {
    key: `${lease.ownerKey ?? ""}:${lease.generation}:${handlerEpoch.value}`,
    binding: current,
    select: (value: boolean) => current.select(value),
  };
});
</script>

<template>
  <FormatCheckboxField
    v-for="entry in [bindingEntry]"
    :key="entry.key"
    class="picture-format-checkbox"
    :label="controller.t(field)"
    :model-value="entry.binding.value === true"
    :indeterminate="entry.binding.value === undefined"
    :disabled="entry.binding.disabled"
    :reason="entry.binding.reason"
    :error="entry.binding.error"
    :data-picture-format-field="field"
    @change="entry.select"
  />
</template>
