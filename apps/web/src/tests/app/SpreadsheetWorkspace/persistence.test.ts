import { DOMWrapper, flushPromises, mount } from "@vue/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { serializeWorkbook, type WorkbookSnapshot } from "@sheetcraft/core/serialization";
import { createWorkbook, getActiveSheet, setCellValue } from "@sheetcraft/core/workbook";
import SpreadsheetWorkspace from "../../../app/SpreadsheetWorkspace.vue";
import SheetGrid from "../../../modules/sheet-grid/components/SheetGrid.vue";
import WorkbookFileActions from "../../../modules/workbook-persistence/components/WorkbookFileActions.vue";
import WorkbookFileFeedback from "../../../modules/workbook-persistence/components/WorkbookFileFeedback.vue";
import {
  WorkbookStoreError,
  type WorkbookStore,
} from "../../../modules/workbook-persistence/workbookStore";
import { createAppI18n } from "../../../shared/i18n";

const mounted: Array<{ unmount(): void }> = [];

function snapshotWithValue(value: string | number): WorkbookSnapshot {
  const workbook = createWorkbook({ idFactory: createSequentialIdFactory() });
  setCellValue(getActiveSheet(workbook), { row: 0, column: 0 }, value);
  return serializeWorkbook(workbook);
}

function createStore(snapshot?: WorkbookSnapshot) {
  return {
    load: vi.fn(async () => (snapshot ? { revision: 1, savedAt: 1, snapshot } : undefined)),
    save: vi.fn(async (_snapshot: WorkbookSnapshot, revision: number | undefined) => ({
      revision: (revision ?? 0) + 1,
      savedAt: 2,
    })),
    replace: vi.fn(async (_snapshot: WorkbookSnapshot) => ({ revision: 2, savedAt: 2 })),
  } satisfies WorkbookStore;
}

async function mountWorkspace(store: WorkbookStore = createStore()) {
  const wrapper = mount(SpreadsheetWorkspace, {
    props: { workbookStore: store },
    attachTo: document.body,
    global: { plugins: [createAppI18n("en-US")] },
  });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

function activeCellAddress(
  wrapper: Awaited<ReturnType<typeof mountWorkspace>>,
): string | undefined {
  return wrapper.get("textarea.cell-editor").attributes("data-cell-editor");
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

describe("workspace persistence integration", () => {
  test("downloads the original unreadable snapshot without exporting the blank workspace", async () => {
    const store = createStore();
    store.load.mockRejectedValue(new WorkbookStoreError("invalid-record"));
    const original = '{"version":999,"unrecognized":"raw"';
    const readRecoverySnapshot = vi.fn(async () => original);
    const wrapper = await mountWorkspace({ ...store, readRecoverySnapshot });
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:recovery");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      await wrapper.get('[data-workbook-file="recover"]').trigger("click");
      await flushPromises();
      document.querySelector<HTMLElement>('[data-workbook-file="original"]')!.click();
      await flushPromises();
      expect(readRecoverySnapshot).toHaveBeenCalledOnce();
      expect(click).toHaveBeenCalledOnce();
      expect(await (create.mock.calls[0]![0] as Blob).text()).toBe(original);
      expect(store.save).not.toHaveBeenCalled();
      expect(store.replace).not.toHaveBeenCalled();
    } finally {
      create.mockRestore();
      click.mockRestore();
    }
  });

  test("allows a local version to be selected and confirmed from the damaged document menu", async () => {
    const store = createStore();
    store.load.mockRejectedValue(new WorkbookStoreError("invalid-record"));
    const history = {
      list: vi.fn(async () => [
        { id: "prior", savedAt: 100, revision: 3, reason: "auto" as const },
      ]),
      read: vi.fn(async () => ({
        savedAt: 100,
        revision: 3,
        snapshot: snapshotWithValue("recovered"),
      })),
      restore: vi.fn(async () => ({ revision: 5, savedAt: 200 })),
    };
    const wrapper = await mountWorkspace({ ...store, history });
    await wrapper.get('[data-workbook-file="recover"]').trigger("click");
    await flushPromises();
    document.querySelector<HTMLElement>('[data-workbook-file="history"]')!.click();
    await flushPromises();
    expect(document.body.textContent).toContain("Version 3");
    const feedback = wrapper.getComponent(WorkbookFileFeedback);
    feedback.vm.$emit("confirm");
    await flushPromises();
    expect(history.restore).not.toHaveBeenCalled();
    feedback.vm.$emit("cancel");
    await flushPromises();
    expect(history.read).not.toHaveBeenCalled();
    wrapper.getComponent(WorkbookFileActions).vm.$emit("history");
    await flushPromises();
    document.querySelector<HTMLElement>('[data-workbook-version="3"]')!.click();
    await flushPromises();
    const confirm = [...document.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Restore selected version"),
    );
    expect(confirm?.disabled).toBe(false);
    confirm!.click();
    await flushPromises();
    expect(history.restore).toHaveBeenCalledWith("prior", undefined);
    expect(wrapper.get<HTMLTextAreaElement>("[data-formula-input]").element.value).toBe(
      "recovered",
    );
    expect(wrapper.find('[data-workbook-file="recover"]').exists()).toBe(false);
    expect(wrapper.get("[data-save-status]").attributes("data-save-status")).toBe("saved");
  });

  test("only an approved selection proposal reaches the saved workbook and ribbon history", async () => {
    const store = createStore(snapshotWithValue(4.75));
    const wrapper = await mountWorkspace(store);
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
    // A fallback A1 address during initial load cannot authorize a selection.
    expect(() => wrapper.vm.extensions.openNumberSelection()).toThrow("selection-unavailable");
    await editor.trigger("keydown", { key: "ArrowDown" });
    await editor.trigger("keydown", { key: "ArrowUp" });
    const grant = wrapper.vm.extensions.openNumberSelection();
    grant.tools.previewTruncate(grant.tools.readNumbers().revision);
    expect(store.save).not.toHaveBeenCalled();
    expect(wrapper.get<HTMLTextAreaElement>("[data-formula-input]").element.value).toBe("4.75");
    grant.approve(grant.review()!.planId);
    await editor.trigger("keydown", { key: "s", ctrlKey: true });
    await flushPromises();
    expect(store.save).toHaveBeenCalledTimes(1);
    expect(store.save.mock.calls[0]![0]).toMatchObject({
      sheets: [{ cells: [{ content: { kind: "literal", value: 4 } }] }],
    });
    await wrapper.get('[data-ribbon-action="undo"]').trigger("click");
    expect(wrapper.get<HTMLTextAreaElement>("[data-formula-input]").element.value).toBe("4.75");
  });

  test("offers confirmed blank recovery without a JSON file and resumes saving", async () => {
    const store = createStore();
    store.load.mockRejectedValue(new WorkbookStoreError("invalid-record"));
    const wrapper = await mountWorkspace(store);
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
    await editor.trigger("keydown", { key: "k" });
    await editor.setValue("keep until confirmed");

    await wrapper.get('[data-workbook-file="recover"]').trigger("click");
    await flushPromises();
    const resetItem = document.querySelector<HTMLElement>('[data-workbook-file="reset"]');
    expect(resetItem?.textContent).toContain("Discard old data and start blank");
    resetItem!.click();
    await flushPromises();
    expect(wrapper.findComponent(WorkbookFileFeedback).props("confirmation")).toBe("reset");
    expect(document.body.textContent).toContain("This cannot be undone.");
    expect(store.replace).not.toHaveBeenCalled();
    wrapper.findComponent(WorkbookFileFeedback).vm.$emit("cancel");
    await flushPromises();
    expect(store.replace).not.toHaveBeenCalled();
    expect(wrapper.get<HTMLTextAreaElement>("[data-formula-input]").element.value).toBe(
      "keep until confirmed",
    );

    wrapper.findComponent(WorkbookFileActions).vm.$emit("reset");
    await flushPromises();
    wrapper.findComponent(WorkbookFileFeedback).vm.$emit("confirm");
    await flushPromises();
    expect(store.replace).toHaveBeenCalledOnce();
    expect(store.replace.mock.calls[0]![0]).toMatchObject({ sheets: [{ cells: [] }] });
    expect(wrapper.get<HTMLTextAreaElement>("[data-formula-input]").element.value).toBe("");
    expect(wrapper.find('[data-workbook-file="recover"]').exists()).toBe(false);
    expect(wrapper.get("[data-save-status]").attributes("data-save-status")).toBe("saved");
  });

  test.each(["commit", "cancel"])("protects a note draft until explicit %s", async (action) => {
    const store = createStore(snapshotWithValue(42));
    const wrapper = await mountWorkspace(store);
    const grid = wrapper.getComponent(SheetGrid);
    grid.props("actions").notes.edit({ row: 0, column: 0 });
    const selector = ".sheet-cell-note__text-input";
    await vi.waitFor(() => expect(document.querySelector(selector)).not.toBeNull());
    const editor = new DOMWrapper(document.querySelector<HTMLTextAreaElement>(selector)!);
    await editor.setValue("Keep this note");
    await editor.trigger("keydown", { key: "s", ctrlKey: true });
    await flushPromises();
    expect.soft(wrapper.getComponent(WorkbookFileActions).props("feedback")).toEqual({
      key: "persistence.finishEditing",
      error: true,
    });
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);
    window.dispatchEvent(new Event("pagehide"));
    await flushPromises();
    expect(store.save).not.toHaveBeenCalled();
    expect(editor.element.value).toBe("Keep this note");

    await editor.trigger(
      "keydown",
      action === "commit" ? { key: "Enter", ctrlKey: true } : { key: "Escape" },
    );
    expect(grid.props("noteDraft")).toBeUndefined();
    await wrapper.get("textarea.cell-editor").trigger("keydown", { key: "s", ctrlKey: true });
    await flushPromises();
    if (action === "commit") {
      expect(store.save).toHaveBeenCalledOnce();
      expect(store.save.mock.calls[0]![0].sheets[0]!.cells[0]!.note?.text).toBe("Keep this note");
    } else expect(store.save).not.toHaveBeenCalled();
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
  });

  test("saves the pending grid draft with Ctrl+S without moving the selection", async () => {
    const store = createStore();
    const wrapper = await mountWorkspace(store);
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
    await editor.trigger("keydown", { key: "d" });
    await editor.setValue("draft");
    await editor.trigger("keydown", { key: "s", ctrlKey: true });
    await flushPromises();

    expect(store.save).toHaveBeenCalledTimes(1);
    expect(store.save.mock.calls[0]![0]).toMatchObject({
      sheets: [{ cells: [{ content: { kind: "literal", value: "draft" } }] }],
    });
    expect(activeCellAddress(wrapper)).toBe("A1");
    expect(wrapper.get("[data-save-status]").attributes("data-save-status")).toBe("saved");
  });

  test("saves the current formula-bar draft and waits for IME composition to finish", async () => {
    const store = createStore();
    const wrapper = await mountWorkspace(store);
    const formula = wrapper.get<HTMLTextAreaElement>("[data-formula-input]");
    await formula.trigger("focus");
    await formula.trigger("compositionstart");
    await formula.setValue("中文");
    await formula.trigger("keydown", { key: "s", metaKey: true });
    await flushPromises();

    expect(store.save).not.toHaveBeenCalled();
    expect(wrapper.get('[data-workbook-file="feedback"]').attributes("aria-label")).toContain(
      "composition",
    );

    await formula.trigger("compositionend", { data: "中文" });
    await formula.trigger("keydown", { key: "s", metaKey: true });
    await flushPromises();
    expect(store.save.mock.calls[0]![0]).toMatchObject({
      sheets: [{ cells: [{ content: { kind: "literal", value: "中文" } }] }],
    });
  });

  test("confirms import before replacing the same sheet ID and resets old view state", async () => {
    const store = createStore(snapshotWithValue("original"));
    const wrapper = await mountWorkspace(store);
    const address = wrapper.get<HTMLInputElement>("[data-address-input]");
    await address.setValue("C3");
    await wrapper.get('[aria-label="Go to cell"]').trigger("submit");
    expect(activeCellAddress(wrapper)).toBe("C3");
    const file = { text: async () => JSON.stringify(snapshotWithValue("imported")) };
    wrapper.findComponent(WorkbookFileActions).vm.$emit("importJson", file);
    await flushPromises();

    expect(store.replace).not.toHaveBeenCalled();
    expect(wrapper.findComponent(WorkbookFileFeedback).props("confirmation")).toBe("import");
    wrapper.findComponent(WorkbookFileFeedback).vm.$emit("confirm");
    await flushPromises();

    expect(store.replace).toHaveBeenCalledTimes(1);
    expect(activeCellAddress(wrapper)).toBe("A1");
    expect(wrapper.find("[data-sheet-canvas]").exists()).toBe(true);
    expect(wrapper.get<HTMLTextAreaElement>("[data-formula-input]").element.value).toBe("imported");
    expect(wrapper.find('[data-workbook-file="feedback"]').exists()).toBe(false);
  });

  test("invalid snapshots leave the current document and saved record untouched", async () => {
    const store = createStore(snapshotWithValue("safe"));
    const wrapper = await mountWorkspace(store);
    wrapper.findComponent(WorkbookFileActions).vm.$emit("importJson", {
      text: async () => JSON.stringify({ version: 999 }),
    });
    await flushPromises();

    expect(store.replace).not.toHaveBeenCalled();
    expect(wrapper.findComponent(WorkbookFileFeedback).props("confirmation")).toBeUndefined();
    expect(wrapper.get<HTMLTextAreaElement>("[data-formula-input]").element.value).toBe("safe");
    expect(wrapper.get('[data-workbook-file="feedback"]').attributes("aria-label")).toContain(
      "unsupported version",
    );
  });
});
