import { mount } from "@vue/test-utils";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import {
  createWorkbook,
  createWorkbookEvaluator,
  getActiveSheet,
  setCellValue,
} from "@sheetcraft/core/workbook";
import { createSheetGeometry } from "@sheetcraft/sheet-engine/geometry";
import { createCellSelection } from "@sheetcraft/sheet-engine/selection";
import { createSheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { createRowVisibilityIndex } from "@sheetcraft/sheet-engine/visibility";
import { createAppI18n, loadLocaleMessages } from "../../shared/i18n";
import { useCellEditSession } from "../../shared/cell-editing/useCellEditSession";
import { createSheetRenderFrame } from "../../modules/sheet-rendering/sheet-render-frame";
import { createSheetGridEditorKeydownHandler } from "../../modules/sheet-grid/useSheetGridEditorKeydown";
import WorkbookFormulaBar from "../../modules/workbook/components/WorkbookFormulaBar.vue";

beforeAll(async () => {
  await loadLocaleMessages("en-US");
});

function createKeydownHarness() {
  const workbook = createWorkbook({ idFactory: createSequentialIdFactory(), sheetName: "Sheet1" });
  const sheet = getActiveSheet(workbook);
  setCellValue(sheet, { row: 0, column: 0 }, 5); // A1 = 5
  setCellValue(sheet, { row: 0, column: 1 }, 3); // B1 = 3

  const editSession = useCellEditSession({ onCommit: () => true });
  let editing = true;
  let draft = "=SUM(A1+B1, 2)";
  const setEditingValue = vi.fn((next: string) => {
    draft = next;
    editSession.setDraft(next);
  });
  const setEditorSelection = vi.fn();
  const onRecalculate = vi.fn();
  const onToggleShowFormulas = vi.fn();

  const geometry = createSheetGeometry({
    rowCount: 10,
    columnCount: 10,
    rowHeight: 20,
    columnWidth: 50,
  });
  const rows = createRowVisibilityIndex({ rowCount: 10, defaultRowHeight: 20 });
  const layout = createSheetViewportLayout({
    geometry,
    rows,
    viewportSize: { width: 300, height: 200 },
  });
  const frame = createSheetRenderFrame(layout, { width: 30, height: 20 }, 1);

  editSession.begin(
    { sheetId: sheet.id, address: { row: 0, column: 2 }, input: draft },
    { surface: "grid", mode: "replace", initialValue: draft },
  );
  editSession.setDraft(draft);

  const onKeydown = createSheetGridEditorKeydownHandler({
    rowHeaderWidth: 30,
    getSheet: () => sheet,
    getSelection: () => createCellSelection({ row: 0, column: 2 }),
    getSelectedRange: () => ({ start: { row: 0, column: 2 }, end: { row: 0, column: 2 } }),
    getActiveCell: () => ({ row: 0, column: 2 }),
    getLayout: () => layout,
    getRenderFrame: () => frame,
    getRootElement: () => null,
    getScale: () => 1,
    isEditing: () => editing,
    isComposing: () => false,
    isReadOnly: () => false,
    isCellReadOnly: () => false,
    isSelectionReadOnly: () => false,
    isFormatPainterActive: () => false,
    isFlashFillBlocked: () => false,
    editSession,
    getEditingValue: () => draft,
    setEditingValue,
    insertEditorLineBreak: vi.fn(),
    handleHistoryShortcut: () => false,
    handleReferenceKeydown: () => false,
    openActiveCellContextMenu: vi.fn(),
    openAxisContextMenu: vi.fn(),
    beginEdit: vi.fn(),
    cancelEdit: vi.fn(),
    traverseSelection: vi.fn(),
    moveSelection: vi.fn(),
    selectAxis: vi.fn(),
    fillSelection: vi.fn(),
    clearPendingClipboard: vi.fn(),
    onOpenHyperlink: vi.fn(),
    onChooseFromColumn: vi.fn(),
    onFormatPainterTarget: vi.fn(),
    onUnlockRange: vi.fn(),
    onFlashFill: vi.fn(),
    onClearCells: vi.fn(),
    onEditNote: vi.fn(),
    onRecalculate,
    onToggleShowFormulas,
    getWorkbook: () => workbook,
    getSheetEvaluator: () => createWorkbookEvaluator(workbook, sheet.id),
    setEditorSelection,
  });

  return {
    workbook,
    sheet,
    editSession,
    onKeydown,
    getDraft: () => draft,
    setDraft: (value: string) => {
      draft = value;
      editSession.setDraft(value);
    },
    setEditing: (value: boolean) => {
      editing = value;
    },
    setEditingValue,
    setEditorSelection,
    onRecalculate,
    onToggleShowFormulas,
  };
}

describe("F9 partial formula evaluation & Ctrl+` shortcut", () => {
  test("evaluates selected subexpression on F9 inside grid editor without triggering recalculate", () => {
    const h = createKeydownHarness();
    // "=SUM(A1+B1, 2)" -> select "A1+B1" [5, 10]
    h.editSession.setSelection(5, 10);
    const event = new KeyboardEvent("keydown", { key: "F9", cancelable: true });
    const stopPropagation = vi.spyOn(event, "stopPropagation");

    h.onKeydown(event);

    expect(event.defaultPrevented).toBe(true);
    expect(stopPropagation).toHaveBeenCalledOnce();
    expect(h.getDraft()).toBe("=SUM(8, 2)");
    expect(h.editSession.state.selection).toMatchObject({ start: 5, end: 6 });
    expect(h.setEditorSelection).toHaveBeenCalledWith(5, 6);
    expect(h.onRecalculate).not.toHaveBeenCalled();

    // Collapsed caret F9 evaluates the entire root expression "=SUM(8, 2)" -> "=10"
    h.editSession.setSelection(1, 1);
    const fullEvent = new KeyboardEvent("keydown", { key: "F9", cancelable: true });
    h.onKeydown(fullEvent);
    expect(h.getDraft()).toBe("=10");

    // In Ready mode, F9 still calls onRecalculate and Ctrl+` calls onToggleShowFormulas
    h.setEditing(false);
    h.onKeydown(new KeyboardEvent("keydown", { key: "F9", cancelable: true }));
    expect(h.onRecalculate).toHaveBeenCalledOnce();

    const showFormulasEvent = new KeyboardEvent("keydown", {
      key: "`",
      code: "Backquote",
      ctrlKey: true,
      cancelable: true,
    });
    h.onKeydown(showFormulasEvent);
    expect(showFormulasEvent.defaultPrevented).toBe(true);
    expect(h.onToggleShowFormulas).toHaveBeenCalledOnce();
  });

  test("evaluates selected subexpression and full formula on F9 in WorkbookFormulaBar", async () => {
    const workbook = createWorkbook({
      idFactory: createSequentialIdFactory(),
      sheetName: "Sheet1",
    });
    const sheet = getActiveSheet(workbook);
    setCellValue(sheet, { row: 0, column: 0 }, 2); // A1 = 2
    setCellValue(sheet, { row: 0, column: 1 }, 3); // B1 = 3
    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    const editSession = useCellEditSession({ onCommit: () => true });

    const wrapper = mount(WorkbookFormulaBar, {
      attachTo: document.body,
      global: { plugins: [createAppI18n("en-US")] },
      props: {
        address: { row: 0, column: 2 },
        addressLabel: "C1",
        inputValue: "=A1+B1*2",
        sheetId: sheet.id,
        sheetName: sheet.name,
        workbook,
        evaluator,
        editSession,
      },
    });

    const textareaWrapper = wrapper.get("textarea[data-formula-input]");
    const textarea = textareaWrapper.element as HTMLTextAreaElement;
    await textareaWrapper.trigger("focus");

    // Highlight "B1*2" in "=A1+B1*2" -> indices [4, 8]
    textarea.setSelectionRange(4, 8);
    await textareaWrapper.trigger("keydown", { key: "F9" });

    expect(editSession.state.draft).toBe("=A1+6");
    expect(textarea.value).toBe("=A1+6");
    expect(textarea.selectionStart).toBe(4);
    expect(textarea.selectionEnd).toBe(5);

    // Collapsed caret on "=A1+6" evaluates full formula to "=8"
    textarea.setSelectionRange(2, 2);
    await textareaWrapper.trigger("keydown", { key: "F9" });
    expect(editSession.state.draft).toBe("=8");
    expect(textarea.value).toBe("=8");

    wrapper.unmount();
  });
});
