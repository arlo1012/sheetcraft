<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button } from "tdesign-vue-next/es/button";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Input } from "tdesign-vue-next/es/input";
import type { Workbook } from "@sheetcraft/core/workbook";
import { downloadRecoverySnapshot, downloadWorkbookJson } from "../workbookJsonTransfer";
import CollaborationSheet from "./CollaborationSheet.vue";
import { useCollaborationMessages } from "./messages";
import { useCollaborationSession } from "./useCollaborationSession";

const props = defineProps<{ visible: boolean; workbook: Workbook }>();
const emit = defineEmits<{ "update:visible": [visible: boolean] }>();
const messages = useCollaborationMessages();
const url = ref("");
const token = ref("");
const documentId = ref("");
const downloadFailed = ref(false);
const session = useCollaborationSession();
const {
  active,
  projection,
  state,
  connecting,
  localSaving,
  remoteStatus,
  issue,
  canEdit,
  presence,
  recoveryKey,
} = session;
const configured = computed(() =>
  Boolean(url.value.trim() && token.value.trim() && documentId.value.trim()),
);

async function connect(create: boolean): Promise<void> {
  if (!props.visible || !configured.value || connecting.value) return;
  downloadFailed.value = false;
  const credentials = { baseUrl: url.value, token: token.value, documentId: documentId.value };
  if (await session.connect(credentials, create ? props.workbook : undefined)) token.value = "";
}

function disconnect(): void {
  session.disconnect();
  token.value = "";
  downloadFailed.value = false;
}

function close(): void {
  disconnect();
  emit("update:visible", false);
}

async function download(): Promise<void> {
  downloadFailed.value = false;
  try {
    const original = await session.readRecovery();
    if (original === undefined) throw new Error("Recovery record unavailable.");
    downloadRecoverySnapshot(original);
  } catch {
    downloadFailed.value = true;
  }
}

function downloadWorkbook(): void {
  downloadFailed.value = false;
  try {
    if (projection.value) downloadWorkbookJson(projection.value.workbook);
  } catch {
    downloadFailed.value = true;
  }
}

watch(
  () => props.visible,
  (visible) => {
    if (!visible) disconnect();
  },
  { flush: "sync" },
);
</script>

<template>
  <Dialog
    :visible="visible"
    :header="messages.title"
    :footer="false"
    :close-on-overlay-click="false"
    :close-on-esc-keydown="true"
    width="min(880px, calc(100vw - 32px))"
    placement="center"
    @close="close"
  >
    <div class="collaboration-dialog">
      <form v-if="!active" class="collaboration-dialog__form" @submit.prevent="connect(false)">
        <p>{{ messages.limits }}</p>
        <label
          >{{ messages.service
          }}<Input
            v-model="url"
            :aria-label="messages.service"
            :disabled="connecting"
            placeholder="http://127.0.0.1:7358"
        /></label>
        <label
          >{{ messages.token
          }}<Input
            v-model="token"
            type="password"
            :aria-label="messages.token"
            :disabled="connecting"
            autocomplete="off"
        /></label>
        <label
          >{{ messages.document
          }}<Input v-model="documentId" :aria-label="messages.document" :disabled="connecting"
        /></label>
        <p class="collaboration-dialog__secondary">{{ messages.tokenNote }}</p>
        <div class="collaboration-dialog__tools">
          <Button theme="primary" type="submit" :disabled="!configured || connecting">{{
            messages.open
          }}</Button>
          <Button variant="base" :disabled="!configured || connecting" @click="connect(true)">{{
            messages.create
          }}</Button>
          <Button variant="text" @click="close">{{ messages.close }}</Button>
          <span v-if="connecting" role="status">{{ messages.connecting }}</span>
        </div>
      </form>
      <template v-else>
        <div class="collaboration-dialog__tools">
          <strong>{{ active.key.documentId }}</strong>
          <span>{{ messages.person }} {{ active.actorId }}</span>
          <span v-if="!canEdit">{{ messages.blocked }}</span>
          <Button
            size="small"
            variant="base"
            :disabled="remoteStatus === 'paused'"
            @click="session.synchronize"
            >{{ messages.retry }}</Button
          >
          <Button size="small" variant="base" @click="disconnect">{{ messages.disconnect }}</Button>
        </div>
        <div role="status" class="collaboration-dialog__tools collaboration-dialog__secondary">
          <span>{{ messages[localSaving ? "saving" : "saved"] }}</span>
          <span>{{ messages[remoteStatus] }}</span>
          <span v-if="state?.pendingOperationIds.length"
            >{{ messages.pending }} {{ state.pendingOperationIds.length }}</span
          >
          <span v-if="projection?.pendingOperationIds.length">{{
            messages.waitingDependencies
          }}</span>
        </div>
        <CollaborationSheet
          v-if="projection && state"
          :workbook="projection.workbook"
          :actor-id="active.actorId"
          :operations="state.operations"
          :conflicts="projection.conflicts"
          :presence="presence"
          :editable="canEdit"
          :saving="localSaving"
          :apply-edit="session.apply"
          @selection="session.select"
        />
      </template>
      <p v-if="issue || downloadFailed" role="alert" class="collaboration-dialog__error">
        {{ messages[downloadFailed ? "storage" : (issue ?? "storage")] }}
      </p>
      <div v-if="recoveryKey && (active || issue)" class="collaboration-dialog__tools">
        <Button v-if="projection" variant="text" @click="downloadWorkbook">{{
          messages.recoverWorkbook
        }}</Button>
        <Button variant="text" @click="download">{{ messages.recover }}</Button>
      </div>
    </div>
  </Dialog>
</template>

<style scoped lang="scss">
.collaboration-dialog {
  max-height: min(75vh, 740px);
  overflow: auto;
  display: grid;
  gap: 12px;
}
.collaboration-dialog p {
  margin: 0;
}
.collaboration-dialog__form {
  display: grid;
  gap: 12px;
  max-width: 620px;
}
.collaboration-dialog__form label {
  display: grid;
  gap: 4px;
}
.collaboration-dialog__tools {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}
.collaboration-dialog__secondary {
  color: var(--sheetcraft-text-secondary);
}
.collaboration-dialog__error {
  color: var(--sheetcraft-status-error);
}
</style>
