import { nextTick } from "vue";
import { describe, expect, test } from "vitest";
import {
  DEFAULT_ROW_HEIGHT,
  getCellValue,
  setCellStyle,
  setCellValue,
} from "@sheetcraft/core/workbook";
import { activeCell, mountSheetGrid, triggerCell } from "./fixture";
import { useCellEditSession } from "../../../../../shared/cell-editing/useCellEditSession";

describe("cell editor", () => {
  test("keeps legacy serial input unless calendar editing is enabled by the host", async () => {
    const address = { row: 0, column: 0 };
    const { wrapper } = mountSheetGrid({
      beforeMount(sheet) {
        setCellStyle(sheet, address, { numberFormat: { kind: "date", code: "yyyy-mm-dd" } });
        setCellValue(sheet, address, 46376);
      },
    });
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
    await editor.trigger("keydown", { key: "F2" });
    expect(editor.element.value).toBe("46376");
  });
  test("keeps multiline drafts on canvas and uses native text for formulas and composition", async () => {
    const { wrapper } = mountSheetGrid();
    const input = wrapper.get("textarea.cell-editor");
    await input.trigger("keydown", { key: "a" });
    await input.setValue("abc");
    expect(input.classes()).toContain("has-canvas-text");
    await input.setValue("=A2");
    expect(input.classes()).not.toContain("has-canvas-text");
    await input.setValue("a\nb");
    expect(input.classes()).toContain("has-canvas-text");
    await input.setValue("abc");
    await input.trigger("compositionstart");
    expect(input.classes()).not.toContain("has-canvas-text");
  });

  test.each(["b", "i", "u", "5"] as const)(
    "promotes a plain selection to a formatted run with Ctrl+%s",
    async (key) => {
      const editSession = useCellEditSession({ onCommit: () => true });
      const { wrapper } = mountSheetGrid({ editSession });
      const input = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
      await input.trigger("keydown", { key: "a" });
      await input.setValue("abcde");
      input.element.setSelectionRange(1, 4);
      await input.trigger("keydown", { key, ctrlKey: true });
      await nextTick();
      const field = { b: "bold", i: "italic", u: "underline", "5": "strikethrough" }[key];
      expect(editSession.state.draftFontRuns).toEqual([{ start: 1, end: 4, [field]: true }]);
      expect(editSession.state.selection).toMatchObject({ start: 1, end: 4 });
      expect(wrapper.get("[data-cell-editor]").classes()).toContain("has-canvas-text");
    },
  );

  test("replaces content with printable input and commits with Enter", async () => {
    const { session, sheet, wrapper } = mountSheetGrid();
    const editor = wrapper.get("textarea.cell-editor");

    await editor.trigger("keydown", { key: "4" });
    await editor.setValue("42");
    expect(editor.classes()).toContain("is-editing");

    await editor.trigger("keydown", { key: "Enter" });
    expect(getCellValue(sheet, { row: 0, column: 0 })).toBe(42);
    expect(activeCell(wrapper)).toBe("A2");
    expect(session.history.undoStack).toHaveLength(1);
  });

  test.each(["insertLineBreak", "insertParagraph", "insertText"])(
    "cancels a native line break (%s) before Vue updates the selection after Enter",
    async (inputType) => {
      const { wrapper } = mountSheetGrid();
      const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
      await editor.trigger("keydown", { key: "1" });
      const enter = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
      editor.element.dispatchEvent(enter);
      expect(enter.defaultPrevented).toBe(true);
      const before = new InputEvent("beforeinput", {
        inputType,
        data: inputType === "insertText" ? "\n" : null,
        cancelable: true,
      });
      editor.element.dispatchEvent(before);
      expect(before.defaultPrevented).toBe(true);
      await nextTick();
      expect(activeCell(wrapper)).toBe("A2");
    },
  );

  test("a late input after Enter cannot overwrite an existing destination on blur", async () => {
    const { session, sheet, wrapper } = mountSheetGrid();
    const next = { row: 1, column: 0 };
    setCellValue(sheet, next, "keep");
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
    await editor.trigger("keydown", { key: "5" });
    await editor.trigger("keydown", { key: "Enter" });
    editor.element.value = "\n";
    editor.element.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: "\n" }));
    await nextTick();
    expect(editor.element.value).toBe("");
    expect(editor.classes()).not.toContain("is-editing");
    await editor.trigger("blur");
    expect(getCellValue(sheet, next)).toBe("keep");
    expect(session.history.undoStack).toHaveLength(1);
  });

  test("keeps explicit paste and ordinary typing available after Enter", async () => {
    const { sheet, wrapper } = mountSheetGrid();
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
    await editor.trigger("keydown", { key: "Enter" });
    editor.element.value = "\n";
    editor.element.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste" }));
    await nextTick();
    expect(editor.classes()).toContain("is-editing");
    await editor.trigger("keydown", { key: "Enter" });
    expect(getCellValue(sheet, { row: 1, column: 0 })).toBe("\n");
    await editor.setValue("next");
    await editor.trigger("keydown", { key: "Enter" });
    expect(getCellValue(sheet, { row: 2, column: 0 })).toBe("next");
  });

  test("uses Enter to navigate and F2 to edit existing content", async () => {
    const { session, sheet, wrapper } = mountSheetGrid();
    setCellValue(sheet, { row: 1, column: 0 }, "Original");
    await triggerCell(wrapper, { row: 1, column: 0 }, "mousedown", { button: 0 });

    await wrapper.get("textarea.cell-editor").trigger("keydown", { key: "Enter" });
    expect(activeCell(wrapper)).toBe("A3");
    expect(wrapper.get("textarea.cell-editor").classes()).not.toContain("is-editing");
    await wrapper.get("textarea.cell-editor").trigger("keydown", { key: "Enter", shiftKey: true });
    expect(activeCell(wrapper)).toBe("A2");
    expect(session.history.undoStack).toHaveLength(0);

    await wrapper.get("textarea.cell-editor").trigger("keydown", { key: "F2" });
    const editor = wrapper.get("textarea.cell-editor");
    expect(editor.classes()).toContain("is-editing");
    expect((editor.element as HTMLTextAreaElement).value).toBe("Original");
    await editor.setValue("Changed");
    await editor.trigger("keydown", { key: "Enter" });
    expect(getCellValue(sheet, { row: 1, column: 0 })).toBe("Changed");
    expect(activeCell(wrapper)).toBe("A3");
    expect(session.history.undoStack).toHaveLength(1);
  });

  test("edits existing content with F2 and cancels with Escape", async () => {
    const { session, sheet, wrapper } = mountSheetGrid();
    setCellValue(sheet, { row: 1, column: 1 }, "Original");

    await triggerCell(wrapper, { row: 1, column: 1 }, "mousedown", { button: 0 });
    const editor = wrapper.get("textarea.cell-editor");
    await editor.trigger("keydown", { key: "F2" });
    expect((editor.element as HTMLTextAreaElement).value).toBe("Original");

    await editor.setValue("Changed");
    await editor.trigger("keydown", { key: "Escape" });
    expect(getCellValue(sheet, { row: 1, column: 1 })).toBe("Original");
    expect(activeCell(wrapper)).toBe("B2");
    expect(session.history.undoStack).toHaveLength(0);
  });

  test("preserves explicitly escaped text after reopening and committing it", async () => {
    const { session, sheet, wrapper } = mountSheetGrid();
    const editor = wrapper.get("textarea.cell-editor");

    await editor.trigger("keydown", { key: "'" });
    await editor.setValue("'0012");
    await editor.trigger("keydown", { key: "Enter" });
    expect(getCellValue(sheet, { row: 0, column: 0 })).toBe("0012");

    await triggerCell(wrapper, { row: 0, column: 0 }, "mousedown", { button: 0 });
    await wrapper.get("textarea.cell-editor").trigger("keydown", { key: "F2" });
    expect((wrapper.get("textarea.cell-editor").element as HTMLTextAreaElement).value).toBe(
      "'0012",
    );
    await wrapper.get("textarea.cell-editor").trigger("keydown", { key: "Enter" });

    expect(getCellValue(sheet, { row: 0, column: 0 })).toBe("0012");
    expect(session.history.undoStack).toHaveLength(1);
  });

  test("commits once when selecting another cell and supports Tab traversal", async () => {
    const { session, sheet, wrapper } = mountSheetGrid();
    const editor = wrapper.get("textarea.cell-editor");

    await editor.trigger("keydown", { key: "a" });
    await triggerCell(wrapper, { row: 2, column: 3 }, "mousedown", { button: 0 });
    expect(getCellValue(sheet, { row: 0, column: 0 })).toBe("a");
    expect(activeCell(wrapper)).toBe("D3");
    expect(session.history.undoStack).toHaveLength(1);

    await wrapper.get("textarea.cell-editor").trigger("keydown", { key: "b" });
    await wrapper.get("textarea.cell-editor").trigger("keydown", { key: "Tab" });
    expect(getCellValue(sheet, { row: 2, column: 3 })).toBe("b");
    expect(activeCell(wrapper)).toBe("E3");

    await wrapper.get("textarea.cell-editor").trigger("keydown", { key: "c" });
    await wrapper.get("textarea.cell-editor").trigger("keydown", { key: "Tab", shiftKey: true });
    expect(activeCell(wrapper)).toBe("D3");
  });

  test("does not move after Tab when the shared edit session rejects validation", async () => {
    const editSession = useCellEditSession({ onCommit: () => false });
    const { wrapper } = mountSheetGrid({ editSession });
    const editor = wrapper.get("textarea.cell-editor");

    await editor.trigger("keydown", { key: "i" });
    await editor.setValue("invalid");
    await editor.trigger("keydown", { key: "Tab" });

    expect(activeCell(wrapper)).toBe("A1");
    expect((editor.element as HTMLTextAreaElement).value).toBe("invalid");
    expect(editor.classes()).toContain("is-editing");
    expect((wrapper.vm as unknown as { flushPendingEdit: () => boolean }).flushPendingEdit()).toBe(
      false,
    );
  });

  test("only a plain Enter marks a commit as warning confirmation", async () => {
    const commits: Array<{ input: string; confirmPendingWarning?: boolean }> = [];
    const editSession = useCellEditSession({
      onCommit: (payload) => {
        commits.push(payload);
      },
    });
    const { wrapper } = mountSheetGrid({ editSession });
    const editor = wrapper.get("textarea.cell-editor");

    await editor.trigger("keydown", { key: "a" });
    await editor.setValue("plain");
    await editor.trigger("keydown", { key: "Enter" });
    expect(commits).toHaveLength(1);
    expect(commits[0]).toMatchObject({
      address: { row: 0, column: 0 },
      input: "plain",
      confirmPendingWarning: true,
    });

    await editor.trigger("keydown", { key: "b" });
    await editor.setValue("tab");
    await editor.trigger("keydown", { key: "Tab" });
    await editor.trigger("keydown", { key: "c" });
    await editor.setValue("repeat");
    await editor.trigger("keydown", { key: "Enter", repeat: true });
    expect(commits).toHaveLength(3);
    expect(commits[1]).toMatchObject({ address: { row: 1, column: 0 }, input: "tab" });
    expect(commits[1]?.confirmPendingWarning).toBeUndefined();
    expect(commits[2]).toMatchObject({ address: { row: 1, column: 1 }, input: "repeat" });
    expect(commits[2]?.confirmPendingWarning).toBeUndefined();
  });

  test("keeps editing when the editor itself receives a pointer event", async () => {
    const { session, sheet, wrapper } = mountSheetGrid();
    const editor = wrapper.get("textarea.cell-editor");

    await editor.trigger("keydown", { key: "a" });
    await editor.trigger("mousedown", { button: 0 });
    await editor.setValue("ab");

    expect(editor.classes()).toContain("is-editing");
    expect(getCellValue(sheet, { row: 0, column: 0 })).toBeNull();
    expect(session.history.undoStack).toHaveLength(0);
  });

  test("keeps an in-progress editor mounted when its cell scrolls outside the viewport", async () => {
    const { session, wrapper } = mountSheetGrid();
    const editor = wrapper.get("textarea.cell-editor");
    const scroller = wrapper.get(".sheet-grid__scroller");

    await editor.trigger("keydown", { key: "d" });
    await editor.setValue("Draft");
    (scroller.element as HTMLDivElement).scrollTop = 1_200;
    await scroller.trigger("scroll");

    expect((wrapper.get("textarea.cell-editor").element as HTMLTextAreaElement).value).toBe(
      "Draft",
    );
    expect(wrapper.get("textarea.cell-editor").classes()).toContain("is-editing");
    expect(session.history.undoStack).toHaveLength(0);
  });

  test("inserts a line break with Alt+Enter and commits it with plain Enter", async () => {
    const { session, sheet, wrapper } = mountSheetGrid();
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");

    await editor.trigger("keydown", { key: "F2" });
    await editor.setValue("firstXXsecond");
    editor.element.setSelectionRange(5, 7);
    await editor.trigger("keydown", { key: "Enter", altKey: true });

    expect(editor.element.value).toBe("first\nsecond");
    expect(editor.element.selectionStart).toBe(6);
    expect(editor.classes()).toContain("is-editing");
    expect(activeCell(wrapper)).toBe("A1");
    expect(getCellValue(sheet, { row: 0, column: 0 })).toBeNull();
    expect(session.history.undoStack).toHaveLength(0);

    await editor.trigger("keydown", { key: "Enter" });
    expect(getCellValue(sheet, { row: 0, column: 0 })).toBe("first\nsecond");
    expect(activeCell(wrapper)).toBe("A2");
    expect(session.history.undoStack).toHaveLength(1);
  });

  test("grows the canvas draft across columns and rows without resizing the sheet", async () => {
    const { wrapper, sheet } = mountSheetGrid();
    const editor = wrapper.get("textarea.cell-editor");
    const frame = wrapper.get<HTMLElement>("[data-cell-editor-frame]");
    const width = Number.parseFloat(frame.element.style.width);
    const heights = [...sheet.rowHeights];
    await editor.trigger("keydown", { key: "F2" });
    await editor.setValue("first line\n\nsecond line with more content");
    await nextTick();
    expect(editor.classes()).toContain("has-canvas-text");
    expect(frame.classes()).not.toContain("is-expanded");
    expect(Number.parseFloat(frame.element.style.width)).toBeGreaterThan(width);
    expect(Number.parseFloat(frame.element.style.height)).toBeGreaterThan(DEFAULT_ROW_HEIGHT * 2);
    expect([...sheet.rowHeights]).toEqual(heights);
  });

  test("temporarily covers an occupied neighbour during editing and IME without changing its value", async () => {
    const { wrapper, sheet } = mountSheetGrid();
    setCellValue(sheet, { row: 0, column: 1 }, "occupied");
    await nextTick();
    const editor = wrapper.get("textarea.cell-editor");
    const frame = wrapper.get<HTMLElement>("[data-cell-editor-frame]");
    const width = frame.element.style.width;
    await editor.trigger("keydown", { key: "F2" });
    await editor.setValue("a long draft reaching into the next column");
    await nextTick();
    expect(parseFloat(frame.element.style.width)).toBeGreaterThan(parseFloat(width));
    expect(getCellValue(sheet, { row: 0, column: 1 })).toBe("occupied");
    await editor.trigger("compositionstart");
    await editor.setValue("a long draft reaching into the next column ni");
    await nextTick();
    expect(parseFloat(frame.element.style.width)).toBeGreaterThan(parseFloat(width));
    expect(getCellValue(sheet, { row: 0, column: 1 })).toBe("occupied");
    expect(frame.classes()).not.toContain("is-expanded");
    expect(editor.classes()).not.toContain("has-canvas-text");
  });

  test("expands the native formula overlay right and down without changing row geometry", async () => {
    const { wrapper } = mountSheetGrid();
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
    const frame = wrapper.get<HTMLElement>("[data-cell-editor-frame]");
    const initialWidth = Number.parseFloat(frame.element.style.width);

    Object.defineProperties(editor.element, {
      scrollWidth: { configurable: true, get: () => 240 },
      scrollHeight: { configurable: true, get: () => 72 },
    });
    await editor.trigger("keydown", { key: "F2" });
    await editor.setValue("=first line\nsecond line with more content");
    await nextTick();

    expect(frame.classes()).toContain("is-expanded");
    expect(Number.parseFloat(frame.element.style.width)).toBe(248);
    expect(Number.parseFloat(frame.element.style.width)).toBeGreaterThan(initialWidth);
    expect(Number.parseFloat(frame.element.style.height)).toBeGreaterThan(DEFAULT_ROW_HEIGHT);
    const anchor = wrapper.get<HTMLElement>("[data-cell-editor-anchor]");
    expect(frame.element.parentElement).toBe(anchor.element);
  });
});
