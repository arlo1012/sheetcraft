import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import { getDetailedPictureStyleAssetIds } from "@sheetcraft/core/picture-detailed-style";
import { createPicturePaintResources } from "../../../shared/images/picture-paint-resources";
import { PicturePaintUnavailableError } from "../../../shared/images/picture-detailed-render";
import { paintSparkline } from "../../sparklines/sparkline-painter";
import type { CellAddress } from "@sheetcraft/core/workbook";
import type { CellImage } from "@sheetcraft/core/formula";
import type { Rect } from "@sheetcraft/sheet-engine/geometry";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { paintCellFill } from "./cell-fill-painter";
import { paintConditionalFormatVisual } from "../../../shared/conditional-formatting/conditional-format-painter";
import { paintCellText } from "./cell-text-painter";
import type { CanvasCell, SheetCanvasScene } from "./cell-scene";
import type { FrozenPaneId } from "@sheetcraft/sheet-engine/frozen-layout";
import type { CanvasImageCache } from "../../../shared/images/canvas-image-cache";
import { paintCellImage } from "./image-painter";
import { paintGridLines } from "./grid-line-painter";
import { createCanvasPixelGrid } from "../../../shared/canvas/pixel-grid";

export type SheetCanvasPalette = {
  background: string;
  text: string;
  gridLine: string;
  mutedText: string;
  errorIndicator?: string;
};

/**
 * Optional threaded-comment extensions for `CanvasCell` entries populated by `cell-scene.ts`.
 * Defined here so rendering can paint comment indicators without altering `CanvasCell` callers.
 */
export type SheetCanvasCommentCell = CanvasCell & {
  hasComment?: boolean;
  commentResolved?: boolean;
};

function clipRect(context: CanvasRenderingContext2D, rect: Rect): void {
  context.beginPath();
  context.rect(rect.x, rect.y, rect.width, rect.height);
  context.clip();
}

type CellIndicatorOptions = {
  errorIndicator?: string;
  editingCell?: CellAddress;
  errorCells?: { has(key: string): boolean; readonly size?: number };
};

function paneScroll(layout: SheetViewportLayout, id: FrozenPaneId) {
  const pane = layout.panes[id];
  return {
    x:
      id === "body" || id === "top"
        ? layout.frozenSize.width + layout.bodyScrollPosition.x - pane.clip.x
        : 0,
    y:
      id === "body" || id === "left"
        ? layout.frozenSize.height + layout.bodyScrollPosition.y - pane.clip.y
        : 0,
  };
}

function paintPaneCellIndicators(
  context: CanvasRenderingContext2D,
  cells: readonly CanvasCell[],
  layout: SheetViewportLayout,
  paneId: FrozenPaneId,
  options: CellIndicatorOptions,
): void {
  if (options.errorCells && options.errorCells.size !== 0) {
    context.fillStyle = options.errorIndicator ?? "#008a00";
    for (const cell of cells) {
      if (
        !options.errorCells.has(`${cell.address.row}:${cell.address.column}`) ||
        layout.getPaneForAddress(cell.address) !== paneId ||
        (cell.address.row === options.editingCell?.row &&
          cell.address.column === options.editingCell.column)
      )
        continue;
      const size = Math.min(6, cell.rect.width - 2, cell.rect.height - 2);
      if (size <= 0) continue;
      const x = cell.rect.x + 1;
      const y = cell.rect.y + 1;
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(x + size, y);
      context.lineTo(x, y + size);
      context.closePath();
      context.fill();
    }
  }
  context.fillStyle = "#e53935";
  for (const cell of cells) {
    if (!cell.hasNote) continue;
    const rect = cell.contentRect;
    const size = Math.min(8, rect.width - 1, rect.height - 1);
    if (size <= 0) continue;
    const right = rect.x + rect.width - 1;
    const top = rect.y + 1;
    context.beginPath();
    context.moveTo(right - size, top);
    context.lineTo(right, top);
    context.lineTo(right, top + size);
    context.closePath();
    context.fill();
  }
  for (const cell of cells) {
    const commentCell = cell as SheetCanvasCommentCell;
    if (!commentCell.hasComment) continue;
    const rect = cell.contentRect;
    const noteOffset = cell.hasNote
      ? Math.max(0, Math.min(8, rect.width - 1, rect.height - 1)) + 2
      : 0;
    const width = Math.min(8, rect.width - 1 - noteOffset);
    const height = Math.min(9, rect.height - 1);
    if (width <= 2 || height <= 2) continue;
    const right = rect.x + rect.width - 1 - noteOffset;
    const top = rect.y + 1;
    const notchDepth = Math.min(2.5, height * 0.3);
    context.fillStyle = commentCell.commentResolved ? "#c4b5fd" : "#7c3aed";
    context.beginPath();
    context.moveTo(right - width, top);
    context.lineTo(right, top);
    context.lineTo(right, top + height);
    context.lineTo(right - width / 2, top + height - notchDepth);
    context.lineTo(right - width, top + height);
    context.closePath();
    context.fill();
    if (commentCell.commentResolved && width >= 6 && height >= 6) {
      // Inner subtle checkmark wedge indicates a resolved thread without needing `stroke`.
      context.fillStyle = "#5b21b6";
      context.beginPath();
      context.moveTo(right - width + 1.5, top + height * 0.45);
      context.lineTo(right - width * 0.45, top + height * 0.62);
      context.lineTo(right - 1.5, top + height * 0.25);
      context.lineTo(right - 1.5, top + height * 0.4);
      context.lineTo(right - width * 0.45, top + height * 0.76);
      context.lineTo(right - width + 1.5, top + height * 0.57);
      context.closePath();
      context.fill();
    }
  }
}

/** Cell indicators follow native attributed text, before the surface watermark. */
export function paintSheetCellIndicators(
  context: CanvasRenderingContext2D,
  scene: SheetCanvasScene,
  layout: SheetViewportLayout,
  options: CellIndicatorOptions,
): void {
  for (const paneScene of scene.panes) {
    const pane = layout.panes[paneScene.id];
    if (pane.clip.width <= 0 || pane.clip.height <= 0) continue;
    const scroll = paneScroll(layout, paneScene.id);
    context.save();
    clipRect(context, createCanvasPixelGrid(context).snapRect(pane.clip));
    context.translate(-scroll.x, -scroll.y);
    paintPaneCellIndicators(context, paneScene.cells, layout, paneScene.id, options);
    context.restore();
  }
}

export function paintSheetScene(
  context: CanvasRenderingContext2D,
  scene: SheetCanvasScene,
  layout: SheetViewportLayout,
  options: {
    palette: SheetCanvasPalette;
    showGridLines: boolean;
    screenScale?: number;
    skipBackground?: boolean;
    editingCell?: CellAddress;
    editingTextWidth?: number;
    errorCells?: CellIndicatorOptions["errorCells"];
    imageUrls?: ReadonlyMap<string, string>;
    imageTheme?: WorkbookTheme;
    images: CanvasImageCache;
    imagePlaceholder: (assetId: string) => string;
    /** Print-only visibility. Omitted on ordinary grid and camera surfaces. */
    isImageVisible?: (image: CellImage, address: CellAddress) => boolean;
    /** Only a live surface with the native logical-span overlay may skip these glyphs. */
    attributedBidiMode?: "dom" | "plain";
    /** Live native text surfaces paint these above their DOM layer instead. */
    skipCellIndicators?: boolean;
  },
): void {
  const { palette } = options;
  if (!options.skipBackground) {
    context.fillStyle = palette.background;
    context.fillRect(0, 0, layout.viewportSize.width, layout.viewportSize.height);
  }
  const visibleImageUrls = new Set<string>();
  let pictureResources: ReturnType<typeof createPicturePaintResources> | undefined;
  const getPictureResources = () =>
    (pictureResources ??= createPicturePaintResources(
      options.imageTheme,
      options.imageUrls,
      options.images,
    ));
  for (const paneScene of scene.panes) {
    const pane = layout.panes[paneScene.id];
    if (pane.clip.width <= 0 || pane.clip.height <= 0) continue;
    const scroll = paneScroll(layout, paneScene.id);
    context.save();
    clipRect(context, createCanvasPixelGrid(context).snapRect(pane.clip));
    context.translate(-scroll.x, -scroll.y);
    const pixels = createCanvasPixelGrid(context);
    for (const cell of paneScene.cells) paintCellFill(context, cell.rect, cell.style);
    for (const cell of paneScene.cells)
      paintConditionalFormatVisual(context, cell.rect, cell.content.conditionalFormatVisual);
    const editing = options.editingCell;
    const editColumn = editing && pane.columns.find((column) => column.index === editing.column);
    const textWidth = (cell: CanvasCell) => {
      if (editing && editColumn && cell.address.row === editing.row) {
        if (cell.address.column === editing.column) return options.editingTextWidth;
        // An empty neighbour becomes occupied as soon as its editor opens.
        if (cell.textClipWidth && cell.address.column < editing.column)
          return Math.min(cell.textClipWidth, editColumn.offset - cell.rect.x);
      }
      return cell.textClipWidth;
    };
    if (options.showGridLines)
      paintGridLines(context, paneScene.cells, palette.gridLine, options.screenScale, textWidth);
    for (const cell of paneScene.cells)
      if (cell.content.sparkline)
        paintSparkline(
          context,
          cell.contentRect,
          cell.content.sparkline.definition,
          cell.content.sparkline.values,
          cell.content.sparkline.scale,
          cell.content.sparkline.dates,
        );
    let drawnSpans: Set<string> | undefined;
    for (const cell of paneScene.cells) {
      const { content, contentRect, span } = cell;
      if (!content.image && !content.textLayout) continue;
      const source = span?.kind === "centerContinuous" ? span.source : cell.address;
      if (source.row === options.editingCell?.row && source.column === options.editingCell.column)
        continue;
      if (span?.kind === "centerContinuous") {
        drawnSpans ??= new Set<string>();
        const key = `${span.source.row}:${span.source.column}`;
        if (drawnSpans.has(key)) continue;
        drawnSpans.add(key);
      }
      if (content.image && options.isImageVisible?.(content.image, source) === false) continue;
      context.save();
      clipRect(
        context,
        pixels.snapRect({
          x: contentRect.x,
          y: contentRect.y,
          width: Math.max(0, (textWidth(cell) ?? contentRect.width) - 1),
          height: Math.max(0, contentRect.height - 1),
        }),
      );
      if (content.image) {
        const url = options.imageUrls?.get(content.image.assetId);
        if (url) visibleImageUrls.add(url);
        const image = url ? options.images.get(url) : undefined;
        for (const id of getDetailedPictureStyleAssetIds(
          content.image.transform?.appearance?.detailedStyle,
        )) {
          const auxiliaryUrl = options.imageUrls?.get(id);
          if (auxiliaryUrl) visibleImageUrls.add(auxiliaryUrl);
        }
        let painted = false;
        if (image) {
          try {
            paintCellImage(
              context,
              image,
              contentRect,
              content.image.transform,
              getPictureResources(),
              content.image,
            );
            painted = true;
          } catch (error) {
            if (!(error instanceof PicturePaintUnavailableError)) throw error;
          }
        }
        if (!painted) {
          context.font = "12px sans-serif";
          context.fillStyle = palette.mutedText;
          context.textAlign = "left";
          context.textBaseline = "middle";
          context.fillText(
            options.imagePlaceholder(content.image.assetId),
            contentRect.x + 4,
            contentRect.y + contentRect.height / 2,
          );
        }
      } else if (content.textLayout) {
        context.translate(contentRect.x, contentRect.y);
        paintCellText(context, content.textLayout, content.style, palette.text, {
          attributedBidiMode: options.attributedBidiMode,
          callerOwnsState: true,
        });
      }
      context.restore();
    }
    if (!options.skipCellIndicators)
      paintPaneCellIndicators(context, paneScene.cells, layout, paneScene.id, {
        errorIndicator: palette.errorIndicator,
        editingCell: options.editingCell,
        errorCells: options.errorCells,
      });
    context.restore();
  }
  options.images.retain(visibleImageUrls);
}
