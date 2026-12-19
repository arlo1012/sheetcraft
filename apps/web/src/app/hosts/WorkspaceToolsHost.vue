<script setup lang="ts">
import { defineAsyncComponent, onErrorCaptured } from "vue";
import type { Workbook } from "@sheetcraft/core/workbook";
import type { useWorkspaceLayout } from "../composables/useWorkspaceLayout";
import type { ScriptSelection } from "../../modules/automation/script-selection";
import type { MacroScope, MacroSelection } from "../../modules/automation/macro-scope";
import type { OpenPluginSelection } from "../selection-plugin-library";
import type {
  AssistantPurpose,
  AssistantSelection,
} from "../../modules/ai-assistant/assistant-selection";
import type { useProofreadingExtension } from "../../modules/text-proofreading/useProofreadingExtension";
import type { useTextReviewExtension } from "../../modules/review-tools/useTextReviewExtension";
import type { useLocalWorkbookDocuments } from "../../modules/workbook-persistence/useLocalWorkbookDocuments";

export type WorkspaceTool =
  | "extensions"
  | "collaboration"
  | "documents"
  | "assistant"
  | "automation";
defineProps<{
  tool: WorkspaceTool;
  layout: ReturnType<typeof useWorkspaceLayout>;
  openScriptSelection: () => ScriptSelection;
  openMacroSelection: (scope: MacroScope) => MacroSelection;
  openPluginSelection: OpenPluginSelection;
  openAssistantSelection: (purpose: AssistantPurpose) => AssistantSelection;
  workbook: Workbook;
  documents: Parameters<typeof useLocalWorkbookDocuments>[0];
  review: ReturnType<typeof useTextReviewExtension>;
  proof: ReturnType<typeof useProofreadingExtension>;
}>();
const emit = defineEmits<{ close: []; unavailable: []; history: [] }>();

const WorkspaceExtensionDialog = defineAsyncComponent(
  () => import("./WorkspaceExtensionDialog.vue"),
);
const AutomationDialog = defineAsyncComponent(
  () => import("../../modules/automation/AutomationDialog.vue"),
);
const AssistantDialog = defineAsyncComponent(
  () => import("../../modules/ai-assistant/AssistantDialog.vue"),
);
const CollaborationDialog = defineAsyncComponent(
  () => import("../../modules/workbook-persistence/collaboration/CollaborationDialog.vue"),
);
const LocalWorkbookDocumentsDialog = defineAsyncComponent(
  () => import("../../modules/workbook-persistence/components/LocalWorkbookDocumentsDialog.vue"),
);

// A disconnected or broken optional tool cannot leave the document inert.
onErrorCaptured(() => {
  emit("unavailable");
  return false;
});
</script>

<template>
  <AutomationDialog
    v-if="tool === 'automation'"
    :open-selection="openScriptSelection"
    :open-macro-selection="openMacroSelection"
    @close="emit('close')"
  />
  <AssistantDialog
    v-if="tool === 'assistant'"
    visible
    :open-selection="openAssistantSelection"
    @update:visible="!$event && emit('close')"
  />
  <LocalWorkbookDocumentsDialog
    v-if="tool === 'documents'"
    :options="documents"
    @close="emit('close')"
    @history="emit('history')"
  />
  <WorkspaceExtensionDialog
    v-if="tool === 'extensions'"
    :layout="layout"
    :open-plugin-selection="openPluginSelection"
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
