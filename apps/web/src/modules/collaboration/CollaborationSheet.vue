<script setup lang="ts">
import { computed, ref } from "vue";
import { Button } from "tdesign-vue-next/es/button";
import { Input } from "tdesign-vue-next/es/input";
import { Select } from "tdesign-vue-next/es/select";
import { formatFormulaAddress } from "@sheetcraft/core/formula";
import { getCellThreadedComments, type CellAddress } from "@sheetcraft/core/workbook";
import SheetGrid from "../sheet-grid/components/SheetGrid.vue";
import type { GridPasteResult } from "../sheet-grid/useGridClipboard";
import type { GridFillResult } from "../sheet-grid/auto-fill-contracts";
import { useCollaborationGrid, type CollaborationGridProps } from "./useCollaborationGrid";
import type {
  CollaborationConflict,
  CollaborationConflictCandidate,
  CollaborationConflictLocation,
  CollaborationResolvedConflict,
} from "@sheetcraft/core/collaboration";
import type { ArchivedConflictCandidate, CollaborationPresence } from "./collaborationTransport";
import CollaborationConflictArchive from "./CollaborationConflictArchive.vue";
import { useCollaborationMessages } from "./messages";
import type { ConflictHistoryView } from "./useCollaborationSession";

const props = defineProps<
  CollaborationGridProps & {
    conflicts: readonly CollaborationConflict[];
    resolvedConflicts?: readonly CollaborationResolvedConflict[];
    archive?: ConflictHistoryView;
    canCopyArchive?: boolean;
    copyArchiveValue?: (
      candidate: ArchivedConflictCandidate,
      sheetId: string,
      address: CellAddress,
    ) => Promise<boolean>;
    presence: readonly CollaborationPresence[];
  }
>();
const emit = defineEmits<{
  selection: [selection: CollaborationPresence["selection"]];
  draftChange: [active: boolean];
  openArchive: [];
  closeArchive: [];
}>();
const messages = useCollaborationMessages();
const {
  sheet,
  sheetId,
  sheetItems,
  selected,
  addressText,
  view,
  evaluator,
  display,
  barValue,
  changeValue,
  editing,
  hasDraft,
  newer,
  session,
  reply,
  parentId,
  sendReply,
  unsupported,
  canWrite,
  reject,
  save,
  discard,
  onViewChange,
  selectCell,
  jump,
  undo,
  actions,
  apply,
} = useCollaborationGrid(
  props,
  (selection) => emit("selection", selection),
  (active) => emit("draftChange", active),
);
const showResolved = ref(false);
const comments = computed(() => getCellThreadedComments(sheet.value, selected.value) ?? []);
const roots = computed(() => comments.value.filter((comment) => !comment.parentId));
function rejectPaste(): GridPasteResult {
  reject();
  return { ok: false, reason: "pasteRejected" };
}
function rejectFill(): GridFillResult {
  reject();
  return { ok: false, reason: "unsupportedContent" };
}
function handleShortcut(event: KeyboardEvent) {
  if (event.key === "Escape" && !event.isComposing && session.state.surface === "formula-bar") {
    discard();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "s") {
    event.preventDefault();
    if (!event.repeat && !event.isComposing) save();
  }
}

function displayValue({ content }: CollaborationConflictCandidate): string {
  if (content?.kind === "formula") return content.formula.source;
  if (content?.kind === "literal") return String(content.value);
  return messages.value.blank;
}

function conflictSource(source: string, location?: CollaborationConflictLocation): string {
  const name = props.workbook.sheets.get(source)?.name ?? source;
  if (!location) return `${name} · ${messages.value.unavailableSourceRow}`;
  const label = formatFormulaAddress(location.address);
  return `${name} · ${location.deleted ? `${messages.value.deletedSourceRow} ${label}` : label}`;
}

const conflictSections = computed(() => {
  const current = props.conflicts.map((conflict) => {
    const currentCell = conflict.kind === "concurrent-writes";
    const target = currentCell ? conflict.target : conflict.candidate.target;
    return {
      key: currentCell ? conflict.visibleOperationId : conflict.candidate.id,
      source: conflictSource(target.sheetId, conflict.location),
      candidates: currentCell ? conflict.candidates : [conflict.candidate],
      originalAvailable: currentCell,
    };
  });
  const resolved = showResolved.value
    ? (props.resolvedConflicts ?? []).map((conflict) => ({
        key: JSON.stringify([
          conflict.target.sheetId,
          conflict.target.row.operationId,
          conflict.target.row.offset,
          conflict.target.column,
        ]),
        source: conflictSource(conflict.target.sheetId, conflict.location),
        candidates: conflict.candidates,
        originalAvailable: conflict.location?.deleted === false,
      }))
    : [];
  return [
    { kind: "conflict" as const, entries: current },
    { kind: "resolvedConflicts" as const, entries: resolved },
  ].filter(({ entries }) => entries.length);
});

function copyArchivedValue(candidate: ArchivedConflictCandidate): void {
  if (!props.canCopyArchive || !props.editable || props.saving || hasDraft.value) return;
  if (!canWrite(selected.value)) {
    reject();
    return;
  }
  void props.copyArchiveValue?.(candidate, sheetId.value, selected.value);
}
</script>

<template>
  <div class="collaboration-sheet" :data-cell-edit-session="session.id" @keydown="handleShortcut">
    <div class="collaboration-sheet__tools">
      <Select
        class="collaboration-sheet__field"
        :value="sheetId"
        :options="sheetItems"
        :disabled="hasDraft || saving"
        :aria-label="messages.sheet"
        @change="(value) => selectCell({ row: 0, column: 0 }, String(value))"
      />
      <Input
        class="collaboration-sheet__field"
        v-model="addressText"
        data-collaboration-address
        :aria-label="messages.cell"
        :disabled="hasDraft || saving"
        @enter="jump"
      />
      <Button theme="default" variant="base" :disabled="hasDraft || saving" @click="jump">{{
        messages.go
      }}</Button>
      <output
        class="collaboration-sheet__output"
        :data-collaboration-cell="formatFormulaAddress(selected)"
        :title="display"
      >
        {{ formatFormulaAddress(selected) }} {{ display || messages.blank }}
      </output>
    </div>
    <div v-if="editable || hasDraft" class="collaboration-sheet__tools">
      <Input
        class="collaboration-sheet__field"
        data-collaboration-input
        :value="barValue"
        :label="messages.value"
        :disabled="saving || !!reply"
        :readonly="!editable"
        @change="(value) => changeValue(String(value))"
        @enter="save"
      />
      <Button v-if="editable" theme="primary" :disabled="!editing || saving" @click="save">
        {{ messages.write }}
      </Button>
      <Button
        v-if="hasDraft"
        variant="base"
        theme="default"
        :disabled="saving"
        @pointerdown.prevent
        @click="discard"
      >
        {{ messages.discard }}
      </Button>
      <Button
        v-else-if="editable"
        variant="base"
        theme="default"
        :disabled="saving"
        @click="apply({ kind: 'write-cell', sheetId, address: selected, value: null })"
        >{{ messages.clear }}</Button
      >
    </div>
    <div
      class="collaboration-sheet__grid"
      :inert="!!reply || (editing && (session.state.surface === 'formula-bar' || !editable))"
    >
      <SheetGrid
        ref="grid"
        :actions="actions"
        :sheet="sheet"
        :workbook="view.workbook"
        :workbook-revision="view.journal.revision"
        :structure-revision="view.journal.revision"
        :theme="view.workbook.theme"
        :date-system="view.workbook.dateSystem"
        :evaluator="evaluator"
        :edit-session="session"
        :read-only="!!sheet.properties.protected || (!editable && !editing)"
        :apply-paste="rejectPaste"
        :apply-fill="rejectFill"
        @view-state-change="onViewChange"
        @new-comment="reject"
        @reply-comment="reject"
        @toggle-comment-resolved="reject"
        @delete-comment="reject"
      />
    </div>
    <div v-if="unsupported" role="alert">{{ messages.unsupportedAction }}</div>
    <div v-if="newer" role="status">{{ messages.newer }}</div>
    <div v-if="presence.length" class="collaboration-sheet__tools">
      <span>{{ messages.otherEditors }}</span>
      <Button
        v-for="{ actorId: peer, replicaId, selection } in presence"
        :key="JSON.stringify([peer, replicaId])"
        size="small"
        variant="text"
        data-collaboration-peer
        :disabled="saving || hasDraft"
        @click="selectCell(selection, selection.sheetId)"
      >
        {{ peer }} · {{ workbook.sheets.get(selection.sheetId)?.name }} ·
        {{ formatFormulaAddress(selection) }}
      </Button>
    </div>
    <div v-if="editable" class="collaboration-sheet__tools">
      <Button
        variant="base"
        theme="default"
        :disabled="saving || hasDraft"
        @click="apply({ kind: 'insert-rows', sheetId, index: selected.row, count: 1 })"
        >{{ messages.insert }}</Button
      >
      <Button
        variant="base"
        theme="danger"
        :disabled="saving || hasDraft"
        @click="apply({ kind: 'delete-rows', sheetId, index: selected.row, count: 1 })"
        >{{ messages.delete }}</Button
      >
      <Button
        v-if="undo"
        variant="text"
        :disabled="saving || hasDraft"
        @click="actions.workbook.undo"
        >{{ messages.undo }}</Button
      >
    </div>
    <section v-if="comments.length" class="collaboration-sheet__section">
      <h3>{{ messages.comments }}</h3>
      <ul>
        <li v-for="comment in comments" :key="comment.id">
          {{
            workbook.persons?.find(({ id }) => id === comment.personId)?.displayName ??
            comment.personId
          }}
          · {{ comment.text }}
        </li>
      </ul>
      <div v-if="editable || reply" class="collaboration-sheet__tools">
        <Select
          class="collaboration-sheet__field"
          v-model="parentId"
          :disabled="editing || saving || !editable"
          :placeholder="messages.thread"
          :aria-label="messages.thread"
          :options="roots.map(({ id, text }) => ({ value: id, label: text }))"
        />
        <Input
          class="collaboration-sheet__field"
          v-model="reply"
          :disabled="editing || saving"
          :readonly="!editable"
          :aria-label="messages.reply"
          @enter="sendReply"
        />
        <Button
          variant="base"
          :disabled="!editable || !parentId || !reply.trim() || saving || editing"
          @click="sendReply"
          >{{ messages.reply }}</Button
        >
      </div>
    </section>
    <Button
      v-if="resolvedConflicts?.length"
      variant="text"
      :aria-expanded="showResolved"
      @click="showResolved = !showResolved"
      >{{ showResolved ? messages.hideResolved : messages.showResolved }}</Button
    >
    <section
      v-for="section in conflictSections"
      :key="section.kind"
      class="collaboration-sheet__section"
    >
      <h3>{{ messages[section.kind] }}</h3>
      <div
        v-for="conflict in section.entries"
        :key="conflict.key"
        class="collaboration-sheet__section"
      >
        <strong>{{ conflict.source }}</strong>
        <div
          v-for="candidate in conflict.candidates"
          :key="candidate.id"
          class="collaboration-sheet__tools"
        >
          <span
            >{{ candidate.actorId }} · {{ candidate.replicaId }} ·
            {{ displayValue(candidate) }}</span
          >
          <Button
            v-if="editable && conflict.originalAvailable"
            variant="text"
            :disabled="saving || hasDraft"
            @click="apply({ kind: 'restore-original', sourceOperationId: candidate.id })"
            >{{ messages.restoreOriginal }}</Button
          >
          <Button
            v-if="editable"
            variant="text"
            :disabled="
              saving ||
              hasDraft ||
              (candidate.value.kind === 'aggregate' && candidate.target.sheetId !== sheetId)
            "
            @click="
              apply({
                kind: 'restore-write',
                sheetId,
                address: selected,
                sourceOperationId: candidate.id,
              })
            "
            >{{ messages.restore }}</Button
          >
        </div>
      </div>
    </section>
    <Button
      v-if="archive"
      variant="text"
      :aria-expanded="archive.status !== 'hidden'"
      @click="archive.status === 'hidden' ? emit('openArchive') : emit('closeArchive')"
      >{{ archive.status === "hidden" ? messages.showArchive : messages.hideArchive }}</Button
    >
    <CollaborationConflictArchive
      v-if="archive && archive.status !== 'hidden'"
      :view="archive"
      :can-copy="Boolean(canCopyArchive && editable && !saving && !hasDraft)"
      @copy="copyArchivedValue"
      @retry="emit('openArchive')"
    />
  </div>
</template>

<style scoped lang="scss">
.collaboration-sheet {
  display: grid;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
.collaboration-sheet__tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.collaboration-sheet__field {
  width: auto;
  min-width: 100px;
  flex: 1 1 120px;
}
.collaboration-sheet__grid {
  height: clamp(210px, 38vh, 420px);
  min-width: 0;
  border: 1px solid var(--sheetcraft-border-subtle);
}
.collaboration-sheet__output {
  flex: 1 1 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
[role="alert"] {
  color: var(--sheetcraft-status-error);
}
.collaboration-sheet__section {
  display: grid;
  gap: 6px;
  h3,
  ul {
    margin: 0;
  }
}
</style>
