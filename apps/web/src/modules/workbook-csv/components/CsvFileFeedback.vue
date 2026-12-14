<script setup lang="ts">
import { computed } from "vue";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { useAppI18n, type MessageKey, type MessageParams } from "../../../shared/i18n";
import type { CsvFeedback } from "../useWorkbookCsvActions";

const props = defineProps<{
  busy: boolean;
  feedback?: CsvFeedback;
}>();
const emit = defineEmits<{ dismiss: [] }>();
const { t } = useAppI18n();

function tr(key: string, params?: MessageParams): string {
  return t(key as unknown as MessageKey, params);
}

const dialogContent = computed(() => {
  if (!props.feedback?.error) return undefined;
  return {
    header: tr(
      props.feedback.key === "csv.feedback.importedUnsaved"
        ? "csv.feedback.importedUnsavedTitle"
        : "csv.feedback.errorTitle",
    ),
    description: tr(props.feedback.key),
  };
});

function close(): void {
  if (props.busy) return;
  emit("dismiss");
}
</script>

<template>
  <Dialog
    v-if="dialogContent"
    :visible="true"
    attach="body"
    role="dialog"
    aria-modal="true"
    :header="dialogContent.header"
    :footer="false"
    :close-btn="!busy"
    :close-on-esc-keydown="!busy"
    :close-on-overlay-click="false"
    :confirm-on-enter="false"
    width="min(440px, calc(100vw - 32px))"
    placement="center"
    theme="danger"
    @close="close"
  >
    <p class="csv-file-feedback__description" data-csv-error>
      {{ dialogContent.description }}
    </p>
  </Dialog>
</template>

<style scoped lang="scss">
.csv-file-feedback {
  &__description {
    margin: 0;
  }
}
</style>
