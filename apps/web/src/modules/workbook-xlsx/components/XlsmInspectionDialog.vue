<script setup lang="ts">
import { onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { Button } from "tdesign-vue-next/es/button";
import { Dialog } from "tdesign-vue-next/es/dialog";
import type { XlsmInspection } from "@sheetcraft/xlsx-io";
import DialogFooter from "../../../shared/dialog/DialogFooter.vue";
import { downloadBlob } from "../../../shared/files/download";
import { XlsxWorkerTimeoutError } from "../workbookXlsxWorker";
import { inspectXlsmFile, XlsmFileTooLargeError } from "../xlsm-inspection";
import { useXlsmInspectionMessages } from "../xlsm-inspection-messages";

const props = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ "update:visible": [visible: boolean] }>();
const messages = useXlsmInspectionMessages();
const input = ref<HTMLInputElement>();
const original = shallowRef<File>();
const inspection = shallowRef<XlsmInspection>();
const failure = ref<"failed" | "tooLarge" | "timedOut">();
const busy = ref(false);
let controller: AbortController | undefined;

function reset(): void {
  controller?.abort();
  controller = undefined;
  original.value = undefined;
  inspection.value = undefined;
  failure.value = undefined;
  busy.value = false;
}

function close(): void {
  reset();
  emit("update:visible", false);
}

async function selectFile(event: Event): Promise<void> {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  target.value = "";
  if (!file || !props.visible) return;
  reset();
  const request = new AbortController();
  controller = request;
  original.value = file;
  busy.value = true;
  try {
    const result = await inspectXlsmFile(file, request.signal);
    if (controller === request) inspection.value = result;
  } catch (error) {
    if (controller === request) {
      if (error instanceof XlsmFileTooLargeError) failure.value = "tooLarge";
      else if (error instanceof XlsxWorkerTimeoutError) failure.value = "timedOut";
      else failure.value = "failed";
    }
  } finally {
    if (controller === request) {
      controller = undefined;
      busy.value = false;
    }
  }
}

function downloadOriginal(): void {
  const file = original.value;
  if (file && !busy.value) downloadBlob(file, file.name);
}

watch(
  () => props.visible,
  (visible) => {
    if (!visible) reset();
  },
  { flush: "sync" },
);
onBeforeUnmount(reset);
</script>

<template>
  <Dialog
    :visible="visible"
    :header="messages.title"
    :close-on-overlay-click="false"
    attach="body"
    width="min(480px, calc(100vw - 32px))"
    @close="close"
  >
    <div class="xlsm-inspection">
      <p>{{ messages.description }}</p>
      <div>
        <input
          ref="input"
          name="workbook-inspect-xlsm"
          type="file"
          accept=".xlsm,application/vnd.ms-excel.sheet.macroEnabled.12"
          hidden
          :aria-label="messages.select"
          data-xlsm-file-input
          @change="selectFile"
        />
        <Button variant="base" :disabled="busy" @click="input?.click()">{{
          messages.select
        }}</Button>
      </div>
      <p v-if="original" class="xlsm-inspection__file">{{ original.name }}</p>
      <template v-if="inspection">
        <dl class="xlsm-inspection__details">
          <dt>{{ messages.project }}</dt>
          <dd>{{ messages.projects[inspection.macroProject] }}</dd>
          <dt>{{ messages.signature }}</dt>
          <dd>{{ messages.signatures[inspection.signaturePart] }}</dd>
          <dt>{{ messages.macroSheets }}</dt>
          <dd>{{ inspection.macroSheetCount }}</dd>
        </dl>
        <div class="xlsm-inspection__sheets">
          <h3>{{ messages.sheets }}</h3>
          <ul>
            <li v-for="(sheet, index) in inspection.worksheets" :key="index">
              <span>{{ sheet.name }}</span
              ><span>{{ messages.visibility[sheet.visibility] }}</span>
            </li>
          </ul>
        </div>
      </template>
    </div>
    <template #footer>
      <DialogFooter
        :status="failure ? messages[failure] : busy ? messages.loading : undefined"
        :theme="failure ? 'error' : 'info'"
      >
        <Button variant="base" @click="close">{{ messages.close }}</Button>
        <Button v-if="original && !busy" theme="primary" @click="downloadOriginal">{{
          messages.download
        }}</Button>
      </DialogFooter>
    </template>
  </Dialog>
</template>

<style scoped lang="scss">
.xlsm-inspection {
  display: grid;
  gap: 12px;

  p,
  h3,
  dl,
  dd {
    margin: 0;
  }

  &__file {
    overflow-wrap: anywhere;
    font-weight: 600;
  }

  &__details {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    gap: 6px 12px;
  }

  &__sheets {
    h3 {
      font-size: var(--sheetcraft-font-size-title-small);
    }

    ul {
      display: grid;
      gap: 6px;
      max-height: min(200px, 30vh);
      margin: 6px 0 0;
      padding: 0;
      overflow: auto;
      list-style: none;
    }

    li {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 12px;
      overflow-wrap: anywhere;
    }
  }
}
</style>
