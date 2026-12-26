// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import { mount } from "@vue/test-utils";
import {
  createBatchSetCellContentsCommand,
  createSetSheetConditionalFormatsCommand,
  createSetSheetDataValidationsCommand,
  createSetSheetDimensionSizesCommand,
} from "@sheetcraft/core/commands";
import {
  createWorkbookSession,
  executeWorkbookCommand,
  redoWorkbookCommand,
  undoWorkbookCommand,
} from "@sheetcraft/core/history";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import {
  createSheet,
  createSheetEvaluator,
  createWorkbook,
  getCellContent,
  getCellHyperlink,
  getCellNamedStyle,
  getCellNote,
  getCellSparkline,
  getCellStyle,
  getDefaultColumnWidth,
  insertSheet,
  type CellAddress,
  type CellRange,
  type Sheet,
  type SheetConditionalFormatRule,
  type SheetDataValidation,
} from "@sheetcraft/core/workbook";
import type { GridPasteSpecialOptions } from "@sheetcraft/core/clipboard";
import {
  createCellSelection,
  createMultiRangeSelection,
  extendCellSelection,
  type CellSelection,
} from "@sheetcraft/sheet-engine/selection";
import {
  createGridPasteCommand,
  GridPasteError,
} from "../../../modules/sheet-grid/createGridPasteCommand";
import {
  useGridClipboard,
  type GridClipboardFeedback,
  type GridPastePayload,
  type GridPasteResult,
} from "../../../modules/sheet-grid/useGridClipboard";
import {
  createSheetGridEditorKeydownHandler,
  type SheetGridEditorKeydownOptions,
} from "../../../modules/sheet-grid/useSheetGridEditorKeydown";
import type { SheetRenderFrame } from "../../../modules/sheet-rendering/sheet-render-frame";
import type {
  GridClipboardPort,
  GridClipboardTransfer,
  GridClipboardWrite,
} from "../../../shared/clipboard/grid-clipboard";
import type { CellEditSession } from "../../../shared/cell-editing/useCellEditSession";
import { createAppI18nAsync } from "../../../shared/i18n";
import ContextClipboardActions from "../../../modules/sheet-grid/components/ContextClipboardActions.vue";
import SheetCellContextMenu from "../../../modules/sheet-grid/components/SheetCellContextMenu.vue";
import SheetAxisContextMenu from "../../../modules/sheet-grid/components/SheetAxisContextMenu.vue";
import PasteSpecialDialog from "../../../modules/sheet-grid/components/PasteSpecialDialog.vue";

function createMemoryClipboardPort(initial?: {
  text?: string;
  localToken?: string;
  localTokenWritten?: boolean;
}) {
  let state: GridClipboardTransfer =
    initial?.text !== undefined ? { text: initial.text, localToken: initial.localToken } : {};
  let tokenWritten = initial?.localTokenWritten ?? true;

  const port: GridClipboardPort = {
    async write(transfer: GridClipboardWrite) {
      state = tokenWritten
        ? { text: transfer.text, localToken: transfer.localToken }
        : { text: transfer.text };
      return { localTokenWritten: tokenWritten };
    },
    async read() {
      return { ...state };
    },
  };

  return {
    port,
    setExternalText(text: string) {
      state = { text };
    },
    setTokenWritten(written: boolean) {
      tokenWritten = written;
    },
  };
}

function makeRangeSelection(range: CellRange, extraRanges?: CellRange[]): CellSelection {
  if (extraRanges && extraRanges.length > 0) {
    return createMultiRangeSelection([range, ...extraRanges], range.start);
  }
  return extendCellSelection(createCellSelection(range.start), range.end);
}

function makeCell(row: number, column: number): CellAddress {
  return { row, column };
}

function makeRange(r1: number, c1: number, r2: number, c2: number): CellRange {
  return {
    start: { row: r1, column: c1 },
    end: { row: r2, column: c2 },
  };
}

function createClipboardHarness(options?: {
  localTokenWritten?: boolean;
  withSecondSheet?: boolean;
}) {
  const idFactory = createSequentialIdFactory();
  const workbook = createWorkbook({ idFactory, sheetId: "sheet-1", sheetName: "Sheet1" });
  const sheet1 = workbook.sheets.get("sheet-1")!;
  let sheet2: Sheet | undefined;
  if (options?.withSecondSheet) {
    sheet2 = createSheet("Summary", "sheet-2");
    insertSheet(workbook, sheet2);
  }
  const session = createWorkbookSession({ workbook, idFactory });
  const activeSheetId = ref("sheet-1");
  const selection = ref<CellSelection>(makeRangeSelection(makeRange(0, 0, 0, 0)));
  const feedbacks: GridClipboardFeedback[] = [];
  const memoryPort = createMemoryClipboardPort({
    localTokenWritten: options?.localTokenWritten ?? true,
  });

  function currentSheet(): Sheet {
    return session.workbook.sheets.get(activeSheetId.value) ?? sheet1;
  }

  const clipboard = useGridClipboard({
    getSheet: currentSheet,
    getWorkbook: () => session.workbook,
    getEvaluator: () => createSheetEvaluator(currentSheet()),
    getSelection: () => selection.value,
    getRevision: () => session.history.revision,
    isEditing: () => false,
    isComposing: () => false,
    clipboardPort: memoryPort.port,
    onFeedback: (feedback) => {
      feedbacks.push(feedback);
    },
    onPaste: (payload: GridPastePayload): GridPasteResult => {
      const sheet = currentSheet();
      try {
        const command = createGridPasteCommand(sheet, payload, createSheetEvaluator(sheet));
        executeWorkbookCommand(session, command);
        return { ok: true };
      } catch (error) {
        if (error instanceof GridPasteError) {
          return { ok: false, reason: error.reason };
        }
        throw error;
      }
    },
  });

  return {
    session,
    workbook,
    sheet1,
    sheet2,
    activeSheetId,
    selection,
    feedbacks,
    memoryPort,
    clipboard,
  };
}

function createKeydownOptions(
  overrides: Partial<SheetGridEditorKeydownOptions>,
): SheetGridEditorKeydownOptions {
  const defaultSheet = createSheet("Sheet1", "sheet-1");
  return {
    rowHeaderWidth: 40,
    getSheet: () => defaultSheet,
    getSelection: () => makeRangeSelection(makeRange(0, 0, 0, 0)),
    getSelectedRange: () => makeRange(0, 0, 0, 0),
    getActiveCell: () => makeCell(0, 0),
    getLayout: () => ({}) as ReturnType<SheetGridEditorKeydownOptions["getLayout"]>,
    getRenderFrame: () => ({}) as SheetRenderFrame,
    getRootElement: () => null,
    getScale: () => 1,
    isEditing: () => false,
    isComposing: () => false,
    isReadOnly: () => false,
    isCellReadOnly: () => false,
    isSelectionReadOnly: () => false,
    isFormatPainterActive: () => false,
    isFlashFillBlocked: () => false,
    editSession: {} as CellEditSession,
    getEditingValue: () => "",
    setEditingValue: () => {},
    insertEditorLineBreak: () => {},
    handleHistoryShortcut: () => false,
    handleReferenceKeydown: () => false,
    openActiveCellContextMenu: () => {},
    openAxisContextMenu: () => {},
    beginEdit: () => {},
    cancelEdit: () => {},
    traverseSelection: () => {},
    moveSelection: () => {},
    selectAxis: () => {},
    fillSelection: () => {},
    clearPendingClipboard: () => {},
    onOpenHyperlink: () => {},
    onChooseFromColumn: () => {},
    onFormatPainterTarget: () => {},
    onUnlockRange: () => {},
    onFlashFill: () => {},
    onClearCells: () => {},
    onEditNote: () => {},
    ...overrides,
  };
}

describe("Paste Special — useGridClipboard + createGridPasteCommand", () => {
  it("supports formulas, values, formats, notes, validations, column-widths, and all-except-borders", async () => {
    const h = createClipboardHarness();
    const s1 = h.sheet1;

    executeWorkbookCommand(
      h.session,
      createBatchSetCellContentsCommand([
        {
          sheetId: s1.id,
          address: makeCell(0, 0),
          content: { kind: "literal", value: 10 },
          style: {
            bold: true,
            fillColor: "#fffae6",
            borderTop: { style: "thin", color: "#111111" },
          },
          namedStyle: { styleId: "good", includes: ["fill", "border"] },
          hyperlink: { target: "https://example.com" },
          note: { text: "Source note" },
        },
        {
          sheetId: s1.id,
          address: makeCell(0, 1),
          content: { kind: "formula", formula: { source: "=A1*2" } },
          style: { italic: true, borderLeft: { style: "medium", color: "#333333" } },
        },
        // Pre-populated destination B3:C3 (row 2, col 1..2)
        {
          sheetId: s1.id,
          address: makeCell(2, 1),
          content: { kind: "literal", value: 5 },
          style: {
            textColor: "#0052d9",
            borderBottom: { style: "thick", color: "#00aa00" },
          },
          note: { text: "Dest note" },
        },
        {
          sheetId: s1.id,
          address: makeCell(2, 2),
          content: { kind: "literal", value: 99 },
          style: {
            borderRight: { style: "dashed", color: "#cc0000" },
          },
        },
      ]),
    );

    const sourceCf: SheetConditionalFormatRule = {
      id: "cf-src",
      ranges: [makeRange(0, 0, 0, 1)],
      anchor: makeCell(0, 0),
      condition: {
        kind: "cellValue",
        operator: "greaterThan",
        value: 5,
      },
      style: {
        fillColor: "#e6f4ea",
        borderTop: { style: "thin", color: "#999999" },
      },
    };
    executeWorkbookCommand(h.session, createSetSheetConditionalFormatsCommand(s1.id, [sourceCf]));

    const sourceValidation: SheetDataValidation = {
      id: "dv-src",
      range: makeRange(0, 0, 0, 0),
      type: "whole",
      operator: "greaterThan",
      formula1: "=A2",
      allowBlank: true,
    };
    const destValidation: SheetDataValidation = {
      id: "dv-dest",
      range: makeRange(2, 1, 2, 3),
      type: "whole",
      operator: "lessThan",
      formula1: "1000",
      allowBlank: true,
    };
    executeWorkbookCommand(
      h.session,
      createSetSheetDataValidationsCommand(s1.id, [sourceValidation, destValidation]),
    );
    executeWorkbookCommand(
      h.session,
      createSetSheetDimensionSizesCommand(s1.id, "column", [
        { index: 0, size: 150 },
        { index: 1, size: 220 },
      ]),
    );

    // Copy A1:B1
    h.selection.value = makeRangeSelection(makeRange(0, 0, 0, 1));
    await h.clipboard.copySelection();

    // 1. Formulas only into row 2, col 1..2 (B3:C3) -> translates =A1*2 to =B3*2, preserves dest styles & notes & CFs
    h.selection.value = makeRangeSelection(makeRange(2, 1, 2, 1));
    await h.clipboard.pasteSpecial({ what: "formulas" });
    expect(getCellContent(s1, makeCell(2, 1))).toEqual({ kind: "literal", value: 10 });
    expect(getCellContent(s1, makeCell(2, 2))).toEqual({
      kind: "formula",
      formula: { source: "=B3*2" },
    });
    expect(getCellStyle(s1, makeCell(2, 1))?.textColor).toBe("#0052d9");
    expect(getCellStyle(s1, makeCell(2, 1))?.bold).toBeUndefined();
    expect(getCellNote(s1, makeCell(2, 1))?.text).toBe("Dest note");

    // 2. Values only into row 4, col 0..1 -> =A1*2 becomes numeric 20
    h.selection.value = makeRangeSelection(makeRange(4, 0, 4, 0));
    await h.clipboard.pasteSpecial({ what: "values" });
    expect(getCellContent(s1, makeCell(4, 0))).toEqual({ kind: "literal", value: 10 });
    expect(getCellContent(s1, makeCell(4, 1))).toEqual({ kind: "literal", value: 20 });

    // 3. Notes only into row 4, col 0..1 -> preserves numeric content, copies note to (4, 0)
    await h.clipboard.pasteSpecial({ what: "notes" });
    expect(getCellContent(s1, makeCell(4, 0))).toEqual({ kind: "literal", value: 10 });
    expect(getCellNote(s1, makeCell(4, 0))?.text).toBe("Source note");

    // 4. Column widths into columns 3..4 (D..E), plus default width capture when unresized
    h.selection.value = makeRangeSelection(makeRange(0, 3, 0, 3));
    await h.clipboard.pasteSpecial({ what: "column-widths" });
    expect(s1.columnWidths.get(3)).toBe(150);
    expect(s1.columnWidths.get(4)).toBe(220);

    // Copy column 2 (C, default width) -> resized column 6 (G) resets to default width
    executeWorkbookCommand(
      h.session,
      createSetSheetDimensionSizesCommand(s1.id, "column", [{ index: 6, size: 200 }]),
    );
    expect(s1.columnWidths.get(6)).toBe(200);
    h.selection.value = makeRangeSelection(makeRange(0, 2, 0, 2));
    await h.clipboard.copySelection();
    h.selection.value = makeRangeSelection(makeRange(0, 6, 0, 6));
    await h.clipboard.pasteSpecial({ what: "column-widths" });
    expect(s1.columnWidths.get(6) ?? getDefaultColumnWidth(s1)).toBe(getDefaultColumnWidth(s1));

    // Re-copy A1:B1 for subsequent tests
    h.selection.value = makeRangeSelection(makeRange(0, 0, 0, 1));
    await h.clipboard.copySelection();

    // 5. Validations into row 2, col 1..2 (replaces dv-dest on (2,1)..(2,2) while keeping untouched (2,3))
    h.selection.value = makeRangeSelection(makeRange(2, 1, 2, 1));
    await h.clipboard.pasteSpecial({ what: "validations" });
    const dvAfter = s1.dataValidations ?? [];
    const pastedDv = dvAfter.find(
      (r) => r.range.start.row === 2 && r.range.start.column === 1 && r.range.end.column === 1,
    );
    expect(pastedDv?.formula1).toBe("=B4");
    const keptDestDv = dvAfter.find((r) => r.formula1 === "1000");
    expect(keptDestDv?.range).toEqual(makeRange(2, 3, 2, 3));

    // 6. All except borders into row 2, col 1..2 -> preserves dest borderBottom & borderRight, strips src borders & CF borders
    await h.clipboard.pasteSpecial({ what: "all-except-borders" });
    const style21 = getCellStyle(s1, makeCell(2, 1));
    expect(style21?.bold).toBe(true);
    expect(style21?.fillColor).toBe("#fffae6");
    expect(style21?.borderBottom).toEqual({ style: "thick", color: "#00aa00" });
    expect(style21?.borderTop).toBeUndefined();
    const style22 = getCellStyle(s1, makeCell(2, 2));
    expect(style22?.italic).toBe(true);
    expect(style22?.borderRight).toEqual({ style: "dashed", color: "#cc0000" });
    expect(style22?.borderLeft).toBeUndefined();
    const named21 = getCellNamedStyle(s1, makeCell(2, 1));
    expect(named21?.styleId).toBe("good");
    expect(named21?.includes).toEqual(["fill"]);
    const cf21 = (s1.conditionalFormats ?? []).find((r) =>
      r.ranges.some((rng) => rng.start.row === 2 && rng.start.column === 1),
    );
    expect(cf21?.style?.fillColor).toBe("#e6f4ea");
    expect(cf21?.style?.borderTop).toBeUndefined();

    // 7. Formats only preserves content on row 5
    executeWorkbookCommand(
      h.session,
      createBatchSetCellContentsCommand([
        { sheetId: s1.id, address: makeCell(5, 0), content: { kind: "literal", value: "keep-me" } },
      ]),
    );
    h.selection.value = makeRangeSelection(makeRange(5, 0, 5, 0));
    await h.clipboard.pasteSpecial({ what: "formats" });
    expect(getCellContent(s1, makeCell(5, 0))).toEqual({ kind: "literal", value: "keep-me" });
    expect(getCellStyle(s1, makeCell(5, 0))?.bold).toBe(true);
  });

  it("applies arithmetic operations across all, values, formulas, and division by zero", async () => {
    const h = createClipboardHarness();
    const s1 = h.sheet1;

    executeWorkbookCommand(
      h.session,
      createBatchSetCellContentsCommand([
        { sheetId: s1.id, address: makeCell(0, 0), content: { kind: "literal", value: 4 } },
        { sheetId: s1.id, address: makeCell(0, 1), content: { kind: "literal", value: 0 } },
        { sheetId: s1.id, address: makeCell(1, 0), content: { kind: "literal", value: 10 } },
        { sheetId: s1.id, address: makeCell(1, 1), content: { kind: "literal", value: 10 } },
        {
          sheetId: s1.id,
          address: makeCell(2, 0),
          content: { kind: "formula", formula: { source: "=10" } },
        },
        { sheetId: s1.id, address: makeCell(2, 1), content: { kind: "literal", value: 8 } },
      ]),
    );

    h.selection.value = makeRangeSelection(makeRange(0, 0, 0, 1));
    await h.clipboard.copySelection();

    // Add to row 1
    h.selection.value = makeRangeSelection(makeRange(1, 0, 1, 0));
    await h.clipboard.pasteSpecial({ what: "values", operation: "add" });
    expect(getCellContent(s1, makeCell(1, 0))).toEqual({ kind: "literal", value: 14 });

    // Multiply row 1
    await h.clipboard.pasteSpecial({ what: "all", operation: "multiply" });
    expect(getCellContent(s1, makeCell(1, 0))).toEqual({ kind: "literal", value: 56 });

    // Subtract row 2 (formula preserved inside combined formula)
    h.selection.value = makeRangeSelection(makeRange(2, 0, 2, 0));
    await h.clipboard.pasteSpecial({ what: "formulas", operation: "subtract" });
    const subContent = getCellContent(s1, makeCell(2, 0));
    expect(subContent?.kind).toBe("formula");
    expect(createSheetEvaluator(s1).getComputedValue(makeCell(2, 0))).toBe(6);

    // Divide by zero produces #DIV/0!
    await h.clipboard.pasteSpecial({ what: "values", operation: "divide" });
    expect(createSheetEvaluator(s1).getComputedValue(makeCell(2, 1))).toMatchObject({
      kind: "formula-error",
      code: "DIV0",
    });
  });

  it("honors skipBlanks by preserving dest content, style, namedStyle, hyperlink, note, sparkline, CF, and validation", async () => {
    const h = createClipboardHarness();
    const s1 = h.sheet1;

    executeWorkbookCommand(
      h.session,
      createBatchSetCellContentsCommand([
        { sheetId: s1.id, address: makeCell(0, 0), content: { kind: "literal", value: 42 } },
        // B1 (0,1) is blank (content === null), with blank style
        {
          sheetId: s1.id,
          address: makeCell(2, 0),
          content: { kind: "literal", value: "overwrite" },
        },
        {
          sheetId: s1.id,
          address: makeCell(2, 1),
          content: { kind: "literal", value: "keep-content" },
          style: { bold: true, fillColor: "#abcdef" },
          namedStyle: { styleId: "accent", includes: ["fill"] },
          hyperlink: { target: "https://keep.example" },
          note: { text: "keep-note" },
          sparkline: {
            type: "line",
            source: makeRange(0, 3, 2, 3),
            color: "#0052d9",
            negativeColor: "#d54941",
            markers: false,
            axis: false,
            showHidden: false,
            empty: "gap",
          },
        },
      ]),
    );
    executeWorkbookCommand(
      h.session,
      createSetSheetDataValidationsCommand(s1.id, [
        {
          id: "dv-keep",
          range: makeRange(2, 1, 2, 1),
          type: "whole",
          operator: "between",
          formula1: "1",
          formula2: "10",
          allowBlank: true,
        },
      ]),
    );
    executeWorkbookCommand(
      h.session,
      createSetSheetConditionalFormatsCommand(s1.id, [
        {
          id: "cf-keep",
          ranges: [makeRange(2, 1, 2, 1)],
          anchor: makeCell(2, 1),
          condition: {
            kind: "cellValue",
            operator: "greaterThan",
            value: 0,
          },
          style: { textColor: "#123456" },
        },
      ]),
    );

    h.selection.value = makeRangeSelection(makeRange(0, 0, 0, 1));
    await h.clipboard.copySelection();
    h.selection.value = makeRangeSelection(makeRange(2, 0, 2, 0));
    await h.clipboard.pasteSpecial({ what: "all", skipBlanks: true });

    expect(getCellContent(s1, makeCell(2, 0))).toEqual({ kind: "literal", value: 42 });
    expect(getCellContent(s1, makeCell(2, 1))).toEqual({ kind: "literal", value: "keep-content" });
    expect(getCellStyle(s1, makeCell(2, 1))?.fillColor).toBe("#abcdef");
    expect(getCellNamedStyle(s1, makeCell(2, 1))?.styleId).toBe("accent");
    expect(getCellHyperlink(s1, makeCell(2, 1))?.target).toBe("https://keep.example");
    expect(getCellNote(s1, makeCell(2, 1))?.text).toBe("keep-note");
    expect(getCellSparkline(s1, makeCell(2, 1))?.source).toEqual(makeRange(0, 3, 2, 3));
    expect(s1.dataValidations?.some((r) => r.id === "dv-keep")).toBe(true);
    expect(s1.conditionalFormats?.some((r) => r.id === "cf-keep")).toBe(true);
  });

  it("transposes values, formulas with exact per-cell offset, CF, validations, and rejects merged/column-width conflicts", async () => {
    const h = createClipboardHarness();
    const s1 = h.sheet1;

    // 2 rows x 3 cols: A1:C2 -> transposed to E1:F3 (3 rows x 2 cols)
    executeWorkbookCommand(
      h.session,
      createBatchSetCellContentsCommand([
        { sheetId: s1.id, address: makeCell(0, 0), content: { kind: "literal", value: 1 } },
        {
          sheetId: s1.id,
          address: makeCell(0, 1),
          content: { kind: "formula", formula: { source: "=A1+10" } },
        },
        {
          sheetId: s1.id,
          address: makeCell(0, 2),
          content: { kind: "formula", formula: { source: "=B$1+$A2" } },
        },
        { sheetId: s1.id, address: makeCell(1, 0), content: { kind: "literal", value: 2 } },
        { sheetId: s1.id, address: makeCell(1, 1), content: { kind: "literal", value: 3 } },
        { sheetId: s1.id, address: makeCell(1, 2), content: { kind: "literal", value: 4 } },
      ]),
    );
    executeWorkbookCommand(
      h.session,
      createSetSheetDataValidationsCommand(s1.id, [
        {
          id: "dv-tr",
          range: makeRange(0, 2, 0, 2), // C1 -> transposed to row 2, col 4 (E3)
          type: "whole",
          operator: "greaterThan",
          formula1: "0",
          allowBlank: true,
        },
      ]),
    );

    h.selection.value = makeRangeSelection(makeRange(0, 0, 1, 2));
    await h.clipboard.copySelection();

    h.selection.value = makeRangeSelection(makeRange(0, 4, 0, 4)); // E1
    await h.clipboard.pasteSpecial({ what: "all", transpose: true });

    // Original (0,1) -> target (1,4) E2. Offset: row +1, col +3. =A1+10 -> =D2+10
    expect(getCellContent(s1, makeCell(1, 4))).toEqual({
      kind: "formula",
      formula: { source: "=D2+10" },
    });
    // Original (0,2) C1 -> target (2,4) E3. Offset: row +2, col +2. =B$1+$A2 -> =D$1+$A4
    expect(getCellContent(s1, makeCell(2, 4))).toEqual({
      kind: "formula",
      formula: { source: "=D$1+$A4" },
    });
    expect(getCellContent(s1, makeCell(0, 5))).toEqual({ kind: "literal", value: 2 }); // A2 -> F1

    const transposedDv = (s1.dataValidations ?? []).find(
      (r) => r.range.start.row === 2 && r.range.start.column === 4,
    );
    expect(transposedDv).toBeDefined();

    // column-widths + transpose rejected
    await h.clipboard.pasteSpecial({ what: "column-widths", transpose: true });
    expect(h.feedbacks.at(-1)).toBe("pasteRejected");

    // merged cell on transposed destination rejected (E7:F8 overlaps paste to E6 -> E6:F8)
    s1.mergedCells.push(makeRange(6, 4, 7, 5));
    h.selection.value = makeRangeSelection(makeRange(5, 4, 5, 4));
    await h.clipboard.pasteSpecial({ what: "values", transpose: true });
    expect(h.feedbacks.at(-1)).toBe("mergedRangeUnsupported");
  });

  it("supports Paste Link same-sheet and cross-sheet including dynamically renamed sheet without overwriting styles/notes", async () => {
    const h = createClipboardHarness({ withSecondSheet: true });
    const s1 = h.sheet1;
    const s2 = h.sheet2!;

    executeWorkbookCommand(
      h.session,
      createBatchSetCellContentsCommand([
        { sheetId: s1.id, address: makeCell(0, 0), content: { kind: "literal", value: 123 } },
        // (0, 1) blank
        {
          sheetId: s1.id,
          address: makeCell(2, 0),
          content: { kind: "literal", value: 1 },
          style: { bold: true },
          note: { text: "Keep dest note" },
        },
        {
          sheetId: s2.id,
          address: makeCell(0, 0),
          content: { kind: "literal", value: 0 },
          style: { italic: true },
          note: { text: "Sheet2 note" },
        },
      ]),
    );

    h.selection.value = makeRangeSelection(makeRange(0, 0, 0, 1));
    await h.clipboard.copySelection();

    // Same-sheet link with skipBlanks
    h.selection.value = makeRangeSelection(makeRange(2, 0, 2, 0));
    await h.clipboard.pasteSpecial({ what: "all", link: true, skipBlanks: true });
    expect(getCellContent(s1, makeCell(2, 0))).toEqual({
      kind: "formula",
      formula: { source: "=A1" },
    });
    expect(getCellContent(s1, makeCell(2, 1))).toBeNull();
    expect(getCellStyle(s1, makeCell(2, 0))?.bold).toBe(true);
    expect(getCellNote(s1, makeCell(2, 0))?.text).toBe("Keep dest note");

    // Rename sheet1 AFTER copy, BEFORE cross-sheet Paste Link on sheet2!
    s1.name = "Revenue Q1";
    h.activeSheetId.value = s2.id;
    h.selection.value = makeRangeSelection(makeRange(0, 0, 0, 0));
    await h.clipboard.pasteSpecial({ what: "all", link: true, skipBlanks: true });
    expect(getCellContent(s2, makeCell(0, 0))).toEqual({
      kind: "formula",
      formula: { source: "='Revenue Q1'!A1" },
    });
    expect(getCellStyle(s2, makeCell(0, 0))?.italic).toBe(true);
    expect(getCellNote(s2, makeCell(0, 0))?.text).toBe("Sheet2 note");
  });

  it("undoes and redoes composite Paste Special commands in strictly 1 atomic step", async () => {
    const h = createClipboardHarness();
    const s1 = h.sheet1;

    executeWorkbookCommand(
      h.session,
      createBatchSetCellContentsCommand([
        { sheetId: s1.id, address: makeCell(0, 0), content: { kind: "literal", value: 77 } },
        { sheetId: s1.id, address: makeCell(2, 0), content: { kind: "literal", value: 11 } },
      ]),
    );
    executeWorkbookCommand(
      h.session,
      createSetSheetDataValidationsCommand(s1.id, [
        {
          id: "dv-atom",
          range: makeRange(0, 0, 0, 0),
          type: "whole",
          operator: "greaterThan",
          formula1: "0",
          allowBlank: true,
        },
      ]),
    );

    const historyLenBefore = h.session.history.undoStack.length;
    h.selection.value = makeRangeSelection(makeRange(0, 0, 0, 0));
    await h.clipboard.copySelection();
    h.selection.value = makeRangeSelection(makeRange(2, 0, 2, 0));
    await h.clipboard.pasteSpecial({ what: "all" });

    expect(h.session.history.undoStack.length).toBe(historyLenBefore + 1);
    expect(getCellContent(s1, makeCell(2, 0))).toEqual({ kind: "literal", value: 77 });
    expect(s1.dataValidations?.length).toBe(2);

    // 1 single Undo reverts both cell content AND data validation rule
    expect(undoWorkbookCommand(h.session)).toBe(true);
    expect(getCellContent(s1, makeCell(2, 0))).toEqual({ kind: "literal", value: 11 });
    expect(s1.dataValidations?.length).toBe(1);

    // 1 single Redo restores both
    expect(redoWorkbookCommand(h.session)).toBe(true);
    expect(getCellContent(s1, makeCell(2, 0))).toEqual({ kind: "literal", value: 77 });
    expect(s1.dataValidations?.length).toBe(2);
  });

  it("guards Cut+PasteSpecial, external clipboard local-only modes, and multi-range selection copy/paste", async () => {
    const h = createClipboardHarness();
    const s1 = h.sheet1;

    executeWorkbookCommand(
      h.session,
      createBatchSetCellContentsCommand([
        { sheetId: s1.id, address: makeCell(0, 0), content: { kind: "literal", value: 5 } },
        { sheetId: s1.id, address: makeCell(2, 0), content: { kind: "literal", value: 20 } },
      ]),
    );

    // Multi-range copy rejected
    h.selection.value = makeRangeSelection(makeRange(0, 0, 0, 0), [makeRange(1, 0, 1, 0)]);
    await h.clipboard.copySelection();
    expect(h.feedbacks.at(-1)).toBe("rangeMismatch");

    // Cut + Paste Special dialog / pasteSpecial rejected
    h.selection.value = makeRangeSelection(makeRange(0, 0, 0, 0));
    await h.clipboard.cutSelection();
    expect(h.clipboard.getPasteSpecialContext().cutMode).toBe(true);
    expect(h.clipboard.requestPasteSpecialDialog()).toBe(false);
    expect(h.feedbacks.at(-1)).toBe("pasteRejected");

    h.selection.value = makeRangeSelection(makeRange(2, 0, 2, 0));
    await h.clipboard.pasteSpecial({ what: "values" });
    expect(h.feedbacks.at(-1)).toBe("pasteRejected");
    expect(getCellContent(s1, makeCell(0, 0))).toEqual({ kind: "literal", value: 5 });

    // Multi-range paste rejected
    await h.clipboard.copySelection();
    h.selection.value = makeRangeSelection(makeRange(2, 0, 2, 0), [makeRange(3, 0, 3, 0)]);
    await h.clipboard.pasteSpecial({ what: "values" });
    expect(h.feedbacks.at(-1)).toBe("rangeMismatch");

    // External clipboard: allows values + operation/transpose/skipBlanks, rejects local-only modes
    h.memoryPort.setExternalText("3\t4");
    h.selection.value = makeRangeSelection(makeRange(2, 0, 2, 0));

    await h.clipboard.pasteSpecial({ what: "formulas" });
    expect(h.feedbacks.at(-1)).toBe("pasteRejected");
    expect(h.clipboard.getPasteSpecialContext().localCopy).toBe(false);

    await h.clipboard.pasteSpecial({ what: "all", link: true });
    expect(h.feedbacks.at(-1)).toBe("pasteRejected");

    await h.clipboard.pasteSpecial({ what: "values", operation: "add" });
    expect(getCellContent(s1, makeCell(2, 0))).toEqual({ kind: "literal", value: 23 });
  });
});

describe("useSheetGridEditorKeydown — Ctrl+Alt+V and multi-range Delete/Backspace", () => {
  it("invokes onOpenPasteSpecial on Ctrl+Alt+V / Cmd+Alt+V and skips when read-only", () => {
    const onOpenPasteSpecial = vi.fn();
    const onPasteValues = vi.fn();
    let readOnly = false;

    const handler = createSheetGridEditorKeydownHandler(
      createKeydownOptions({
        isSelectionReadOnly: () => readOnly,
        onPasteValues,
        onOpenPasteSpecial,
      }),
    );

    const ctrlEvt = new KeyboardEvent("keydown", {
      key: "v",
      ctrlKey: true,
      altKey: true,
      cancelable: true,
    });
    handler(ctrlEvt);
    expect(ctrlEvt.defaultPrevented).toBe(true);
    expect(onOpenPasteSpecial).toHaveBeenCalledTimes(1);
    expect(onPasteValues).not.toHaveBeenCalled();

    const metaEvt = new KeyboardEvent("keydown", {
      key: "V",
      metaKey: true,
      altKey: true,
      cancelable: true,
    });
    handler(metaEvt);
    expect(metaEvt.defaultPrevented).toBe(true);
    expect(onOpenPasteSpecial).toHaveBeenCalledTimes(2);

    readOnly = true;
    const roEvt = new KeyboardEvent("keydown", {
      key: "v",
      ctrlKey: true,
      altKey: true,
      cancelable: true,
    });
    handler(roEvt);
    expect(roEvt.defaultPrevented).toBe(false);
    expect(onOpenPasteSpecial).toHaveBeenCalledTimes(2);
  });

  it("clears all ranges on Delete via onClearSelections/onClearCells and enters edit mode on Backspace", () => {
    const ranges = [makeRange(0, 0, 0, 0), makeRange(2, 1, 3, 2)];
    const multiSelection = makeRangeSelection(ranges[0]!, [ranges[1]!]);
    const onClearSelections = vi.fn();
    const onClearCells = vi.fn();
    const beginEdit = vi.fn();

    const handlerWithBatch = createSheetGridEditorKeydownHandler(
      createKeydownOptions({
        getSelection: () => multiSelection,
        getSelectionRanges: () => ranges,
        onClearSelections,
        onClearCells,
        beginEdit,
      }),
    );
    const delEvt = new KeyboardEvent("keydown", { key: "Delete", cancelable: true });
    handlerWithBatch(delEvt);
    expect(delEvt.defaultPrevented).toBe(true);
    expect(onClearSelections).toHaveBeenCalledWith(ranges);

    const handlerFallback = createSheetGridEditorKeydownHandler(
      createKeydownOptions({
        getSelection: () => multiSelection,
        getSelectionRanges: () => ranges,
        onClearCells,
        beginEdit,
      }),
    );
    const delFallbackEvt = new KeyboardEvent("keydown", { key: "Delete", cancelable: true });
    handlerFallback(delFallbackEvt);
    expect(delFallbackEvt.defaultPrevented).toBe(true);
    expect(onClearCells).toHaveBeenCalledTimes(2);
    expect(onClearCells).toHaveBeenNthCalledWith(1, ranges[0]);
    expect(onClearCells).toHaveBeenNthCalledWith(2, ranges[1]);

    const bsEvt = new KeyboardEvent("keydown", { key: "Backspace", cancelable: true });
    handlerFallback(bsEvt);
    expect(bsEvt.defaultPrevented).toBe(true);
    expect(beginEdit).toHaveBeenCalledWith("replace", "");
    expect(onClearCells).toHaveBeenCalledTimes(2);
  });
});

describe("Paste Special UI — context menus and PasteSpecialDialog.vue", () => {
  const wrappers: Array<{ unmount: () => void }> = [];

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()?.unmount();
    }
    document.body.innerHTML = "";
  });

  it("exposes Paste Special... with Ctrl+Alt+V in ContextClipboardActions, SheetCellContextMenu, and SheetAxisContextMenu", async () => {
    const i18n = await createAppI18nAsync("en-US");
    const anchor = document.createElement("div");
    document.body.appendChild(anchor);
    const execute = vi.fn();

    const stripWrapper = mount(ContextClipboardActions, {
      props: { execute },
      global: { plugins: [i18n] },
    });
    wrappers.push(stripWrapper);
    await stripWrapper.get('[data-context-clipboard-action="paste-special"]').trigger("click");
    expect(execute).toHaveBeenCalledWith("paste-special");

    const cellClipboard = vi.fn();
    const cellWrapper = mount(SheetCellContextMenu, {
      props: { anchor, clipboard: cellClipboard },
      global: { plugins: [i18n] },
      attachTo: document.body,
    });
    wrappers.push(cellWrapper);
    await nextTick();
    const cellItem = document.body.querySelector<HTMLElement>('[data-cell-action="paste-special"]');
    expect(cellItem).not.toBeNull();
    expect(cellItem?.textContent).toContain("Ctrl+Alt+V");
    cellItem?.click();
    expect(cellClipboard).toHaveBeenCalledWith("paste-special");

    const cellMenuSurface = document.body.querySelector<HTMLElement>('[role="menu"]');
    cellMenuSurface?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "v",
        ctrlKey: true,
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(cellClipboard).toHaveBeenCalledTimes(2);
    expect(cellClipboard).toHaveBeenNthCalledWith(2, "paste-special");

    const axisClipboard = vi.fn();
    const axisWrapper = mount(SheetAxisContextMenu, {
      props: {
        axis: "column",
        selectionCount: 1,
        maxBeforeCount: 10,
        maxAfterCount: 10,
        minimumSize: 20,
        maximumSize: 500,
        anchor,
        clipboard: axisClipboard,
      },
      global: { plugins: [i18n] },
      attachTo: document.body,
    });
    wrappers.push(axisWrapper);
    await nextTick();
    const axisItem = document.body.querySelector<HTMLElement>('[data-axis-action="paste-special"]');
    expect(axisItem).not.toBeNull();
    expect(axisItem?.textContent).toContain("Ctrl+Alt+V");
    axisItem?.click();
    expect(axisClipboard).toHaveBeenCalledWith("paste-special");
    const menus = document.body.querySelectorAll<HTMLElement>('[role="menu"]');
    menus[menus.length - 1]?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "v",
        ctrlKey: true,
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(axisClipboard).toHaveBeenCalledTimes(2);
    expect(axisClipboard).toHaveBeenNthCalledWith(2, "paste-special");
  });

  it("disables incompatible options, orders Cancel before OK, and emits confirm/cancel from PasteSpecialDialog", async () => {
    const i18n = await createAppI18nAsync("en-US");
    const wrapper = mount(PasteSpecialDialog, {
      props: {
        visible: true,
        localCopy: true,
        cutMode: false,
      },
      global: { plugins: [i18n] },
      attachTo: document.body,
    });
    wrappers.push(wrapper);
    await nextTick();

    const cancelBtn = document.body.querySelector<HTMLButtonElement>("[data-paste-special-cancel]");
    const confirmBtn = document.body.querySelector<HTMLButtonElement>(
      "[data-paste-special-confirm]",
    );
    expect(cancelBtn).not.toBeNull();
    expect(confirmBtn).not.toBeNull();
    // Cancel must appear before OK in DOM order
    expect(
      Boolean(cancelBtn!.compareDocumentPosition(confirmBtn!) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    // Select formats -> operation options become disabled
    const formatsRadio = document.body.querySelector<HTMLElement>('[data-paste-what="formats"]');
    formatsRadio?.click();
    await nextTick();
    const opAddRadio = document.body.querySelector<HTMLElement>('[data-paste-operation="add"]');
    expect(
      opAddRadio?.querySelector("input")?.disabled ?? opAddRadio?.hasAttribute("disabled"),
    ).toBeTruthy();

    // Confirm emits normalized options with operation: "none"
    const expectedConfirm: GridPasteSpecialOptions = {
      what: "formats",
      operation: "none",
      skipBlanks: false,
      transpose: false,
      link: false,
    };
    confirmBtn!.click();
    await nextTick();
    expect(wrapper.emitted("confirm")?.[0]).toEqual([expectedConfirm]);

    // Checking transpose disables column-widths
    const transposeBox = document.body.querySelector<HTMLElement>("[data-paste-special-transpose]");
    transposeBox?.querySelector<HTMLInputElement>("input")?.click();
    await nextTick();
    expect(
      document.body
        .querySelector<HTMLElement>('[data-paste-what="column-widths"]')
        ?.querySelector("input")?.disabled,
    ).toBe(true);
    transposeBox?.querySelector<HTMLInputElement>("input")?.click();
    await nextTick();

    // Selecting column-widths disables transpose and skipBlanks
    document.body.querySelector<HTMLElement>('[data-paste-what="column-widths"]')?.click();
    await nextTick();
    expect(
      document.body
        .querySelector<HTMLElement>("[data-paste-special-transpose]")
        ?.querySelector("input")?.disabled,
    ).toBe(true);
    expect(
      document.body
        .querySelector<HTMLElement>("[data-paste-special-skip-blanks]")
        ?.querySelector("input")?.disabled,
    ).toBe(true);

    // Paste Link button emits link: true
    const linkBtn = document.body.querySelector<HTMLButtonElement>("[data-paste-special-link]");
    linkBtn?.click();
    await nextTick();
    expect(wrapper.emitted("confirm")?.[1]).toEqual([
      {
        what: "all",
        operation: "none",
        skipBlanks: false,
        transpose: false,
        link: true,
      },
    ]);

    // Cancel emits cancel
    cancelBtn!.click();
    await nextTick();
    expect(wrapper.emitted("cancel")).toHaveLength(1);

    // External clipboard disables local-only options and shows hint
    await wrapper.setProps({ localCopy: false, cutMode: false });
    await nextTick();
    expect(document.body.querySelector("[data-paste-special-hint]")).not.toBeNull();
    expect(
      document.body
        .querySelector<HTMLElement>('[data-paste-what="formulas"]')
        ?.querySelector("input")?.disabled,
    ).toBe(true);
    expect(
      document.body.querySelector<HTMLButtonElement>("[data-paste-special-link]")?.disabled,
    ).toBe(true);

    // Cut mode also disables local-only options and shows hint
    await wrapper.setProps({ localCopy: true, cutMode: true });
    await nextTick();
    expect(document.body.querySelector("[data-paste-special-hint]")).not.toBeNull();
    expect(
      document.body
        .querySelector<HTMLElement>('[data-paste-what="validations"]')
        ?.querySelector("input")?.disabled,
    ).toBe(true);
    expect(
      document.body.querySelector<HTMLButtonElement>("[data-paste-special-link]")?.disabled,
    ).toBe(true);
  });
});
