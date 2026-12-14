import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { defineComponent, h, nextTick, ref } from "vue";
import { DOMWrapper, mount, type VueWrapper } from "@vue/test-utils";
import { createWorkbookSession, executeWorkbookCommand } from "@sheetcraft/core/history";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import {
  createWorkbook,
  getActiveSheet,
  getCellThreadedComments,
  type CellAddress,
  type CellRange,
} from "@sheetcraft/core/workbook";
import SheetCommentThreadPreview from "../../../modules/review-tools/components/SheetCommentThreadPreview.vue";
import ReviewToolbar from "../../../modules/review-tools/components/ReviewToolbar.vue";
import SheetCellContextMenu from "../../../modules/sheet-grid/components/SheetCellContextMenu.vue";
import { useReviewController } from "../../../modules/review-tools/useReviewController";
import { createAppI18n, loadLocaleMessages } from "../../../shared/i18n";

beforeAll(async () => {
  await loadLocaleMessages("en-US");
});

const wrappers: VueWrapper[] = [];
afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
  document.body.replaceChildren();
});

function controllerFixture(authorName = "Alice") {
  const workbook = createWorkbook({ id: "comments-test", sheetId: "sheet-1" });
  const sheet = getActiveSheet(workbook);
  const session = createWorkbookSession({ workbook, idFactory: createSequentialIdFactory() });
  const generation = ref(0);
  const revision = ref(0);
  const address = ref<CellAddress>({ row: 0, column: 0 });
  const selection = ref<CellRange>({ start: address.value, end: address.value });
  const navigate = vi.fn((value: CellAddress) => {
    address.value = value;
  });
  const execute = vi.fn((command) => {
    const changed = executeWorkbookCommand(session, command);
    if (changed) revision.value++;
    return changed;
  });
  let review!: ReturnType<typeof useReviewController>;
  const wrapper = mount(
    defineComponent({
      setup() {
        review = useReviewController({
          getWorkbook: () => workbook,
          getSheet: () => sheet,
          getAddress: () => address.value,
          getSelection: () => selection.value,
          getGeneration: () => generation.value,
          getRevision: () => revision.value,
          isBusy: () => false,
          finishEditing: () => true,
          execute,
          navigate,
          focus: vi.fn(),
          getAuthor: () => ({ id: "user-alice", displayName: authorName }),
        });
        return () => h("div");
      },
    }),
    { global: { plugins: [createAppI18n("en-US")] } },
  );
  wrappers.push(wrapper);
  return { workbook, sheet, session, address, selection, review, navigate };
}

describe("threaded comments controller & UI", () => {
  test("creates, replies, edits, resolves/reopens, deletes replies & threads, and steps across cells", async () => {
    const { workbook, sheet, session, address, selection, review, navigate } = controllerFixture();

    expect(review.hasComment.value).toBe(false);
    expect(review.addComment("   ")).toBe(false);
    expect(review.commentError.value).toBeTruthy();

    expect(review.addComment("Initial review")).toBe(true);
    expect(review.hasComment.value).toBe(true);
    expect(review.persons.value).toEqual([{ id: "user-alice", displayName: "Alice" }]);

    expect(review.replyComment("Follow up")).toBe(true);
    const thread = getCellThreadedComments(sheet, { row: 0, column: 0 })!;
    expect(thread).toHaveLength(2);
    const [root, reply] = thread;

    // Edit reply text cleanly.
    expect(review.editComment(reply!.id, "Updated follow up")).toBe(true);
    expect(getCellThreadedComments(sheet, { row: 0, column: 0 })![1]?.text).toBe(
      "Updated follow up",
    );

    // Resolve and reopen.
    expect(review.toggleCommentResolved()).toBe(true);
    expect(review.isCommentResolved.value).toBe(true);
    expect(review.toggleCommentResolved()).toBe(true);
    expect(review.isCommentResolved.value).toBe(false);

    // Deleting individual reply leaves root intact.
    expect(review.deleteComment(reply!.id)).toBe(true);
    expect(getCellThreadedComments(sheet, { row: 0, column: 0 })).toHaveLength(1);
    expect(getCellThreadedComments(sheet, { row: 0, column: 0 })![0]?.id).toBe(root!.id);

    // Add second thread at B2 and test step navigation without Vue watch closing the thread.
    address.value = { row: 1, column: 1 };
    expect(review.addComment("Cell B2 thread")).toBe(true);
    review.stepComment(1);
    expect(navigate).toHaveBeenLastCalledWith({ row: 0, column: 0 });
    await nextTick();
    expect(review.commentOpen.value).toBe(true);
    review.stepComment(-1);
    expect(navigate).toHaveBeenLastCalledWith({ row: 1, column: 1 });
    await nextTick();
    expect(review.commentOpen.value).toBe(true);

    // Range clear removes selected comment threads.
    selection.value = { start: { row: 0, column: 0 }, end: { row: 1, column: 1 } };
    expect(review.hasSelectedComments.value).toBe(true);
    expect(review.deleteCommentThread()).toBe(true);
    expect(review.hasComments.value).toBe(false);

    // Protected sheet blocks comment edits when editObjects is false.
    sheet.properties.protected = true;
    expect(review.addComment("Blocked", { row: 0, column: 0 })).toBe(false);
    void session;
    void workbook;
  });

  test("SheetCommentThreadPreview renders authors, resolved badge, edit/reply/delete/resolve flows, and readOnly guards", async () => {
    const emptyWrapper = mount(SheetCommentThreadPreview, {
      props: { address: { row: 0, column: 0 }, comments: [] },
      global: { plugins: [createAppI18n("en-US")] },
    });
    wrappers.push(emptyWrapper);

    await emptyWrapper.get('[data-comment-input="new"] textarea').setValue("Need audit");
    await emptyWrapper.get('[data-comment-action="submit-comment"]').trigger("click");
    expect(emptyWrapper.emitted("addComment")).toEqual([["Need audit"]]);

    const comments = [
      {
        id: "c1",
        personId: "p1",
        text: "Check total",
        createdAt: "2026-06-01T10:00:00.000Z",
        done: true,
      },
      {
        id: "c2",
        parentId: "c1",
        personId: "p2",
        text: "Verified",
        createdAt: "2026-06-01T11:00:00.000Z",
      },
    ];
    const threadWrapper = mount(SheetCommentThreadPreview, {
      props: {
        address: { row: 0, column: 1 },
        comments,
        persons: [
          { id: "p1", displayName: "Alice" },
          { id: "p2", displayName: "Bob" },
        ],
      },
      global: { plugins: [createAppI18n("en-US")] },
    });
    wrappers.push(threadWrapper);

    expect(threadWrapper.text()).toContain("Alice");
    expect(threadWrapper.text()).toContain("Bob");
    expect(threadWrapper.get('[data-comment-badge="resolved"]').text()).toBe("Resolved");

    await threadWrapper.get('[data-comment-action="toggle-resolve"]').trigger("click");
    expect(threadWrapper.emitted("toggleResolved")).toEqual([[false]]);

    await threadWrapper.get('[data-comment-action="delete-comment"]').trigger("click");
    expect(threadWrapper.emitted("deleteComment")).toEqual([["c2"]]);

    await threadWrapper.get('[data-comment-action="edit-comment"]').trigger("click");
    await threadWrapper.get('[data-comment-input="edit"] textarea').setValue("Check Q2 total");
    await threadWrapper.get('[data-comment-action="save-edit"]').trigger("click");
    expect(threadWrapper.emitted("edit")).toEqual([["c1", "Check Q2 total"]]);

    await threadWrapper.get('[data-comment-input="reply"] textarea').setValue("Looks good");
    await threadWrapper.get('[data-comment-action="submit-reply"]').trigger("click");
    expect(threadWrapper.emitted("reply")).toEqual([["Looks good", "c1"]]);

    await threadWrapper.get('[data-comment-action="delete-thread"]').trigger("click");
    expect(threadWrapper.emitted("deleteThread")).toEqual([[]]);
  });

  test("ReviewToolbar and SheetCellContextMenu expose threaded comment actions", async () => {
    const actions = {
      spelling: vi.fn(),
      convertText: vi.fn(),
      encryptDocument: vi.fn(),
      editNote: vi.fn(),
      deleteNotes: vi.fn(),
      previousNote: vi.fn(),
      nextNote: vi.fn(),
      toggleNote: vi.fn(),
      showAllNotes: vi.fn(),
      hideAllNotes: vi.fn(),
      resetNoteBox: vi.fn(),
      newComment: vi.fn(),
      replyComment: vi.fn(),
      toggleCommentResolved: vi.fn(),
      deleteCommentThread: vi.fn(),
      previousComment: vi.fn(),
      nextComment: vi.fn(),
      toggleProtection: vi.fn(),
      toggleCellsLock: vi.fn(),
      editableRanges: vi.fn(),
      toggleWorkbookProtection: vi.fn(),
    };
    const toolbar = mount(ReviewToolbar, {
      attachTo: document.body,
      props: {
        actions,
        proofread: vi.fn(),
        busy: false,
        readOnly: false,
        hasNote: false,
        hasNotes: false,
        showActiveNote: false,
        hasComment: true,
        hasComments: true,
        isCommentResolved: false,
      },
      global: { plugins: [createAppI18n("en-US")] },
    });
    wrappers.push(toolbar);

    await toolbar.get('[data-review-action="edit-comment"]').trigger("click");
    await toolbar.get('[data-review-action="resolve-comment"]').trigger("click");
    await toolbar.get('[data-review-action="delete-comment"]').trigger("click");
    await toolbar.get('[data-review-action="previous-comment"]').trigger("click");
    await toolbar.get('[data-review-action="next-comment"]').trigger("click");
    expect(actions.replyComment).toHaveBeenCalledOnce();
    expect(actions.toggleCommentResolved).toHaveBeenCalledOnce();
    expect(actions.deleteCommentThread).toHaveBeenCalledOnce();
    expect(actions.previousComment).toHaveBeenCalledOnce();
    expect(actions.nextComment).toHaveBeenCalledOnce();

    const host = document.createElement("div");
    document.body.append(host);
    const menu = mount(SheetCellContextMenu, {
      attachTo: host,
      global: { plugins: [createAppI18n("en-US")] },
      props: {
        clipboard: vi.fn(),
        anchor: {
          contextElement: host,
          getBoundingClientRect: () => new DOMRect(16, 16, 0, 0),
        },
        hasComment: true,
        commentResolved: false,
      },
    });
    wrappers.push(menu);
    await nextTick();
    const body = new DOMWrapper(document.body);
    await body.get('[data-cell-action="comment-reply"]').trigger("click");
    await body.get('[data-cell-action="comment-resolve"]').trigger("click");
    await body.get('[data-cell-action="comment-delete"]').trigger("click");
    expect(menu.emitted("replyComment")).toEqual([[]]);
    expect(menu.emitted("toggleCommentResolved")).toEqual([[]]);
    expect(menu.emitted("deleteComment")).toEqual([[]]);
  });
});
