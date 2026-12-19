<script setup lang="ts">
import { ref } from "vue";
import { Button } from "tdesign-vue-next/es/button";
import { formatFormulaAddress } from "@sheetcraft/core/formula";
import type { ArchivedConflict, ArchivedConflictCandidate } from "../collaborationTransport";
import type { ConflictHistoryView } from "./useCollaborationSession";
import { useCollaborationMessages } from "./messages";

defineProps<{
  view: Exclude<ConflictHistoryView, { status: "hidden" }>;
  canCopy: boolean;
}>();
const emit = defineEmits<{ copy: [candidate: ArchivedConflictCandidate]; retry: [] }>();
const messages = useCollaborationMessages();
const copyError = ref(false);

const notices = {
  hidden: "archiveFailed",
  loading: "archiveLoading",
  unsupported: "archiveUnsupported",
  failed: "archiveFailed",
  offline: "archiveOffline",
  denied: "archiveDenied",
} as const;

async function copyFormula(source: string) {
  copyError.value = false;
  try {
    await navigator.clipboard.writeText(source);
  } catch {
    copyError.value = true;
  }
}

function sourceAddress(record: ArchivedConflict): string {
  if (!record.address) return messages.value.unavailableSourceRow;
  const address = formatFormulaAddress(record.address);
  return record.sourceDeleted ? `${messages.value.deletedSourceRow} ${address}` : address;
}
</script>

<template>
  <section class="conflict-archive">
    <h3>{{ messages.archivedConflicts }}</h3>
    <template v-if="view.status === 'available'">
      <p v-if="view.result.records.length === 0">{{ messages.archiveEmpty }}</p>
      <div v-for="record in view.result.records" :key="record.id" class="conflict-archive">
        <strong>
          {{ record.sheetName }} · {{ sourceAddress(record) }} · {{ messages.archiveRevision }}
          {{ record.archivedRevision }}
        </strong>
        <div
          v-for="candidate in record.candidates"
          :key="candidate.id"
          class="conflict-archive__candidate"
        >
          <span>{{ candidate.actorId }} · {{ candidate.replicaId }}</span>
          <template v-if="candidate.value.kind === 'formula'">
            <code>{{ candidate.value.source }}</code>
            <Button variant="text" @click="copyFormula(candidate.value.source)">{{
              messages.copyArchivedFormula
            }}</Button>
          </template>
          <template v-else>
            <span>{{
              candidate.value.kind === "blank" ? messages.blank : String(candidate.value.value)
            }}</span>
            <Button v-if="canCopy" variant="text" @click="emit('copy', candidate)">{{
              messages.restore
            }}</Button>
          </template>
        </div>
      </div>
      <p v-if="copyError" role="alert">{{ messages.archiveClipboardFailed }}</p>
    </template>
    <template v-else>
      <p role="status">{{ messages[notices[view.status]] }}</p>
      <Button
        v-if="view.status === 'failed' || view.status === 'offline'"
        variant="base"
        @click="emit('retry')"
        >{{ messages.retryArchive }}</Button
      >
    </template>
  </section>
</template>

<style scoped lang="scss">
.conflict-archive {
  display: grid;
  gap: 8px;
}
.conflict-archive__candidate {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
  overflow-wrap: anywhere;
}
</style>
