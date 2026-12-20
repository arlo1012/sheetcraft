<script setup lang="ts">
import { defineAsyncComponent, onErrorCaptured, onScopeDispose, ref } from "vue";
import { Button } from "tdesign-vue-next/es/button";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { useAppI18n } from "../../shared/i18n";
import { loadWorkspaceView } from "../workspace-view-loader";
import type { Workbook } from "@sheetcraft/core/workbook";
import type { useWorkspaceLayout } from "../composables/useWorkspaceLayout";
import type { ScriptSelection } from "../../modules/automation/script-selection";
import type { MacroScope, MacroSelection } from "../../modules/automation/macro-scope";
import type { OpenPluginSelection } from "../selection-plugin-library";
import type {
  AssistantPurpose,
  AssistantSelection,
} from "../../modules/ai-assistant/assistant-selection";
import type { useOfficePaletteExtension } from "../../modules/office-palette/useOfficePaletteExtension";
import type { useProofreadingExtension } from "../../modules/text-proofreading/useProofreadingExtension";
import type { useTextReviewExtension } from "../../modules/review-tools/useTextReviewExtension";
import type { useLocalWorkbookDocuments } from "../../modules/workbook-persistence/useLocalWorkbookDocuments";

export type WorkspaceTool =
  | "extensions"
  | "collaboration"
  | "documents"
  | "assistant"
  | "automation";
const props = defineProps<{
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
  palette: ReturnType<typeof useOfficePaletteExtension>;
}>();
const emit = defineEmits<{ close: []; unavailable: []; history: [] }>();

const { t } = useAppI18n();
const waiting = ref(false);
const delay = setTimeout(() => (waiting.value = true), 250);
let disposed = false;

function ready() {
  clearTimeout(delay);
  waiting.value = false;
}
function load<T>(loader: () => Promise<T>) {
  return loadWorkspaceView(props.tool, loader).finally(ready);
}
onScopeDispose(() => {
  disposed = true;
  ready();
});

const WorkspaceExtensionDialog = defineAsyncComponent(() =>
  load(() => import("./WorkspaceExtensionDialog.vue")),
);
const AutomationDialog = defineAsyncComponent(() =>
  load(() => import("../../modules/automation/AutomationDialog.vue")),
);
const AssistantDialog = defineAsyncComponent(() =>
  load(() => import("../../modules/ai-assistant/AssistantDialog.vue")),
);
const CollaborationDialog = defineAsyncComponent(() =>
  load(() => import("../../modules/workbook-persistence/collaboration/CollaborationDialog.vue")),
);
const LocalWorkbookDocumentsDialog = defineAsyncComponent(() =>
  load(
    () => import("../../modules/workbook-persistence/components/LocalWorkbookDocumentsDialog.vue"),
  ),
);

// A disconnected or broken optional tool cannot leave the document inert.
onErrorCaptured(() => {
  if (!disposed) emit("unavailable");
  return false;
});
</script>

<template>
  <Dialog
    v-if="waiting"
    visible
    :header="t('extensions.loading')"
    width="min(360px, calc(100vw - 32px))"
    placement="center"
    @close="emit('close')"
  >
    <template #footer>
      <Button data-cancel-tool-load variant="base" theme="default" @click="emit('close')">
        {{ t("extensions.cancel") }}
      </Button>
    </template>
  </Dialog>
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
    :palette="palette"
    @close="emit('close')"
  />
  <CollaborationDialog
    v-if="tool === 'collaboration'"
    visible
    :workbook="workbook"
    @update:visible="!$event && emit('close')"
  />
</template>
