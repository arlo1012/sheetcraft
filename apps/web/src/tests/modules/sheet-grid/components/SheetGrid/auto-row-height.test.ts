import {
  createResizeSheetDimensionCommand,
  createSetSheetFilterCommand,
} from "@sheetcraft/core/commands";
import { defineComponent, h, markRaw, nextTick } from "vue";
import { mount } from "@vue/test-utils";
import { describe, expect, test, vi } from "vitest";
import {
  DEFAULT_ROW_HEIGHT,
  getDefaultRowHeight,
  setCellContent,
  setCellStyle,
  setCellValue,
  setColumnWidth,
  setRowHeight,
} from "@sheetcraft/core/workbook";
import { useSpreadsheetWorkspaceController } from "../../../../../app/composables/useSpreadsheetWorkspaceController";
import { createAppI18n } from "../../../../../shared/i18n";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import SheetGrid from "../../../../../modules/sheet-grid/components/SheetGrid.vue";
import { createGridTestActions } from "./grid-actions";
import { mountSheetGrid, triggerAxisResize } from "./fixture";
import SheetSurface from "../../../../../modules/sheet-grid/components/SheetSurface.vue";
import { useSheetDisplaySnapshot } from "../../../../../modules/sheet-rendering/canvas/sheet-display-snapshot";

function renderedRowHeight(
  wrapper: ReturnType<typeof mountSheetGrid>["wrapper"],
  row: number,
): number {
  const frame = wrapper.getComponent(SheetSurface).props("frame") as {
    rowHeaders: readonly { items: readonly { index: number; size: number }[] }[];
  };
  return (
    frame.rowHeaders.flatMap((pane) => pane.items).find((item) => item.index === row)?.size ?? 0
  );
}

type Controller = ReturnType<typeof useSpreadsheetWorkspaceController>;
function mountCalculatedGrid(setup: (controller: Controller) => void) {
  let controller!: Controller;
  const host = defineComponent({
    setup() {
      const c = (controller = useSpreadsheetWorkspaceController({
        idFactory: createSequentialIdFactory(),
      }));
      setup(c);
      const sheet = c.activeSheet.value;
      const display = useSheetDisplaySnapshot({
        getSheet: () => sheet,
        getEvaluator: () => c.activeSheetEvaluator.value,
        getRevision: () => c.workbookRevision.value,
        getStructureRevision: () => c.structureRevision.value,
        getMutationDelta: c.getSheetMutationDelta,
      });
      const actions = createGridTestActions();
      return () =>
        h(SheetGrid, {
          sheet,
          workbook: c.session.workbook,
          evaluator: c.activeSheetEvaluator.value,
          displaySnapshot: display.value,
          workbookRevision: c.workbookRevision.value,
          structureRevision: c.structureRevision.value,
          getSheetMutationDelta: c.getSheetMutationDelta,
          viewState: c.activeSheetViewState.value,
          actions,
          onViewStateChange: (state) => c.updateActiveSheetViewState(state),
        });
    },
  });
  const wrapper = mount(host, {
    attachTo: document.body,
    global: { plugins: [createAppI18n()] },
  });
  const grid = wrapper.getComponent(SheetGrid);
  return { controller, wrapper, height: (row = 0) => renderedRowHeight(grid as never, row) };
}

describe("SheetGrid automatic row height", () => {
  test.each([
    { mode: "a wrapped formula", sourceRow: 0, input: "wrapped ".repeat(12) },
    { mode: "a numeric formula becoming multiline", sourceRow: 1, input: "first\nsecond" },
  ])("updates $mode atomically with a shared display revision", async ({ sourceRow, input }) => {
    const source = { row: sourceRow, column: 0 };
    const { controller, wrapper, height } = mountCalculatedGrid((c) => {
      const sheet = c.activeSheet.value;
      for (let row = 0; row < 600; row++) {
        setCellValue(sheet, { row, column: 0 }, row + 1);
        setCellContent(
          sheet,
          { row, column: 1 },
          {
            kind: "formula",
            formula: { source: `=A${row === 0 ? sourceRow + 1 : row + 1}` },
          },
        );
      }
      const b1 = { row: 0, column: 1 };
      if (sourceRow === 0) setCellStyle(sheet, b1, { wrapText: true });
      else
        sheet.conditionalFormats = [
          {
            id: "plain-fill",
            anchor: b1,
            ranges: [{ start: b1, end: b1 }],
            condition: { kind: "cellValue", operator: "greaterThan", value: 0 },
            style: { fillColor: "#FDE68A" },
          },
        ];
    });
    try {
      expect(height()).toBe(getDefaultRowHeight(controller.activeSheet.value));
      expect(controller.commitCell({ address: source, input })).toBe(true);
      const read = vi.spyOn(controller.activeSheetEvaluator.value, "getComputedValue");
      await nextTick();
      expect(height()).toBeGreaterThan(DEFAULT_ROW_HEIGHT);
      expect(read.mock.calls.some(([cell]) => cell.row === 599)).toBe(false);
      controller.undo();
      await nextTick();
      expect(height()).toBe(getDefaultRowHeight(controller.activeSheet.value));
    } finally {
      wrapper.unmount();
    }
  });

  test("retains tall cells without remeasuring remote rows for filter-only updates", async () => {
    const { controller, wrapper, height } = mountCalculatedGrid((c) => {
      const sheet = c.activeSheet.value;
      for (let row = 0; row < 600; row++) {
        setCellValue(sheet, { row, column: 0 }, row === 0 ? "one\ntwo" : row);
        setCellContent(
          sheet,
          { row, column: 1 },
          { kind: "formula", formula: { source: `=A${row + 1}` } },
        );
      }
    });
    try {
      const before = height();
      expect(before).toBeGreaterThan(DEFAULT_ROW_HEIGHT);
      const sheet = controller.activeSheet.value;
      const filter = {
        range: { start: { row: 0, column: 0 }, end: { row: 599, column: 1 } },
        columns: [],
      };
      for (const apply of [
        () => controller.executeCommand(createSetSheetFilterCommand(sheet.id, filter)),
        () => controller.undo(),
        () => controller.redo(),
      ]) {
        expect(apply()).toBe(true);
        const read = vi.spyOn(controller.activeSheetEvaluator.value, "getComputedValue");
        await nextTick();
        expect(height()).toBe(before);
        expect(read.mock.calls.some(([cell]) => cell.row === 599)).toBe(false);
        read.mockRestore();
      }
    } finally {
      wrapper.unmount();
    }
  });

  test("remeasures both sets of cross-sheet formulas when their combined report exceeds 512 cells", async () => {
    let sourceId!: string;
    const { controller, wrapper, height } = mountCalculatedGrid((c) => {
      const source = c.activeSheet.value;
      sourceId = source.id;
      setCellValue(source, { row: 0, column: 0 }, 1);
      setCellValue(source, { row: 1, column: 0 }, 2);
      c.addSheet();
      for (let row = 0; row < 513; row++) {
        setCellContent(
          c.activeSheet.value,
          { row, column: 0 },
          {
            kind: "formula",
            formula: { source: `='${source.name}'!A${(row % 2) + 1}` },
          },
        );
      }
    });
    try {
      expect(height()).toBe(getDefaultRowHeight(controller.activeSheet.value));
      const before = controller.workbookRevision.value;
      for (const row of [0, 1]) {
        expect(
          controller.commitCell({
            sheetId: sourceId,
            address: { row, column: 0 },
            input: "first\nsecond",
          }),
        ).toBe(true);
      }
      const merged = controller.getSheetMutationDelta(
        controller.activeSheet.value.id,
        before,
        controller.workbookRevision.value,
      );
      expect(merged?.changedCells).toEqual([]);
      expect(merged?.changedFormulaCells).toBeUndefined();
      await nextTick();
      expect(height(0)).toBeGreaterThan(DEFAULT_ROW_HEIGHT);
      expect(height(1)).toBeGreaterThan(DEFAULT_ROW_HEIGHT);
    } finally {
      wrapper.unmount();
    }
  });

  test("a column resize can change a volatile formula on a different column", async () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.2);
    const address = { row: 0, column: 0 };
    const { controller, wrapper, height } = mountCalculatedGrid((c) => {
      setCellContent(c.activeSheet.value, address, {
        kind: "formula",
        formula: { source: '=IF(RAND()<0.5,1,"a"&CHAR(10)&"b")' },
      });
    });
    try {
      const read = () => controller.activeSheetEvaluator.value.getComputedValue(address);
      expect(read()).toBe(1);
      expect(height()).toBe(getDefaultRowHeight(controller.activeSheet.value));
      random.mockReturnValue(0.9);
      expect(
        controller.executeCommand(
          createResizeSheetDimensionCommand(controller.activeSheet.value.id, "column", 3, 180),
        ),
      ).toBe(true);
      await nextTick();
      expect(read()).toBe("a\nb");
      expect(height()).toBeGreaterThan(DEFAULT_ROW_HEIGHT);
    } finally {
      random.mockRestore();
      wrapper.unmount();
    }
  });

  test("reflows wrapped rows for content, column width, and font changes", async () => {
    const { sheet, wrapper } = mountSheetGrid();
    const text = "A long sentence with enough words to wrap in the default spreadsheet column.";
    setCellValue(sheet, { row: 0, column: 0 }, text);
    setCellStyle(sheet, { row: 0, column: 0 }, { wrapText: true });
    await nextTick();
    const wrappedHeight = renderedRowHeight(wrapper, 0);
    expect(wrappedHeight).toBeGreaterThan(DEFAULT_ROW_HEIGHT);

    setColumnWidth(sheet, 0, 640);
    await nextTick();
    expect(renderedRowHeight(wrapper, 0)).toBe(DEFAULT_ROW_HEIGHT);

    setColumnWidth(sheet, 0, 96);
    setCellStyle(sheet, { row: 0, column: 0 }, { wrapText: true, fontSize: 24 });
    await nextTick();
    expect(renderedRowHeight(wrapper, 0)).toBeGreaterThan(wrappedHeight);

    setCellValue(sheet, { row: 0, column: 0 }, "short");
    await nextTick();
    expect(renderedRowHeight(wrapper, 0)).toBeGreaterThanOrEqual(DEFAULT_ROW_HEIGHT);

    setCellStyle(sheet, { row: 0, column: 0 }, { fontSize: 24 });
    await nextTick();
    expect(renderedRowHeight(wrapper, 0)).toBeGreaterThan(DEFAULT_ROW_HEIGHT);

    setCellStyle(sheet, { row: 0, column: 0 }, undefined);
    await nextTick();
    expect(renderedRowHeight(wrapper, 0)).toBe(DEFAULT_ROW_HEIGHT);
  });

  test("keeps manual row height authoritative until it is reset", async () => {
    const { sheet, wrapper } = mountSheetGrid();
    setCellValue(sheet, { row: 0, column: 0 }, "wrapped ".repeat(20));
    setCellStyle(sheet, { row: 0, column: 0 }, { wrapText: true });
    await nextTick();
    const automaticHeight = renderedRowHeight(wrapper, 0);
    expect(automaticHeight).toBeGreaterThan(DEFAULT_ROW_HEIGHT);

    setRowHeight(sheet, 0, 20);
    await nextTick();
    expect(renderedRowHeight(wrapper, 0)).toBe(20);

    setRowHeight(sheet, 0, DEFAULT_ROW_HEIGHT);
    await nextTick();
    expect(renderedRowHeight(wrapper, 0)).toBe(automaticHeight);
  });

  test("keeps row geometry stable until a wrapped edit is committed", async () => {
    const { session, sheet, wrapper } = mountSheetGrid();
    setCellStyle(sheet, { row: 0, column: 0 }, { wrapText: true });
    const editor = wrapper.get<HTMLTextAreaElement>("textarea.cell-editor");

    await editor.trigger("keydown", { key: "F2" });
    await editor.setValue("A long wrapped draft that changes row geometry before it is committed.");

    expect(renderedRowHeight(wrapper, 0)).toBe(DEFAULT_ROW_HEIGHT);
    expect(editor.attributes("wrap")).toBe("soft");
    expect(editor.attributes("aria-keyshortcuts")).toBe("Alt+Enter Control+F2 F2 F4");
    expect(session.history.undoStack).toHaveLength(0);

    await editor.trigger("keydown", { key: "Enter" });
    expect(renderedRowHeight(wrapper, 0)).toBeGreaterThan(DEFAULT_ROW_HEIGHT);
    expect(session.history.undoStack).toHaveLength(1);
  });

  test("reconciles auto row heights incrementally with markRaw sheet and commits after column resize drag", async () => {
    let ctrl!: ReturnType<typeof useSpreadsheetWorkspaceController>;
    const Host = defineComponent({
      setup() {
        ctrl = useSpreadsheetWorkspaceController({ idFactory: createSequentialIdFactory() });
        const actions = createGridTestActions();
        actions.cells.commitCell.mockImplementation((payload) => ctrl.commitCell(payload));
        actions.cells.resizeDimension.mockImplementation((payload) =>
          ctrl.resizeDimension({
            axis: payload.axis,
            index: payload.index,
            size: payload.size,
          }),
        );
        return () =>
          h(SheetGrid, {
            sheet: markRaw(ctrl.activeSheet.value),
            workbook: ctrl.session.workbook,
            evaluator: ctrl.activeSheetEvaluator.value,
            workbookRevision: ctrl.workbookRevision.value,
            structureRevision: ctrl.structureRevision.value,
            getSheetMutationDelta: ctrl.getSheetMutationDelta,
            viewState: ctrl.activeSheetViewState.value,
            actions,
            onViewStateChange: (state) => ctrl.updateActiveSheetViewState(state),
          });
      },
    });
    const gridWrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [createAppI18n()] },
    });
    try {
      const sheetGrid = gridWrapper.getComponent(SheetGrid);
      const getRow0Height = () => {
        const frame = sheetGrid.getComponent(SheetSurface).props("frame") as {
          rowHeaders: readonly { items: readonly { index: number; size: number }[] }[];
        };
        return (
          frame.rowHeaders.flatMap((pane) => pane.items).find((item) => item.index === 0)?.size ?? 0
        );
      };

      ctrl.applyCellStyle({ wrapText: true });
      expect(
        ctrl.commitCell({
          address: { row: 0, column: 0 },
          input: "A long wrapped text string that should exceed one line in default column width.",
        }),
      ).toBe(true);
      await nextTick();
      const wrappedHeight = getRow0Height();
      expect(wrappedHeight).toBeGreaterThan(DEFAULT_ROW_HEIGHT);

      // Drag-resize column 0 much wider via pointer sequence so dimensionResize holds then commits
      const surface = sheetGrid.getComponent(SheetSurface);
      const frame = surface.props("frame") as {
        scale: number;
        columnHeaders: readonly {
          items: readonly { index: number; offset: number; size: number }[];
        }[];
      };
      const col0 = frame.columnHeaders
        .flatMap((pane) => pane.items)
        .find((item) => item.index === 0)!;
      const bounds = surface
        .get<HTMLCanvasElement>("[data-sheet-surface]")
        .element.getBoundingClientRect();
      const startX = bounds.left + (col0.offset + col0.size - 1) * frame.scale;

      await triggerAxisResize(sheetGrid as never, "column", 0, { button: 0, pointerId: 11 });
      const move = new MouseEvent("pointermove", {
        buttons: 1,
        clientX: startX + 520,
      }) as PointerEvent;
      Object.defineProperty(move, "pointerId", { value: 11 });
      window.dispatchEvent(move);
      await nextTick();
      // Still cached height during drag preview
      expect(getRow0Height()).toBe(wrappedHeight);

      const up = new MouseEvent("pointerup", { clientX: startX + 520 }) as PointerEvent;
      Object.defineProperty(up, "pointerId", { value: 11 });
      window.dispatchEvent(up);
      await nextTick();
      expect(getRow0Height()).toBe(getDefaultRowHeight(ctrl.activeSheet.value));
    } finally {
      gridWrapper.unmount();
    }
  });
});
