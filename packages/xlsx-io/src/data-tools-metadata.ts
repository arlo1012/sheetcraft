import {
  type ExcelDateSystem,
  FORMULA_ERROR_TOKENS,
  formulaErrorCodeFromToken,
  isFormulaErrorCode,
} from "@sheetcraft/core/formula";
import {
  filterDatePeriodFromBounds,
  isFilterDatePeriod,
  isValidFilterDatePeriod,
  type SheetFilterCondition,
  type SheetFilterValueCondition,
} from "@sheetcraft/core/workbook";
import { strFromU8, strToU8 } from "fflate/browser";
import { OoxmlPackage } from "./ooxml-package.js";
import { readXlsxDxfEntries, readXlsxDxfStyle, xlsxDxfXml } from "./conditional-formatting.js";
import { appendNativeWorksheetExtension } from "./native/worksheet-order.js";
import {
  readXlsxDataValidations,
  writeXlsxDataValidations,
  type XlsxDataValidation,
} from "./data-validations.js";
import {
  readSecondGroups,
  nativeDates,
  type DateProjection,
  type SecondGroupValues,
  readDateGroups,
  dateGroupsXml,
} from "./worksheet-filter-dates.js";
import { columnIndex, columnLabel } from "./codec-shared.js";
import { createXlsxColorPalette, type XlsxColorPalette } from "./xlsx-colors.js";
import { attribute, escapeXml as encodeXml } from "./xml-text.js";

export type XlsxRange = {
  start: { row: number; column: number };
  end: { row: number; column: number };
};

export type XlsxFilterValue =
  | { kind: "blank" }
  | { kind: "boolean"; value: boolean }
  | { kind: "number"; value: number }
  | { kind: "string"; value: string }
  | { kind: "error"; code: string };

export type XlsxSimpleFilterCondition = SheetFilterValueCondition;
export type XlsxFilterCondition = SheetFilterCondition;

export type XlsxFilter = {
  range: XlsxRange;
  columns: Array<{
    column: number;
    allowedValues: XlsxFilterValue[];
    condition?: XlsxFilterCondition;
    [nativeDates]?: DateProjection;
  }>;
};

export type XlsxOutlineGroup = {
  axis: "row" | "column";
  start: number;
  end: number;
  collapsed: boolean;
};

export type XlsxDataMetadata = {
  filter: XlsxFilter | null;
  /** Standard row visibility, including manual and derived filter rows. */
  hiddenRows: number[];
  /** Filter-derived rows whose criteria are restored on Sheetcraft import. */
  filterHiddenRows?: number[];
  /** Explicit manual hides, including overlaps with filters and outlines. */
  manualHiddenRows?: number[];
  /** Rows hidden only to preserve a product multi-color filter's open state. */
  colorSetHiddenRows?: number[];
  /** Standard worksheet flag for applied AutoFilter or Advanced Filter criteria. */
  filterMode?: boolean;
  dataValidations: XlsxDataValidation[];
  outlineGroups: XlsxOutlineGroup[];
  /** Zero-based first rows of subsequent printed pages. */
  pageBreakRows?: number[];
  /** Worksheet-wide outline summary placement. */
  summaryBelow?: boolean;
  unsupportedFilters: boolean;
  unsupportedValidations: boolean;
};

function truthy(value: string | undefined): boolean {
  return /^(1|true)$/i.test(value?.trim() ?? "");
}

function parseRange(reference: string): XlsxRange | null {
  const match = /^\$?([A-Z]+)\$?([1-9]\d*)(?::\$?([A-Z]+)\$?([1-9]\d*))?$/i.exec(reference.trim());
  if (!match) return null;
  const startColumn = columnIndex(match[1] ?? "");
  const endColumn = columnIndex(match[3] ?? match[1] ?? "");
  const startRow = Number(match[2]) - 1;
  const endRow = Number(match[4] ?? match[2]) - 1;
  if (startColumn === null || endColumn === null || startRow < 0 || endRow < 0) return null;
  return {
    start: { row: Math.min(startRow, endRow), column: Math.min(startColumn, endColumn) },
    end: { row: Math.max(startRow, endRow), column: Math.max(startColumn, endColumn) },
  };
}

function rangeReference(range: XlsxRange): string {
  return `${columnLabel(range.start.column)}${range.start.row + 1}:${columnLabel(range.end.column)}${range.end.row + 1}`;
}

function filterValue(value: string): XlsxFilterValue {
  const errorCode = formulaErrorCodeFromToken(value);
  if (errorCode) return { kind: "error", code: errorCode };
  if (/^(true|false)$/i.test(value)) return { kind: "boolean", value: /^true$/i.test(value) };
  const numeric = Number(value);
  return value !== "" && Number.isFinite(numeric)
    ? { kind: "number", value: numeric }
    : { kind: "string", value };
}

function decodeCustomFilter(
  operator: string | undefined,
  value: string,
): XlsxSimpleFilterCondition | null {
  const comparison = operator ?? "equal";
  if ((comparison === "equal" || comparison === "notEqual") && /[~*?]/.test(value)) {
    const starts = value.startsWith("*");
    const trailingEscapes = /(~*)\*$/.exec(value)?.[1]?.length ?? 0;
    const ends = value.endsWith("*") && trailingEscapes % 2 === 0;
    const raw = value.slice(starts ? 1 : 0, ends ? -1 : undefined);
    if (comparison === "notEqual" && starts && ends)
      return { kind: "text", operator: "doesNotContain", value: raw };
    if (comparison === "equal" && starts && ends)
      return { kind: "text", operator: "contains", value: raw };
    if (comparison === "notEqual" && starts)
      return { kind: "text", operator: "doesNotEndWith", value: raw };
    if (comparison === "notEqual" && ends)
      return { kind: "text", operator: "doesNotBeginWith", value: raw };
    if (comparison === "equal" && starts) return { kind: "text", operator: "endsWith", value: raw };
    if (comparison === "equal" && ends) return { kind: "text", operator: "beginsWith", value: raw };
    if (comparison === "equal") return { kind: "text", operator: "equals", value };
    if (comparison === "notEqual") return { kind: "text", operator: "notEquals", value };
    return null;
  }
  const numeric = Number(value);
  if (value.trim() !== "" && Number.isFinite(numeric)) {
    const map: Record<
      string,
      Extract<XlsxSimpleFilterCondition, { kind: "number" | "date" }>["operator"]
    > = {
      equal: "equals",
      notEqual: "notEquals",
      greaterThan: "greaterThan",
      greaterThanOrEqual: "greaterThanOrEqual",
      lessThan: "lessThan",
      lessThanOrEqual: "lessThanOrEqual",
    };
    const conditionOperator = map[comparison];
    return conditionOperator
      ? { kind: "number", operator: conditionOperator, value: numeric }
      : null;
  }
  if (comparison === "equal") return { kind: "text", operator: "equals", value };
  if (comparison === "notEqual") return { kind: "text", operator: "notEquals", value };
  if (["greaterThan", "greaterThanOrEqual", "lessThan", "lessThanOrEqual"].includes(comparison))
    return {
      kind: "text",
      operator: comparison as Extract<XlsxSimpleFilterCondition, { kind: "text" }>["operator"],
      value,
    };
  return null;
}

function readColorFilter(
  body: string,
  dxfs: readonly string[],
  palette?: XlsxColorPalette,
): XlsxFilterCondition | null {
  const match = /<colorFilter\b([^>]*)\/?\s*>/i.exec(body);
  if (!match) return null;
  const attrs = match[1] ?? "";
  const dxfId = Number(attribute(attrs, "dxfId"));
  if (!Number.isInteger(dxfId) || dxfId < 0 || !dxfs[dxfId]) return null;
  const target = truthy(attribute(attrs, "cellColor") ?? "1") ? "fill" : "text";
  const dxf = readXlsxDxfStyle(dxfs[dxfId], palette);
  if (dxf.unsupported) return null;
  if (target === "fill") {
    if (typeof dxf.style.fillColor === "string")
      return { kind: "color", target, color: dxf.style.fillColor };
    if (dxf.style.fillColor === false) return { kind: "color", target, color: null };
  } else if (typeof dxf.style.textColor === "string")
    return { kind: "color", target, color: dxf.style.textColor };
  return null;
}

const PRODUCT_COLOR_FILTER_SETS_URI = "{F05D2C50-AD53-4CE0-8F27-4BE69CF538D1}";
const PRODUCT_COLOR_FILTER_SETS_NAMESPACE = "https://sheetcraft.dev/xlsx/filter/v1";
const PRODUCT_ROW_VISIBILITY_URI = "{5287BA6D-C3DA-4B63-96FA-DB7F661264EC}";
const PRODUCT_ROW_VISIBILITY_NAMESPACE = "https://sheetcraft.dev/xlsx/row-visibility/v1";

function readProductRowVisibility(xml: string): {
  filterHiddenRows?: number[];
  manualHiddenRows?: number[];
} {
  const extension = new RegExp(
    `<ext\\b(?=[^>]*\\buri=["']${PRODUCT_ROW_VISIBILITY_URI.replace(/[{}]/g, "\\$&")}["'])[^>]*>([\\s\\S]*?)<\\/ext>`,
    "i",
  ).exec(xml);
  const container = /<sheetcraft:rowVisibility\b([^>]*)\/?\s*>/i.exec(extension?.[1] ?? "");
  const attrs = container?.[1] ?? "";
  if (attribute(attrs, "xmlns:sheetcraft") !== PRODUCT_ROW_VISIBILITY_NAMESPACE) return {};
  const rows = (name: string): number[] =>
    [...new Set((attribute(attrs, name) ?? "").split(","))]
      .filter((value) => /^\d+$/.test(value))
      .map(Number)
      .filter((row) => Number.isInteger(row) && row >= 0 && row < 1_048_576);
  return { filterHiddenRows: rows("filterHiddenRows"), manualHiddenRows: rows("manualHiddenRows") };
}

function productColorFilterSetExtension(xml: string): string | null {
  const extension = new RegExp(
    `<ext\\b(?=[^>]*\\buri=["']${PRODUCT_COLOR_FILTER_SETS_URI.replace(/[{}]/g, "\\$&")}["'])[^>]*>([\\s\\S]*?)<\\/ext>`,
    "i",
  ).exec(xml);
  return extension?.[1] ?? null;
}

function readProductColorFilterSets(xml: string, filter: XlsxFilter | null): XlsxFilter | null {
  if (!filter) return filter;
  const extension = productColorFilterSetExtension(xml);
  if (!extension) return filter;
  const columns = filter.columns.map((column) => ({ ...column }));
  for (const entry of extension.matchAll(
    /<sheetcraft:colorFilterSet\b([^>]*)>([\s\S]*?)<\/sheetcraft:colorFilterSet>/gi,
  )) {
    const attributes = entry[1] ?? "";
    const column = Number(attribute(attributes, "column"));
    const target = attribute(attributes, "target");
    if (
      !Number.isInteger(column) ||
      column < filter.range.start.column ||
      column > filter.range.end.column ||
      (target !== "fill" && target !== "text")
    )
      continue;
    const colors = [...(entry[2] ?? "").matchAll(/<sheetcraft:color\b([^>]*)\/?\s*>/gi)]
      .map((color) => attribute(color[1] ?? "", "value"))
      .filter(
        (color): color is string => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color),
      )
      .map((color) => color.toLowerCase());
    const hasNoFill = /<sheetcraft:noFill\s*\/?\s*>/i.test(entry[2] ?? "");
    const normalized = [...new Set([...colors, ...(hasNoFill ? [null] : [])])];
    if (!normalized.length || (target === "text" && hasNoFill)) continue;
    const index = columns.findIndex((candidate) => candidate.column === column);
    const condition: XlsxFilterCondition = {
      kind: "color-set",
      target,
      colors: normalized,
    };
    if (index === -1) columns.push({ column, allowedValues: [], condition });
    else columns[index] = { ...columns[index]!, condition };
  }
  return { ...filter, columns };
}

function readProductColorFilterSetHiddenRows(xml: string): number[] {
  const extension = productColorFilterSetExtension(xml);
  const container = extension
    ? /<sheetcraft:colorFilterSets\b([^>]*)>/i.exec(extension)?.[1]
    : undefined;
  const rows = attribute(container ?? "", "hiddenRows");
  if (!rows) return [];
  return [
    ...new Set(
      rows
        .split(",")
        .map(Number)
        .filter((row) => Number.isInteger(row) && row >= 0),
    ),
  ];
}

export function readXlsxAutoFilter(
  xml: string,
  dxfs: readonly string[] = [],
  palette?: XlsxColorPalette,
  dateSystem: ExcelDateSystem = "1900",
  expandSeconds?: SecondGroupValues,
): {
  value: XlsxFilter | null;
  unsupported: boolean;
} {
  const match = /<autoFilter\b([^>]*)(?:\/>|>([\s\S]*?)<\/autoFilter>)/i.exec(xml);
  if (!match) return { value: null, unsupported: false };
  const range = parseRange(attribute(match[1] ?? "", "ref") ?? "");
  if (!range) return { value: null, unsupported: true };
  const columns: XlsxFilter["columns"] = [];
  let unsupported = false;
  for (const column of (match[2] ?? "").matchAll(
    /<filterColumn\b([^>]*?)(?:\/>|>([\s\S]*?)<\/filterColumn>)/gi,
  )) {
    const offset = Number(attribute(column[1] ?? "", "colId"));
    if (!Number.isInteger(offset) || offset < 0 || range.start.column + offset > range.end.column) {
      unsupported = true;
      continue;
    }
    const body = column[2] ?? "";
    // A visibility-only column has no filter criterion, not an empty allow-list.
    if (!body.trim()) continue;
    const allowedValues: XlsxFilterValue[] = [];
    let condition: XlsxFilterCondition | undefined;
    const filters = /<filters\b([^>]*)>([\s\S]*?)<\/filters>/i.exec(body);
    if (filters) {
      if (truthy(attribute(filters[1] ?? "", "blank"))) allowedValues.push({ kind: "blank" });
      for (const item of (filters[2] ?? "").matchAll(/<filter\b([^>]*)\/?\s*>/gi)) {
        const value = attribute(item[1] ?? "", "val");
        if (value === undefined) unsupported = true;
        else allowedValues.push(filterValue(value));
      }
      if (/<dateGroupItem\b/i.test(filters[2] ?? "")) {
        const groups = filters[2] ?? "";
        const group = readDateGroups(groups, dateSystem);
        const seconds = group ? null : readSecondGroups(groups, dateSystem);
        if (
          allowedValues.length ||
          (!group && !seconds) ||
          (seconds && expandSeconds && !expandSeconds(range, range.start.column + offset, seconds))
        ) {
          unsupported = true;
          continue;
        }
        if (group) condition = group;
        if (seconds) for (const value of seconds) allowedValues.push({ kind: "number", value });
      }
    }
    const custom = /<customFilters\b([^>]*)>([\s\S]*?)<\/customFilters>/i.exec(body);
    if (custom) {
      const criteria = [...(custom[2] ?? "").matchAll(/<customFilter\b([^>]*)\/?\s*>/gi)];
      if (criteria.length === 1) {
        const value = attribute(criteria[0]?.[1] ?? "", "val");
        condition =
          value === undefined
            ? undefined
            : (decodeCustomFilter(attribute(criteria[0]?.[1] ?? "", "operator"), value) ??
              undefined);
        if (!condition) unsupported = true;
      } else if (criteria.length === 2) {
        const first = attribute(criteria[0]?.[1] ?? "", "val");
        const second = attribute(criteria[1]?.[1] ?? "", "val");
        const left =
          first === undefined
            ? null
            : decodeCustomFilter(attribute(criteria[0]?.[1] ?? "", "operator"), first);
        const right =
          second === undefined
            ? null
            : decodeCustomFilter(attribute(criteria[1]?.[1] ?? "", "operator"), second);
        const operator = truthy(attribute(custom[1] ?? "", "and")) ? "and" : "or";
        // "between" includes both endpoints. Keep strict comparisons as a pair.
        if (
          left?.kind === "number" &&
          right?.kind === "number" &&
          ((operator === "and" &&
            left.operator === "greaterThanOrEqual" &&
            right.operator === "lessThanOrEqual") ||
            (operator === "or" && left.operator === "lessThan" && right.operator === "greaterThan"))
        ) {
          condition = {
            kind: "number",
            operator: operator === "and" ? "between" : "notBetween",
            value: left.value,
            value2: right.value,
          };
        } else if (left && right) {
          condition = { kind: "compound", operator, conditions: [left, right] };
        } else unsupported = true;
      } else unsupported = true;
    }
    const top10 = /<top10\b([^>]*)\/?\s*>/i.exec(body);
    if (top10) {
      const attrs = top10[1] ?? "";
      const count = Number(attribute(attrs, "val") ?? "10");
      const percent = truthy(attribute(attrs, "percent"));
      if (
        Number.isFinite(count) &&
        count > 0 &&
        (percent ? count <= 100 : Number.isInteger(count) && count <= 500)
      )
        condition = {
          kind: "rank",
          count,
          bottom: !truthy(attribute(attrs, "top") ?? "1"),
          percent,
        };
      else unsupported = true;
    }
    const dynamic = /<dynamicFilter\b([^>]*)\/?\s*>/i.exec(body);
    if (dynamic) {
      const attrs = dynamic[1] ?? "";
      const type = attribute(attrs, "type");
      if (type === "aboveAverage" || type === "belowAverage")
        condition = { kind: "average", above: type === "aboveAverage" };
      else if (isFilterDatePeriod(type)) {
        const start = attribute(attrs, "val") ?? "";
        const end = attribute(attrs, "maxVal") ?? "";
        const period = filterDatePeriodFromBounds(type, Number(start), Number(end));
        if (
          attribute(attrs, "valIso") === undefined &&
          attribute(attrs, "maxValIso") === undefined &&
          /^\d+(?:\.0+)?$/.test(start) &&
          /^\d+(?:\.0+)?$/.test(end) &&
          isValidFilterDatePeriod(period)
        )
          condition = period;
        else unsupported = true;
      } else unsupported = true;
    }
    const color = /<colorFilter\b/i.test(body) ? readColorFilter(body, dxfs, palette) : undefined;
    if (color) condition = color;
    else if (/<colorFilter\b/i.test(body)) unsupported = true;
    // Only an explicit empty <filters> list should hide every row. Unknown criteria
    // cannot be represented by an empty allow-list.
    if (!condition && !allowedValues.length && (!filters || filters[2]?.trim())) {
      unsupported = true;
      continue;
    }
    columns.push({
      column: range.start.column + offset,
      allowedValues,
      ...(condition ? { condition } : {}),
    });
  }
  return { value: readProductColorFilterSets(xml, { range, columns }), unsupported };
}

function groupsFromLevels(
  axis: XlsxOutlineGroup["axis"],
  levels: ReadonlyMap<number, number>,
  collapsedMarkers: ReadonlySet<number>,
): XlsxOutlineGroup[] {
  const groups: XlsxOutlineGroup[] = [];
  const maximum = Math.max(0, ...levels.values());
  for (let level = 1; level <= maximum; level += 1) {
    const indices = [...levels.entries()]
      .filter(([, candidate]) => candidate >= level)
      .map(([index]) => index)
      .sort((left, right) => left - right);
    let start: number | undefined;
    let end: number | undefined;
    const finish = () => {
      if (start === undefined || end === undefined) return;
      // Excel stores the collapsed flag on the summary axis immediately after a
      // group (or on its final axis when summary-before is used). Either marker
      // maps to the same product-level collapsed group state.
      groups.push({
        axis,
        start,
        end,
        collapsed: collapsedMarkers.has(end) || collapsedMarkers.has(end + 1),
      });
      start = undefined;
      end = undefined;
    };
    for (const index of indices) {
      if (start === undefined || index !== end! + 1) {
        finish();
        start = index;
      }
      end = index;
    }
    finish();
  }
  return groups;
}

function readOutlineGroups(xml: string): XlsxOutlineGroup[] {
  const rowLevels = new Map<number, number>();
  const rowCollapsed = new Set<number>();
  for (const row of xml.matchAll(/<row\b([^>]*)\/?\s*>/gi)) {
    const attributes = row[1] ?? "";
    const level = Number(attribute(attributes, "outlineLevel"));
    const number = Number(attribute(attributes, "r"));
    if (!Number.isInteger(number) || number < 1) continue;
    if (Number.isInteger(level) && level > 0) rowLevels.set(number - 1, level);
    if (truthy(attribute(attributes, "collapsed"))) rowCollapsed.add(number - 1);
  }
  const columnLevels = new Map<number, number>();
  const columnCollapsed = new Set<number>();
  for (const column of xml.matchAll(/<col\b([^>]*)\/?\s*>/gi)) {
    const attributes = column[1] ?? "";
    const level = Number(attribute(attributes, "outlineLevel"));
    const start = Number(attribute(attributes, "min"));
    const end = Number(attribute(attributes, "max"));
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) continue;
    for (let index = start - 1; index < end; index += 1) {
      if (Number.isInteger(level) && level > 0) columnLevels.set(index, level);
      if (truthy(attribute(attributes, "collapsed"))) columnCollapsed.add(index);
    }
  }
  return [
    ...groupsFromLevels("row", rowLevels, rowCollapsed),
    ...groupsFromLevels("column", columnLevels, columnCollapsed),
  ];
}

export function readXlsxDataMetadata(
  source: OoxmlPackage | Uint8Array,
  dateSystem: ExcelDateSystem = "1900",
  secondReaders?: readonly SecondGroupValues[],
): XlsxDataMetadata[] {
  const pkg = OoxmlPackage.resolve(source);
  const dxfs = readXlsxDxfEntries(pkg.stylesText ?? "");
  const palette = createXlsxColorPalette(pkg.themeText, pkg.stylesText);
  return pkg.worksheetParts.map(({ xml }, index) => {
    const filter = readXlsxAutoFilter(xml, dxfs, palette, dateSystem, secondReaders?.[index]);
    const validations = readXlsxDataValidations(xml);
    return {
      filter: filter.value,
      hiddenRows: [],
      ...readProductRowVisibility(xml),
      colorSetHiddenRows: readProductColorFilterSetHiddenRows(xml),
      dataValidations: validations.values,
      outlineGroups: readOutlineGroups(xml),
      unsupportedFilters: filter.unsupported,
      unsupportedValidations: validations.unsupported,
    };
  });
}

function customCriterion(condition: XlsxSimpleFilterCondition): string[] | null {
  if (condition.kind === "text") {
    const pattern = condition.value;
    const map: Partial<Record<typeof condition.operator, [string, string]>> = {
      contains: ["equal", `*${pattern}*`],
      doesNotContain: ["notEqual", `*${pattern}*`],
      beginsWith: ["equal", `${pattern}*`],
      doesNotBeginWith: ["notEqual", `${pattern}*`],
      endsWith: ["equal", `*${pattern}`],
      doesNotEndWith: ["notEqual", `*${pattern}`],
      greaterThan: ["greaterThan", pattern],
      greaterThanOrEqual: ["greaterThanOrEqual", pattern],
      lessThan: ["lessThan", pattern],
      lessThanOrEqual: ["lessThanOrEqual", pattern],
      equals: ["equal", pattern],
      notEquals: ["notEqual", pattern],
    };
    return map[condition.operator] ?? null;
  }
  if (condition.kind === "date" && Number.isInteger(condition.value)) {
    // Compare the first instant of the following day instead of dropping times.
    if (condition.operator === "greaterThan")
      return ["greaterThanOrEqual", String(condition.value + 1)];
    if (condition.operator === "lessThanOrEqual") return ["lessThan", String(condition.value + 1)];
    if (condition.operator === "equals" || condition.operator === "notEquals") return null;
  }
  const map: Record<string, string> = {
    equals: "equal",
    notEquals: "notEqual",
    greaterThan: "greaterThan",
    greaterThanOrEqual: "greaterThanOrEqual",
    lessThan: "lessThan",
    lessThanOrEqual: "lessThanOrEqual",
  };
  const operator = map[condition.operator];
  return operator ? [operator, String(condition.value)] : null;
}

export function hasUnsupportedFilterPair(
  condition: XlsxFilterCondition | undefined,
  system: ExcelDateSystem,
): boolean {
  return (
    condition?.kind === "compound" &&
    !dateGroupsXml(condition, system) &&
    condition.conditions.some((item) => customCriterion(item) === null)
  );
}

function customFiltersXml(criteria: string[][], join: "and" | "or" = "or"): string {
  return `<customFilters${join === "and" ? ' and="1"' : ""}>${criteria.map(([operator, value]) => `<customFilter operator="${operator}" val="${encodeXml(value!)}"/>`).join("")}</customFilters>`;
}

export function writeXlsxAutoFilter(
  filter: XlsxFilter,
  options?: {
    colorDxfId?: (condition: Extract<XlsxFilterCondition, { kind: "color" }>) => number;
    hideButtons?: boolean;
    dateSystem?: ExcelDateSystem;
  },
): string {
  let columns = filter.columns
    .map((source) => {
      const offset = source.column - filter.range.start.column;
      const column = source[nativeDates] ?? source;
      if (typeof column === "string")
        return `<filterColumn colId="${offset}">${column}</filterColumn>`;
      // OOXML can express exactly one color criterion. A color-set is stored
      // in the product extension below, so do not reinterpret it as matching
      // its cell values (equal values may have different colors).
      if (column.condition?.kind === "color-set" && column.allowedValues.length === 0) return "";
      const values: XlsxFilterValue[] = column.allowedValues;
      const blanks = values.some((value) => value.kind === "blank");
      const items = values
        .filter((value) => value.kind !== "blank")
        .map((value) => {
          const text =
            value.kind === "error"
              ? isFormulaErrorCode(value.code)
                ? FORMULA_ERROR_TOKENS[value.code]
                : `#${value.code}`
              : String(value.value);
          return `\n<filter val="${encodeXml(text)}"/>`;
        })
        .join("");
      let filters = values.length
        ? `<filters${blanks ? ' blank="1"' : ""}>${items}</filters>`
        : column.condition
          ? ""
          : "<filters></filters>";
      let custom = "";
      if (column.condition) {
        const dateGroups = dateGroupsXml(column.condition, options?.dateSystem ?? "1900");
        if (dateGroups) filters = dateGroups;
        else if (column.condition.kind === "compound") {
          if (
            column.condition.datePeriod !== undefined &&
            isValidFilterDatePeriod(column.condition)
          ) {
            const [start, end] = column.condition.conditions;
            custom = `<dynamicFilter type="${column.condition.datePeriod}" val="${start.value}" maxVal="${end.value}"/>`;
          } else {
            const criteria = column.condition.conditions.map(customCriterion);
            if (criteria.every((criterion): criterion is string[] => criterion !== null))
              custom = customFiltersXml(criteria, column.condition.operator);
          }
        } else if (
          column.condition.kind === "text" ||
          column.condition.kind === "number" ||
          column.condition.kind === "date"
        ) {
          const { kind, operator, value, value2 } = column.condition;
          const span = operator === "between" || operator === "notBetween";
          const wholeDays =
            kind === "date" && Number.isInteger(value) && (!span || Number.isInteger(value2));
          if (
            (span && value2 !== undefined) ||
            (wholeDays && (operator === "equals" || operator === "notEquals"))
          ) {
            const inside = operator === "between" || operator === "equals";
            const upper = wholeDays ? Number(span ? value2 : value) + 1 : value2;
            custom = customFiltersXml(
              [
                [inside ? "greaterThanOrEqual" : "lessThan", String(value)],
                [
                  inside
                    ? wholeDays
                      ? "lessThan"
                      : "lessThanOrEqual"
                    : wholeDays
                      ? "greaterThanOrEqual"
                      : "greaterThan",
                  String(upper),
                ],
              ],
              inside ? "and" : "or",
            );
          } else {
            const criterion = customCriterion(column.condition);
            if (criterion) custom = customFiltersXml([criterion]);
          }
        }
      }
      const special =
        column.condition?.kind === "rank"
          ? `<top10 val="${column.condition.count}"${column.condition.percent ? ' percent="1"' : ""}${column.condition.bottom ? ' top="0"' : ""}/>`
          : column.condition?.kind === "average"
            ? `<dynamicFilter type="${column.condition.above ? "aboveAverage" : "belowAverage"}"/>`
            : column.condition?.kind === "color"
              ? `<colorFilter dxfId="${options?.colorDxfId?.(column.condition) ?? 0}"${column.condition.target === "fill" ? ' cellColor="1"' : ' cellColor="0"'}/>`
              : "";
      return `<filterColumn colId="${offset}">${filters}${custom}${special}</filterColumn>`;
    })
    .join("");
  if (options?.hideButtons) {
    const sourceColumns = [
      ...columns.matchAll(/<filterColumn colId="(\d+)">([\s\S]*?)<\/filterColumn>/g),
    ];
    const criteria = new Map(sourceColumns.map((match) => [Number(match[1]), match[2]!] as const));
    const width = filter.range.end.column - filter.range.start.column + 1;
    if (
      criteria.size !== sourceColumns.length ||
      [...criteria.keys()].some(
        (index) => !Number.isSafeInteger(index) || index < 0 || index >= width,
      )
    )
      throw new RangeError("Invalid filter columns for hidden native table buttons.");
    columns = Array.from({ length: width }, (_, offset) => {
      const body = criteria.get(offset);
      return body === undefined
        ? `<filterColumn colId="${offset}" hiddenButton="1"/>`
        : `<filterColumn colId="${offset}" hiddenButton="1">${body}</filterColumn>`;
    }).join("");
  }
  return `<autoFilter ref="${rangeReference(filter.range)}">${columns}</autoFilter>`;
}

/**
 * OOXML's colorFilter is singular.  A multi-color filter is retained in this
 * product extension. Only an explicitly supplied value criterion is emitted;
 * deriving values from colors would falsely narrow the file.
 */
function writeProductColorFilterSets(
  filter: XlsxFilter | null,
  hiddenRows: readonly number[] = [],
): string {
  const entries = (filter?.columns ?? [])
    .filter((column) => column.condition?.kind === "color-set")
    .map((column) => {
      const condition = column.condition as Extract<XlsxFilterCondition, { kind: "color-set" }>;
      const colors = condition.colors
        .map((color) =>
          color === null
            ? "<sheetcraft:noFill/>"
            : `<sheetcraft:color value="${encodeXml(color.toUpperCase())}"/>`,
        )
        .join("");
      return `<sheetcraft:colorFilterSet column="${column.column}" target="${condition.target}">${colors}</sheetcraft:colorFilterSet>`;
    })
    .join("");
  return entries || hiddenRows.length
    ? `<ext uri="${PRODUCT_COLOR_FILTER_SETS_URI}"><sheetcraft:colorFilterSets xmlns:sheetcraft="${PRODUCT_COLOR_FILTER_SETS_NAMESPACE}"${hiddenRows.length ? ` hiddenRows="${hiddenRows.join(",")}"` : ""}>${entries}</sheetcraft:colorFilterSets></ext>`
    : "";
}

function writeProductColorFilterSetExtension(
  xml: string,
  filter: XlsxFilter | null,
  hiddenRows: readonly number[] = [],
): string {
  const extension = writeProductColorFilterSets(filter, hiddenRows);
  if (!extension) return xml;
  return writeProductExtension(xml, PRODUCT_COLOR_FILTER_SETS_URI, extension);
}

function writeProductExtension(xml: string, uri: string, extension: string): string {
  const existing = new RegExp(
    `<ext\\b(?=[^>]*\\buri=["']${uri.replace(/[{}]/g, "\\$&")}["'])[^>]*(?:\\/>|>[\\s\\S]*?<\\/ext>)`,
    "i",
  );
  const withoutExisting = xml.replace(existing, "");
  if (/<(?:\w+:)?worksheet\b/i.test(withoutExisting))
    return appendNativeWorksheetExtension(withoutExisting, extension);
  if (/<extLst\b[^>]*\/>/i.test(withoutExisting))
    return withoutExisting.replace(/<extLst\b[^>]*\/>/i, `<extLst>${extension}</extLst>`);
  if (/<extLst\b[^>]*>/i.test(withoutExisting))
    return withoutExisting.replace(/<\/extLst>/i, `${extension}</extLst>`);
  if (/<\/worksheet>/i.test(withoutExisting))
    return withoutExisting.replace(/<\/worksheet>/i, `<extLst>${extension}</extLst></worksheet>`);
  return withoutExisting.replace(/<\/table>/i, `<extLst>${extension}</extLst></table>`);
}

function writeProductRowVisibility(xml: string, metadata: XlsxRowVisibility): string {
  const filterRows = metadata.filterHiddenRows ?? [];
  const manualRows = metadata.manualHiddenRows ?? [];
  if (!filterRows.length && !manualRows.length) return xml;
  const extension = `<ext uri="${PRODUCT_ROW_VISIBILITY_URI}"><sheetcraft:rowVisibility xmlns:sheetcraft="${PRODUCT_ROW_VISIBILITY_NAMESPACE}"${filterRows.length ? ` filterHiddenRows="${filterRows.join(",")}"` : ""}${manualRows.length ? ` manualHiddenRows="${manualRows.join(",")}"` : ""}/></ext>`;
  return writeProductExtension(xml, PRODUCT_ROW_VISIBILITY_URI, extension);
}

type XlsxRowVisibility = Pick<XlsxDataMetadata, "filterHiddenRows" | "manualHiddenRows">;

/** ISO/IEC 29500 sheetPr@filterMode covers worksheet and table AutoFilters. */
function writeFilterMode(xml: string, enabled: boolean | undefined): string {
  if (enabled === undefined) return xml;
  const sheetPr = /<sheetPr\b([^>]*?)(\/?)>/i;
  if (sheetPr.test(xml))
    return xml.replace(
      sheetPr,
      (_match, attrs: string, closing: string) =>
        `<sheetPr${attrs.replace(/\sfilterMode\s*=\s*(["'])[^"']*\1/gi, "")}${enabled ? ' filterMode="1"' : ""}${closing}>`,
    );
  if (!enabled) return xml;
  return xml.replace(/<worksheet\b[^>]*>/i, (match) => `${match}<sheetPr filterMode="1"/>`);
}

/**
 * Color filters address differential styles by global styles.xml index. This runs
 * after conditional-format and table-style writers have allocated their DXFs, then
 * rewrites only the autoFilters owned by the export workbook.
 */
export function writeXlsxFilterColorFormats(
  entries: Record<string, Uint8Array>,
  sheets: readonly {
    filter: XlsxFilter | null;
    tables?: readonly { name: string; filter: XlsxFilter | null }[];
  }[],
  dateSystem: ExcelDateSystem = "1900",
): void {
  const styles = entries["xl/styles.xml"];
  if (!styles) throw new Error("Missing generated XLSX styles.");
  if (
    !sheets.some(
      (sheet) =>
        sheet.filter?.columns.some(
          (column) => column.condition?.kind === "color" || column.condition?.kind === "color-set",
        ) ||
        sheet.tables?.some((table) =>
          table.filter?.columns.some(
            (column) =>
              column.condition?.kind === "color" || column.condition?.kind === "color-set",
          ),
        ),
    )
  )
    return;
  const source = strFromU8(styles);
  const dxfs = readXlsxDxfEntries(source).map((entry) => `<dxf>${entry}</dxf>`);
  const ids = new Map<string, number>();
  dxfs.forEach((xml, index) => ids.set(xml, index));
  const dxfId = (condition: Extract<XlsxFilterCondition, { kind: "color" }>) => {
    const xml =
      condition.target === "fill"
        ? xlsxDxfXml(
            condition.color === null
              ? { fillColor: null, fillPattern: null }
              : { fillColor: condition.color },
          )
        : xlsxDxfXml({ textColor: condition.color ?? "#000000" });
    let id = ids.get(xml);
    if (id === undefined) {
      id = dxfs.length;
      dxfs.push(xml);
      ids.set(xml, id);
    }
    return id;
  };
  const options = { colorDxfId: dxfId, dateSystem };
  for (const [index, sheet] of sheets.entries()) {
    if (!sheet.filter) continue;
    const path = `xl/worksheets/sheet${index + 1}.xml`;
    const entry = entries[path];
    if (!entry) continue;
    const xml = strFromU8(entry);
    entries[path] = strToU8(
      xml.replace(/<autoFilter\b[^>]*(?:\/>|>[\s\S]*?<\/autoFilter>)/i, () =>
        writeXlsxAutoFilter(sheet.filter!, options),
      ),
    );
  }
  const tables = new Map(
    sheets.flatMap((sheet) =>
      (sheet.tables ?? []).flatMap((table) =>
        table.filter ? [[table.name, table.filter] as const] : [],
      ),
    ),
  );
  for (const [path, entry] of Object.entries(entries)) {
    if (!/^xl\/tables\/table\d+\.xml$/i.test(path)) continue;
    const xml = strFromU8(entry);
    const name = /<table\b([^>]*)>/i.exec(xml)?.[1];
    const filter = name
      ? tables.get(attribute(name, "displayName") ?? attribute(name, "name") ?? "")
      : undefined;
    if (!filter) continue;
    entries[path] = strToU8(
      xml.replace(/<autoFilter\b[^>]*(?:\/>|>[\s\S]*?<\/autoFilter>)/i, () =>
        writeXlsxAutoFilter(filter, options),
      ),
    );
    entries[path] = strToU8(writeProductColorFilterSetExtension(strFromU8(entries[path]!), filter));
  }
  const dxfContainer = `<dxfs count="${dxfs.length}">${dxfs.join("")}</dxfs>`;
  entries["xl/styles.xml"] = strToU8(
    /<dxfs\b[^>]*>[\s\S]*?<\/dxfs>|<dxfs\b[^>]*\/?\s*>/i.test(source)
      ? source.replace(/<dxfs\b[^>]*>[\s\S]*?<\/dxfs>|<dxfs\b[^>]*\/?\s*>/i, () => dxfContainer)
      : source.replace(/<tableStyles\b/i, () => `${dxfContainer}<tableStyles`),
  );
}

function replaceElement(xml: string, tag: string, replacement: string, after: RegExp): string {
  const expression = new RegExp(`<${tag}\\b[^>]*(?:\\/>|>[\\s\\S]*?<\\/${tag}>)`, "i");
  if (expression.test(xml)) return xml.replace(expression, () => replacement);
  return xml.replace(after, (match) => `${match}${replacement}`);
}

function outlineLevel(
  groups: readonly XlsxOutlineGroup[],
  axis: XlsxOutlineGroup["axis"],
  index: number,
): number {
  return groups.filter((group) => group.axis === axis && group.start <= index && group.end >= index)
    .length;
}

function writeOutlineGroups(xml: string, groups: readonly XlsxOutlineGroup[]): string {
  let output = xml;
  const rows = groups.filter((group) => group.axis === "row");
  const columns = groups.filter((group) => group.axis === "column");
  const rowIndices = new Set(
    rows.flatMap((group) => [
      ...Array.from({ length: group.end - group.start + 1 }, (_, index) => group.start + index),
      ...(group.collapsed && group.end < 1_048_575 ? [group.end + 1] : []),
    ]),
  );
  for (const row of [...rowIndices].sort((left, right) => left - right)) {
    const level = outlineLevel(groups, "row", row);
    const collapsed = rows.some((group) => group.collapsed && group.end + 1 === row);
    const hidden = rows.some((group) => group.collapsed && group.start <= row && group.end >= row);
    // Keep the self-closing slash in the terminator, before appending attributes.
    const expression = new RegExp(`(<row\\b(?=[^>]*\\br=["']${row + 1}["'])[^>]*?)(/?>)`, "i");
    if (expression.test(output)) {
      output = output.replace(expression, (_match, start: string, close: string) => {
        const normalized = start.replace(/\s(?:outlineLevel|collapsed)=["'][^"']*["']/gi, "");
        const hasHidden = /\bhidden=["'](?:1|true)["']/i.test(normalized);
        return `${normalized}${level ? ` outlineLevel="${level}"` : ""}${hidden && !hasHidden ? ' hidden="1"' : ""}${collapsed ? ' collapsed="1"' : ""}${close}`;
      });
    } else {
      output = output.replace(
        /<\/sheetData>/i,
        `<row r="${row + 1}"${level ? ` outlineLevel="${level}"` : ""}${hidden ? ' hidden="1"' : ""}${collapsed ? ' collapsed="1"' : ""}/></sheetData>`,
      );
    }
  }
  if (columns.length) {
    const min = Math.min(...columns.map((group) => group.start)) + 1;
    const max =
      Math.max(
        ...columns.map((group) => group.end + (group.collapsed && group.end < 16_383 ? 1 : 0)),
      ) + 1;
    const additions: string[] = [];
    for (let column = min - 1; column < max; column += 1) {
      const level = outlineLevel(groups, "column", column);
      const collapsed = columns.some((group) => group.collapsed && group.end + 1 === column);
      const hidden = columns.some(
        (group) => group.collapsed && group.start <= column && group.end >= column,
      );
      const expression = new RegExp(
        `(<col\\b(?=[^>]*\\bmin=["']${column + 1}["'])(?=[^>]*\\bmax=["']${column + 1}["'])[^>]*?)(/?>)`,
        "i",
      );
      if (expression.test(output)) {
        output = output.replace(expression, (_match, start: string, close: string) => {
          const normalized = start.replace(/\s(?:outlineLevel|collapsed)=["'][^"']*["']/gi, "");
          const hasHidden = /\bhidden=["'](?:1|true)["']/i.test(normalized);
          return `${normalized}${level ? ` outlineLevel="${level}"` : ""}${hidden && !hasHidden ? ' hidden="1"' : ""}${collapsed ? ' collapsed="1"' : ""}${close}`;
        });
      } else {
        additions.push(
          `<col min="${column + 1}" max="${column + 1}" outlineLevel="${level}"${hidden ? ' hidden="1"' : ""}${collapsed ? ' collapsed="1"' : ""} customWidth="1"/>`,
        );
      }
    }
    if (additions.length) {
      if (/<cols\b[^>]*>/i.test(output))
        output = output.replace(/<\/cols>/i, `${additions.join("")}</cols>`);
      else
        output = output.replace(
          /<sheetFormatPr\b[^>]*\/?\s*>/i,
          (match) => `${match}<cols>${additions.join("")}</cols>`,
        );
    }
  }
  return output;
}

/**
 * `outlinePr` is worksheet-wide.  We only write it when subtotal metadata
 * explicitly selected a placement, preserving the default worksheet layout for
 * workbooks that have no subtotal layout option.
 */
function writeOutlineSummaryBelow(xml: string, summaryBelow: boolean | undefined): string {
  if (summaryBelow === undefined) return xml;
  const outline = (attributes = "") =>
    `<outlinePr${attributes.replace(/\ssummaryBelow\s*=\s*(["'])[^"']*\1/gi, "")} summaryBelow="${summaryBelow ? "1" : "0"}"/>`;
  const existing = /<outlinePr\b([^>]*?)(?:\/>|>[\s\S]*?<\/outlinePr>)/i;
  if (existing.test(xml))
    return xml.replace(existing, (_match, attributes: string) => outline(attributes));
  const sheetPr = /<sheetPr\b([^>]*?)(?:\/>|>([\s\S]*?)<\/sheetPr>)/i;
  if (sheetPr.test(xml))
    return xml.replace(
      sheetPr,
      (_match, attributes: string, content?: string) =>
        `<sheetPr${attributes}>${content ?? ""}${outline()}</sheetPr>`,
    );
  return xml.replace(/<worksheet\b[^>]*>/i, (match) => `${match}<sheetPr>${outline()}</sheetPr>`);
}

/**
 * OOXML `brk@id` is the one-based final row of the preceding page.  Product
 * metadata instead names the zero-based first row on the following page, so
 * both values are numerically identical (for example, row 3 starts Excel row
 * 4 and writes id=3).  Apache POI uses the same conversion in XSSFSheet.
 */
function writeRowBreaks(xml: string, rows: readonly number[] | undefined): string {
  if (rows === undefined) return xml;
  const output = xml.replace(/<rowBreaks\b[^>]*(?:\/>|>[\s\S]*?<\/rowBreaks>)/i, "");
  const breaks = [...new Set(rows)]
    .filter(Number.isInteger)
    .filter((row) => row >= 1 && row < 1_048_576)
    .sort((left, right) => left - right);
  if (!breaks.length) return output;
  const rowBreaks = `<rowBreaks count="${breaks.length}" manualBreakCount="${breaks.length}">${breaks.map((row) => `<brk id="${row}" max="16383" man="1"/>`).join("")}</rowBreaks>`;
  const after = /<headerFooter\b[^>]*(?:\/>|>[\s\S]*?<\/headerFooter>)/i.test(output)
    ? /<headerFooter\b[^>]*(?:\/>|>[\s\S]*?<\/headerFooter>)/i
    : /<pageSetup\b[^>]*\/>/i.test(output)
      ? /<pageSetup\b[^>]*\/>/i
      : /<pageMargins\b[^>]*\/>/i.test(output)
        ? /<pageMargins\b[^>]*\/>/i
        : /<sheetData\b[^>]*(?:\/>|>[\s\S]*?<\/sheetData>)/i;
  return output.replace(after, (match) => `${match}${rowBreaks}`);
}

/**
 * Persist every filter's current visibility as standard row attributes,
 * including blank rows which need an explicit sheetData row element.
 */
function writeHiddenRows(xml: string, rows: readonly number[]): string {
  const hiddenRows = [...new Set(rows)]
    .filter(Number.isInteger)
    .filter((value) => value >= 0 && value < 1_048_576)
    .sort((left, right) => left - right);
  if (hiddenRows.length === 0) return xml;
  const sheetData = /<sheetData\b([^>]*?)(?:\/>|>([\s\S]*?)<\/sheetData>)/i.exec(xml);
  if (!sheetData) return xml;
  const attributes = sheetData[1] ?? "";
  const content = sheetData[2] ?? "";
  const rowElements = /<row\b[^>]*(?:\/>|>[\s\S]*?<\/row>)/gi;
  let nextHidden = 0;
  const patched = content.replace(rowElements, (element) => {
    const opening = /<row\b([^>]*?)(\/?)>/i.exec(element);
    const rowNumber = opening ? Number(attribute(opening[1] ?? "", "r")) : Number.NaN;
    const rowIndex = rowNumber - 1;
    let additions = "";
    while (nextHidden < hiddenRows.length && hiddenRows[nextHidden]! < rowIndex) {
      additions += `<row r="${hiddenRows[nextHidden]! + 1}" hidden="1"/>`;
      nextHidden += 1;
    }
    if (hiddenRows[nextHidden] !== rowIndex || !opening) return `${additions}${element}`;
    nextHidden += 1;
    const original = opening[1] ?? "";
    const normalized = original.replace(/\shidden\s*=\s*(["'])[^"']*\1/gi, "");
    const replacement = `<row${normalized} hidden="1"${opening[2] ?? ""}>`;
    return `${additions}${element.replace(opening[0], () => replacement)}`;
  });
  const trailing = hiddenRows
    .slice(nextHidden)
    .map((row) => `<row r="${row + 1}" hidden="1"/>`)
    .join("");
  const replacement = `<sheetData${attributes}>${patched}${trailing}</sheetData>`;
  return xml.replace(sheetData[0], () => replacement);
}

export function writeXlsxDataMetadata(
  entries: Record<string, Uint8Array>,
  sheets: readonly Omit<XlsxDataMetadata, "unsupportedFilters" | "unsupportedValidations">[],
  sheetNames: readonly string[] = [],
  dateSystem: ExcelDateSystem = "1900",
): void {
  for (const [index, metadata] of sheets.entries()) {
    const path = `xl/worksheets/sheet${index + 1}.xml`;
    const entry = entries[path];
    if (!entry) continue;
    let xml = strFromU8(entry);
    if (metadata.filter)
      xml = replaceElement(
        xml,
        "autoFilter",
        writeXlsxAutoFilter(metadata.filter, { dateSystem }),
        /<sheetData\b[^>]*(?:\/>|>[\s\S]*?<\/sheetData>)/i,
      );
    if (metadata.filter || metadata.colorSetHiddenRows?.length)
      xml = writeProductColorFilterSetExtension(xml, metadata.filter, metadata.colorSetHiddenRows);
    xml = writeProductRowVisibility(xml, metadata);
    xml = writeFilterMode(xml, metadata.filterMode);
    if (metadata.dataValidations.length)
      xml = writeXlsxDataValidations(xml, metadata.dataValidations, sheetNames[index]);
    xml = writeHiddenRows(xml, metadata.hiddenRows);
    xml = writeOutlineGroups(xml, metadata.outlineGroups);
    xml = writeOutlineSummaryBelow(xml, metadata.summaryBelow);
    xml = writeRowBreaks(xml, metadata.pageBreakRows);
    entries[path] = strToU8(xml);
  }
}
