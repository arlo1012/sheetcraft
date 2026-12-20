<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";
import { Button } from "tdesign-vue-next/es/button";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Input } from "tdesign-vue-next/es/input";
import type { Workbook } from "@sheetcraft/core/workbook";
import {
  downloadRecoverySnapshot,
  downloadWorkbookJson,
} from "../workbook-persistence/workbookJsonTransfer";
import CollaborationSheet from "./CollaborationSheet.vue";
import { listLocalReplicaIdentities, type LocalReplicaIdentity } from "./localReplicas";
import { useCollaborationMessages } from "./messages";
import { useCollaborationSession } from "./useCollaborationSession";

const props = defineProps<{ visible: boolean; workbook: Workbook }>();
const emit = defineEmits<{ "update:visible": [visible: boolean] }>();
const messages = useCollaborationMessages();
const url = ref("");
const token = ref("");
const documentId = ref("");
const hasDraft = ref(false);
const downloadFailed = ref(false);
const localLookupFailed = ref(false);
const localLookup = ref<{
  baseUrl: string;
  documentId: string;
  identities: LocalReplicaIdentity[];
}>();
const upgrade = shallowRef<(accept: boolean) => void>();
function resolveUpgrade(accept: boolean) {
  upgrade.value?.(accept);
  upgrade.value = undefined;
}
const session = useCollaborationSession({
  confirmUpgrade: () =>
    new Promise<boolean>((resolve) => {
      upgrade.value = resolve;
    }),
});
onScopeDispose(() => resolveUpgrade(false));
const {
  active,
  recovered,
  projection,
  state,
  connecting,
  recovering,
  localSaving,
  remoteStatus,
  issue,
  canEdit,
  conflictHistory,
  presence,
  recoveryKey,
} = session;
const location = computed(() => ({
  baseUrl: url.value.trim(),
  documentId: documentId.value.trim(),
}));
const configured = computed(() =>
  Boolean(location.value.baseUrl && token.value.trim() && location.value.documentId),
);
const lookup = computed(() =>
  localLookup.value?.baseUrl === location.value.baseUrl &&
  localLookup.value.documentId === location.value.documentId
    ? localLookup.value
    : undefined,
);
const displayed = computed(() => active.value ?? recovered.value);

async function connect(create: boolean): Promise<void> {
  if (!props.visible || !configured.value || connecting.value || recovering.value) return;
  downloadFailed.value = false;
  localLookupFailed.value = false;
  localLookup.value = undefined;
  const credentials = { ...location.value, token: token.value };
  if (await session.connect(credentials, create ? props.workbook : undefined)) token.value = "";
}

function findLocalCopies(): void {
  downloadFailed.value = false;
  localLookupFailed.value = false;
  try {
    localLookup.value = {
      ...location.value,
      identities: listLocalReplicaIdentities(location.value.baseUrl),
    };
  } catch {
    localLookup.value = undefined;
    localLookupFailed.value = true;
  }
}

async function recover(identity: LocalReplicaIdentity): Promise<void> {
  if (!props.visible || !lookup.value || connecting.value || recovering.value) return;
  token.value = "";
  downloadFailed.value = false;
  await session.recoverLocalCopy(lookup.value, identity);
}

function disconnect(): void {
  hasDraft.value = false;
  resolveUpgrade(false);
  session.disconnect();
  token.value = "";
  downloadFailed.value = false;
  localLookupFailed.value = false;
  localLookup.value = undefined;
}

function close(): void {
  if (hasDraft.value || localSaving.value || upgrade.value) return;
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

const editing = computed(() => hasDraft.value || localSaving.value);
watch(editing, (pending, _, onCleanup) => {
  if (!pending) return;
  const warn = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    event.returnValue = true;
  };
  window.addEventListener("beforeunload", warn);
  onCleanup(() => window.removeEventListener("beforeunload", warn));
});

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
    :close-on-esc-keydown="!upgrade && !displayed"
    :close-btn="!editing"
    width="min(1060px, calc(100vw - 32px))"
    placement="center"
    @close="close"
  >
    <div class="collaboration-dialog">
      <form v-if="!displayed" class="collaboration-dialog__form" @submit.prevent="connect(false)">
        <p>{{ messages.limits }}</p>
        <label
          >{{ messages.service
          }}<Input
            v-model="url"
            :aria-label="messages.service"
            :disabled="connecting || recovering"
            placeholder="http://127.0.0.1:7358"
        /></label>
        <label
          >{{ messages.token
          }}<Input
            v-model="token"
            type="password"
            :aria-label="messages.token"
            :disabled="connecting || recovering"
            autocomplete="off"
        /></label>
        <label
          >{{ messages.document
          }}<Input
            v-model="documentId"
            :aria-label="messages.document"
            :disabled="connecting || recovering"
        /></label>
        <p class="collaboration-dialog__secondary">{{ messages.tokenNote }}</p>
        <div class="collaboration-dialog__tools">
          <Button
            theme="primary"
            type="submit"
            :disabled="!configured || connecting || recovering"
            >{{ messages.open }}</Button
          >
          <Button
            variant="base"
            :disabled="!configured || connecting || recovering"
            @click="connect(true)"
            >{{ messages.create }}</Button
          >
          <Button
            type="button"
            variant="base"
            :disabled="!location.baseUrl || !location.documentId || connecting || recovering"
            @click="findLocalCopies"
            >{{ messages.findLocalCopies }}</Button
          >
          <Button variant="text" @click="close">{{ messages.close }}</Button>
          <span v-if="connecting" role="status">{{ messages.connecting }}</span>
        </div>
        <section v-if="lookup" class="collaboration-dialog__form">
          <p>{{ messages.chooseLocalIdentity }}</p>
          <p>
            {{ messages.service }} {{ lookup.baseUrl }} · {{ messages.document }}
            {{ lookup.documentId }}
          </p>
          <p v-if="!lookup.identities.length">{{ messages.noLocalIdentities }}</p>
          <div v-else class="collaboration-dialog__tools">
            <Button
              v-for="identity in lookup.identities"
              :key="JSON.stringify([identity.tenantId, identity.actorId])"
              type="button"
              variant="base"
              :disabled="connecting || recovering"
              @click="recover(identity)"
            >
              {{ messages.tenant }} {{ identity.tenantId }} · {{ messages.actor }}
              {{ identity.actorId }}
            </Button>
          </div>
          <span v-if="recovering" role="status">{{ messages.recovering }}</span>
        </section>
      </form>
      <template v-else>
        <div class="collaboration-dialog__tools">
          <strong>{{ displayed.key.documentId }}</strong>
          <span v-if="recovered"
            >{{ messages.tenant }} {{ recovered.tenantId }} · {{ messages.actor }}
            {{ recovered.actorId }}</span
          >
          <span v-else>{{ messages.person }} {{ displayed.actorId }}</span>
          <span v-if="!canEdit">{{ messages.blocked }}</span>
          <Button
            v-if="active"
            size="small"
            variant="base"
            :disabled="remoteStatus === 'paused'"
            @click="session.synchronize"
            >{{ messages.retry }}</Button
          >
          <Button
            size="small"
            theme="default"
            variant="base"
            :disabled="editing"
            @click="disconnect"
            >{{ recovered ? messages.returnToConnection : messages.disconnect }}</Button
          >
        </div>
        <div role="status" class="collaboration-dialog__tools collaboration-dialog__secondary">
          <span>{{ messages[localSaving ? "saving" : hasDraft ? "unsaved" : "saved"] }}</span>
          <span>{{ recovered ? messages.localOnly : messages[remoteStatus] }}</span>
          <span v-if="recovered">{{ messages.service }} {{ location.baseUrl }}</span>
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
          :actor-id="displayed.actorId"
          :journal="state"
          :conflicts="projection.conflicts"
          :resolved-conflicts="projection.resolvedConflicts"
          :archive="active ? conflictHistory : undefined"
          :can-copy-archive="
            conflictHistory.status === 'available' &&
            conflictHistory.result.baselineId === state.baseline.id
          "
          :presence="presence"
          :editable="canEdit"
          :saving="localSaving"
          :apply-edit="session.apply"
          :copy-archive-value="session.copyArchivedValue"
          @open-archive="session.loadConflictHistory"
          @close-archive="session.closeConflictHistory"
          @selection="session.select"
          @draft-change="hasDraft = $event"
        />
      </template>
      <p
        v-if="issue || downloadFailed || localLookupFailed"
        role="alert"
        class="collaboration-dialog__error"
      >
        {{
          messages[
            localLookupFailed
              ? "localLookupFailed"
              : downloadFailed
                ? "storage"
                : (issue ?? "storage")
          ]
        }}
      </p>
      <div v-if="recoveryKey && (displayed || issue)" class="collaboration-dialog__tools">
        <Button v-if="projection" variant="text" @click="downloadWorkbook">{{
          messages.recoverWorkbook
        }}</Button>
        <Button variant="text" @click="download">{{ messages.recover }}</Button>
      </div>
    </div>
  </Dialog>
  <Dialog
    v-if="upgrade"
    visible
    :header="messages.upgrade"
    :confirm-btn="messages.upgradeAction"
    :cancel-btn="messages.cancel"
    :close-on-overlay-click="false"
    @confirm="resolveUpgrade(true)"
    @close="resolveUpgrade(false)"
    @cancel="resolveUpgrade(false)"
  >
    {{ messages.upgradeDetail }}
  </Dialog>
</template>

<style scoped lang="scss">
.collaboration-dialog {
  max-height: min(78vh, 850px);
  grid-template-columns: minmax(0, 1fr);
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
