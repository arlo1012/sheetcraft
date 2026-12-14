<script setup lang="ts">
import { computed, ref } from "vue";
import { Plus, Trash2, X } from "lucide-vue-next";
import { Button as TButton } from "tdesign-vue-next/es/button";
import { Input as TInput } from "tdesign-vue-next/es/input";
import { PrimaryTable as TTable } from "tdesign-vue-next/es/table";
import type {
  PrimaryTableCol,
  RowEventContext,
  TableRowData,
} from "tdesign-vue-next/es/table/type";
import { vIconAction } from "../../../shared/focus/icon-action";
import TableHeightWrapper from "../../../shared/table/TableHeightWrapper.vue";
import { vNativeControl } from "../../../shared/tdesign/native-control";
import { useFormulaAuditingMessages, type WatchWindowRow } from "../useFormulaAuditing";

const props = withDefaults(
  defineProps<{
    visible?: boolean;
    rows: readonly WatchWindowRow[];
    selectionLabel?: string;
    disabled?: boolean;
    editSessionId?: string;
    onAddWatch?: (referenceText?: string) => { ok: boolean; added?: number } | boolean;
  }>(),
  {
    visible: true,
    selectionLabel: undefined,
    disabled: false,
    editSessionId: undefined,
    onAddWatch: undefined,
  },
);

const emit = defineEmits<{
  add: [referenceText?: string];
  delete: [id: string];
  navigate: [row: WatchWindowRow];
  close: [];
}>();

const { tAuditing } = useFormulaAuditingMessages();
const referenceDraft = ref("");
const referenceError = ref("");
const selectedRowId = ref<string | undefined>(undefined);

const columns = computed<PrimaryTableCol<TableRowData>[]>(() => [
  { colKey: "sheetName", title: tAuditing("watchColSheet"), width: 88, ellipsis: true },
  { colKey: "name", title: tAuditing("watchColName"), width: 76, ellipsis: true },
  { colKey: "cellLabel", title: tAuditing("watchColCell"), width: 64, ellipsis: true },
  { colKey: "value", title: tAuditing("watchColValue"), width: 88, ellipsis: true },
  { colKey: "formula", title: tAuditing("watchColFormula"), minWidth: 110, ellipsis: true },
  { colKey: "actions", title: "", width: 38, align: "center" },
]);

function handleAdd(): void {
  if (props.disabled) return;
  const trimmed = referenceDraft.value.trim();
  const arg = trimmed ? trimmed : undefined;
  if (props.onAddWatch) {
    const result = props.onAddWatch(arg);
    const ok = typeof result === "boolean" ? result : result.ok;
    if (!ok) {
      referenceError.value = tAuditing("watchInvalidRef");
      return;
    }
  } else {
    emit("add", arg);
  }
  referenceError.value = "";
  if (trimmed) {
    referenceDraft.value = "";
  }
}

function handleDelete(id: string): void {
  if (props.disabled) return;
  emit("delete", id);
  if (selectedRowId.value === id) {
    selectedRowId.value = undefined;
  }
}

function handleDeleteSelected(): void {
  if (!selectedRowId.value) return;
  handleDelete(selectedRowId.value);
}

function handleRowClick({ row }: RowEventContext<TableRowData>): void {
  selectedRowId.value = String(row.id);
}

function handleRowDblClick({ row }: RowEventContext<TableRowData>): void {
  const matched = props.rows.find((entry) => entry.id === row.id);
  if (matched) emit("navigate", matched);
}
</script>

<template>
  <aside
    v-if="visible"
    class="watch-window-pane"
    role="complementary"
    :aria-label="tAuditing('watchWindowTitle')"
    :data-cell-edit-session="editSessionId"
    data-watch-window-pane
  >
    <header class="watch-window-pane__header">
      <div class="watch-window-pane__heading">
        <strong>{{ tAuditing("watchWindowTitle") }}</strong>
        <span data-watch-subtitle>{{
          tAuditing("watchWindowSubtitle", { count: rows.length })
        }}</span>
      </div>
      <TButton
        v-icon-action
        variant="text"
        shape="square"
        size="small"
        :aria-label="tAuditing('closeAction')"
        :title="tAuditing('closeAction')"
        data-watch-close
        @click="emit('close')"
      >
        <X :size="15" />
      </TButton>
    </header>

    <div class="watch-window-pane__toolbar">
      <TInput
        v-model="referenceDraft"
        v-native-control="{
          attributes: {
            'aria-label': tAuditing('watchReferencePlaceholder'),
          },
        }"
        size="small"
        clearable
        :disabled="disabled"
        :placeholder="selectionLabel || tAuditing('watchReferencePlaceholder')"
        data-watch-reference-input
        @change="referenceError = ''"
        @enter="handleAdd"
      />
      <div class="watch-window-pane__actions">
        <TButton
          theme="primary"
          size="small"
          :disabled="disabled"
          data-watch-action="add"
          @click="handleAdd"
        >
          <template #icon><Plus :size="14" /></template>
          {{ tAuditing("addWatch") }}
        </TButton>
        <TButton
          theme="default"
          variant="base"
          size="small"
          :disabled="disabled || !selectedRowId"
          data-watch-action="delete"
          @click="handleDeleteSelected"
        >
          <template #icon><Trash2 :size="14" /></template>
          {{ tAuditing("deleteWatch") }}
        </TButton>
      </div>
      <p v-if="referenceError" class="watch-window-pane__error" role="status" aria-live="polite">
        {{ referenceError }}
      </p>
    </div>

    <div class="watch-window-pane__body">
      <p v-if="rows.length === 0" class="watch-window-pane__empty" data-watch-empty>
        {{ tAuditing("watchEmpty") }}
      </p>
      <TableHeightWrapper v-else v-slot="{ height }">
        <TTable
          class="sheetcraft-table--mini sheetcraft-table--row-dividers"
          row-key="id"
          size="small"
          :data="[...rows]"
          :columns="columns"
          :height="height || undefined"
          :active-row-keys="selectedRowId ? [selectedRowId] : []"
          active-row-type="single"
          :disable-space-inactive-row="true"
          @row-click="handleRowClick"
          @row-dblclick="handleRowDblClick"
        >
          <template #name="{ row }">
            <span class="watch-window-pane__muted">{{ row.name || "—" }}</span>
          </template>
          <template #value="{ row }">
            <span class="watch-window-pane__value" :class="{ 'is-error': row.hasError }">
              {{ row.value }}
            </span>
          </template>
          <template #formula="{ row }">
            <code class="watch-window-pane__formula">{{ row.formula }}</code>
          </template>
          <template #actions="{ row }">
            <button
              v-icon-action="disabled"
              type="button"
              class="watch-window-pane__delete-btn"
              :disabled="disabled"
              :aria-label="tAuditing('watchDeleteRow')"
              :title="tAuditing('watchDeleteRow')"
              data-watch-row-delete
              @click.stop="handleDelete(row.id)"
            >
              <Trash2 :size="14" />
            </button>
          </template>
        </TTable>
      </TableHeightWrapper>
    </div>
  </aside>
</template>

<style scoped lang="scss">
@use "../../../shared/format-pane/side-pane" as sidePane;

.watch-window-pane {
  @include sidePane.shell(clamp(340px, 30vw, 440px));
  @include sidePane.mobile-width;

  &__header {
    @include sidePane.header;
    border-bottom: 1px solid var(--sheetcraft-border-subtle);
  }

  &__heading {
    @include sidePane.heading;
  }

  &__toolbar {
    display: grid;
    gap: var(--sheetcraft-space-3);
    padding: var(--sheetcraft-space-4) var(--sheetcraft-space-5);
    border-bottom: 1px solid var(--sheetcraft-border-subtle);
  }

  &__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sheetcraft-space-2);
  }

  &__error {
    margin: 0;
    color: var(--sheetcraft-status-error);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
  }

  &__body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: var(--sheetcraft-space-3) var(--sheetcraft-space-4);
  }

  &__empty {
    margin: var(--sheetcraft-space-4) 0 0;
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
  }

  &__muted {
    color: var(--sheetcraft-text-secondary);
  }

  &__value.is-error {
    color: var(--sheetcraft-status-error);
    font-weight: var(--sheetcraft-font-weight-medium);
  }

  &__formula {
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-size: var(--sheetcraft-font-size-body-small);
  }

  &__delete-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: var(--sheetcraft-radius-small);
    background: transparent;
    color: var(--sheetcraft-text-secondary);
    cursor: pointer;

    &:hover:not(:disabled) {
      color: var(--sheetcraft-status-error);
      background: var(--sheetcraft-icon-button-hover-bg);
    }

    &:disabled {
      cursor: not-allowed;
      opacity: 0.45;
    }
  }
}
</style>
