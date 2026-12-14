import {
  normalizePivotGroups,
  refreshPivotGroupBounds,
  groupPivotRecords,
  getPivotGroupLabels,
  type PivotFieldGroup,
} from "./pivot-groups.js";
export {
  getPivotGroupLabels,
  getPivotGroupedValue,
  type PivotFieldGroup,
  type PivotDateGroupUnit,
} from "./pivot-groups.js";
import { normalizeCellNumberFormat, type CellNumberFormat } from "./style.js";
import {
  createPivotDisplayCache,
  displayPivotValue,
  normalizePivotValueDisplay,
} from "./pivot-value-display.js";
import { createFormulaError, isFormulaError, type FormulaValue } from "./formula/types.js";
import { doesSheetFilterColumnMatch, getSheetFilterValue } from "./filter-values.js";
import {
  evaluatePivotFormula,
  getPivotFormulaReferences,
  normalizePivotCalculatedFields,
  normalizePivotCalculatedItems,
  parsePivotFormula,
  type PivotCalculatedField,
  type PivotCalculatedItem,
} from "./pivot-calculated.js";
export {
  evaluatePivotFormula,
  normalizePivotCalculatedFields,
  normalizePivotCalculatedItems,
  parsePivotFormula,
  type PivotCalculatedField,
  type PivotCalculatedItem,
} from "./pivot-calculated.js";
import {
  MAX_SHEET_ROWS,
  MAX_SHEET_COLUMNS,
  createWorkbookEvaluator,
  type CellAddress,
  type CellRange,
  type CellValue,
  type Workbook,
  type SheetTable,
} from "./workbook.js";
import {
  filterPivotRecords,
  normalizePivotAxisFilters,
  type PivotAxisFilter,
} from "./pivot-filters.js";
import {
  addPivotValue,
  createPivotAccumulator,
  getPivotAggregateValue,
  type PivotAccumulator,
} from "./pivot-aggregate.js";
export type { PivotAxisFilter, PivotLabelCondition, PivotValueCondition } from "./pivot-filters.js";
export const PIVOT_AGGREGATES = [
  "sum",
  "count",
  "average",
  "max",
  "min",
  "product",
  "countNums",
  "stdev",
  "stdevp",
  "var",
  "varp",
  "distinctCount",
] as const;
export type PivotAggregate = (typeof PIVOT_AGGREGATES)[number];
export const PIVOT_DISPLAY_TYPES = [
  "normal",
  "percentOfTotal",
  "percentOfCol",
  "percentOfRow",
  "percent",
  "percentOfParentRow",
  "percentOfParentCol",
  "percentOfParent",
  "difference",
  "percentDiff",
  "runTotal",
  "percentOfRunningTotal",
  "rankAscending",
  "rankDescending",
  "index",
] as const;
export type PivotDisplayType = (typeof PIVOT_DISPLAY_TYPES)[number];
export type PivotValueDisplay = {
  type: PivotDisplayType;
  baseField?: number;
  baseItem?: { kind: "previous" | "next" } | { kind: "value"; value: CellValue };
};
export type PivotValueField = {
  field: number;
  calculatedField?: string;
  aggregate: PivotAggregate;
  caption: string;
  numberFormat?: CellNumberFormat;
  display?: PivotValueDisplay;
};
export type PivotFilter = { field: number; values: CellValue[]; all?: boolean };
export type PivotPresentation = {
  layout: "compact" | "outline" | "tabular";
  subtotals: "off" | "top" | "bottom";
  repeatLabels: boolean;
  blankRows: boolean;
  rowHeaders: boolean;
  columnHeaders: boolean;
  bandedRows: boolean;
  bandedColumns: boolean;
};
export type PivotFieldSort = {
  axis: "rows" | "columns";
  field: number;
  order: "ascending" | "descending" | "manual";
  measure?: number;
  /** Explicit field-member order; unseen members follow in source order. */
  members?: CellValue[];
};
export type PivotResultLayout = {
  labelColumns: number;
  dataRows: number[];
  rowLabels: string[];
  headerRows?: number;
  rowFieldIndices?: Array<number | null>;
  valueRows?: number[];
  seriesLabels?: string[];
  rowMeasureIndices?: Array<number | null>;
};
export type PivotReportLayout = {
  rowLabel: string;
  columnLabel: string;
  allLabel: string;
  multipleLabel: string;
  fillColor?: string;
  borderColor?: string;
};
export type PivotSourceRange = {
  sheetId: string;
  range: CellRange | null;
  label: string;
  pageItems?: string[];
};
export type PivotConsolidation = {
  ranges: PivotSourceRange[];
  /** Row, column, value and source-area field captions. */
  labels: string[];
  pageFields?: { mode: "single" | "custom"; count: number };
};
export type PivotDataCache = { headers: string[]; records: FormulaValue[][] };
export type SheetPivotTable = {
  dataCache?: PivotDataCache;
  groups?: PivotFieldGroup[];
  calculatedFields?: PivotCalculatedField[];
  calculatedItems?: PivotCalculatedItem[];
  id: string;
  name: string;
  sourceSheetId: string;
  /** Explicit table identity; absent bindings retain fixed-range semantics. */
  sourceTableId?: string;
  source: CellRange | null;
  consolidation?: PivotConsolidation;
  reportLayout?: PivotReportLayout;
  axisFilters?: PivotAxisFilter[];
  sortFields?: PivotFieldSort[];
  anchor: CellAddress;
  outputRange: CellRange | null;
  rowFields: number[];
  columnFields: number[];
  values: PivotValueField[];
  filters: PivotFilter[];
  dataOnRows?: boolean;
  dataPosition?: number;
  rowTotals: boolean;
  columnTotals: boolean;
  includeHidden: boolean;
  sort: "source" | "ascending" | "descending";
  totalLabel: string;
  emptyLabel: string;
  styleId?: string;
  presentation?: PivotPresentation;
  resultLayout?: PivotResultLayout;
};
export const MAX_PIVOT_SOURCE_CELLS = 100000;
export const MAX_PIVOT_OUTPUT_CELLS = 10000;
/** Consolidation expands each physical value into at most seven logical fields. */
export const MAX_PIVOT_CACHE_CELLS = MAX_PIVOT_SOURCE_CELLS * 7;
const validAddress = (a: CellAddress) =>
  !!a &&
  Number.isInteger(a.row) &&
  Number.isInteger(a.column) &&
  a.row >= 0 &&
  a.row < MAX_SHEET_ROWS &&
  a.column >= 0 &&
  a.column < MAX_SHEET_COLUMNS;
function cloneRange(range: CellRange | null): CellRange | null {
  if (range === null) return null;
  if (
    !range ||
    !validAddress(range.start) ||
    !validAddress(range.end) ||
    range.start.row > range.end.row ||
    range.start.column > range.end.column
  )
    throw new RangeError("Invalid pivot range.");
  return { start: { ...range.start }, end: { ...range.end } };
}
const text = (value: unknown, max = 200) =>
  typeof value === "string" && !!value.trim() && value.length <= max;
const primitive = (value: unknown): value is CellValue =>
  value === null ||
  typeof value === "string" ||
  typeof value === "boolean" ||
  (typeof value === "number" && Number.isFinite(value));
export function normalizePivotTable(table: SheetPivotTable): SheetPivotTable {
  if (
    !table ||
    !text(table.id) ||
    !text(table.name) ||
    !text(table.sourceSheetId) ||
    !validAddress(table.anchor) ||
    !Array.isArray(table.rowFields) ||
    !Array.isArray(table.columnFields) ||
    !Array.isArray(table.values) ||
    table.values.length > 16 ||
    !Array.isArray(table.filters) ||
    table.filters.length > 128 ||
    !["source", "ascending", "descending"].includes(table.sort) ||
    (table.dataOnRows !== undefined && typeof table.dataOnRows !== "boolean") ||
    (table.dataPosition !== undefined &&
      (!Number.isInteger(table.dataPosition) ||
        table.dataPosition < 0 ||
        table.dataPosition > (table.dataOnRows ? table.rowFields.length : 32))) ||
    [table.rowTotals, table.columnTotals, table.includeHidden].some(
      (value) => typeof value !== "boolean",
    ) ||
    !text(table.totalLabel) ||
    !text(table.emptyLabel) ||
    (table.styleId !== undefined && !text(table.styleId)) ||
    (table.sourceTableId !== undefined &&
      (!text(table.sourceTableId) || table.consolidation !== undefined))
  )
    throw new RangeError("Invalid pivot table.");
  const dataCache = table.dataCache;
  if (
    dataCache !== undefined &&
    (!dataCache ||
      !Array.isArray(dataCache.headers) ||
      !dataCache.headers.length ||
      dataCache.headers.length > MAX_SHEET_COLUMNS ||
      dataCache.headers.some((header) => !text(header, 32767)) ||
      !Array.isArray(dataCache.records) ||
      (dataCache.records.length + 1) * dataCache.headers.length > MAX_PIVOT_CACHE_CELLS ||
      dataCache.records.some(
        (record) =>
          !Array.isArray(record) ||
          record.length !== dataCache.headers.length ||
          record.some((value) => !primitive(value) && !isFormulaError(value)),
      ))
  )
    throw new RangeError("Invalid pivot data cache.");
  const presentation = table.presentation;
  if (
    presentation &&
    (!["compact", "outline", "tabular"].includes(presentation.layout) ||
      !["off", "top", "bottom"].includes(presentation.subtotals) ||
      [
        presentation.repeatLabels,
        presentation.blankRows,
        presentation.rowHeaders,
        presentation.columnHeaders,
        presentation.bandedRows,
        presentation.bandedColumns,
      ].some((value) => typeof value !== "boolean"))
  )
    throw new RangeError("Invalid pivot presentation.");
  const resultLayout = table.resultLayout;
  if (
    resultLayout &&
    (!Number.isInteger(resultLayout.labelColumns) ||
      resultLayout.labelColumns < 1 ||
      resultLayout.labelColumns > 33 ||
      !Array.isArray(resultLayout.dataRows) ||
      !Array.isArray(resultLayout.rowLabels) ||
      resultLayout.dataRows.length !== resultLayout.rowLabels.length ||
      resultLayout.dataRows.length > MAX_PIVOT_OUTPUT_CELLS ||
      resultLayout.dataRows.some(
        (row, index) =>
          !Number.isInteger(row) ||
          row < 1 ||
          row >= MAX_PIVOT_OUTPUT_CELLS ||
          (index > 0 && row <= resultLayout.dataRows[index - 1]!),
      ) ||
      resultLayout.rowLabels.some((label) => typeof label !== "string" || label.length > 1048576) ||
      (resultLayout.valueRows !== undefined &&
        (!Array.isArray(resultLayout.valueRows) ||
          resultLayout.valueRows.length > MAX_PIVOT_OUTPUT_CELLS ||
          resultLayout.valueRows.some(
            (row, index) =>
              !Number.isInteger(row) ||
              row < 1 ||
              row >= MAX_PIVOT_OUTPUT_CELLS ||
              (index > 0 && row <= resultLayout.valueRows![index - 1]!),
          ))) ||
      (resultLayout.rowFieldIndices !== undefined &&
        (!Array.isArray(resultLayout.rowFieldIndices) ||
          resultLayout.rowFieldIndices.length > MAX_PIVOT_OUTPUT_CELLS ||
          resultLayout.rowFieldIndices.some(
            (index) => index !== null && (!Number.isInteger(index) || index < 0 || index > 32),
          ))) ||
      (resultLayout.rowMeasureIndices !== undefined &&
        (!Array.isArray(resultLayout.rowMeasureIndices) ||
          resultLayout.rowMeasureIndices.length > MAX_PIVOT_OUTPUT_CELLS ||
          resultLayout.rowMeasureIndices.some(
            (index) => index !== null && (!Number.isInteger(index) || index < 0 || index >= 16),
          ))) ||
      (resultLayout.headerRows !== undefined &&
        (!Number.isInteger(resultLayout.headerRows) ||
          resultLayout.headerRows < 1 ||
          resultLayout.headerRows > MAX_PIVOT_OUTPUT_CELLS)) ||
      (resultLayout.seriesLabels !== undefined &&
        (!Array.isArray(resultLayout.seriesLabels) ||
          resultLayout.seriesLabels.length > MAX_PIVOT_OUTPUT_CELLS ||
          resultLayout.seriesLabels.some(
            (label) => typeof label !== "string" || label.length > 1048576,
          ))))
  )
    throw new RangeError("Invalid pivot result layout.");
  const reportLayout = table.reportLayout;
  if (
    reportLayout !== undefined &&
    (!reportLayout ||
      [
        reportLayout.rowLabel,
        reportLayout.columnLabel,
        reportLayout.allLabel,
        reportLayout.multipleLabel,
      ].some((label) => !text(label)))
  )
    throw new RangeError("Invalid pivot report layout.");
  if (
    reportLayout &&
    [reportLayout.fillColor, reportLayout.borderColor].some(
      (color) => color !== undefined && !/^#[0-9a-f]{6}$/i.test(color),
    )
  )
    throw new RangeError("Invalid pivot report colors.");
  const axisFilters = normalizePivotAxisFilters(table);
  const sortFields = table.sortFields;
  if (
    sortFields !== undefined &&
    (!Array.isArray(sortFields) ||
      sortFields.length > 64 ||
      sortFields.some(
        (rule) =>
          !rule ||
          !["rows", "columns"].includes(rule.axis) ||
          !(rule.axis === "rows" ? table.rowFields : table.columnFields).includes(rule.field) ||
          !["ascending", "descending", "manual"].includes(rule.order) ||
          (rule.order === "manual"
            ? rule.measure !== undefined ||
              !Array.isArray(rule.members) ||
              rule.members.length > 10000 ||
              Array.from(rule.members).some(
                (value) => !primitive(value) || (typeof value === "string" && value.length > 32767),
              ) ||
              new Set(rule.members.map((value) => JSON.stringify(valueKey(value)))).size !==
                rule.members.length
            : rule.members !== undefined) ||
          (rule.measure !== undefined &&
            (!Number.isInteger(rule.measure) ||
              rule.measure < 0 ||
              rule.measure >= table.values.length)),
      ) ||
      new Set(sortFields.map((rule) => `${rule.axis}:${rule.field}`)).size !== sortFields.length)
  )
    throw new RangeError("Invalid pivot field sort.");
  const consolidation = table.consolidation;
  const pageFields = consolidation?.pageFields;
  if (
    pageFields !== undefined &&
    (!pageFields ||
      !["single", "custom"].includes(pageFields.mode) ||
      !Number.isInteger(pageFields.count) ||
      pageFields.count < 0 ||
      pageFields.count > 4 ||
      (pageFields.mode === "single" && pageFields.count !== 1))
  )
    throw new RangeError("Invalid consolidation page fields.");
  if (
    consolidation !== undefined &&
    (!consolidation ||
      !Array.isArray(consolidation.ranges) ||
      !consolidation.ranges.length ||
      consolidation.ranges.length > 128 ||
      !Array.isArray(consolidation.labels) ||
      consolidation.labels.length !== 3 + (pageFields?.count ?? 1) ||
      consolidation.labels.some((label) => !text(label)) ||
      new Set(consolidation.labels).size !== consolidation.labels.length ||
      consolidation.ranges.some(
        (area) =>
          !area ||
          !text(area.sheetId) ||
          !text(area.label) ||
          (pageFields !== undefined &&
            (!Array.isArray(area.pageItems) ||
              area.pageItems.length !== pageFields.count ||
              area.pageItems.some((item) => !text(item)))) ||
          (pageFields === undefined && area.pageItems !== undefined),
      ))
  )
    throw new RangeError("Invalid pivot consolidation.");
  const ranges = consolidation?.ranges.map((area) => ({
    sheetId: area.sheetId,
    range: cloneRange(area.range),
    label: area.label,
    ...(area.pageItems ? { pageItems: [...area.pageItems] } : {}),
  }));
  const source = ranges ? ranges[0]!.range : cloneRange(table.source);
  const width = consolidation
    ? consolidation.labels.length
    : source
      ? source.end.column - source.start.column + 1
      : table.sourceTableId !== undefined && dataCache
        ? dataCache.headers.length
        : MAX_SHEET_COLUMNS;
  if (dataCache && (source || consolidation) && dataCache.headers.length !== width)
    throw new RangeError("Invalid pivot cache field count.");
  const groups = normalizePivotGroups(table.groups, width);
  const groupFieldSet = new Set(groups?.map((group) => group.field) ?? []);
  const field = (index: number) =>
    Number.isInteger(index) && ((index >= 0 && index < width) || groupFieldSet.has(index));
  const calculatedFields = normalizePivotCalculatedFields(table.calculatedFields);
  const calcFieldNames = new Set(
    (calculatedFields ?? []).map((cf) => cf.name.trim().toLowerCase()),
  );
  const calcFieldBase = Math.max(width, ...(groups?.map((group) => group.field + 1) ?? [0]));
  const isCalculatedValueField = (value: PivotValueField) =>
    value.calculatedField !== undefined
      ? calcFieldNames.has(value.calculatedField.trim().toLowerCase())
      : !!calculatedFields &&
        value.field >= calcFieldBase &&
        value.field < calcFieldBase + calculatedFields.length;
  const calculatedItems = normalizePivotCalculatedItems(table.calculatedItems, field);
  if (
    table.rowFields.length > 32 ||
    table.columnFields.length > 32 ||
    [...table.rowFields, ...table.columnFields].some((index) => !field(index)) ||
    new Set([...table.rowFields, ...table.columnFields]).size !==
      table.rowFields.length + table.columnFields.length ||
    table.values.some(
      (value) =>
        !value ||
        (value.calculatedField !== undefined
          ? !text(value.calculatedField) ||
            !Number.isInteger(value.field) ||
            value.field < -1 ||
            !isCalculatedValueField(value)
          : !field(value.field) && !isCalculatedValueField(value)) ||
        !PIVOT_AGGREGATES.includes(value.aggregate) ||
        !text(value.caption),
    ) ||
    table.filters.some(
      (filter) =>
        !filter ||
        !field(filter.field) ||
        (filter.all !== undefined && typeof filter.all !== "boolean") ||
        !Array.isArray(filter.values) ||
        filter.values.length > 10000 ||
        filter.values.some(
          (value) => !primitive(value) || (typeof value === "string" && value.length > 32767),
        ),
    ) ||
    new Set(table.filters.map((filter) => filter.field)).size !== table.filters.length
  )
    throw new RangeError("Invalid pivot fields.");
  return {
    ...(dataCache
      ? {
          dataCache: {
            headers: [...dataCache.headers],
            records: dataCache.records.map((record) =>
              record.map((value) => (isFormulaError(value) ? { ...value } : value)),
            ),
          },
        }
      : {}),
    ...(groups?.length ? { groups } : {}),
    ...(calculatedFields?.length ? { calculatedFields } : {}),
    ...(calculatedItems?.length ? { calculatedItems } : {}),
    id: table.id,
    name: table.name,
    sourceSheetId: ranges ? ranges[0]!.sheetId : table.sourceSheetId,
    source,
    ...(table.sourceTableId !== undefined ? { sourceTableId: table.sourceTableId } : {}),
    ...(consolidation && ranges
      ? {
          consolidation: {
            ranges,
            labels: [...consolidation.labels],
            ...(pageFields ? { pageFields: { ...pageFields } } : {}),
          },
        }
      : {}),
    anchor: { ...table.anchor },
    outputRange: cloneRange(table.outputRange),
    ...(axisFilters ? { axisFilters } : {}),
    ...(sortFields
      ? {
          sortFields: sortFields.map((rule) => ({
            axis: rule.axis,
            field: rule.field,
            order: rule.order,
            ...(rule.measure !== undefined ? { measure: rule.measure } : {}),
            ...(rule.order === "manual" ? { members: [...rule.members!] } : {}),
          })),
        }
      : {}),
    rowFields: [...table.rowFields],
    columnFields: [...table.columnFields],
    values: table.values.map((value) => ({
      ...value,
      ...(value.calculatedField !== undefined ? { calculatedField: value.calculatedField } : {}),
      ...(value.numberFormat !== undefined
        ? { numberFormat: normalizeCellNumberFormat(value.numberFormat) }
        : {}),
      ...(value.display !== undefined
        ? {
            display: normalizePivotValueDisplay(value.display, table.rowFields, table.columnFields),
          }
        : {}),
    })),
    filters: table.filters.map((filter) => ({
      field: filter.field,
      values: [...filter.values],
      ...(filter.all !== undefined ? { all: filter.all } : {}),
    })),
    ...(table.dataOnRows !== undefined ? { dataOnRows: table.dataOnRows } : {}),
    ...(table.dataPosition !== undefined ? { dataPosition: table.dataPosition } : {}),
    rowTotals: table.rowTotals,
    columnTotals: table.columnTotals,
    includeHidden: table.includeHidden,
    sort: table.sort,
    totalLabel: table.totalLabel,
    emptyLabel: table.emptyLabel,
    ...(table.styleId ? { styleId: table.styleId } : {}),
    ...(reportLayout ? { reportLayout: { ...reportLayout } } : {}),
    ...(presentation ? { presentation: { ...presentation } } : {}),
    ...(resultLayout
      ? {
          resultLayout: {
            labelColumns: resultLayout.labelColumns,
            dataRows: [...resultLayout.dataRows],
            ...(resultLayout.valueRows ? { valueRows: [...resultLayout.valueRows] } : {}),
            rowLabels: [...resultLayout.rowLabels],
            ...(resultLayout.rowFieldIndices
              ? { rowFieldIndices: [...resultLayout.rowFieldIndices] }
              : {}),
            ...(resultLayout.rowMeasureIndices
              ? { rowMeasureIndices: [...resultLayout.rowMeasureIndices] }
              : {}),
            ...(resultLayout.headerRows !== undefined
              ? { headerRows: resultLayout.headerRows }
              : {}),
            ...(resultLayout.seriesLabels ? { seriesLabels: [...resultLayout.seriesLabels] } : {}),
          },
        }
      : {}),
  };
}
export function normalizePivotTables(
  tables: readonly SheetPivotTable[] | undefined,
): SheetPivotTable[] {
  if (tables === undefined) return [];
  if (!Array.isArray(tables)) throw new RangeError("Invalid pivot tables.");
  const result = tables.map(normalizePivotTable);
  if (new Set(result.map((table) => table.id)).size !== result.length)
    throw new RangeError("Duplicate pivot IDs.");
  return result;
}
export function getPivotSource(workbook: Workbook, sourceSheetId: string, range: CellRange | null) {
  const source = cloneRange(range);
  const sheet = workbook.sheets.get(sourceSheetId);
  if (!sheet || !source || source.end.row <= source.start.row)
    throw new RangeError("Pivot source needs headers and at least one data row.");
  if (
    (source.end.row - source.start.row + 1) * (source.end.column - source.start.column + 1) >
    MAX_PIVOT_SOURCE_CELLS
  )
    throw new RangeError("Pivot source exceeds 100,000 cells.");
  if (sheet.mergedCells.some((merge) => rangesIntersect(merge, source)))
    throw new RangeError("Pivot source contains merged cells.");
  const evaluator = createWorkbookEvaluator(workbook, sheet.id);
  const headers: string[] = [];
  for (let column = source.start.column; column <= source.end.column; column++) {
    const value = evaluator.getComputedValue({ row: source.start.row, column });
    if (value === null || isFormulaError(value) || !String(value).trim())
      throw new RangeError("Pivot column headers must not be blank.");
    headers.push(String(value));
  }
  if (new Set(headers.map((header) => header.toLowerCase())).size !== headers.length)
    throw new RangeError("Pivot column headers must be unique.");
  return { sheet, range: source, evaluator, headers };
}
/** Resolves an ordinary source from live workbook state; a bound source never falls back. */
export function resolvePivotTableSource(
  workbook: Workbook,
  table: SheetPivotTable,
): ReturnType<typeof getPivotSource> & { sourceTable?: SheetTable } {
  if (table.sourceTableId === undefined)
    return {
      ...getPivotSource(workbook, table.sourceSheetId, table.source),
      sourceTable: undefined,
    };
  const previous = cloneRange(table.source);
  if (!previous || table.consolidation || !text(table.sourceTableId))
    throw new RangeError("Repair this pivot table source before refreshing.");
  const sheet = workbook.sheets.get(table.sourceSheetId);
  const sourceTable = sheet?.tables?.find((item) => item.id === table.sourceTableId);
  if (!sheet || !sourceTable || sourceTable.headerRow !== true)
    throw new RangeError("Pivot source table is missing or has no header row.");
  const range = {
    start: { ...sourceTable.range.start },
    end: {
      ...sourceTable.range.end,
      row: sourceTable.range.end.row - Number(sourceTable.totalRow),
    },
  };
  const width = range.end.column - range.start.column + 1;
  if (width !== previous.end.column - previous.start.column + 1)
    throw new RangeError("Repair the changed pivot source table columns before refreshing.");
  const info = getPivotSource(workbook, sheet.id, range);
  if (
    sourceTable.columns.length !== width ||
    info.headers.some((header, index) => header !== sourceTable.columns[index]!.name) ||
    (table.dataCache &&
      (table.dataCache.headers.length !== width ||
        info.headers.some((header, index) => header !== table.dataCache!.headers[index])))
  )
    throw new RangeError("Repair the changed pivot source table headers before refreshing.");
  return { ...info, sourceTable };
}
/** Last-refresh physical areas. Bound refreshes must use resolvePivotTableSource instead. */
export function getPivotSourceRanges(table: SheetPivotTable): PivotSourceRange[] {
  return (
    table.consolidation?.ranges ?? [
      { sheetId: table.sourceSheetId, range: table.source, label: table.name },
    ]
  );
}
/** Uniform record stream for ordinary lists and labeled consolidation matrices. */
export function getRawPivotTableSource(workbook: Workbook, table: SheetPivotTable) {
  if (!table.consolidation) {
    const info = resolvePivotTableSource(workbook, table);
    return {
      headers: info.headers,
      *records(): Generator<FormulaValue[]> {
        for (let row = info.range.start.row + 1; row <= info.range.end.row; row++) {
          if (!table.includeHidden && info.sheet.hiddenRows?.has(row)) continue;
          yield info.headers.map((_, field) =>
            info.evaluator.getComputedValue({ row, column: info.range.start.column + field }),
          );
        }
      },
    };
  }
  let cells = 0;
  const areas = table.consolidation.ranges.map((area, index, ranges) => {
    const range = cloneRange(area.range);
    const sheet = workbook.sheets.get(area.sheetId);
    if (
      !range ||
      !sheet ||
      range.end.row <= range.start.row ||
      range.end.column <= range.start.column
    )
      throw new RangeError("Consolidation needs row labels, column labels and values.");
    cells += (range.end.row - range.start.row + 1) * (range.end.column - range.start.column + 1);
    if (cells > MAX_PIVOT_SOURCE_CELLS) throw new RangeError("Pivot source exceeds 100,000 cells.");
    if (sheet.mergedCells.some((merge) => rangesIntersect(merge, range)))
      throw new RangeError("Pivot source contains merged cells.");
    if (
      ranges
        .slice(0, index)
        .some(
          (previous) =>
            previous.sheetId === area.sheetId &&
            previous.range &&
            rangesIntersect(previous.range, range),
        )
    )
      throw new RangeError("Consolidation areas must not overlap.");
    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    const columns: FormulaValue[] = [];
    for (let column = range.start.column + 1; column <= range.end.column; column++) {
      const label = evaluator.getComputedValue({ row: range.start.row, column });
      if (label === null || isFormulaError(label) || !String(label).trim())
        throw new RangeError("Consolidation column labels must not be blank.");
      columns.push(label);
    }
    // Validate all labels before offering or mutating a report, including hidden rows.
    for (let row = range.start.row + 1; row <= range.end.row; row++) {
      const label = evaluator.getComputedValue({ row, column: range.start.column });
      if (label === null || isFormulaError(label) || !String(label).trim()) {
        const blank = columns.every((_, index) => {
          const value = evaluator.getComputedValue({ row, column: range.start.column + index + 1 });
          return value === null || value === "";
        });
        if (!blank) throw new RangeError("Consolidation row labels must not be blank.");
      }
    }
    return { sheet, range, evaluator, columns, pageItems: area.pageItems ?? [area.label] };
  });
  return {
    headers: [...table.consolidation.labels],
    *records(): Generator<FormulaValue[]> {
      for (const { sheet, range, evaluator, columns, pageItems } of areas)
        for (let row = range.start.row + 1; row <= range.end.row; row++) {
          if (!table.includeHidden && sheet.hiddenRows?.has(row)) continue;
          const rowLabel = evaluator.getComputedValue({ row, column: range.start.column });
          if (rowLabel === null || isFormulaError(rowLabel) || !String(rowLabel).trim()) continue;
          for (let field = 0; field < columns.length; field++) {
            const column = range.start.column + field + 1;
            if (!table.includeHidden && sheet.hiddenColumns?.has(column)) continue;
            yield [
              rowLabel,
              columns[field]!,
              evaluator.getComputedValue({ row, column }),
              ...pageItems,
            ];
          }
        }
    },
  };
}
const DATE_UNIT_HEADERS: Record<
  PivotFieldGroup & { kind: "date" } extends never
    ? never
    : import("./pivot-groups.js").PivotDateGroupUnit,
  string
> = {
  seconds: "Seconds",
  minutes: "Minutes",
  hours: "Hours",
  days: "Days",
  months: "Months",
  quarters: "Quarters",
  years: "Years",
};
function resolveFieldHeaders(
  rawHeaders: string[],
  groups: PivotFieldGroup[] | undefined,
): string[] {
  if (!groups?.some((group) => group.field >= rawHeaders.length)) return [...rawHeaders];
  const resolved = [...rawHeaders];
  const used = new Set(rawHeaders.map((header) => header.toLowerCase()));
  const virtualGroups = [...groups]
    .filter((group) => group.field >= rawHeaders.length)
    .sort((a, b) => a.field - b.field);
  for (const group of virtualGroups) {
    while (resolved.length <= group.field) resolved.push(`Field ${resolved.length + 1}`);
    let name =
      group.caption ??
      (group.kind === "date" ? DATE_UNIT_HEADERS[group.unit] : `Group ${group.field + 1}`);
    if (!group.caption && used.has(name.toLowerCase())) {
      const base = rawHeaders[group.baseField ?? group.field] ?? "Field";
      let candidate = `${base} ${name}`;
      for (let suffix = 2; used.has(candidate.toLowerCase()); suffix += 1) {
        candidate = `${base} ${name} (${suffix})`;
      }
      name = candidate;
    }
    used.add(name.toLowerCase());
    resolved[group.field] = name;
  }
  return resolved;
}
/** Field menus use the same group members as the displayed report. */
export function getPivotTableSource(workbook: Workbook, table: SheetPivotTable) {
  const source = getRawPivotTableSource(workbook, table);
  if (!table.groups?.length) return source;
  return {
    headers: resolveFieldHeaders(source.headers, table.groups),
    records: () =>
      groupPivotRecords([...source.records()], table.groups, workbook.dateSystem).values(),
  };
}
export const rangesIntersect = (a: CellRange, b: CellRange) =>
  a.start.row <= b.end.row &&
  a.end.row >= b.start.row &&
  a.start.column <= b.end.column &&
  a.end.column >= b.start.column;
export const addressInRange = (address: CellAddress, range: CellRange) =>
  address.row >= range.start.row &&
  address.row <= range.end.row &&
  address.column >= range.start.column &&
  address.column <= range.end.column;
/** Empty reports reserve a visible sheet area without writing placeholder cell values. */
export function getPivotTableRange(table: SheetPivotTable): CellRange {
  return (
    table.outputRange ?? {
      start: { ...table.anchor },
      end: {
        row: Math.min(MAX_SHEET_ROWS - 1, table.anchor.row + 13),
        column: Math.min(MAX_SHEET_COLUMNS - 1, table.anchor.column + 2),
      },
    }
  );
}
export function getPivotPresentation(table: SheetPivotTable): PivotPresentation {
  return (
    table.presentation ?? {
      layout: "tabular",
      subtotals: "off",
      repeatLabels: true,
      blankRows: false,
      rowHeaders: true,
      columnHeaders: true,
      bandedRows: true,
      bandedColumns: false,
    }
  );
}
export type PivotResult = {
  matrix: FormulaValue[][];
  dataCache: PivotDataCache;
  groups?: PivotFieldGroup[];
  rowMembers: Array<FormulaValue[] | null>;
  columnMembers: FormulaValue[][];
  filteredRecords: FormulaValue[][];
  headerRows: number;
  rowLabelColumns: number;
  headerStart: number;
  seriesLabels: string[];
  totalRow: number | null;
  totalColumnStart: number | null;
  sourceRows: number;
  headers: string[];
  dataRows: number[];
  rowLabels: string[];
  rowIndents: number[];
  rowFieldIndices: Array<number | null>;
  rowMeasureIndices?: Array<number | null>;
  subtotalRows: number[];
};
const valueKey = (value: FormulaValue) =>
  value === null || value === ""
    ? ["blank"]
    : isFormulaError(value)
      ? ["error", value.code]
      : [typeof value, value];
const groupKey = (values: FormulaValue[]) => JSON.stringify(values.map(valueKey));
export function buildPivotResult(
  workbook: Workbook,
  input: SheetPivotTable,
  options?: { useCache?: boolean },
): PivotResult {
  const table = normalizePivotTable(input);
  const source =
    options?.useCache && table.dataCache
      ? { headers: table.dataCache.headers, records: () => table.dataCache!.records.values() }
      : getRawPivotTableSource(workbook, table);
  const { headers: rawHeaders } = source;
  const dataCache = {
    headers: [...rawHeaders],
    records: [...source.records()].map((record) =>
      record.map((value) => (isFormulaError(value) ? { ...value } : value)),
    ),
  };
  if ((dataCache.records.length + 1) * rawHeaders.length > MAX_PIVOT_CACHE_CELLS)
    throw new RangeError("Pivot data cache is too large.");
  const headers = resolveFieldHeaders(rawHeaders, table.groups);
  if (!table.rowFields.length && !table.columnFields.length && !table.values.length)
    return {
      matrix: [],
      dataCache,
      ...(table.groups?.length ? { groups: table.groups } : {}),
      rowMembers: [],
      columnMembers: [],
      filteredRecords: [],
      headerRows: 0,
      rowLabelColumns: 1,
      headerStart: 0,
      seriesLabels: [],
      totalRow: null,
      totalColumnStart: null,
      sourceRows: 0,
      headers,
      dataRows: [],
      rowLabels: [],
      rowIndents: [],
      rowFieldIndices: [],
      subtotalRows: [],
    };
  const presentation = getPivotPresentation(table);
  const useDataOnRows = table.dataOnRows === true && table.values.length > 0;
  const rows = new Map<string, FormulaValue[]>();
  const columns = new Map<string, FormulaValue[]>();
  if (!table.rowFields.length) rows.set(groupKey([]), []);
  if (!table.columnFields.length) columns.set(groupKey([]), []);
  const aggregates = new Map<string, PivotAccumulator>();
  const rawAggregates = new Map<string, PivotAccumulator>();
  const populatedBuckets = new Set<string>();

  const rawHeaderIndexMap = new Map(
    rawHeaders.map((header, index) => [header.trim().toLowerCase(), index]),
  );
  const calcFieldBase = Math.max(
    rawHeaders.length,
    ...(table.groups?.map((group) => group.field + 1) ?? [0]),
  );
  const parsedCalcFields = (table.calculatedFields ?? []).map((cf) => ({
    field: cf,
    ast: parsePivotFormula(cf.formula),
  }));
  const calcFieldMap = new Map(
    parsedCalcFields.map((entry) => [entry.field.name.trim().toLowerCase(), entry]),
  );
  const resolveCalcFieldForValue = (valueField: PivotValueField) =>
    valueField.calculatedField !== undefined
      ? calcFieldMap.get(valueField.calculatedField.trim().toLowerCase())
      : valueField.field >= calcFieldBase
        ? parsedCalcFields[valueField.field - calcFieldBase]
        : undefined;
  const valueCalcFields = table.values.map(resolveCalcFieldForValue);
  const calcReferencedRawFields = [
    ...new Set(
      parsedCalcFields.flatMap((entry) =>
        getPivotFormulaReferences(entry.ast).flatMap((name) => {
          const idx = rawHeaderIndexMap.get(name.trim().toLowerCase());
          return idx === undefined ? [] : [idx];
        }),
      ),
    ),
  ];

  const evaluateCalculatedField = (
    entry: { field: PivotCalculatedField; ast: ReturnType<typeof parsePivotFormula> },
    accForRawField: (rawField: number) => PivotAccumulator | undefined,
    visiting: Set<string>,
  ): FormulaValue => {
    const key = entry.field.name.trim().toLowerCase();
    if (visiting.has(key)) return createFormulaError("CYCLE");
    visiting.add(key);
    try {
      return evaluatePivotFormula(entry.ast, {
        resolveName: (name) => {
          const normalized = name.trim().toLowerCase();
          const nested = calcFieldMap.get(normalized);
          if (nested) return evaluateCalculatedField(nested, accForRawField, visiting);
          const rawIdx = rawHeaderIndexMap.get(normalized);
          if (rawIdx !== undefined) return getPivotAggregateValue(accForRawField(rawIdx), "sum");
          return undefined;
        },
        resolveAggregate: (name, fn) => {
          const rawIdx = rawHeaderIndexMap.get(name.trim().toLowerCase());
          if (rawIdx === undefined) return undefined;
          const acc = accForRawField(rawIdx);
          if (fn === "average")
            return acc?.count ? getPivotAggregateValue(acc, "average") : createFormulaError("DIV0");
          if (fn === "min" || fn === "max") return acc?.count ? getPivotAggregateValue(acc, fn) : 0;
          return getPivotAggregateValue(acc, fn === "count" ? "countNums" : "sum");
        },
      });
    } finally {
      visiting.delete(key);
    }
  };

  let sourceRows = 0;
  const filterKeys = table.filters
    .filter((filter) => !filter.all)
    .map((filter) => ({
      field: filter.field,
      values: new Set(filter.values.map((value) => JSON.stringify(valueKey(value)))),
    }));
  const add = (row: string, column: string, field: number, value: FormulaValue) => {
    const key = JSON.stringify([row, column, field]);
    let aggregate = aggregates.get(key);
    if (!aggregate) {
      aggregate = createPivotAccumulator();
      aggregates.set(key, aggregate);
    }
    addPivotValue(aggregate, value, table.values[field]!.aggregate === "distinctCount");
  };
  const addRaw = (row: string, column: string, rawField: number, value: FormulaValue) => {
    const key = JSON.stringify([row, column, rawField]);
    let aggregate = rawAggregates.get(key);
    if (!aggregate) {
      aggregate = createPivotAccumulator();
      rawAggregates.set(key, aggregate);
    }
    addPivotValue(aggregate, value, false);
  };
  const records: FormulaValue[][] = [];
  if (!options?.useCache)
    table.groups = refreshPivotGroupBounds(table.groups, dataCache.records, workbook.dateSystem);
  const groupedRecords = groupPivotRecords(dataCache.records, table.groups, workbook.dateSystem);
  const originals = new Map(
    groupedRecords.map((record, index) => [record, dataCache.records[index]!]),
  );
  const rawValue = (record: FormulaValue[], field: number) =>
    originals.get(record)?.[field] ?? null;
  for (const record of groupedRecords) {
    if (record.every((value) => value === null || value === "")) continue;
    if (
      filterKeys.some(
        (filter) => !filter.values.has(JSON.stringify(valueKey(record[filter.field] ?? null))),
      )
    )
      continue;
    records.push(record);
  }
  const evaluateMemberMeasure = (memberRecords: FormulaValue[][], measureIndex: number) => {
    const calcEntry = valueCalcFields[measureIndex];
    if (!calcEntry) return undefined;
    const accs = new Map<number, PivotAccumulator>();
    for (const rawField of calcReferencedRawFields) {
      const acc = createPivotAccumulator();
      for (const record of memberRecords) addPivotValue(acc, rawValue(record, rawField), false);
      accs.set(rawField, acc);
    }
    return evaluateCalculatedField(calcEntry, (rawField) => accs.get(rawField), new Set());
  };
  const filteredRecords = filterPivotRecords(
    table,
    records,
    rawValue,
    parsedCalcFields.length ? evaluateMemberMeasure : undefined,
  );
  for (const record of filteredRecords) {
    sourceRows++;
    const rowValues = table.rowFields.map((index) => record[index] ?? null);
    const columnValues = table.columnFields.map((index) => record[index] ?? null);
    const rowKey = groupKey(rowValues),
      columnKey = groupKey(columnValues);
    rows.set(rowKey, rowValues);
    columns.set(columnKey, columnValues);
    if (
      (rows.size * (useDataOnRows ? Math.max(1, table.values.length) : 1) +
        1 +
        (table.rowTotals && table.rowFields.length
          ? useDataOnRows
            ? table.values.length
            : 1
          : 0)) *
        (Math.max(1, table.rowFields.length + (useDataOnRows ? 1 : 0)) +
          (columns.size + (table.columnTotals && table.columnFields.length ? 1 : 0)) *
            (useDataOnRows ? 1 : table.values.length)) >
      MAX_PIVOT_OUTPUT_CELLS
    )
      throw new RangeError("Pivot output exceeds 10,000 cells.");
    const rowKeys = [
      rowKey,
      ...(table.rowFields.length ? ["@total"] : []),
      ...rowValues
        .slice(0, -1)
        .map((_, index) => `@group:${groupKey(rowValues.slice(0, index + 1))}`),
    ];
    const columnKeys = [
      columnKey,
      ...(table.columnFields.length ? ["@total"] : []),
      ...columnValues
        .slice(0, -1)
        .map((_, index) => `@group:${groupKey(columnValues.slice(0, index + 1))}`),
    ];
    for (const r of rowKeys)
      for (const c of columnKeys) {
        if (parsedCalcFields.length) populatedBuckets.add(JSON.stringify([r, c]));
        table.values.forEach((value, index) => {
          if (!valueCalcFields[index]) add(r, c, index, rawValue(record, value.field));
        });
        for (const rawField of calcReferencedRawFields) {
          addRaw(r, c, rawField, rawValue(record, rawField));
        }
      }
  }
  if (!columns.size) columns.set(groupKey([]), []);

  const activeRowItems = (table.calculatedItems ?? []).filter((item) =>
    table.rowFields.includes(item.field),
  );
  const activeColItems = (table.calculatedItems ?? []).filter((item) =>
    table.columnFields.includes(item.field),
  );
  const expandCalculatedItems = (
    entriesMap: Map<string, FormulaValue[]>,
    fields: number[],
    items: PivotCalculatedItem[],
    axis: "rows" | "columns",
  ) => {
    if (!items.length || !entriesMap.size || !fields.length) return;
    for (let level = 0; level < fields.length; level++) {
      const fieldId = fields[level]!;
      const axisFilter = table.axisFilters?.find(
        (filter) => filter.axis === axis && filter.field === fieldId,
      );
      const allowedValues =
        axisFilter?.values === undefined
          ? undefined
          : new Set(axisFilter.values.map((value) => JSON.stringify(valueKey(value))));
      const levelItems = items.filter((item) => {
        if (item.field !== fieldId) return false;
        if (allowedValues && !allowedValues.has(JSON.stringify(valueKey(item.name)))) return false;
        if (
          axisFilter?.labelCondition &&
          !doesSheetFilterColumnMatch(
            { column: 0, allowedValues: [], condition: axisFilter.labelCondition },
            getSheetFilterValue(item.name),
          )
        )
          return false;
        return true;
      });
      if (!levelItems.length) continue;
      const baseTuples = [...entriesMap.values()];
      const prefixes = new Map<string, FormulaValue[]>();
      for (const tuple of baseTuples) {
        const prefix = tuple.slice(0, level);
        const pk = groupKey(prefix);
        if (!prefixes.has(pk)) prefixes.set(pk, prefix);
      }
      for (const [pk, prefix] of prefixes) {
        const suffixMap = new Map<string, FormulaValue[]>();
        for (const tuple of baseTuples) {
          if (groupKey(tuple.slice(0, level)) !== pk) continue;
          const suffix = tuple.slice(level + 1);
          const sk = groupKey(suffix);
          if (!suffixMap.has(sk)) suffixMap.set(sk, suffix);
        }
        if (!suffixMap.size) {
          for (const tuple of baseTuples) {
            const suffix = tuple.slice(level + 1);
            const sk = groupKey(suffix);
            if (!suffixMap.has(sk)) suffixMap.set(sk, suffix);
          }
        }
        for (const item of levelItems) {
          for (const suffix of suffixMap.values()) {
            const nextTuple = [...prefix, item.name, ...suffix];
            const k = groupKey(nextTuple);
            if (!entriesMap.has(k)) entriesMap.set(k, nextTuple);
          }
        }
      }
    }
  };
  if (sourceRows > 0) {
    expandCalculatedItems(rows, table.rowFields, activeRowItems, "rows");
    expandCalculatedItems(columns, table.columnFields, activeColItems, "columns");
  }

  const axisKey = (members: FormulaValue[], fields: number[]) =>
    !fields.length
      ? groupKey([])
      : !members.length
        ? "@total"
        : members.length < fields.length
          ? `@group:${groupKey(members)}`
          : groupKey(members);

  const baseMeasureAt = (rowKey: string, columnKey: string, index: number): FormulaValue => {
    const calcEntry = valueCalcFields[index];
    if (calcEntry) {
      if (table.reportLayout && !populatedBuckets.has(JSON.stringify([rowKey, columnKey])))
        return null;
      return evaluateCalculatedField(
        calcEntry,
        (rawField) => rawAggregates.get(JSON.stringify([rowKey, columnKey, rawField])),
        new Set(),
      );
    }
    const acc = aggregates.get(JSON.stringify([rowKey, columnKey, index]));
    const type = table.values[index]!.aggregate;
    if (!acc && table.reportLayout) return null;
    return getPivotAggregateValue(acc, type);
  };

  const solvedCells = new Map<string, FormulaValue>();
  const cellCacheKey = (row: FormulaValue[], column: FormulaValue[], index: number) =>
    JSON.stringify([row.map(valueKey), column.map(valueKey), index]);

  if (table.values.length && (activeRowItems.length || activeColItems.length) && sourceRows > 0) {
    const collectTuples = (map: Map<string, FormulaValue[]>, fields: number[]) => {
      const result = new Map<string, FormulaValue[]>();
      for (const tuple of map.values()) {
        result.set(groupKey(tuple), tuple);
        for (let len = 1; len < fields.length; len++) {
          const prefix = tuple.slice(0, len);
          const pk = groupKey(prefix);
          if (!result.has(pk)) result.set(pk, prefix);
        }
      }
      if (fields.length) result.set("@total", []);
      return [...result.values()];
    };
    const allRowTuples = collectTuples(rows, table.rowFields);
    const allColTuples = collectTuples(columns, table.columnFields);

    const membersByField = new Map<number, Map<string, FormulaValue>>();
    const registerMembers = (map: Map<string, FormulaValue[]>, fields: number[]) => {
      for (let level = 0; level < fields.length; level++) {
        const fieldId = fields[level]!;
        let memberMap = membersByField.get(fieldId);
        if (!memberMap) {
          memberMap = new Map();
          membersByField.set(fieldId, memberMap);
        }
        for (const tuple of map.values()) {
          const val = tuple[level] ?? null;
          const mk = String(val ?? "")
            .trim()
            .toLowerCase();
          if (!memberMap.has(mk)) memberMap.set(mk, val);
        }
      }
    };
    registerMembers(rows, table.rowFields);
    registerMembers(columns, table.columnFields);

    const orderedItems = [
      ...activeRowItems.map((item, order) => ({
        axis: "rows" as const,
        item,
        order,
        ast: parsePivotFormula(item.formula),
      })),
      ...activeColItems.map((item, order) => ({
        axis: "columns" as const,
        item,
        order: activeRowItems.length + order,
        ast: parsePivotFormula(item.formula),
      })),
    ].sort((a, b) => (a.item.solveOrder ?? 0) - (b.item.solveOrder ?? 0) || a.order - b.order);

    const sameFieldItems = new Map<string, (typeof orderedItems)[number]>();
    for (const entry of orderedItems) {
      sameFieldItems.set(
        `${entry.axis}:${entry.item.field}:${entry.item.name.trim().toLowerCase()}`,
        entry,
      );
    }

    const solveItemCell = (
      entry: (typeof orderedItems)[number],
      r: FormulaValue[],
      c: FormulaValue[],
      measureIndex: number,
      visiting: Set<string>,
    ): FormulaValue => {
      const ck = cellCacheKey(r, c, measureIndex);
      const cycleKey = `${entry.axis}:${entry.item.field}:${entry.item.name.trim().toLowerCase()}:${ck}`;
      if (visiting.has(cycleKey)) return createFormulaError("CYCLE");
      visiting.add(cycleKey);
      try {
        const fields = entry.axis === "rows" ? table.rowFields : table.columnFields;
        const level = fields.indexOf(entry.item.field);
        const memberMap = membersByField.get(entry.item.field);
        const fieldHeader = (headers[entry.item.field] ?? "").trim().toLowerCase();
        const resolveTargetMember = (name: string): FormulaValue | undefined => {
          const norm = name.trim().toLowerCase();
          const matched = memberMap?.get(norm);
          if (matched === undefined) return undefined;
          const nextR =
            entry.axis === "rows" ? [...r.slice(0, level), matched, ...r.slice(level + 1)] : r;
          const nextC =
            entry.axis === "columns" ? [...c.slice(0, level), matched, ...c.slice(level + 1)] : c;
          const targetKey = cellCacheKey(nextR, nextC, measureIndex);
          if (solvedCells.has(targetKey)) return solvedCells.get(targetKey)!;
          const nestedItem = sameFieldItems.get(`${entry.axis}:${entry.item.field}:${norm}`);
          if (nestedItem) {
            const val = solveItemCell(nestedItem, nextR, nextC, measureIndex, visiting);
            solvedCells.set(targetKey, val);
            return val;
          }
          return baseMeasureAt(
            axisKey(nextR, table.rowFields),
            axisKey(nextC, table.columnFields),
            measureIndex,
          );
        };
        return evaluatePivotFormula(entry.ast, {
          resolveName: resolveTargetMember,
          resolveItem: (fieldName, itemName) => {
            if (fieldName.trim().toLowerCase() !== fieldHeader) return undefined;
            return resolveTargetMember(itemName);
          },
        });
      } finally {
        visiting.delete(cycleKey);
      }
    };

    for (const entry of orderedItems) {
      const fields = entry.axis === "rows" ? table.rowFields : table.columnFields;
      const level = fields.indexOf(entry.item.field);
      const matchingRows =
        entry.axis === "rows"
          ? allRowTuples.filter((r) => r.length > level && r[level] === entry.item.name)
          : allRowTuples;
      const matchingCols =
        entry.axis === "columns"
          ? allColTuples.filter((c) => c.length > level && c[level] === entry.item.name)
          : allColTuples;
      for (const r of matchingRows) {
        for (const c of matchingCols) {
          for (let m = 0; m < table.values.length; m++) {
            const val = solveItemCell(entry, r, c, m, new Set());
            solvedCells.set(cellCacheKey(r, c, m), val);
          }
        }
      }
    }
  }

  const readCell = (row: FormulaValue[], column: FormulaValue[], index: number): FormulaValue => {
    if (solvedCells.size) {
      const cached = solvedCells.get(cellCacheKey(row, column, index));
      if (cached !== undefined) return cached;
    }
    return baseMeasureAt(axisKey(row, table.rowFields), axisKey(column, table.columnFields), index);
  };

  const label = (value: FormulaValue) =>
    value === null || value === "" ? table.emptyLabel : isFormulaError(value) ? value.code : value;

  const sorted = (groups: Map<string, FormulaValue[]>, axis: "rows" | "columns") => {
    const entries = [...groups];
    const fields = axis === "rows" ? table.rowFields : table.columnFields;
    const levels = fields.map((field, level) => {
      const rule = table.sortFields?.find((rule) => rule.axis === axis && rule.field === field);
      const order = rule?.order ?? table.sort;
      const positions = new Map<string, number>();
      const measureValues = new Map<string, FormulaValue>();
      for (const [, values] of entries) {
        const slice = values.slice(0, level + 1);
        const prefix = groupKey(slice);
        if (!positions.has(prefix)) {
          positions.set(prefix, positions.size);
          if (rule?.measure !== undefined) {
            measureValues.set(
              prefix,
              axis === "rows"
                ? readCell(slice, [], rule.measure)
                : readCell([], slice, rule.measure),
            );
          }
        }
      }
      const group =
        rule?.measure === undefined
          ? table.groups?.find((group) => group.field === field)
          : undefined;
      return {
        rule,
        order,
        positions,
        measureValues,
        manualPositions: new Map(
          (rule?.members ?? []).map((value, index) => [JSON.stringify(valueKey(value)), index]),
        ),
        groupLabels: group ? getPivotGroupLabels(group, workbook.dateSystem) : undefined,
      };
    });
    return entries.sort((a, b) => {
      for (let level = 0; level < fields.length; level++) {
        const { rule, order, positions, measureValues, groupLabels, manualPositions } =
          levels[level]!;
        const leftKey = groupKey(a[1].slice(0, level + 1));
        const rightKey = groupKey(b[1].slice(0, level + 1));
        if (leftKey === rightKey) continue;
        if (order === "source") return positions.get(leftKey)! - positions.get(rightKey)!;
        if (order === "manual") {
          const leftPosition =
            manualPositions.get(JSON.stringify(valueKey(a[1][level] ?? null))) ??
            manualPositions.size;
          const rightPosition =
            manualPositions.get(JSON.stringify(valueKey(b[1][level] ?? null))) ??
            manualPositions.size;
          if (leftPosition !== rightPosition) return leftPosition - rightPosition;
          return positions.get(leftKey)! - positions.get(rightKey)!;
        }
        const left = rule?.measure !== undefined ? measureValues.get(leftKey) : a[1][level];
        const right = rule?.measure !== undefined ? measureValues.get(rightKey) : b[1][level];
        let comparison: number;
        if (groupLabels) {
          const li = groupLabels.indexOf(String(left));
          const ri = groupLabels.indexOf(String(right));
          if (li >= 0 && ri >= 0) comparison = li - ri;
          else if (li >= 0) comparison = -1;
          else if (ri >= 0) comparison = 1;
          else
            comparison = String(label(left ?? null)).localeCompare(
              String(label(right ?? null)),
              "en",
            );
        } else {
          comparison =
            typeof left === "number" && typeof right === "number"
              ? left - right
              : String(left ?? "").localeCompare(String(right ?? ""), "en");
        }
        if (comparison) return order === "descending" ? -comparison : comparison;
        return positions.get(leftKey)! - positions.get(rightKey)!;
      }
      return 0;
    });
  };
  const rowEntries = sorted(rows, "rows");
  const columnEntries = sorted(columns, "columns");
  const dataPos = useDataOnRows
    ? Math.min(table.dataPosition ?? table.rowFields.length, table.rowFields.length)
    : -1;
  const rowLabelColumns =
    presentation.layout === "compact"
      ? 1
      : Math.max(1, table.rowFields.length + (useDataOnRows ? 1 : 0));
  const measuresPerColumn = useDataOnRows ? 1 : table.values.length;
  const totalColumnStart =
    table.values.length && table.columnTotals && table.columnFields.length
      ? rowLabelColumns + columnEntries.length * measuresPerColumn
      : null;
  if (totalColumnStart !== null) columnEntries.push(["@total", [table.totalLabel]]);

  const heading: FormulaValue[] = [];
  if (useDataOnRows) {
    const fullRowHeaders = table.rowFields.map((index) => headers[index]!);
    fullRowHeaders.splice(dataPos, 0, "Values");
    if (presentation.layout === "compact") heading.push(fullRowHeaders[0]!);
    else heading.push(...fullRowHeaders);
  } else {
    heading.push(
      ...(table.rowFields.length
        ? presentation.layout === "compact"
          ? [headers[table.rowFields[0]!]!]
          : table.rowFields.map((index) => headers[index]!)
        : [table.name]),
    );
  }
  for (const [, values] of columnEntries)
    if (useDataOnRows)
      heading.push(table.columnFields.length ? values.map(label).join(" / ") : table.totalLabel);
    else if (table.values.length)
      for (const value of table.values)
        heading.push([...values.map(label), value.caption].join(" / "));
    else if (table.columnFields.length) heading.push(values.map(label).join(" / "));
  if (table.reportLayout && table.filters.length && heading.length < 2) heading.push(null);
  const displayCaches = table.values.map(() => createPivotDisplayCache());
  const displayRows = rowEntries.map(([, members]) => members);
  const displayColumns = columnEntries
    .filter(([key]) => key !== "@total")
    .map(([, members]) => members);
  const rawAt = (row: FormulaValue[], column: FormulaValue[], index: number) =>
    readCell(row, column, index);
  const seriesLabels = heading.slice(rowLabelColumns).map((value) => String(value ?? ""));
  const matrix: FormulaValue[][] = [];
  const width = heading.length;
  const pad = (row: FormulaValue[]) =>
    [...row, ...Array.from({ length: Math.max(0, width - row.length) }, () => null)].slice(
      0,
      width,
    );
  if (table.reportLayout && width >= 2 && table.filters.length) {
    for (const filter of table.filters) {
      const selected = filter.all
        ? table.reportLayout.allLabel
        : filter.values.length === 1
          ? label(filter.values[0]!)
          : table.reportLayout.multipleLabel;
      matrix.push(pad([headers[filter.field]!, selected]));
    }
    matrix.push(pad([]));
  }
  const headerStart = matrix.length;
  if (table.reportLayout && table.columnFields.length) {
    matrix.push(
      pad([
        !useDataOnRows && table.values.length === 1 ? table.values[0]!.caption : table.name,
        ...Array.from({ length: rowLabelColumns - 1 }, () => null),
        table.consolidation
          ? table.reportLayout.columnLabel
          : table.columnFields.map((field) => headers[field]!).join(" / "),
      ]),
    );
    for (let level = 0; level < table.columnFields.length; level++) {
      const row: FormulaValue[] = Array.from({ length: rowLabelColumns }, () => null);
      if (level === table.columnFields.length - 1 && (useDataOnRows || table.values.length <= 1)) {
        for (let field = 0; field < rowLabelColumns; field++) row[field] = heading[field] ?? null;
      }
      for (const [key, values] of columnEntries) {
        const count = useDataOnRows ? 1 : Math.max(1, table.values.length);
        for (let measure = 0; measure < count; measure++)
          row.push(
            key === "@total"
              ? level === 0 && measure === 0
                ? table.totalLabel
                : null
              : measure === 0
                ? label(values[level] ?? null)
                : null,
          );
      }
      matrix.push(pad(row));
    }
    if (!useDataOnRows && table.values.length > 1)
      matrix.push(
        pad([
          ...heading.slice(0, rowLabelColumns),
          ...columnEntries.flatMap(() => table.values.map((value) => value.caption)),
        ]),
      );
  } else matrix.push(heading);
  const headerRows = matrix.length;
  const dataRows: number[] = [],
    rowLabels: string[] = [],
    rowIndents: number[] = matrix.map(() => 0),
    subtotalRows: number[] = [];
  const rowFieldIndices: Array<number | null> = matrix.map(() => null);
  const rowMembers: Array<FormulaValue[] | null> = matrix.map(() => null);
  const rowMeasureIndices: Array<number | null> | undefined = useDataOnRows
    ? matrix.map(() => null)
    : undefined;

  let totalRow: number | null;
  if (useDataOnRows) {
    const R = table.rowFields.length;
    const M = table.values.length;
    type DisplayEntry = FormulaValue | { measure: number };
    const displayEntryLabel = (entry: DisplayEntry): FormulaValue =>
      entry && typeof entry === "object" && "measure" in entry
        ? table.values[entry.measure]!.caption
        : label(entry);
    const displayEntryKey = (entry: DisplayEntry): unknown =>
      entry && typeof entry === "object" && "measure" in entry
        ? ["measure", entry.measure]
        : valueKey(entry);
    let prevDisplay: DisplayEntry[] | undefined;

    const appendDataOnRows = (
      realValues: FormulaValue[],
      displayTuple: DisplayEntry[],
      depth: number,
      kind: "leaf" | "group" | "subtotal" | "total",
      measureIndex: number | null,
      subtotalRealDepth?: number,
    ) => {
      const cells: FormulaValue[] = Array.from({ length: rowLabelColumns }, () => "");
      if (kind === "total") {
        if (presentation.layout === "compact") {
          cells[0] =
            M === 1
              ? table.totalLabel
              : `${table.totalLabel} ${table.values[measureIndex!]!.caption}`;
        } else if (dataPos === 0) {
          cells[0] = table.values[measureIndex!]!.caption;
          if (rowLabelColumns > 1) cells[1] = table.totalLabel;
        } else {
          cells[0] = table.totalLabel;
          cells[dataPos] = table.values[measureIndex!]!.caption;
        }
      } else if (kind === "subtotal") {
        const realDepth = subtotalRealDepth!;
        const visualSubtotalCol = realDepth < dataPos ? realDepth : realDepth + 1;
        if (presentation.layout === "compact") {
          cells[0] =
            M === 1
              ? `${String(label(realValues.at(-1)!))} ${table.totalLabel}`
              : `${String(label(realValues.at(-1)!))} ${table.totalLabel} ${table.values[measureIndex!]!.caption}`;
        } else {
          for (let col = 0; col < visualSubtotalCol && col < rowLabelColumns; col++) {
            cells[col] =
              col === dataPos
                ? table.values[measureIndex!]!.caption
                : label(realValues[col < dataPos ? col : col - 1]!);
          }
          cells[visualSubtotalCol] = `${String(label(realValues.at(-1)!))} ${table.totalLabel}`;
          if (dataPos > visualSubtotalCol && dataPos < rowLabelColumns)
            cells[dataPos] = table.values[measureIndex!]!.caption;
        }
      } else if (presentation.layout === "compact") {
        cells[0] = displayEntryLabel(displayTuple.at(-1)!);
      } else {
        displayTuple.forEach((entry, index) => {
          if (
            index < rowLabelColumns &&
            (presentation.repeatLabels ||
              kind !== "leaf" ||
              !prevDisplay ||
              JSON.stringify(displayTuple.slice(0, index + 1).map(displayEntryKey)) !==
                JSON.stringify(prevDisplay.slice(0, index + 1).map(displayEntryKey)))
          )
            cells[index] = displayEntryLabel(entry);
        });
      }
      for (const [column] of columnEntries) {
        cells.push(
          kind === "group"
            ? null
            : displayPivotValue(table.values[measureIndex!]!.display, {
                cache: displayCaches[measureIndex!],
                row: kind === "total" ? [] : realValues,
                column: column === "@total" ? [] : (columns.get(column) ?? []),
                rowFields: table.rowFields,
                columnFields: table.columnFields,
                rows: displayRows,
                columns: displayColumns,
                raw: (row, col) => rawAt(row, col, measureIndex!),
              }),
        );
      }
      const index = matrix.length;
      matrix.push(pad(cells));
      rowMembers.push(kind === "group" ? null : kind === "total" ? [] : realValues);
      rowFieldIndices.push(kind === "total" || !R ? null : Math.min(depth, R));
      rowMeasureIndices!.push(kind === "group" ? null : measureIndex);
      rowIndents.push(presentation.layout === "compact" ? Math.min(depth, 15) : 0);
      if (kind === "leaf") {
        dataRows.push(index);
        rowLabels.push(displayTuple.map(displayEntryLabel).join(" / "));
        prevDisplay = displayTuple;
      }
      if (kind === "subtotal") subtotalRows.push(index);
    };

    const renderDataOnRows = (
      entries: Array<[string, FormulaValue[]]>,
      visualDepth: number,
      realDepth: number,
      fixedMeasure: number | undefined,
      prefixDisplay: DisplayEntry[],
      prefixReal: FormulaValue[],
    ) => {
      if (!entries.length) return;
      if (visualDepth === dataPos) {
        if (realDepth === R) {
          for (const [, realValues] of entries) {
            for (let m = 0; m < M; m++) {
              appendDataOnRows(
                realValues,
                [...prefixDisplay, { measure: m }],
                visualDepth,
                "leaf",
                m,
              );
            }
          }
          return;
        }
        for (let m = 0; m < M; m++) {
          const nextDisplay: DisplayEntry[] = [...prefixDisplay, { measure: m }];
          if (presentation.layout !== "tabular") {
            appendDataOnRows(prefixReal, nextDisplay, visualDepth, "group", null);
          }
          renderDataOnRows(entries, visualDepth + 1, realDepth, m, nextDisplay, prefixReal);
          if (presentation.blankRows && visualDepth < R) {
            matrix.push(Array.from({ length: heading.length }, () => null));
            rowIndents.push(0);
            rowFieldIndices.push(null);
            rowMeasureIndices!.push(null);
            rowMembers.push(null);
          }
        }
        return;
      }
      if (visualDepth === R) {
        for (const [, realValues] of entries) {
          appendDataOnRows(
            realValues,
            [...prefixDisplay, realValues[realDepth]!],
            visualDepth,
            "leaf",
            fixedMeasure!,
          );
        }
        return;
      }
      const groups = new Map<string, Array<[string, FormulaValue[]]>>();
      for (const entry of entries) {
        const key = groupKey(entry[1].slice(0, realDepth + 1));
        const group = groups.get(key) ?? [];
        group.push(entry);
        groups.set(key, group);
      }
      for (const [, group] of groups) {
        const groupReal = group[0]![1].slice(0, realDepth + 1);
        const nextDisplay: DisplayEntry[] = [...prefixDisplay, groupReal[realDepth]!];
        const hasSubtotal = realDepth < R - 1 && presentation.subtotals !== "off";
        if (
          presentation.layout !== "tabular" &&
          !(hasSubtotal && presentation.subtotals === "top")
        ) {
          appendDataOnRows(groupReal, nextDisplay, visualDepth, "group", null);
        }
        if (hasSubtotal && presentation.subtotals === "top") {
          if (fixedMeasure !== undefined) {
            appendDataOnRows(
              groupReal,
              nextDisplay,
              visualDepth,
              "subtotal",
              fixedMeasure,
              realDepth,
            );
          } else {
            for (let m = 0; m < M; m++) {
              appendDataOnRows(groupReal, nextDisplay, visualDepth, "subtotal", m, realDepth);
            }
          }
        }
        renderDataOnRows(
          group,
          visualDepth + 1,
          realDepth + 1,
          fixedMeasure,
          nextDisplay,
          groupReal,
        );
        if (hasSubtotal && presentation.subtotals === "bottom") {
          if (fixedMeasure !== undefined) {
            appendDataOnRows(
              groupReal,
              nextDisplay,
              visualDepth,
              "subtotal",
              fixedMeasure,
              realDepth,
            );
          } else {
            for (let m = 0; m < M; m++) {
              appendDataOnRows(groupReal, nextDisplay, visualDepth, "subtotal", m, realDepth);
            }
          }
        }
        if (presentation.blankRows && realDepth < R - 1) {
          matrix.push(Array.from({ length: heading.length }, () => null));
          rowIndents.push(0);
          rowFieldIndices.push(null);
          rowMeasureIndices!.push(null);
          rowMembers.push(null);
        }
      }
    };

    renderDataOnRows(rowEntries, 0, 0, undefined, [], []);
    totalRow = table.rowTotals && R > 0 ? matrix.length : null;
    if (totalRow !== null) {
      for (let m = 0; m < M; m++) {
        appendDataOnRows([], [], 0, "total", m);
      }
    }
  } else {
    const append = (
      _key: string,
      values: FormulaValue[],
      depth: number,
      kind: "leaf" | "group" | "subtotal" | "total",
      previous?: FormulaValue[],
    ) => {
      const cells: FormulaValue[] = Array.from({ length: rowLabelColumns }, () => "");
      if (presentation.layout === "compact")
        cells[0] =
          kind === "total"
            ? table.totalLabel
            : values.length
              ? label(values.at(-1)!)
              : table.totalLabel;
      else
        values.forEach((value, index) => {
          if (
            index < rowLabelColumns &&
            (presentation.repeatLabels ||
              kind !== "leaf" ||
              !previous ||
              groupKey(values.slice(0, index + 1)) !== groupKey(previous.slice(0, index + 1)))
          )
            cells[index] = label(value);
        });
      if (!table.rowFields.length || kind === "total") cells[0] = table.totalLabel;
      if (kind === "subtotal")
        cells[presentation.layout === "compact" ? 0 : depth] =
          `${String(label(values.at(-1)!))} ${table.totalLabel}`;
      for (const [column] of columnEntries)
        if (table.values.length)
          table.values.forEach((_, index) =>
            cells.push(
              kind === "group"
                ? null
                : displayPivotValue(table.values[index]!.display, {
                    cache: displayCaches[index],
                    row: kind === "total" ? [] : values,
                    column: column === "@total" ? [] : (columns.get(column) ?? []),
                    rowFields: table.rowFields,
                    columnFields: table.columnFields,
                    rows: displayRows,
                    columns: displayColumns,
                    raw: (row, column) => rawAt(row, column, index),
                  }),
            ),
          );
        else if (table.columnFields.length) cells.push(null);
      const index = matrix.length;
      matrix.push(pad(cells));
      rowMembers.push(kind === "group" ? null : kind === "total" ? [] : values);
      rowFieldIndices.push(
        kind === "total" || !table.rowFields.length
          ? null
          : Math.min(depth, table.rowFields.length - 1),
      );
      rowIndents.push(presentation.layout === "compact" ? Math.min(depth, 15) : 0);
      if (kind === "leaf") {
        dataRows.push(index);
        rowLabels.push(values.length ? values.map(label).join(" / ") : table.totalLabel);
      }
      if (kind === "subtotal") subtotalRows.push(index);
    };
    let previous: FormulaValue[] | undefined;
    const render = (entries: Array<[string, FormulaValue[]]>, depth: number) => {
      if (depth >= table.rowFields.length - 1) {
        for (const [key, values] of entries) {
          append(key, values, Math.max(0, depth), "leaf", previous);
          previous = values;
        }
        return;
      }
      const groups = new Map<string, Array<[string, FormulaValue[]]>>();
      for (const entry of entries) {
        const key = groupKey(entry[1].slice(0, depth + 1));
        const group = groups.get(key) ?? [];
        group.push(entry);
        groups.set(key, group);
      }
      for (const [key, group] of groups) {
        const values = group[0]![1].slice(0, depth + 1);
        const subtotal = presentation.subtotals !== "off" && !!table.values.length;
        if (presentation.layout !== "tabular")
          append(
            `@group:${key}`,
            values,
            depth,
            subtotal && presentation.subtotals === "top" ? "subtotal" : "group",
          );
        else if (subtotal && presentation.subtotals === "top")
          append(`@group:${key}`, values, depth, "subtotal");
        render(group, depth + 1);
        if (subtotal && presentation.subtotals === "bottom")
          append(`@group:${key}`, values, depth, "subtotal");
        if (presentation.blankRows) {
          matrix.push(Array.from({ length: heading.length }, () => null));
          rowIndents.push(0);
          rowFieldIndices.push(null);
          rowMembers.push(null);
        }
      }
    };
    render(rowEntries, 0);
    totalRow =
      table.values.length && table.rowTotals && table.rowFields.length ? matrix.length : null;
    if (totalRow !== null) append("@total", [table.totalLabel], 0, "total");
  }
  if (matrix.length * heading.length > MAX_PIVOT_OUTPUT_CELLS)
    throw new RangeError("Pivot output exceeds 10,000 cells.");
  return {
    matrix,
    dataCache,
    ...(table.groups?.length ? { groups: table.groups } : {}),
    rowMembers,
    columnMembers: columnEntries.map(([key, values]) => (key === "@total" ? [] : values)),
    filteredRecords: filteredRecords.map((record) => originals.get(record)!),
    headerRows,
    headerStart,
    seriesLabels,
    rowLabelColumns,
    totalRow,
    totalColumnStart,
    sourceRows,
    headers,
    dataRows,
    rowLabels,
    rowIndents,
    rowFieldIndices,
    ...(rowMeasureIndices ? { rowMeasureIndices } : {}),
    subtotalRows,
  };
}

/** Numeric result cells, including subtotals and grand totals, support Show Details. */
export function isPivotValueCell(table: SheetPivotTable, address: CellAddress): boolean {
  if (
    !validAddress(address) ||
    !table.outputRange ||
    !addressInRange(address, table.outputRange) ||
    !table.values.length
  )
    return false;
  const layout = table.resultLayout;
  if (!layout) return false;
  const row = address.row - table.anchor.row;
  return (
    address.column - table.anchor.column >= layout.labelColumns &&
    (layout.valueRows ?? layout.dataRows).includes(row)
  );
}
/** Uses the last refresh cache so details reconcile with the displayed report. */
export function getPivotDetails(
  workbook: Workbook,
  table: SheetPivotTable,
  address: CellAddress,
): PivotDataCache {
  if (!table.dataCache) throw new RangeError("Refresh this pivot table before showing details.");
  if (
    !validAddress(address) ||
    !table.outputRange ||
    !addressInRange(address, table.outputRange) ||
    !table.values.length
  )
    throw new RangeError("Select a pivot value cell.");
  const result = buildPivotResult(workbook, table, { useCache: true });
  const row = address.row - table.anchor.row;
  const column = address.column - table.anchor.column - result.rowLabelColumns;
  const members = result.rowMembers[row];
  const measuresPerColumn = table.dataOnRows && table.values.length ? 1 : table.values.length;
  const columnMembers = result.columnMembers[Math.floor(column / measuresPerColumn)];
  if (
    !members ||
    column < 0 ||
    !columnMembers ||
    column >= result.matrix[row]!.length - result.rowLabelColumns
  )
    throw new RangeError("Select a pivot value cell.");
  const matches = (record: FormulaValue[], fields: number[], values: FormulaValue[]) =>
    values.every(
      (value, index) => groupKey([record[fields[index]!] ?? null]) === groupKey([value]),
    );
  const memberRecords = groupPivotRecords(
    result.filteredRecords,
    table.groups,
    workbook.dateSystem,
  );
  return {
    headers: [...result.dataCache.headers],
    records: result.filteredRecords
      .filter(
        (_, index) =>
          matches(memberRecords[index]!, table.rowFields, members) &&
          matches(memberRecords[index]!, table.columnFields, columnMembers),
      )
      .map((record) => record.map((value) => (isFormulaError(value) ? { ...value } : value))),
  };
}

export type PivotTablesSnapshot = Array<{
  sheetId: string;
  tables: SheetPivotTable[];
  /** Live table geometry for structural planning; never part of the persisted pivot. */
  tableSources?: Array<{ id: string; range: CellRange }>;
}>;
export function capturePivotTables(workbook: Workbook): PivotTablesSnapshot {
  const boundSources = new Set(
    [...workbook.sheets.values()].flatMap((sheet) =>
      (sheet.pivotTables ?? []).flatMap((table) =>
        table.sourceTableId === undefined
          ? []
          : [JSON.stringify([table.sourceSheetId, table.sourceTableId])],
      ),
    ),
  );
  return [...workbook.sheets.values()].map((sheet) => ({
    sheetId: sheet.id,
    tables: normalizePivotTables(sheet.pivotTables),
    ...(boundSources.size
      ? {
          tableSources: (sheet.tables ?? [])
            .filter((table) => boundSources.has(JSON.stringify([sheet.id, table.id])))
            .map((table) => ({ id: table.id, range: cloneRange(table.range)! })),
        }
      : {}),
  }));
}
export function restorePivotTables(
  workbook: Workbook,
  snapshot: PivotTablesSnapshot | undefined,
): boolean {
  if (!snapshot) return false;
  const entries = snapshot.map((entry) => ({
    sheet: workbook.sheets.get(entry.sheetId),
    tables: normalizePivotTables(entry.tables),
  }));
  let changed = false;
  for (const { sheet, tables } of entries)
    if (sheet && JSON.stringify(sheet.pivotTables ?? []) !== JSON.stringify(tables)) {
      sheet.pivotTables = tables;
      changed = true;
    }
  return changed;
}
/** Plans reference changes before mutating the workbook, preserving field identities. */
export function transformPivotReferences(
  snapshot: PivotTablesSnapshot,
  sheetId: string,
  mapAddress: (address: CellAddress) => CellAddress | null,
  mapRange: (range: CellRange) => CellRange | null,
): PivotTablesSnapshot {
  return snapshot.map((entry) => ({
    sheetId: entry.sheetId,
    tables: entry.tables.flatMap((input) => {
      const table = normalizePivotTable(input);
      if (entry.sheetId === sheetId) {
        const anchor = mapAddress(table.anchor);
        if (!anchor) return [];
        if (table.resultLayout) {
          const layout = table.resultLayout;
          const rows = layout.dataRows.flatMap((offset, index) => {
            const address = mapAddress({
              row: table.anchor.row + offset,
              column: table.anchor.column,
            });
            return address
              ? [{ offset: address.row - anchor.row, label: layout.rowLabels[index]! }]
              : [];
          });
          table.resultLayout = {
            ...layout,
            dataRows: rows.map((row) => row.offset),
            rowLabels: rows.map((row) => row.label),
          };
        }
        table.anchor = anchor;
        table.outputRange = table.outputRange ? mapRange(table.outputRange) : null;
      }
      if (table.consolidation) {
        table.consolidation.ranges = table.consolidation.ranges.map((area) => {
          if (area.sheetId !== sheetId || !area.range) return area;
          const range = mapRange(area.range);
          // A deleted header row/label column cannot silently change the meaning of a matrix.
          const header = mapAddress(area.range.start);
          return {
            ...area,
            range:
              range &&
              header &&
              header.row === range.start.row &&
              header.column === range.start.column
                ? range
                : null,
          };
        });
      } else if (table.sourceSheetId === sheetId && table.source) {
        const boundRange =
          table.sourceTableId === undefined
            ? undefined
            : snapshot
                .find((source) => source.sheetId === sheetId)
                ?.tableSources?.find((source) => source.id === table.sourceTableId)?.range;
        const previous = boundRange ?? table.source;
        const next = mapRange(previous);
        const header = mapAddress(previous.start);
        const field = (index: number) => {
          const address = mapAddress({
            row: previous.start.row,
            column: previous.start.column + index,
          });
          return address && next ? address.column - next.start.column : -1;
        };
        const cacheFieldsChanged =
          table.dataCache?.headers.some((_, index) => field(index) !== index) ||
          !next ||
          next.end.column - next.start.column !== previous.end.column - previous.start.column;
        if (table.sourceTableId !== undefined) {
          // Preserve last-refresh geometry, cache and indices, even after invalidation.
          if (
            !boundRange ||
            !next ||
            !header ||
            header.row !== next.start.row ||
            header.column !== next.start.column ||
            next.end.column - next.start.column !== previous.end.column - previous.start.column ||
            Array.from(
              { length: previous.end.column - previous.start.column + 1 },
              (_, index) => index,
            ).some((index) => field(index) !== index)
          )
            table.source = null;
          return [normalizePivotTable(table)];
        }
        if (cacheFieldsChanged) delete table.dataCache;
        const prevWidth = previous.end.column - previous.start.column + 1;
        const nextWidth = next ? next.end.column - next.start.column + 1 : 0;
        const originalGroups = table.groups;
        const mapGroupField = (index: number) => {
          if (index < prevWidth) return field(index);
          const group = originalGroups?.find((item) => item.field === index);
          if (!group) return -1;
          if (group.baseField !== undefined && field(group.baseField) < 0) return -1;
          return next ? index - prevWidth + nextWidth : -1;
        };
        const calcFieldBase = Math.max(
          prevWidth,
          ...(table.groups?.map((group) => group.field + 1) ?? [0]),
        );
        const mappedGroups = (table.groups ?? []).flatMap((group) => {
          const mappedField = mapGroupField(group.field);
          const mappedBase = group.baseField === undefined ? undefined : field(group.baseField);
          if (mappedField < 0 || (mappedBase !== undefined && mappedBase < 0)) return [];
          return [
            {
              ...group,
              field: mappedField,
              ...(mappedBase !== undefined ? { baseField: mappedBase } : {}),
            },
          ];
        });
        const nextCalcFieldBase = Math.max(
          nextWidth,
          ...mappedGroups.map((group) => group.field + 1),
        );
        const fields = [
          ...table.rowFields,
          ...table.columnFields,
          ...table.filters.map((filter) => filter.field),
          ...(table.calculatedItems?.map((item) => item.field) ?? []),
        ];
        const valueFieldsValid = table.values.every((value) => {
          if (value.calculatedField !== undefined) return true;
          if (table.calculatedFields && value.field >= calcFieldBase)
            return value.field < calcFieldBase + table.calculatedFields.length;
          return mapGroupField(value.field) >= 0;
        });
        if (
          !next ||
          !header ||
          !valueFieldsValid ||
          fields.some((index) => mapGroupField(index) < 0)
        ) {
          table.source = null;
          table.groups = mappedGroups.length ? mappedGroups : undefined;
        } else {
          table.source = next;
          table.groups = mappedGroups.length ? mappedGroups : undefined;
          table.calculatedItems = table.calculatedItems?.map((item) => ({
            ...item,
            field: mapGroupField(item.field),
          }));
          table.sortFields = table.sortFields?.map((rule) => ({
            ...rule,
            field: mapGroupField(rule.field),
          }));
          table.axisFilters = table.axisFilters?.map((filter) => ({
            ...filter,
            field: mapGroupField(filter.field),
          }));
          table.rowFields = table.rowFields.map(mapGroupField);
          table.columnFields = table.columnFields.map(mapGroupField);
          table.values = table.values.map((value) => ({
            ...value,
            field:
              value.calculatedField !== undefined
                ? value.field
                : table.calculatedFields && value.field >= calcFieldBase
                  ? value.field - calcFieldBase + nextCalcFieldBase
                  : mapGroupField(value.field),
            ...(value.display?.baseField === undefined
              ? {}
              : {
                  display: { ...value.display, baseField: mapGroupField(value.display.baseField) },
                }),
          }));
          table.filters = table.filters.map((filter) => ({
            ...filter,
            field: mapGroupField(filter.field),
          }));
        }
      }
      return [normalizePivotTable(table)];
    }),
  }));
}
