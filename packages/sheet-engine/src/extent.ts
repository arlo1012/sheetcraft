import { hasShapeObjectFrame, type SheetDrawing } from "@sheetcraft/core/sheet-drawings";
import { isShapeGroupDrawing, type ShapeGroupChild } from "@sheetcraft/core/shape-group";
import {
  resolveShapeGroup,
  type ResolvedShapeGroupNode,
} from "@sheetcraft/core/shape-group-layout";
import {
  resolveShapeFrame,
  shapeFrameLocalToWorld,
  type ResolvedShapeFrame,
} from "@sheetcraft/core/shape-frame";
import type { ResolvedSheetShapeConnections } from "@sheetcraft/core/shape-connector-layout";
import type { ShapeConnector } from "@sheetcraft/core/shape-connector";
import { isPictureGroup } from "@sheetcraft/core/picture-group";
import {
  resolvePictureGroup,
  type ResolvedPictureGroupChild,
} from "@sheetcraft/core/picture-group-layout";
import { isFramedPictureObject } from "@sheetcraft/core/picture-object";
import { getPictureObjectOriginCell } from "@sheetcraft/core/picture-object-sheet";
import { resolvePictureFrame } from "@sheetcraft/core/picture-frame";
import {
  createPictureSheetMetrics,
  locatePictureAxisPoint,
  type PictureSheetMetrics,
} from "@sheetcraft/core/picture-axis-metrics";
import { getPivotTableRange } from "@sheetcraft/core/pivot-tables";
import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  createCellKey,
  getDefaultRowHeight,
  type CellAddress,
  type Sheet,
} from "@sheetcraft/core/workbook";
import { createSheetGeometry, type Point, type SheetGeometry, type Size } from "./geometry.js";

export type GridExtent = {
  rowCount: number;
  columnCount: number;
};

export type GridExtentPolicy = {
  growth: GridExtent;
  tail: GridExtent;
};

export const DEFAULT_INITIAL_GRID_EXTENT: GridExtent = {
  rowCount: 100,
  columnCount: 26,
};

export const DEFAULT_GRID_EXTENT_POLICY: GridExtentPolicy = {
  growth: {
    rowCount: 50,
    columnCount: 8,
  },
  tail: {
    rowCount: 10,
    columnCount: 2,
  },
};

export type SheetShapeConnectionResolver = (
  forest: readonly SheetDrawing[],
  metrics: PictureSheetMetrics,
) => ResolvedSheetShapeConnections;

export type GetSheetContentExtentOptions = {
  resolveShapeConnections?: SheetShapeConnectionResolver;
};

type ConnectorCandidate = {
  connector: ShapeConnector;
  layout: ResolvedShapeFrame | null;
  flipX?: boolean;
  flipY?: boolean;
};

function getDrawingOriginCell(drawing: SheetDrawing, metrics: PictureSheetMetrics): CellAddress {
  if (!hasShapeObjectFrame(drawing)) return { ...drawing.anchor };
  const anchor = drawing.shapeFrame.anchor;
  if (anchor.mode !== "fixed") {
    const point = anchor.mode === "move-only" ? anchor.origin : anchor.start;
    return {
      row: Math.min(MAX_SHEET_ROWS - 1, point.row.index),
      column: Math.min(MAX_SHEET_COLUMNS - 1, point.column.index),
    };
  }
  return {
    row: Math.min(MAX_SHEET_ROWS - 1, locatePictureAxisPoint(anchor.y, metrics.rows).index),
    column: Math.min(
      MAX_SHEET_COLUMNS - 1,
      locatePictureAxisPoint(anchor.x, metrics.columns).index,
    ),
  };
}

function getConnectorNode(
  node: SheetDrawing | ShapeGroupChild,
): { connector: ShapeConnector; flipX?: boolean; flipY?: boolean } | null {
  if (node.kind === "shape" && "shapeConnector" in node && node.shapeConnector) {
    return {
      connector: node.shapeConnector,
      flipX: node.shapeFlipX,
      flipY: node.shapeFlipY,
    };
  }
  return null;
}

/** Read createCellKey's decimal row:column in one pass without allocating two substrings. */
function cellAddressFromKey(key: string): CellAddress {
  let row: number | undefined;
  let value = 0;
  let i = 0;
  for (; i < key.length; i++) {
    const digit = key.charCodeAt(i) - 48;
    if (digit >= 0 && digit <= 9) {
      value = value * 10 + digit;
    } else if (key[i] === ":" && row === undefined) {
      row = value;
      value = 0;
    } else break;
  }
  if (i === key.length && row !== undefined) return { row, column: value };

  // Keep the previous Number conversion for noncanonical keys.
  const separator = key.indexOf(":");
  return { row: Number(key.slice(0, separator)), column: Number(key.slice(separator + 1)) };
}

/** Measures non-cell sheet structures (dimensions, merges, filters, tables, pivots, drawings, images). */
export function measureSheetNonCellExtent(
  sheet: Sheet,
  options?: GetSheetContentExtentOptions,
): GridExtent {
  let rowCount = Math.max(1, sheet.freezePanes.rows);
  let columnCount = Math.max(1, sheet.freezePanes.columns);
  const include = (address: CellAddress): void => {
    rowCount = Math.max(rowCount, address.row + 1);
    columnCount = Math.max(columnCount, address.column + 1);
  };
  for (const row of sheet.rowHeights.keys()) rowCount = Math.max(rowCount, row + 1);
  for (const column of sheet.columnWidths.keys()) columnCount = Math.max(columnCount, column + 1);
  for (const row of sheet.hiddenRows ?? []) rowCount = Math.max(rowCount, row + 1);
  for (const column of sheet.hiddenColumns ?? []) columnCount = Math.max(columnCount, column + 1);
  for (const range of sheet.mergedCells) {
    include(range.start);
    include(range.end);
  }
  if (sheet.filter) include(sheet.filter.range.end);
  for (const table of sheet.tables ?? []) include(table.range.end);
  for (const table of sheet.pivotTables ?? []) include(getPivotTableRange(table).end);
  if (sheet.drawings?.length) {
    const metrics = createPictureSheetMetrics(sheet);
    let hasConnector = false;
    const layoutsById = new Map<string, ResolvedShapeFrame | null>();
    const connectorCandidates: ConnectorCandidate[] = [];
    const includeShapeEnd = (x: number, y: number) =>
      include({
        row: Math.min(MAX_SHEET_ROWS - 1, locatePictureAxisPoint(y, metrics.rows).index),
        column: Math.min(MAX_SHEET_COLUMNS - 1, locatePictureAxisPoint(x, metrics.columns).index),
      });
    for (const drawing of sheet.drawings) {
      const rootConnector = getConnectorNode(drawing);
      hasConnector ||= Boolean(rootConnector);
      if (hasShapeObjectFrame(drawing)) {
        include(getDrawingOriginCell(drawing, metrics));
        const anchor = drawing.shapeFrame.anchor;
        // Hidden/collapsed markers remain reachable for unhide and history.
        if (anchor.mode === "move-and-size")
          include({
            row: Math.min(MAX_SHEET_ROWS - 1, anchor.end.row.index),
            column: Math.min(MAX_SHEET_COLUMNS - 1, anchor.end.column.index),
          });
        const layout = resolveShapeFrame(drawing.shapeFrame, metrics, drawing.rotation);
        layoutsById.set(drawing.id, layout);
        if (rootConnector) {
          connectorCandidates.push({ ...rootConnector, layout });
        }
        const bounds = layout.bounds;
        includeShapeEnd(bounds.x + bounds.width, bounds.y + bounds.height);
        if (isShapeGroupDrawing(drawing)) {
          const pending: ResolvedShapeGroupNode[] = [resolveShapeGroup(drawing, metrics)];
          while (pending.length) {
            const node = pending.pop()!;
            layoutsById.set(node.node.id, node.layout);
            const childConnector = getConnectorNode(node.node);
            if (childConnector) {
              hasConnector = true;
              connectorCandidates.push({ ...childConnector, layout: node.layout });
            }
            if (node.layout) {
              const childBounds = node.layout.bounds;
              includeShapeEnd(
                childBounds.x + childBounds.width,
                childBounds.y + childBounds.height,
              );
            }
            if ("members" in node) pending.push(...node.members);
          }
        }
      } else {
        include(drawing.anchor);
        includeShapeEnd(
          metrics.columns.visiblePrefix(drawing.anchor.column) + drawing.offsetX + drawing.width,
          metrics.rows.visiblePrefix(drawing.anchor.row) + drawing.offsetY + drawing.height,
        );
      }
    }
    if (hasConnector) {
      if (options?.resolveShapeConnections) {
        const connections = options.resolveShapeConnections(sheet.drawings, metrics);
        for (const connector of connections.connectors) {
          if (connector.status === "suspended") continue;
          const route = connector.route;
          if (route.status === "ready") {
            const bounds = route.worldBounds;
            includeShapeEnd(bounds.x + bounds.width, bounds.y + bounds.height);
          } else {
            includeShapeEnd(route.begin.x, route.begin.y);
            includeShapeEnd(route.end.x, route.end.y);
          }
        }
      } else {
        // Compute connector endpoint bounds directly from carrier/target frame geometry
        // so sheet-engine stays decoupled from preset route definitions.
        for (const candidate of connectorCandidates) {
          const { layout, connector, flipX, flipY } = candidate;
          if (!layout || layout.collapsed) continue;
          for (const endpoint of [connector.begin, connector.end]) {
            if (endpoint.kind === "free") {
              const localX = layout.rect.width * endpoint.xRatio;
              const localY = layout.rect.height * endpoint.yRatio;
              const world = shapeFrameLocalToWorld(layout.rect, layout.angleDeg, {
                x: flipX ? layout.rect.width - localX : localX,
                y: flipY ? layout.rect.height - localY : localY,
              });
              includeShapeEnd(world.x, world.y);
            } else {
              const targetLayout = layoutsById.get(endpoint.targetId);
              if (targetLayout && !targetLayout.collapsed) {
                includeShapeEnd(
                  targetLayout.bounds.x + targetLayout.bounds.width,
                  targetLayout.bounds.y + targetLayout.bounds.height,
                );
              }
            }
          }
        }
      }
    }
  }
  if (sheet.floatingImages.length > 0) {
    const geometry = createSheetGeometry({
      rowHeight: getDefaultRowHeight(sheet),
      rowHeights: sheet.rowHeights,
      columnWidths: sheet.columnWidths,
      columnWidth: sheet.defaultColumnWidth,
      hiddenRows: sheet.hiddenRows,
      hiddenColumns: sheet.hiddenColumns,
    });
    const total = geometry.getTotalSize();
    const pictureMetrics = sheet.floatingImages.some(
      (image) => isFramedPictureObject(image) || isPictureGroup(image),
    )
      ? createPictureSheetMetrics(sheet)
      : undefined;
    const includePictureBounds = (bounds: {
      x: number;
      y: number;
      width: number;
      height: number;
    }): void => {
      include({
        row: Math.min(
          MAX_SHEET_ROWS - 1,
          locatePictureAxisPoint(bounds.y + bounds.height, pictureMetrics!.rows).index,
        ),
        column: Math.min(
          MAX_SHEET_COLUMNS - 1,
          locatePictureAxisPoint(bounds.x + bounds.width, pictureMetrics!.columns).index,
        ),
      });
    };
    const includeGroupChildren = (children: readonly ResolvedPictureGroupChild[]): void => {
      for (const child of children) {
        // Visibility never releases document reachability, including hidden ancestors/leaves.
        if (child.layout) includePictureBounds(child.layout.bounds);
        if (child.node.kind === "grouped-group-v1" && "members" in child)
          includeGroupChildren(child.members);
      }
    };
    for (const image of sheet.floatingImages) {
      if (isPictureGroup(image)) {
        include(getPictureObjectOriginCell(image, sheet));
        const resolved = resolvePictureGroup(image, pictureMetrics!);
        includePictureBounds(resolved.layout.bounds);
        includeGroupChildren(resolved.members);
        continue;
      }
      if (isFramedPictureObject(image)) {
        include(getPictureObjectOriginCell(image, sheet));
        const bounds = resolvePictureFrame(image.frame, pictureMetrics!).bounds;
        includePictureBounds(bounds);
        continue;
      }
      include(image.anchor);
      const anchor = geometry.getCellRect(image.anchor);
      const end = geometry.getCellAtPoint({
        x: Math.min(total.width - 1, anchor.x + image.offsetX + image.width - 1),
        y: Math.min(total.height - 1, anchor.y + image.offsetY + image.height - 1),
      });
      if (end) include(end);
    }
  }
  return { rowCount, columnCount };
}

function measureCellKeysExtent(sheet: Sheet, floor: GridExtent): GridExtent {
  let rowCount = floor.rowCount;
  let columnCount = floor.columnCount;
  for (const key of sheet.cells.keys()) {
    if (rowCount === MAX_SHEET_ROWS && columnCount === MAX_SHEET_COLUMNS) break;
    const address = cellAddressFromKey(key);
    rowCount = Math.max(rowCount, address.row + 1);
    columnCount = Math.max(columnCount, address.column + 1);
  }
  return { rowCount, columnCount };
}

/** The allocated surface may shrink, but document content and metadata must remain reachable. */
export function getSheetContentExtent(
  sheet: Sheet,
  options?: GetSheetContentExtentOptions,
): GridExtent {
  return measureCellKeysExtent(sheet, measureSheetNonCellExtent(sheet, options));
}

export type UpdateSheetContentExtentInput = {
  sheet: Sheet;
  previousExtent: GridExtent;
  cachedNonCellExtent?: GridExtent | null;
  changedCells?: readonly CellAddress[];
  nonCellChanged?: boolean;
  options?: GetSheetContentExtentOptions;
};

export type UpdateSheetContentExtentResult = {
  extent: GridExtent;
  nonCellExtent: GridExtent;
};

/** Incrementally maintains sheet content extent, rescanning cell keys only when a cell boundary may shrink. */
export function updateSheetContentExtent(
  input: UpdateSheetContentExtentInput,
): UpdateSheetContentExtentResult {
  const { sheet, previousExtent, cachedNonCellExtent, changedCells, nonCellChanged, options } =
    input;
  const nonCellExtent =
    nonCellChanged || !cachedNonCellExtent
      ? measureSheetNonCellExtent(sheet, options)
      : { rowCount: cachedNonCellExtent.rowCount, columnCount: cachedNonCellExtent.columnCount };

  if (changedCells === undefined) {
    return {
      extent: measureCellKeysExtent(sheet, nonCellExtent),
      nonCellExtent,
    };
  }

  const nonCellRowShrankFromBoundary =
    Boolean(nonCellChanged) &&
    nonCellExtent.rowCount < previousExtent.rowCount &&
    (!cachedNonCellExtent || cachedNonCellExtent.rowCount >= previousExtent.rowCount);
  const nonCellColShrankFromBoundary =
    Boolean(nonCellChanged) &&
    nonCellExtent.columnCount < previousExtent.columnCount &&
    (!cachedNonCellExtent || cachedNonCellExtent.columnCount >= previousExtent.columnCount);

  let maxAddedRowPlus1 = 0;
  let maxAddedColumnPlus1 = 0;
  let deletedOnRowBoundary = false;
  let deletedOnColumnBoundary = false;

  for (const address of changedCells) {
    if (sheet.cells.has(createCellKey(address))) {
      maxAddedRowPlus1 = Math.max(maxAddedRowPlus1, address.row + 1);
      maxAddedColumnPlus1 = Math.max(maxAddedColumnPlus1, address.column + 1);
    } else {
      if (address.row === previousExtent.rowCount - 1) {
        deletedOnRowBoundary = true;
      }
      if (address.column === previousExtent.columnCount - 1) {
        deletedOnColumnBoundary = true;
      }
    }
  }

  const rowCount = Math.max(previousExtent.rowCount, nonCellExtent.rowCount, maxAddedRowPlus1);
  const columnCount = Math.max(
    previousExtent.columnCount,
    nonCellExtent.columnCount,
    maxAddedColumnPlus1,
  );

  const needsRowRescan =
    nonCellExtent.rowCount < rowCount &&
    (nonCellRowShrankFromBoundary ||
      (deletedOnRowBoundary && maxAddedRowPlus1 < previousExtent.rowCount));
  const needsColumnRescan =
    nonCellExtent.columnCount < columnCount &&
    (nonCellColShrankFromBoundary ||
      (deletedOnColumnBoundary && maxAddedColumnPlus1 < previousExtent.columnCount));

  if (needsRowRescan || needsColumnRescan) {
    const scanned = measureCellKeysExtent(sheet, nonCellExtent);
    return {
      extent: {
        rowCount: needsRowRescan ? scanned.rowCount : rowCount,
        columnCount: needsColumnRescan ? scanned.columnCount : columnCount,
      },
      nonCellExtent,
    };
  }

  return {
    extent: { rowCount, columnCount },
    nonCellExtent,
  };
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer.`);
  }
}

function growDimension(current: number, minimum: number, step: number, maximum: number): number {
  if (minimum <= current) {
    return current;
  }

  const blocks = Math.ceil((minimum - current) / step);
  return Math.min(maximum, current + blocks * step);
}

export function createGridExtent(options?: Partial<GridExtent>): GridExtent {
  const rowCount = options?.rowCount ?? DEFAULT_INITIAL_GRID_EXTENT.rowCount;
  const columnCount = options?.columnCount ?? DEFAULT_INITIAL_GRID_EXTENT.columnCount;
  assertPositiveInteger(rowCount, "Grid row count");
  assertPositiveInteger(columnCount, "Grid column count");

  if (rowCount > MAX_SHEET_ROWS || columnCount > MAX_SHEET_COLUMNS) {
    throw new RangeError("Grid extent exceeds the spreadsheet limits.");
  }

  return { rowCount, columnCount };
}

export function expandGridExtent(
  current: GridExtent,
  minimum: GridExtent,
  growth: GridExtent,
): GridExtent {
  assertPositiveInteger(growth.rowCount, "Grid row growth");
  assertPositiveInteger(growth.columnCount, "Grid column growth");

  return {
    rowCount: growDimension(current.rowCount, minimum.rowCount, growth.rowCount, MAX_SHEET_ROWS),
    columnCount: growDimension(
      current.columnCount,
      minimum.columnCount,
      growth.columnCount,
      MAX_SHEET_COLUMNS,
    ),
  };
}

export function expandGridExtentForAddress(
  current: GridExtent,
  address: CellAddress,
  growth: GridExtent,
): GridExtent {
  return expandGridExtent(
    current,
    { rowCount: address.row + 1, columnCount: address.column + 1 },
    growth,
  );
}

export function expandGridExtentForViewport(
  current: GridExtent,
  scrollPosition: Point,
  viewportSize: Size,
  geometry: SheetGeometry,
  policy: GridExtentPolicy,
): GridExtent {
  const visibleRange = geometry.getVisibleRange(scrollPosition, viewportSize, 0);

  return expandGridExtent(
    current,
    {
      rowCount: visibleRange.endRow + 1 + policy.tail.rowCount,
      columnCount: visibleRange.endColumn + 1 + policy.tail.columnCount,
    },
    policy.growth,
  );
}
