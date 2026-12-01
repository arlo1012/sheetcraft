<script setup lang="ts">
import type { FloatingReference } from "../../../shared/floating/useFloatingPanel";
import PictureContextMenuBase from "./PictureContextMenuBase.vue";

defineProps<{
  anchor: FloatingReference;
  readOnly: boolean;
  canUngroup: boolean;
  canConvert?: boolean;
  convertDisabled?: boolean;
  canSource?: boolean;
  sourceUnavailable?: boolean;
  sourceToolsDisabled?: boolean;
}>();

const emit = defineEmits<{
  replace: [];
  save: [];
  crop: [];
  annotate: [];
  preview: [];
  copy: [];
  cut: [];
  paste: [];
  delete: [];
  format: [];
  convertToCell: [];
  ungroup: [];
  close: [restoreFocus: boolean];
}>();
</script>

<template>
  <PictureContextMenuBase
    attr-kind="owned"
    :anchor="anchor"
    :read-only="readOnly"
    :can-ungroup="canUngroup"
    :can-convert="canConvert"
    :convert-disabled="convertDisabled"
    :can-source="canSource"
    :source-unavailable="sourceUnavailable"
    :source-tools-disabled="sourceToolsDisabled"
    show-separator
    @replace="emit('replace')"
    @save="emit('save')"
    @crop="emit('crop')"
    @annotate="emit('annotate')"
    @preview="emit('preview')"
    @copy="emit('copy')"
    @cut="emit('cut')"
    @paste="emit('paste')"
    @delete="emit('delete')"
    @format="emit('format')"
    @convert-to-cell="emit('convertToCell')"
    @ungroup="emit('ungroup')"
    @close="(restoreFocus) => emit('close', restoreFocus)"
  />
</template>
