import { getPictureProperties } from "@sheetcraft/core/picture-properties";
import type { CellFillPatternStyle, CellStyle } from "@sheetcraft/core/style";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import { getSheetHeaderFooterOptions } from "@sheetcraft/core/page-setup";
import type { Rect } from "@sheetcraft/sheet-engine/geometry";
import {
  splitCellTextLines,
  type AutoRowHeightFont,
  type TextMeasurer,
} from "@sheetcraft/sheet-engine/text-layout";
import {
  createSheetViewportLayout,
  type SheetViewportLayout,
} from "@sheetcraft/sheet-engine/viewport-layout";
import { browserCellTextMeasurer } from "../../shared/cell-text/text-metrics";
import { downloadBlob } from "../../shared/files/download";
import { createCanvasImageCache } from "../../shared/images/canvas-image-cache";
import { createPicturePaintResources } from "../../shared/images/picture-paint-resources";
import { createBorderPaintPlan } from "../sheet-rendering/canvas/border-painter";
import {
  createCellPresentationCache,
  createSheetCanvasScene,
  type CanvasCell,
} from "../sheet-rendering/canvas/cell-scene";
import { paintCellImage } from "../sheet-rendering/canvas/image-painter";
import { paintConditionalFormatIcon } from "../../shared/conditional-formatting/conditional-format-icons";
import {
  createFloatingImageCanvasCache,
  paintFloatingImages,
} from "../sheet-images/floating-image-painter";
import { getDrawingThemeEffects } from "../sheet-images/drawing-theme-effects";
import { paintWatermarkInRect } from "../page-decorations/page-decoration-painter";
import {
  getHeaderFooterParts,
  getPageHeaderFooterVariant,
  HEADER_FOOTER_PARTS,
  HEADER_FOOTER_SECTIONS,
  type HeaderFooterPart,
} from "./header-footer-editor";
import { previewHeaderFooterRuns, type HeaderFooterRun } from "./header-footer-text";
import { createPrintChartPixels, preparePrintChartFonts } from "./page-print-chart-pixels";
import { createPrintEquationPixels } from "./page-print-equation-pixels";
import { collectPrintJobPages, type PrintJobPage } from "./page-print-job";
import { getPrintablePictureRoots, getPrintPictureAssetIds } from "./page-print-pictures";
import type { PrintPreviewDocument, PrintPreviewPage } from "./page-print-renderer";
import {
  getPrintableShapeRoots,
  getPrintShapeSourceDrawings,
  paintPrintShapes,
  preparePrintShapeFonts,
} from "./page-print-shapes";
import { paintPrintWidget } from "./page-print-widgets";
import { PRINT_NOTE_BOX_FONT } from "./page-print-note-boxes";
import {
  createVectorPdfWriter,
  parsePdfColor,
  type PdfImageInput,
  type PdfLineCap,
  type VectorPdfPage,
} from "./vector-pdf-writer";

const PX_PER_MM = 96 / 25.4;
const PX_TO_PT = 72 / 96;

export type PdfSourceInput =
  | PrintPreviewDocument
  | readonly PrintPreviewDocument[]
  | readonly PrintJobPage[];

export type PrintPdfExportOptions = {
  fileName?: string;
  compressContentStreams?: boolean;
  measurer?: TextMeasurer;
  imageAssetUrls?: ReadonlyMap<string, string>;
  theme?: WorkbookTheme;
  /** Optional 1-based inclusive page range over the flattened print job pages. */
  pageRange?: { from: number; to: number };
  /** Raster density for embedded chart/equation/picture/shape overlays (default 2). */
  rasterDensity?: number;
  /** Cancellation/staleness predicate checked during async resource preparation. */
  isCurrent?: () => boolean;
};

type FragmentOverlayKey = string;

type FragmentRenderGeometry = {
  rows: { start: number; end: number };
  columns: { start: number; end: number };
  fragX: number;
  fragY: number;
  viewportSize: { width: number; height: number };
  layout: SheetViewportLayout;
};

type PreparedPageRasterOverlays = {
  fragments: Map<FragmentOverlayKey, PdfImageInput>;
  watermarkImage?: PdfImageInput;
};

/** Generates a safe `.pdf` download filename from a workbook/sheet filename. */
export function buildPdfExportFilename(fileName?: string): string {
  const cleaned = (fileName ?? "")
    .trim()
    .replace(/[\\/:*?"<>|]/gu, "_")
    .replace(/\s+/gu, " ");
  if (!cleaned) return "workbook.pdf";
  if (/\.pdf$/iu.test(cleaned)) return cleaned;
  const withoutExtension = cleaned.replace(/\.[a-z0-9]{1,8}$/iu, "");
  return `${withoutExtension || "workbook"}.pdf`;
}

function isPrintPreviewDocument(value: unknown): value is PrintPreviewDocument {
  return Boolean(
    value &&
    typeof value === "object" &&
    "pages" in value &&
    "pagination" in value &&
    "sheet" in value,
  );
}

function normalizeJobPages(
  source: PdfSourceInput,
  pageRange?: { from: number; to: number },
): PrintJobPage[] {
  let jobPages: PrintJobPage[];
  if (isPrintPreviewDocument(source)) {
    jobPages = collectPrintJobPages([source]);
  } else if (Array.isArray(source)) {
    if (source.length === 0) {
      jobPages = [];
    } else if (isPrintPreviewDocument(source[0])) {
      jobPages = collectPrintJobPages(source as readonly PrintPreviewDocument[]);
    } else {
      jobPages = [...(source as readonly PrintJobPage[])];
    }
  } else {
    jobPages = [];
  }

  if (pageRange) {
    const from = Math.max(1, Math.floor(pageRange.from));
    const to = Math.floor(pageRange.to);
    if (!Number.isInteger(from) || !Number.isInteger(to) || to < from || to > jobPages.length) {
      throw new RangeError("Invalid PDF page range.");
    }
    return jobPages.slice(from - 1, to);
  }
  return jobPages;
}

function resolveColor(color: string, blackAndWhite: boolean): string {
  if (!blackAndWhite) return color;
  const parsed = parsePdfColor(color);
  if (parsed.a <= 0) return color;
  const lum = 0.2126 * parsed.r + 0.7152 * parsed.g + 0.0722 * parsed.b;
  const contrasted = Math.max(0, Math.min(1, (lum - 0.5) * 1.3 + 0.5));
  const channel = Math.round(contrasted * 255)
    .toString(16)
    .padStart(2, "0");
  return parsed.a < 1
    ? `#${channel}${channel}${channel}${Math.round(parsed.a * 255)
        .toString(16)
        .padStart(2, "0")}`
    : `#${channel}${channel}${channel}`;
}

function blendHex(a: string, b: string, t: number): string {
  const ca = parsePdfColor(a);
  const cb = parsePdfColor(b);
  const clamped = Math.max(0, Math.min(1, t));
  const mix = (x: number, y: number) =>
    Math.round((x + (y - x) * clamped) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${mix(ca.r, cb.r)}${mix(ca.g, cb.g)}${mix(ca.b, cb.b)}`;
}

function sampleGradientColor(
  stops: ReadonlyArray<{ position: number; color: string }>,
  t: number,
): string {
  if (stops.length === 0) return "#ffffff";
  const clamped = Math.max(0, Math.min(1, t));
  let prev = stops[0]!;
  for (let i = 1; i < stops.length; i += 1) {
    const next = stops[i]!;
    if (clamped <= next.position) {
      const span = next.position - prev.position;
      return span > 0
        ? blendHex(prev.color, next.color, (clamped - prev.position) / span)
        : next.color;
    }
    prev = next;
  }
  return prev.color;
}

function columnLabel(column: number): string {
  let value = column + 1;
  let label = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    value = Math.floor((value - 1) / 26);
  }
  return label;
}

function paneScroll(layout: SheetViewportLayout, id: "topLeft" | "top" | "left" | "body") {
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

function createCoordinateHelpers(pageHeightPt: number, scaleToPt: number) {
  return {
    x: (px: number) => px * scaleToPt,
    y: (px: number) => pageHeightPt - px * scaleToPt,
    w: (px: number) => px * scaleToPt,
    rect: (pxX: number, pxY: number, pxW: number, pxH: number) => ({
      x: pxX * scaleToPt,
      y: pageHeightPt - (pxY + pxH) * scaleToPt,
      width: pxW * scaleToPt,
      height: pxH * scaleToPt,
    }),
  };
}

function drawPatternFill(
  pdfPage: VectorPdfPage,
  coords: ReturnType<typeof createCoordinateHelpers>,
  rect: Rect,
  pattern: CellFillPatternStyle,
  color: string,
): void {
  const light = pattern.startsWith("light");
  const opacity = light ? 0.45 : 1;
  const pdfRect = coords.rect(rect.x, rect.y, rect.width, rect.height);
  pdfPage.saveState();
  try {
    pdfPage.clipRect(pdfRect.x, pdfRect.y, pdfRect.width, pdfRect.height);
    const strokeOpt = {
      color,
      lineWidth: Math.max(0.35, coords.w(0.75)),
      opacity,
    };
    const isGrayPattern =
      pattern === "darkGray" ||
      pattern === "mediumGray" ||
      pattern === "lightGray" ||
      pattern === "gray125" ||
      pattern === "gray0625";
    if (isGrayPattern) {
      const step = 4;
      const blockSize =
        pattern === "darkGray" || pattern === "mediumGray" || pattern === "lightGray" ? 2 : 1;
      const offsets: readonly (readonly [number, number])[] =
        pattern === "darkGray"
          ? [
              [0, 0],
              [2, 0],
              [0, 2],
            ]
          : pattern === "mediumGray" || pattern === "gray125"
            ? [
                [0, 0],
                [2, 2],
              ]
            : [[0, 0]];
      const cellCount = Math.ceil(rect.width / step) * Math.ceil(rect.height / step);
      if (cellCount > 4_000) {
        // Large pattern fills render as equivalent uniform shade without giant PDF streams.
        const density =
          pattern === "darkGray"
            ? 0.75
            : pattern === "mediumGray"
              ? 0.5
              : pattern === "lightGray"
                ? 0.25
                : pattern === "gray125"
                  ? 0.125
                  : 0.0625;
        pdfPage.fillRect(pdfRect.x, pdfRect.y, pdfRect.width, pdfRect.height, color, density);
        return;
      }
      for (let py = rect.y; py < rect.y + rect.height; py += step) {
        for (let px = rect.x; px < rect.x + rect.width; px += step) {
          for (const [ox, oy] of offsets) {
            const box = coords.rect(px + ox, py + oy, blockSize, blockSize);
            pdfPage.fillRect(box.x, box.y, box.width, box.height, color, opacity);
          }
        }
      }
      return;
    }

    const lines: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    const step = 8;
    const offsets = light ? [4] : [2, 6];
    if (
      pattern === "darkVertical" ||
      pattern === "lightVertical" ||
      pattern === "darkGrid" ||
      pattern === "lightGrid"
    ) {
      for (let px = rect.x; px < rect.x + rect.width; px += step) {
        for (const ox of offsets) {
          const x = coords.x(px + ox);
          lines.push({ x1: x, y1: pdfRect.y, x2: x, y2: pdfRect.y + pdfRect.height });
        }
      }
    }
    if (
      pattern === "darkHorizontal" ||
      pattern === "lightHorizontal" ||
      pattern === "darkGrid" ||
      pattern === "lightGrid"
    ) {
      for (let py = rect.y; py < rect.y + rect.height; py += step) {
        for (const oy of offsets) {
          const y = coords.y(py + oy);
          lines.push({ x1: pdfRect.x, y1: y, x2: pdfRect.x + pdfRect.width, y2: y });
        }
      }
    }
    if (
      pattern === "darkDown" ||
      pattern === "lightDown" ||
      pattern === "darkTrellis" ||
      pattern === "lightTrellis"
    ) {
      const span = rect.width + rect.height;
      for (let d = -rect.height; d < span; d += step) {
        lines.push({
          x1: coords.x(rect.x + d),
          y1: coords.y(rect.y),
          x2: coords.x(rect.x + d + rect.height),
          y2: coords.y(rect.y + rect.height),
        });
      }
    }
    if (
      pattern === "darkUp" ||
      pattern === "lightUp" ||
      pattern === "darkTrellis" ||
      pattern === "lightTrellis"
    ) {
      const span = rect.width + rect.height;
      for (let d = 0; d < span; d += step) {
        lines.push({
          x1: coords.x(rect.x + d - rect.height),
          y1: coords.y(rect.y + rect.height),
          x2: coords.x(rect.x + d),
          y2: coords.y(rect.y),
        });
      }
    }
    pdfPage.strokeLines(lines, strokeOpt);
  } finally {
    pdfPage.restoreState();
  }
}

function drawCellFill(
  pdfPage: VectorPdfPage,
  coords: ReturnType<typeof createCoordinateHelpers>,
  rect: Rect,
  style: Readonly<CellStyle> | undefined,
  blackAndWhite: boolean,
): void {
  if (!style) return;
  if (style.fillGradient) {
    const gradient = style.fillGradient;
    if (gradient.type === "linear") {
      const strips = 16;
      const pdfRect = coords.rect(rect.x, rect.y, rect.width, rect.height);
      pdfPage.saveState();
      try {
        pdfPage.clipRect(pdfRect.x, pdfRect.y, pdfRect.width, pdfRect.height);
        const rad = (gradient.angle * Math.PI) / 180;
        const horizontalDominant = Math.abs(Math.cos(rad)) >= Math.abs(Math.sin(rad));
        const forward = horizontalDominant ? Math.cos(rad) >= 0 : Math.sin(rad) >= 0;
        for (let i = 0; i < strips; i += 1) {
          const t = (i + 0.5) / strips;
          const color = resolveColor(
            sampleGradientColor(gradient.stops, forward ? t : 1 - t),
            blackAndWhite,
          );
          if (horizontalDominant) {
            const x = rect.x + (rect.width * i) / strips;
            const w = rect.width / strips + 0.3;
            const box = coords.rect(x, rect.y, w, rect.height);
            pdfPage.fillRect(box.x, box.y, box.width, box.height, color);
          } else {
            const y = rect.y + (rect.height * i) / strips;
            const h = rect.height / strips + 0.3;
            const box = coords.rect(rect.x, y, rect.width, h);
            pdfPage.fillRect(box.x, box.y, box.width, box.height, color);
          }
        }
      } finally {
        pdfPage.restoreState();
      }
    } else {
      const outer = resolveColor(gradient.stops.at(-1)?.color ?? "#ffffff", blackAndWhite);
      const inner = resolveColor(gradient.stops[0]?.color ?? "#ffffff", blackAndWhite);
      const outerBox = coords.rect(rect.x, rect.y, rect.width, rect.height);
      pdfPage.fillRect(outerBox.x, outerBox.y, outerBox.width, outerBox.height, outer);
      const left = rect.x + rect.width * gradient.left;
      const right = rect.x + rect.width * gradient.right;
      const top = rect.y + rect.height * gradient.top;
      const bottom = rect.y + rect.height * gradient.bottom;
      if (right > left && bottom > top) {
        const innerBox = coords.rect(left, top, right - left, bottom - top);
        pdfPage.fillRect(innerBox.x, innerBox.y, innerBox.width, innerBox.height, inner);
      }
    }
    return;
  }

  if (style.fillColor) {
    const box = coords.rect(rect.x, rect.y, rect.width, rect.height);
    pdfPage.fillRect(
      box.x,
      box.y,
      box.width,
      box.height,
      resolveColor(style.fillColor, blackAndWhite),
    );
  }
  if (style.fillPattern) {
    drawPatternFill(
      pdfPage,
      coords,
      rect,
      style.fillPattern,
      resolveColor(style.fillPatternColor ?? "#000000", blackAndWhite),
    );
  }
}

function drawConditionalDataBar(
  pdfPage: VectorPdfPage,
  coords: ReturnType<typeof createCoordinateHelpers>,
  cell: CanvasCell,
  blackAndWhite: boolean,
): void {
  const visual = cell.content.conditionalFormatVisual?.dataBar;
  if (!visual) return;
  const rect = cell.rect;
  const inset = 2;
  const width = Math.max(0, rect.width - inset * 2);
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  const start = clamp01(visual.start) * width + rect.x + inset;
  const end = clamp01(visual.end) * width + rect.x + inset;
  const axis = clamp01(visual.axis) * width + rect.x + inset;
  const x = Math.min(start, end);
  const barWidth = Math.abs(end - start);
  const y = rect.y + 3;
  const height = Math.max(0, rect.height - 6);
  if (barWidth > 0 && height > 0) {
    const negative =
      visual.negative ??
      (visual.direction === "rightToLeft"
        ? Math.max(start, end) > axis
        : Math.min(start, end) < axis);
    const baseColor = resolveColor(
      negative ? (visual.negativeColor ?? visual.color) : visual.color,
      blackAndWhite,
    );
    const barBox = coords.rect(x, y, barWidth, height);
    if (visual.gradient) {
      const solidAtRight =
        visual.axisPosition === "none"
          ? visual.direction === "rightToLeft"
          : negative !== (visual.direction === "rightToLeft");
      const strips = 10;
      pdfPage.saveState();
      try {
        pdfPage.clipRect(barBox.x, barBox.y, barBox.width, barBox.height);
        for (let i = 0; i < strips; i += 1) {
          const t = (i + 0.5) / strips;
          const opacity = solidAtRight ? 0.4 + 0.6 * t : 1 - 0.6 * t;
          pdfPage.fillRect(
            barBox.x + (barBox.width * i) / strips,
            barBox.y,
            barBox.width / strips + 0.3,
            barBox.height,
            baseColor,
            opacity,
          );
        }
      } finally {
        pdfPage.restoreState();
      }
    } else {
      pdfPage.fillRect(barBox.x, barBox.y, barBox.width, barBox.height, baseColor);
    }
    if (visual.borderColor) {
      const borderColor = resolveColor(
        negative ? (visual.negativeBorderColor ?? visual.borderColor) : visual.borderColor,
        blackAndWhite,
      );
      const strokeInset = Math.min(0.5, barWidth / 2, height / 2);
      const strokeBox = coords.rect(
        x + strokeInset,
        y + strokeInset,
        Math.max(0, barWidth - strokeInset * 2),
        Math.max(0, height - strokeInset * 2),
      );
      pdfPage.strokeRect(strokeBox.x, strokeBox.y, strokeBox.width, strokeBox.height, {
        color: borderColor,
        lineWidth: coords.w(1),
      });
    }
  }
  if (
    visual.axisVisible !== false &&
    visual.axisPosition !== "none" &&
    axis > rect.x + inset &&
    axis < rect.x + rect.width - inset
  ) {
    const axisColor = resolveColor(visual.axisColor ?? "#000000", blackAndWhite);
    pdfPage.strokeLine(coords.x(axis), coords.y(y), coords.x(axis), coords.y(y + height), {
      color: axisColor,
      lineWidth: coords.w(1),
      dashArray: [coords.w(1), coords.w(1)],
    });
  }
}

function drawGridLinesVector(
  pdfPage: VectorPdfPage,
  coords: ReturnType<typeof createCoordinateHelpers>,
  cells: readonly Pick<CanvasCell, "rect" | "style">[],
  color: string,
  printScale: number,
): void {
  if (cells.length === 0) return;
  const edgeKey = (coordinate: number) => Math.round(coordinate * 1_000_000);
  const addMask = (
    masks: Map<number, Array<[number, number]>>,
    edge: number,
    start: number,
    end: number,
  ) => {
    const key = edgeKey(edge);
    const list = masks.get(key);
    if (list) list.push([start, end]);
    else masks.set(key, [[start, end]]);
  };
  const mergeMasks = (masks: Map<number, Array<[number, number]>>) => {
    for (const [edge, intervals] of masks) {
      intervals.sort((a, b) => a[0] - b[0]);
      const merged: Array<[number, number]> = [];
      for (const interval of intervals) {
        const previous = merged.at(-1);
        if (previous && interval[0] <= previous[1] + 0.000001) {
          previous[1] = Math.max(previous[1], interval[1]);
        } else {
          merged.push([...interval]);
        }
      }
      masks.set(edge, merged);
    }
  };
  const hasCellFill = (style: Pick<CanvasCell, "style">["style"]) =>
    Boolean(style?.fillColor || style?.fillPattern || style?.fillGradient);

  const lineWidthPt = 0.5;
  const halfLinePx = lineWidthPt / (printScale * PX_TO_PT) / 2;

  const leftEdges = new Map<number, Array<[number, number]>>();
  const topEdges = new Map<number, Array<[number, number]>>();
  const filledCells = new Set<Pick<CanvasCell, "rect" | "style">>();
  for (const cell of cells) {
    if (!hasCellFill(cell.style)) continue;
    filledCells.add(cell);
    const { x, y, width, height } = cell.rect;
    addMask(leftEdges, x, y, y + height);
    addMask(topEdges, y, x, x + width);
  }

  const segments: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  if (filledCells.size === 0) {
    for (const cell of cells) {
      const { x, y, width, height } = cell.rect;
      const right = x + width;
      const bottom = y + height;
      const lineY = coords.y(bottom - halfLinePx);
      segments.push({ x1: coords.x(x), y1: lineY, x2: coords.x(right), y2: lineY });
      const lineX = coords.x(right - halfLinePx);
      segments.push({ x1: lineX, y1: coords.y(y), x2: lineX, y2: coords.y(bottom) });
    }
    pdfPage.strokeLines(segments, { color, lineWidth: lineWidthPt });
    return;
  }

  mergeMasks(leftEdges);
  mergeMasks(topEdges);
  for (const cell of cells) {
    if (filledCells.has(cell)) continue;
    const { x, y, width, height } = cell.rect;
    const right = x + width;
    const bottom = y + height;
    const lineY = coords.y(bottom - halfLinePx);
    const bottomMasks = topEdges.get(edgeKey(bottom));
    if (!bottomMasks) {
      segments.push({ x1: coords.x(x), y1: lineY, x2: coords.x(right), y2: lineY });
    } else {
      let cursor = x;
      for (const [maskStart, maskEnd] of bottomMasks) {
        if (maskEnd <= cursor) continue;
        if (maskStart >= right) break;
        if (maskStart > cursor) {
          segments.push({
            x1: coords.x(cursor),
            y1: lineY,
            x2: coords.x(Math.min(maskStart, right)),
            y2: lineY,
          });
        }
        cursor = Math.max(cursor, maskEnd);
        if (cursor >= right) break;
      }
      if (cursor < right) {
        segments.push({ x1: coords.x(cursor), y1: lineY, x2: coords.x(right), y2: lineY });
      }
    }

    const lineX = coords.x(right - halfLinePx);
    const rightMasks = leftEdges.get(edgeKey(right));
    if (!rightMasks) {
      segments.push({ x1: lineX, y1: coords.y(y), x2: lineX, y2: coords.y(bottom) });
    } else {
      let cursor = y;
      for (const [maskStart, maskEnd] of rightMasks) {
        if (maskEnd <= cursor) continue;
        if (maskStart >= bottom) break;
        if (maskStart > cursor) {
          segments.push({
            x1: lineX,
            y1: coords.y(cursor),
            x2: lineX,
            y2: coords.y(Math.min(maskStart, bottom)),
          });
        }
        cursor = Math.max(cursor, maskEnd);
        if (cursor >= bottom) break;
      }
      if (cursor < bottom) {
        segments.push({ x1: lineX, y1: coords.y(cursor), x2: lineX, y2: coords.y(bottom) });
      }
    }
  }
  pdfPage.strokeLines(segments, { color, lineWidth: lineWidthPt });
}

function drawSparklineVector(
  pdfPage: VectorPdfPage,
  coords: ReturnType<typeof createCoordinateHelpers>,
  cell: CanvasCell,
  blackAndWhite: boolean,
): void {
  const spark = cell.content.sparkline;
  if (!spark || !spark.scale) return;
  const rect = cell.contentRect;
  const { definition: sparkline, values, scale, dates } = spark;
  const numbers = values.filter((v): v is number => v !== null);
  if (!numbers.length || rect.width < 4 || rect.height < 4) return;

  const dataMin = Math.min(...numbers);
  const dataMax = Math.max(...numbers);
  const first = values.findIndex((v) => v !== null);
  let last = values.length - 1;
  while (last >= 0 && values[last] === null) last -= 1;

  const pointColor = (value: number, index: number): string | undefined => {
    if (sparkline.highPoint?.show && value === dataMax) return sparkline.highPoint.color;
    if (sparkline.lowPoint?.show && value === dataMin) return sparkline.lowPoint.color;
    if (sparkline.firstPoint?.show && index === first) return sparkline.firstPoint.color;
    if (sparkline.lastPoint?.show && index === last) return sparkline.lastPoint.color;
    if (value < 0 && sparkline.negativePoints !== false) return sparkline.negativeColor;
    return undefined;
  };
  const explicitPoint = (value: number, index: number): boolean =>
    Boolean(
      (sparkline.highPoint?.show && value === dataMax) ||
      (sparkline.lowPoint?.show && value === dataMin) ||
      (sparkline.firstPoint?.show && index === first) ||
      (sparkline.lastPoint?.show && index === last) ||
      (sparkline.negativePoints === true && value < 0),
    );

  const left = rect.x + 3;
  const top = rect.y + 3;
  const width = rect.width - 6;
  const height = rect.height - 6;
  const { min, max } = scale;
  const dateSlot = dates?.length ? width / (dates[dates.length - 1]! - dates[0]! + 1) : undefined;
  const pointX = (index: number) => {
    const offset =
      dateSlot !== undefined && dates
        ? (dates[index]! - dates[0]! + 0.5) * dateSlot
        : values.length === 1
          ? width / 2
          : (width * index) / (values.length - 1);
    return left + (sparkline.rightToLeft ? width - offset : offset);
  };
  const y = (value: number) =>
    max === min
      ? value === min
        ? top + height / 2
        : value > max
          ? rect.y - 4
          : rect.y + rect.height + 4
      : top + height - ((value - min) / (max - min)) * height;
  const zero =
    sparkline.type === "winLoss" ? top + height / 2 : Math.max(top, Math.min(top + height, y(0)));

  const clipBox = coords.rect(rect.x, rect.y, rect.width, rect.height);
  pdfPage.saveState();
  try {
    pdfPage.clipRect(clipBox.x, clipBox.y, clipBox.width, clipBox.height);
    if (
      sparkline.type !== "winLoss" &&
      (sparkline.minAxis?.type === "custom" || sparkline.maxAxis?.type === "custom")
    ) {
      const inner = coords.rect(left, top, width, height);
      pdfPage.clipRect(inner.x, inner.y, inner.width, inner.height);
    }
    if (sparkline.axis && min <= 0 && max >= 0) {
      pdfPage.strokeLine(coords.x(left), coords.y(zero), coords.x(left + width), coords.y(zero), {
        color: resolveColor("#a3a3a3", blackAndWhite),
        lineWidth: coords.w(0.5),
      });
    }
    if (sparkline.type === "line") {
      let currentPoly: Array<{ x: number; y: number }> = [];
      const flushPoly = () => {
        if (currentPoly.length >= 2) {
          pdfPage.strokePolyline(currentPoly, {
            color: resolveColor(sparkline.color, blackAndWhite),
            lineWidth: coords.w(1.5),
          });
        }
        currentPoly = [];
      };
      values.forEach((value, index) => {
        if (value === null) {
          if (sparkline.empty !== "connect") flushPoly();
          return;
        }
        currentPoly.push({ x: coords.x(pointX(index)), y: coords.y(y(value)) });
      });
      flushPoly();
      values.forEach((value, index) => {
        if (
          value === null ||
          !(sparkline.markers || values.length === 1 || explicitPoint(value, index))
        ) {
          return;
        }
        const markerColor = resolveColor(
          pointColor(value, index) ?? sparkline.markerColor ?? sparkline.color,
          blackAndWhite,
        );
        pdfPage.fillCircle(coords.x(pointX(index)), coords.y(y(value)), coords.w(2), markerColor);
      });
    } else {
      const slot = dateSlot ?? width / Math.max(1, values.length);
      const barWidth = Math.max(0.5, slot * (dateSlot !== undefined ? 0.75 : 0.72));
      values.forEach((value, index) => {
        if (value === null || value === 0) return;
        const barColor = resolveColor(pointColor(value, index) ?? sparkline.color, blackAndWhite);
        const base = zero;
        const end = sparkline.type === "winLoss" ? (value > 0 ? top : top + height) : y(value);
        const bx =
          dateSlot !== undefined
            ? pointX(index) - barWidth / 2
            : left +
              slot * (sparkline.rightToLeft ? values.length - 1 - index : index) +
              (slot - barWidth) / 2;
        const box = coords.rect(
          bx,
          Math.min(base, end),
          barWidth,
          Math.max(1, Math.abs(base - end)),
        );
        pdfPage.fillRect(box.x, box.y, box.width, box.height, barColor);
      });
    }
  } finally {
    pdfPage.restoreState();
  }
}

function drawCellTextVector(
  pdfPage: VectorPdfPage,
  coords: ReturnType<typeof createCoordinateHelpers>,
  cell: CanvasCell,
  measurer: TextMeasurer,
  blackAndWhite: boolean,
): void {
  const layout = cell.content.textLayout;
  if (!layout) return;
  const style = cell.content.style;
  const textColor = resolveColor(style?.textColor ?? "#202124", blackAndWhite);
  const originX = cell.contentRect.x + layout.x + layout.rotationX;
  const originY = cell.contentRect.y + layout.y + layout.rotationY;
  const scriptOffset =
    style?.fontScript === "superscript"
      ? -layout.font.size * 0.35
      : style?.fontScript === "subscript"
        ? layout.font.size * 0.2
        : 0;

  const angleRad = (layout.angle * Math.PI) / 180;
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const rotatePoint = (lx: number, ly: number) => ({
    x: originX + lx * cosA - (ly + scriptOffset) * sinA,
    y: originY + lx * sinA + (ly + scriptOffset) * cosA,
  });

  const measureInPt = (
    text: string,
    fontSpec: { family: string; size: number; weight: 400 | 700; italic: boolean },
  ) => coords.w(measurer.measure(text, fontSpec));

  const fallbackMetrics = measurer.measureMetrics?.("Mg", layout.font);
  const defaultAscent =
    fallbackMetrics && Number.isFinite(fallbackMetrics.ascent) && fallbackMetrics.ascent > 0
      ? fallbackMetrics.ascent
      : layout.font.size * 0.8;
  const defaultDescent =
    fallbackMetrics && Number.isFinite(fallbackMetrics.descent) && fallbackMetrics.descent >= 0
      ? fallbackMetrics.descent
      : layout.font.size * 0.2;

  const drawTextRun = (
    text: string,
    lx: number,
    ly: number,
    fontSpec: AutoRowHeightFont,
    align: "left" | "center" | "right",
    measuredWidthPx?: number,
  ) => {
    const pt = rotatePoint(lx, ly);
    pdfPage.drawText({
      text,
      x: coords.x(pt.x),
      y: coords.y(pt.y),
      fontSize: coords.w(fontSpec.size),
      color: textColor,
      bold: fontSpec.weight >= 700,
      italic: fontSpec.italic,
      align,
      angleDeg: layout.angle,
      ...(measuredWidthPx !== undefined ? { measuredWidthPt: coords.w(measuredWidthPx) } : {}),
      measureRunPt: (runText, f) =>
        measureInPt(runText, {
          family: fontSpec.family,
          size: fontSpec.size,
          weight: f.bold ? 700 : 400,
          italic: f.italic,
        }),
    });
  };

  for (const line of layout.lines) {
    const ascent = line.segments?.length ? (line.ascent ?? defaultAscent) : defaultAscent;
    const descent = line.segments?.length ? (line.descent ?? defaultDescent) : defaultDescent;
    const lineHeight = line.segments?.length
      ? (line.height ?? layout.lineHeight)
      : layout.lineHeight;
    const baseY = line.y + (lineHeight - ascent - descent) / 2 + ascent;

    if (line.segments?.length && !layout.canvasBidiRequired) {
      if (line.segments.length === 1 && line.align !== "justify") {
        const seg = line.segments[0]!;
        const x =
          line.align === "center"
            ? line.x + line.width / 2
            : line.align === "right"
              ? line.x + line.width
              : line.x;
        drawTextRun(line.text, x, baseY, seg.font, line.align, seg.width);
      } else if (line.align !== "justify") {
        const totalWidth = line.textWidth ?? line.segments.reduce((sum, seg) => sum + seg.width, 0);
        let cursorX =
          line.align === "right"
            ? line.x + line.width - totalWidth
            : line.align === "center"
              ? line.x + (line.width - totalWidth) / 2
              : line.x;
        for (const seg of line.segments) {
          drawTextRun(seg.text, cursorX, baseY, seg.font, "left", seg.width);
          cursorX += seg.width;
        }
      } else {
        const segFont = line.segments[0]!.font;
        const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(
          line.text,
        );
        const parts = cjk ? Array.from(line.text) : line.text.split(/(\s+)/u);
        const gaps = cjk ? parts.length - 1 : parts.filter((p) => /^\s+$/u.test(p)).length;
        const naturalWidth = measurer.measure(line.text, segFont);
        const gap = gaps > 0 ? Math.max(0, (line.width - naturalWidth) / gaps) : 0;
        let cursorX = line.x;
        for (const part of parts) {
          const pw = measurer.measure(part, segFont);
          drawTextRun(part, cursorX, baseY, segFont, "left", pw);
          cursorX += pw + (cjk || /^\s+$/u.test(part) ? gap : 0);
        }
      }
    } else if (line.align === "justify") {
      const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(
        line.text,
      );
      const parts = cjk ? Array.from(line.text) : line.text.split(/(\s+)/u);
      const gaps = cjk ? parts.length - 1 : parts.filter((p) => /^\s+$/u.test(p)).length;
      if (gaps < 1) {
        drawTextRun(line.text, line.x, baseY, layout.font, "left");
      } else {
        const naturalWidth = measurer.measure(line.text, layout.font);
        const gap = Math.max(0, (line.width - naturalWidth) / gaps);
        let cursorX = line.x;
        for (const part of parts) {
          const pw = measurer.measure(part, layout.font);
          drawTextRun(part, cursorX, baseY, layout.font, "left", pw);
          cursorX += pw + (cjk || /^\s+$/u.test(part) ? gap : 0);
        }
      }
    } else {
      const widthPx = line.textWidth ?? measurer.measure(line.text, layout.font);
      const x =
        line.align === "center"
          ? line.x + line.width / 2
          : line.align === "right"
            ? line.x + line.width
            : line.x;
      drawTextRun(line.text, x, baseY, layout.font, line.align, widthPx);
    }

    if (style?.underline || style?.strikethrough) {
      const thicknessPx = Math.max(1, layout.font.size / 16);
      const naturalWidth = line.textWidth ?? measurer.measure(line.text, layout.font);
      const decWidth = line.align === "justify" ? Math.max(naturalWidth, line.width) : naturalWidth;
      const decX =
        line.align === "right"
          ? line.x + line.width - decWidth
          : line.align === "center"
            ? line.x + (line.width - decWidth) / 2
            : line.x;
      const strokeLine = (ly: number) => {
        const p1 = rotatePoint(decX, ly);
        const p2 = rotatePoint(decX + decWidth, ly);
        pdfPage.strokeLine(coords.x(p1.x), coords.y(p1.y), coords.x(p2.x), coords.y(p2.y), {
          color: textColor,
          lineWidth: coords.w(thicknessPx),
        });
      };
      if (style.underline) {
        const accounting =
          style.underline === "singleAccounting" || style.underline === "doubleAccounting";
        const double = style.underline === "double" || style.underline === "doubleAccounting";
        const uy = baseY + (accounting ? layout.font.size * 0.18 : 1);
        strokeLine(uy);
        if (double) strokeLine(uy + thicknessPx + 1);
      }
      if (style.strikethrough) {
        strokeLine(baseY - layout.font.size * 0.32);
      }
    }
  }
}

function drawHeaderFooterVector(
  pdfPage: VectorPdfPage,
  coords: ReturnType<typeof createCoordinateHelpers>,
  document: PrintPreviewDocument,
  page: PrintPreviewPage,
  measurer: TextMeasurer,
  blackAndWhite: boolean,
  now: Date,
): void {
  const options = getSheetHeaderFooterOptions(document.setup);
  const number = page.pageNumber;
  const variant = getPageHeaderFooterVariant(options, number);
  const paper = document.pagination.paperSize;
  const scale = document.pagination.printScale;
  const aligned = options.alignWithMargins;
  const left = aligned ? (document.setup.margins.left * PX_PER_MM) / scale : 0;
  const right = aligned
    ? paper.width - (document.setup.margins.right * PX_PER_MM) / scale
    : paper.width;
  const headerY = Math.max(8 / scale, (document.setup.margins.header * PX_PER_MM) / scale);
  const footerY =
    paper.height - Math.max(8 / scale, (document.setup.margins.footer * PX_PER_MM) / scale);
  const positions = { left, center: paper.width / 2, right };

  const actualPageNumber = (document.setup.firstPageNumber ?? 1) + number - 1;
  const hfScale = options.scaleWithDocument ? scale : 1;
  const runFont = (run: HeaderFooterRun): AutoRowHeightFont => ({
    family: run.format.fontFamily,
    size: (run.format.fontSize * 96) / 72 / hfScale,
    weight: run.format.bold ? 700 : 400,
    italic: run.format.italic,
  });

  const sameRunFormat = (a: HeaderFooterRun["format"], b: HeaderFooterRun["format"]) =>
    a.fontFamily === b.fontFamily &&
    a.fontSize === b.fontSize &&
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strikethrough === b.strikethrough &&
    a.fontScript === b.fontScript &&
    a.color === b.color;

  const mergeAdjacentRuns = (runs: readonly HeaderFooterRun[]): HeaderFooterRun[] => {
    const merged: HeaderFooterRun[] = [];
    for (const run of runs) {
      if (!run.text) continue;
      const prev = merged.at(-1);
      if (prev && sameRunFormat(prev.format, run.format)) {
        prev.text += run.text;
      } else {
        merged.push({ text: run.text, format: { ...run.format } });
      }
    }
    return merged;
  };

  const drawPart = (text: string, align: HeaderFooterPart, x: number, y: number) => {
    if (!text) return;
    const rawLines = text.split("\n");
    const lines = rawLines.map((line) =>
      mergeAdjacentRuns(
        previewHeaderFooterRuns(line, {
          pageNumber: actualPageNumber,
          pageCount: document.pages.length,
          sheetName: document.sheetName,
          fileName: document.fileName,
          now,
          locale: document.locale,
        }),
      ),
    );
    const lineHeight = Math.max(
      ...lines.flat().map((run) => (run.format.fontSize * 96) / 72 / hfScale),
      12 / hfScale,
    );
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const lineRuns = lines[lineIndex] ?? [];
      const lineWidth = lineRuns.reduce(
        (total, run) => total + measurer.measure(run.text, runFont(run)),
        0,
      );
      let cursor = align === "left" ? x : align === "right" ? x - lineWidth : x - lineWidth / 2;
      const baselineY = y + lineIndex * lineHeight;
      for (const run of lineRuns) {
        const font = runFont(run);
        const runWidth = measurer.measure(run.text, font);
        const color = resolveColor(`#${run.format.color}`, blackAndWhite);
        const scriptOffset =
          run.format.fontScript === "superscript"
            ? -font.size * 0.35
            : run.format.fontScript === "subscript"
              ? font.size * 0.2
              : 0;
        const drawY = baselineY + scriptOffset;
        pdfPage.drawText({
          text: run.text,
          x: coords.x(cursor),
          y: coords.y(drawY),
          fontSize: coords.w(font.size),
          color,
          bold: run.format.bold,
          italic: run.format.italic,
          align: "left",
          measuredWidthPt: coords.w(runWidth),
          measureRunPt: (segment, f) =>
            coords.w(
              measurer.measure(segment, {
                family: font.family,
                size: font.size,
                weight: f.bold ? 700 : 400,
                italic: f.italic,
              }),
            ),
        });
        if (run.format.underline || run.format.strikethrough) {
          const thickness = Math.max(1, font.size / 16);
          if (run.format.underline) {
            const uy = drawY + 1;
            pdfPage.strokeLine(
              coords.x(cursor),
              coords.y(uy),
              coords.x(cursor + runWidth),
              coords.y(uy),
              {
                color,
                lineWidth: coords.w(thickness),
              },
            );
            if (run.format.underline === "double") {
              const uy2 = uy + thickness + 1;
              pdfPage.strokeLine(
                coords.x(cursor),
                coords.y(uy2),
                coords.x(cursor + runWidth),
                coords.y(uy2),
                { color, lineWidth: coords.w(thickness) },
              );
            }
          }
          if (run.format.strikethrough) {
            const sy = drawY - font.size * 0.32;
            pdfPage.strokeLine(
              coords.x(cursor),
              coords.y(sy),
              coords.x(cursor + runWidth),
              coords.y(sy),
              {
                color,
                lineWidth: coords.w(thickness),
              },
            );
          }
        }
        cursor += runWidth;
      }
    }
  };

  for (const section of HEADER_FOOTER_SECTIONS) {
    const parts = getHeaderFooterParts(document.setup, options, variant, section);
    const y = section === "header" ? headerY : footerY;
    for (const part of HEADER_FOOTER_PARTS) {
      drawPart(parts[part], part, positions[part], y);
    }
  }
}

function drawPrintHeadingsVector(
  pdfPage: VectorPdfPage,
  coords: ReturnType<typeof createCoordinateHelpers>,
  document: PrintPreviewDocument,
  page: PrintPreviewPage,
  originX: number,
  originY: number,
  titleWidth: number,
  titleHeight: number,
  blackAndWhite: boolean,
): void {
  if (!document.setup.printOptions?.headings) return;
  const scale = document.pagination.printScale;
  const fontSize = 8 / scale;
  const color = resolveColor("#444444", blackAndWhite);

  const columnBlocks = [
    ...(page.titleColumns ? [{ range: page.titleColumns, offset: 0 }] : []),
    { range: page.column, offset: titleWidth },
  ];
  for (const block of columnBlocks) {
    for (let column = block.range.start; column <= block.range.end; column += 1) {
      const width = document.geometry.getColumnWidth(column);
      if (width <= 0) continue;
      const left =
        document.geometry.getColumnOffset(column) -
        document.geometry.getColumnOffset(block.range.start);
      pdfPage.drawText({
        text: columnLabel(column),
        x: coords.x(originX + block.offset + left + width / 2),
        y: coords.y(originY - 2 / scale),
        fontSize: coords.w(fontSize),
        color,
        align: "center",
      });
    }
  }

  const rowBlocks = [
    ...(page.titleRows ? [{ range: page.titleRows, offset: 0 }] : []),
    { range: page.row, offset: titleHeight },
  ];
  for (const block of rowBlocks) {
    for (let row = block.range.start; row <= block.range.end; row += 1) {
      const visible = document.rows.getVisibleRow(row);
      if (!visible) continue;
      const centerY =
        originY +
        block.offset +
        visible.offset -
        (document.rows.getBoundaryOffset(block.range.start) ?? 0) +
        visible.height / 2 +
        fontSize * 0.32;
      pdfPage.drawText({
        text: String(row + 1),
        x: coords.x(originX - 2 / scale),
        y: coords.y(centerY),
        fontSize: coords.w(fontSize),
        color,
        align: "right",
      });
    }
  }
}

function drawNoteBoxesVector(
  pdfPage: VectorPdfPage,
  coords: ReturnType<typeof createCoordinateHelpers>,
  document: PrintPreviewDocument,
  viewport: { x: number; y: number; width: number; height: number },
  originX: number,
  originY: number,
  fragX: number,
  fragY: number,
  measurer: TextMeasurer,
  blackAndWhite: boolean,
): void {
  const shiftX = originX + fragX - viewport.x;
  const shiftY = originY + fragY - viewport.y;
  for (const box of document.noteBoxes) {
    const left = Math.min(box.x, box.origin.x);
    const top = Math.min(box.y, box.origin.y);
    const right = Math.max(box.x + box.width, box.origin.x);
    const bottom = Math.max(box.y + box.height, box.origin.y);
    if (
      right < viewport.x ||
      bottom < viewport.y ||
      left > viewport.x + viewport.width ||
      top > viewport.y + viewport.height
    ) {
      continue;
    }

    const strokeColor = resolveColor("#20242c", blackAndWhite);
    const fillColor = resolveColor("#ffffe1", blackAndWhite);
    const leaderEndX = box.x + (box.x + box.width / 2 < box.origin.x ? box.width : 0);
    const leaderEndY = box.y + Math.min(10, box.height / 2);
    pdfPage.strokeLine(
      coords.x(shiftX + box.origin.x),
      coords.y(shiftY + box.origin.y),
      coords.x(shiftX + leaderEndX),
      coords.y(shiftY + leaderEndY),
      { color: strokeColor, lineWidth: coords.w(1) },
    );

    const rectPdf = coords.rect(shiftX + box.x, shiftY + box.y, box.width, box.height);
    pdfPage.fillRect(rectPdf.x, rectPdf.y, rectPdf.width, rectPdf.height, fillColor);
    const strokeRectPdf = coords.rect(
      shiftX + box.x + 0.5,
      shiftY + box.y + 0.5,
      Math.max(0, box.width - 1),
      Math.max(0, box.height - 1),
    );
    pdfPage.strokeRect(
      strokeRectPdf.x,
      strokeRectPdf.y,
      strokeRectPdf.width,
      strokeRectPdf.height,
      {
        color: strokeColor,
        lineWidth: coords.w(1),
      },
    );

    const clipPdf = coords.rect(
      shiftX + box.x + 3,
      shiftY + box.y + 2,
      Math.max(0, box.width - 6),
      Math.max(0, box.height - 4),
    );
    pdfPage.saveState();
    try {
      pdfPage.clipRect(clipPdf.x, clipPdf.y, clipPdf.width, clipPdf.height);
      let y = box.y + 2;
      for (const [text, weight] of [
        [`${box.author}:`, 700],
        [box.text, 400],
      ] as const) {
        const font: AutoRowHeightFont = {
          family: PRINT_NOTE_BOX_FONT,
          size: 12,
          weight,
          italic: false,
        };
        const lines = splitCellTextLines(text, box.width - 6, font, measurer, true);
        for (const line of lines) {
          if (y >= box.y + box.height - 2) break;
          pdfPage.drawText({
            text: line.text,
            x: coords.x(shiftX + box.x + 3),
            y: coords.y(shiftY + y + 12 * 0.8),
            fontSize: coords.w(12),
            color: strokeColor,
            bold: weight === 700,
            align: "left",
          });
          y += 16;
        }
        if (y >= box.y + box.height - 2) break;
      }
    } finally {
      pdfPage.restoreState();
    }
  }
}

function drawTextWatermarkVector(
  pdfPage: VectorPdfPage,
  coords: ReturnType<typeof createCoordinateHelpers>,
  document: PrintPreviewDocument,
  measurer: TextMeasurer,
  blackAndWhite: boolean,
): void {
  const watermark = document.sheet.pageDecoration?.watermark;
  if (!watermark || !watermark.text) return;
  const paper = document.pagination.paperSize;
  const fontScale = 1 / document.pagination.printScale;
  const fontSize = Math.max(8, watermark.fontSize) * fontScale;
  const font: AutoRowHeightFont = {
    family: watermark.fontFamily ?? "sans-serif",
    size: fontSize,
    weight: 400,
    italic: false,
  };
  const metrics = measurer.measureMetrics?.(watermark.text, font);
  const textWidth = metrics?.width ?? measurer.measure(watermark.text, font);
  const textHeight = metrics ? Math.max(fontSize, metrics.ascent + metrics.descent) : fontSize;
  const diagonal = Math.hypot(textWidth, textHeight);
  const step = Math.max(110 * fontScale, diagonal + 36 * fontScale);
  const color = resolveColor(watermark.color, blackAndWhite);

  const paperRect = coords.rect(0, 0, paper.width, paper.height);
  pdfPage.saveState();
  try {
    pdfPage.clipRect(paperRect.x, paperRect.y, paperRect.width, paperRect.height);
    const startX = -step;
    const startY = -step;
    for (let y = startY; y < paper.height + step; y += step) {
      for (let x = startX; x < paper.width + step; x += step) {
        pdfPage.drawText({
          text: watermark.text,
          x: coords.x(x),
          y: coords.y(y + fontSize * 0.3),
          fontSize: coords.w(fontSize),
          color,
          align: "center",
          angleDeg: watermark.angle,
          opacity: watermark.opacity,
          measuredWidthPt: coords.w(textWidth),
        });
      }
    }
  } finally {
    pdfPage.restoreState();
  }
}

function computePageLayoutOffsets(document: PrintPreviewDocument, page: PrintPreviewPage) {
  const printScale = document.pagination.printScale;
  const offset = {
    x: (document.setup.margins.left * PX_PER_MM) / printScale,
    y: (document.setup.margins.top * PX_PER_MM) / printScale,
  };
  const rowSize = (start: number, end: number) =>
    (document.rows.getBoundaryOffset(end + 1) ?? 0) - (document.rows.getBoundaryOffset(start) ?? 0);
  const columnSize = (start: number, end: number) =>
    document.geometry.getColumnOffset(end) +
    document.geometry.getColumnWidth(end) -
    document.geometry.getColumnOffset(start);

  const titleHeight = page.titleRows ? rowSize(page.titleRows.start, page.titleRows.end) : 0;
  const titleWidth = page.titleColumns
    ? columnSize(page.titleColumns.start, page.titleColumns.end)
    : 0;
  const headingWidth = document.setup.printOptions?.headings ? 36 / printScale : 0;
  const headingHeight = document.setup.printOptions?.headings ? 20 / printScale : 0;
  const printedWidth = headingWidth + titleWidth + columnSize(page.column.start, page.column.end);
  const printedHeight = headingHeight + titleHeight + rowSize(page.row.start, page.row.end);
  const centered = document.setup.printOptions;
  const centerOffset = {
    x: centered?.horizontalCentered
      ? Math.max(0, (document.pagination.contentSize.width - printedWidth) / 2)
      : 0,
    y: centered?.verticalCentered
      ? Math.max(0, (document.pagination.contentSize.height - printedHeight) / 2)
      : 0,
  };

  return {
    offset,
    rowSize,
    columnSize,
    titleHeight,
    titleWidth,
    headingWidth,
    headingHeight,
    originX: offset.x + centerOffset.x + headingWidth,
    originY: offset.y + centerOffset.y + headingHeight,
  };
}

function buildFragments(
  document: PrintPreviewDocument,
  page: PrintPreviewPage,
  offsets: ReturnType<typeof computePageLayoutOffsets>,
): FragmentRenderGeometry[] {
  const fragments: Array<{
    rows: { start: number; end: number };
    columns: { start: number; end: number };
    fragX: number;
    fragY: number;
  }> = [];
  if (page.titleRows && page.titleColumns) {
    fragments.push({ rows: page.titleRows, columns: page.titleColumns, fragX: 0, fragY: 0 });
  }
  if (page.titleRows) {
    fragments.push({
      rows: page.titleRows,
      columns: page.column,
      fragX: offsets.titleWidth,
      fragY: 0,
    });
  }
  if (page.titleColumns) {
    fragments.push({
      rows: page.row,
      columns: page.titleColumns,
      fragX: 0,
      fragY: offsets.titleHeight,
    });
  }
  fragments.push({
    rows: page.row,
    columns: page.column,
    fragX: offsets.titleWidth,
    fragY: offsets.titleHeight,
  });

  const mergeResolver = {
    getRangeAt: (address: { row: number; column: number }) =>
      document.sheet.mergedCells.find(
        (range) =>
          address.row >= range.start.row &&
          address.row <= range.end.row &&
          address.column >= range.start.column &&
          address.column <= range.end.column,
      ) ?? null,
  };

  const result: FragmentRenderGeometry[] = [];
  for (const frag of fragments) {
    const viewportSize = {
      width: offsets.columnSize(frag.columns.start, frag.columns.end),
      height: offsets.rowSize(frag.rows.start, frag.rows.end),
    };
    if (viewportSize.width <= 0 || viewportSize.height <= 0) continue;
    const layout = createSheetViewportLayout({
      geometry: document.geometry,
      rows: document.rows,
      viewportSize,
      bodyScrollPosition: {
        x: document.geometry.getColumnOffset(frag.columns.start),
        y: document.rows.getBoundaryOffset(frag.rows.start) ?? 0,
      },
      mergeResolver,
    });
    result.push({ ...frag, viewportSize, layout });
  }
  return result;
}

function fragmentKey(frag: Pick<FragmentRenderGeometry, "fragX" | "fragY">): FragmentOverlayKey {
  return `${frag.fragX}:${frag.fragY}`;
}

function documentNeedsRasterPreparation(document: PrintPreviewDocument): boolean {
  if (getPrintablePictureRoots(document.sheet).length > 0) return true;
  if (getPrintableShapeRoots(document.sheet).length > 0) return true;
  if ((document.equationPrintPass?.entries.length ?? 0) > 0) return true;
  if ((document.chartPrintPass?.entries.length ?? 0) > 0) return true;
  if (document.widgets.length > 0) return true;
  if (document.sheet.pageDecoration?.watermark?.image) return true;
  if (document.sheet.conditionalFormats?.length) return true;
  for (const cell of document.sheet.cells.values()) {
    if (cell.content?.kind === "image") return true;
  }
  return false;
}

function extractTransparentCanvasRgba(canvas: HTMLCanvasElement): PdfImageInput | undefined {
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width <= 0 || canvas.height <= 0) return undefined;
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imageData.data;
  let anyVisible = false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i]! > 0) {
      anyVisible = true;
      break;
    }
  }
  if (!anyVisible) return undefined;
  return {
    kind: "rgba",
    width: canvas.width,
    height: canvas.height,
    data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice(),
  };
}

async function prepareDocumentRasterOverlays(
  documents: readonly PrintPreviewDocument[],
  jobPages: readonly PrintJobPage[],
  options: PrintPdfExportOptions,
): Promise<Map<PrintJobPage, PreparedPageRasterOverlays>> {
  const overlays = new Map<PrintJobPage, PreparedPageRasterOverlays>();
  const canCanvas = typeof globalThis.document?.createElement === "function";
  if (!canCanvas) return overlays;

  const docsNeedingRaster = new Set<PrintPreviewDocument>();
  for (const jobPage of jobPages) {
    if (documentNeedsRasterPreparation(jobPage.document)) {
      docsNeedingRaster.add(jobPage.document);
    }
  }
  if (docsNeedingRaster.size === 0) return overlays;

  const testCanvas = globalThis.document.createElement("canvas");
  const has2d = Boolean(testCanvas.getContext("2d"));
  testCanvas.width = testCanvas.height = 0;
  if (!has2d) return overlays;

  const density = options.rasterDensity ?? 2;
  const isCurrent = options.isCurrent ?? (() => true);
  const images = createCanvasImageCache(() => {});
  const floatingImages = createFloatingImageCanvasCache(() => {});
  const equationPixels = createPrintEquationPixels();
  const chartPixels = createPrintChartPixels();
  const presentationCache = createCellPresentationCache(
    options.measurer ?? browserCellTextMeasurer,
  );

  try {
    for (const doc of documents) {
      if (!docsNeedingRaster.has(doc)) continue;
      if (!isCurrent()) throw new Error("PDF export was cancelled.");
      const urls = [
        ...getPrintPictureAssetIds(
          doc.sheet,
          doc.shapeMetrics,
          doc.shapeRenderPass,
          doc.resolveCameraSheet,
        ),
      ]
        .map((id) => options.imageAssetUrls?.get(id))
        .filter((url): url is string => Boolean(url));
      if (urls.length > 0) {
        await Promise.all(
          [...new Set(urls)].flatMap((url) => [images.load(url), floatingImages.load(url)]),
        );
      }
      await preparePrintShapeFonts(doc.sheet, doc.shapeMetrics, doc.shapeRenderPass);
      const docDensity = doc.pagination.printScale * density;
      if (doc.chartPrintPass?.entries.length) {
        await preparePrintChartFonts(doc.chartPrintPass, globalThis.document, { isCurrent });
        await chartPixels.prepare(doc.chartPrintPass, docDensity, { isCurrent });
      }
      if (doc.equationPrintPass?.entries.length) {
        await equationPixels.prepare(doc.equationPrintPass, docDensity, { isCurrent });
      }
    }

    for (const jobPage of jobPages) {
      const doc = jobPage.document;
      if (!docsNeedingRaster.has(doc)) continue;
      const docDensity = doc.pagination.printScale * density;
      const bw = Boolean(doc.setup.printOptions?.blackAndWhite);
      const fragmentMap = new Map<FragmentOverlayKey, PdfImageInput>();
      const offsets = computePageLayoutOffsets(doc, jobPage.page);

      if (!jobPage.page.notes) {
        const fragments = buildFragments(doc, jobPage.page, offsets);
        const printableRoots = getPrintablePictureRoots(doc.sheet);
        const rootOrder = new Map(
          getPrintShapeSourceDrawings(doc.sheet).map((root, index) => [root, index]),
        );

        for (const frag of fragments) {
          const canvas = globalThis.document.createElement("canvas");
          canvas.width = Math.max(1, Math.ceil(frag.viewportSize.width * docDensity));
          canvas.height = Math.max(1, Math.ceil(frag.viewportSize.height * docDensity));
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.setTransform(docDensity, 0, 0, docDensity, 0, 0);
            if (bw) ctx.filter = "grayscale(1) contrast(1.3)";

            const scene = createSheetCanvasScene({
              display: doc.display,
              layout: frag.layout,
              columnCount: doc.geometry.columnCount,
              locale: doc.locale,
              dateSystem: doc.dateSystem,
              fontRevision: 0,
              cache: presentationCache,
            });
            const pictureResources = createPicturePaintResources(
              options.theme,
              options.imageAssetUrls,
              images,
            );

            for (const paneScene of scene.panes) {
              const pane = frag.layout.panes[paneScene.id];
              if (pane.clip.width <= 0 || pane.clip.height <= 0) continue;
              const scroll = paneScroll(frag.layout, paneScene.id);
              ctx.save();
              ctx.beginPath();
              ctx.rect(pane.clip.x, pane.clip.y, pane.clip.width, pane.clip.height);
              ctx.clip();
              ctx.translate(-scroll.x, -scroll.y);
              for (const cell of paneScene.cells) {
                const iconSet = cell.content.conditionalFormatVisual?.iconSet;
                if (iconSet && !iconSet.hidden) {
                  paintConditionalFormatIcon(ctx, cell.rect, iconSet.iconSet, iconSet.iconIndex);
                }
                if (
                  cell.content.image &&
                  getPictureProperties(cell.content.image).printObject !== false &&
                  options.imageAssetUrls
                ) {
                  const url = options.imageAssetUrls.get(cell.content.image.assetId);
                  const img = url ? images.get(url) : undefined;
                  if (img) {
                    ctx.save();
                    ctx.beginPath();
                    ctx.rect(
                      cell.contentRect.x,
                      cell.contentRect.y,
                      Math.max(0, cell.contentRect.width - 1),
                      Math.max(0, cell.contentRect.height - 1),
                    );
                    ctx.clip();
                    paintCellImage(
                      ctx,
                      img,
                      cell.contentRect,
                      cell.content.image.transform,
                      pictureResources,
                      cell.content.image,
                    );
                    ctx.restore();
                  }
                }
              }
              ctx.restore();
            }

            if (
              frag.rows === jobPage.page.row &&
              frag.columns === jobPage.page.column &&
              options.imageAssetUrls &&
              printableRoots.length > 0
            ) {
              paintFloatingImages(ctx, {
                state: { images: printableRoots, revision: doc.display.revision ?? 0 },
                layout: frag.layout,
                assetUrls: options.imageAssetUrls,
                cache: floatingImages,
                palette: {
                  placeholderBackground: "transparent",
                  placeholderStripe: "transparent",
                  placeholderBorder: "transparent",
                  placeholderText: "transparent",
                },
                loadingLabel: "",
                unavailableLabel: "",
                effects: getDrawingThemeEffects(options.theme),
                theme: options.theme,
              });
            }

            const viewport = {
              x: doc.geometry.getColumnOffset(frag.columns.start),
              y: doc.rows.getBoundaryOffset(frag.rows.start) ?? 0,
              ...frag.viewportSize,
            };
            let equationIndex = 0;
            let chartIndex = 0;
            let widgetIndex = 0;
            const paintObjectsBefore = (targetOrder: number) => {
              while (true) {
                const eq = doc.equationPrintPass?.entries[equationIndex];
                const ch = doc.chartPrintPass?.entries[chartIndex];
                const wd = doc.widgets[widgetIndex];
                const next = Math.min(
                  eq?.order ?? Infinity,
                  ch?.order ?? Infinity,
                  wd?.order ?? Infinity,
                );
                if (next >= targetOrder) return;
                if (wd && wd.order === next) {
                  paintPrintWidget(ctx, wd, {
                    viewport,
                    sheet: doc.sheet,
                    evaluator: doc.evaluator,
                    resolveSheet: doc.resolveCameraSheet,
                    revision: doc.display.revision ?? 0,
                    images,
                    theme: options.theme,
                    imageAssetUrls: options.imageAssetUrls,
                    locale: doc.locale,
                    dateSystem: doc.dateSystem,
                  });
                  widgetIndex += 1;
                } else if (ch && ch.order === next) {
                  chartPixels.paint(ctx, doc.chartPrintPass!, ch, viewport, docDensity);
                  chartIndex += 1;
                } else if (eq) {
                  equationPixels.paint(ctx, doc.equationPrintPass!, eq, viewport, docDensity);
                  equationIndex += 1;
                }
              }
            };

            paintPrintShapes(ctx, {
              sheet: doc.sheet,
              metrics: doc.shapeMetrics,
              renderPass: doc.shapeRenderPass,
              viewport,
              beforeRoot: (root) => paintObjectsBefore(rootOrder.get(root)!),
              paintEquationLeaf: () => {
                const eq = doc.equationPrintPass?.entries[equationIndex];
                if (doc.equationPrintPass && eq) {
                  equationPixels.paint(ctx, doc.equationPrintPass, eq, viewport, docDensity);
                  equationIndex += 1;
                }
              },
              theme: options.theme,
              assetUrls: options.imageAssetUrls,
              images,
            });
            paintObjectsBefore(Infinity);
          }
          const rgba = extractTransparentCanvasRgba(canvas);
          canvas.width = canvas.height = 0;
          if (rgba) fragmentMap.set(fragmentKey(frag), rgba);
        }
      }

      let watermarkImage: PdfImageInput | undefined;
      const wm = doc.sheet.pageDecoration?.watermark;
      if (wm?.image?.assetId && options.imageAssetUrls) {
        const url = options.imageAssetUrls.get(wm.image.assetId);
        const img = url ? images.get(url) : undefined;
        if (img) {
          const paper = doc.pagination.paperSize;
          const canvas = globalThis.document.createElement("canvas");
          canvas.width = Math.max(1, Math.ceil(paper.width * docDensity));
          canvas.height = Math.max(1, Math.ceil(paper.height * docDensity));
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.setTransform(docDensity, 0, 0, docDensity, 0, 0);
            if (bw) ctx.filter = "grayscale(1) contrast(1.3)";
            paintWatermarkInRect(
              ctx,
              { ...wm, text: "" },
              { x: 0, y: 0, width: paper.width, height: paper.height },
              { fontScale: 1 / doc.pagination.printScale, image: img },
            );
            watermarkImage = extractTransparentCanvasRgba(canvas);
          }
          canvas.width = canvas.height = 0;
        }
      }

      if (fragmentMap.size > 0 || watermarkImage) {
        overlays.set(jobPage, { fragments: fragmentMap, watermarkImage });
      }
    }
  } finally {
    images.dispose();
    floatingImages.dispose();
    equationPixels.dispose();
    chartPixels.dispose();
  }

  return overlays;
}

function renderJobPagesToPdfBytes(
  jobPages: readonly PrintJobPage[],
  options: PrintPdfExportOptions,
  overlays?: ReadonlyMap<PrintJobPage, PreparedPageRasterOverlays>,
): Uint8Array {
  if (jobPages.length === 0) {
    throw new Error("No printable pages are available to export.");
  }
  const measurer = options.measurer ?? browserCellTextMeasurer;
  const presentationCache = createCellPresentationCache(measurer);
  const firstFileName = options.fileName ?? jobPages[0]!.document.fileName;
  const exportNow = new Date();
  const pdf = createVectorPdfWriter({
    title: buildPdfExportFilename(firstFileName).replace(/\.pdf$/iu, ""),
    compressContentStreams: options.compressContentStreams,
  });

  for (const jobPage of jobPages) {
    const { document, page } = jobPage;
    const printScale = document.pagination.printScale;
    const scaleToPt = printScale * PX_TO_PT;
    const paper = document.pagination.paperSize;
    const pageWidthPt = paper.width * scaleToPt;
    const pageHeightPt = paper.height * scaleToPt;
    const coords = createCoordinateHelpers(pageHeightPt, scaleToPt);
    const bw = Boolean(document.setup.printOptions?.blackAndWhite);
    const pdfPage = pdf.addPage({ widthPt: pageWidthPt, heightPt: pageHeightPt });

    drawHeaderFooterVector(pdfPage, coords, document, page, measurer, bw, exportNow);

    const offsets = computePageLayoutOffsets(document, page);
    const pageOverlay = overlays?.get(jobPage);

    if (page.notes) {
      const clipBox = coords.rect(
        offsets.offset.x,
        offsets.offset.y,
        document.pagination.contentSize.width,
        document.pagination.contentSize.height,
      );
      pdfPage.saveState();
      try {
        pdfPage.clipRect(clipBox.x, clipBox.y, clipBox.width, clipBox.height);
        const noteColor = resolveColor("#202124", bw);
        pdfPage.drawText({
          text: page.notes.title,
          x: coords.x(offsets.offset.x),
          y: coords.y(offsets.offset.y + page.notes.titleSize * 0.8),
          fontSize: coords.w(page.notes.titleSize),
          color: noteColor,
          bold: true,
          align: "left",
        });
        for (const line of page.notes.lines) {
          pdfPage.drawText({
            text: line.text,
            x: coords.x(offsets.offset.x),
            y: coords.y(offsets.offset.y + line.y + page.notes.fontSize * 0.8),
            fontSize: coords.w(page.notes.fontSize),
            color: noteColor,
            bold: line.bold,
            align: "left",
          });
        }
      } finally {
        pdfPage.restoreState();
      }
      drawTextWatermarkVector(pdfPage, coords, document, measurer, bw);
      if (pageOverlay?.watermarkImage) {
        pdfPage.drawImage(pageOverlay.watermarkImage, 0, 0, pageWidthPt, pageHeightPt);
      }
      continue;
    }

    const fragments = buildFragments(document, page, offsets);
    for (const frag of fragments) {
      const fragPageX = offsets.originX + frag.fragX;
      const fragPageY = offsets.originY + frag.fragY;
      const fragClip = coords.rect(
        fragPageX,
        fragPageY,
        frag.viewportSize.width,
        frag.viewportSize.height,
      );
      pdfPage.saveState();
      try {
        pdfPage.clipRect(fragClip.x, fragClip.y, fragClip.width, fragClip.height);
        const scene = createSheetCanvasScene({
          display: document.display,
          layout: frag.layout,
          columnCount: document.geometry.columnCount,
          locale: document.locale,
          dateSystem: document.dateSystem,
          fontRevision: 0,
          cache: presentationCache,
        });

        for (const paneScene of scene.panes) {
          const pane = frag.layout.panes[paneScene.id];
          if (pane.clip.width <= 0 || pane.clip.height <= 0) continue;
          const scroll = paneScroll(frag.layout, paneScene.id);
          const shiftX = fragPageX - scroll.x;
          const shiftY = fragPageY - scroll.y;
          const shiftedCoords = createCoordinateHelpers(
            pageHeightPt - shiftY * scaleToPt,
            scaleToPt,
          );
          const paneClip = coords.rect(
            fragPageX + pane.clip.x,
            fragPageY + pane.clip.y,
            pane.clip.width,
            pane.clip.height,
          );
          const localCoords: ReturnType<typeof createCoordinateHelpers> = {
            x: (px) => (shiftX + px) * scaleToPt,
            y: (px) => pageHeightPt - (shiftY + px) * scaleToPt,
            w: shiftedCoords.w,
            rect: (pxX, pxY, pxW, pxH) => ({
              x: (shiftX + pxX) * scaleToPt,
              y: pageHeightPt - (shiftY + pxY + pxH) * scaleToPt,
              width: pxW * scaleToPt,
              height: pxH * scaleToPt,
            }),
          };

          pdfPage.saveState();
          try {
            pdfPage.clipRect(paneClip.x, paneClip.y, paneClip.width, paneClip.height);

            for (const cell of paneScene.cells) {
              drawCellFill(pdfPage, localCoords, cell.rect, cell.style, bw);
            }
            for (const cell of paneScene.cells) {
              drawConditionalDataBar(pdfPage, localCoords, cell, bw);
            }
            if (document.setup.printOptions?.gridLines) {
              drawGridLinesVector(
                pdfPage,
                localCoords,
                paneScene.cells,
                resolveColor("#d9d9d9", bw),
                printScale,
              );
            }
            for (const cell of paneScene.cells) {
              drawSparklineVector(pdfPage, localCoords, cell, bw);
            }

            let drawnSpans: Set<string> | undefined;
            for (const cell of paneScene.cells) {
              if (!cell.content.textLayout) continue;
              if (cell.span?.kind === "centerContinuous") {
                drawnSpans ??= new Set<string>();
                const spanKey = `${cell.span.source.row}:${cell.span.source.column}`;
                if (drawnSpans.has(spanKey)) continue;
                drawnSpans.add(spanKey);
              }
              const cellClip = localCoords.rect(
                cell.contentRect.x,
                cell.contentRect.y,
                Math.max(0, cell.contentRect.width - 1),
                Math.max(0, cell.contentRect.height - 1),
              );
              pdfPage.saveState();
              try {
                pdfPage.clipRect(cellClip.x, cellClip.y, cellClip.width, cellClip.height);
                drawCellTextVector(pdfPage, localCoords, cell, measurer, bw);
              } finally {
                pdfPage.restoreState();
              }
            }

            const noteIndicatorColor = resolveColor("#e53935", bw);
            for (const cell of paneScene.cells) {
              if (!cell.hasNote) continue;
              const rect = cell.contentRect;
              const size = Math.min(8, rect.width - 1, rect.height - 1);
              if (size <= 0) continue;
              const right = rect.x + rect.width - 1;
              const top = rect.y + 1;
              pdfPage.fillPolygon(
                [
                  { x: localCoords.x(right - size), y: localCoords.y(top) },
                  { x: localCoords.x(right), y: localCoords.y(top) },
                  { x: localCoords.x(right), y: localCoords.y(top + size) },
                ],
                noteIndicatorColor,
              );
            }
          } finally {
            pdfPage.restoreState();
          }
        }

        // Borders (fragment-relative coordinates, matching border-painter.ts).
        const borderPlan = createBorderPaintPlan(
          document.sheet,
          document.geometry,
          frag.layout,
          document.rows,
          document.display.getCellStyle,
        );
        for (const borderPane of borderPlan.panes) {
          if (!borderPane.lines.length && !borderPane.junctions.length) continue;
          const currentPane = frag.layout.panes[borderPane.id];
          const currentScroll = paneScroll(frag.layout, borderPane.id);
          const bShiftX = fragPageX + (borderPane.scrollPosition.x - currentScroll.x);
          const bShiftY = fragPageY + (borderPane.scrollPosition.y - currentScroll.y);
          const borderClip = coords.rect(
            fragPageX + currentPane.clip.x,
            fragPageY + currentPane.clip.y,
            currentPane.clip.width,
            currentPane.clip.height,
          );
          pdfPage.saveState();
          try {
            pdfPage.clipRect(borderClip.x, borderClip.y, borderClip.width, borderClip.height);
            let activeKey = "";
            let batchSegments: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
            let activeOptions:
              | { color: string; lineWidth: number; lineCap: PdfLineCap; dashArray: number[] }
              | undefined;
            const flushBatch = () => {
              if (batchSegments.length > 0 && activeOptions) {
                pdfPage.strokeLines(batchSegments, activeOptions);
              }
              batchSegments = [];
            };

            for (const instruction of borderPane.lines) {
              if (!instruction.parts.length) continue;
              const strokeColor = resolveColor(instruction.color, bw);
              const lineWidthPt = Math.max(0.25, coords.w(instruction.strokeWidth));
              const lineCap: PdfLineCap = instruction.lineCap === "round" ? "round" : "butt";
              const dashArrayPt = instruction.dashArray.map((v) => coords.w(v));
              const batchKey = `${strokeColor}\0${lineWidthPt}\0${lineCap}\0${instruction.dashKey}`;
              if (batchKey !== activeKey) {
                flushBatch();
                activeKey = batchKey;
                activeOptions = {
                  color: strokeColor,
                  lineWidth: lineWidthPt,
                  lineCap,
                  dashArray: dashArrayPt,
                };
              }
              for (const part of instruction.parts) {
                batchSegments.push({
                  x1: (bShiftX + part.x1) * scaleToPt,
                  y1: pageHeightPt - (bShiftY + part.y1) * scaleToPt,
                  x2: (bShiftX + part.x2) * scaleToPt,
                  y2: pageHeightPt - (bShiftY + part.y2) * scaleToPt,
                });
              }
            }
            flushBatch();

            for (const junction of borderPane.junctions) {
              const box = coords.rect(bShiftX + junction.x, bShiftY + junction.y, 1, 1);
              pdfPage.fillRect(
                box.x,
                box.y,
                box.width,
                box.height,
                resolveColor(junction.color, bw),
              );
            }
          } finally {
            pdfPage.restoreState();
          }
        }

        const fragOverlay = pageOverlay?.fragments.get(fragmentKey(frag));
        if (fragOverlay) {
          pdfPage.drawImage(fragOverlay, fragClip.x, fragClip.y, fragClip.width, fragClip.height);
        }

        drawNoteBoxesVector(
          pdfPage,
          coords,
          document,
          {
            x: document.geometry.getColumnOffset(frag.columns.start),
            y: document.rows.getBoundaryOffset(frag.rows.start) ?? 0,
            ...frag.viewportSize,
          },
          offsets.originX,
          offsets.originY,
          frag.fragX,
          frag.fragY,
          measurer,
          bw,
        );
      } finally {
        pdfPage.restoreState();
      }
    }

    drawPrintHeadingsVector(
      pdfPage,
      coords,
      document,
      page,
      offsets.originX,
      offsets.originY,
      offsets.titleWidth,
      offsets.titleHeight,
      bw,
    );
    drawTextWatermarkVector(pdfPage, coords, document, measurer, bw);
    if (pageOverlay?.watermarkImage) {
      pdfPage.drawImage(pageOverlay.watermarkImage, 0, 0, pageWidthPt, pageHeightPt);
    }
  }

  return pdf.finalize();
}

/**
 * Synchronously generates standards-compliant Vector PDF bytes (`Uint8Array`)
 * from a `PrintPreviewDocument`, array of documents, or `PrintJobPage[]`.
 */
export function createPrintPreviewPdfBytes(
  source: PdfSourceInput,
  options: PrintPdfExportOptions = {},
): Uint8Array {
  const jobPages = normalizeJobPages(source, options.pageRange);
  return renderJobPagesToPdfBytes(jobPages, options);
}

/**
 * Generates a Vector PDF (including embedded raster overlays for charts,
 * equations, pictures, shapes, or widgets when present) and returns the bytes,
 * `Blob`, target filename, and page count without mutating the workbook.
 */
export async function buildPrintPreviewPdf(
  source: PdfSourceInput,
  options: PrintPdfExportOptions = {},
): Promise<{ bytes: Uint8Array; blob: Blob; fileName: string; pageCount: number }> {
  const jobPages = normalizeJobPages(source, options.pageRange);
  if (jobPages.length === 0) {
    throw new Error("No printable pages are available to export.");
  }
  const uniqueDocuments = [...new Set(jobPages.map((entry) => entry.document))];
  const overlays = await prepareDocumentRasterOverlays(uniqueDocuments, jobPages, options);
  const bytes = renderJobPagesToPdfBytes(jobPages, options, overlays);
  const blobBytes = new Uint8Array(bytes.byteLength);
  blobBytes.set(bytes);
  const blob = new Blob([blobBytes], { type: "application/pdf" });
  const fileName = buildPdfExportFilename(options.fileName ?? jobPages[0]!.document.fileName);
  return {
    bytes,
    blob,
    fileName,
    pageCount: jobPages.length,
  };
}

/**
 * Builds the Vector PDF and triggers a browser file download via `downloadBlob`.
 */
export async function exportPrintPreviewPdf(
  source: PdfSourceInput,
  options: PrintPdfExportOptions = {},
): Promise<{ bytes: Uint8Array; blob: Blob; fileName: string; pageCount: number }> {
  const result = await buildPrintPreviewPdf(source, options);
  downloadBlob(result.blob, result.fileName);
  return result;
}
