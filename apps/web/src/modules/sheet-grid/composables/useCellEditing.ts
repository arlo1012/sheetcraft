import { computed, getCurrentScope, nextTick, onScopeDispose, ref } from "vue";
import type { CellAddress } from "@sheetcraft/core/workbook";
import type { CellContent } from "@sheetcraft/core/formula";
import type { CellSelection } from "@sheetcraft/sheet-engine/selection";
import type { FormulaReferenceEditor } from "../../../shared/formula-editing/formula-editor-contract";
import { isCellEditSessionTarget } from "../../../shared/cell-editing/cell-edit-focus";
import {
  useCellEditSession,
  type CellEditSession,
  type CellEditFinishOptions,
  type CellEditCommit,
} from "../../../shared/cell-editing/useCellEditSession";

export type CellEditorHandle = {
  focus: (options?: {
    selectAll?: boolean;
    clientX?: number;
    clientY?: number;
    selection?: { start: number; end: number; direction: "none" | "forward" | "backward" };
  }) => void;
  insertLineBreak: () => void;
  insertText: (text: string) => void;
  formulaReferenceEditor: FormulaReferenceEditor | null;
};

export function useCellEditing(options: {
  session?: CellEditSession;
  getSheetId?: () => string;
  getActiveCell: () => CellAddress;
  getInputValue: () => string;
  getContent?: () => CellContent | null;
  getAsText?: () => boolean;
  onClearClipboard: () => void;
  onCommit: (payload: CellEditCommit) => void;
  onSelectionChange: (selection: CellSelection, restoreFocus?: boolean) => void;
}) {
  const editorRef = ref<CellEditorHandle | null>(null);
  const editSession =
    options.session ??
    useCellEditSession({
      onCommit: (payload) => options.onCommit(payload),
    });
  const editEntryMode = ref<"enter" | "edit">("edit");
  const isEditing = computed(
    () => editSession.state.active && editSession.state.owner?.sheetId === options.getSheetId?.(),
  );
  const isComposing = computed(() => isEditing.value && editSession.state.composing);
  const editingAddress = computed(() =>
    isEditing.value ? editSession.state.owner?.address : undefined,
  );
  function syncFormulaPointMode(previousDraft: string, nextValue: string): void {
    if (
      editSession.state.active &&
      !editSession.state.asText &&
      editSession.state.source === "" &&
      previousDraft === "" &&
      nextValue.startsWith("=")
    ) {
      editSession.setMode("point");
    }
  }
  const editingValue = computed({
    get: () => (isEditing.value ? editSession.state.draft : ""),
    set: (value: string) => {
      const previous = editSession.state.draft;
      editSession.setDraft(value);
      syncFormulaPointMode(previous, value);
    },
  });
  let compositionStartValue = "";
  let wasEditingBeforeComposition = false;
  let shouldFinishAfterComposition = false;
  let pendingSelectionAfterComposition: CellSelection | undefined;
  let disposed = false;
  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true;
    });
  }

  function context() {
    const sheetId = options.getSheetId?.();
    return {
      address: { ...options.getActiveCell() },
      input: options.getInputValue(),
      content: options.getContent?.(),
      asText: options.getAsText?.(),
      ...(sheetId === undefined ? {} : { sheetId }),
    };
  }

  function focusEditor(
    selectAll = false,
    clientX?: number,
    clientY?: number,
    canFocus?: () => boolean,
  ): void {
    void nextTick(() => {
      if (disposed || canFocus?.() === false) return;
      editorRef.value?.focus({
        selectAll,
        clientX,
        clientY,
        ...(isEditing.value && clientX === undefined
          ? { selection: editSession.state.selection }
          : {}),
      });
    });
  }

  function deferSelectionWhileComposing(selection: CellSelection): boolean {
    if (!isComposing.value) return false;
    pendingSelectionAfterComposition = selection;
    shouldFinishAfterComposition = true;
    return true;
  }

  function beginEdit(
    mode: "append" | "replace",
    initialValue = "",
    clientX?: number,
    clientY?: number,
  ): void {
    const wasEditing = isEditing.value;
    if (!editSession.begin(context(), { surface: "grid", mode, initialValue })) return;
    if (!wasEditing) {
      editEntryMode.value = mode === "replace" ? "enter" : "edit";
    }
    focusEditor(false, clientX, clientY);
  }

  function setEditEntryMode(mode: "enter" | "edit"): void {
    if (isEditing.value) editEntryMode.value = mode;
  }

  function clearDeferredComposition(): void {
    wasEditingBeforeComposition = false;
    shouldFinishAfterComposition = false;
    pendingSelectionAfterComposition = undefined;
  }

  function finishEdit(
    destination?: CellSelection,
    restoreFocus = true,
    finishOptions: CellEditFinishOptions = {},
  ): boolean {
    if (isEditing.value) {
      if (isComposing.value) {
        shouldFinishAfterComposition = true;
        pendingSelectionAfterComposition = destination;
        return false;
      }
      if (editSession.pendingCommit) return false;
      const generation = editSession.state.generation;
      const sheetId = options.getSheetId?.();
      const address = { ...options.getActiveCell() };
      const focused = typeof document === "undefined" ? null : document.activeElement;
      const gridHadFocus =
        focused &&
        isCellEditSessionTarget(focused, editSession.id) &&
        focused?.closest("[data-cell-edit-surface]")?.getAttribute("data-cell-edit-surface") ===
          "grid";
      options.onClearClipboard();
      if (!editSession.finish(finishOptions)) {
        const pending = editSession.pendingCommit;
        if (pending) {
          const isFinishedHere = () =>
            !disposed &&
            generation + 1 === editSession.state.generation &&
            sheetId === options.getSheetId?.();
          void pending.then((finished) => {
            if (!finished || !isFinishedHere()) return;
            const active = options.getActiveCell();
            if (address.row !== active.row || address.column !== active.column) return;
            clearDeferredComposition();
            if (destination) options.onSelectionChange(destination, false);
            if (restoreFocus) {
              focusEditor(false, undefined, undefined, () => {
                if (!isFinishedHere() || typeof document === "undefined") return false;
                // A rich-text input can be replaced by the grid as the draft closes.
                return (
                  document.activeElement === focused ||
                  (gridHadFocus &&
                    !focused?.isConnected &&
                    document.activeElement === document.body)
                );
              });
            }
          });
        } else if (restoreFocus) focusEditor();
        return false;
      }
    }
    clearDeferredComposition();
    if (destination) options.onSelectionChange(destination);
    else if (restoreFocus) focusEditor();
    return true;
  }

  function cancelEdit(restoreFocus = true): void {
    if (isEditing.value) editSession.cancel();
    clearDeferredComposition();
    if (restoreFocus) focusEditor();
  }

  function onInput(value: string): void {
    const previousDraft = editSession.state.draft;
    const startedNow = !isEditing.value;
    if (
      startedNow &&
      !editSession.begin(context(), {
        surface: "grid",
        mode: "replace",
        initialValue: value,
      })
    )
      return;
    if (startedNow) {
      editEntryMode.value = "enter";
    }
    editSession.activateSurface("grid");
    editSession.setDraft(value);
    syncFormulaPointMode(startedNow ? "" : previousDraft, value);
  }

  function onCompositionStart(): void {
    compositionStartValue = editingValue.value;
    wasEditingBeforeComposition = isEditing.value;
    shouldFinishAfterComposition = false;
    pendingSelectionAfterComposition = undefined;
    if (
      !isEditing.value &&
      !editSession.begin(context(), {
        surface: "grid",
        mode: "replace",
        initialValue: "",
      })
    )
      return;
    if (!wasEditingBeforeComposition) {
      editEntryMode.value = "enter";
    }
    editSession.activateSurface("grid");
    editSession.startComposition();
  }

  function onCompositionEnd(value: string, event: CompositionEvent): void {
    if (!isComposing.value) return;
    const preserveExisting = wasEditingBeforeComposition;
    wasEditingBeforeComposition = false;
    editSession.endComposition(value);
    if (event.data === "" && value === compositionStartValue && !preserveExisting) {
      const destination = pendingSelectionAfterComposition;
      const restoreFocus = !shouldFinishAfterComposition;
      cancelEdit(restoreFocus);
      if (destination) options.onSelectionChange(destination);
      return;
    }
    if (shouldFinishAfterComposition)
      finishEdit(pendingSelectionAfterComposition, !pendingSelectionAfterComposition);
  }

  function onBlur(event?: FocusEvent): void {
    if (!isEditing.value) return;
    const next = event?.relatedTarget;
    if (isCellEditSessionTarget(next ?? null, editSession.id)) return;
    if (isComposing.value) {
      shouldFinishAfterComposition = true;
      return;
    }
    finishEdit(undefined, false);
  }

  return {
    beginEdit,
    cancelEdit,
    deferSelectionWhileComposing,
    editEntryMode,
    editSession,
    editingValue,
    editingAddress,
    editorRef,
    finishEdit,
    focusEditor,
    isComposing,
    isEditing,
    onBlur,
    onCompositionEnd,
    onCompositionStart,
    onInput,
    setEditEntryMode,
  };
}
