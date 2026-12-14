import { canUseSheetPermission } from "@sheetcraft/core";
import { computed, nextTick, ref, shallowReactive, shallowRef, watch } from "vue";
import {
  createClearCellNotesCommand,
  createClearCellThreadedCommentsCommand,
  createSetCellNoteCommand,
  createSetCellThreadedCommentCommand,
  type WorkbookCommand,
} from "@sheetcraft/core/commands";
import { formatCellAddress } from "@sheetcraft/core/coordinates";
import { getMergedCellAnchor } from "@sheetcraft/core";
import {
  cloneCellThreadedComments,
  getCellNote,
  getCellThreadedComments,
  getWorkbookPerson,
  type CellAddress,
  type CellNote,
  type CellRange,
  type CellThreadedComment,
  type Sheet,
  type Workbook,
  type WorkbookPerson,
} from "@sheetcraft/core/workbook";
import { DEFAULT_NOTE_BOX } from "../../shared/cell-notes/note-box";
import { useAppI18n } from "../../shared/i18n";

type NoteDraft = { address: CellAddress; text: string; author: string; box?: CellNote["box"] };
type NoteTarget = { sheetId: string; address: CellAddress; revision: number };
type NoteVisibility = {
  showAll: boolean;
  allHidden: boolean;
  hiddenKeys: readonly string[];
  showActive: boolean;
  address: CellAddress;
};
export type ReviewNote = CellAddress & { address: string; text: string; author?: string };
export type ReviewCommentThread = CellAddress & {
  address: string;
  comments: readonly CellThreadedComment[];
  resolved: boolean;
};

let commentIdSequence = 0;

function nextCommentId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `comment-${Date.now().toString(36)}-${++commentIdSequence}`;
}

export function useReviewController(options: {
  getWorkbook: () => Workbook;
  getSheet: () => Sheet;
  getAddress: () => CellAddress;
  getSelection: () => CellRange;
  getGeneration: () => number;
  getRevision: () => number;
  isBusy: () => boolean;
  finishEditing: () => boolean;
  execute: (command: WorkbookCommand) => boolean;
  navigate: (address: CellAddress) => void;
  focus: () => void;
  getAuthor?: () => { id?: string; displayName: string };
}) {
  const { t } = useAppI18n();
  const showActiveNote = ref(true);
  const showAllNotes = ref(false);
  const hiddenNoteKeys = ref<string[]>([]);
  const allNotesHidden = ref(false);
  // Session view state survives tab changes, but never a document replacement.
  const sheetVisibility = shallowReactive(new Map<string, NoteVisibility>());
  const draft = shallowRef<NoteDraft>();
  const error = ref("");
  let target: NoteTarget | undefined;
  const commentOpen = ref(false);
  const commentTarget = shallowRef<CellAddress>();
  const commentError = ref("");
  const anchor = (address: CellAddress) =>
    getMergedCellAnchor(options.getSheet().mergedCells, address) ?? address;
  const notes = computed<ReviewNote[]>(() => {
    void options.getRevision();
    const values: ReviewNote[] = [];
    for (const [key, cell] of options.getSheet().cells) {
      if (!cell.note) continue;
      const [row, column] = key.split(":").map(Number) as [number, number];
      values.push({ row, column, address: formatCellAddress({ row, column }), ...cell.note });
    }
    return values.sort((a, b) => a.row - b.row || a.column - b.column);
  });
  const hasNote = computed(() => {
    void options.getRevision();
    return Boolean(getCellNote(options.getSheet(), anchor(options.getAddress())));
  });
  function getDisplayedNoteKeys(sheet: Sheet): ReadonlySet<string> {
    void options.getRevision();
    const keys = new Set<string>();
    if (options.getWorkbook().sheets.get(sheet.id) !== sheet) return keys;
    const state =
      sheet.id === options.getSheet().id
        ? {
            showAll: showAllNotes.value,
            hiddenKeys: hiddenNoteKeys.value,
            showActive: showActiveNote.value,
            address: options.getAddress(),
          }
        : sheetVisibility.get(sheet.id);
    if (!state) return keys;
    if (state.showAll)
      for (const [key, cell] of sheet.cells)
        if (cell.note && !state.hiddenKeys.includes(key)) keys.add(key);
    if (state.showActive) {
      const address = getMergedCellAnchor(sheet.mergedCells, state.address) ?? state.address;
      const key = `${address.row}:${address.column}`;
      if (sheet.cells.get(key)?.note) keys.add(key);
    }
    return keys;
  }
  const displayedNoteKeys = computed(() => getDisplayedNoteKeys(options.getSheet()));
  const hasSelectedNotes = computed(() => {
    const range = options.getSelection();
    return notes.value.some(
      (note) =>
        note.row >= Math.min(range.start.row, range.end.row) &&
        note.row <= Math.max(range.start.row, range.end.row) &&
        note.column >= Math.min(range.start.column, range.end.column) &&
        note.column <= Math.max(range.start.column, range.end.column),
    );
  });
  const commentThreads = computed<ReviewCommentThread[]>(() => {
    void options.getRevision();
    const values: ReviewCommentThread[] = [];
    for (const [key, cell] of options.getSheet().cells) {
      if (!cell.threadedComments?.length) continue;
      const [row, column] = key.split(":").map(Number) as [number, number];
      const root =
        cell.threadedComments.find((comment) => !comment.parentId) ?? cell.threadedComments[0];
      values.push({
        row,
        column,
        address: formatCellAddress({ row, column }),
        comments: cell.threadedComments,
        resolved: Boolean(root?.done),
      });
    }
    return values.sort((a, b) => a.row - b.row || a.column - b.column);
  });
  const persons = computed<readonly WorkbookPerson[]>(() => {
    void options.getRevision();
    return options.getWorkbook().persons ?? [];
  });
  const activeComments = computed<readonly CellThreadedComment[]>(() => {
    void options.getRevision();
    const cell = commentTarget.value ?? anchor(options.getAddress());
    return getCellThreadedComments(options.getSheet(), anchor(cell)) ?? [];
  });
  const hasComment = computed(() => {
    void options.getRevision();
    return Boolean(
      getCellThreadedComments(options.getSheet(), anchor(options.getAddress()))?.length,
    );
  });
  const hasComments = computed(() => commentThreads.value.length > 0);
  const hasSelectedComments = computed(() => {
    const range = options.getSelection();
    return commentThreads.value.some(
      (thread) =>
        thread.row >= Math.min(range.start.row, range.end.row) &&
        thread.row <= Math.max(range.start.row, range.end.row) &&
        thread.column >= Math.min(range.start.column, range.end.column) &&
        thread.column <= Math.max(range.start.column, range.end.column),
    );
  });
  const isCommentResolved = computed(() => {
    void options.getRevision();
    const comments = getCellThreadedComments(options.getSheet(), anchor(options.getAddress()));
    if (!comments?.length) return false;
    const root = comments.find((comment) => !comment.parentId) ?? comments[0];
    return Boolean(root?.done);
  });

  function closeComment(restoreFocus = false): void {
    const wasOpen = commentOpen.value;
    commentOpen.value = false;
    commentTarget.value = undefined;
    commentError.value = "";
    if (wasOpen && restoreFocus) void nextTick(options.focus);
  }

  function close(restoreFocus = true): void {
    const wasOpen = Boolean(draft.value);
    draft.value = undefined;
    target = undefined;
    error.value = "";
    if (wasOpen && restoreFocus) void nextTick(options.focus);
  }
  watch(
    [
      options.getGeneration,
      () => options.getSheet().id,
      () => options.getAddress().row,
      () => options.getAddress().column,
    ],
    ([generation, sheetId, row, column], [oldGeneration, oldSheetId, oldRow, oldColumn]) => {
      const changedDocument = generation !== oldGeneration;
      const changedSheet = sheetId !== oldSheetId;
      if (changedDocument || changedSheet) {
        close(false);
        closeComment(false);
        if (changedDocument) sheetVisibility.clear();
        else
          sheetVisibility.set(oldSheetId, {
            showAll: showAllNotes.value,
            allHidden: allNotesHidden.value,
            hiddenKeys: [...hiddenNoteKeys.value],
            showActive: showActiveNote.value,
            address: { row: oldRow, column: oldColumn },
          });
        const saved = sheetVisibility.get(sheetId);
        showAllNotes.value = saved?.showAll ?? false;
        allNotesHidden.value = saved?.allHidden ?? false;
        hiddenNoteKeys.value = [...(saved?.hiddenKeys ?? [])];
        if (saved && saved.address.row === row && saved.address.column === column) {
          showActiveNote.value = saved.showActive;
          return;
        }
      }
      const address = anchor(options.getAddress());
      if (
        commentOpen.value &&
        (!commentTarget.value ||
          commentTarget.value.row !== address.row ||
          commentTarget.value.column !== address.column)
      ) {
        closeComment(false);
      }
      showActiveNote.value =
        !allNotesHidden.value && !hiddenNoteKeys.value.includes(`${address.row}:${address.column}`);
    },
  );

  function edit(address = options.getAddress()): void {
    if (
      options.isBusy() ||
      !canUseSheetPermission(options.getSheet(), "editObjects") ||
      !options.finishEditing()
    )
      return;
    const cell = { ...anchor(address) };
    const note = getCellNote(options.getSheet(), cell);
    target = { sheetId: options.getSheet().id, address: cell, revision: options.getRevision() };
    draft.value = {
      address: cell,
      text: note?.text ?? "",
      // TODO: Resolve the default author from the current user and follow identity changes; preserve existing note authors.
      author: note?.author ?? "Administrator",
      ...(note?.box ? { box: { ...note.box } } : {}),
    };
    error.value = "";
  }
  function save(value: { text: string; author: string; restoreFocus?: boolean }): void {
    if (!target || !draft.value || options.isBusy()) return;
    const sheet = options.getWorkbook().sheets.get(target.sheetId);
    if (
      !sheet ||
      !canUseSheetPermission(sheet, "editObjects") ||
      options.getRevision() !== target.revision
    ) {
      error.value = t("review.staleTarget");
      return;
    }
    if (!value.text.trim()) {
      error.value = t("review.emptyText");
      return;
    }
    try {
      const note = {
        text: value.text,
        ...(value.author.trim() ? { author: value.author.trim() } : {}),
        ...(draft.value.box ? { box: { ...draft.value.box } } : {}),
      };
      const existing = getCellNote(sheet, target.address);
      if (
        (existing?.text === note.text &&
          (existing.author ?? "") === (note.author ?? "") &&
          JSON.stringify(existing.box) === JSON.stringify(note.box)) ||
        options.execute(
          createSetCellNoteCommand(options.getWorkbook(), sheet.id, target.address, note),
        )
      ) {
        showActiveNote.value = true;
        close(value.restoreFocus !== false);
      } else error.value = t("review.failed");
    } catch {
      error.value = t("review.failed");
    }
  }
  function updateBox(value: { address: CellAddress; box: NonNullable<CellNote["box"]> }): void {
    if (options.isBusy() || !canUseSheetPermission(options.getSheet(), "editObjects")) return;
    const cell = anchor(value.address);
    if (draft.value && target?.address.row === cell.row && target.address.column === cell.column) {
      draft.value = { ...draft.value, box: { ...value.box } };
      return;
    }
    const sheet = options.getSheet();
    const note = getCellNote(sheet, cell);
    if (!note) return;
    options.execute(
      createSetCellNoteCommand(options.getWorkbook(), sheet.id, cell, {
        ...note,
        box: { ...value.box },
      }),
    );
  }
  function resetBox(mode: "position" | "size" | "all"): void {
    if (
      options.isBusy() ||
      !canUseSheetPermission(options.getSheet(), "editObjects") ||
      !options.finishEditing()
    )
      return;
    const address = draft.value?.address ?? anchor(options.getAddress());
    const note = getCellNote(options.getSheet(), address);
    if (!note && !draft.value) return;
    const box = { ...(draft.value?.box ?? note?.box ?? DEFAULT_NOTE_BOX) };
    if (mode !== "size") {
      box.offsetX = DEFAULT_NOTE_BOX.offsetX;
      box.offsetY = DEFAULT_NOTE_BOX.offsetY;
    }
    if (mode !== "position") {
      box.width = DEFAULT_NOTE_BOX.width;
      box.height = DEFAULT_NOTE_BOX.height;
    }
    updateBox({ address, box });
  }
  function setAllNotesVisible(visible: boolean): void {
    if (options.isBusy() || !options.finishEditing()) return;
    allNotesHidden.value = !visible;
    hiddenNoteKeys.value = [];
    showAllNotes.value = visible;
    showActiveNote.value = visible;
  }
  function remove(address?: CellAddress): void {
    if (
      options.isBusy() ||
      !canUseSheetPermission(options.getSheet(), "editObjects") ||
      !options.finishEditing()
    )
      return;
    const sheetId = options.getSheet().id;
    const command = address
      ? createSetCellNoteCommand(options.getWorkbook(), sheetId, anchor(address), null)
      : createClearCellNotesCommand(options.getWorkbook(), sheetId, options.getSelection());
    if (command) options.execute(command);
    void nextTick(options.focus);
  }
  function navigate(address: CellAddress): void {
    if (options.isBusy() || !options.finishEditing()) return;
    allNotesHidden.value = false;
    const key = `${address.row}:${address.column}`;
    hiddenNoteKeys.value = hiddenNoteKeys.value.filter((value) => value !== key);
    options.navigate(address);
    showActiveNote.value = true;
  }
  function step(direction: -1 | 1): void {
    if (!notes.value.length) return;
    const current = anchor(options.getAddress());
    const compare = (note: CellAddress) => note.row - current.row || note.column - current.column;
    const note =
      direction === 1
        ? (notes.value.find((value) => compare(value) > 0) ?? notes.value[0]!)
        : ([...notes.value].reverse().find((value) => compare(value) < 0) ?? notes.value.at(-1)!);
    navigate({ row: note.row, column: note.column });
  }
  function toggleNote(): void {
    if (options.isBusy() || !options.finishEditing()) return;
    allNotesHidden.value = false;
    showActiveNote.value = !showActiveNote.value;
    if (showAllNotes.value) {
      const address = anchor(options.getAddress());
      const key = `${address.row}:${address.column}`;
      hiddenNoteKeys.value = showActiveNote.value
        ? hiddenNoteKeys.value.filter((value) => value !== key)
        : [...hiddenNoteKeys.value, key];
    }
  }
  function resolveAuthorPerson(workbook: Workbook): {
    person: WorkbookPerson;
    personsToUpsert?: WorkbookPerson[];
  } {
    const requested = options.getAuthor?.();
    const displayName = requested?.displayName.trim() || "Administrator";
    const existingByName = workbook.persons?.find((entry) => entry.displayName === displayName);
    const id =
      requested?.id?.trim() ||
      existingByName?.id ||
      (displayName === "Administrator"
        ? "person-local-author"
        : `person-${displayName.toLowerCase().replace(/[^a-z0-9]+/gu, "-") || "author"}`);
    const existing = getWorkbookPerson(workbook, id);
    const person: WorkbookPerson = existing ? { ...existing, displayName } : { id, displayName };
    return existing && existing.displayName === displayName
      ? { person }
      : { person, personsToUpsert: [person] };
  }

  function canModifyComments(): boolean {
    return (
      !options.isBusy() &&
      canUseSheetPermission(options.getSheet(), "editObjects") &&
      options.finishEditing()
    );
  }

  function openComment(address = options.getAddress()): void {
    if (options.isBusy() || !options.finishEditing()) return;
    commentTarget.value = { ...anchor(address) };
    commentError.value = "";
    commentOpen.value = true;
  }

  function executeCommentUpdate(
    address: CellAddress,
    nextComments: CellThreadedComment[] | null,
    personsToUpsert?: WorkbookPerson[],
  ): boolean {
    const workbook = options.getWorkbook();
    const sheet = options.getSheet();
    try {
      const ok = options.execute(
        createSetCellThreadedCommentCommand(
          workbook,
          sheet.id,
          address,
          nextComments,
          personsToUpsert,
        ),
      );
      if (ok) {
        commentError.value = "";
        return true;
      }
      commentError.value = t("review.commentFailed");
      return false;
    } catch {
      commentError.value = t("review.commentFailed");
      return false;
    }
  }

  function addComment(text: string, address = options.getAddress()): boolean {
    if (!canModifyComments()) return false;
    if (!text.trim()) {
      commentError.value = t("review.emptyComment");
      return false;
    }
    const cell = anchor(address);
    const workbook = options.getWorkbook();
    const existing = cloneCellThreadedComments(getCellThreadedComments(options.getSheet(), cell));
    if (existing?.length) {
      return replyComment(text, cell);
    }
    const { person, personsToUpsert } = resolveAuthorPerson(workbook);
    const root: CellThreadedComment = {
      id: nextCommentId(),
      personId: person.id,
      text,
      createdAt: new Date().toISOString(),
    };
    const ok = executeCommentUpdate(cell, [root], personsToUpsert);
    if (ok) {
      commentTarget.value = { ...cell };
      commentOpen.value = true;
    }
    return ok;
  }

  function replyComment(text: string, address = options.getAddress(), parentId?: string): boolean {
    if (!canModifyComments()) return false;
    if (!text.trim()) {
      commentError.value = t("review.emptyComment");
      return false;
    }
    const cell = anchor(address);
    const workbook = options.getWorkbook();
    const existing = cloneCellThreadedComments(getCellThreadedComments(options.getSheet(), cell));
    if (!existing?.length) {
      return addComment(text, cell);
    }
    const root = existing.find((comment) => !comment.parentId) ?? existing[0]!;
    const resolvedParentId =
      parentId && existing.some((comment) => comment.id === parentId) ? parentId : root.id;
    const { person, personsToUpsert } = resolveAuthorPerson(workbook);
    const reply: CellThreadedComment = {
      id: nextCommentId(),
      parentId: resolvedParentId,
      personId: person.id,
      text,
      createdAt: new Date().toISOString(),
    };
    return executeCommentUpdate(cell, [...existing, reply], personsToUpsert);
  }

  function editComment(commentId: string, text: string, address = options.getAddress()): boolean {
    if (!canModifyComments()) return false;
    if (!text.trim()) {
      commentError.value = t("review.emptyComment");
      return false;
    }
    const cell = anchor(address);
    const existing = cloneCellThreadedComments(getCellThreadedComments(options.getSheet(), cell));
    if (!existing?.length) return false;
    const targetEntry = existing.find((comment) => comment.id === commentId);
    if (!targetEntry) return false;
    if (targetEntry.text === text) {
      commentError.value = "";
      return true;
    }
    const nextComments = existing.map((comment) =>
      comment.id === commentId ? { ...comment, text } : comment,
    );
    return executeCommentUpdate(cell, nextComments);
  }

  function deleteComment(commentId: string, address = options.getAddress()): boolean {
    if (!canModifyComments()) return false;
    const cell = anchor(address);
    const existing = cloneCellThreadedComments(getCellThreadedComments(options.getSheet(), cell));
    if (!existing?.length) return false;
    const targetEntry = existing.find((comment) => comment.id === commentId);
    if (!targetEntry) return false;
    if (!targetEntry.parentId) {
      return deleteCommentThread(cell);
    }
    const nextComments = existing
      .filter((comment) => comment.id !== commentId)
      .map((comment) =>
        comment.parentId === commentId ? { ...comment, parentId: targetEntry.parentId } : comment,
      );
    return executeCommentUpdate(cell, nextComments.length ? nextComments : null);
  }

  function deleteCommentThread(address?: CellAddress): boolean {
    if (!canModifyComments()) return false;
    const workbook = options.getWorkbook();
    const sheet = options.getSheet();
    const cell = address ? anchor(address) : undefined;
    const command = cell
      ? createSetCellThreadedCommentCommand(workbook, sheet.id, cell, null)
      : createClearCellThreadedCommentsCommand(workbook, sheet.id, options.getSelection());
    if (!command) return false;
    const ok = options.execute(command);
    if (ok) {
      if (
        !cell ||
        (commentTarget.value &&
          commentTarget.value.row === cell.row &&
          commentTarget.value.column === cell.column)
      ) {
        closeComment(true);
      } else {
        void nextTick(options.focus);
      }
    }
    return ok;
  }

  function setCommentThreadResolved(resolved: boolean, address = options.getAddress()): boolean {
    if (!canModifyComments()) return false;
    const cell = anchor(address);
    const existing = cloneCellThreadedComments(getCellThreadedComments(options.getSheet(), cell));
    if (!existing?.length) return false;
    const hasExplicitRoot = existing.some((comment) => !comment.parentId);
    const nextComments = existing.map((comment, index) => {
      const isRoot = hasExplicitRoot ? !comment.parentId : index === 0;
      if (!isRoot) return comment;
      if (resolved) return { ...comment, done: true };
      const { done: _done, ...rest } = comment;
      return rest;
    });
    return executeCommentUpdate(cell, nextComments);
  }

  function toggleCommentResolved(address?: CellAddress): boolean {
    const cell = anchor(address ?? options.getAddress());
    const existing = getCellThreadedComments(options.getSheet(), cell);
    if (!existing?.length) return false;
    const root = existing.find((comment) => !comment.parentId) ?? existing[0];
    return setCommentThreadResolved(!root?.done, cell);
  }

  function navigateToComment(address: CellAddress): void {
    if (options.isBusy() || !options.finishEditing()) return;
    const cell = anchor(address);
    options.navigate(cell);
    commentTarget.value = { ...cell };
    commentError.value = "";
    commentOpen.value = true;
  }

  function stepComment(direction: -1 | 1): void {
    if (!commentThreads.value.length) return;
    const current = anchor(options.getAddress());
    const compare = (thread: CellAddress) =>
      thread.row - current.row || thread.column - current.column;
    const thread =
      direction === 1
        ? (commentThreads.value.find((value) => compare(value) > 0) ?? commentThreads.value[0]!)
        : ([...commentThreads.value].reverse().find((value) => compare(value) < 0) ??
          commentThreads.value.at(-1)!);
    navigateToComment({ row: thread.row, column: thread.column });
  }

  return {
    notes,
    draft,
    error,
    showActiveNote,
    showAllNotes,
    hiddenNoteKeys,
    displayedNoteKeys,
    getDisplayedNoteKeys,
    setAllNotesVisible,
    resetBox,
    hasNote,
    hasSelectedNotes,
    edit,
    close,
    save,
    updateBox,
    remove,
    navigate,
    step,
    toggleNote,
    commentThreads,
    persons,
    activeComments,
    hasComment,
    hasComments,
    hasSelectedComments,
    isCommentResolved,
    commentOpen,
    commentTarget,
    commentError,
    openComment,
    closeComment,
    addComment,
    replyComment,
    editComment,
    deleteComment,
    deleteCommentThread,
    setCommentThreadResolved,
    toggleCommentResolved,
    navigateToComment,
    stepComment,
  };
}
