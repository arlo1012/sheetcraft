import { createApp, defineComponent } from "vue";
import { describe, expect, test, vi } from "vitest";
import { createWorkbookSession, executeWorkbookCommand } from "@sheetcraft/core/history";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { createThemedTableStyles } from "@sheetcraft/core/table-styles";
import type { SheetSlicerDrawing } from "@sheetcraft/core/sheet-drawings";
import {
  createWorkbook,
  getActiveSheet,
  setCellContent,
  type SheetTable,
} from "@sheetcraft/core/workbook";
import { useTableSlicers } from "../../../modules/slicers/useTableSlicers";

function mountComposable<T>(setup: () => T): { value: T; unmount: () => void } {
  let result!: T;
  const host = document.createElement("div");
  const app = createApp(
    defineComponent({
      setup() {
        result = setup();
        return () => null;
      },
    }),
  );
  app.mount(host);
  return { value: result, unmount: () => app.unmount() };
}

function createFixture(options?: { protected?: boolean; editObjects?: true; autoFilter?: true }) {
  const workbook = createWorkbook({ id: "slicer-suite", sheetId: "sheet-1" });
  const sheet = getActiveSheet(workbook);
  setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: "Region" });
  setCellContent(sheet, { row: 0, column: 1 }, { kind: "literal", value: "Sales" });
  setCellContent(sheet, { row: 1, column: 0 }, { kind: "literal", value: "East" });
  setCellContent(sheet, { row: 1, column: 1 }, { kind: "literal", value: 100 });
  setCellContent(sheet, { row: 2, column: 0 }, { kind: "literal", value: "West" });
  setCellContent(sheet, { row: 2, column: 1 }, { kind: "literal", value: 200 });
  const table: SheetTable = {
    id: "table-1",
    name: "SalesTable",
    range: { start: { row: 0, column: 0 }, end: { row: 2, column: 1 } },
    style: createThemedTableStyles()[0]!,
    headerRow: true,
    totalRow: false,
    bandedRows: true,
    bandedColumns: false,
    firstColumn: false,
    lastColumn: false,
    filterButton: true,
    filter: null,
    columns: [
      { id: "c-region", name: "Region" },
      { id: "c-sales", name: "Sales" },
    ],
  };
  sheet.tables = [table];
  if (options?.protected) {
    sheet.properties.protected = true;
    sheet.protection = {
      editableRanges: [],
      ...(options.editObjects ? { editObjects: true } : {}),
      ...(options.autoFilter ? { autoFilter: true } : {}),
    };
  }
  const session = createWorkbookSession({ workbook, idFactory: createSequentialIdFactory() });
  let revision = 1;
  const selectDrawing = vi.fn();
  const mounted = mountComposable(() =>
    useTableSlicers({
      workbook: () => workbook,
      sheet: () => sheet,
      table: () => table,
      address: () => ({ row: 0, column: 0 }),
      revision: () => revision,
      busy: () => false,
      flush: () => true,
      execute: (command) => {
        const accepted = executeWorkbookCommand(session, command);
        revision += 1;
        return accepted;
      },
      selectDrawing,
    }),
  );
  return {
    workbook,
    sheet,
    table,
    session,
    selectDrawing,
    slicers: mounted.value,
    unmount: mounted.unmount,
  };
}

describe("useTableSlicers", () => {
  test("lists table targets, supports updating options, and deduplicates no-op updates", () => {
    const f = createFixture();
    try {
      expect(f.slicers.availableTargets.value).toHaveLength(1);
      expect(f.slicers.availableTargets.value[0]).toMatchObject({
        key: "table:table-1",
        kind: "table",
        name: "SalesTable",
      });
      f.slicers.open();
      f.slicers.selectTargetTable("table:table-1");
      f.slicers.insert(["c-region"]);
      const drawing = (f.sheet.drawings ?? [])[0] as SheetSlicerDrawing;
      expect(drawing.kind).toBe("slicer");

      f.slicers.openSettings(drawing);
      expect(f.slicers.settingsDrawing.value?.id).toBe(drawing.id);
      f.slicers.applySettings({
        caption: "  Territory  ",
        showHeader: false,
        columns: 2,
        styleId: "dark-blue",
        sortOrder: "desc",
        hideNoData: true,
      });
      const updated = (f.sheet.drawings ?? [])[0] as SheetSlicerDrawing;
      expect(updated.slicer).toMatchObject({
        caption: "Territory",
        showHeader: false,
        columns: 2,
        styleId: "dark-blue",
        sortOrder: "desc",
        hideNoData: true,
      });
      expect(f.slicers.settingsDrawing.value).toBeUndefined();

      const undoDepth = f.session.history.undoStack.length;
      expect(
        f.slicers.updateOptions(f.sheet, updated.id, {
          caption: "Territory",
          showHeader: false,
          columns: 2,
          styleId: "dark-blue",
          sortOrder: "desc",
          hideNoData: true,
        }),
      ).toBe(true);
      expect(f.session.history.undoStack.length).toBe(undoDepth);
    } finally {
      f.unmount();
    }
  });

  test("filters and clears a table slicer state", () => {
    const f = createFixture();
    try {
      f.slicers.open();
      f.slicers.insert(["c-region"]);
      const drawing = (f.sheet.drawings ?? [])[0] as SheetSlicerDrawing;
      const before = f.slicers.state(f.sheet, drawing)!;
      expect(before.filtered).toBe(false);
      expect(before.items).toHaveLength(2);

      f.table.filter = {
        range: f.table.range,
        columns: [
          {
            column: 0,
            allowedValues: [{ kind: "string", value: "East" }],
          },
        ],
      };
      const filtered = f.slicers.state(f.sheet, drawing)!;
      expect(filtered.filtered).toBe(true);
      f.slicers.clearFilter(f.sheet, drawing);
      const cleared = f.slicers.state(f.sheet, drawing)!;
      expect(cleared.filtered).toBe(false);
    } finally {
      f.unmount();
    }
  });

  test("enforces editObjects and autoFilter permissions on protected sheets", () => {
    const f = createFixture({ protected: true });
    try {
      f.slicers.open();
      expect(f.slicers.target.value).toBeUndefined();

      const slicer: SheetSlicerDrawing = {
        id: "existing-slicer",
        kind: "slicer",
        name: "Region",
        slicer: { tableId: "table-1", columnId: "c-region" },
        anchor: { row: 0, column: 2 },
        offsetX: 0,
        offsetY: 0,
        width: 168,
        height: 210,
        text: "",
        shape: "rectangle",
        fill: "#ffffff",
        stroke: "#5b9bd5",
        strokeWidth: 1,
        color: "#202124",
        fontSize: 12,
        bold: false,
        italic: false,
        rotation: 0,
      };
      f.sheet.drawings = [slicer];
      expect(f.slicers.editable(f.sheet, slicer)).toBe(false);
      expect(f.slicers.updateOptions(f.sheet, slicer.id, { caption: "Blocked" })).toBe(false);
    } finally {
      f.unmount();
    }
  });
});
