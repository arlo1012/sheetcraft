<script setup lang="ts">
import type { FloatingReference } from "../../../shared/floating/useFloatingPanel";
import { useAppI18n } from "../../../shared/i18n";
import FloatingObjectSelectionToolbar from "../../../shared/sheet-objects/FloatingObjectSelectionToolbar.vue";
import type { EqualPictureDimensionsAction } from "../picture-equal-dimensions";
import type { PictureAlignment, PictureAlignmentReference } from "../usePictureTools";

withDefaults(
  defineProps<{
    anchor: FloatingReference;
    selectionKey: string;
    count: number;
    disabled: boolean;
    canGroup?: boolean;
    alignmentReference?: PictureAlignmentReference;
  }>(),
  { canGroup: true },
);

const emit = defineEmits<{
  align: [action: PictureAlignment, reference: PictureAlignmentReference, selectionKey: string];
  group: [selectionKey: string];
  equalize: [action: EqualPictureDimensionsAction, selectionKey: string];
  dismiss: [selectionKey: string];
  reference: [reference: PictureAlignmentReference, selectionKey: string];
}>();

const { t } = useAppI18n();
</script>

<template>
  <FloatingObjectSelectionToolbar
    attr-kind="picture"
    :anchor="anchor"
    :selection-key="selectionKey"
    :count="count"
    :disabled="disabled"
    :can-group="canGroup"
    :alignment-reference="alignmentReference"
    :label="t('picture.quickActions')"
    @align="(action, ref, key) => emit('align', action, ref, key)"
    @group="(key) => emit('group', key)"
    @equalize="(action, key) => emit('equalize', action, key)"
    @dismiss="(key) => emit('dismiss', key)"
    @reference="(ref, key) => emit('reference', ref, key)"
  />
</template>
