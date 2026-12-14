import type { CellAddress, CellRange } from "@sheetcraft/core/workbook";
import type { FreezePanes, FrozenPaneId, SheetSplitPanes } from "./frozen-layout.js";
export type { SheetSplitPanes } from "./frozen-layout.js";
import type { Point, Rect, SheetGeometry, Size } from "./geometry.js";
import type {
  ColumnVisibilityIndex,
  RowVisibilityIndex,
  VisibleColumn,
  VisibleRow,
} from "./visibility.js";

export type ViewportAxisItem = {
  index: number;
  offset: number;
  size: number;
};

export type SheetViewportPane = {
  id: FrozenPaneId;
  clip: Rect;
  scroll: Point;
  rows: readonly ViewportAxisItem[];
  columns: readonly ViewportAxisItem[];
};

export type SheetViewportRangeFragment = {
  paneId: FrozenPaneId;
  rect: Rect;
};

/**
 * A range positioned in a viewport pane. The full rect is useful when the
 * presenter clips its pane; clippedRect is useful for a flat overlay layer.
 */
export type SheetViewportPaneRangeRect = {
  paneId: FrozenPaneId;
  rect: Rect;
  clippedRect: Rect;
};

/**
 * Supplies merged ranges from the workbook domain. Implementations should index
 * ranges because layout consumers may query every visible cell. The layout
 * validates and normalizes each returned range in constant time.
 */
export type MergeResolver = {
  getRangeAt: (address: CellAddress) => CellRange | null | undefined;
};

export type SheetViewportLayout = {
  readonly bodyScrollPosition: Point;
  readonly freeze: FreezePanes;
  readonly frozenSize: Size;
  /** The native scroll spacer size for one scroll host. */
  readonly nativeScrollSize: Size;
  readonly panes: Record<FrozenPaneId, SheetViewportPane>;
  readonly split?: SheetSplitPanes;
  readonly viewportSize: Size;
  getTotalSize: () => Size;
  getCellRect: (address: CellAddress) => Rect | null;
  getCellViewportRect: (address: CellAddress, pane?: FrozenPaneId) => Rect | null;
  getCellAtViewportPoint: (point: Point) => CellAddress | null;
  /** Resolves a continuous sheet point to an anchor cell, clamping beyond sheet edges. */
  getCellAtSheetPoint: (point: Point) => CellAddress | null;
  getPaneForAddress: (address: CellAddress) => FrozenPaneId;
  getMergedRangeAt: (address: CellAddress) => CellRange | null;
  getAnchorForAddress: (address: CellAddress) => CellAddress;
  getRangeRect: (range: CellRange) => Rect | null;
  getRangePaneRects: (range: CellRange) => SheetViewportPaneRangeRect[];
  getRangeFragments: (range: CellRange) => SheetViewportRangeFragment[];
  getScrollPositionForAddress: (address: CellAddress, pane?: FrozenPaneId) => Point;
  /**
   * Visits each logical visible cell once. Merged cells are reported as their
   * canonical anchor; paneId is the first pane containing a visible fragment.
   */
  forEachVisibleCell: (callback: (address: CellAddress, paneId: FrozenPaneId) => void) => void;
};

type AxisBounds = {
  start: number;
  end: number;
};

type NormalizedRange = {
  start: CellAddress;
  end: CellAddress;
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative finite number.`);
  }
}

function assertFreezeCount(value: number, maximum: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum) {
    throw new RangeError(`${name} must be an integer between 0 and ${maximum}.`);
  }
}

function intersectRect(left: Rect, right: Rect): Rect | null {
  const x = Math.max(left.x, right.x);
  const y = Math.max(left.y, right.y);
  const rightEdge = Math.min(left.x + left.width, right.x + right.width);
  const bottomEdge = Math.min(left.y + left.height, right.y + right.height);
  return rightEdge > x && bottomEdge > y
    ? { x, y, width: rightEdge - x, height: bottomEdge - y }
    : null;
}

function toAxisItem(row: VisibleRow): ViewportAxisItem {
  return { index: row.logicalRow, offset: row.offset, size: row.height };
}

function columnToAxisItem(column: VisibleColumn): ViewportAxisItem {
  return { index: column.logicalColumn, offset: column.offset, size: column.width };
}

/**
 * Composes discontinuous visible rows, columns, frozen panes and
 * body-relative scrolling into one runtime-neutral viewport coordinate system.
 *
 * The supplied row/column visibility indexes must use the same axis counts and
 * dimension overrides as geometry. When `columns` is omitted, column metrics are
 * read from geometry.
 */
export function createSheetViewportLayout(options: {
  geometry: SheetGeometry;
  rows: RowVisibilityIndex;
  columns?: ColumnVisibilityIndex;
  /**
   * Resolves a column from a sheet-space x coordinate. Projection layouts may
   * have no meaningful y=0 (for example, a page top margin), so they can
   * supply an axis-only resolver instead of relying on geometry hit testing.
   */
  getColumnAtOffset?: (offset: number) => number | null;
  freeze?: Partial<FreezePanes>;
  split?: SheetSplitPanes;
  bodyScrollPosition?: Point;
  viewportSize: Size;
  mergeResolver?: MergeResolver;
  overscan?: number;
}): SheetViewportLayout {
  const geometry = options.geometry;
  const rows = options.rows;
  const columns = options.columns;
  if (rows.rowCount !== geometry.rowCount) {
    throw new RangeError("Row visibility count must match geometry row count.");
  }
  if (columns && columns.columnCount !== geometry.columnCount) {
    throw new RangeError("Column visibility count must match geometry column count.");
  }

  const viewportSize = { ...options.viewportSize };
  assertNonNegativeFinite(viewportSize.width, "Viewport width");
  assertNonNegativeFinite(viewportSize.height, "Viewport height");

  const freeze: FreezePanes = {
    rows: options.freeze?.rows ?? 0,
    columns: options.freeze?.columns ?? 0,
  };
  assertFreezeCount(freeze.rows, geometry.rowCount, "Frozen row count");
  assertFreezeCount(freeze.columns, geometry.columnCount, "Frozen column count");

  if (options.split) {
    assertNonNegativeFinite(options.split.splitX, "Split x");
    assertNonNegativeFinite(options.split.splitY, "Split y");
    assertNonNegativeFinite(options.split.scrollX.primary, "Split primary scroll x");
    assertNonNegativeFinite(options.split.scrollX.secondary, "Split secondary scroll x");
    assertNonNegativeFinite(options.split.scrollY.primary, "Split primary scroll y");
    assertNonNegativeFinite(options.split.scrollY.secondary, "Split secondary scroll y");
  }

  const overscan = Number.isFinite(options.overscan)
    ? Math.max(0, Math.floor(options.overscan ?? 0))
    : 0;
  const geometrySize = geometry.getTotalSize();
  const totalSize = {
    width: columns ? columns.getTotalWidth() : geometrySize.width,
    height: rows.getTotalHeight(),
  };

  const splitRequested =
    Boolean(options.split) &&
    freeze.rows === 0 &&
    freeze.columns === 0 &&
    (options.split!.splitX > 0 || options.split!.splitY > 0);
  const splitX = splitRequested ? clamp(options.split!.splitX, 0, viewportSize.width) : 0;
  const splitY = splitRequested ? clamp(options.split!.splitY, 0, viewportSize.height) : 0;
  const split: SheetSplitPanes | undefined = splitRequested
    ? {
        splitX,
        splitY,
        scrollX: {
          primary: clamp(options.split!.scrollX.primary, 0, Math.max(0, totalSize.width - splitX)),
          secondary: clamp(
            options.split!.scrollX.secondary,
            0,
            Math.max(0, totalSize.width - (viewportSize.width - splitX)),
          ),
        },
        scrollY: {
          primary: clamp(options.split!.scrollY.primary, 0, Math.max(0, totalSize.height - splitY)),
          secondary: clamp(
            options.split!.scrollY.secondary,
            0,
            Math.max(0, totalSize.height - (viewportSize.height - splitY)),
          ),
        },
      }
    : undefined;

  const frozenWidth = split
    ? 0
    : columns
      ? freeze.columns === 0
        ? 0
        : (columns.getBoundaryOffset(freeze.columns) ?? 0)
      : freeze.columns === geometry.columnCount
        ? totalSize.width
        : freeze.columns === 0
          ? 0
          : geometry.getColumnOffset(freeze.columns);
  const frozenBoundary = split || freeze.rows === 0 ? 0 : rows.getBoundaryOffset(freeze.rows);
  if (frozenBoundary === null) {
    throw new RangeError("Frozen row boundary is outside the row visibility index.");
  }
  const frozenHeight = frozenBoundary;
  const frozenSize = { width: frozenWidth, height: frozenHeight };
  const frozenViewportWidth = split ? 0 : Math.min(viewportSize.width, frozenWidth);
  const frozenViewportHeight = split ? 0 : Math.min(viewportSize.height, frozenHeight);
  const primaryWidth = split ? split.splitX : frozenViewportWidth;
  const primaryHeight = split ? split.splitY : frozenViewportHeight;
  const bodyViewportSize = {
    width: viewportSize.width - primaryWidth,
    height: viewportSize.height - primaryHeight,
  };
  const nativeScrollSize = split
    ? {
        width: Math.max(0, totalSize.width),
        height: Math.max(0, totalSize.height),
      }
    : {
        width: frozenViewportWidth + Math.max(0, totalSize.width - frozenWidth),
        height: frozenViewportHeight + Math.max(0, totalSize.height - frozenHeight),
      };
  const requestedBodyScroll = options.bodyScrollPosition ?? { x: 0, y: 0 };
  assertNonNegativeFinite(requestedBodyScroll.x, "Body scroll x");
  assertNonNegativeFinite(requestedBodyScroll.y, "Body scroll y");
  const bodyScrollPosition = split
    ? { x: split.scrollX.secondary, y: split.scrollY.secondary }
    : {
        x: clamp(
          requestedBodyScroll.x,
          0,
          Math.max(0, totalSize.width - frozenWidth - bodyViewportSize.width),
        ),
        y: clamp(
          requestedBodyScroll.y,
          0,
          Math.max(0, totalSize.height - frozenHeight - bodyViewportSize.height),
        ),
      };

  const clips: Record<FrozenPaneId, Rect> = {
    topLeft: {
      x: 0,
      y: 0,
      width: primaryWidth,
      height: primaryHeight,
    },
    top: {
      x: primaryWidth,
      y: 0,
      width: bodyViewportSize.width,
      height: primaryHeight,
    },
    left: {
      x: 0,
      y: primaryHeight,
      width: primaryWidth,
      height: bodyViewportSize.height,
    },
    body: {
      x: primaryWidth,
      y: primaryHeight,
      width: bodyViewportSize.width,
      height: bodyViewportSize.height,
    },
  };
  const paneScrolls: Record<FrozenPaneId, Point> = split
    ? {
        topLeft: { x: split.scrollX.primary, y: split.scrollY.primary },
        top: { x: split.scrollX.secondary, y: split.scrollY.primary },
        left: { x: split.scrollX.primary, y: split.scrollY.secondary },
        body: { x: split.scrollX.secondary, y: split.scrollY.secondary },
      }
    : {
        topLeft: { x: 0, y: 0 },
        top: { x: frozenWidth + bodyScrollPosition.x, y: 0 },
        left: { x: 0, y: frozenHeight + bodyScrollPosition.y },
        body: { x: frozenWidth + bodyScrollPosition.x, y: frozenHeight + bodyScrollPosition.y },
      };
  const allRows: AxisBounds = { start: 0, end: geometry.rowCount };
  const allColumns: AxisBounds = { start: 0, end: geometry.columnCount };
  const paneRows: Record<FrozenPaneId, AxisBounds> = split
    ? { topLeft: allRows, top: allRows, left: allRows, body: allRows }
    : {
        topLeft: { start: 0, end: freeze.rows },
        top: { start: 0, end: freeze.rows },
        left: { start: freeze.rows, end: geometry.rowCount },
        body: { start: freeze.rows, end: geometry.rowCount },
      };
  const paneColumns: Record<FrozenPaneId, AxisBounds> = split
    ? { topLeft: allColumns, top: allColumns, left: allColumns, body: allColumns }
    : {
        topLeft: { start: 0, end: freeze.columns },
        top: { start: freeze.columns, end: geometry.columnCount },
        left: { start: 0, end: freeze.columns },
        body: { start: freeze.columns, end: geometry.columnCount },
      };

  function assertAddress(address: CellAddress): void {
    if (!Number.isSafeInteger(address.row) || address.row < 0 || address.row >= rows.rowCount) {
      throw new RangeError(`Cell row ${address.row} is outside the grid.`);
    }
    geometry.getColumnOffset(address.column);
  }

  function normalizeRange(range: CellRange): NormalizedRange {
    assertAddress(range.start);
    assertAddress(range.end);
    return {
      start: {
        row: Math.min(range.start.row, range.end.row),
        column: Math.min(range.start.column, range.end.column),
      },
      end: {
        row: Math.max(range.start.row, range.end.row),
        column: Math.max(range.start.column, range.end.column),
      },
    };
  }

  function getRowsInViewport(
    offset: number,
    height: number,
    bounds: AxisBounds,
  ): ViewportAxisItem[] {
    if (height <= 0 || bounds.start >= bounds.end) return [];
    return rows
      .getVisibleRowsInViewport(offset, height, overscan)
      .filter((row) => row.logicalRow >= bounds.start && row.logicalRow < bounds.end)
      .map(toAxisItem);
  }

  function getColumnsInViewport(
    offset: number,
    width: number,
    bounds: AxisBounds,
  ): ViewportAxisItem[] {
    if (width <= 0 || bounds.start >= bounds.end) return [];
    if (columns) {
      return columns
        .getVisibleColumnsInViewport(offset, width, overscan)
        .filter(
          (column) => column.logicalColumn >= bounds.start && column.logicalColumn < bounds.end,
        )
        .map(columnToAxisItem);
    }
    const range = geometry.getVisibleRange({ x: offset, y: 0 }, { width, height: 1 }, overscan);
    const start = Math.max(range.startColumn, bounds.start);
    const end = Math.min(range.endColumn, bounds.end - 1);
    if (start > end) return [];
    const items: ViewportAxisItem[] = [];
    let columnOffset = geometry.getColumnOffset(start);
    let column = start;
    while (column <= end) {
      const size = geometry.getColumnWidth(column);
      if (size === 0) {
        if (!options.getColumnAtOffset) {
          const nextVisible = geometry.getCellAtPoint({ x: columnOffset, y: 0 })?.column;
          if (nextVisible === undefined || nextVisible <= column) break;
          column = nextVisible;
          continue;
        }
        column += 1;
        continue;
      }
      items.push({
        index: column,
        offset: columnOffset,
        size,
      });
      columnOffset += size;
      column += 1;
    }
    return items;
  }

  function buildPane(id: FrozenPaneId): SheetViewportPane {
    const clip = clips[id];
    const scroll = paneScrolls[id];
    return {
      id,
      clip,
      scroll,
      rows: getRowsInViewport(scroll.y, clip.height, paneRows[id]),
      columns: getColumnsInViewport(scroll.x, clip.width, paneColumns[id]),
    };
  }

  const panes: Record<FrozenPaneId, SheetViewportPane> = {
    topLeft: buildPane("topLeft"),
    top: buildPane("top"),
    left: buildPane("left"),
    body: buildPane("body"),
  };

  function projectSheetRectToPane(rect: Rect, paneId: FrozenPaneId): Rect {
    const clip = clips[paneId];
    const scroll = paneScrolls[paneId];
    return {
      x: clip.x + rect.x - scroll.x,
      y: clip.y + rect.y - scroll.y,
      width: rect.width,
      height: rect.height,
    };
  }

  function getPaneForAddress(address: CellAddress): FrozenPaneId {
    assertAddress(address);
    if (!split) {
      if (address.row < freeze.rows) {
        return address.column < freeze.columns ? "topLeft" : "top";
      }
      return address.column < freeze.columns ? "left" : "body";
    }
    const rect = getCellRect(address);
    if (rect) {
      for (const paneId of ["body", "top", "left", "topLeft"] as const) {
        const clip = clips[paneId];
        if (clip.width <= 0 || clip.height <= 0) continue;
        if (intersectRect(projectSheetRectToPane(rect, paneId), clip)) return paneId;
      }
    }
    return "body";
  }

  function getCellRect(address: CellAddress): Rect | null {
    assertAddress(address);
    const row = rows.getVisibleRow(address.row);
    const visibleCol = columns ? columns.getVisibleColumn(address.column) : null;
    const width = columns ? (visibleCol?.width ?? 0) : geometry.getColumnWidth(address.column);
    if (!row || width === 0) return null;
    return {
      x: visibleCol ? visibleCol.offset : geometry.getColumnOffset(address.column),
      y: row.offset,
      width,
      height: row.height,
    };
  }

  function getCellViewportRect(address: CellAddress, pane?: FrozenPaneId): Rect | null {
    const rect = getCellRect(address);
    if (!rect) return null;
    return projectSheetRectToPane(rect, pane ?? getPaneForAddress(address));
  }

  function getMergedRangeAt(address: CellAddress): CellRange | null {
    assertAddress(address);
    const range = options.mergeResolver?.getRangeAt(address);
    if (!range) return null;
    const normalized = normalizeRange(range);
    if (
      address.row < normalized.start.row ||
      address.row > normalized.end.row ||
      address.column < normalized.start.column ||
      address.column > normalized.end.column
    ) {
      throw new RangeError("Merged range must contain its queried address.");
    }
    return { start: { ...normalized.start }, end: { ...normalized.end } };
  }

  function getAnchorForAddress(address: CellAddress): CellAddress {
    const range = getMergedRangeAt(address);
    return range ? { ...range.start } : { ...address };
  }

  function getCellAtViewportPoint(point: Point): CellAddress | null {
    if (
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y) ||
      point.x < 0 ||
      point.y < 0 ||
      point.x >= viewportSize.width ||
      point.y >= viewportSize.height
    ) {
      return null;
    }
    const inPrimaryX = point.x < primaryWidth;
    const inPrimaryY = point.y < primaryHeight;
    const paneId: FrozenPaneId = inPrimaryY
      ? inPrimaryX
        ? "topLeft"
        : "top"
      : inPrimaryX
        ? "left"
        : "body";
    const x = paneScrolls[paneId].x + (point.x - clips[paneId].x);
    const y = paneScrolls[paneId].y + (point.y - clips[paneId].y);
    const column = options.getColumnAtOffset
      ? options.getColumnAtOffset(x)
      : columns
        ? columns.getLogicalColumnAtOffset(x)
        : (geometry.getCellAtPoint({ x, y: 0 })?.column ?? null);
    const row = rows.getLogicalRowAtOffset(y);
    if (row === null || column === null || column === undefined) return null;
    return getAnchorForAddress({ row, column });
  }

  function getCellAtSheetPoint(point: Point): CellAddress | null {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    const x = clamp(
      point.x,
      0,
      Math.max(0, totalSize.width - Math.min(0.000001, totalSize.width / 2)),
    );
    const y = clamp(
      point.y,
      0,
      Math.max(0, totalSize.height - Math.min(0.000001, totalSize.height / 2)),
    );
    const column = options.getColumnAtOffset
      ? options.getColumnAtOffset(x)
      : columns
        ? columns.getLogicalColumnAtOffset(x)
        : (geometry.getCellAtPoint({ x, y: 0 })?.column ?? null);
    const row = rows.getLogicalRowAtOffset(y);
    if (row === null || column === null || column === undefined) return null;
    return getAnchorForAddress({ row, column });
  }

  function getFirstVisibleRow(bounds: AxisBounds): VisibleRow | null {
    if (bounds.start >= bounds.end) return null;
    const row = rows.getVisibleRow(bounds.start);
    const next = row ? bounds.start : rows.getNextVisibleRow(bounds.start);
    return next === null || next >= bounds.end ? null : rows.getVisibleRow(next);
  }

  function getLastVisibleRow(bounds: AxisBounds): VisibleRow | null {
    if (bounds.start >= bounds.end) return null;
    const row = rows.getVisibleRow(bounds.end - 1);
    const previous = row ? bounds.end - 1 : rows.getPreviousVisibleRow(bounds.end - 1);
    return previous === null || previous < bounds.start ? null : rows.getVisibleRow(previous);
  }

  function getFirstVisibleColumn(
    columnIndex: ColumnVisibilityIndex,
    bounds: AxisBounds,
  ): VisibleColumn | null {
    if (bounds.start >= bounds.end) return null;
    const column = columnIndex.getVisibleColumn(bounds.start);
    const next = column ? bounds.start : columnIndex.getNextVisibleColumn(bounds.start);
    return next === null || next >= bounds.end ? null : columnIndex.getVisibleColumn(next);
  }

  function getLastVisibleColumn(
    columnIndex: ColumnVisibilityIndex,
    bounds: AxisBounds,
  ): VisibleColumn | null {
    if (bounds.start >= bounds.end) return null;
    const column = columnIndex.getVisibleColumn(bounds.end - 1);
    const previous = column ? bounds.end - 1 : columnIndex.getPreviousVisibleColumn(bounds.end - 1);
    return previous === null || previous < bounds.start
      ? null
      : columnIndex.getVisibleColumn(previous);
  }

  function getRangeRectFromBounds(range: NormalizedRange): Rect | null {
    const firstRow = getFirstVisibleRow({ start: range.start.row, end: range.end.row + 1 });
    const lastRow = getLastVisibleRow({ start: range.start.row, end: range.end.row + 1 });
    if (!firstRow || !lastRow) return null;
    let x: number;
    let right: number;
    if (columns) {
      const firstColumn = getFirstVisibleColumn(columns, {
        start: range.start.column,
        end: range.end.column + 1,
      });
      const lastColumn = getLastVisibleColumn(columns, {
        start: range.start.column,
        end: range.end.column + 1,
      });
      if (!firstColumn || !lastColumn) return null;
      x = firstColumn.offset;
      right = lastColumn.offset + lastColumn.width;
    } else {
      x = geometry.getColumnOffset(range.start.column);
      right =
        geometry.getColumnOffset(range.end.column) + geometry.getColumnWidth(range.end.column);
    }
    if (right <= x) return null;
    return {
      x,
      y: firstRow.offset,
      width: right - x,
      height: lastRow.offset + lastRow.height - firstRow.offset,
    };
  }

  function getRangeRect(range: CellRange): Rect | null {
    return getRangeRectFromBounds(normalizeRange(range));
  }

  function getRangePaneRects(range: CellRange): SheetViewportPaneRangeRect[] {
    const normalized = normalizeRange(range);
    const paneRects: SheetViewportPaneRangeRect[] = [];
    for (const paneId of ["topLeft", "top", "left", "body"] as const) {
      if (clips[paneId].width <= 0 || clips[paneId].height <= 0) continue;
      const rowBounds = paneRows[paneId];
      const columnBounds = paneColumns[paneId];
      const fragmentBounds = {
        start: {
          row: Math.max(normalized.start.row, rowBounds.start),
          column: Math.max(normalized.start.column, columnBounds.start),
        },
        end: {
          row: Math.min(normalized.end.row, rowBounds.end - 1),
          column: Math.min(normalized.end.column, columnBounds.end - 1),
        },
      };
      if (
        fragmentBounds.start.row > fragmentBounds.end.row ||
        fragmentBounds.start.column > fragmentBounds.end.column
      ) {
        continue;
      }
      const sheetRect = getRangeRectFromBounds(fragmentBounds);
      if (!sheetRect) continue;
      const rect = projectSheetRectToPane(sheetRect, paneId);
      const clipped = intersectRect(rect, clips[paneId]);
      if (clipped) paneRects.push({ paneId, rect, clippedRect: clipped });
    }
    return paneRects;
  }

  function getRangeFragments(range: CellRange): SheetViewportRangeFragment[] {
    return getRangePaneRects(range).map(({ paneId, clippedRect }) => ({
      paneId,
      rect: clippedRect,
    }));
  }

  function getScrollPositionForAddress(address: CellAddress, pane?: FrozenPaneId): Point {
    const anchor = getAnchorForAddress(address);
    const targetRange = getMergedRangeAt(address) ?? { start: anchor, end: anchor };
    const rect = getRangeRect(targetRange);
    if (split) {
      const paneId = pane ?? "body";
      const clip = clips[paneId];
      const currentScroll = paneScrolls[paneId];
      if (!rect) return { ...currentScroll };
      let x = currentScroll.x;
      let y = currentScroll.y;
      if (clip.width > 0) {
        if (rect.x < x) x = rect.x;
        else if (rect.x + rect.width > x + clip.width) x = rect.x + rect.width - clip.width;
      }
      if (clip.height > 0) {
        if (rect.y < y) y = rect.y;
        else if (rect.y + rect.height > y + clip.height) y = rect.y + rect.height - clip.height;
      }
      return {
        x: clamp(x, 0, Math.max(0, totalSize.width - clip.width)),
        y: clamp(y, 0, Math.max(0, totalSize.height - clip.height)),
      };
    }
    if (!rect) return { ...bodyScrollPosition };

    let x = bodyScrollPosition.x;
    let y = bodyScrollPosition.y;
    if (anchor.column >= freeze.columns && bodyViewportSize.width > 0) {
      const localX = rect.x - frozenWidth;
      if (localX < x) x = localX;
      else if (localX + rect.width > x + bodyViewportSize.width) {
        x = localX + rect.width - bodyViewportSize.width;
      }
    }
    if (anchor.row >= freeze.rows && bodyViewportSize.height > 0) {
      const localY = rect.y - frozenHeight;
      if (localY < y) y = localY;
      else if (localY + rect.height > y + bodyViewportSize.height) {
        y = localY + rect.height - bodyViewportSize.height;
      }
    }
    return {
      x: clamp(x, 0, Math.max(0, totalSize.width - frozenWidth - bodyViewportSize.width)),
      y: clamp(y, 0, Math.max(0, totalSize.height - frozenHeight - bodyViewportSize.height)),
    };
  }

  function forEachVisibleCell(
    callback: (address: CellAddress, paneId: FrozenPaneId) => void,
  ): void {
    if (!options.mergeResolver && !split) {
      for (const paneId of ["topLeft", "top", "left", "body"] as const) {
        const pane = panes[paneId];
        for (const row of pane.rows) {
          for (const column of pane.columns) {
            callback({ row: row.index, column: column.index }, paneId);
          }
        }
      }
      return;
    }
    const visited = new Set<string>();
    for (const paneId of ["topLeft", "top", "left", "body"] as const) {
      const pane = panes[paneId];
      for (const row of pane.rows) {
        for (const column of pane.columns) {
          const address = { row: row.index, column: column.index };
          const anchor = options.mergeResolver ? getAnchorForAddress(address) : address;
          const key = `${anchor.row}:${anchor.column}`;
          if (visited.has(key)) continue;
          visited.add(key);
          callback(anchor, paneId);
        }
      }
    }
  }

  return {
    bodyScrollPosition,
    freeze,
    frozenSize,
    nativeScrollSize,
    panes,
    ...(split ? { split } : {}),
    viewportSize,
    getTotalSize: () => ({ ...totalSize }),
    getCellRect,
    getCellViewportRect,
    getCellAtViewportPoint,
    getCellAtSheetPoint,
    getPaneForAddress,
    getMergedRangeAt,
    getAnchorForAddress,
    getRangeRect,
    getRangePaneRects,
    getRangeFragments,
    getScrollPositionForAddress,
    forEachVisibleCell,
  };
}
