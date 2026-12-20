import { DOMWrapper, flushPromises, mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  deserializeWorkbook,
  serializeWorkbook,
  type WorkbookSnapshot,
} from "@sheetcraft/core/serialization";
import {
  createWorkbook,
  getActiveSheet,
  getCellComputedValue,
  getCellContent,
  getCellStyle,
  setCellContent,
  setCellStyle,
  setCellValue,
} from "@sheetcraft/core/workbook";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { getFormulaFunctionMetadata } from "@sheetcraft/core/formula";
import SpreadsheetWorkspace from "../../../app/SpreadsheetWorkspace.vue";
import SheetSurface from "../../../modules/sheet-grid/components/SheetSurface.vue";
import type { WorkbookStore } from "../../../modules/workbook-persistence/workbookStore";
import { createAppI18n } from "../../../shared/i18n";
import { readTextDomSelection } from "../../../shared/cell-editing/text-dom-selection";
import { browserCellTextMeasurer } from "../../../shared/cell-text/text-metrics";
import { layoutCellText } from "../../../shared/cell-text/text-presentation";
import { createTestClipboardEvent } from "../../modules/sheet-grid/components/SheetGrid/clipboard-fixture";
import { triggerCanvasCell } from "../canvas-interaction";

const mounted: Array<{ unmount(): void }> = [];

function createFormulaFixture(): WorkbookSnapshot {
  const workbook = createWorkbook({ idFactory: createSequentialIdFactory() });
  const sheet = getActiveSheet(workbook);
  setCellValue(sheet, { row: 0, column: 1 }, 1);
  setCellValue(sheet, { row: 0, column: 2 }, 2);
  setCellValue(sheet, { row: 1, column: 1 }, 3);
  setCellValue(sheet, { row: 1, column: 2 }, 4);
  return serializeWorkbook(workbook);
}

function createMemoryStore(initialSnapshot?: WorkbookSnapshot) {
  let record = initialSnapshot ? { revision: 1, savedAt: 1, snapshot: initialSnapshot } : undefined;
  const store = {
    load: vi.fn(async () => record),
    save: vi.fn(async (snapshot: WorkbookSnapshot, revision: number | undefined) => {
      record = { revision: (revision ?? 0) + 1, savedAt: 1, snapshot };
      return { revision: record.revision, savedAt: record.savedAt };
    }),
    replace: vi.fn(async (snapshot: WorkbookSnapshot) => {
      record = { revision: (record?.revision ?? 0) + 1, savedAt: 1, snapshot };
      return { revision: record.revision, savedAt: record.savedAt };
    }),
  } satisfies WorkbookStore;
  return { store, getRecord: () => record };
}

async function mountWorkspace(store: WorkbookStore) {
  const wrapper = mount(SpreadsheetWorkspace, {
    attachTo: document.body,
    props: { workbookStore: store },
    global: { plugins: [createAppI18n("en-US")] },
  });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

function dispatchPointer(type: "pointermove" | "pointerup", options: MouseEventInit): void {
  const bounds = document.querySelector(".sheet-grid__scroller")!.getBoundingClientRect();
  const event = new MouseEvent(type, {
    ...options,
    clientX: (options.clientX ?? 0) + bounds.left,
    clientY: (options.clientY ?? 0) + bounds.top,
  }) as PointerEvent;
  Object.defineProperty(event, "pointerId", { value: 1 });
  window.dispatchEvent(event);
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

describe("workspace formula authoring", () => {
  test("undoing an editor paste restores a manually entered date as numeric input", async () => {
    const workbook = createWorkbook({ idFactory: createSequentialIdFactory() });
    const sheet = getActiveSheet(workbook);
    const address = { row: 0, column: 0 };
    setCellStyle(sheet, address, { numberFormat: { kind: "date", code: "yyyy-mm-dd" } });
    const wrapper = await mountWorkspace(createMemoryStore(serializeWorkbook(workbook)).store);
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
    await editor.trigger("keydown", { key: "F2" });
    await editor.setValue("2026-12-20");
    editor.element.value = "pasted";
    editor.element.dispatchEvent(
      new InputEvent("input", { inputType: "insertFromPaste", bubbles: true }),
    );
    await nextTick();
    editor.element.dispatchEvent(
      new InputEvent("beforeinput", { inputType: "historyUndo", bubbles: true, cancelable: true }),
    );
    await nextTick();
    expect(editor.element.value).toBe("2026-12-20");
    await editor.trigger("keydown", { key: "Enter" });
    expect(wrapper.getComponent(SheetSurface).props("display").getComputedValue(address)).toBe(
      46376,
    );
  });

  test("local font changes alone leave an existing numeric calendar value intact", async () => {
    const workbook = createWorkbook({ idFactory: createSequentialIdFactory() });
    const sheet = getActiveSheet(workbook);
    const address = { row: 0, column: 0 };
    const value = 46376.6278356481;
    setCellStyle(sheet, address, { numberFormat: { kind: "date", code: "yyyy-mm-dd" } });
    setCellValue(sheet, address, value);
    const wrapper = await mountWorkspace(createMemoryStore(serializeWorkbook(workbook)).store);
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
    const display = () => wrapper.getComponent(SheetSurface).props("display");
    const revision = display().revision;
    await editor.trigger("keydown", { key: "F2" });
    editor.element.setSelectionRange(0, 4);
    await editor.trigger("keydown", { key: "b", ctrlKey: true });
    const rich = wrapper.get('[data-cell-editor="A1"][contenteditable]');
    await rich.trigger("keydown", { key: "Enter" });
    expect(display().getComputedValue(address)).toBe(value);
    expect(display().revision).toBe(revision);
  });

  test("edits calendar values on both surfaces and preserves existing date-shaped text", async () => {
    const workbook = createWorkbook({ idFactory: createSequentialIdFactory() });
    const sheet = getActiveSheet(workbook);
    const first = { row: 0, column: 0 };
    const second = { row: 0, column: 1 };
    const validated = { row: 0, column: 2 };
    const wpsMinute = { row: 0, column: 3 };
    const wpsSecond = { row: 0, column: 4 };
    const existingSerial = 46_376.99999999999;
    const existingText = "2026-12-20";
    setCellStyle(sheet, first, { numberFormat: { kind: "date", code: "yyyy-mm-dd" } });
    const customDate = {
      numberFormat: { kind: "custom", code: "yyyy-mm-dd hh:mm:ss" },
    } as const;
    setCellStyle(sheet, second, customDate);
    setCellStyle(sheet, validated, customDate);
    setCellStyle(sheet, wpsMinute, customDate);
    setCellStyle(sheet, wpsSecond, customDate);
    setCellValue(sheet, first, existingSerial);
    setCellValue(sheet, second, existingText);
    setCellValue(sheet, wpsMinute, 46_376.6277777778);
    setCellValue(sheet, wpsSecond, 46_376.6278356481);
    sheet.dataValidations = [
      {
        id: "date",
        range: { start: validated, end: validated },
        type: "date",
        operator: "between",
        formula1: "46376",
        formula2: "46377",
        allowBlank: false,
      },
    ];
    const wrapper = await mountWorkspace(createMemoryStore(serializeWorkbook(workbook)).store);
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
    const formula = wrapper.get<HTMLTextAreaElement>("[data-formula-input]");
    const display = () => wrapper.getComponent(SheetSurface).props("display");
    const revision = display().revision;
    const existingInput = formula.element.value;
    expect(existingInput).toBe("2026-12-20 23:59:59.999");
    await editor.trigger("keydown", { key: "F2" });
    expect(editor.element.value).toBe(existingInput);
    await editor.trigger("keydown", { key: "Enter" });
    expect(display().revision).toBe(revision);
    expect(display().getComputedValue(first)).toBe(existingSerial);

    await triggerCanvasCell(wrapper, wpsMinute, "mousedown", { button: 0 });
    await editor.trigger("keydown", { key: "F2" });
    expect(editor.element.value).toBe("2026-12-20 15:04");
    await editor.trigger("keydown", { key: "Enter" });
    expect(display().getComputedValue(wpsMinute)).toBe(46_376.6277777778);

    await triggerCanvasCell(wrapper, wpsSecond, "mousedown", { button: 0 });
    formula.element.focus();
    expect(formula.element.value).toBe("2026-12-20 15:04:05");
    await formula.trigger("keydown", { key: "Enter" });
    expect(display().getComputedValue(wpsSecond)).toBe(46_376.6278356481);
    expect(display().revision).toBe(revision);

    await triggerCanvasCell(wrapper, second, "mousedown", { button: 0 });
    expect(formula.element.value).toBe(`'${existingText}`);
    await editor.trigger("keydown", { key: "F2" });
    expect(editor.element.value).toBe(`'${existingText}`);
    await editor.trigger("keydown", { key: "Enter" });
    expect(display().getComputedValue(second)).toBe(existingText);

    await triggerCanvasCell(wrapper, validated, "mousedown", { button: 0 });
    formula.element.focus();
    await formula.setValue("2026/12/20 15:04");
    await formula.trigger("keydown", { key: "Enter" });
    expect(display().getComputedValue(validated)).toBe(46_376 + 54_240 / 86_400);
    expect(display().getComputedValue(first)).toBe(existingSerial);
    expect(display().getComputedValue(second)).toBe(existingText);
    await editor.trigger("keydown", { key: "z", ctrlKey: true });
    expect(display().getComputedValue(validated)).toBeNull();

    await triggerCanvasCell(wrapper, first, "mousedown", { button: 0 });
    await editor.trigger("keydown", { key: "F2" });
    await editor.setValue("2024-02-29");
    await editor.trigger("keydown", { key: "Enter" });
    expect(display().getComputedValue(first)).toBe(45_351);
    await editor.trigger("keydown", { key: "z", ctrlKey: true });
    expect(display().getComputedValue(first)).toBe(existingSerial);
  });

  test.each([100, 125, 150])(
    "hits a mixed-script rich-text caret in a frozen cell at zoom %i and preserves the formula bar and undo",
    async (zoom) => {
      const workbook = createWorkbook({ idFactory: createSequentialIdFactory() });
      const sheet = getActiveSheet(workbook);
      const address = { row: 0, column: 0 };
      const text = "Ae\u0301中 longer text that can wrap or overflow";
      const fontRuns = [{ start: 1, end: 3, bold: true }];
      const wrapped = zoom === 125;
      sheet.freezePanes = { rows: 1, columns: 1 };
      sheet.rowHeights.set(0, wrapped ? 68 : 28);
      setCellStyle(sheet, address, {
        verticalAlign: "top",
        ...(wrapped ? { wrapText: true } : {}),
      });
      setCellContent(sheet, address, { kind: "literal", value: text, fontRuns });
      const wrapper = await mountWorkspace(createMemoryStore(serializeWorkbook(workbook)).store);
      await wrapper.get<HTMLInputElement>('input[type="range"]').setValue(String(zoom));

      const surface = wrapper.getComponent(SheetSurface);
      const frame = surface.props("frame");
      const rect = frame.layout.getCellViewportRect(address)!;
      expect(frame.scale).toBe(zoom / 100);
      expect(wrapper.get("[data-editor-pane]").attributes("data-editor-pane")).toBe("topLeft");
      const anchor = wrapper.get<HTMLElement>("[data-cell-editor-anchor]").element;
      const left = (frame.body.x + rect.x) * frame.scale;
      const top = (frame.body.y + rect.y) * frame.scale;
      vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(new DOMRect(left, top, 0, 0));
      const layout = layoutCellText({
        text,
        style: getCellStyle(sheet, address),
        fontRuns,
        width: rect.width - 1,
        height: rect.height - 1,
        measurer: browserCellTextMeasurer,
      });
      const firstLine = layout.lines[0]!;
      expect(layout.lines.length > 1).toBe(wrapped);
      if (!wrapped) expect(layout.width).toBeGreaterThan(rect.width);
      const prefixWidth = firstLine.segments![0]!.width + firstLine.segments![1]!.width;
      await surface.get("[data-sheet-surface]").trigger("dblclick", {
        button: 0,
        clientX: left + (layout.x + prefixWidth) * frame.scale,
        clientY: top + (layout.y + firstLine.y + 5) * frame.scale,
      });
      await flushPromises();
      const editor = wrapper.get<HTMLElement>('[data-cell-editor="A1"]');
      expect(readTextDomSelection(editor.element)).toMatchObject({ start: 3, end: 3 });

      const { event } = createTestClipboardEvent("paste", new Map([["text/plain", "X"]]));
      editor.element.dispatchEvent(event);
      await flushPromises();
      const changed = "Ae\u0301X中 longer text that can wrap or overflow";
      expect(editor.element.textContent).toBe(changed);
      expect(wrapper.get("[data-formula-input]").element.textContent).toBe(changed);
      await editor.trigger("keydown", { key: "Enter", ctrlKey: true });
      expect(surface.props("display").getComputedValue(address)).toBe(changed);
      await wrapper.get("textarea.cell-editor").trigger("keydown", { key: "z", ctrlKey: true });
      expect(surface.props("display").getComputedValue(address)).toBe(text);
      expect(wrapper.get("[data-formula-input]").element.textContent).toBe(text);
    },
  );

  test.each([{ ctrlKey: true }, { metaKey: true }])(
    "never clears a selected range on idle Ctrl+Enter (%o)",
    async (modifier) => {
      const wrapper = await mountWorkspace(createMemoryStore(createFormulaFixture()).store);
      const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
      const surface = wrapper.getComponent(SheetSurface);
      const before = surface.props("display");
      await editor.trigger("keydown", { key: "ArrowRight", shiftKey: true });
      await editor.trigger("keydown", { key: "Enter", ...modifier });
      await flushPromises();
      expect(surface.props("display").getComputedValue({ row: 0, column: 1 })).toBe(1);
      expect(surface.props("display").revision).toBe(before.revision);
    },
  );

  test.each(["grid", "formula bar"])(
    "Ctrl+Enter from the %s fills and undoes in one step",
    async (source) => {
      const wrapper = await mountWorkspace(createMemoryStore(createFormulaFixture()).store);
      const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
      const surface = wrapper.getComponent(SheetSurface);
      const read = () =>
        [0, 1, 2].map((column) => surface.props("display").getComputedValue({ row: 0, column }));
      const before = surface.props("display").revision!;
      await editor.trigger("keydown", { key: "ArrowRight", shiftKey: true });
      const input =
        source === "grid" ? editor : wrapper.get<HTMLTextAreaElement>("[data-formula-input]");
      if (source === "grid") await editor.trigger("keydown", { key: "=" });
      else {
        input.element.focus();
        await nextTick();
      }
      await input.setValue("=SUM(4,5");
      await input.trigger("keydown", { key: "Enter", ctrlKey: true });
      await flushPromises();
      expect(read()).toEqual([9, 9, 2]);
      expect(surface.props("display").revision).toBe(before + 1);
      // A repeated shortcut has no draft. Re-entering the same formula is a
      // successful no-op, and neither action should create a second undo step.
      await editor.trigger("keydown", { key: "Enter", ctrlKey: true, repeat: true });
      await editor.trigger("keydown", { key: "F2" });
      await editor.trigger("keydown", { key: "Enter", ctrlKey: true });
      await flushPromises();
      expect(editor.classes()).not.toContain("is-editing");
      expect(surface.props("display").revision).toBe(before + 1);
      await editor.trigger("keydown", { key: "z", ctrlKey: true });
      await flushPromises();
      expect(read()).toEqual([null, 1, 2]);
      await editor.trigger("keydown", { key: "y", ctrlKey: true });
      await flushPromises();
      expect(read()).toEqual([9, 9, 2]);
    },
  );

  test("a blocked Ctrl+Enter keeps the draft without writing the first cell on blur", async () => {
    const workbook = createWorkbook({ idFactory: createSequentialIdFactory() });
    const sheet = getActiveSheet(workbook);
    const b1 = { row: 0, column: 1 };
    sheet.dataValidations = [
      {
        id: "small",
        range: { start: b1, end: b1 },
        type: "whole",
        operator: "lessThan",
        formula1: "5",
        allowBlank: false,
      },
    ];
    const wrapper = await mountWorkspace(createMemoryStore(serializeWorkbook(workbook)).store);
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
    const surface = wrapper.getComponent(SheetSurface);
    const before = surface.props("display").revision;
    await editor.trigger("keydown", { key: "ArrowRight", shiftKey: true });
    await editor.trigger("keydown", { key: "9" });
    await editor.trigger("keydown", { key: "Enter", ctrlKey: true });
    await flushPromises();
    expect(editor.element.value).toBe("9");
    expect(editor.classes()).toContain("is-editing");
    await editor.trigger("blur");
    expect(surface.props("display").revision).toBe(before);
    expect(surface.props("display").getComputedValue({ row: 0, column: 0 })).toBeNull();
    expect(surface.props("display").getComputedValue(b1)).toBeNull();
    await editor.setValue("3");
    await editor.trigger("keydown", { key: "Enter", ctrlKey: true });
    await flushPromises();
    expect(surface.props("display").getComputedValue({ row: 0, column: 0 })).toBe(3);
    expect(surface.props("display").getComputedValue(b1)).toBe(3);
  });

  test("uses blanks in an array IF through edit, paste, undo and redo", async () => {
    const wrapper = await mountWorkspace(createMemoryStore().store);
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
    const select = async (column: number) => {
      const address = { row: 0, column };
      await triggerCanvasCell(wrapper, address, "mousedown", { button: 0, buttons: 1 });
      await triggerCanvasCell(wrapper, address, "mouseup", { button: 0 });
    };
    const paste = async (text: string) => {
      const { event } = createTestClipboardEvent("paste", new Map([["text/plain", text]]));
      editor.element.dispatchEvent(event);
      await flushPromises();
    };
    const read = () =>
      wrapper.getComponent(SheetSurface).props("display").getComputedValue({ row: 0, column: 3 });
    await editor.trigger("keydown", { key: "1" });
    await editor.trigger("keydown", { key: "Enter" });
    expect(editor.attributes("data-cell-editor")).toBe("A2");
    // A late native input can arrive even without a cancelable beforeinput.
    editor.element.value = "\n";
    editor.element.dispatchEvent(new InputEvent("input", { inputType: "insertLineBreak" }));
    await nextTick();
    await select(1);
    await paste("10\t20");
    await select(3);
    await editor.trigger("keydown", { key: "=" });
    await editor.setValue("=SUM(IF(A1:A2,B1,C1))");
    await editor.trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(read()).toBe(30);
    expect(
      getCellContent(wrapper.getComponent(SheetSurface).props("display").sheet, {
        row: 1,
        column: 0,
      }),
    ).toBeNull();
    await select(1);
    await paste("45\t14");
    expect(read()).toBe(59);
    await select(0);
    await paste("0");
    expect(read()).toBe(28);
    for (const [key, expected] of [
      ["z", 59],
      ["z", 30],
      ["y", 59],
      ["y", 28],
    ] as const) {
      await editor.trigger("keydown", { key, ctrlKey: true });
      await flushPromises();
      expect(read()).toBe(expected);
    }
  });

  test("renders matching Core suggestions from the grid editor with SUM as the default", async () => {
    const memory = createMemoryStore();
    const wrapper = await mountWorkspace(memory.store);
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");

    await editor.trigger("keydown", { key: "=" });
    await editor.setValue("=s");

    const suggestions = new DOMWrapper(document.body).get('[role="listbox"]');
    expect(suggestions.findAll('[role="option"]')).toHaveLength(
      getFormulaFunctionMetadata().filter((item) => item.name.startsWith("S")).length,
    );
    expect(suggestions.get('[data-formula-suggestion="SUM"]').text()).toContain("SUM");
    expect(suggestions.get('[data-formula-suggestion="SUM"]').attributes("aria-selected")).toBe(
      "true",
    );
  });

  test("keeps one formula draft while a grid drag inserts a range, then commits and undoes once", async () => {
    const memory = createMemoryStore(createFormulaFixture());
    const wrapper = await mountWorkspace(memory.store);
    const formula = wrapper.get<HTMLTextAreaElement>("[data-formula-input]");

    formula.element.focus();
    await nextTick();
    await formula.setValue("=s");
    await formula.trigger("keydown", { key: "Tab" });
    expect(formula.element.value).toBe("=SUM(");

    await triggerCanvasCell(wrapper, { row: 0, column: 1 }, "mousedown", {
      button: 0,
      buttons: 1,
      clientX: 145,
      clientY: 12,
    });
    dispatchPointer("pointermove", { buttons: 1, clientX: 250, clientY: 42 });
    dispatchPointer("pointerup", { button: 0, clientX: 250, clientY: 42 });
    await flushPromises();

    expect(formula.element.value).toBe("=SUM(B1:C2");
    expect(document.activeElement).toBe(formula.element);
    expect(
      (wrapper.getComponent(SheetSurface).props("overlays") as { referenceGroups?: unknown[] })
        .referenceGroups ?? [],
    ).not.toHaveLength(0);
    expect(wrapper.get("textarea.cell-editor").attributes("data-cell-editor")).toBe("A1");

    await formula.setValue("=SUM(B1:C2)");
    await formula.trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(wrapper.get("textarea.cell-editor").attributes("data-cell-editor")).toBe("A2");

    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
    await editor.trigger("keydown", { key: "s", ctrlKey: true });
    await flushPromises();
    const savedFormula = memory.getRecord();
    const savedSheet = getActiveSheet(deserializeWorkbook(savedFormula!.snapshot));
    expect(getCellContent(savedSheet, { row: 0, column: 0 })).toEqual({
      kind: "formula",
      formula: { source: "=SUM(B1:C2)" },
    });
    expect(getCellComputedValue(savedSheet, { row: 0, column: 0 })).toBe(10);

    await editor.trigger("keydown", { key: "z", ctrlKey: true });
    await editor.trigger("keydown", { key: "s", ctrlKey: true });
    await flushPromises();

    const saved = memory.getRecord();
    expect(
      getCellContent(getActiveSheet(deserializeWorkbook(saved!.snapshot)), {
        row: 0,
        column: 0,
      }),
    ).toBeNull();
  });

  test("cycles the last picked relative reference with F4 without committing the draft", async () => {
    const memory = createMemoryStore(createFormulaFixture());
    const wrapper = await mountWorkspace(memory.store);
    const formula = wrapper.get<HTMLTextAreaElement>("[data-formula-input]");

    formula.element.focus();
    await nextTick();
    await formula.setValue("=SUM(");
    await triggerCanvasCell(wrapper, { row: 0, column: 1 }, "mousedown", {
      button: 0,
      buttons: 1,
      clientX: 145,
      clientY: 12,
    });
    dispatchPointer("pointerup", { button: 0, clientX: 145, clientY: 12 });
    await flushPromises();
    await formula.trigger("keydown", { key: "F4" });

    expect(formula.element.value).toBe("=SUM($B$1");
    expect(
      getCellContent(getActiveSheet(deserializeWorkbook(memory.getRecord()!.snapshot)), {
        row: 0,
        column: 0,
      }),
    ).toBeNull();
  });

  test("shares one draft between the formula bar and grid editor without committing on Ctrl+F2", async () => {
    const memory = createMemoryStore(createFormulaFixture());
    const wrapper = await mountWorkspace(memory.store);
    const formula = wrapper.get<HTMLTextAreaElement>("[data-formula-input]");
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");

    await formula.trigger("focus");
    await formula.setValue("draft");
    formula.element.setSelectionRange(2, 4, "forward");
    await formula.trigger("select");
    await formula.trigger("keydown", { key: "F2", ctrlKey: true });
    await nextTick();

    expect(editor.element.value).toBe("draft");
    expect(editor.element.selectionStart).toBe(2);
    expect(editor.element.selectionEnd).toBe(4);
    expect(memory.store.save).not.toHaveBeenCalled();

    await editor.trigger("keydown", { key: "Escape" });
    expect(formula.element.value).toBe("");
    expect(
      getCellContent(getActiveSheet(deserializeWorkbook(memory.getRecord()!.snapshot)), {
        row: 0,
        column: 0,
      }),
    ).toBeNull();
  });

  test("keeps an unfinished formula while changing view settings and hiding the formula bar", async () => {
    const memory = createMemoryStore(createFormulaFixture());
    const wrapper = await mountWorkspace(memory.store);
    const formula = wrapper.get<HTMLTextAreaElement>("[data-formula-input]");
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");

    await formula.trigger("focus");
    await formula.setValue("=SUM(B1");
    formula.element.setSelectionRange(7, 7);
    await formula.trigger("select");
    await wrapper.get('[data-ribbon-category="view"]').trigger("click");
    await vi.waitFor(
      () => expect(wrapper.find('[data-view-tool="zoom-menu"]').exists()).toBe(true),
      {
        timeout: 10000,
      },
    );
    await wrapper.get('[data-view-tool="zoom-menu"]').trigger("click");
    const preset = new DOMWrapper(document.body).get<HTMLElement>('[data-zoom-preset="75"]');
    preset.element.focus();
    await preset.trigger("click");
    await flushPromises();
    expect(formula.element.value).toBe("=SUM(B1");
    expect(memory.store.save).not.toHaveBeenCalled();
    await wrapper.get('[data-view-option="formula-bar"] input').setValue(false);
    await flushPromises();

    expect(wrapper.findComponent({ name: "WorkbookFormulaBar" }).isVisible()).toBe(false);
    expect(wrapper.get(".spreadsheet-workspace").classes()).toContain("is-formula-bar-hidden");
    expect(editor.element.value).toBe("=SUM(B1");
    expect(document.activeElement).toBe(editor.element);
    expect(memory.store.save).not.toHaveBeenCalled();

    await editor.trigger("keydown", { key: "F2", ctrlKey: true });
    await flushPromises();
    expect(wrapper.findComponent({ name: "WorkbookFormulaBar" }).isVisible()).toBe(true);
    expect(formula.element.value).toBe("=SUM(B1");
    expect(memory.store.save).not.toHaveBeenCalled();
    await formula.trigger("keydown", { key: "Escape" });
  });

  test("will not save or commit a formula-bar IME draft until its composition completes", async () => {
    const memory = createMemoryStore();
    const wrapper = await mountWorkspace(memory.store);
    const formula = wrapper.get<HTMLTextAreaElement>("[data-formula-input]");

    await formula.trigger("focus");
    await formula.trigger("compositionstart");
    await formula.setValue("=s");
    await formula.trigger("keydown", { key: "Enter", isComposing: true });
    await formula.trigger("keydown", { key: "s", ctrlKey: true });
    await flushPromises();

    expect(formula.element.value).toBe("=s");
    expect(memory.store.save).not.toHaveBeenCalled();

    await formula.trigger("compositionend", { data: "s" });
    await formula.trigger("keydown", { key: "s", ctrlKey: true });
    await flushPromises();
    expect(memory.store.save).toHaveBeenCalledOnce();
  });

  test("keeps a grid composition active through a formula-bar click and transfers the final caret", async () => {
    const memory = createMemoryStore();
    const wrapper = await mountWorkspace(memory.store);
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
    const formula = wrapper.get<HTMLTextAreaElement>("[data-formula-input]");
    editor.element.focus();
    await editor.trigger("keydown", { key: "F2" });
    await editor.setValue("p");
    await editor.trigger("compositionstart");
    await editor.setValue("pzhong");

    const click = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
    formula.element.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(editor.element);
    await editor.setValue("p中文");
    await editor.trigger("compositionend", { data: "中文" });
    await flushPromises();

    expect(document.activeElement).toBe(formula.element);
    expect(formula.element.value).toBe("p中文");
    expect(formula.element.selectionStart).toBe(3);
    expect(formula.element.selectionEnd).toBe(3);
    await formula.trigger("keydown", { key: "z", ctrlKey: true });
    expect(formula.element.value).toBe("p");
    await formula.trigger("keydown", { key: "y", ctrlKey: true });
    expect(formula.element.value).toBe("p中文");
    expect(memory.store.save).not.toHaveBeenCalled();
    await formula.trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(
      wrapper.getComponent(SheetSurface).props("display").getComputedValue({ row: 0, column: 0 }),
    ).toBe("p中文");
  });

  test("a later grid destination supersedes a pending composition focus transfer", async () => {
    const wrapper = await mountWorkspace(createMemoryStore().store);
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");
    const formula = wrapper.get<HTMLTextAreaElement>("[data-formula-input]");
    editor.element.focus();
    await editor.trigger("compositionstart");
    await editor.setValue("zhong");
    await formula.trigger("mousedown", { button: 0 });
    await triggerCanvasCell(wrapper, { row: 1, column: 1 }, "mousedown", { button: 0 });
    await editor.setValue("中文");
    await editor.trigger("compositionend", { data: "中文" });
    await flushPromises();
    expect(editor.attributes("data-cell-editor")).toBe("B2");
    expect(document.activeElement).toBe(editor.element);
    expect(formula.element.value).toBe("");
    expect(
      wrapper.getComponent(SheetSurface).props("display").getComputedValue({ row: 0, column: 0 }),
    ).toBe("中文");
  });

  test.each(["insertFromComposition", "insertCompositionText"])(
    "ignores a trailing %s after a deferred grid click",
    async (inputType) => {
      const workbook = createWorkbook({ idFactory: createSequentialIdFactory() });
      setCellValue(getActiveSheet(workbook), { row: 1, column: 1 }, "keep");
      const memory = createMemoryStore(serializeWorkbook(workbook));
      const wrapper = await mountWorkspace(memory.store);
      const formula = wrapper.get<HTMLTextAreaElement>("[data-formula-input]");
      formula.element.focus();
      await formula.trigger("compositionstart");
      await formula.setValue("zhong");

      await triggerCanvasCell(wrapper, { row: 1, column: 1 }, "mousedown", { button: 0 });
      expect(wrapper.get("textarea.cell-editor").attributes("data-cell-editor")).toBe("A1");
      await formula.setValue("中文");
      await formula.trigger("compositionend", { data: "中文" });
      await flushPromises();

      const editor = wrapper.get("textarea.cell-editor");
      expect(editor.attributes("data-cell-editor")).toBe("B2");
      expect(document.activeElement).toBe(editor.element);
      expect(formula.element.value).toBe("keep");
      formula.element.value = "中文";
      formula.element.dispatchEvent(
        new InputEvent("input", { inputType, data: "中文", bubbles: true }),
      );
      await formula.trigger("blur");
      await flushPromises();
      expect(formula.element.value).toBe("keep");
      expect(
        wrapper.getComponent(SheetSurface).props("display").getComputedValue({ row: 1, column: 1 }),
      ).toBe("keep");

      await triggerCanvasCell(wrapper, { row: 0, column: 0 }, "mousedown", { button: 0 });
      expect(formula.element.value).toBe("中文");
      await editor.trigger("keydown", { key: "z", ctrlKey: true });
      expect(formula.element.value).toBe("");
      await editor.trigger("keydown", { key: "y", ctrlKey: true });
      expect(formula.element.value).toBe("中文");
    },
  );
});
