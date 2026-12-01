<script setup lang="ts">
import type { FloatingReference } from "../../../shared/floating/useFloatingPanel";
import FloatingObjectSelectionToolbar from "../../../shared/sheet-objects/FloatingObjectSelectionToolbar.vue";
import type { EqualShapeDimensionsAction } from "../shape-root-selection-planning";
import type { ShapeAlignment, ShapeAlignmentReference } from "../shape-selection-actions";

defineProps<{
  anchor: FloatingReference;
  selectionKey: string;
  count: number;
  disabled: boolean;
  canGroup?: boolean;
  alignmentReference?: ShapeAlignmentReference;
  label: string;
  failure?: string;
}>();

const emit = defineEmits<{
  align: [action: ShapeAlignment, reference: ShapeAlignmentReference, selectionKey: string];
  group: [selectionKey: string];
  equalize: [action: EqualShapeDimensionsAction, selectionKey: string];
  dismiss: [selectionKey: string];
  reference: [reference: ShapeAlignmentReference, selectionKey: string];
}>();
</script>

<template>
  <FloatingObjectSelectionToolbar
    attr-kind="shape"
    :anchor="anchor"
    :selection-key="selectionKey"
    :count="count"
    :disabled="disabled"
    :can-group="canGroup"
    :alignment-reference="alignmentReference"
    :label="label"
    :failure="failure"
    @align="(action, ref, key) => emit('align', action, ref, key)"
    @group="(key) => emit('group', key)"
    @equalize="(action, key) => emit('equalize', action, key)"
    @dismiss="(key) => emit('dismiss', key)"
    @reference="(ref, key) => emit('reference', ref, key)"
  />
</template>
