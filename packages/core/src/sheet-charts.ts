import { normalizeExcelDateSystem, type ExcelDateSystem } from "./formula/date-system.js";
import { calendarDateFormat, formatCellNumberValue } from "./number-format.js";
import { readChartComboFeature } from "./chart-combo.js";
import {
  createChartSourceHiddenRowTest,
  normalizeChartSource,
  type ChartSeriesSource,
  type ChartSourceDiagnostic,
} from "./chart-source.js";
import {
  normalizeChartRectangleSeries,
  type ChartRectangleSeries,
  type ChartRangeSeriesBand,
} from "./chart-range-series.js";
import { getChartSourceData } from "./chart-source-data.js";
import { normalizeChartFormat, type ChartFormatSettings } from "./chart-format.js";
import {
  normalizeChartPresentation,
  pieGalleryFields,
  type ChartPresentationSettings,
} from "./chart-presentation.js";
import {
  getCellStyle,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  type CellAddress,
  type CellRange,
  type Sheet,
  type SheetEvaluator,
} from "./workbook.js";
import { normalizeCellNumberFormat, type CellNumberFormat } from "./style.js";
import { readChartSeriesFilter, type ChartSeriesFilter } from "./chart-series-filter.js";

export const chartTypes = [
  "column",
  "combo",
  "bar",
  "line",
  "area",
  "pie",
  "doughnut",
  "scatter",
  "bubble",
  "stock",
  "radar",
  "treemap",
  "sankey",
  "river",
  "wordCloud",
  "rose",
  "funnel",
  "gauge",
  "liquid",
  "waterfall",
  "venn",
] as const;
export type ChartType = (typeof chartTypes)[number];

export type ChartTrendlineType = "none" | "linear" | "exponential" | "movingAverage";
export type ChartErrorBarType = "none" | "standardError" | "percentage" | "standardDeviation";
/** Sparse element layout choices; omission retains the existing chart behavior. */
export type ChartElementSettings = {
  titlePosition?: "none" | "above" | "overlay";
  legendPosition?: "top" | "bottom" | "left" | "right" | "topRight";
  /** False reserves plot space for the legend. */
  legendOverlay?: boolean;
  labelPosition?: "center" | "insideEnd" | "insideBase" | "outsideEnd";
  /** Stored independently of the chart type; unsupported consumers leave it dormant. */
  dataTable?: "none" | "withLegendKeys" | "withoutLegendKeys";
  labelContent?: "value" | "seriesAndValue";
  labelScope?: "all" | "lastCategory" | "lastSeries";
  trendline?: ChartTrendlineType;
  errorBars?: ChartErrorBarType;
};
export type SheetChart = {
  /** Source-owned hidden selections, including retired and inactive identities. */
  seriesFilter?: ChartSeriesFilter;
  /** Sparse identities owned by a live ordinary rectangle, including inactive bands. */
  rectangleSeries?: ChartRectangleSeries;
  /** Ordered live sources, exclusive of rectangle and PivotTable/cache sources. */
  source?: ChartSeriesSource;
  pivotTableId?: string;
  /** Values retained when a PivotTable is removed; no worksheet data dependency. */
  dataCache?: ChartData;
  type: ChartType;
  /** Null means structural edits deleted or split the source range. */
  range: CellRange | null;
  title: string;
  headerRow: boolean;
  headerColumn: boolean;
  seriesBy: "columns" | "rows";
  legend: boolean;
  labels: boolean;
  stacked: boolean;
  showHidden: boolean;
  elements?: ChartElementSettings;
  format?: ChartFormatSettings;
  presentation?: ChartPresentationSettings;
};
function normalizeChartElementSettings(value: unknown): ChartElementSettings {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new TypeError("Invalid chart element settings.");
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype)
    throw new TypeError("Chart element settings must be an ordinary data record.");
  const keys = [
    "titlePosition",
    "legendPosition",
    "legendOverlay",
    "labelPosition",
    "dataTable",
    "labelContent",
    "labelScope",
    "trendline",
    "errorBars",
  ] as const;
  for (const key of keys)
    if (key in value && !Object.hasOwn(value, key))
      throw new TypeError("Chart element settings must be own data fields.");
  const source: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Reflect.ownKeys(value)) {
    const field = Object.getOwnPropertyDescriptor(value, key)!;
    if (typeof key !== "string" || !keys.includes(key as (typeof keys)[number]))
      throw new TypeError("Unknown chart element setting.");
    if (!("value" in field))
      throw new TypeError("Chart element settings require own data fields, not accessors.");
    source[key] = field.value as unknown;
  }
  const result: ChartElementSettings = {};
  if (Object.hasOwn(source, "titlePosition")) {
    if (!["none", "above", "overlay"].includes(source.titlePosition as string))
      throw new RangeError("Invalid chart title position.");
    result.titlePosition = source.titlePosition as ChartElementSettings["titlePosition"];
  }
  if (Object.hasOwn(source, "legendPosition")) {
    if (!["top", "bottom", "left", "right", "topRight"].includes(source.legendPosition as string))
      throw new RangeError("Invalid chart legend position.");
    result.legendPosition = source.legendPosition as ChartElementSettings["legendPosition"];
  }
  if (Object.hasOwn(source, "legendOverlay")) {
    if (typeof source.legendOverlay !== "boolean")
      throw new TypeError("Chart legend overlay must be a boolean.");
    result.legendOverlay = source.legendOverlay;
  }
  if (Object.hasOwn(source, "labelPosition")) {
    if (
      !["center", "insideEnd", "insideBase", "outsideEnd"].includes(source.labelPosition as string)
    )
      throw new RangeError("Invalid chart label position.");
    result.labelPosition = source.labelPosition as ChartElementSettings["labelPosition"];
  }
  if (Object.hasOwn(source, "dataTable")) {
    if (!["none", "withLegendKeys", "withoutLegendKeys"].includes(source.dataTable as string))
      throw new RangeError("Invalid chart data table choice.");
    result.dataTable = source.dataTable as ChartElementSettings["dataTable"];
  }
  if (Object.hasOwn(source, "labelContent")) {
    if (!["value", "seriesAndValue"].includes(source.labelContent as string))
      throw new RangeError("Invalid chart label content.");
    result.labelContent = source.labelContent as ChartElementSettings["labelContent"];
  }
  if (Object.hasOwn(source, "labelScope")) {
    if (!["all", "lastCategory", "lastSeries"].includes(source.labelScope as string))
      throw new RangeError("Invalid chart label scope.");
    result.labelScope = source.labelScope as ChartElementSettings["labelScope"];
  }
  if (Object.hasOwn(source, "trendline")) {
    if (!["none", "linear", "exponential", "movingAverage"].includes(source.trendline as string))
      throw new RangeError("Invalid chart trendline type.");
    result.trendline = source.trendline as ChartTrendlineType;
  }
  if (Object.hasOwn(source, "errorBars")) {
    if (
      !["none", "standardError", "percentage", "standardDeviation"].includes(
        source.errorBars as string,
      )
    )
      throw new RangeError("Invalid chart error bar type.");
    result.errorBars = source.errorBars as ChartErrorBarType;
  }
  return result;
}
export function normalizeSheetChart(chart: SheetChart): SheetChart {
  readChartComboFeature(chart);
  const seriesFilter = readChartSeriesFilter(chart);
  let rectangleSeriesValue: unknown;
  const hasRectangleSeries = !!chart && typeof chart === "object" && "rectangleSeries" in chart;
  if (hasRectangleSeries) {
    const field = Object.getOwnPropertyDescriptor(chart, "rectangleSeries");
    if (!field || !("value" in field) || field.value === undefined)
      throw new TypeError(
        "Chart rectangle series must be an explicit own data field, not an accessor.",
      );
    rectangleSeriesValue = field.value as unknown;
  }
  let presentation: ChartPresentationSettings | undefined;
  if (chart && typeof chart === "object" && "presentation" in chart) {
    const field = Object.getOwnPropertyDescriptor(chart, "presentation");
    if (!field || !("value" in field))
      throw new TypeError("Chart presentation must be an own data field, not an accessor.");
    const settings = normalizeChartPresentation(field.value);
    presentation = settings;
    if (settings.stockStyle && chart.type !== "stock")
      throw new RangeError("Stock subtypes require a stock chart.");
    if (settings.pieStyle && chart.type !== "pie")
      throw new RangeError("Pie subtypes require a pie chart.");
    if (
      (settings.pieLabels ||
        settings.pieExploded ||
        pieGalleryFields.some((key) => Object.hasOwn(settings, key))) &&
      chart.type !== "pie" &&
      chart.type !== "doughnut"
    )
      throw new RangeError("Pie appearance requires a pie or doughnut chart.");
    if ((settings.doughnutHole !== undefined || settings.doughnutRim) && chart.type !== "doughnut")
      throw new RangeError("Ring geometry requires a doughnut chart.");
    if (settings.bubbleShading && chart.type !== "bubble")
      throw new RangeError("Bubble shading requires a bubble chart.");
    if (settings.scatterStyle !== undefined && chart.type !== "scatter")
      throw new RangeError("XY scatter styles require a scatter chart.");
    if (
      settings.percentStacked === true &&
      (chart.stacked !== true || !["column", "bar", "line", "area"].includes(chart.type))
    )
      throw new RangeError("Percent stacking requires a stacked column, bar, line or area chart.");
    if (settings.lineMarkers !== undefined && chart.type !== "line")
      throw new RangeError("Line markers require a line chart.");
  }
  let source: ChartSeriesSource | undefined;
  if (chart && typeof chart === "object" && "source" in chart) {
    const field = Object.getOwnPropertyDescriptor(chart, "source");
    if (!field || !("value" in field))
      throw new TypeError("Chart source must be an own data field, not an accessor.");
    source = normalizeChartSource(field.value);
  }
  let elements: ChartElementSettings | undefined;
  if (chart && typeof chart === "object" && "elements" in chart) {
    const field = Object.getOwnPropertyDescriptor(chart, "elements");
    if (!field || !("value" in field))
      throw new TypeError("Chart elements must be an own data field, not an accessor.");
    elements = normalizeChartElementSettings(field.value);
  }
  let format: ChartFormatSettings | undefined;
  if (chart && typeof chart === "object" && "format" in chart) {
    const field = Object.getOwnPropertyDescriptor(chart, "format");
    if (!field || !("value" in field))
      throw new TypeError("Chart format must be an own data field, not an accessor.");
    format = normalizeChartFormat(field.value);
  }
  if (
    !chart ||
    (chart.type === "combo" && chart.stacked !== false) ||
    (source !== undefined &&
      (chart.range !== null ||
        chart.pivotTableId !== undefined ||
        chart.dataCache !== undefined ||
        !["column", "bar", "line", "area", "radar", "combo"].includes(chart.type))) ||
    (chart.pivotTableId !== undefined && chart.dataCache !== undefined) ||
    (chart.pivotTableId !== undefined &&
      (typeof chart.pivotTableId !== "string" || !chart.pivotTableId.trim())) ||
    !chartTypes.includes(chart.type) ||
    typeof chart.title !== "string" ||
    chart.title.length > 1000 ||
    !["columns", "rows"].includes(chart.seriesBy) ||
    ["headerRow", "headerColumn", "legend", "labels", "stacked", "showHidden"].some(
      (key) => typeof chart[key as keyof SheetChart] !== "boolean",
    )
  )
    throw new RangeError("Invalid chart.");
  const range = chart.range;
  if (
    range !== null &&
    (!range ||
      !range.start ||
      !range.end ||
      [range.start.row, range.start.column, range.end.row, range.end.column].some(
        (index) => !Number.isInteger(index) || index < 0,
      ) ||
      range.end.row >= MAX_SHEET_ROWS ||
      range.end.column >= MAX_SHEET_COLUMNS ||
      range.start.row > range.end.row ||
      range.start.column > range.end.column ||
      (range.end.row - range.start.row + 1) * (range.end.column - range.start.column + 1) > 10000)
  )
    throw new RangeError("Chart source must contain at most 10,000 cells.");
  if (chart.type === "combo" && range !== null) {
    const axis = chart.seriesBy === "rows" ? "row" : "column";
    const header = chart.seriesBy === "rows" ? chart.headerRow : chart.headerColumn;
    if (range.end[axis] - range.start[axis] + 1 - Number(header) > 256)
      throw new RangeError("Chart combo physical series budget exceeded.");
  }
  if (
    hasRectangleSeries &&
    (range === null ||
      source !== undefined ||
      chart.pivotTableId !== undefined ||
      chart.dataCache !== undefined)
  )
    throw new RangeError("Chart rectangle series require an ordinary live rectangle source.");
  const rectangleSeries = hasRectangleSeries
    ? normalizeChartRectangleSeries(rectangleSeriesValue, range!)
    : undefined;
  return {
    ...(seriesFilter !== undefined ? { seriesFilter } : {}),
    ...(rectangleSeries !== undefined ? { rectangleSeries } : {}),
    ...(source !== undefined ? { source } : {}),
    ...(chart.pivotTableId ? { pivotTableId: chart.pivotTableId } : {}),
    ...(chart.dataCache !== undefined
      ? { dataCache: normalizeChartDataCache(chart.dataCache) }
      : {}),
    type: chart.type,
    range: range ? { start: { ...range.start }, end: { ...range.end } } : null,
    title: chart.title,
    headerRow: chart.headerRow,
    headerColumn: chart.headerColumn,
    seriesBy: chart.seriesBy,
    legend: chart.legend,
    labels: chart.labels,
    stacked: chart.stacked,
    showHidden: chart.showHidden,
    ...(elements !== undefined ? { elements } : {}),
    ...(format !== undefined ? { format } : {}),
    ...(presentation !== undefined ? { presentation } : {}),
  };
}
export type ChartSeries = {
  /** Transient physical selection descriptor, never persisted in static caches. */
  rangeBand?: ChartRangeSeriesBand;
  id?: string;
  colorIndex?: number;
  name: string;
  values: Array<number | null>;
  numberFormat?: CellNumberFormat;
};
export type StockDateAxis = {
  values: Array<number | null>;
  format: Extract<CellNumberFormat, { kind: "date" }>;
  dateSystem: ExcelDateSystem;
};
export type ChartData = {
  stockDateAxis?: StockDateAxis;
  /** Derived only; not part of static caches or snapshots. */
  diagnostics?: ChartSourceDiagnostic[];
  categories: string[];
  series: ChartSeries[];
  records: Array<Array<string | number | null>>;
};
/** Validate and clone persisted static chart values at the document boundary. */
export function normalizeChartDataCache(data: ChartData): ChartData {
  const text = (value: unknown): value is string =>
    typeof value === "string" && value.length <= 32767;
  const number = (value: unknown): value is number | null =>
    value === null || (typeof value === "number" && Number.isFinite(value));
  if (
    !data ||
    !Array.isArray(data.categories) ||
    !data.categories.every(text) ||
    !Array.isArray(data.series) ||
    !Array.isArray(data.records) ||
    data.categories.length > 10000 ||
    data.series.length > 10000 ||
    data.records.length > 10000 ||
    data.categories.length * Math.max(1, data.series.length) > 10000 ||
    data.series.some(
      (entry) =>
        !entry ||
        !text(entry.name) ||
        !Array.isArray(entry.values) ||
        entry.values.length !== data.categories.length ||
        !entry.values.every(number),
    ) ||
    data.records.some(
      (row) => !Array.isArray(row) || row.some((value) => !text(value) && !number(value)),
    ) ||
    data.records.reduce((count, row) => count + row.length, 0) > 10000
  )
    throw new RangeError("Invalid cached chart data.");
  let stockDateAxis: StockDateAxis | undefined;
  if (data.stockDateAxis !== undefined) {
    const axis = data.stockDateAxis,
      format = normalizeCellNumberFormat(axis.format);
    if (
      format.kind !== "date" ||
      !Array.isArray(axis.values) ||
      axis.values.length !== data.categories.length ||
      !axis.values.every(number)
    )
      throw new RangeError("Invalid stock date axis cache.");
    stockDateAxis = {
      values: [...axis.values],
      format,
      dateSystem: normalizeExcelDateSystem(axis.dateSystem),
    };
  }
  return {
    categories: [...data.categories],
    ...(stockDateAxis ? { stockDateAxis } : {}),
    series: data.series.map((entry) => ({
      name: entry.name,
      values: [...entry.values],
      ...(entry.numberFormat !== undefined
        ? { numberFormat: normalizeCellNumberFormat(entry.numberFormat) }
        : {}),
    })),
    records: data.records.map((row) => [...row]),
  };
}
/** Existing unfiltered source derivation, including worksheet-hidden masks and diagnostics. */
export function getSheetChartSourceData(
  sheet: Sheet,
  chart: SheetChart,
  evaluator: SheetEvaluator,
  resolveSheet?: (sheetId: string) => Sheet | undefined,
): ChartData {
  // Validate raw new-feature ownership before any legacy source/cache reads.
  readChartComboFeature(chart);
  readChartSeriesFilter(chart);
  if ("source" in chart)
    return getChartSourceData(sheet, normalizeSheetChart(chart), evaluator, resolveSheet);
  if (chart.dataCache !== undefined) return normalizeChartDataCache(chart.dataCache);
  if (chart.pivotTableId) {
    const pivot = sheet.pivotTables?.find((table) => table.id === chart.pivotTableId);
    const range = pivot?.outputRange;
    if (!pivot || !range) return { categories: [], series: [], records: [] };
    const useDataOnRows = pivot.dataOnRows === true && pivot.values.length > 0;
    const labelColumns =
      pivot.resultLayout?.labelColumns ??
      (pivot.presentation?.layout === "compact"
        ? 1
        : Math.max(1, pivot.rowFields.length + (useDataOnRows ? 1 : 0)));
    const endRow =
      range.end.row -
      (pivot.rowTotals && pivot.rowFields.length ? (useDataOnRows ? pivot.values.length : 1) : 0);
    const endColumn =
      range.end.column -
      (pivot.columnTotals && pivot.columnFields.length
        ? useDataOnRows
          ? 1
          : pivot.values.length
        : 0);
    const rawCount =
      pivot.dataCache?.headers.length ??
      (pivot.source ? pivot.source.end.column - pivot.source.start.column + 1 : 0);
    const calcBase = Math.max(rawCount, ...(pivot.groups?.map((group) => group.field + 1) ?? [0]));
    const measureFormat = (measure: (typeof pivot.values)[number] | undefined) => {
      if (!measure) return undefined;
      if (measure.numberFormat) return measure.numberFormat;
      const calcField =
        measure.calculatedField !== undefined
          ? pivot.calculatedFields?.find(
              (entry) =>
                entry.name.trim().toLowerCase() === measure.calculatedField!.trim().toLowerCase(),
            )
          : measure.field >= calcBase
            ? pivot.calculatedFields?.[measure.field - calcBase]
            : undefined;
      if (calcField?.numberFormat) return calcField.numberFormat;
      const displayType = measure.display?.type;
      return displayType?.startsWith("percent") || displayType === "percentDiff"
        ? { kind: "custom" as const, code: "0.00%" }
        : undefined;
    };
    const sharedRowMeasureFormat = (() => {
      if (!useDataOnRows || !pivot.values.length) return undefined;
      const first = measureFormat(pivot.values[0]);
      if (!first) return undefined;
      return pivot.values.every(
        (value) => JSON.stringify(measureFormat(value)) === JSON.stringify(first),
      )
        ? first
        : undefined;
    })();
    const categories: string[] = [];
    const series: ChartSeries[] = [];
    const records: ChartData["records"] = [];
    const sourceColumns: number[] = [];
    for (let column = range.start.column + labelColumns; column <= endColumn; column++) {
      if (!chart.showHidden && sheet.hiddenColumns?.has(column)) continue;
      sourceColumns.push(column);
      const numberFormat = useDataOnRows
        ? sharedRowMeasureFormat
        : measureFormat(
            pivot.values[(column - range.start.column - labelColumns) % pivot.values.length],
          );
      series.push({
        ...(numberFormat ? { numberFormat: { ...numberFormat } } : {}),
        name:
          pivot.resultLayout?.seriesLabels?.[column - range.start.column - labelColumns] ??
          String(
            evaluator.getComputedValue({
              row: range.start.row + (pivot.resultLayout?.headerRows ?? 1) - 1,
              column,
            }) ?? "",
          ),
        values: [],
      });
    }
    const dataRows =
      pivot.resultLayout?.dataRows ??
      Array.from({ length: Math.max(0, endRow - range.start.row) }, (_, index) => index + 1);
    for (const [rowIndex, offset] of dataRows.entries()) {
      const row = range.start.row + offset;
      if (row > range.end.row || (!chart.showHidden && sheet.hiddenRows?.has(row))) continue;
      const name =
        pivot.resultLayout?.rowLabels[rowIndex] ??
        Array.from({ length: labelColumns }, (_, index) =>
          String(evaluator.getComputedValue({ row, column: range.start.column + index }) ?? ""),
        ).join(" / ");
      categories.push(name);
      const record: Array<string | number | null> = [name];
      series.forEach((entry, index) => {
        const value = evaluator.getComputedValue({
          row,
          column: sourceColumns[index]!,
        });
        const number = typeof value === "number" && Number.isFinite(value) ? value : null;
        entry.values.push(number);
        record.push(number);
      });
      records.push(record);
    }
    return { categories, series, records };
  }
  const normalized = normalizeSheetChart(chart);
  const { range } = normalized;
  if (!range) return { categories: [], series: [], records: [] };
  const isRowHidden = chart.showHidden
    ? undefined
    : createChartSourceHiddenRowTest(sheet, evaluator);
  const rows: number[] = [];
  const columns: number[] = [];
  for (let row = range.start.row + (chart.headerRow ? 1 : 0); row <= range.end.row; row++)
    if (!isRowHidden?.(row)) rows.push(row);
  for (
    let column = range.start.column + (chart.headerColumn ? 1 : 0);
    column <= range.end.column;
    column++
  )
    if (chart.showHidden || !sheet.hiddenColumns?.has(column)) columns.push(column);
  const read = (row: number, column: number): string | number | null => {
    const value = evaluator.getComputedValue({ row, column });
    return typeof value === "string" || (typeof value === "number" && Number.isFinite(value))
      ? value
      : null;
  };
  const records = rows.map((row) => {
    const record: Array<string | number | null> = [];
    for (let column = range.start.column; column <= range.end.column; column++)
      record.push(read(row, column));
    return record;
  });
  const hasSharedX = (chart.seriesBy === "rows" ? rows : columns).length > 1;
  function readBand(
    index: number,
    addresses: CellAddress[],
  ): Pick<ChartSeries, "values" | "numberFormat"> {
    const samples = addresses.map((address) => {
      if (chart.type !== "stock") return read(address.row, address.column);
      const value = evaluator.getComputedValue(address);
      if (typeof value === "boolean") return Number(value);
      if (typeof value === "string") return 0;
      return typeof value === "number" && Number.isFinite(value) ? value : null;
    });
    if (
      chart.type === "scatter" &&
      hasSharedX &&
      index === 0 &&
      samples.some((v) => typeof v === "string" && v !== "")
    )
      return { values: samples.map((_, i) => i + 1) };
    const values = samples.map((v) => (typeof v === "number" ? v : null));
    const formats = addresses.flatMap((address, i) =>
      values[i] === null ? [] : [getCellStyle(sheet, address)?.numberFormat],
    );
    const first = formats[0];
    return {
      values,
      ...(first && formats.every((f) => JSON.stringify(f) === JSON.stringify(first))
        ? { numberFormat: { ...first } }
        : {}),
    };
  }
  function xySeries(series: ChartSeries[]): ChartSeries[] {
    if (chart.type !== "scatter" || series.length !== 1) return series;
    return [{ name: "X", values: series[0]!.values.map((_, i) => i + 1) }, ...series];
  }
  const identities = ["column", "bar", "line", "area", "radar", "combo"].includes(chart.type)
    ? new Map(
        (normalized.rectangleSeries?.[chart.seriesBy] ?? []).map((entry) => [
          entry.index,
          entry.id,
        ]),
      )
    : undefined;
  const identity = (index: number) =>
    identities === undefined
      ? {}
      : {
          rangeBand: { seriesBy: chart.seriesBy, index },
          ...(identities.has(index) ? { id: identities.get(index)! } : {}),
        };
  function categoryBand(
    addresses: CellAddress[],
    hasLabels: boolean,
  ): Pick<ChartData, "categories" | "stockDateAxis"> {
    if (!hasLabels) return { categories: addresses.map((_, i) => String(i + 1)) };
    const values = addresses.map((address) => read(address.row, address.column));
    if (chart.type === "stock") {
      const first = values.findIndex((value) => value !== null);
      const format =
        first >= 0
          ? calendarDateFormat(getCellStyle(sheet, addresses[first]!)?.numberFormat)
          : undefined;
      if (
        format?.kind === "date" &&
        values.every((value): value is number | null => value === null || typeof value === "number")
      ) {
        const dateSystem = evaluator.dateSystem ?? "1900";
        return {
          categories: values.map((value) =>
            value === null ? "" : formatCellNumberValue(value, format, { dateSystem }).text,
          ),
          stockDateAxis: { values, format: { ...format }, dateSystem },
        };
      }
    }
    return { categories: values.map((value) => String(value ?? "")) };
  }
  if (chart.seriesBy === "rows")
    return {
      ...categoryBand(
        columns.map((column) => ({ row: range.start.row, column })),
        chart.headerRow,
      ),
      series: xySeries(
        rows.map((row, index) => ({
          ...identity(row),
          ...readBand(
            index,
            columns.map((column) => ({ row, column })),
          ),
          name: chart.headerColumn
            ? String(read(row, range.start.column) ?? "")
            : `Series ${index + 1}`,
        })),
      ),
      records,
    };
  return {
    ...categoryBand(
      rows.map((row) => ({ row, column: range.start.column })),
      chart.headerColumn,
    ),
    series: xySeries(
      columns.map((column, index) => ({
        ...identity(column),
        ...readBand(
          index,
          rows.map((row) => ({ row, column })),
        ),
        name: chart.headerRow ? String(read(range.start.row, column) ?? "") : `Series ${index + 1}`,
      })),
    ),
    records,
  };
}

/** Validate every source first, then project active source IDs without document writes. */
export function getSheetChartData(
  sheet: Sheet,
  chart: SheetChart,
  evaluator: SheetEvaluator,
  resolveSheet?: (sheetId: string) => Sheet | undefined,
): ChartData {
  const filter = readChartSeriesFilter(chart);
  const source = getSheetChartSourceData(sheet, chart, evaluator, resolveSheet);
  if (
    !filter?.hiddenSeriesIds.length ||
    !["column", "bar", "line", "area", "radar", "combo"].includes(chart.type)
  )
    return source;
  const hidden = new Set(filter.hiddenSeriesIds);
  const retained = source.series.flatMap((entry, index) =>
    entry.id !== undefined && hidden.has(entry.id) ? [] : [index],
  );
  if (retained.length === source.series.length) return source;
  return {
    ...source,
    series: retained.map((index) => {
      const entry = source.series[index]!;
      return chart.source === undefined ? { ...entry, colorIndex: index } : entry;
    }),
    // Rectangle records retain the historical row orientation. Explicit records
    // are category + series columns, so their projection follows the same mask.
    records:
      chart.source === undefined
        ? source.records
        : source.records.map((record) => [
            record[0]!,
            ...retained.map((index) => record[index + 1]!),
          ]),
  };
}
