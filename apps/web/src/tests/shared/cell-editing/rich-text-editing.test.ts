import { afterEach, describe, expect, test, vi } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h, nextTick } from "vue";
import CellTextInput from "../../../shared/cell-editing/CellTextInput.vue";
import {
  CELL_TEXT_CLIPBOARD_TYPE,
  readCellTextClipboard,
  sliceCellTextClipboardDocument,
  writeCellTextClipboard,
} from "../../../shared/cell-editing/cell-text-clipboard";
import {
  readTextDomSelection,
  writeTextDomSelection,
} from "../../../shared/cell-editing/text-dom-selection";
import { useCellEditSession } from "../../../shared/cell-editing/useCellEditSession";
import { DEFAULT_WORKBOOK_THEME, type WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import type { CellStyle } from "@sheetcraft/core/style";
import type { CellTextFontRun } from "@sheetcraft/core/formula";

vi.mock("../../../shared/cell-text/font-resources", () => ({
  ensureCellFontResource: vi.fn(() => Promise.resolve()),
}));

const theme: WorkbookTheme = {
  ...DEFAULT_WORKBOOK_THEME,
  id: "rich-edit",
  name: "Rich Edit",
  accentColors: ["#2563EB", "#DC2626", "#16A34A", "#7C3AED", "#0891B2", "#D97706"],
  headingFont: "Georgia",
  bodyFont: "Verdana",
};

const wrappers: VueWrapper[] = [];
afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
  document.getSelection()?.removeAllRanges();
});

function createEditor(
  options: {
    text?: string;
    fontRuns?: CellTextFontRun[];
    baseStyle?: Readonly<CellStyle>;
    asText?: boolean;
  } = {},
) {
  const commits: unknown[] = [];
  const session = useCellEditSession({
    onCommit: (payload) => {
      commits.push(payload);
      return true;
    },
  });
  const text = options.text ?? "Hello World";
  session.begin(
    {
      address: { row: 0, column: 0 },
      input: text,
      content: { kind: "literal", value: text, fontRuns: options.fontRuns },
      baseStyle: options.baseStyle,
      asText: options.asText,
    },
    { surface: "grid", mode: "append" },
  );
  let inputRef: InstanceType<typeof CellTextInput> | null = null;
  const wrapper = mount(
    defineComponent({
      setup: () => () =>
        h(CellTextInput, {
          ref: (instance: unknown) => {
            inputRef = instance as InstanceType<typeof CellTextInput> | null;
          },
          modelValue: session.state.draft,
          fontRuns: session.state.draftFontRuns,
          baseStyle: options.baseStyle,
          theme,
          editSession: session,
          surface: "grid",
          label: "Cell A1",
          "onUpdate:modelValue": session.setDraft,
          onCompositionStart: () => session.startComposition(),
          onCompositionEnd: (value: string) => session.endComposition(value),
        }),
    }),
    { attachTo: document.body },
  );
  wrappers.push(wrapper);
  const element = wrapper.get('[role="textbox"]').element as HTMLDivElement;
  element.focus();
  return { wrapper, element, session, commits, getInput: () => inputRef! };
}

describe("rich text cell editing and clipboard", () => {
  test("focus hit-tests the clicked line and honors an explicit restored selection", () => {
    const { element, getInput, session } = createEditor({
      text: "one\nTWO",
      fontRuns: [{ start: 4, end: 7, bold: true }],
    });
    const caretPositionFromPoint = vi.fn(() => ({
      offsetNode: element.querySelector("span")!.firstChild!,
      offset: 1,
    }));
    Object.defineProperty(document, "caretPositionFromPoint", {
      configurable: true,
      value: caretPositionFromPoint,
    });
    try {
      const point = { clientX: 20, clientY: 40 };
      getInput().focus(point);
      expect(caretPositionFromPoint).toHaveBeenCalledWith(20, 40);
      expect(session.state.selection).toEqual({ start: 5, end: 5, direction: "none" });
      expect(readTextDomSelection(element)).toEqual(session.state.selection);

      const restored = { start: 1, end: 3, direction: "backward" } as const;
      getInput().focus({ ...point, selection: restored });
      expect(caretPositionFromPoint).toHaveBeenCalledTimes(1);
      expect(readTextDomSelection(element)).toEqual(restored);
    } finally {
      Reflect.deleteProperty(document, "caretPositionFromPoint");
    }
  });

  test("keeps the final empty line editable without adding characters to the draft", async () => {
    const { element, getInput, session } = createEditor({
      text: "a",
      fontRuns: [{ start: 0, end: 1, italic: true }],
    });
    getInput().focus();
    getInput().insertLineBreak();
    await nextTick();
    await nextTick();

    expect(session.state.draft).toBe("a\n");
    expect(element.textContent).toBe("a\n");
    expect(element.lastElementChild?.tagName).toBe("BR");
    expect(readTextDomSelection(element)).toEqual({ start: 2, end: 2, direction: "none" });

    element.dispatchEvent(
      new InputEvent("beforeinput", {
        inputType: "insertText",
        data: "b",
        bubbles: true,
        cancelable: true,
      }),
    );
    await nextTick();
    await nextTick();
    expect(session.state.draft).toBe("a\nb");
    expect(element.querySelector("br")).toBeNull();
  });

  test("applies substring formatting runs, toggles over baseStyle, and tracks collapsed typing affinity", () => {
    const session = useCellEditSession({ onCommit: () => true });
    session.begin(
      {
        address: { row: 0, column: 0 },
        input: "Alpha Beta",
        content: { kind: "literal", value: "Alpha Beta" },
        baseStyle: { bold: true, textColor: "#111111" },
      },
      { surface: "grid", mode: "append" },
    );

    session.setSelection(6, 10);
    expect(session.applySelectionFormat({ italic: true, textColor: "#dc2626" })).toBe(true);
    expect(session.state.draftFontRuns).toEqual([
      { start: 6, end: 10, italic: true, textColor: "#dc2626" },
    ]);

    // Toggling bold on a cell whose baseStyle already has bold=true stores bold=false override.
    expect(session.applySelectionFormat({ bold: true }, { toggle: true })).toBe(true);
    expect(session.state.draftFontRuns).toEqual([
      { start: 6, end: 10, bold: false, italic: true, textColor: "#dc2626" },
    ]);

    // Toggling bold back ON clears the bold=false override cleanly back to inherited.
    expect(session.applySelectionFormat({ bold: true }, { toggle: true })).toBe(true);
    expect(session.state.draftFontRuns).toEqual([
      { start: 6, end: 10, italic: true, textColor: "#dc2626" },
    ]);

    // Collapsed caret formatting sets typing affinity across all rich properties.
    session.setCaret(5);
    expect(session.applySelectionFormat({ underline: "double", fontScript: "superscript" })).toBe(
      true,
    );
    session.setDraft("Alpha! Beta");
    expect(session.state.draftFontRuns).toEqual([
      { start: 5, end: 6, underline: "double", fontScript: "superscript" },
      { start: 7, end: 11, italic: true, textColor: "#dc2626" },
    ]);

    // Mixed selection reporting.
    session.setSelection(0, 11);
    const state = session.getSelectionFormatState({ bold: true, textColor: "#111111" });
    expect(state.canFormat).toBe(true);
    expect(state.mixed.italic).toBe(true);
    expect(state.mixed.underline).toBe(true);
    expect(state.style.bold).toBe(true);

    // Undo restores prior rich runs.
    expect(session.undoDraft()).toBe(true);
    expect(session.state.draft).toBe("Alpha Beta");
    expect(session.state.draftFontRuns).toEqual([
      { start: 6, end: 10, italic: true, textColor: "#dc2626" },
    ]);
  });

  test("refuses rich character formatting inside formula expressions", () => {
    const session = useCellEditSession({ onCommit: () => true });
    session.begin(
      { address: { row: 0, column: 0 }, input: "=SUM(A1:A2)", content: null },
      { surface: "grid", mode: "append" },
    );
    session.setSelection(1, 4);
    expect(session.getSelectionFormatState().canFormat).toBe(false);
    expect(session.applySelectionFormat({ bold: true })).toBe(false);
    expect(session.state.draftFontRuns).toBeUndefined();
  });

  test("CellTextInput renders full rich styles onto literal spans and toggles with Ctrl+B/I/U/5", async () => {
    const { element, session, getInput } = createEditor({
      text: "H2O!",
      fontRuns: [
        {
          start: 1,
          end: 2,
          fontScript: "subscript",
          fontTheme: "major",
          textColorTheme: { slot: "accent1" },
          underline: "singleAccounting",
          bold: true,
        },
        {
          start: 2,
          end: 3,
          fontSize: 18,
          italic: true,
          strikethrough: true,
        },
      ],
    });
    await nextTick();
    await nextTick();

    const spans = [...element.querySelectorAll("span")];
    expect(spans).toHaveLength(2);
    expect(spans[0]!.textContent).toBe("2");
    expect(spans[0]!.style.fontFamily).toContain("Georgia");
    expect(spans[0]!.style.color).toBe("#2563eb");
    expect(spans[0]!.style.fontWeight).toBe("700");
    expect(spans[0]!.style.position).toBe("relative");
    expect(spans[0]!.style.top).toBe("0.2em");
    expect(spans[1]!.style.fontSize).toBe("18px");
    expect(spans[1]!.style.fontStyle).toBe("italic");
    expect(spans[1]!.style.textDecoration).toContain("line-through");

    // Ctrl+B, Ctrl+I, Ctrl+U, Ctrl+5 toggle active selection safely.
    writeTextDomSelection(element, { start: 0, end: 1, direction: "forward" });
    for (const key of ["b", "i", "u", "5"]) {
      element.dispatchEvent(
        new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true }),
      );
    }
    expect(session.state.draftFontRuns?.[0]).toEqual({
      start: 0,
      end: 1,
      bold: true,
      italic: true,
      underline: true,
      strikethrough: true,
    });

    // Exposed applySelectionFormat also applies color + fontSize.
    writeTextDomSelection(element, { start: 3, end: 4, direction: "forward" });
    expect(getInput().applySelectionFormat({ fontSize: 20, textColor: "#DC2626" })).toBe(true);
    expect(session.state.draftFontRuns?.at(-1)).toEqual({
      start: 3,
      end: 4,
      fontSize: 20,
      textColor: "#dc2626",
    });
  });

  test("internal rich clipboard round-trips all run properties without interpreting HTML", () => {
    const richDocument = {
      text: "A2B",
      fontRuns: [
        {
          start: 1,
          end: 2,
          fontFamily: "Georgia",
          fontTheme: "major" as const,
          fontSize: 16,
          bold: true,
          italic: true,
          underline: "doubleAccounting" as const,
          strikethrough: true,
          fontScript: "superscript" as const,
          textColor: "#2563eb",
          textColorTheme: { slot: "accent1" as const, tint: 0.25 },
        },
      ],
    };
    const sliced = sliceCellTextClipboardDocument(richDocument, 0, 3);
    const store = new Map<string, string>();
    const transfer = {
      get types() {
        return [...store.keys()];
      },
      getData: (type: string) => store.get(type) ?? "",
      setData: (type: string, value: string) => {
        store.set(type, value);
      },
    };
    expect(writeCellTextClipboard(transfer, sliced)).toBe(true);
    expect(transfer.types).toEqual(["text/plain", CELL_TEXT_CLIPBOARD_TYPE]);
    expect(readCellTextClipboard(transfer)).toEqual({
      text: "A2B",
      fontRuns: richDocument.fontRuns,
    });
  });
});
