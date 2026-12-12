<script setup lang="ts">
import { computed, watchEffect, ref } from "vue";
import { Dialog } from "tdesign-vue-next/es/dialog";
import type { SheetAttachmentDrawing } from "@sheetcraft/core/sheet-drawings";
import { useAppI18n } from "../../../shared/i18n";
import WordAttachmentPreview from "./WordAttachmentPreview.vue";
import { isWordAttachment } from "../word-preview";
import { attachmentBlob } from "../../../shared/attachments/attachment-bytes";
import { attachmentText, ATTACHMENT_TEXT_PREVIEW_BYTES } from "../attachment-file";
const props = defineProps<{ drawing: SheetAttachmentDrawing }>();
const emit = defineEmits<{ download: []; close: [] }>();
const { t } = useAppI18n();
const text = computed(() => attachmentText(props.drawing.attachment));
const videoUrl = ref("");
watchEffect((onCleanup) => {
  const attachment = props.drawing.attachment;
  if (!["video/webm", "video/mp4"].includes(attachment.mimeType)) {
    videoUrl.value = "";
    return;
  }
  const url = URL.createObjectURL(attachmentBlob(attachment));
  videoUrl.value = url;
  onCleanup(() => URL.revokeObjectURL(url));
});
</script>
<template>
  <Dialog
    :visible="true"
    role="dialog"
    aria-modal="true"
    :aria-label="drawing.attachment.filename"
    :header="drawing.attachment.filename"
    width="min(680px, calc(100vw - 32px))"
    :confirm-btn="t('attachment.download')"
    :cancel-btn="t('picture.cancel')"
    @confirm="emit('download')"
    @close="emit('close')"
    ><div class="attachment-dialog">
      <p>{{ t("attachment.hint") }}</p>
      <video
        v-if="videoUrl"
        :src="videoUrl"
        :aria-label="drawing.attachment.filename"
        controls
        playsinline
      />
      <WordAttachmentPreview
        v-else-if="isWordAttachment(drawing.attachment)"
        :attachment="drawing.attachment"
      />
      <pre v-else-if="text !== undefined">{{ text }}</pre>
      <p v-else>
        {{ drawing.attachment.mimeType }} · {{ (drawing.attachment.size / 1024).toFixed(1) }} KB
      </p>
      <p v-if="text !== undefined && drawing.attachment.size > ATTACHMENT_TEXT_PREVIEW_BYTES">
        {{ t("attachment.previewTruncated") }}
      </p>
    </div></Dialog
  >
</template>
<style scoped lang="scss">
.attachment-dialog {
  p {
    margin: 0 0 12px;
    color: var(--sheetcraft-text-secondary);
  }
  video {
    width: 100%;
    max-height: 50dvh;
  }
  pre {
    max-height: 400px;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    padding: 12px;
    background: var(--sheetcraft-surface-secondary);
    font: 13px/1.5 monospace;
  }
}
</style>
