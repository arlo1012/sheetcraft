import { DEFAULT_SHEET_PAGE_SETUP } from "@sheetcraft/core/page-setup";
import { describe, expect, test } from "vitest";
import { createSheetGeometry } from "../geometry.js";
import {
  adjustSheetPageBoundary,
  adjustSheetPageMargin,
  adjustSheetPrintCorner,
  createPageLayoutProjection,
  createPageLayoutViewportLayout,
  createSheetPagination,
  getPageLayoutRange,
} from "../page-layout.js";
import { createColumnVisibilityIndex, createRowVisibilityIndex } from "../visibility.js";

function fixture(options?: {
  hiddenRows?: number[];
  hiddenColumns?: number[];
  rowBreaks?: number[];
  columnBreaks?: number[];
}) {
  const geometry = createSheetGeometry({
    rowCount: 30,
    columnCount: 6,
    rowHeight: 20,
    columnWidth: 80,
    hiddenColumns: options?.hiddenColumns,
  });
  const rows = createRowVisibilityIndex({
    rowCount: 30,
    defaultRowHeight: 20,
    hiddenRows: options?.hiddenRows,
  });
  const setup = {
    ...DEFAULT_SHEET_PAGE_SETUP,
    scale: 400,
    rowBreaks: options?.rowBreaks ?? [],
    columnBreaks: options?.columnBreaks ?? [],
  };
  const pagination = createSheetPagination({
    geometry,
    rows,
    setup,
    printRange: { start: { row: 0, column: 0 }, end: { row: 29, column: 5 } },
  });
  return { geometry, rows, pagination };
}

describe("page layout", () => {
  test("keeps grid page-break guides beyond a one-cell print range without adding printed pages", () => {
    const geometry = createSheetGeometry({
      rowCount: 100,
      columnCount: 30,
      rowHeight: 20,
      columnWidth: 80,
    });
    const rows = createRowVisibilityIndex({ rowCount: 100, defaultRowHeight: 20 });
    const pagination = createSheetPagination({
      geometry,
      rows,
      setup: DEFAULT_SHEET_PAGE_SETUP,
      printRange: { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
      layoutRange: { start: { row: 0, column: 0 }, end: { row: 99, column: 29 } },
    });

    expect(pagination.layoutRowBreaks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "automatic", index: 48, offset: 960 }),
      ]),
    );
    expect(pagination.layoutColumnBreaks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "automatic", index: 8, offset: 640 }),
      ]),
    );
    expect(pagination.rowBreaks).toEqual([]);
    expect(pagination.columnBreaks).toEqual([]);
    expect(pagination.pageCount).toBe(1);
    expect(pagination.getPage(1, 0)?.pageNumber).toBeUndefined();
    expect(pagination.getPage(0, 1)?.pageNumber).toBeUndefined();
  });

  test("preserves print-range manual breaks while exposing later grid guides", () => {
    const { geometry, rows, pagination: printed } = fixture({ rowBreaks: [4], columnBreaks: [3] });
    const pagination = createSheetPagination({
      geometry,
      rows,
      setup: { ...DEFAULT_SHEET_PAGE_SETUP, scale: 400, rowBreaks: [4], columnBreaks: [3] },
      printRange: { start: { row: 0, column: 0 }, end: { row: 10, column: 3 } },
      layoutRange: printed.printRange,
    });

    expect(pagination.layoutRowBreaks).toContainEqual({ index: 4, offset: 80, kind: "manual" });
    expect(pagination.layoutColumnBreaks).toContainEqual({ index: 3, offset: 240, kind: "manual" });
    expect(pagination.layoutRowBreaks.some((line) => line.index > 10)).toBe(true);
    expect(pagination.layoutColumnBreaks.some((line) => line.index > 3)).toBe(true);
    expect(pagination.rowBreaks.every((line) => line.index <= 10)).toBe(true);
    expect(pagination.columnBreaks.every((line) => line.index <= 3)).toBe(true);
    expect(pagination.printScale).toBe(4);
  });

  test("rounds a compact editable range through complete terminal paper cells without adding print pages", () => {
    const geometry = createSheetGeometry({
      rowCount: 100,
      columnCount: 26,
      rowHeight: 20,
      columnWidth: 80,
    });
    const rows = createRowVisibilityIndex({
      rowCount: 100,
      defaultRowHeight: 20,
    });
    const setup = { ...DEFAULT_SHEET_PAGE_SETUP, scale: 100 };
    const printRange = {
      start: { row: 0, column: 0 },
      end: { row: 0, column: 0 },
    };
    const layoutRange = getPageLayoutRange({
      geometry,
      rows,
      setup,
      printRange,
      contentRange: printRange,
    });
    const pagination = createSheetPagination({
      geometry,
      rows,
      setup,
      printRange,
      layoutRange,
    });
    const finalRow = pagination.pageRows.at(-1)!;
    const finalColumn = pagination.pageColumns.at(-1)!;

    expect(layoutRange).toEqual({
      start: { row: 0, column: 0 },
      end: { row: finalRow.end, column: finalColumn.end },
    });
    expect(layoutRange.end.row).toBeGreaterThan(0);
    expect(layoutRange.end.column).toBeGreaterThan(0);
    expect(pagination.pageCount).toBe(1);
    expect(
      (rows.getBoundaryOffset(layoutRange.end.row + 2) ?? Infinity) - finalRow.offset,
    ).toBeGreaterThan(pagination.contentSize.height);
    expect(
      geometry.getColumnOffset(layoutRange.end.column + 1) +
        geometry.getColumnWidth(layoutRange.end.column + 1) -
        finalColumn.offset,
    ).toBeGreaterThan(pagination.contentSize.width);
  });

  test("fits automatic pagination to the requested page count and ignores manual breaks", () => {
    const geometry = createSheetGeometry({
      rowCount: 80,
      columnCount: 8,
      rowHeight: 80,
      columnWidth: 120,
    });
    const rows = createRowVisibilityIndex({ rowCount: 80, defaultRowHeight: 80 });
    const setup = {
      ...DEFAULT_SHEET_PAGE_SETUP,
      scale: 400,
      fitToPage: { width: 1, height: 1 },
      rowBreaks: [2, 4, 6],
      columnBreaks: [2, 4],
    };
    const pagination = createSheetPagination({
      geometry,
      rows,
      setup,
      printRange: { start: { row: 0, column: 0 }, end: { row: 79, column: 7 } },
    });
    expect(pagination.printScale).toBeLessThan(1);
    expect(pagination.pageCount).toBe(1);
    expect(pagination.rowBreaks).not.toContainEqual(expect.objectContaining({ kind: "manual" }));
    expect(pagination.columnBreaks).not.toContainEqual(expect.objectContaining({ kind: "manual" }));
  });

  test("ignores manual breaks outside the print area when completing layout-only pages", () => {
    const geometry = createSheetGeometry({
      rowCount: 120,
      columnCount: 40,
      rowHeight: 20,
      columnWidth: 80,
    });
    const rows = createRowVisibilityIndex({ rowCount: 120, defaultRowHeight: 20 });
    const setup = {
      ...DEFAULT_SHEET_PAGE_SETUP,
      scale: 100,
      rowBreaks: [50],
      columnBreaks: [20],
    };
    const printRange = { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } };
    const layoutRange = getPageLayoutRange({
      geometry,
      rows,
      setup,
      printRange,
      contentRange: { start: { row: 0, column: 0 }, end: { row: 90, column: 30 } },
    });
    const pagination = createSheetPagination({ geometry, rows, setup, printRange, layoutRange });

    expect(pagination.pageRows.at(-1)!.end).toBe(layoutRange.end.row);
    expect(pagination.pageColumns.at(-1)!.end).toBe(layoutRange.end.column);
    expect(pagination.rowBreaks).toEqual([]);
    expect(pagination.columnBreaks).toEqual([]);
  });

  test("keeps print-start boundaries while completing a layout range past the print area", () => {
    const geometry = createSheetGeometry({
      rowCount: 120,
      columnCount: 40,
      rowHeight: 20,
      columnWidth: 80,
    });
    const rows = createRowVisibilityIndex({ rowCount: 120, defaultRowHeight: 20 });
    const setup = { ...DEFAULT_SHEET_PAGE_SETUP, scale: 100 };
    const printRange = { start: { row: 50, column: 20 }, end: { row: 50, column: 20 } };
    const layoutRange = getPageLayoutRange({
      geometry,
      rows,
      setup,
      printRange,
      contentRange: { start: { row: 0, column: 0 }, end: { row: 90, column: 30 } },
    });
    const pagination = createSheetPagination({ geometry, rows, setup, printRange, layoutRange });

    expect(pagination.pageRows.some((axis) => axis.start === printRange.start.row)).toBe(true);
    expect(pagination.pageColumns.some((axis) => axis.start === printRange.start.column)).toBe(
      true,
    );
    expect(pagination.pageRows.at(-1)!.end).toBe(layoutRange.end.row);
    expect(pagination.pageColumns.at(-1)!.end).toBe(layoutRange.end.column);
  });

  test("keeps page-layout surface bounded to layout papers instead of normal grid allocation", () => {
    const geometry = createSheetGeometry({
      rowCount: 100,
      columnCount: 26,
      rowHeight: 20,
      columnWidth: 80,
    });
    const rows = createRowVisibilityIndex({
      rowCount: 100,
      defaultRowHeight: 20,
    });
    const setup = { ...DEFAULT_SHEET_PAGE_SETUP, scale: 100 };
    const printRange = {
      start: { row: 0, column: 0 },
      end: { row: 0, column: 0 },
    };
    const layoutRange = getPageLayoutRange({
      geometry,
      rows,
      setup,
      printRange,
      contentRange: printRange,
    });
    const pagination = createSheetPagination({
      geometry,
      rows,
      setup,
      printRange,
      layoutRange,
    });
    const projection = createPageLayoutProjection({
      geometry,
      rows,
      pagination,
    });

    expect(projection.geometry.rowCount).toBe(layoutRange.end.row + 1);
    expect(projection.geometry.columnCount).toBe(layoutRange.end.column + 1);
    expect(projection.rows.rowCount).toBe(layoutRange.end.row + 1);
    expect(projection.rows.getBoundaryOffset(projection.rows.rowCount)).toBe(
      projection.geometry.getTotalSize().height,
    );
    expect(projection.geometry.getTotalSize().width).toBeLessThan(geometry.getTotalSize().width);
    expect(projection.geometry.getTotalSize().height).toBeLessThan(rows.getTotalHeight());
  });

  test("does not stretch a compact page range through trailing hidden axes", () => {
    const geometry = createSheetGeometry({
      rowCount: 100,
      columnCount: 26,
      rowHeight: 20,
      columnWidth: 80,
    });
    const rows = createRowVisibilityIndex({
      rowCount: 100,
      defaultRowHeight: 20,
      hiddenRows: Array.from({ length: 99 }, (_, index) => index + 1),
    });
    const setup = { ...DEFAULT_SHEET_PAGE_SETUP, scale: 100 };
    const printRange = {
      start: { row: 0, column: 0 },
      end: { row: 0, column: 0 },
    };

    expect(
      getPageLayoutRange({
        geometry,
        rows,
        setup,
        printRange,
        contentRange: printRange,
      }).end.row,
    ).toBe(0);
  });

  test("paginates visible whole cells and preserves manual boundaries", () => {
    const { rows, pagination } = fixture({
      hiddenRows: [3],
      hiddenColumns: [2],
      rowBreaks: [4],
      columnBreaks: [3],
    });
    expect(pagination.printScale).toBe(4);
    expect(pagination.pageRows[0]).toMatchObject({ start: 0, end: 3 });
    expect(pagination.pageRows[1]?.start).toBe(4);
    expect(pagination.rowBreaks[0]).toEqual({
      index: 4,
      kind: "manual",
      offset: rows.getBoundaryOffset(4),
    });
    expect(pagination.pageColumns[0]).toMatchObject({ start: 0, end: 2 });
    expect(pagination.columnBreaks[0]?.kind).toBe("manual");
    expect(pagination.getPage(0, 0)?.pageNumber).toBe(1);
    expect(pagination.getVisiblePages(pagination.getPage(0, 0)!.paperRect)).toHaveLength(1);
  });

  test("numbers only bands with visible cells inside the print area", () => {
    const geometry = createSheetGeometry({
      rowCount: 5,
      columnCount: 4,
      rowHeight: 20,
      columnWidth: 80,
      hiddenColumns: [1, 2],
    });
    const rows = createRowVisibilityIndex({
      rowCount: 5,
      defaultRowHeight: 20,
      hiddenRows: [1, 3],
    });
    const pagination = createSheetPagination({
      geometry,
      rows,
      setup: { ...DEFAULT_SHEET_PAGE_SETUP, rowBreaks: [1, 2, 3], columnBreaks: [1, 3] },
      printRange: { start: { row: 0, column: 0 }, end: { row: 3, column: 3 } },
      layoutRange: { start: { row: 0, column: 0 }, end: { row: 4, column: 3 } },
    });

    expect(pagination.pageCount).toBe(4);
    expect(pagination.getPage(0, 0)?.pageNumber).toBe(1);
    expect(pagination.getPage(2, 0)?.pageNumber).toBe(2);
    expect(pagination.getPage(0, 2)?.pageNumber).toBe(3);
    expect(pagination.getPage(2, 2)?.pageNumber).toBe(4);
    expect(pagination.getPage(1, 0)?.pageNumber).toBeUndefined();
    expect(pagination.getPage(0, 1)?.pageNumber).toBeUndefined();
    expect(pagination.getPage(3, 0)?.pageNumber).toBeUndefined();
  });

  test("does not turn paper margins and gaps into editable cells", () => {
    const { geometry, rows, pagination } = fixture();
    const projection = createPageLayoutProjection({ geometry, rows, pagination });
    const first = pagination.getPage(0, 0)!;
    const nextColumnPage = pagination.getPage(0, 1)!;
    expect(
      projection.geometry.getCellAtPoint({ x: first.paperRect.x + 1, y: first.contentRect.y + 1 }),
    ).toBeNull();
    expect(
      projection.geometry.getCellAtPoint({
        x: first.paperRect.x + first.paperRect.width + 4,
        y: first.contentRect.y + 1,
      }),
    ).toBeNull();
    expect(
      projection.geometry.getCellAtPoint({
        x: nextColumnPage.contentRect.x + 1,
        y: nextColumnPage.contentRect.y + 1,
      }),
    ).toEqual({ row: 0, column: nextColumnPage.range.start.column });
  });

  test("projects scaled paper with leading and trailing view padding", () => {
    const geometry = createSheetGeometry({
      rowCount: 30,
      columnCount: 6,
      rowHeight: 20,
      columnWidth: 80,
    });
    const rows = createRowVisibilityIndex({ rowCount: 30, defaultRowHeight: 20 });
    const setup = { ...DEFAULT_SHEET_PAGE_SETUP, scale: 200 };
    const pagination = createSheetPagination({
      geometry,
      rows,
      setup,
      printRange: { start: { row: 0, column: 0 }, end: { row: 29, column: 5 } },
    });
    const pagePadding = 10;
    const shown = createPageLayoutProjection({ geometry, rows, pagination, pagePadding });
    const hidden = createPageLayoutProjection({
      geometry,
      rows,
      pagination,
      pagePadding,
      showWhiteSpace: false,
    });
    const lastShown = shown.getPage(
      pagination.pageRows.length - 1,
      pagination.pageColumns.length - 1,
    )!;
    const lastHidden = hidden.getPage(
      pagination.pageRows.length - 1,
      pagination.pageColumns.length - 1,
    )!;

    expect(shown.getPage(0, 0)!.paperRect).toMatchObject({ x: pagePadding, y: pagePadding });
    expect(shown.geometry.getTotalSize()).toMatchObject({
      width: lastShown.paperRect.x + lastShown.paperRect.width + pagePadding,
      height: lastShown.paperRect.y + lastShown.paperRect.height + pagePadding,
    });
    expect(hidden.geometry.getTotalSize()).toMatchObject({
      width: lastHidden.paperRect.x + lastHidden.paperRect.width + pagePadding,
      height: lastHidden.paperRect.y + lastHidden.paperRect.height + pagePadding,
    });
    expect(
      shown.geometry.getCellAtPoint({ x: pagePadding - 0.01, y: pagePadding - 0.01 }),
    ).toBeNull();
    expect(shown.getVisiblePages({ x: 0, y: 0, width: pagePadding, height: pagePadding })).toEqual(
      [],
    );

    const address = {
      row: pagination.pageRows.at(-1)!.start,
      column: pagination.pageColumns.at(-1)!.start,
    };
    const rect = hidden.geometry.getCellRect(address);
    expect(hidden.geometry.getCellAtPoint({ x: rect.x + 1, y: rect.y + 1 })).toEqual(address);
  });

  test("splits selection fragments at page gaps while retaining one viewport contract", () => {
    const { geometry, rows, pagination } = fixture();
    const layout = createPageLayoutViewportLayout({
      geometry,
      rows,
      pagination,
      viewportSize: { width: 1200, height: 1200 },
    });
    const fragments = layout.getRangeFragments({
      start: { row: 0, column: 0 },
      end: { row: 29, column: 5 },
    });
    expect(layout.freeze).toEqual({ rows: 0, columns: 0 });
    expect(fragments.length).toBe(pagination.pageCount);
    expect(fragments.every((fragment) => fragment.paneId === "body")).toBe(true);
  });

  test("renders allocated columns on a later horizontal page outside the print range", () => {
    const geometry = createSheetGeometry({
      rowCount: 8,
      columnCount: 12,
      rowHeight: 20,
      columnWidth: 80,
    });
    const rows = createRowVisibilityIndex({ rowCount: 8, defaultRowHeight: 20 });
    const setup = { ...DEFAULT_SHEET_PAGE_SETUP, scale: 400 };
    const pagination = createSheetPagination({
      geometry,
      rows,
      setup,
      printRange: { start: { row: 0, column: 0 }, end: { row: 1, column: 1 } },
      layoutRange: { start: { row: 0, column: 0 }, end: { row: 7, column: 11 } },
    });
    const pagePadding = 5;
    const projection = createPageLayoutProjection({ geometry, rows, pagination, pagePadding });
    const secondPage = projection.getPage(0, 1)!;
    const layout = createPageLayoutViewportLayout({
      geometry,
      rows,
      pagination,
      pagePadding,
      viewportSize: { width: secondPage.contentRect.x + 160, height: 120 },
    });
    const secondColumn = secondPage.range.start.column;

    expect(layout.panes.body.columns.map((column) => column.index)).toContain(secondColumn);
    expect(
      layout.getCellAtViewportPoint({
        x: secondPage.contentRect.x + 1,
        y: secondPage.contentRect.y + 1,
      }),
    ).toEqual({ row: 0, column: secondColumn });
    expect(
      layout.getRangeFragments({
        start: { row: 0, column: secondColumn },
        end: { row: 1, column: secondColumn },
      }),
    ).toHaveLength(1);
  });

  test("adjusts all outer print boundaries without mutating the input setup", () => {
    const geometry = createSheetGeometry({
      rowCount: 12,
      columnCount: 12,
      rowHeight: 20,
      columnWidth: 80,
    });
    const rows = createRowVisibilityIndex({ rowCount: 12, defaultRowHeight: 20 });
    const setup = {
      ...DEFAULT_SHEET_PAGE_SETUP,
      printArea: { start: { row: 2, column: 2 }, end: { row: 5, column: 5 } },
    };
    const pagination = createSheetPagination({
      geometry,
      rows,
      setup,
      printRange: setup.printArea,
    });
    expect(
      adjustSheetPageBoundary({
        geometry,
        rows,
        setup,
        pagination,
        boundary: { axis: "row", kind: "print-start", index: 2 },
        targetIndex: -99,
      })?.printArea,
    ).toEqual({ start: { row: 0, column: 2 }, end: { row: 5, column: 5 } });
    expect(
      adjustSheetPageBoundary({
        geometry,
        rows,
        setup,
        pagination,
        boundary: { axis: "row", kind: "print-end", index: 6 },
        targetIndex: 3,
      })?.printArea,
    ).toEqual({ start: { row: 2, column: 2 }, end: { row: 2, column: 5 } });
    expect(
      adjustSheetPageBoundary({
        geometry,
        rows,
        setup,
        pagination,
        boundary: { axis: "column", kind: "print-start", index: 2 },
        targetIndex: 4,
      })?.printArea,
    ).toEqual({ start: { row: 2, column: 4 }, end: { row: 5, column: 5 } });
    expect(
      adjustSheetPageBoundary({
        geometry,
        rows,
        setup,
        pagination,
        boundary: { axis: "column", kind: "print-end", index: 6 },
        targetIndex: 3,
      })?.printArea,
    ).toEqual({ start: { row: 2, column: 2 }, end: { row: 5, column: 2 } });
    expect(setup.printArea).toEqual({ start: { row: 2, column: 2 }, end: { row: 5, column: 5 } });
  });

  test("moves all print corners atomically, clamps a collapsed range, and preserves one-axis drags", () => {
    const geometry = createSheetGeometry({
      rowCount: 10,
      columnCount: 10,
      rowHeight: 20,
      columnWidth: 80,
    });
    const rows = createRowVisibilityIndex({ rowCount: 10, defaultRowHeight: 20 });
    const setup = {
      ...DEFAULT_SHEET_PAGE_SETUP,
      printArea: { start: { row: 2, column: 2 }, end: { row: 5, column: 5 } },
    };
    const pagination = createSheetPagination({
      geometry,
      rows,
      setup,
      printRange: setup.printArea,
    });
    const adjust = (
      corner: "top-left" | "top-right" | "bottom-left" | "bottom-right",
      targetRow: number,
      targetColumn: number,
    ) =>
      adjustSheetPrintCorner({ geometry, rows, setup, pagination, corner, targetRow, targetColumn })
        ?.printArea;
    expect(adjust("top-left", 0, 0)).toEqual({
      start: { row: 0, column: 0 },
      end: { row: 5, column: 5 },
    });
    expect(adjust("top-right", 0, 8)).toEqual({
      start: { row: 0, column: 2 },
      end: { row: 5, column: 7 },
    });
    expect(adjust("bottom-left", 8, 0)).toEqual({
      start: { row: 2, column: 0 },
      end: { row: 7, column: 5 },
    });
    expect(adjust("bottom-right", 8, 8)).toEqual({
      start: { row: 2, column: 2 },
      end: { row: 7, column: 7 },
    });
    expect(adjust("bottom-right", -3, -3)).toEqual({
      start: { row: 2, column: 2 },
      end: { row: 2, column: 2 },
    });
    expect(adjust("top-left", 0, 2)).toEqual({
      start: { row: 0, column: 2 },
      end: { row: 5, column: 5 },
    });
    expect(adjust("top-left", 2, 2)).toBeUndefined();
    expect(setup.printArea).toEqual({ start: { row: 2, column: 2 }, end: { row: 5, column: 5 } });
  });

  test("clamps page margins to usable paper while shrinking header and footer distances", () => {
    const setup = { ...DEFAULT_SHEET_PAGE_SETUP };
    const top = adjustSheetPageMargin({ setup, margin: "top", valueMm: 0 })!;
    expect(top.margins.top).toBe(0);
    expect(top.margins.header).toBe(0);
    const bottom = adjustSheetPageMargin({ setup, margin: "bottom", valueMm: 0 })!;
    expect(bottom.margins.bottom).toBe(0);
    expect(bottom.margins.footer).toBe(0);
    expect(adjustSheetPageMargin({ setup, margin: "header", valueMm: 999 })?.margins.header).toBe(
      setup.margins.top,
    );
    const left = adjustSheetPageMargin({ setup, margin: "left", valueMm: 999 })!;
    expect(left.margins.left + left.margins.right).toBeLessThan(210);
    expect(
      adjustSheetPageMargin({ setup, margin: "left", valueMm: setup.margins.left }),
    ).toBeNull();
    expect(setup).toEqual(DEFAULT_SHEET_PAGE_SETUP);
  });

  test("hides vertical white space in the projection without changing page cells or fragments", () => {
    const geometry = createSheetGeometry({
      rowCount: 30,
      columnCount: 4,
      rowHeight: 20,
      columnWidth: 80,
    });
    const rows = createRowVisibilityIndex({ rowCount: 30, defaultRowHeight: 20 });
    const setup = { ...DEFAULT_SHEET_PAGE_SETUP, scale: 400 };
    const range = { start: { row: 0, column: 0 }, end: { row: 29, column: 3 } };
    const pagination = createSheetPagination({ geometry, rows, setup, printRange: range });
    const shown = createPageLayoutProjection({ geometry, rows, pagination });
    const hidden = createPageLayoutProjection({
      geometry,
      rows,
      pagination,
      showWhiteSpace: false,
    });
    const secondShown = shown.getPage(1, 0)!;
    const secondHidden = hidden.getPage(1, 0)!;
    expect(secondHidden.contentRect.y).toBeLessThan(secondShown.contentRect.y);
    expect(secondHidden.paperRect.height).toBe(secondHidden.contentRect.height);
    expect(
      hidden.geometry.getCellAtPoint({
        x: secondHidden.contentRect.x + 1,
        y: secondHidden.contentRect.y + 1,
      }),
    ).toEqual({ row: secondHidden.range.start.row, column: secondHidden.range.start.column });
    expect(hidden.getVisiblePages(secondHidden.paperRect)).toHaveLength(1);
    const layout = createPageLayoutViewportLayout({
      geometry,
      rows,
      pagination,
      showWhiteSpace: false,
      viewportSize: { width: 1000, height: 1000 },
    });
    expect(
      layout.getRangeFragments({ start: { row: 0, column: 0 }, end: { row: 29, column: 3 } })
        .length,
    ).toBe(pagination.pageCount);
  });

  test("expands an automatic boundary by lowering scale so its old auto break cannot reappear", () => {
    const geometry = createSheetGeometry({
      rowCount: 4,
      columnCount: 6,
      rowHeight: 20,
      columnWidth: 80,
    });
    const rows = createRowVisibilityIndex({ rowCount: 4, defaultRowHeight: 20 });
    const setup = { ...DEFAULT_SHEET_PAGE_SETUP, scale: 400 };
    const range = { start: { row: 0, column: 0 }, end: { row: 3, column: 5 } };
    const pagination = createSheetPagination({ geometry, rows, setup, printRange: range });
    expect(pagination.columnBreaks[0]).toMatchObject({ index: 2, kind: "automatic" });
    const adjusted = adjustSheetPageBoundary({
      geometry,
      rows,
      setup,
      pagination,
      boundary: { axis: "column", kind: "automatic", index: 2 },
      targetIndex: 4,
    })!;
    expect(adjusted.scale).toBeLessThan(400);
    expect(adjusted.columnBreaks).toEqual([4]);
    const after = createSheetPagination({ geometry, rows, setup: adjusted, printRange: range });
    expect(after.columnBreaks.filter((line) => line.index < 4)).toEqual([]);
    expect(after.columnBreaks.find((line) => line.index === 4)?.kind).toBe("manual");
    expect(setup).toMatchObject({ scale: 400, columnBreaks: [] });
  });

  test("collapses the final page and removes crossed manual breaks only", () => {
    const geometry = createSheetGeometry({
      rowCount: 4,
      columnCount: 6,
      rowHeight: 20,
      columnWidth: 80,
    });
    const rows = createRowVisibilityIndex({ rowCount: 4, defaultRowHeight: 20 });
    const setup = { ...DEFAULT_SHEET_PAGE_SETUP, scale: 400, columnBreaks: [4] };
    const range = { start: { row: 0, column: 0 }, end: { row: 3, column: 5 } };
    const pagination = createSheetPagination({ geometry, rows, setup, printRange: range });
    const adjusted = adjustSheetPageBoundary({
      geometry,
      rows,
      setup,
      pagination,
      boundary: { axis: "column", kind: "manual", index: 4 },
      targetIndex: 6,
    })!;
    expect(adjusted.columnBreaks).toEqual([]);
    expect(adjusted.scale).toBeLessThan(400);
    expect(
      createSheetPagination({ geometry, rows, setup: adjusted, printRange: range }).pageCount,
    ).toBe(2);
  });

  test("uses visible unequal row heights and supports manual deletion plus merge-safe targets", () => {
    const geometry = createSheetGeometry({
      rowCount: 5,
      columnCount: 6,
      rowHeight: 20,
      columnWidth: 80,
      rowHeights: new Map([
        [0, 100],
        [1, 100],
        [3, 100],
      ]),
    });
    const rows = createRowVisibilityIndex({
      rowCount: 5,
      defaultRowHeight: 20,
      rowHeights: new Map([
        [0, 100],
        [1, 100],
        [3, 100],
      ]),
      hiddenRows: [2],
    });
    const setup = { ...DEFAULT_SHEET_PAGE_SETUP, scale: 400, columnBreaks: [2, 5] };
    const range = { start: { row: 0, column: 0 }, end: { row: 4, column: 5 } };
    const pagination = createSheetPagination({ geometry, rows, setup, printRange: range });
    const rowAdjusted = adjustSheetPageBoundary({
      geometry,
      rows,
      setup,
      pagination,
      boundary: { axis: "row", kind: "automatic", index: pagination.rowBreaks[0]!.index },
      targetIndex: 4,
    })!;
    expect(rowAdjusted.scale).toBeLessThan(400);
    expect(rowAdjusted.rowBreaks).toEqual([4]);
    expect(
      adjustSheetPageBoundary({
        geometry,
        rows,
        setup,
        pagination,
        boundary: { axis: "column", kind: "automatic", index: 2 },
        targetIndex: null,
      }),
    ).toBeNull();
    expect(
      adjustSheetPageBoundary({
        geometry,
        rows,
        setup,
        pagination,
        boundary: { axis: "column", kind: "manual", index: 5 },
        targetIndex: null,
      })?.columnBreaks,
    ).toEqual([2]);
    const merged = adjustSheetPageBoundary({
      geometry,
      rows,
      setup,
      pagination,
      boundary: { axis: "column", kind: "manual", index: 2 },
      targetIndex: 3,
      mergedCells: [{ start: { row: 0, column: 2 }, end: { row: 2, column: 3 } }],
    })!;
    expect(merged.columnBreaks).toContain(4);
  });

  test("handles thousands of contiguous hidden columns, unsorted manual breaks, and merged ranges", () => {
    const columnCount = 12_000;
    const hiddenIntervals = [{ start: 1, end: 11_000 }];
    const geometry = createSheetGeometry({
      rowCount: 100,
      columnCount,
      rowHeight: 20,
      columnWidth: 80,
      hiddenColumns: Array.from({ length: 11_000 }, (_, i) => i + 1),
    });
    const rows = createRowVisibilityIndex({ rowCount: 100, defaultRowHeight: 20 });
    const columns = createColumnVisibilityIndex({
      columnCount,
      defaultColumnWidth: 80,
      hiddenIntervals,
    });
    const setup = {
      ...DEFAULT_SHEET_PAGE_SETUP,
      scale: 100,
      rowBreaks: [60, 20],
      columnBreaks: [11_010, 11_003],
    };
    const printRange = { start: { row: 10, column: 0 }, end: { row: 80, column: 11_015 } };
    const layoutRange = { start: { row: 0, column: 0 }, end: { row: 99, column: 11_015 } };
    const mergedCells = [{ start: { row: 19, column: 11_002 }, end: { row: 22, column: 11_004 } }];

    const pagination = createSheetPagination({
      geometry,
      rows,
      columns,
      setup,
      printRange,
      layoutRange,
      mergedCells,
    });

    expect(pagination.rowBreaks.map((b) => b.index)).toContain(20);
    expect(pagination.rowBreaks.map((b) => b.index)).toContain(60);
    expect(pagination.columnBreaks.map((b) => b.index)).toEqual([11_003, 11_010]);
    expect(pagination.getPage(0, 0)?.pageNumber).toBeUndefined();
    expect(pagination.getPage(1, 0)?.pageNumber).toBe(1);
  });
});
