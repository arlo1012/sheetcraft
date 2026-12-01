<script setup lang="ts">
import { computed } from "vue";
import FormatCheckboxField from "../../../../shared/format-pane/FormatCheckboxField.vue";
import type { ShapeFormatBooleanField } from "../../shape-format-pane-model";
import type { ShapeFormatController } from "./useShapeFormatPane";

const props = defineProps<{
  controller: ShapeFormatController;
  field: ShapeFormatBooleanField;
}>();

const capability = computed(() => props.controller.fieldCapability(props.field));
const mixed = computed(() => props.controller.isMixedField(props.field));
const apply = computed(() => props.controller.session.fieldAction(props.field));
</script>

<template>
  <div :data-shape-format-field="field">
    <FormatCheckboxField
      :label="controller.fieldLabel(field)"
      :model-value="mixed ? false : (controller.props.snapshot?.values[field] ?? false)"
      :indeterminate="mixed || controller.props.snapshot?.values[field] === undefined"
      :mixed="mixed"
      :disabled="!capability.enabled"
      :reason="!capability.enabled ? capability.reason : undefined"
      @change="apply($event)"
    />
  </div>
</template>
