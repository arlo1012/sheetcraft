import { describe, expect, test } from "vitest";
import { getCellStyle, getCellValue, setCellStyle, setCellValue } from "@sheetcraft/core/workbook";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createTestClipboardEvent } from "./clipboard-fixture";
import { mountSheetGrid, triggerCell } from "./fixture";

describe("protected sheet editing", () => {
  test("native paste keeps protected input styles and rejects a mixed editable and locked range atomically", async () => {
    const input = { row: 0, column: 0 };
    const locked = { row: 0, column: 1 };
    const allowed = { row: 0, column: 2 };
    const { session, sheet, wrapper } = mountSheetGrid({
      beforeMount(sheet) {
        setCellValue(sheet, input, "before");
        setCellStyle(sheet, input, { unlocked: true, italic: true });
        setCellValue(sheet, locked, "locked");
        sheet.properties.protected = true;
        sheet.protection = {
          editableRanges: [{ name: "Allowed", range: { start: allowed, end: allowed } }],
        };
      },
    });
    try {
      await wrapper.setProps({ readOnly: true });
      const before = serializeWorkbook(session.workbook);
      const editor = wrapper.get("textarea.cell-editor");
      const paste = async (text: string) => {
        editor.element.dispatchEvent(
          createTestClipboardEvent("paste", new Map([["text/plain", text]])).event,
        );
        await wrapper.vm.$nextTick();
      };

      await paste("changed\toverwrite");
      expect(serializeWorkbook(session.workbook)).toEqual(before);
      expect(session.history.undoStack).toHaveLength(0);

      await paste("changed");
      expect(getCellValue(sheet, input)).toBe("changed");
      expect(getCellStyle(sheet, input)).toEqual({ unlocked: true, italic: true });
      await triggerCell(wrapper, allowed, "mousedown", { button: 0 });
      await paste("exception");
      expect(getCellValue(sheet, allowed)).toBe("exception");
      expect(getCellValue(sheet, locked)).toBe("locked");
      expect(session.history.undoStack).toHaveLength(2);

      await editor.trigger("keydown", { key: "z", ctrlKey: true });
      await editor.trigger("keydown", { key: "z", ctrlKey: true });
      expect(serializeWorkbook(session.workbook)).toEqual(before);
    } finally {
      wrapper.unmount();
    }
  });

  test("edits unlocked and allowed-range cells while preventing locked-cell keyboard edits", async () => {
    const { sheet, wrapper } = mountSheetGrid({
      beforeMount(sheet) {
        sheet.properties.protected = true;
        sheet.cells.set("0:0", { style: { unlocked: true } });
        sheet.protection = {
          editableRanges: [
            { name: "Input", range: { start: { row: 0, column: 2 }, end: { row: 0, column: 2 } } },
          ],
        };
      },
    });
    await wrapper.setProps({ readOnly: true });
    const editor = wrapper.get("textarea.cell-editor");
    await editor.trigger("keydown", { key: "4" });
    await editor.setValue("42");
    await editor.trigger("keydown", { key: "Enter" });
    expect(getCellValue(sheet, { row: 0, column: 0 })).toBe(42);
    await triggerCell(wrapper, { row: 0, column: 1 }, "mousedown", { button: 0 });
    await editor.trigger("keydown", { key: "F2" });
    expect(editor.classes()).not.toContain("is-editing");
    await triggerCell(wrapper, { row: 0, column: 2 }, "mousedown", { button: 0 });
    await editor.trigger("keydown", { key: "F2" });
    expect(editor.classes()).toContain("is-editing");
    await editor.setValue("Allowed");
    await editor.trigger("keydown", { key: "Enter" });
    expect(getCellValue(sheet, { row: 0, column: 2 })).toBe("Allowed");
    wrapper.unmount();
  });
});
