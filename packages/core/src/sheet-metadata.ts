import {
  cloneConditionalFormatRule,
  normalizeConditionalFormatRules,
} from "./conditional-formatting.js";
import { normalizeOutlineGroups } from "./data-outline.js";
import { isValidFilterDatePeriod } from "./filter-date-period.js";
import { getFormulaAst } from "./formula/parser.js";
import { parseA1FormulaReference } from "./formula/reference-model.js";
import { isFormulaErrorCode } from "./formula/types.js";
import { doMergedCellRangesIntersect, validateMergedCellRanges } from "./merged-cells.js";
import { validateCellNumberFormatCode } from "./number-format-code.js";
import { cloneSheetPageDecoration, normalizeSheetPageDecoration } from "./page-decoration.js";
import {
  cloneSheetPageSetup,
  DEFAULT_SHEET_PAGE_SETUP,
  normalizeSheetPageSetup,
} from "./page-setup.js";
import {
  arePictureObjectsEqual,
  isLegacyPictureObject,
  normalizePictureObjectCollection,
} from "./picture-object.js";
import { assertPictureObjectsForSheet } from "./picture-object-sheet.js";
import { normalizePivotTables } from "./pivot-tables.js";
import {
  PIVOT_TABLE_STYLE_ELEMENTS,
  type PivotTableStyleDefinition,
} from "./pivot-table-styles.js";
import { normalizeSheetProtection } from "./protection.js";
import { assertShapeObjectsForSheet } from "./shape-object-sheet.js";
import { isSheetAddressInBounds, MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from "./sheet-limits.js";
import { normalizeSheetDrawings } from "./sheet-drawings.js";
import { cloneCellSparkline } from "./sparklines.js";
import {
  areCellStylesEqual,
  normalizeCellStyle,
  normalizeCellStylePatch,
  normalizeDirectCellStyle,
  type CellStyle,
  type CellStylePatch,
} from "./style.js";
import {
  TABLE_STYLE_ELEMENTS,
  type TableStyleDefinition,
  type TableStyleElementFormat,
} from "./table-styles.js";
import {
  areCellContentsEqual,
  areCellThreadedCommentsEqual,
  cloneCellThreadedComments,
  cloneCellHyperlink,
  cloneCellNamedStyleBinding,
  cloneCellNote,
  cloneFloatingImage,
  createCellKey,
  createSheet,
  DEFAULT_COLUMN_WIDTH,
  DEFAULT_ROW_HEIGHT,
  getDefaultColumnWidth,
  getDefaultRowHeight,
  MAX_COLUMN_WIDTH,
  MAX_ROW_HEIGHT,
  MIN_COLUMN_WIDTH,
  MIN_ROW_HEIGHT,
  normalizeCellContent,
  normalizeCellStyleForBinding,
  type Cell,
  type CellAddress,
  type CellRange,
  type FloatingImage,
  type FreezePanes,
  type Sheet,
  type SheetDataValidation,
  type SheetDuplicateRule,
  type SheetFilter,
  type SheetFilterCondition,
  type SheetFilterValue,
  type SheetFilterValueCondition,
  type SheetMetadata,
  type SheetSparseCell,
  type SheetSparseState,
  type SheetTable,
} from "./workbook.js";

function assertDimensionIndex(index: number, maximum: number, axis: string): void {
  if (!Number.isInteger(index) || index < 0 || index >= maximum) {
    throw new RangeError(`${axis} index ${index} is outside the sheet.`);
  }
}

function assertDimensionSize(size: number, minimum: number, maximum: number, axis: string): void {
  if (!Number.isInteger(size) || size < minimum || size > maximum) {
    throw new RangeError(`${axis} size must be an integer between ${minimum} and ${maximum}.`);
  }
}

function compareCellAddresses(left: CellAddress, right: CellAddress): number {
  return left.row - right.row || left.column - right.column;
}

function cloneFreezePanes(freezePanes: FreezePanes): FreezePanes {
  return { rows: freezePanes.rows, columns: freezePanes.columns };
}

function cloneFilterValue(value: SheetFilterValue): SheetFilterValue {
  if (value.kind === "blank") return { kind: "blank" };
  if (value.kind === "error") return { kind: "error", code: value.code };
  if (value.kind === "boolean") return { kind: "boolean", value: value.value };
  if (value.kind === "number") return { kind: "number", value: value.value };
  return { kind: "string", value: value.value };
}

export function cloneSheetDataValidationRule(rule: SheetDataValidation): SheetDataValidation {
  return {
    ...rule,
    range: { start: { ...rule.range.start }, end: { ...rule.range.end } },
    ...(rule.list ? { list: [...rule.list] } : {}),
  };
}

export function cloneSheetDuplicateRule(rule: SheetDuplicateRule): SheetDuplicateRule {
  return {
    ...rule,
    range: { start: { ...rule.range.start }, end: { ...rule.range.end } },
  };
}

export function normalizeSheetFilterForSheet(
  rawFilter: SheetFilter | null,
  mergedCells: readonly CellRange[],
): SheetFilter | null {
  const filter = normalizeSheetFilter(rawFilter);
  const hasRelevantMergedFilterCell = filter?.columns.some((column) =>
    mergedCells.some(
      (range) =>
        range.end.row >= filter.range.start.row + 1 &&
        range.start.row <= filter.range.end.row &&
        column.column >= range.start.column &&
        column.column <= range.end.column,
    ),
  );
  if (
    filter &&
    (filter.allowMergedCells === undefined
      ? mergedCells.some((range) => doMergedCellRangesIntersect(range, filter.range))
      : filter.allowMergedCells === false && hasRelevantMergedFilterCell)
  ) {
    throw new RangeError("A filter range cannot intersect merged cells.");
  }
  return filter;
}

export function normalizeSheetDataValidations(
  rules: readonly SheetDataValidation[],
): SheetDataValidation[] {
  const normalized = rules.map((rule) => {
    if (
      !rule ||
      typeof rule.id !== "string" ||
      !rule.id.trim() ||
      !isSheetAddressInBounds(rule.range.start) ||
      !isSheetAddressInBounds(rule.range.end) ||
      !["whole", "decimal", "list", "date", "time", "textLength", "custom"].includes(rule.type) ||
      typeof rule.allowBlank !== "boolean" ||
      (rule.list !== undefined &&
        (!Array.isArray(rule.list) || rule.list.some((value) => typeof value !== "string"))) ||
      (rule.formula1 !== undefined && typeof rule.formula1 !== "string") ||
      (rule.formula2 !== undefined && typeof rule.formula2 !== "string") ||
      (rule.operator !== undefined &&
        ![
          "between",
          "notBetween",
          "equal",
          "notEqual",
          "greaterThan",
          "lessThan",
          "greaterThanOrEqual",
          "lessThanOrEqual",
        ].includes(rule.operator)) ||
      (rule.errorStyle !== undefined &&
        !["stop", "warning", "information"].includes(rule.errorStyle)) ||
      [rule.showInput, rule.showError, rule.showDropdown].some(
        (value) => value !== undefined && typeof value !== "boolean",
      )
    )
      throw new TypeError("Invalid data validation rule.");
    return cloneSheetDataValidationRule(rule);
  });
  if (new Set(normalized.map((rule) => rule.id)).size !== normalized.length) {
    throw new Error("Duplicate data validation ID.");
  }
  return normalized;
}

export function normalizeSheetDuplicateRules(
  rules: readonly SheetDuplicateRule[],
): SheetDuplicateRule[] {
  const duplicateRuleIds = new Set<string>();
  return rules.map((rule) => {
    if (
      !rule ||
      typeof rule.id !== "string" ||
      !rule.id.trim() ||
      (rule.kind !== "highlight" && rule.kind !== "reject") ||
      !isSheetAddressInBounds(rule.range.start) ||
      !isSheetAddressInBounds(rule.range.end)
    )
      throw new TypeError("Invalid duplicate rule.");
    if (duplicateRuleIds.has(rule.id)) throw new TypeError("Duplicate rule IDs must be unique.");
    duplicateRuleIds.add(rule.id);
    if (
      (rule.fillColor !== undefined && typeof rule.fillColor !== "string") ||
      (rule.textColor !== undefined && typeof rule.textColor !== "string")
    )
      throw new TypeError("Duplicate highlight colors must be strings.");
    normalizeCellStyle({
      ...(rule.fillColor === undefined ? {} : { fillColor: rule.fillColor }),
      ...(rule.textColor === undefined ? {} : { textColor: rule.textColor }),
    });
    return {
      ...rule,
      range: {
        start: {
          row: Math.min(rule.range.start.row, rule.range.end.row),
          column: Math.min(rule.range.start.column, rule.range.end.column),
        },
        end: {
          row: Math.max(rule.range.start.row, rule.range.end.row),
          column: Math.max(rule.range.start.column, rule.range.end.column),
        },
      },
    };
  });
}
export function cloneSheetFilterCondition(condition: SheetFilterCondition): SheetFilterCondition {
  return condition.kind === "compound"
    ? {
        ...condition,
        conditions: condition.conditions.map((item) => ({
          ...item,
        })) as typeof condition.conditions,
      }
    : condition.kind === "color-set"
      ? { ...condition, colors: [...condition.colors] }
      : { ...condition };
}

export function cloneSheetFilter(filter: SheetFilter): SheetFilter {
  return copySheetFilter(filter, cloneFilterValue);
}

/** Preserve unknown kinds until payload validation can reject them. */
export function cloneFilterPayload(filter: SheetFilter): SheetFilter {
  return copySheetFilter(filter, (value) => ({ ...value }));
}

function copySheetFilter(
  filter: SheetFilter,
  copyValue: (value: SheetFilterValue) => SheetFilterValue,
): SheetFilter {
  return {
    range: { start: { ...filter.range.start }, end: { ...filter.range.end } },
    columns: filter.columns.map((column) => ({
      column: column.column,
      allowedValues: column.allowedValues.map(copyValue),
      ...(column.condition ? { condition: cloneSheetFilterCondition(column.condition) } : {}),
    })),
    ...(filter.allowMergedCells === undefined ? {} : { allowMergedCells: filter.allowMergedCells }),
    ...(filter.advanced
      ? {
          advanced: {
            ...(filter.advanced.criteria
              ? {
                  criteria: {
                    sheetId: filter.advanced.criteria.sheetId,
                    range: {
                      start: { ...filter.advanced.criteria.range.start },
                      end: { ...filter.advanced.criteria.range.end },
                    },
                  },
                }
              : {}),
            uniqueOnly: filter.advanced.uniqueOnly,
            hiddenRows: filter.advanced.hiddenRows.map((interval) => ({ ...interval })),
          },
        }
      : {}),
  };
}

function normalizeFreezePanes(value: FreezePanes): FreezePanes {
  const rows = value?.rows;
  const columns = value?.columns;
  if (!Number.isInteger(rows) || rows < 0 || rows > MAX_SHEET_ROWS) {
    throw new RangeError("Frozen row count is outside the sheet.");
  }
  if (!Number.isInteger(columns) || columns < 0 || columns > MAX_SHEET_COLUMNS) {
    throw new RangeError("Frozen column count is outside the sheet.");
  }
  return { rows, columns };
}

function normalizeFilterValue(value: SheetFilterValue): SheetFilterValue {
  if (!value || typeof value !== "object") throw new TypeError("Invalid filter value.");
  if (value.kind === "blank") return { kind: "blank" };
  if (value.kind === "boolean" && typeof value.value === "boolean") return { ...value };
  if (value.kind === "number" && typeof value.value === "number" && Number.isFinite(value.value))
    return { ...value };
  if (value.kind === "string" && typeof value.value === "string") return { ...value };
  if (value.kind === "error" && isFormulaErrorCode(value.code)) return { ...value };
  throw new TypeError("Invalid filter value.");
}

function filterValueKey(value: SheetFilterValue): string {
  return value.kind === "blank"
    ? "blank"
    : value.kind === "error"
      ? `error:${value.code}`
      : `${value.kind}:${String(value.value)}`;
}

const TEXT_FILTER_OPERATORS = new Set([
  "contains",
  "doesNotContain",
  "beginsWith",
  "doesNotBeginWith",
  "endsWith",
  "doesNotEndWith",
  "equals",
  "notEquals",
  "greaterThan",
  "greaterThanOrEqual",
  "lessThan",
  "lessThanOrEqual",
  "between",
  "notBetween",
]);

const NUMERIC_FILTER_OPERATORS = new Set([
  "equals",
  "notEquals",
  "greaterThan",
  "greaterThanOrEqual",
  "lessThan",
  "lessThanOrEqual",
  "between",
  "notBetween",
]);

export function normalizeSheetFilterCondition(
  condition: SheetFilterCondition,
): SheetFilterCondition {
  const text =
    condition.kind === "text" &&
    typeof condition.value === "string" &&
    TEXT_FILTER_OPERATORS.has(condition.operator) &&
    (condition.value2 === undefined || typeof condition.value2 === "string") &&
    (!["between", "notBetween"].includes(condition.operator) ||
      typeof condition.value2 === "string");
  const numeric =
    (condition.kind === "number" || condition.kind === "date") &&
    typeof condition.value === "number" &&
    Number.isFinite(condition.value) &&
    NUMERIC_FILTER_OPERATORS.has(condition.operator) &&
    (condition.value2 === undefined ||
      (typeof condition.value2 === "number" && Number.isFinite(condition.value2))) &&
    (!["between", "notBetween"].includes(condition.operator) || condition.value2 !== undefined);
  if (text || numeric) return { ...condition };
  if (condition.kind === "compound") {
    if (
      (condition.operator !== "and" && condition.operator !== "or") ||
      !Array.isArray(condition.conditions) ||
      condition.conditions.length !== 2
    )
      throw new TypeError("Invalid filter condition.");
    const [first, second] = condition.conditions;
    const normalized = [
      normalizeSheetFilterCondition(first),
      normalizeSheetFilterCondition(second),
    ];
    if (
      normalized.some(
        (item) => item.kind !== "text" && item.kind !== "number" && item.kind !== "date",
      )
    )
      throw new TypeError("Invalid filter condition.");
    if (condition.datePeriod !== undefined && !isValidFilterDatePeriod(condition))
      throw new TypeError("Invalid relative date filter.");
    return {
      kind: "compound",
      operator: condition.operator,
      conditions: normalized as [SheetFilterValueCondition, SheetFilterValueCondition],
      ...(condition.datePeriod !== undefined ? { datePeriod: condition.datePeriod } : {}),
    };
  }
  if (condition.kind === "color") {
    if (
      (condition.target !== "fill" && condition.target !== "text") ||
      (condition.color !== null &&
        (typeof condition.color !== "string" || !/^#[0-9a-f]{6}$/i.test(condition.color))) ||
      (condition.target === "text" && condition.color === null)
    )
      throw new TypeError("Invalid filter condition.");
    return {
      ...condition,
      ...(typeof condition.color === "string" ? { color: condition.color.toLowerCase() } : {}),
    };
  }
  if (condition.kind === "color-set") {
    if (
      (condition.target !== "fill" && condition.target !== "text") ||
      !Array.isArray(condition.colors) ||
      condition.colors.length === 0
    )
      throw new TypeError("Invalid filter condition.");
    const colors = [
      ...new Set(
        condition.colors.map((color) => {
          if (
            (color !== null && (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color))) ||
            (condition.target === "text" && color === null)
          )
            throw new TypeError("Invalid filter condition.");
          return typeof color === "string" ? color.toLowerCase() : null;
        }),
      ),
    ];
    return { kind: "color-set", target: condition.target, colors };
  }
  if (condition.kind === "rank") {
    if (
      typeof condition.bottom !== "boolean" ||
      typeof condition.percent !== "boolean" ||
      typeof condition.count !== "number" ||
      !Number.isFinite(condition.count) ||
      condition.count <= 0 ||
      (condition.percent
        ? condition.count > 100
        : !Number.isInteger(condition.count) || condition.count > 500)
    )
      throw new TypeError("Invalid filter condition.");
    return { ...condition };
  }
  if (condition.kind === "average" && typeof condition.above === "boolean") return { ...condition };
  throw new TypeError("Invalid filter condition.");
}

export function normalizeSheetFilter(filter: SheetFilter | null): SheetFilter | null {
  if (filter === null) return null;
  if (!filter || typeof filter !== "object") throw new TypeError("Invalid sheet filter.");
  const range = {
    start: { ...filter.range?.start },
    end: { ...filter.range?.end },
  };
  if (!isSheetAddressInBounds(range.start) || !isSheetAddressInBounds(range.end)) {
    throw new RangeError("Filter range is outside the sheet.");
  }
  const normalizedRange = {
    start: {
      row: Math.min(range.start.row, range.end.row),
      column: Math.min(range.start.column, range.end.column),
    },
    end: {
      row: Math.max(range.start.row, range.end.row),
      column: Math.max(range.start.column, range.end.column),
    },
  };
  if (normalizedRange.end.row <= normalizedRange.start.row) {
    throw new RangeError("A filter range must include a header and at least one data row.");
  }
  if (!Array.isArray(filter.columns)) {
    throw new TypeError("Invalid sheet filter.");
  }
  if (filter.allowMergedCells !== undefined && typeof filter.allowMergedCells !== "boolean")
    throw new TypeError("Invalid sheet filter.");
  const columns = filter.columns.map((column) => {
    if (!column || typeof column !== "object" || !Number.isInteger(column.column)) {
      throw new TypeError("Invalid filter column.");
    }
    if (
      column.column < normalizedRange.start.column ||
      column.column > normalizedRange.end.column
    ) {
      throw new RangeError("Filter column is outside the filter range.");
    }
    if (!Array.isArray(column.allowedValues)) throw new TypeError("Invalid filter values.");
    const valuesByKey = new Map<string, SheetFilterValue>();
    for (const value of column.allowedValues) {
      const normalized = normalizeFilterValue(value);
      const key = filterValueKey(normalized);
      valuesByKey.set(key, normalized);
    }
    const allowedValues = [...valuesByKey.values()];
    allowedValues.sort((left, right) => {
      const leftKey = filterValueKey(left);
      const rightKey = filterValueKey(right);
      return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
    });
    const normalizedCondition =
      column.condition !== undefined ? normalizeSheetFilterCondition(column.condition) : undefined;
    return {
      column: column.column,
      allowedValues,
      ...(normalizedCondition ? { condition: normalizedCondition } : {}),
    };
  });
  columns.sort((left, right) => left.column - right.column);
  if (columns.some((column, index) => column.column === columns[index - 1]?.column)) {
    throw new Error("Filter columns must be unique.");
  }
  let advanced: SheetFilter["advanced"];
  if (filter.advanced !== undefined) {
    const source = filter.advanced;
    if (
      !source ||
      typeof source !== "object" ||
      typeof source.uniqueOnly !== "boolean" ||
      !Array.isArray(source.hiddenRows)
    )
      throw new TypeError("Invalid advanced filter.");
    const hiddenRows = source.hiddenRows.map((interval) => {
      if (
        !interval ||
        !Number.isInteger(interval.start) ||
        !Number.isInteger(interval.end) ||
        interval.start < normalizedRange.start.row + 1 ||
        interval.end < interval.start ||
        interval.end > normalizedRange.end.row
      )
        throw new RangeError("Invalid advanced filter hidden rows.");
      return { start: interval.start, end: interval.end };
    });
    if (
      hiddenRows.some(
        (interval, index) => index > 0 && interval.start <= hiddenRows[index - 1]!.end,
      )
    )
      throw new RangeError("Advanced filter hidden rows must not overlap.");
    if (source.criteria !== undefined) {
      const criteria = source.criteria;
      if (
        !criteria ||
        typeof criteria.sheetId !== "string" ||
        !criteria.sheetId ||
        !isSheetAddressInBounds(criteria.range?.start) ||
        !isSheetAddressInBounds(criteria.range?.end)
      )
        throw new TypeError("Invalid advanced filter criteria.");
      advanced = {
        criteria: {
          sheetId: criteria.sheetId,
          range: {
            start: {
              row: Math.min(criteria.range.start.row, criteria.range.end.row),
              column: Math.min(criteria.range.start.column, criteria.range.end.column),
            },
            end: {
              row: Math.max(criteria.range.start.row, criteria.range.end.row),
              column: Math.max(criteria.range.start.column, criteria.range.end.column),
            },
          },
        },
        uniqueOnly: source.uniqueOnly,
        hiddenRows,
      };
    } else advanced = { uniqueOnly: source.uniqueOnly, hiddenRows };
  }
  return {
    range: normalizedRange,
    columns,
    ...(filter.allowMergedCells === undefined ? {} : { allowMergedCells: filter.allowMergedCells }),
    ...(advanced ? { advanced } : {}),
  };
}

function normalizeStyleElements(
  source: unknown,
  keys: readonly string[],
): Partial<Record<string, TableStyleElementFormat>> {
  if (!source || typeof source !== "object" || Array.isArray(source))
    throw new TypeError("Invalid table style.");
  const elements: Partial<Record<string, TableStyleElementFormat>> = {};
  for (const [key, format] of Object.entries(source)) {
    if (
      !keys.includes(key) ||
      !format ||
      typeof format !== "object" ||
      !format.style ||
      typeof format.style !== "object" ||
      Array.isArray(format.style) ||
      (format.stripeSize !== undefined &&
        (!Number.isSafeInteger(format.stripeSize) || format.stripeSize < 1))
    )
      throw new TypeError("Invalid table style element format.");
    const normalizeBorder = (border: unknown): import("./style.js").CellBorder | null => {
      const normalized = normalizeCellStylePatch({
        borderTop: border as CellStylePatch["borderTop"],
      }).borderTop;
      if (normalized === false) throw new TypeError("Invalid table style border.");
      return normalized ?? null;
    };
    elements[key] = {
      style: normalizeCellStylePatch(format.style),
      ...(format.stripeSize === undefined ? {} : { stripeSize: format.stripeSize }),
      ...(format.innerHorizontal === undefined
        ? {}
        : { innerHorizontal: normalizeBorder(format.innerHorizontal) }),
      ...(format.innerVertical === undefined
        ? {}
        : { innerVertical: normalizeBorder(format.innerVertical) }),
    };
  }
  return elements;
}

function normalizeStyleDefinition<T extends string>(
  style: {
    id: string;
    name: string;
    category: "light" | "medium" | "dark" | "custom";
    accentColor?: string;
    elements: Partial<Record<T, TableStyleElementFormat>>;
  },
  keys: readonly string[],
): typeof style {
  if (
    !style ||
    typeof style !== "object" ||
    typeof style.id !== "string" ||
    !style.id.trim() ||
    typeof style.name !== "string" ||
    !style.name.trim() ||
    !["light", "medium", "dark", "custom"].includes(style.category) ||
    (style.accentColor !== undefined && typeof style.accentColor !== "string")
  )
    throw new TypeError("Invalid table style.");
  return {
    id: style.id,
    name: style.name,
    category: style.category,
    ...(style.accentColor === undefined ? {} : { accentColor: style.accentColor }),
    elements: normalizeStyleElements(style.elements, keys) as Partial<
      Record<T, TableStyleElementFormat>
    >,
  };
}

export function normalizeTableStyleDefinition(style: TableStyleDefinition): TableStyleDefinition {
  return normalizeStyleDefinition(style, TABLE_STYLE_ELEMENTS);
}

export function normalizePivotTableStyleDefinition(
  style: PivotTableStyleDefinition,
): PivotTableStyleDefinition {
  return normalizeStyleDefinition(style, PIVOT_TABLE_STYLE_ELEMENTS);
}

function normalizeSheetTable(table: SheetTable): SheetTable {
  if (
    !table ||
    typeof table !== "object" ||
    typeof table.id !== "string" ||
    !table.id.trim() ||
    typeof table.name !== "string" ||
    !table.name.trim() ||
    !/^[\p{L}_][\p{L}\p{N}_]*$/u.test(table.name) ||
    parseA1FormulaReference(table.name) ||
    /^R\d+C\d+$/i.test(table.name) ||
    /^(TRUE|FALSE)$/i.test(table.name) ||
    !isSheetAddressInBounds(table.range?.start) ||
    !isSheetAddressInBounds(table.range?.end) ||
    !Array.isArray(table.columns) ||
    ![
      table.headerRow,
      table.totalRow,
      table.firstColumn,
      table.lastColumn,
      table.bandedRows,
      table.bandedColumns,
      table.filterButton,
    ].every((value) => typeof value === "boolean")
  )
    throw new TypeError("Invalid table metadata.");
  const range = {
    start: {
      row: Math.min(table.range.start.row, table.range.end.row),
      column: Math.min(table.range.start.column, table.range.end.column),
    },
    end: {
      row: Math.max(table.range.start.row, table.range.end.row),
      column: Math.max(table.range.start.column, table.range.end.column),
    },
  };
  const minimumRows = 1 + Number(table.headerRow) + Number(table.totalRow);
  if (
    range.end.row - range.start.row + 1 < minimumRows ||
    table.columns.length !== range.end.column - range.start.column + 1
  )
    throw new RangeError(
      "A table requires at least one data row in addition to its header and total rows, with one column definition per column.",
    );
  const columnIds = new Set<string>();
  const columnNames = new Set<string>();
  const columns = table.columns.map((column) => {
    if (
      !column ||
      typeof column.id !== "string" ||
      !column.id.trim() ||
      typeof column.name !== "string" ||
      !column.name.trim()
    )
      throw new TypeError("Invalid table column.");
    const name = column.name.trim();
    if (columnIds.has(column.id) || columnNames.has(name.toLocaleLowerCase("en-US")))
      throw new TypeError("Table column IDs and names must be unique.");
    columnIds.add(column.id);
    columnNames.add(name.toLocaleLowerCase("en-US"));
    const { dataNumberFormatCode } = column;
    if (dataNumberFormatCode !== undefined && !validateCellNumberFormatCode(dataNumberFormatCode))
      throw new TypeError("Invalid table column number format.");
    if (
      column.calculatedColumnFormula !== undefined &&
      (typeof column.calculatedColumnFormula !== "string" ||
        !column.calculatedColumnFormula.trim() ||
        !getFormulaAst(column.calculatedColumnFormula))
    )
      throw new TypeError("Invalid calculated column formula.");
    return {
      id: column.id,
      name,
      ...(dataNumberFormatCode === undefined ? {} : { dataNumberFormatCode }),
      ...(column.calculatedColumnFormula !== undefined
        ? { calculatedColumnFormula: column.calculatedColumnFormula }
        : {}),
    };
  });
  const filter = normalizeSheetFilter(table.filter);
  if (
    filter &&
    (filter.range.start.row < range.start.row ||
      filter.range.end.row > range.end.row ||
      filter.range.start.column < range.start.column ||
      filter.range.end.column > range.end.column)
  )
    throw new RangeError("A table filter must remain inside its table range.");
  return {
    id: table.id,
    name: table.name.trim(),
    range,
    columns,
    style: normalizeTableStyleDefinition(table.style),
    headerRow: table.headerRow,
    totalRow: table.totalRow,
    firstColumn: table.firstColumn,
    lastColumn: table.lastColumn,
    bandedRows: table.bandedRows,
    bandedColumns: table.bandedColumns,
    filterButton: table.filterButton,
    filter,
  };
}

function normalizeSheetMetadata(
  state: Pick<
    SheetSparseState,
    | "freezePanes"
    | "filter"
    | "mergedCells"
    | "dataValidations"
    | "outlineGroups"
    | "subtotalMetadata"
    | "duplicateRules"
    | "conditionalFormats"
    | "tables"
    | "pageSetup"
    | "pageDecoration"
    | "drawings"
    | "pivotTables"
    | "protection"
  >,
): SheetMetadata {
  const freezePanes = normalizeFreezePanes(state.freezePanes);
  const mergedCells = validateMergedCellRanges(state.mergedCells);
  if (
    mergedCells.some(
      (range) =>
        (range.start.row < freezePanes.rows && range.end.row >= freezePanes.rows) ||
        (range.start.column < freezePanes.columns && range.end.column >= freezePanes.columns),
    )
  ) {
    throw new RangeError("A frozen pane boundary cannot cut through a merged cell range.");
  }
  const filter = normalizeSheetFilterForSheet(state.filter, mergedCells);
  const dataValidations = normalizeSheetDataValidations(state.dataValidations ?? []);
  const duplicateRules = normalizeSheetDuplicateRules(state.duplicateRules ?? []);
  const conditionalFormats = normalizeConditionalFormatRules(state.conditionalFormats ?? []);
  const tables = (state.tables ?? []).map(normalizeSheetTable);
  const tableIds = new Set<string>();
  const tableNames = new Set<string>();
  for (const table of tables) {
    if (tableIds.has(table.id) || tableNames.has(table.name.toLocaleLowerCase("en-US")))
      throw new TypeError("Table IDs and names must be unique within a sheet.");
    tableIds.add(table.id);
    tableNames.add(table.name.toLocaleLowerCase("en-US"));
  }
  const pageSetup = normalizeSheetPageSetup(state.pageSetup ?? DEFAULT_SHEET_PAGE_SETUP);
  const pageDecoration = normalizeSheetPageDecoration(state.pageDecoration);
  const protection = normalizeSheetProtection(state.protection);
  const outlineGroups = normalizeOutlineGroups(state.outlineGroups ?? []);
  const subtotalMetadata = (state.subtotalMetadata ?? []).map((entry) => {
    if (
      !entry ||
      typeof entry.id !== "string" ||
      !entry.id ||
      !isSheetAddressInBounds(entry.range.start) ||
      !isSheetAddressInBounds(entry.range.end) ||
      !Array.isArray(entry.generatedRows) ||
      entry.generatedRows.some(
        (row) => !Number.isInteger(row) || row < 0 || row >= MAX_SHEET_ROWS,
      ) ||
      (entry.generatedColumns !== undefined &&
        (!Array.isArray(entry.generatedColumns) ||
          entry.generatedColumns.some(
            (column) => !Number.isInteger(column) || column < 0 || column >= MAX_SHEET_COLUMNS,
          ))) ||
      (entry.summaryBelow !== undefined && typeof entry.summaryBelow !== "boolean") ||
      (entry.pageBreakRows !== undefined &&
        (!Array.isArray(entry.pageBreakRows) ||
          entry.pageBreakRows.some(
            (row) => !Number.isInteger(row) || row < 0 || row >= MAX_SHEET_ROWS,
          )))
    )
      throw new TypeError("Invalid subtotal metadata.");
    return {
      ...entry,
      range: { start: { ...entry.range.start }, end: { ...entry.range.end } },
      generatedRows: [...entry.generatedRows],
      ...(entry.generatedColumns ? { generatedColumns: [...entry.generatedColumns] } : {}),
      ...(entry.summaryBelow === undefined ? {} : { summaryBelow: entry.summaryBelow }),
      ...(entry.pageBreakRows ? { pageBreakRows: [...entry.pageBreakRows] } : {}),
    };
  });
  return {
    freezePanes,
    filter,
    mergedCells,
    dataValidations,
    outlineGroups,
    subtotalMetadata,
    duplicateRules,
    conditionalFormats,
    tables,
    pageSetup,
    pageDecoration,
    drawings: normalizeSheetDrawings(state.drawings),
    pivotTables: normalizePivotTables(state.pivotTables),
    protection,
  };
}

export function getSheetMetadata(sheet: Sheet): SheetMetadata {
  return normalizeSheetMetadata(sheet);
}

export function setSheetMetadata(sheet: Sheet, metadata: SheetMetadata): boolean {
  const normalized = normalizeSheetMetadata(metadata);
  assertShapeObjectsForSheet(normalized.drawings, sheet);
  const current = getSheetMetadata(sheet);
  if (areSheetMetadataEqual(current, normalized)) return false;
  sheet.freezePanes = cloneFreezePanes(normalized.freezePanes);
  sheet.filter = normalized.filter ? cloneSheetFilter(normalized.filter) : null;
  sheet.mergedCells = normalized.mergedCells.map((range) => ({
    start: { ...range.start },
    end: { ...range.end },
  }));
  sheet.dataValidations = (normalized.dataValidations ?? []).map((rule) => ({
    ...rule,
    range: { start: { ...rule.range.start }, end: { ...rule.range.end } },
    ...(rule.list ? { list: [...rule.list] } : {}),
  }));
  sheet.outlineGroups = (normalized.outlineGroups ?? []).map((group) => ({ ...group }));
  sheet.subtotalMetadata = (normalized.subtotalMetadata ?? []).map((entry) => ({
    ...entry,
    range: { start: { ...entry.range.start }, end: { ...entry.range.end } },
    generatedRows: [...entry.generatedRows],
    ...(entry.generatedColumns ? { generatedColumns: [...entry.generatedColumns] } : {}),
    ...(entry.summaryBelow === undefined ? {} : { summaryBelow: entry.summaryBelow }),
    ...(entry.pageBreakRows ? { pageBreakRows: [...entry.pageBreakRows] } : {}),
  }));
  sheet.duplicateRules = (normalized.duplicateRules ?? []).map((rule) => ({
    ...rule,
    range: { start: { ...rule.range.start }, end: { ...rule.range.end } },
  }));
  sheet.conditionalFormats = (normalized.conditionalFormats ?? []).map(cloneConditionalFormatRule);
  sheet.tables = (normalized.tables ?? []).map(cloneSheetTable);
  sheet.pageSetup = cloneSheetPageSetup(normalized.pageSetup ?? DEFAULT_SHEET_PAGE_SETUP);
  sheet.pageDecoration = cloneSheetPageDecoration(normalized.pageDecoration);
  sheet.protection = normalizeSheetProtection(normalized.protection);
  sheet.drawings = normalizeSheetDrawings(normalized.drawings);
  sheet.pivotTables = normalizePivotTables(normalized.pivotTables);
  return true;
}

function areSheetMetadataEqual(left: SheetMetadata, right: SheetMetadata): boolean {
  return (
    JSON.stringify(normalizeSheetMetadata(left)) === JSON.stringify(normalizeSheetMetadata(right))
  );
}

function normalizeSparseCell(address: CellAddress, cell: Cell): SheetSparseCell | undefined {
  if (!isSheetAddressInBounds(address)) {
    throw new RangeError(`Cell address ${address.row}:${address.column} is outside the sheet.`);
  }
  const content = normalizeCellContent(cell.content);
  const namedStyle = cloneCellNamedStyleBinding(cell.namedStyle);
  const style = normalizeCellStyleForBinding(cell.style, namedStyle);
  const styleReset = !style && cell.styleReset ? (true as const) : undefined;
  const hyperlink = cloneCellHyperlink(cell.hyperlink);
  const note = cloneCellNote(cell.note);
  const sparkline = cloneCellSparkline(cell.sparkline);
  const threadedComments = cloneCellThreadedComments(cell.threadedComments);
  const empty =
    content === undefined &&
    !style &&
    !styleReset &&
    !namedStyle &&
    !hyperlink &&
    !note &&
    !sparkline &&
    !threadedComments;
  // A legacy default-RGB-only style can normalize to an empty direct style.
  if (empty && !normalizeCellStyle(cell.style)) {
    throw new Error(
      "Sparse state cells must contain content, style, named style, hyperlink, note, sparkline, or threaded comments.",
    );
  }
  if (empty) return;
  const entry: SheetSparseCell = content === undefined ? { address } : { address, content };
  attachCellMetadata(entry, {
    style,
    styleReset,
    namedStyle,
    hyperlink,
    note,
    sparkline,
    threadedComments,
  });
  return entry;
}

function attachCellMetadata(target: Cell, source: Cell): void {
  if (source.style) target.style = source.style;
  if (source.styleReset && !source.style) target.styleReset = true;
  if (source.namedStyle) target.namedStyle = source.namedStyle;
  if (source.hyperlink) target.hyperlink = source.hyperlink;
  if (source.note) target.note = source.note;
  if (source.sparkline) target.sparkline = source.sparkline;
  if (source.threadedComments) target.threadedComments = source.threadedComments;
}

export function normalizeSheetSparseState(state: SheetSparseState): SheetSparseState {
  const cellKeys = new Set<string>();
  const cells: SheetSparseCell[] = [];
  state.cells.forEach((cell) => {
    const entry = normalizeSparseCell({ ...cell.address }, cell);
    const key = createCellKey(cell.address);
    if (cellKeys.has(key)) throw new Error(`Sparse state contains duplicate cell ${key}.`);
    cellKeys.add(key);
    if (entry) cells.push(entry);
  });
  return normalizeSparseMetadata(state, cells);
}

function normalizeSparseMetadata(
  state: Omit<SheetSparseState, "cells">,
  cells: SheetSparseState["cells"],
): SheetSparseState {
  const rowIndexes = new Set<number>();
  const columnIndexes = new Set<number>();

  const defaultRowHeight =
    state.defaultRowHeight === undefined ? DEFAULT_ROW_HEIGHT : state.defaultRowHeight;
  assertDimensionSize(defaultRowHeight, MIN_ROW_HEIGHT, MAX_ROW_HEIGHT, "Default row height");
  const rowHeights = state.rowHeights.map((dimension) => {
    assertDimensionIndex(dimension.index, MAX_SHEET_ROWS, "Row");
    assertDimensionSize(dimension.size, MIN_ROW_HEIGHT, MAX_ROW_HEIGHT, "Row height");
    if (dimension.size === defaultRowHeight) {
      throw new Error("Sparse state cannot store a default row height.");
    }
    if (rowIndexes.has(dimension.index)) {
      throw new Error(`Sparse state contains duplicate row dimension ${dimension.index}.`);
    }
    rowIndexes.add(dimension.index);
    return { ...dimension };
  });

  const columnWidths = state.columnWidths.map((dimension) => {
    assertDimensionIndex(dimension.index, MAX_SHEET_COLUMNS, "Column");
    assertDimensionSize(dimension.size, MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH, "Column width");
    if (dimension.size === (state.defaultColumnWidth ?? DEFAULT_COLUMN_WIDTH)) {
      throw new Error("Sparse state cannot store a default column width.");
    }
    if (columnIndexes.has(dimension.index)) {
      throw new Error(`Sparse state contains duplicate column dimension ${dimension.index}.`);
    }
    columnIndexes.add(dimension.index);
    return { ...dimension };
  });

  const normalizeHiddenIndexes = (
    indexes: readonly number[] | undefined,
    maximum: number,
    axis: string,
  ) => {
    const seen = new Set<number>();
    for (const index of indexes ?? []) {
      assertDimensionIndex(index, maximum, axis);
      if (seen.has(index))
        throw new Error(`Sparse state contains duplicate hidden ${axis.toLowerCase()} ${index}.`);
      seen.add(index);
    }
    return [...seen].sort((left, right) => left - right);
  };
  const defaultColumnWidth = state.defaultColumnWidth ?? DEFAULT_COLUMN_WIDTH;
  assertDimensionSize(
    defaultColumnWidth,
    MIN_COLUMN_WIDTH,
    MAX_COLUMN_WIDTH,
    "Default column width",
  );
  const normalizeAxisStyles = (
    entries: readonly { index: number; style: CellStyle }[] | undefined,
    maximum: number,
    axis: string,
  ) => {
    if (!entries?.length) return [];
    const seen = new Set<number>();
    const result: Array<{ index: number; style: CellStyle }> = [];
    for (const entry of entries) {
      assertDimensionIndex(entry.index, maximum, axis);
      if (seen.has(entry.index)) {
        throw new Error(
          `Sparse state contains duplicate ${axis.toLowerCase()} style ${entry.index}.`,
        );
      }
      const normalized = normalizeDirectCellStyle(entry.style);
      if (!normalized) continue;
      seen.add(entry.index);
      result.push({ index: entry.index, style: normalized });
    }
    return result.sort((left, right) => left.index - right.index);
  };
  const rowStyles = normalizeAxisStyles(state.rowStyles, MAX_SHEET_ROWS, "Row");
  const columnStyles = normalizeAxisStyles(state.columnStyles, MAX_SHEET_COLUMNS, "Column");
  const defaultStyle = normalizeDirectCellStyle(state.defaultStyle);
  const hiddenRows = normalizeHiddenIndexes(state.hiddenRows, MAX_SHEET_ROWS, "Row");
  const hiddenColumns = normalizeHiddenIndexes(state.hiddenColumns, MAX_SHEET_COLUMNS, "Column");

  cells.sort((left, right) => compareCellAddresses(left.address, right.address));
  rowHeights.sort((left, right) => left.index - right.index);
  columnWidths.sort((left, right) => left.index - right.index);
  const metadata = normalizeSheetMetadata(state);
  const floatingImages = normalizePictureObjectCollection(state.floatingImages);
  if (floatingImages.some((image) => !isLegacyPictureObject(image)))
    assertPictureObjectsForSheet(floatingImages, {
      ...createSheet("Picture geometry validation", "picture-geometry-validation"),
      rowHeights: new Map(rowHeights.map((entry) => [entry.index, entry.size])),
      columnWidths: new Map(columnWidths.map((entry) => [entry.index, entry.size])),
      hiddenRows: new Set(hiddenRows),
      hiddenColumns: new Set(hiddenColumns),
      defaultRowHeight,
      defaultColumnWidth,
    });
  if (metadata.drawings?.length) {
    assertShapeObjectsForSheet(metadata.drawings, {
      ...createSheet("Shape geometry validation", "shape-geometry-validation"),
      rowHeights: new Map(rowHeights.map((entry) => [entry.index, entry.size])),
      columnWidths: new Map(columnWidths.map((entry) => [entry.index, entry.size])),
      hiddenRows: new Set(hiddenRows),
      hiddenColumns: new Set(hiddenColumns),
      defaultRowHeight,
      defaultColumnWidth,
    });
  }
  return {
    cells,
    rowHeights,
    columnWidths,
    ...(rowStyles.length ? { rowStyles } : {}),
    ...(columnStyles.length ? { columnStyles } : {}),
    ...(defaultStyle ? { defaultStyle } : {}),
    hiddenRows,
    hiddenColumns,
    ...(defaultRowHeight === DEFAULT_ROW_HEIGHT ? {} : { defaultRowHeight }),
    defaultColumnWidth,
    freezePanes: cloneFreezePanes(metadata.freezePanes),
    filter: metadata.filter ? cloneSheetFilter(metadata.filter) : null,
    mergedCells: metadata.mergedCells.map((range) => ({
      start: { ...range.start },
      end: { ...range.end },
    })),
    dataValidations: metadata.dataValidations ?? [],
    outlineGroups: metadata.outlineGroups ?? [],
    subtotalMetadata: metadata.subtotalMetadata ?? [],
    duplicateRules: metadata.duplicateRules ?? [],
    conditionalFormats: metadata.conditionalFormats ?? [],
    tables: metadata.tables ?? [],
    pageSetup: cloneSheetPageSetup(metadata.pageSetup ?? DEFAULT_SHEET_PAGE_SETUP),
    pageDecoration: cloneSheetPageDecoration(metadata.pageDecoration),
    drawings: normalizeSheetDrawings(metadata.drawings),
    pivotTables: normalizePivotTables(metadata.pivotTables),
    protection: normalizeSheetProtection(metadata.protection),
    floatingImages,
  };
}

function areFloatingImagesEqual(
  left: FloatingImage | undefined,
  right: FloatingImage | undefined,
): boolean {
  return !!left && !!right && arePictureObjectsEqual(left, right);
}

function areSheetSparseStatesEqual(left: SheetSparseState, right: SheetSparseState): boolean {
  if (
    left.cells.length !== right.cells.length ||
    left.rowHeights.length !== right.rowHeights.length ||
    left.columnWidths.length !== right.columnWidths.length ||
    (left.rowStyles?.length ?? 0) !== (right.rowStyles?.length ?? 0) ||
    (left.columnStyles?.length ?? 0) !== (right.columnStyles?.length ?? 0) ||
    !areCellStylesEqual(left.defaultStyle, right.defaultStyle) ||
    left.hiddenRows?.length !== right.hiddenRows?.length ||
    left.hiddenColumns?.length !== right.hiddenColumns?.length ||
    left.defaultRowHeight !== right.defaultRowHeight ||
    left.defaultColumnWidth !== right.defaultColumnWidth ||
    !areSheetMetadataEqual(left, right) ||
    JSON.stringify(left.subtotalMetadata ?? []) !== JSON.stringify(right.subtotalMetadata ?? []) ||
    JSON.stringify(left.duplicateRules ?? []) !== JSON.stringify(right.duplicateRules ?? []) ||
    JSON.stringify(left.conditionalFormats ?? []) !==
      JSON.stringify(right.conditionalFormats ?? []) ||
    JSON.stringify(left.tables ?? []) !== JSON.stringify(right.tables ?? []) ||
    left.floatingImages.length !== right.floatingImages.length
  ) {
    return false;
  }
  return (
    left.cells.every(
      (cell, index) =>
        cell.address.row === right.cells[index]?.address.row &&
        cell.address.column === right.cells[index]?.address.column &&
        areCellContentsEqual(cell.content, right.cells[index]?.content) &&
        areCellStylesEqual(cell.style, right.cells[index]?.style) &&
        Boolean(cell.styleReset) === Boolean(right.cells[index]?.styleReset) &&
        JSON.stringify(cell.namedStyle) === JSON.stringify(right.cells[index]?.namedStyle) &&
        JSON.stringify(cell.hyperlink) === JSON.stringify(right.cells[index]?.hyperlink) &&
        JSON.stringify(cell.note) === JSON.stringify(right.cells[index]?.note) &&
        ((!cell.threadedComments && !right.cells[index]?.threadedComments) ||
          areCellThreadedCommentsEqual(
            cell.threadedComments,
            right.cells[index]?.threadedComments,
          )) &&
        JSON.stringify(cell.sparkline) === JSON.stringify(right.cells[index]?.sparkline),
    ) &&
    left.rowHeights.every(
      (dimension, index) =>
        dimension.index === right.rowHeights[index]?.index &&
        dimension.size === right.rowHeights[index]?.size,
    ) &&
    left.columnWidths.every(
      (dimension, index) =>
        dimension.index === right.columnWidths[index]?.index &&
        dimension.size === right.columnWidths[index]?.size,
    ) &&
    (left.rowStyles ?? []).every(
      (entry, index) =>
        entry.index === right.rowStyles?.[index]?.index &&
        areCellStylesEqual(entry.style, right.rowStyles?.[index]?.style),
    ) &&
    (left.columnStyles ?? []).every(
      (entry, index) =>
        entry.index === right.columnStyles?.[index]?.index &&
        areCellStylesEqual(entry.style, right.columnStyles?.[index]?.style),
    ) &&
    left.hiddenRows!.every((index, position) => index === right.hiddenRows?.[position]) &&
    left.hiddenColumns!.every((index, position) => index === right.hiddenColumns?.[position]) &&
    left.floatingImages.every((image, index) =>
      areFloatingImagesEqual(image, right.floatingImages[index]),
    )
  );
}

export function createSheetSparseState(sheet: Sheet): SheetSparseState {
  const cells: SheetSparseCell[] = [];
  for (const [key, cell] of sheet.cells) {
    const separator = key.indexOf(":");
    const address = {
      row: Number(key.slice(0, separator)),
      column: Number(key.slice(separator + 1)),
    };
    // Map keys already enforce uniqueness when each address has one spelling.
    if (createCellKey(address) !== key) throw new Error(`Invalid sheet cell key ${key}.`);
    const entry = normalizeSparseCell(address, cell);
    if (entry) cells.push(entry);
  }
  return normalizeSparseMetadata(
    {
      rowHeights: [...sheet.rowHeights].map(([index, size]) => ({ index, size })),
      columnWidths: [...sheet.columnWidths].map(([index, size]) => ({
        index,
        size,
      })),
      ...(sheet.rowStyles?.size
        ? { rowStyles: [...sheet.rowStyles].map(([index, style]) => ({ index, style })) }
        : {}),
      ...(sheet.columnStyles?.size
        ? { columnStyles: [...sheet.columnStyles].map(([index, style]) => ({ index, style })) }
        : {}),
      ...(sheet.defaultStyle ? { defaultStyle: sheet.defaultStyle } : {}),
      hiddenRows: [...(sheet.hiddenRows ?? [])],
      hiddenColumns: [...(sheet.hiddenColumns ?? [])],
      defaultRowHeight: getDefaultRowHeight(sheet),
      defaultColumnWidth: getDefaultColumnWidth(sheet),
      freezePanes: cloneFreezePanes(sheet.freezePanes),
      filter: sheet.filter ? cloneSheetFilter(sheet.filter) : null,
      mergedCells: sheet.mergedCells.map((range) => ({
        start: { ...range.start },
        end: { ...range.end },
      })),
      dataValidations: (sheet.dataValidations ?? []).map((rule) => ({
        ...rule,
        range: { start: { ...rule.range.start }, end: { ...rule.range.end } },
        ...(rule.list ? { list: [...rule.list] } : {}),
      })),
      outlineGroups: (sheet.outlineGroups ?? []).map((group) => ({ ...group })),
      subtotalMetadata: (sheet.subtotalMetadata ?? []).map((entry) => ({
        ...entry,
        range: { start: { ...entry.range.start }, end: { ...entry.range.end } },
        generatedRows: [...entry.generatedRows],
        ...(entry.generatedColumns ? { generatedColumns: [...entry.generatedColumns] } : {}),
        ...(entry.summaryBelow === undefined ? {} : { summaryBelow: entry.summaryBelow }),
        ...(entry.pageBreakRows ? { pageBreakRows: [...entry.pageBreakRows] } : {}),
      })),
      duplicateRules: (sheet.duplicateRules ?? []).map((rule) => ({
        ...rule,
        range: { start: { ...rule.range.start }, end: { ...rule.range.end } },
      })),
      conditionalFormats: (sheet.conditionalFormats ?? []).map(cloneConditionalFormatRule),
      tables: (sheet.tables ?? []).map(cloneSheetTable),
      pageSetup: cloneSheetPageSetup(sheet.pageSetup ?? DEFAULT_SHEET_PAGE_SETUP),
      pageDecoration: cloneSheetPageDecoration(sheet.pageDecoration),
      drawings: normalizeSheetDrawings(sheet.drawings),
      pivotTables: normalizePivotTables(sheet.pivotTables),
      protection: normalizeSheetProtection(sheet.protection),
      floatingImages: sheet.floatingImages.map(cloneFloatingImage),
    },
    cells,
  );
}

function populateSheetFromNormalizedState(sheet: Sheet, nextState: SheetSparseState): void {
  sheet.cells.clear();
  sheet.rowHeights.clear();
  sheet.columnWidths.clear();
  sheet.rowStyles?.clear();
  sheet.columnStyles?.clear();
  delete sheet.defaultStyle;
  sheet.hiddenRows?.clear();
  sheet.hiddenColumns?.clear();
  // Object rest reserves extra space on every plain cell. Normalization already
  // detached the payloads, so only attach the optional fields that are present.
  for (const entry of nextState.cells) {
    const cell: Cell = entry.content === undefined ? {} : { content: entry.content };
    attachCellMetadata(cell, entry);
    sheet.cells.set(createCellKey(entry.address), cell);
  }
  for (const dimension of nextState.rowHeights) {
    sheet.rowHeights.set(dimension.index, dimension.size);
  }
  for (const dimension of nextState.columnWidths) {
    sheet.columnWidths.set(dimension.index, dimension.size);
  }
  if (nextState.rowStyles?.length) {
    sheet.rowStyles = new Map(nextState.rowStyles.map((entry) => [entry.index, entry.style]));
  } else {
    delete sheet.rowStyles;
  }
  if (nextState.columnStyles?.length) {
    sheet.columnStyles = new Map(nextState.columnStyles.map((entry) => [entry.index, entry.style]));
  } else {
    delete sheet.columnStyles;
  }
  if (nextState.defaultStyle) sheet.defaultStyle = nextState.defaultStyle;
  sheet.hiddenRows = new Set(nextState.hiddenRows);
  sheet.hiddenColumns = new Set(nextState.hiddenColumns);
  sheet.defaultRowHeight = nextState.defaultRowHeight;
  sheet.defaultColumnWidth = nextState.defaultColumnWidth;
  sheet.freezePanes = cloneFreezePanes(nextState.freezePanes);
  sheet.filter = nextState.filter ? cloneSheetFilter(nextState.filter) : null;
  sheet.mergedCells = nextState.mergedCells.map((range) => ({
    start: { ...range.start },
    end: { ...range.end },
  }));
  sheet.dataValidations = (nextState.dataValidations ?? []).map((rule) => ({
    ...rule,
    range: { start: { ...rule.range.start }, end: { ...rule.range.end } },
    ...(rule.list ? { list: [...rule.list] } : {}),
  }));
  sheet.outlineGroups = (nextState.outlineGroups ?? []).map((group) => ({ ...group }));
  sheet.subtotalMetadata = (nextState.subtotalMetadata ?? []).map((entry) => ({
    ...entry,
    range: { start: { ...entry.range.start }, end: { ...entry.range.end } },
    generatedRows: [...entry.generatedRows],
    ...(entry.generatedColumns ? { generatedColumns: [...entry.generatedColumns] } : {}),
    ...(entry.summaryBelow === undefined ? {} : { summaryBelow: entry.summaryBelow }),
    ...(entry.pageBreakRows ? { pageBreakRows: [...entry.pageBreakRows] } : {}),
  }));
  sheet.duplicateRules = (nextState.duplicateRules ?? []).map((rule) => ({
    ...rule,
    range: { start: { ...rule.range.start }, end: { ...rule.range.end } },
  }));
  sheet.conditionalFormats = (nextState.conditionalFormats ?? []).map(cloneConditionalFormatRule);
  sheet.tables = (nextState.tables ?? []).map(cloneSheetTable);
  sheet.pageSetup = cloneSheetPageSetup(nextState.pageSetup ?? DEFAULT_SHEET_PAGE_SETUP);
  sheet.pageDecoration = cloneSheetPageDecoration(nextState.pageDecoration);
  sheet.drawings = normalizeSheetDrawings(nextState.drawings);
  sheet.pivotTables = normalizePivotTables(nextState.pivotTables);
  sheet.protection = normalizeSheetProtection(nextState.protection);
  sheet.floatingImages = nextState.floatingImages.map(cloneFloatingImage);
}

/** Direct sheet construction from sparse snapshot state, skipping empty-sheet diffing. */
export function createSheetFromNormalizedSparseState(
  name: string,
  id: string,
  state: SheetSparseState,
): Sheet {
  const nextState = normalizeSheetSparseState(state);
  const sheet = createSheet(name, id);
  populateSheetFromNormalizedState(sheet, nextState);
  return sheet;
}

export function replaceSheetSparseState(sheet: Sheet, state: SheetSparseState): boolean {
  const nextState = normalizeSheetSparseState(state);
  const currentState = createSheetSparseState(sheet);
  if (areSheetSparseStatesEqual(currentState, nextState)) {
    return false;
  }
  populateSheetFromNormalizedState(sheet, nextState);
  return true;
}

export function cloneSheetTable(table: SheetTable): SheetTable {
  return {
    ...table,
    range: { start: { ...table.range.start }, end: { ...table.range.end } },
    columns: table.columns.map(({ calculatedColumnFormula, ...column }) => ({
      ...column,
      ...(calculatedColumnFormula === undefined ? {} : { calculatedColumnFormula }),
    })),
    style: {
      ...table.style,
      elements: Object.fromEntries(
        Object.entries(table.style.elements).map(([key, format]) => [
          key,
          format
            ? {
                ...format,
                style: { ...format.style },
                ...(format.innerHorizontal
                  ? { innerHorizontal: { ...format.innerHorizontal } }
                  : {}),
                ...(format.innerVertical ? { innerVertical: { ...format.innerVertical } } : {}),
              }
            : format,
        ]),
      ),
    },
    filter: table.filter ? cloneSheetFilter(table.filter) : null,
  };
}
