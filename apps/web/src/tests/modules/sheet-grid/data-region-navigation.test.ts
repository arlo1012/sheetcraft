import { mount } from "@vue/test-utils";
import { describe, expect, test, vi } from "vitest";
import { createBuiltinTableStyles } from "@sheetcraft/core/table-styles";
import { createSheet, setCellContent, type Sheet } from "@sheetcraft/core/workbook";
import { createCellSelection, getSelectionRange } from "@sheetcraft/sheet-engine/selection";
import { createSheetGeometry } from "@sheetcraft/sheet-engine/geometry";
import {
  createColumnVisibilityIndex,
  createRowVisibilityIndex,
} from "@sheetcraft/sheet-engine/visibility";
import { createSheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { computed, defineComponent, ref, shallowRef } from "vue";
import {
  createAxisVisibilityNavigator,
  findDataRegionEdge,
  findSmartSelectRegion,
  findUsedSheetEnd,
} from "../../../modules/sheet-grid/data-region-navigation";
import { createSheetGridEditorKeydownHandler } from "../../../modules/sheet-grid/useSheetGridEditorKeydown";
import { useSheetGridSelectionAndNavigation } from "../../../modules/sheet-grid/composables/useSheetGridSelectionAndNavigation";
import { useSheetAutoFill } from "../../../modules/sheet-grid/composables/useSheetAutoFill";
import { useCellEditSession } from "../../../shared/cell-editing/useCellEditSession";
import { createSheetRenderFrame } from "../../../modules/sheet-grid/rendering/sheet-render-frame";
import { createAppI18nAsync } from "../../../shared/i18n";

function createPopulatedSheet() {
  const sheet = createSheet("Data", "sheet-1");
  // Contiguous region B2:D4 (rows 1..3, cols 1..3)
  for (let row = 1; row <= 3; row += 1) {
    for (let column = 1; column <= 3; column += 1) {
      setCellContent(sheet, { row, column }, { kind: "literal", value: row * 10 + column });
    }
  }
  // Island at F2 (row 1, col 5)
  setCellContent(sheet, { row: 1, column: 5 }, { kind: "literal", value: 99 });
  return sheet;
}

describe("data-region-navigation & grid keyboard contracts", () => {
  test("findDataRegionEdge implements Excel Ctrl+Arrow jumping across filled regions and gaps", () => {
    const sheet = createPopulatedSheet();
    const rows = createRowVisibilityIndex({ rowCount: 20, defaultRowHeight: 20 });
    const cols = createColumnVisibilityIndex({ columnCount: 20, defaultColumnWidth: 80 });
    const nav = createAxisVisibilityNavigator(rows, cols);

    // From B2 right -> reaches D2 (end of contiguous filled block)
    expect(findDataRegionEdge(sheet, { row: 1, column: 1 }, { columns: 1 }, nav)).toEqual({
      row: 1,
      column: 3,
    });

    // From D2 right -> jumps over blank E2 to F2
    expect(findDataRegionEdge(sheet, { row: 1, column: 3 }, { columns: 1 }, nav)).toEqual({
      row: 1,
      column: 5,
    });

    // From F2 right (no more filled cells) -> jumps to right edge (col 19)
    expect(findDataRegionEdge(sheet, { row: 1, column: 5 }, { columns: 1 }, nav)).toEqual({
      row: 1,
      column: 19,
    });
  });

  test("Ctrl+A selects the data region first and the full sheet on the second press", () => {
    const sheet = createPopulatedSheet();
    const { nav, selection } = createNavigation(sheet);
    nav.smartSelectAll();
    expect(getSelectionRange(selection.value)).toEqual({
      start: { row: 1, column: 1 },
      end: { row: 3, column: 3 },
    });
    nav.smartSelectAll();
    expect(selection.value.mode).toBe("all");
  });

  test("Ctrl+End reaches the last populated column across an empty gap", () => {
    const sheet = createPopulatedSheet();
    const rows = createRowVisibilityIndex({ rowCount: 50, defaultRowHeight: 20 });
    const cols = createColumnVisibilityIndex({ columnCount: 20, defaultColumnWidth: 80 });
    const nav = createAxisVisibilityNavigator(rows, cols);
    expect(findUsedSheetEnd(sheet, nav)).toEqual({ row: 3, column: 5 });
  });

  test.each([
    [25_000, 1],
    [500, 200],
  ])("Ctrl+A includes every cell in a %i × %i block", (height, width) => {
    const sheet = createSheet("Large", "large");
    const cell = { content: { kind: "literal" as const, value: 0 } };
    for (let row = 0; row < height; row++) {
      for (let column = 0; column < width; column++) sheet.cells.set(`${row}:${column}`, cell);
    }
    expect(findSmartSelectRegion(sheet, { row: 0, column: 0 })).toEqual({
      start: { row: 0, column: 0 },
      end: { row: height - 1, column: width - 1 },
    });
  });

  test("Ctrl+A follows separate diagonal neighbors of a blank origin without crossing gaps", () => {
    const sheet = createSheet("Sparse", "sparse");
    for (const key of ["0:0", "1:1", "2:2", "4:4", "5:5", "5:6", "5:8", "999999:0"]) {
      sheet.cells.set(key, { content: { kind: "literal", value: false } });
    }
    sheet.cells.set("3:3", { content: { kind: "literal", value: "" } });
    sheet.cells.set("5:7", { style: { bold: true } });
    expect(findSmartSelectRegion(sheet, { row: 3, column: 3 })).toEqual({
      start: { row: 0, column: 0 },
      end: { row: 5, column: 6 },
    });
    expect(findSmartSelectRegion(sheet, { row: 500_000, column: 0 })).toBeNull();
  });

  test("Ctrl+A prefers a structured table even when adjacent cells are populated", () => {
    const sheet = createPopulatedSheet();
    const range = { start: { row: 1, column: 1 }, end: { row: 3, column: 1 } };
    sheet.tables = [
      {
        id: "table",
        name: "Table1",
        range,
        columns: [{ id: "amount", name: "Amount" }],
        style: createBuiltinTableStyles()[0]!,
        headerRow: true,
        totalRow: false,
        firstColumn: false,
        lastColumn: false,
        bandedRows: true,
        bandedColumns: false,
        filterButton: true,
        filter: null,
      },
    ];
    expect(findSmartSelectRegion(sheet, { row: 2, column: 1 })).toEqual(range);
  });

  function createNavigation(sheet: Sheet) {
    const selection = shallowRef(createCellSelection({ row: 1, column: 1 }));
    const activeCell = computed(() => selection.value.active);
    const geometry = computed(() =>
      createSheetGeometry({ rowCount: 10, columnCount: 10, rowHeight: 20, columnWidth: 80 }),
    );
    const rows = computed(() => createRowVisibilityIndex({ rowCount: 10, defaultRowHeight: 20 }));
    const cols = computed(() =>
      createColumnVisibilityIndex({ columnCount: 10, defaultColumnWidth: 80 }),
    );
    const layout = computed(() =>
      createSheetViewportLayout({
        geometry: geometry.value,
        rows: rows.value,
        columns: cols.value,
        viewportSize: { width: 400, height: 200 },
      }),
    );

    const nav = useSheetGridSelectionAndNavigation({
      getSheet: () => sheet,
      isFormatPainterActive: () => false,
      selection,
      activeCell,
      layout,
      geometry,
      navigationRows: rows,
      navigationColumns: cols,
      outlineHiddenColumnSet: computed(() => new Set<number>()),
      selectedImageId: ref<string | null>(null),
      clearContextMenus: vi.fn(),
      getReferenceEditor: () => null,
      editSession: useCellEditSession({ onCommit: () => true }),
      formulaReferenceRange: ref(),
      setFormulaReferenceDragEditor: vi.fn(),
      isEditing: computed(() => false),
      isComposing: computed(() => false),
      hasActiveDimensionResize: () => false,
      hasPendingClipboardRange: () => false,
      hasActiveTransparentColor: () => false,
      cancelTransparentColor: vi.fn(),
      hasActivePictureCrop: () => false,
      onPictureCropKeydown: vi.fn(),
      dimensionReadOnly: () => false,
      ensureGridExtentContains: vi.fn(),
      ensureSelectionVisible: vi.fn(),
      emitViewState: vi.fn(),
      focusEditor: vi.fn(),
      finishCellEdit: () => true,
      cancelCellEdit: vi.fn(),
      onCellEditorBlur: vi.fn(),
      deferSelectionWhileComposing: () => false,
      stopDragSelection: vi.fn(),
      startDragSelection: vi.fn(),
      stopFormulaReferenceDragInternal: vi.fn(),
      startFormulaReferenceDrag: vi.fn(),
      requestDimensionResize: vi.fn(),
      startDimensionResize: vi.fn(),
      stopDimensionResize: vi.fn(),
      clearPendingClipboard: vi.fn(),
      handleHistoryShortcut: () => false,
      onCancelFormatPainter: vi.fn(),
    });

    return { nav, selection };
  }

  test("exits multi-cell merged ranges smoothly with moveSelection", () => {
    const sheet = createSheet("Merged", "sheet-m");
    sheet.mergedCells = [{ start: { row: 1, column: 1 }, end: { row: 2, column: 2 } }];
    const { nav, selection } = createNavigation(sheet);
    nav.moveSelection({ columns: 1 }, false);
    expect(selection.value.active).toEqual({ row: 1, column: 3 });

    // Enter merged B2:C3 from D2 (lands on C2), then ArrowLeft exits past merged B2:C3 to A2
    nav.moveSelection({ columns: -1 }, false);
    expect(selection.value.active).toEqual({ row: 1, column: 2 });
    nav.moveSelection({ columns: -1 }, false);
    expect(selection.value.active).toEqual({ row: 1, column: 0 });

    // From B2 (merged B2:C3), ArrowDown exits below merged range to B4
    nav.setActiveCell({ row: 1, column: 1 }, false);
    nav.moveSelection({ rows: 1 }, false);
    expect(selection.value.active).toEqual({ row: 3, column: 1 });
  });

  test("single-cell Ctrl+D and Ctrl+R copy from row above / column left without expanding selection", async () => {
    const sheet = createSheet("Fill", "sheet-f");
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: 42 });
    const apply = vi.fn(() => ({
      ok: true as const,
      session: {
        id: 1,
        sheetId: sheet.id,
        range: { start: { row: 0, column: 0 }, end: { row: 1, column: 0 } },
        mode: "copy" as const,
        availableModes: ["copy" as const],
        revision: 1,
      },
    }));
    const onResult = vi.fn();
    let api!: ReturnType<typeof useSheetAutoFill>;

    const Host = defineComponent({
      props: { targetRange: { type: Object, required: true } },
      setup(props) {
        api = useSheetAutoFill({
          getSheet: () => sheet,
          getRevision: () => 1,
          getRange: () =>
            props.targetRange as {
              start: { row: number; column: number };
              end: { row: number; column: number };
            },
          getCanFill: () => true,
          getLayout: () =>
            createSheetViewportLayout({
              geometry: createSheetGeometry({
                rowCount: 5,
                columnCount: 5,
                rowHeight: 20,
                columnWidth: 80,
              }),
              rows: createRowVisibilityIndex({ rowCount: 5, defaultRowHeight: 20 }),
              viewportSize: { width: 400, height: 200 },
            }),
          getHeaderSize: () => ({ width: 48, height: 28 }),
          getRoot: () => null,
          getScroller: () => null,
          getViewportSize: () => ({ width: 400, height: 200 }),
          getScale: () => 1,
          getContentRowCount: () => 5,
          getCellAtClientPoint: () => null,
          apply,
          onBeforeStart: vi.fn(),
          onResult,
          onFeedback: vi.fn(),
          onEndSession: vi.fn(),
          onEnsureGridExtentContains: vi.fn(),
          onEnsureGridExtentCoversViewport: vi.fn(),
          onScrollPositionChange: vi.fn(),
          focusGrid: vi.fn(),
        });
        return () => null;
      },
    });

    const i18n = await createAppI18nAsync("en-US");
    const wrapper = mount(Host, {
      global: { plugins: [i18n] },
      props: { targetRange: { start: { row: 1, column: 0 }, end: { row: 1, column: 0 } } },
    });
    expect(api.fillSelection("down")).toBe(true);
    expect(apply).toHaveBeenCalledWith(
      expect.objectContaining({
        source: { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
        range: { start: { row: 0, column: 0 }, end: { row: 1, column: 0 } },
        copy: true,
      }),
    );
    expect(onResult).toHaveBeenCalledWith(
      { start: { row: 1, column: 0 }, end: { row: 1, column: 0 } },
      { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
      { row: 1, column: 0 },
    );
    wrapper.unmount();

    const wrapperRight = mount(Host, {
      global: { plugins: [i18n] },
      props: { targetRange: { start: { row: 0, column: 1 }, end: { row: 0, column: 1 } } },
    });
    expect(api.fillSelection("right")).toBe(true);
    expect(apply).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
        range: { start: { row: 0, column: 0 }, end: { row: 0, column: 1 } },
        copy: true,
      }),
    );
    wrapperRight.unmount();
  });

  test("locked cells allow Ctrl+A and Ctrl+Space while plain typing requests unlock", () => {
    const sheet = createSheet("Locked", "sheet-l");
    const selection = createCellSelection({ row: 1, column: 1 });
    const geometry = createSheetGeometry({
      rowCount: 5,
      columnCount: 5,
      rowHeight: 20,
      columnWidth: 80,
    });
    const rows = createRowVisibilityIndex({ rowCount: 5, defaultRowHeight: 20 });
    const layout = createSheetViewportLayout({
      geometry,
      rows,
      viewportSize: { width: 400, height: 200 },
    });
    const smartSelectAll = vi.fn();
    const selectAxisSpan = vi.fn();
    const onUnlockRange = vi.fn();

    const handler = createSheetGridEditorKeydownHandler({
      rowHeaderWidth: 48,
      getSheet: () => sheet,
      getSelection: () => selection,
      getSelectedRange: () => getSelectionRange(selection),
      getActiveCell: () => selection.active,
      getLayout: () => layout,
      getRenderFrame: () => createSheetRenderFrame(layout, { width: 48, height: 28 }, 1),
      getRootElement: () => null,
      getScale: () => 1,
      isEditing: () => false,
      isComposing: () => false,
      isReadOnly: () => false,
      isCellReadOnly: () => true,
      isSelectionReadOnly: () => true,
      isFormatPainterActive: () => false,
      isFlashFillBlocked: () => false,
      editSession: useCellEditSession({ onCommit: () => true }),
      getEditingValue: () => "",
      setEditingValue: vi.fn(),
      insertEditorLineBreak: vi.fn(),
      handleHistoryShortcut: () => false,
      handleReferenceKeydown: () => false,
      openActiveCellContextMenu: vi.fn(),
      openAxisContextMenu: vi.fn(),
      beginEdit: vi.fn(),
      cancelEdit: vi.fn(),
      traverseSelection: vi.fn(),
      moveSelection: vi.fn(),
      smartSelectAll,
      selectAxisSpan,
      selectAxis: vi.fn(),
      fillSelection: vi.fn(),
      clearPendingClipboard: vi.fn(),
      onOpenHyperlink: vi.fn(),
      onChooseFromColumn: vi.fn(),
      onFormatPainterTarget: vi.fn(),
      onUnlockRange,
      onFlashFill: vi.fn(),
      onClearCells: vi.fn(),
      onEditNote: vi.fn(),
    });

    handler({
      key: "a",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as unknown as KeyboardEvent);
    expect(smartSelectAll).toHaveBeenCalledOnce();
    expect(onUnlockRange).not.toHaveBeenCalled();

    handler({
      key: " ",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as unknown as KeyboardEvent);
    expect(selectAxisSpan).toHaveBeenCalledWith("columns");
    expect(onUnlockRange).not.toHaveBeenCalled();

    handler({
      key: "x",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as unknown as KeyboardEvent);
    expect(onUnlockRange).toHaveBeenCalledOnce();
  });
});
