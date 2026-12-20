import {
  getSheetChartData,
  normalizeSheetChart,
  type ChartData,
  type SheetChart,
} from "@sheetcraft/core/sheet-charts";
import { normalizeSheetDrawing, type SheetChartDrawing } from "@sheetcraft/core/sheet-drawings";
import {
  createWorkbookEvaluator,
  getCellContent,
  type CellRange,
  type Sheet,
  type Workbook,
} from "@sheetcraft/core/workbook";
import {
  columnChartXml,
  validXmlText,
  type ColumnChartSeriesSourceRef,
  type ColumnChartSource,
} from "./column-chart-xml.js";
import {
  addDrawingContentType,
  appendNativeChartDrawing,
  nextDrawingPart,
} from "./drawing-parts.js";
import { nativeDrawingAnchor } from "./drawing-geometry.js";
import type { CompatibilityReportBuilder } from "./report.js";

/** Emit a proven source with shared placement; ownership is explicit in the caller. */
export function writeNativeColumnChart(
  entries: Record<string, Uint8Array>,
  workbook: Workbook,
  sheet: Sheet,
  sheetPart: string,
  drawing: SheetChartDrawing,
  source: ColumnChartSource,
  report?: CompatibilityReportBuilder,
  pivotIdentity?: string,
): void {
  const issuePath = `${sheet.name}.drawings[${JSON.stringify(drawing.id)}]`;
  let anchor;
  try {
    normalizeSheetDrawing(drawing);
    anchor = nativeDrawingAnchor(
      sheet,
      drawing.anchor.row,
      drawing.anchor.column,
      drawing.offsetX,
      drawing.offsetY,
      drawing.width,
      drawing.height,
    );
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    report?.add("feature-omitted", "warning", issuePath);
    return;
  }
  const part = nextDrawingPart(entries, "chart");
  entries[part] = columnChartXml(workbook, sheet.name, drawing, source, pivotIdentity);
  addDrawingContentType(
    entries,
    part,
    "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
  );
  appendNativeChartDrawing(entries, sheetPart, drawing, part, anchor);
  // Ordinary element placement is retained; target typography/palette/strokes still differ.
  report?.add(
    "style-omitted",
    "warning",
    pivotIdentity === undefined ? `${issuePath}.chart` : `${issuePath}.style`,
  );
}

const SUPPORTED_ORDINARY_CHART_TYPES = new Set([
  "column",
  "bar",
  "line",
  "area",
  "pie",
  "doughnut",
  "scatter",
  "radar",
  "combo",
]);

function hasNumericChartPoints(data: ChartData): boolean {
  return data.series.some(({ values }) => values.some((value) => value !== null));
}

function vectorRangeHasHiddenCells(target: Sheet, span: CellRange): boolean {
  const vertical = span.start.column === span.end.column;
  if (
    vertical ? target.hiddenColumns?.has(span.start.column) : target.hiddenRows?.has(span.start.row)
  )
    return true;
  for (let row = span.start.row; row <= span.end.row; row++)
    for (let column = span.start.column; column <= span.end.column; column++)
      if (target.hiddenRows?.has(row) || target.hiddenColumns?.has(column)) return true;
  return false;
}

function vectorRangeHasOnlyNumericOrBlank(
  target: Sheet,
  evaluator: ReturnType<typeof createWorkbookEvaluator>,
  span: CellRange,
): boolean {
  for (let row = span.start.row; row <= span.end.row; row++)
    for (let column = span.start.column; column <= span.end.column; column++) {
      const cell = { row, column };
      const value = evaluator.getComputedValue(cell);
      if (
        !(typeof value === "number" && Number.isFinite(value)) &&
        !(value === null && getCellContent(target, cell) === null)
      )
        return false;
    }
  return true;
}

export function ordinaryColumnChartSource(
  workbook: Workbook,
  sheet: Sheet,
  input: SheetChart,
): ColumnChartSource | undefined {
  let chart: SheetChart;
  try {
    chart = normalizeSheetChart(input);
  } catch {
    return;
  }
  if (
    chart.pivotTableId !== undefined ||
    chart.dataCache !== undefined ||
    !SUPPORTED_ORDINARY_CHART_TYPES.has(chart.type) ||
    (chart.stacked && !["column", "bar", "line", "area"].includes(chart.type)) ||
    ![sheet.name, chart.title].every(validXmlText)
  )
    return;
  const evaluator = createWorkbookEvaluator(workbook, sheet.id);
  const sheetById = new Map([...workbook.sheets.values()].map((entry) => [entry.id, entry]));

  if (chart.source !== undefined) {
    const src = chart.source;
    // Keep explicit native vectors aligned to the referenced cells. Their
    // existing checks below still reject unsupported manual hides.
    const data = getSheetChartData(sheet, { ...chart, showHidden: true }, evaluator, (id) =>
      sheetById.get(id),
    );
    if (
      data.diagnostics?.some(
        (entry) => entry.code === "broken-reference" || entry.code === "length-mismatch",
      ) ||
      !data.series.length ||
      !data.categories.length ||
      !data.series.some((entry) => entry.values.some((value) => value !== null)) ||
      [...data.categories, ...data.series.map((entry) => entry.name)].some(
        (value) => value.length > 32767 || !validXmlText(value),
      )
    )
      return;
    let categoryRange: CellRange | null = null;
    let categorySheetName: string | undefined;
    if (src.categories.kind === "range") {
      const catSheet = sheetById.get(src.categories.sheetId);
      if (!catSheet || !src.categories.range || !validXmlText(catSheet.name)) return;
      if (!chart.showHidden && vectorRangeHasHiddenCells(catSheet, src.categories.range)) return;
      categoryRange = src.categories.range;
      categorySheetName = catSheet.name;
    }
    const sourceById = new Map(src.series.map((entry) => [entry.id, entry]));
    const seriesRefs: ColumnChartSeriesSourceRef[] = [];
    const valueRanges: CellRange[] = [];
    const nameRanges: Array<CellRange | null> = [];
    for (const active of data.series) {
      const entry = active.id !== undefined ? sourceById.get(active.id) : undefined;
      if (!entry) return;
      let nameRange: CellRange | null = null;
      let nameSheetName = sheet.name;
      const nameLiteral = entry.name.kind === "literal";
      if (entry.name.kind === "cell") {
        const target = sheetById.get(entry.name.sheetId);
        if (!target || !entry.name.cell || !validXmlText(target.name)) return;
        nameRange = { start: entry.name.cell, end: entry.name.cell };
        nameSheetName = target.name;
      }
      let valueRange: CellRange | null = null;
      let valueSheetName = sheet.name;
      if (entry.values.kind === "range") {
        const target = sheetById.get(entry.values.sheetId);
        if (!target || !entry.values.range || !validXmlText(target.name)) return;
        if (!chart.showHidden && vectorRangeHasHiddenCells(target, entry.values.range)) return;
        const targetEvaluator = evaluator.forSheet ? evaluator.forSheet(target.id) : evaluator;
        if (
          chart.type !== "column" &&
          !vectorRangeHasOnlyNumericOrBlank(target, targetEvaluator, entry.values.range)
        )
          return;
        valueRange = entry.values.range;
        valueSheetName = target.name;
        valueRanges.push(valueRange);
      } else {
        valueRanges.push({ start: { row: 0, column: 0 }, end: { row: 0, column: 0 } });
      }
      nameRanges.push(nameRange);
      seriesRefs.push({
        valueRange,
        valueSheetName,
        ...(entry.values.kind === "literal" ? { valueLiterals: [...active.values] } : {}),
        nameRange,
        nameSheetName,
        nameLiteral,
      });
    }
    return {
      data,
      valueRanges,
      nameRanges,
      categoryRange,
      ...(categorySheetName ? { categorySheetName } : {}),
      names: data.series.map((entry) => entry.name),
      seriesRefs,
    };
  }

  const range = chart.range;
  if (
    !range ||
    (range.end.row - range.start.row + 1) * (range.end.column - range.start.column + 1) > 10000
  )
    return;
  const firstRow = range.start.row + Number(chart.headerRow);
  const firstColumn = range.start.column + Number(chart.headerColumn);
  if (firstRow > range.end.row || firstColumn > range.end.column) return;
  // With no label references, one cell carries no evidence of the explicit
  // rows/columns option. Do not silently invent a direction on a roundtrip.
  if (
    !chart.headerRow &&
    !chart.headerColumn &&
    firstRow === range.end.row &&
    firstColumn === range.end.column
  )
    return;
  const rows = Array.from({ length: range.end.row - firstRow + 1 }, (_, index) => firstRow + index);
  const columns = Array.from(
    { length: range.end.column - firstColumn + 1 },
    (_, index) => firstColumn + index,
  );
  const byColumns = chart.seriesBy === "columns";
  // WPS keeps full references for column charts and packs the visible data rows
  // into both caches. Hidden series, columns and headers need separate evidence.
  const canCompactRows =
    chart.type === "column" &&
    byColumns &&
    chart.headerRow &&
    chart.headerColumn &&
    !sheet.hiddenRows?.has(range.start.row);
  if (
    !chart.showHidden &&
    ((!canCompactRows &&
      (sheet.hiddenRows?.has(range.start.row) || rows.some((row) => sheet.hiddenRows?.has(row)))) ||
      sheet.hiddenColumns?.has(range.start.column) ||
      columns.some((column) => sheet.hiddenColumns?.has(column)))
  )
    return;
  const allValueRanges = byColumns
    ? columns.map((column) => ({
        start: { row: firstRow, column },
        end: { row: range.end.row, column },
      }))
    : rows.map((row) => ({
        start: { row, column: firstColumn },
        end: { row, column: range.end.column },
      }));
  const allNameRanges = byColumns
    ? columns.map((column) =>
        chart.headerRow
          ? { start: { row: range.start.row, column }, end: { row: range.start.row, column } }
          : null,
      )
    : rows.map((row) =>
        chart.headerColumn
          ? { start: { row, column: range.start.column }, end: { row, column: range.start.column } }
          : null,
      );
  const categoryRange =
    chart.type === "scatter"
      ? null
      : byColumns
        ? chart.headerColumn
          ? {
              start: { row: firstRow, column: range.start.column },
              end: { row: range.end.row, column: range.start.column },
            }
          : null
        : chart.headerRow
          ? {
              start: { row: range.start.row, column: firstColumn },
              end: { row: range.start.row, column: range.end.column },
            }
          : null;
  if (
    chart.type !== "column" &&
    allValueRanges.some((span) => !vectorRangeHasOnlyNumericOrBlank(sheet, evaluator, span))
  )
    return;
  // This slice proves text/blank labels, not native date/numeric category axes.
  const labelCells = allNameRanges.flatMap((span) => (span ? [span.start] : []));
  if (categoryRange) {
    for (let row = categoryRange.start.row; row <= categoryRange.end.row; row++)
      for (let column = categoryRange.start.column; column <= categoryRange.end.column; column++)
        labelCells.push({ row, column });
  }
  if (
    labelCells.some((cell) => {
      const value = evaluator.getComputedValue(cell);
      return value !== null && typeof value !== "string";
    })
  )
    return;
  let data = getSheetChartData(
    sheet,
    canCompactRows ? chart : { ...chart, showHidden: true },
    evaluator,
  );
  if (!hasNumericChartPoints(data)) {
    // A filter can hide every number while the underlying chart is still live.
    if (!canCompactRows || data.categories.length >= rows.length) return;
    const full = getSheetChartData(sheet, { ...chart, showHidden: true }, evaluator);
    if (!hasNumericChartPoints(full)) return;
    // Per-point label settings need category indices even while all rows are hidden.
    if (!data.categories.length && chart.labels && chart.elements?.labelScope === "lastCategory")
      data = full;
  }
  if (!data.series.length) return;
  const isScatter = chart.type === "scatter";
  const expectedSeriesCount = isScatter
    ? allValueRanges.length === 1
      ? 2
      : allValueRanges.length
    : undefined;
  let valueRanges = allValueRanges;
  let nameRanges = allNameRanges;
  if (chart.seriesFilter?.hiddenSeriesIds.length && !isScatter) {
    const selectedIndices = data.series.map((entry) => entry.rangeBand?.index);
    if (selectedIndices.some((idx) => idx === undefined)) return;
    const firstBand = byColumns ? firstColumn : firstRow;
    valueRanges = selectedIndices.map((idx) => allValueRanges[idx! - firstBand]!);
    nameRanges = selectedIndices.map((idx) => allNameRanges[idx! - firstBand]!);
  } else if (expectedSeriesCount !== undefined && data.series.length !== expectedSeriesCount) {
    return;
  } else if (!isScatter && data.series.length !== allValueRanges.length) {
    return;
  }
  if (
    (!canCompactRows && data.categories.length !== (byColumns ? rows.length : columns.length)) ||
    [...data.categories, ...data.series.map((series) => series.name)].some(
      (value) => value.length > 32767 || !validXmlText(value),
    )
  )
    return;
  if (isScatter) {
    const hasPhysicalX = allValueRanges.length > 1;
    return {
      data,
      valueRanges: allValueRanges,
      nameRanges: allNameRanges,
      categoryRange: null,
      names: data.series.map((series) => series.name),
      ...(hasPhysicalX
        ? {
            xValueRange: allValueRanges[0]!,
            xValueSheetName: sheet.name,
            xName: data.series[0]!.name,
            xNameRange: allNameRanges[0] ?? null,
            xNumberFormat: data.series[0]!.numberFormat,
          }
        : {
            xValueRange: null,
            xValueLiterals: [...data.series[0]!.values],
          }),
    };
  }
  return {
    data,
    valueRanges,
    nameRanges,
    categoryRange,
    names: data.series.map((series) => series.name),
  };
}

/** Proven ordinary columns/straight marker lines/horizontal bars with live worksheet dependency. */
export function writeXlsxColumnCharts(
  entries: Record<string, Uint8Array>,
  workbook: Workbook,
  report?: CompatibilityReportBuilder,
): void {
  for (const [index, sheet] of [...workbook.sheets.values()].entries()) {
    for (const drawing of sheet.drawings ?? []) {
      if (drawing.kind !== "chart" || drawing.chart.pivotTableId !== undefined) continue;
      const source =
        drawing.rotation === 0 && validXmlText(drawing.name)
          ? ordinaryColumnChartSource(workbook, sheet, drawing.chart)
          : undefined;
      if (!source) {
        report?.add(
          "feature-omitted",
          "warning",
          `${sheet.name}.drawings[${JSON.stringify(drawing.id)}]`,
        );
        continue;
      }
      writeNativeColumnChart(
        entries,
        workbook,
        sheet,
        `xl/worksheets/sheet${index + 1}.xml`,
        drawing,
        source,
        report,
      );
    }
  }
}
