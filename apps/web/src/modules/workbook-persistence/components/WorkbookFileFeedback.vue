<script setup lang="ts">
import { Dialog } from "tdesign-vue-next/es/dialog";
import { computed } from "vue";
import { useAppI18n } from "../../../shared/i18n";
import type { HistoryErrorKey, WorkbookFileConfirmation } from "../useWorkbookFileActions";
import type { WorkbookHistoryEntry } from "../workbookStore";
import WorkbookHistoryDialog from "./WorkbookHistoryDialog.vue";

const props = defineProps<{
  confirmation?: WorkbookFileConfirmation;
  busy: boolean;
  versions?: readonly WorkbookHistoryEntry[];
  historyError?: HistoryErrorKey;
}>();
const emit = defineEmits<{ confirm: [versionId?: string]; cancel: [] }>();
const { t } = useAppI18n();
const messages = {
  import: {
    title: "persistence.importTitle",
    description: "persistence.importDescription",
    confirm: "persistence.importConfirm",
  },
  reload: {
    title: "persistence.reloadTitle",
    description: "persistence.reloadDescription",
    confirm: "persistence.reloadConfirm",
  },
  reset: {
    title: "persistence.resetTitle",
    description: "persistence.resetDescription",
    confirm: "persistence.resetConfirm",
  },
} as const;
const labels = computed(
  () =>
    messages[
      props.confirmation && props.confirmation !== "history" ? props.confirmation : "reload"
    ],
);
function confirmVersion(versionId: string): void {
  emit("confirm", versionId);
}

function cancel(): void {
  emit("cancel");
}
</script>

<template>
  <WorkbookHistoryDialog
    v-if="confirmation === 'history'"
    :versions="versions ?? []"
    :busy="busy"
    :error="historyError"
    :restore-version="confirmVersion"
    :cancel="cancel"
  />
  <Dialog
    v-else-if="confirmation !== undefined"
    visible
    :header="t(labels.title)"
    :body="t(labels.description)"
    :confirm-btn="{
      content: t(labels.confirm),
      theme: confirmation === 'reset' ? 'danger' : 'primary',
    }"
    :cancel-btn="{ content: t('persistence.cancel'), disabled: busy }"
    :confirm-loading="busy"
    :close-btn="false"
    :close-on-esc-keydown="!busy"
    :close-on-overlay-click="false"
    :confirm-on-enter="false"
    width="min(440px, calc(100vw - 32px))"
    placement="center"
    theme="warning"
    @confirm="emit('confirm')"
    @close="cancel"
  />
</template>
