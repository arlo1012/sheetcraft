<script setup lang="ts">
import type { FloatingReference } from "../../../shared/floating/useFloatingPanel";
import PictureContextMenuBase from "./PictureContextMenuBase.vue";

withDefaults(
  defineProps<{
    anchor: FloatingReference;
    readOnly?: boolean;
    sourceOperationsDisabled?: boolean;
    previewDisabled?: boolean;
    sourceUnavailable?: boolean;
    sourceToolsDisabled?: boolean;
  }>(),
  { readOnly: false },
);

const emit = defineEmits<{
  convertToCell: [];
  preview: [];
  replace: [];
  save: [];
  crop: [];
  annotate: [];
  format: [];
  copy: [];
  cut: [];
  paste: [];
  delete: [];
  close: [restoreFocus: boolean];
}>();
</script>

<template>
  <PictureContextMenuBase
    attr-kind="floating"
    :anchor="anchor"
    :read-only="readOnly"
    :source-operations-disabled="sourceOperationsDisabled"
    :preview-disabled="previewDisabled"
    :source-unavailable="sourceUnavailable"
    :source-tools-disabled="sourceToolsDisabled"
    @convert-to-cell="emit('convertToCell')"
    @preview="emit('preview')"
    @replace="emit('replace')"
    @save="emit('save')"
    @crop="emit('crop')"
    @annotate="emit('annotate')"
    @format="emit('format')"
    @copy="emit('copy')"
    @cut="emit('cut')"
    @paste="emit('paste')"
    @delete="emit('delete')"
    @close="(restoreFocus) => emit('close', restoreFocus)"
  />
</template>
