<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button } from "tdesign-vue-next/es/button";
import { Input } from "tdesign-vue-next/es/input";
import { Select } from "tdesign-vue-next/es/select";
import { formatFormulaAddress, parseA1FormulaReference } from "@sheetcraft/core/formula";
import {
  createWorkbookEvaluator,
  getCellContent,
  getCellThreadedComments,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  type CellAddress,
  type Workbook,
} from "@sheetcraft/core/workbook";
import type {
  CollaborationConflict,
  CollaborationConflictCandidate,
  CollaborationConflictLocation,
  CollaborationEdit,
  CollaborationOperation,
  CollaborationResolvedConflict,
} from "@sheetcraft/core/collaboration";
import type { ArchivedConflictCandidate, CollaborationPresence } from "../collaborationTransport";
import CollaborationConflictArchive from "./CollaborationConflictArchive.vue";
import { useCollaborationMessages } from "./messages";
import type { ConflictHistoryView } from "./useCollaborationSession";

const props = defineProps<{
  workbook: Workbook;
  actorId: string;
  operations: readonly CollaborationOperation[];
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
  editable: boolean;
  saving: boolean;
  applyEdit(edit: CollaborationEdit): Promise<boolean>;
}>();
const emit = defineEmits<{
  selection: [selection: CollaborationPresence["selection"]];
  openArchive: [];
  closeArchive: [];
}>();
const messages = useCollaborationMessages();
const sheetId = ref(props.workbook.activeSheetId);
const selected = ref<CellAddress>({ row: 0, column: 0 });
const addressText = ref("A1");
const draft = ref("");
const dirty = ref(false);
const newer = ref(false);
const reply = ref("");
const parentId = ref("");
const showResolved = ref(false);
const hasDraft = computed(() => dirty.value || Boolean(reply.value.trim()));
const largeRow = 10;
const largeColumn = 6;
const sheet = computed(() => props.workbook.sheets.get(sheetId.value)!);
const sheetItems = computed(() =>
  [...props.workbook.sheets.values()]
    .filter(({ properties }) => !properties.hidden)
    .map(({ id, name }) => ({ value: id, label: name })),
);
const evaluator = computed(() => createWorkbookEvaluator(props.workbook, sheetId.value));
const startRow = computed(() =>
  Math.min(Math.floor(selected.value.row / largeRow) * largeRow, MAX_SHEET_ROWS - largeRow),
);
const startColumn = computed(() =>
  Math.min(
    Math.floor(selected.value.column / largeColumn) * largeColumn,
    MAX_SHEET_COLUMNS - largeColumn,
  ),
);
const rows = computed(() => Array.from({ length: largeRow }, (_, index) => startRow.value + index));
const columns = computed(() =>
  Array.from({ length: largeColumn }, (_, index) => startColumn.value + index),
);
const selectedContent = computed(() => getCellContent(sheet.value, selected.value));
const comments = computed(() => getCellThreadedComments(sheet.value, selected.value) ?? []);
const roots = computed(() => comments.value.filter((comment) => !comment.parentId));
const undo = computed(() => {
  const reversed = [...props.operations].reverse();
  const undone = new Set(
    reversed.flatMap(({ intent }) =>
      intent.kind === "undo-write" ? [intent.sourceOperationId] : [],
    ),
  );
  return reversed.find(
    ({ actorId, id, intent }) =>
      actorId === props.actorId &&
      !undone.has(id) &&
      (intent.kind === "restore-write" || intent.kind === "write-cell"),
  );
});

function rawValue(): string {
  const content = selectedContent.value;
  if (content?.kind === "formula") return content.formula.source;
  return content?.kind === "literal" ? String(content.value) : "";
}

function cellValue(row: number, column: number): string {
  const value = evaluator.value.getComputedValue({ row, column });
  return typeof value === "object" ? (value?.code ?? "") : String(value);
}

function peers(row: number, column: number): readonly string[] {
  return props.presence
    .filter(
      ({ selection }) =>
        selection.sheetId === sheetId.value && selection.row === row && selection.column === column,
    )
    .map(({ actorId }) => actorId);
}

function selectCell(address: CellAddress, nextSheet = sheetId.value): void {
  if (hasDraft.value || props.saving) return;
  sheetId.value = nextSheet;
  selected.value = address;
  addressText.value = formatFormulaAddress(address);
  dirty.value = false;
  newer.value = false;
  draft.value = rawValue();
  parentId.value = "";
  reply.value = "";
  emit("selection", { sheetId: nextSheet, ...address });
}

function discardDraft(): void {
  dirty.value = false;
  newer.value = false;
  draft.value = rawValue();
  reply.value = "";
}

function jump(): void {
  const parsed = parseA1FormulaReference(addressText.value.trim());
  if (parsed) selectCell({ row: parsed.row, column: parsed.column });
  else addressText.value = formatFormulaAddress(selected.value);
}

function pageRows(delta: number) {
  selectCell({
    ...selected.value,
    row: Math.max(0, Math.min(MAX_SHEET_ROWS - 1, startRow.value + delta * largeRow)),
  });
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
  void props.copyArchiveValue?.(candidate, sheetId.value, selected.value);
}

async function write(): Promise<void> {
  if (!dirty.value || newer.value) return;
  const target = { sheetId: sheetId.value, address: selected.value };
  const text = draft.value;
  let edit: CollaborationEdit;
  if (text.startsWith("=")) edit = { ...target, kind: "write-reference", source: text };
  else {
    const value = text.startsWith("'")
      ? text.slice(1)
      : /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)
        ? Number(text)
        : text;
    edit = { ...target, kind: "write-cell", value: text === "" ? null : value };
  }
  if (await props.applyEdit(edit)) {
    dirty.value = false;
    newer.value = false;
  }
}

async function sendReply(): Promise<void> {
  if (!parentId.value || !reply.value.trim()) return;
  if (
    await props.applyEdit({
      kind: "threaded-comment-reply",
      sheetId: sheetId.value,
      address: selected.value,
      parentId: parentId.value,
      displayName: props.actorId,
      text: reply.value,
      createdAt: new Date().toISOString(),
    })
  )
    reply.value = "";
}

watch(
  () => props.operations.length,
  () => {
    if (dirty.value && !props.saving) newer.value = true;
    else if (!dirty.value) draft.value = rawValue();
  },
);
selectCell(selected.value);
</script>

<template>
  <div class="collaboration-sheet">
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
        :aria-label="messages.cell"
        :disabled="hasDraft || saving"
        @enter="jump"
      />
      <Button variant="base" :disabled="hasDraft || saving" @click="jump">{{ messages.go }}</Button>
    </div>
    <div class="collaboration-sheet__table">
      <table :aria-label="sheet.name">
        <thead>
          <tr>
            <th scope="col"></th>
            <th v-for="column in columns" :key="column" scope="col">
              {{ formatFormulaAddress({ row: 0, column }).slice(0, -1) }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row">
            <th scope="row">{{ row + 1 }}</th>
            <td v-for="column in columns" :key="column">
              <button
                type="button"
                :aria-label="`${formatFormulaAddress({ row, column })} ${cellValue(row, column)}`"
                :aria-pressed="selected.row === row && selected.column === column"
                :title="
                  peers(row, column).length
                    ? `${messages.otherEditors}: ${peers(row, column).join(', ')}`
                    : undefined
                "
                @click="selectCell({ row, column })"
              >
                {{ cellValue(row, column)
                }}<span v-if="peers(row, column).length" class="collaboration-sheet__peers">{{
                  peers(row, column).join(", ")
                }}</span>
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="collaboration-sheet__tools">
      <Button
        size="small"
        variant="text"
        :disabled="startRow === 0 || hasDraft || saving"
        @click="pageRows(-1)"
        >{{ messages.previous }}</Button
      >
      <Button
        size="small"
        variant="text"
        :disabled="rows.at(-1) === MAX_SHEET_ROWS - 1 || hasDraft || saving"
        @click="pageRows(1)"
        >{{ messages.next }}</Button
      >
    </div>
    <div v-if="editable || dirty" class="collaboration-sheet__tools">
      <Input
        class="collaboration-sheet__field"
        :value="draft"
        :label="messages.value"
        :disabled="saving || !editable"
        @change="
          (value) => {
            draft = String(value);
            dirty = true;
          }
        "
        @enter="write"
      />
      <Button
        v-if="editable"
        theme="primary"
        :disabled="!dirty || newer || saving"
        @click="write"
        >{{ messages.write }}</Button
      >
      <Button
        v-if="editable"
        variant="base"
        :disabled="saving || hasDraft"
        @click="applyEdit({ kind: 'write-cell', sheetId, address: selected, value: null })"
        >{{ messages.clear }}</Button
      >
      <Button v-if="hasDraft" variant="text" :disabled="saving" @click="discardDraft">{{
        messages.discard
      }}</Button>
      <span v-if="dirty" role="status">{{ messages.unsaved }}</span>
    </div>
    <div v-if="editable && newer" role="status">
      {{ messages.newer }}
      <Button variant="text" @click="newer = false">{{ messages.review }}</Button>
    </div>
    <div v-if="editable" class="collaboration-sheet__tools">
      <Button
        variant="base"
        :disabled="saving || hasDraft"
        @click="applyEdit({ kind: 'insert-rows', sheetId, index: selected.row, count: 1 })"
        >{{ messages.insert }}</Button
      >
      <Button
        variant="base"
        theme="danger"
        :disabled="saving || hasDraft"
        @click="applyEdit({ kind: 'delete-rows', sheetId, index: selected.row, count: 1 })"
        >{{ messages.delete }}</Button
      >
      <Button
        v-if="undo"
        variant="text"
        :disabled="saving || dirty"
        @click="applyEdit({ kind: 'undo-write', sourceOperationId: undo.id })"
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
      <div v-if="editable" class="collaboration-sheet__tools">
        <Select
          class="collaboration-sheet__field"
          v-model="parentId"
          :placeholder="messages.thread"
          :aria-label="messages.thread"
          :options="roots.map(({ id, text }) => ({ value: id, label: text }))"
        />
        <Input
          class="collaboration-sheet__field"
          v-model="reply"
          :aria-label="messages.reply"
          @enter="sendReply"
        />
        <Button
          variant="base"
          :disabled="!parentId || !reply.trim() || saving"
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
            @click="applyEdit({ kind: 'restore-original', sourceOperationId: candidate.id })"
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
              applyEdit({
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
.collaboration-sheet__table {
  overflow: auto;
}
table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
}
th,
td {
  border: 1px solid var(--sheetcraft-border-subtle);
}
th {
  font-size: var(--sheetcraft-font-size-body-small);
  color: var(--sheetcraft-text-secondary);
  background: var(--sheetcraft-surface-hover);
}
th:first-child {
  width: 58px;
}
td button {
  display: block;
  width: 100%;
  min-height: 30px;
  border: 0;
  color: inherit;
  background: transparent;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: start;
}
td button[aria-pressed="true"] {
  outline: 2px solid var(--sheetcraft-action-primary);
  outline-offset: -2px;
}
.collaboration-sheet__peers {
  margin-inline-start: 4px;
  color: var(--sheetcraft-action-primary);
  font-size: var(--sheetcraft-font-size-body-small);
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
