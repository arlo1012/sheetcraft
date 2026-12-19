import {
  createSparklineSeriesResolver,
  createSparklineScaleResolver,
  type CellSparkline,
  type SparklineScale,
} from "@sheetcraft/core/sparklines";
import type { Cell, CellAddress, CellRange } from "@sheetcraft/core/workbook";
import type { CellTextFontRun } from "@sheetcraft/core/formula";
import type { ExcelDateSystem, FormulaValue } from "@sheetcraft/core/formula";
import type { CellStyle } from "@sheetcraft/core/style";
import type { ConditionalFormatVisual } from "@sheetcraft/core/conditional-formatting";
import type { FrozenPaneId } from "@sheetcraft/sheet-engine/frozen-layout";
import type { Rect } from "@sheetcraft/sheet-engine/geometry";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import type { TextMeasurer } from "@sheetcraft/sheet-engine/text-layout";
import {
  isCellTextWrapped,
  layoutCellText,
  type CellTextLayout,
} from "../../../shared/cell-text/text-presentation";
import {
  getCellValuePresentationForGrid,
  type GridCellValuePresentation,
} from "../cell-value-presentation";
import { createCellTextSpanResolver, type CellTextSpan } from "../cell-text-spans";
import type { SheetDisplaySnapshot } from "./sheet-display-snapshot";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import { getConditionalFormatIconSlot } from "../../../shared/conditional-formatting/conditional-format-painter";

export const SHEET_PANE_IDS = ["topLeft", "top", "left", "body"] as const;

export type CanvasCellContent = {
  sparkline?: {
    definition: CellSparkline;
    values: Array<number | null>;
    dates?: number[];
    scale?: SparklineScale;
  };
  text: string;
  fontRuns?: readonly CellTextFontRun[];
  fontProjectionUnavailable?: true;
  style: Readonly<CellStyle> | undefined;
  textLayout?: CellTextLayout;
  image?: Extract<NonNullable<Cell["content"]>, { kind: "image" }>["image"];
  conditionalFormatVisual?: ConditionalFormatVisual;
};

export type CanvasCell = {
  address: CellAddress;
  hasNote: boolean;
  hasComment?: boolean;
  commentResolved?: boolean;
  /** Sheet coordinates, before a pane's scroll transform. */
  rect: Rect;
  contentRect: Rect;
  /** Distance to the first occupied cell, without changing column geometry. */
  availableTextWidth?: number;
  textClipWidth?: number;
  blocksOverflow?: boolean;
  content: CanvasCellContent;
  style: Readonly<CellStyle> | undefined;
  span?: CellTextSpan;
};

export type SheetCanvasScene = {
  panes: Array<{ id: FrozenPaneId; cells: CanvasCell[] }>;
};

type PresentationOptions = {
  display: SheetDisplaySnapshot;
  locale: string;
  dateSystem: ExcelDateSystem;
  fontRevision: number;
  showFormulas?: boolean;
};

type CachedContent = {
  cell: Cell | undefined;
  source: Cell | undefined;
  width: number;
  height: number;
  display?: SheetDisplaySnapshot;
  theme: WorkbookTheme;
  spillRoot?: CellAddress;
  spillValue?: FormulaValue;
  content: CanvasCellContent;
};

/** Display formatting and text wrapping survive scrolling and selection changes. */
export function createCellPresentationCache(measurer: TextMeasurer) {
  const contents = new Map<string, CachedContent>();
  let previous: PresentationOptions | undefined;
  let spans: ReturnType<typeof createCellTextSpanResolver>;
  let previousMerges: readonly CellRange[] | undefined;
  let previousColumnCount = 0;
  let resolveSparklineSeries: ReturnType<typeof createSparklineSeriesResolver>;
  let resolveSparklineScale: ReturnType<typeof createSparklineScaleResolver>;

  function prepare(options: PresentationOptions, layout: SheetViewportLayout, columnCount: number) {
    if (previous?.display !== options.display) {
      resolveSparklineScale = createSparklineScaleResolver(
        options.display.sheet,
        options.display.evaluator,
      );
      resolveSparklineSeries = createSparklineSeriesResolver(
        options.display.sheet,
        options.display.evaluator,
      );
    }
    if (
      previous?.display.sheet !== options.display.sheet ||
      previous.locale !== options.locale ||
      previous.dateSystem !== options.dateSystem ||
      previous.fontRevision !== options.fontRevision ||
      Boolean(previous.showFormulas) !== Boolean(options.showFormulas)
    ) {
      contents.clear();
    }
    if (
      !previous ||
      previous.display !== options.display ||
      previous.display.sheet !== options.display.sheet ||
      previousMerges !== options.display.sheet.mergedCells ||
      previousColumnCount !== columnCount
    ) {
      spans = createCellTextSpanResolver(
        options.display.sheet,
        (address) => Boolean(layout.getMergedRangeAt(address)),
        columnCount,
        (address) =>
          Boolean(options.display.sheet.cells.get(`${address.row}:${address.column}`)?.content) ||
          Boolean(options.display.getSpill(address)),
      );
    }
    previous = options;
    previousMerges = options.display.sheet.mergedCells;
    previousColumnCount = columnCount;
  }

  function getContent(
    address: CellAddress,
    rect: Rect,
    span?: CellTextSpan,
    anchorStyle?: Readonly<CellStyle>,
  ): CanvasCellContent {
    const options = previous!;
    const key = `${address.row}:${address.column}`;
    const cell = options.display.sheet.cells.get(key);
    const spill = options.display.getSpill(address);
    const sourceAddress = span?.kind === "fill" ? span.source : (spill?.root ?? address);
    const source =
      sourceAddress === address
        ? cell
        : options.display.sheet.cells.get(`${sourceAddress.row}:${sourceAddress.column}`);
    // Spills use the projected style. Text spans may draw from a different anchor.
    const displayStyle =
      !span && anchorStyle
        ? anchorStyle
        : options.display.getCellStyle(spill || cell ? address : sourceAddress);
    const formulaEvaluator =
      source?.sparkline ||
      source?.content?.kind === "formula" ||
      spill ||
      options.display.sheet.duplicateRules?.length ||
      options.display.sheet.conditionalFormats?.length ||
      options.display.sheet.tables?.length
        ? options.display
        : undefined;
    const cached = contents.get(key);
    const usesThemeReference =
      Boolean(displayStyle?.textColorTheme) ||
      Boolean(cached?.content.fontRuns?.some((run) => run.textColorTheme || run.fontTheme));
    if (
      cached &&
      cached.cell === cell &&
      cached.source === source &&
      cached.width === rect.width &&
      cached.height === rect.height &&
      // Plain cells can inherit a different theme font without a stored style change.
      cached.content.style?.fontFamily === displayStyle?.fontFamily &&
      (!usesThemeReference || cached.theme === options.display.theme) &&
      cached.display === formulaEvaluator &&
      cached.spillRoot?.row === spill?.root.row &&
      cached.spillRoot?.column === spill?.root.column &&
      cached.spillValue === spill?.value
    ) {
      return cached.content;
    }
    const displayCell = cell ?? source;
    const formulaContent =
      options.showFormulas && cell?.content?.kind === "formula" ? cell.content : undefined;
    const image =
      !formulaContent && displayCell?.content?.kind === "image"
        ? displayCell.content.image
        : undefined;
    const value = image ? null : (spill?.value ?? options.display.getComputedValue(sourceAddress));
    const presentation: GridCellValuePresentation = formulaContent
      ? { text: formulaContent.formula.source }
      : getCellValuePresentationForGrid(
          value,
          displayStyle,
          options.locale,
          options.dateSystem,
          source?.content,
        );
    const style = formulaContent
      ? { ...displayStyle, horizontalAlignment: "left" as const }
      : presentation.color
        ? { ...displayStyle, textColor: presentation.color }
        : displayStyle;
    const conditionalFormatVisual = formulaContent
      ? undefined
      : options.display.getConditionalFormatVisual(spill ? address : sourceAddress);
    const hideValue =
      !formulaContent &&
      (conditionalFormatVisual?.dataBar?.showValue === false ||
        conditionalFormatVisual?.iconSet?.showValue === false);
    const iconSlot = getConditionalFormatIconSlot(rect, conditionalFormatVisual);
    const textWidth = Math.max(0, rect.width - 1 - iconSlot);
    const sparklineSeries =
      !formulaContent && displayCell?.sparkline
        ? resolveSparklineSeries(displayCell.sparkline)
        : undefined;
    const content: CanvasCellContent = {
      text: hideValue ? "" : presentation.text,
      ...(!hideValue && presentation.fontRuns ? { fontRuns: presentation.fontRuns } : {}),
      ...(!hideValue && presentation.fontProjectionUnavailable
        ? { fontProjectionUnavailable: true as const }
        : {}),
      style,
      ...(conditionalFormatVisual ? { conditionalFormatVisual } : {}),
      ...(image ? { image } : {}),
      ...(sparklineSeries && displayCell?.sparkline
        ? {
            sparkline: {
              definition: displayCell.sparkline,
              ...sparklineSeries,
              scale: resolveSparklineScale(displayCell.sparkline, sparklineSeries.values),
            },
          }
        : {}),
      ...(presentation.text && !hideValue
        ? {
            textLayout: (() => {
              const textLayout = layoutCellText({
                text: presentation.text,
                value: formulaContent ? undefined : value,
                style,
                theme: options.display.theme,
                fill: presentation.fill,
                fontRuns: presentation.fontRuns,
                fillFontRuns: presentation.fillFontRuns,
                width: textWidth,
                height: Math.max(0, rect.height - 1),
                measurer,
              });
              return iconSlot ? { ...textLayout, x: textLayout.x + iconSlot } : textLayout;
            })(),
          }
        : {}),
    };
    contents.set(key, {
      cell,
      source,
      width: rect.width,
      height: rect.height,
      theme: options.display.theme,
      display: formulaEvaluator,
      ...(spill ? { spillRoot: { ...spill.root }, spillValue: spill.value } : {}),
      content,
    });
    return content;
  }

  function getSpan(address: CellAddress): CellTextSpan | undefined {
    const options = previous!;
    return options.display.getSpill(address) ? undefined : spans(address);
  }

  function retain(keys: ReadonlySet<string>): void {
    for (const key of contents.keys()) if (!keys.has(key)) contents.delete(key);
  }

  return { prepare, getContent, getSpan, retain };
}

export type CellPresentationCache = ReturnType<typeof createCellPresentationCache>;

/** Only row/column membership invalidates the scene; pixel scrolling is a paint transform. */
export function getCanvasViewportKey(layout: SheetViewportLayout): string {
  let result = "";
  for (let p = 0; p < SHEET_PANE_IDS.length; p += 1) {
    if (p > 0) result += ";";
    const pane = layout.panes[SHEET_PANE_IDS[p]!];
    const rows = pane.rows;
    for (let i = 0; i < rows.length; i += 1) {
      if (i > 0) result += ",";
      result += rows[i]!.index;
    }
    result += "/";
    const columns = pane.columns;
    for (let i = 0; i < columns.length; i += 1) {
      if (i > 0) result += ",";
      result += columns[i]!.index;
    }
  }
  return result;
}

function getPaneRange(range: CellRange, id: FrozenPaneId, layout: SheetViewportLayout): CellRange {
  const frozenRows = id === "topLeft" || id === "top";
  const frozenColumns = id === "topLeft" || id === "left";
  return {
    start: {
      row: frozenRows ? range.start.row : Math.max(range.start.row, layout.freeze.rows),
      column: frozenColumns
        ? range.start.column
        : Math.max(range.start.column, layout.freeze.columns),
    },
    end: {
      row: frozenRows ? Math.min(range.end.row, layout.freeze.rows - 1) : range.end.row,
      column: frozenColumns
        ? Math.min(range.end.column, layout.freeze.columns - 1)
        : range.end.column,
    },
  };
}

export function createSheetCanvasScene(
  options: PresentationOptions & {
    layout: SheetViewportLayout;
    columnCount: number;
    cache: CellPresentationCache;
  },
): SheetCanvasScene {
  const { layout, cache } = options;
  cache.prepare(options, layout, options.columnCount);
  const hasMergedCells = options.display.sheet.mergedCells.length > 0;
  const retained = new Set<string>();
  const panes = SHEET_PANE_IDS.map((id) => {
    const cells: CanvasCell[] = [];
    const visited = hasMergedCells ? new Set<string>() : undefined;
    const pane = layout.panes[id];
    for (const row of pane.rows) {
      const rowStart = cells.length;
      for (const column of pane.columns) {
        const address = { row: row.index, column: column.index };
        const merged = hasMergedCells ? layout.getMergedRangeAt(address) : undefined;
        const anchor = merged?.start ?? address;
        const key = `${anchor.row}:${anchor.column}`;
        if (visited) {
          if (visited.has(key)) continue;
          visited.add(key);
        }
        retained.add(key);
        const rect = merged
          ? layout.getRangeRect(getPaneRange(merged, id, layout))
          : {
              x: column.offset,
              y: row.offset,
              width: column.size,
              height: row.size,
            };
        if (!rect) continue;
        const span = merged ? undefined : cache.getSpan(anchor);
        const contentRect =
          (merged
            ? layout.getRangeRect(merged)
            : span?.kind === "centerContinuous"
              ? layout.getRangeRect(span.range)
              : rect) ?? rect;
        const source = span?.kind === "centerContinuous" ? span.source : anchor;
        if (source !== anchor) retained.add(`${source.row}:${source.column}`);
        const style = options.display.getCellStyle(anchor);
        const rawCell = options.display.sheet.cells.get(key);
        const comments = rawCell?.threadedComments;
        const rootComment = comments?.find((comment) => !comment.parentId) ?? comments?.[0];
        const content = cache.getContent(source, contentRect, span, style);
        cells.push({
          blocksOverflow: Boolean(
            merged ||
            span ||
            rawCell?.content ||
            content.text ||
            content.image ||
            content.sparkline ||
            content.conditionalFormatVisual ||
            options.display.getSpill(anchor) ||
            style?.fillColor ||
            style?.fillPattern ||
            style?.fillGradient,
          ),
          address: anchor,
          hasNote: Boolean(rawCell?.note),
          hasComment: Boolean(comments?.length),
          commentResolved: Boolean(rootComment?.done),
          rect,
          contentRect,
          content,
          style,
          span,
        });
      }
      // Only traverse adjacent cells in this pane. A gap can be a covered merge.
      let blankWidth = 0;
      let nextColumn = -1;
      for (let index = cells.length - 1; index >= rowStart; index--) {
        const cell = cells[index]!;
        if (cell.address.column + 1 !== nextColumn) blankWidth = 0;
        const { rect, content, style, address } = cell;
        if (blankWidth && !cell.span && !(hasMergedCells && layout.getMergedRangeAt(address))) {
          cell.availableTextWidth = rect.width + blankWidth;
          const text = content.textLayout;
          if (
            text &&
            text.horizontal === "left" &&
            text.direction !== "rtl" &&
            !text.canvasBidiRequired &&
            !style?.textRotation &&
            !style?.shrinkToFit &&
            !isCellTextWrapped(style) &&
            text.x + text.width > rect.width - 1 &&
            typeof options.display.getComputedValue(address) === "string"
          ) {
            cell.textClipWidth = Math.min(
              cell.availableTextWidth,
              Math.ceil(text.x + text.width + 6),
            );
          }
        }
        blankWidth = cell.blocksOverflow ? 0 : blankWidth + rect.width;
        nextColumn = address.column;
      }
    }
    return { id, cells };
  });
  cache.retain(retained);
  return { panes };
}
