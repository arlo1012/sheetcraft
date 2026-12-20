import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { CollaborationEdit } from "@sheetcraft/core/collaboration";
import { formatFormulaAddress, parseA1FormulaReference } from "@sheetcraft/core/formula";
import {
  formatCellContentForInput,
  formatComputedValueForDisplay,
  parseCellContent,
} from "@sheetcraft/core/input";
import { getMergedCellAnchor } from "@sheetcraft/core/merged-cells";
import { isTextCellNumberFormat } from "@sheetcraft/core/number-format";
import { canEditCell, canSelectCell } from "@sheetcraft/core/protection";
import {
  createWorkbookEvaluator,
  getCellContent,
  getCellStyle,
  type CellAddress,
  type Workbook,
} from "@sheetcraft/core/workbook";
import type { SheetGridViewState } from "@sheetcraft/sheet-engine/view-state";
import {
  useCellEditSession,
  type CellEditCommit,
} from "../../shared/cell-editing/useCellEditSession";
import type { CollaborationPresence } from "./collaborationTransport";
import { collaborationGridActions } from "./collaborationGridActions";
import type { CollaborationEditBasis } from "./collaborationJournal";

export type CollaborationGridProps = {
  workbook: Workbook;
  journal: CollaborationEditBasis & { revision: number };
  actorId: string;
  editable: boolean;
  saving: boolean;
  applyEdit(edit: CollaborationEdit, basis?: CollaborationEditBasis): Promise<boolean>;
};

export function useCollaborationGrid(
  props: CollaborationGridProps,
  reportSelection: (selection: CollaborationPresence["selection"]) => void,
  reportDraft: (active: boolean) => void,
) {
  const grid = useTemplateRef<{ navigateToCell(address: CellAddress): void }>("grid");
  const sheetId = ref(props.workbook.activeSheetId);
  const selected = ref<CellAddress>({ row: 0, column: 0 });
  const addressText = ref("A1");
  const reply = ref("");
  const parentId = ref("");
  const unsupported = ref(false);
  // Projections are immutable. Keep the exact rows, references and operation history
  // visible when editing started, including while an upgrade is awaiting consent.
  const draftView = shallowRef<Pick<CollaborationGridProps, "workbook" | "journal">>();
  const view = computed(() => draftView.value ?? props);
  const sheet = computed(() => view.value.workbook.sheets.get(sheetId.value)!);
  const sheetItems = computed(() =>
    [...view.value.workbook.sheets.values()]
      .filter(({ properties }) => !properties.hidden)
      .map(({ id, name }) => ({ value: id, label: name })),
  );
  const evaluator = computed(() => createWorkbookEvaluator(view.value.workbook, sheetId.value));
  const display = computed(() =>
    formatComputedValueForDisplay(evaluator.value.getComputedValue(selected.value)),
  );
  const input = computed(() =>
    formatCellContentForInput(getCellContent(sheet.value, selected.value)),
  );
  const newer = computed(() => {
    const journal = draftView.value?.journal;
    return (
      journal &&
      (journal.baseline.id !== props.journal.baseline.id ||
        journal.operations.length !== props.journal.operations.length)
    );
  });

  function reject(): false {
    unsupported.value = true;
    return false;
  }

  function canWrite(address: CellAddress) {
    if (!props.editable || props.saving || !canEditCell(sheet.value, address)) return false;
    const content = getCellContent(sheet.value, address);
    return !(content?.kind === "literal" && content.fontRuns?.length);
  }

  function commit(payload: CellEditCommit): boolean | Promise<boolean> {
    if (
      !draftView.value ||
      payload.sheetId !== sheetId.value ||
      payload.fillSelection ||
      payload.inputFontRuns?.length ||
      !canWrite(payload.address)
    )
      return reject();
    if (!session.hasPendingEdit()) return true;
    const content = parseCellContent(payload.input, { asText: session.state.asText });
    if (content && content.kind !== "formula" && content.kind !== "literal") return reject();
    const target = { sheetId: sheetId.value, address: payload.address };
    const edit: CollaborationEdit =
      content?.kind === "formula"
        ? { ...target, kind: "write-reference", source: content.formula.source }
        : { ...target, kind: "write-cell", value: content?.value ?? null };
    unsupported.value = false;
    return props.applyEdit(edit, draftView.value.journal);
  }

  const session = useCellEditSession({
    canBegin({ sheetId: id, address }) {
      if (id !== sheetId.value || reply.value || !canWrite(address)) return reject();
      unsupported.value = false;
      return true;
    },
    onCommit: commit,
  });
  const editing = computed(() => session.state.active);
  const hasDraft = computed(() => editing.value || !!reply.value);
  const barValue = computed(() => (editing.value ? session.state.draft : input.value));
  watch(
    hasDraft,
    (active) => {
      draftView.value = active ? { workbook: props.workbook, journal: props.journal } : undefined;
      reportDraft(active);
    },
    { flush: "sync" },
  );

  function changeValue(value: string) {
    if (props.saving || !props.editable || reply.value) return;
    const address = selected.value;
    if (
      !session.begin(
        {
          sheetId: sheetId.value,
          address,
          input: input.value,
          content: getCellContent(sheet.value, address),
          asText: isTextCellNumberFormat(getCellStyle(sheet.value, address)?.numberFormat),
        },
        { surface: "formula-bar", mode: "append" },
      )
    )
      return;
    session.setDraft(value);
  }

  function save() {
    if (!props.editable || props.saving) return;
    if (editing.value) session.finish();
    else if (reply.value) void sendReply();
  }

  function discard() {
    if (props.saving) return;
    session.cancel();
    reply.value = "";
    unsupported.value = false;
  }

  async function sendReply() {
    if (
      !props.editable ||
      props.saving ||
      !parentId.value ||
      !reply.value.trim() ||
      !draftView.value
    )
      return;
    const text = reply.value;
    const saved = await props.applyEdit(
      {
        kind: "threaded-comment-reply",
        sheetId: sheetId.value,
        address: selected.value,
        parentId: parentId.value,
        displayName: props.actorId,
        text,
        createdAt: new Date().toISOString(),
      },
      draftView.value.journal,
    );
    if (saved && reply.value === text) reply.value = "";
  }

  function recordSelection(address: CellAddress) {
    selected.value = { ...address };
    addressText.value = formatFormulaAddress(address);
    parentId.value = "";
    unsupported.value = false;
    reportSelection({ sheetId: sheetId.value, ...address });
  }

  function onViewChange({ selection }: SheetGridViewState) {
    const { row, column } = selection.active;
    if (hasDraft.value || (selected.value.row === row && selected.value.column === column)) return;
    recordSelection(selection.active);
  }

  function selectCell(address: CellAddress, nextSheet = sheetId.value) {
    if (hasDraft.value || props.saving) return;
    const target = props.workbook.sheets.get(nextSheet);
    if (!target || target.properties.hidden) return;
    const anchor = getMergedCellAnchor(target.mergedCells, address) ?? address;
    if (!canSelectCell(target, anchor)) {
      addressText.value = formatFormulaAddress(selected.value);
      reject();
      return;
    }
    const changed = sheetId.value !== nextSheet;
    sheetId.value = nextSheet;
    recordSelection(anchor);
    if (changed) void nextTick(() => grid.value?.navigateToCell(anchor));
    else grid.value?.navigateToCell(anchor);
  }

  function jump() {
    const parsed = parseA1FormulaReference(addressText.value.trim());
    if (parsed) selectCell({ row: parsed.row, column: parsed.column });
    else addressText.value = formatFormulaAddress(selected.value);
  }

  const undo = computed(() => {
    const undone = new Set<string>();
    const operations = props.journal.operations;
    for (let index = operations.length - 1; index >= 0; index--) {
      const { actorId, id, intent } = operations[index]!;
      if (intent.kind === "undo-write") undone.add(intent.sourceOperationId);
      if (
        actorId === props.actorId &&
        !undone.has(id) &&
        (intent.kind === "write-cell" || intent.kind === "restore-write")
      )
        return id;
    }
  });

  function apply(edit: CollaborationEdit) {
    if (!props.editable || props.saving || hasDraft.value) return;
    if ((edit.kind === "write-cell" || edit.kind === "restore-write") && !canWrite(edit.address)) {
      reject();
      return;
    }
    unsupported.value = false;
    void props.applyEdit(edit);
  }

  const actions = collaborationGridActions({
    sheetId: () => sheetId.value,
    apply,
    undo() {
      if (undo.value) apply({ kind: "undo-write", sourceOperationId: undo.value });
    },
    switchSheet(direction) {
      const current = sheetItems.value.findIndex(({ value }) => value === sheetId.value);
      const next = sheetItems.value[current + direction];
      if (next) selectCell({ row: 0, column: 0 }, next.value);
    },
    unsupported: reject,
  });
  recordSelection(selected.value);

  return {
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
  };
}
