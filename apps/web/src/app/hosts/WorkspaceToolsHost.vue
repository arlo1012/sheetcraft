<script setup lang="ts">
import { defineAsyncComponent, onErrorCaptured } from "vue";
import type { Workbook } from "@sheetcraft/core/workbook";
import type { useProofreadingExtension } from "../../modules/text-proofreading/useProofreadingExtension";
import type { useTextReviewExtension } from "../../modules/review-tools/useTextReviewExtension";

export type WorkspaceTool = "extensions" | "collaboration";
defineProps<{
  tool: WorkspaceTool;
  workbook: Workbook;
  review: ReturnType<typeof useTextReviewExtension>;
  proof: ReturnType<typeof useProofreadingExtension>;
}>();
const emit = defineEmits<{ close: []; unavailable: [] }>();

const WorkspaceExtensionDialog = defineAsyncComponent(
  () => import("./WorkspaceExtensionDialog.vue"),
);
const CollaborationDialog = defineAsyncComponent(
  () => import("../../modules/workbook-persistence/collaboration/CollaborationDialog.vue"),
);

// A disconnected or broken optional tool cannot leave the document inert.
onErrorCaptured(() => {
  emit("unavailable");
  return false;
});
</script>

<template>
  <WorkspaceExtensionDialog
    v-if="tool === 'extensions'"
    :review="review"
    :proof="proof"
    @close="emit('close')"
  />
  <CollaborationDialog
    v-if="tool === 'collaboration'"
    visible
    :workbook="workbook"
    @update:visible="!$event && emit('close')"
  />
</template>
