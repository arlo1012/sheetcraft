import { flushPromises } from "@vue/test-utils";
import { describe, expect, test, vi } from "vitest";
import { getCellContent, setCellContent } from "@sheetcraft/core/workbook";
import { activeCell, mountSheetGrid, triggerCell } from "./fixture";

describe("SheetGrid read-only mode", () => {
  test("keeps navigation while preventing keyboard cell edits and clears", async () => {
    const { actions, wrapper, sheet } = mountSheetGrid({
      beforeMount: (currentSheet) =>
        setCellContent(currentSheet, { row: 0, column: 0 }, { kind: "literal", value: "locked" }),
    });
    await wrapper.setProps({ readOnly: true });
    const editor = wrapper.get("textarea.cell-editor");
    await editor.trigger("keydown", { key: "Delete" });
    await editor.trigger("keydown", { key: "x" });
    await editor.trigger("keydown", { key: "ArrowRight" });

    expect(wrapper.get('[role="grid"]').attributes("aria-readonly")).toBe("true");
    expect(getCellContent(sheet, { row: 0, column: 0 })).toEqual({
      kind: "literal",
      value: "locked",
    });
    expect(actions.cells.commitCell).not.toHaveBeenCalled();
    expect(activeCell(wrapper)).toBe("B1");
    wrapper.unmount();
  });

  test("disables write actions but leaves copy available in the cell menu", async () => {
    const { wrapper } = mountSheetGrid();
    await wrapper.setProps({ readOnly: true });
    await triggerCell(wrapper, { row: 0, column: 0 }, "contextmenu", {
      clientX: 20,
      clientY: 20,
    });
    await vi.waitFor(
      async () => {
        await flushPromises();
        expect(document.querySelector('[data-context-clipboard-action="copy"]')).not.toBeNull();
      },
      { timeout: 8000 },
    );
    const copy = document.querySelector<HTMLElement>('[data-context-clipboard-action="copy"]');
    const cut = document.querySelector<HTMLElement>('[data-context-clipboard-action="cut"]');
    const paste = document.querySelector<HTMLElement>('[data-context-clipboard-action="paste"]');
    const clear = document.querySelector<HTMLElement>('[data-cell-action="clear"]');
    expect(copy?.getAttribute("aria-disabled")).not.toBe("true");
    expect(cut?.getAttribute("aria-disabled")).toBe("true");
    expect(paste?.getAttribute("aria-disabled")).toBe("true");
    expect(clear?.getAttribute("aria-disabled")).toBe("true");
    wrapper.unmount();
  });
});
