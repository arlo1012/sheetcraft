import {
  datePartsToExcelSerial,
  excelSerialToDateParts,
  type ExcelDateSystem,
} from "@sheetcraft/core/formula";
import { doesSheetFilterColumnMatch } from "@sheetcraft/core/commands";
import { calendarDateFormat } from "@sheetcraft/core/number-format";
import {
  getCellStyle,
  type CellRange,
  type Sheet,
  type SheetFilter,
  type SheetFilterColumn,
  type SheetFilterCondition,
  type SheetFilterValueCondition,
  type SheetEvaluator,
} from "@sheetcraft/core/workbook";
import { attribute } from "./xml-text.js";
import type { NativeSheetData } from "./native/model.js";
import { MAX_SPARSE_CELLS } from "./codec-shared.js";

const secondsPerDay = 86400;
const secondKey = (serial: number) => Math.round(serial * secondsPerDay);

/** Expand native second groups to exact values without rounding the source cells. */
export type SecondGroupValues = (range: CellRange, column: number, seconds: Set<number>) => boolean;

export function secondGroupReaders(sheets: readonly NativeSheetData[]): SecondGroupValues[] {
  let budget = MAX_SPARSE_CELLS;
  return sheets.map(({ rows }) => (range, column, seconds) => {
    const keys = new Set(Array.from(seconds, secondKey));
    budget -= range.end.row - range.start.row;
    if (budget < 0) return false;
    for (let r = range.start.row + 2; r <= range.end.row + 1; r++) {
      const cell = rows.get(r)?.cells.get(column + 1);
      const value = cell?.formula === undefined ? cell?.value : cell.result;
      if (typeof value === "number" && keys.has(secondKey(value))) seconds.add(value);
    }
    return true;
  });
}

export function readSecondGroups(body: string, system: ExcelDateSystem): Set<number> | null {
  const values = new Set<number>();
  for (const match of body.matchAll(/<dateGroupItem\b([^>]*)\/?\s*>/gi)) {
    const attrs = match[1]!;
    if (attribute(attrs, "dateTimeGrouping") !== "second") return null;
    const part = (key: string) => {
      const value = attribute(attrs, key) ?? "";
      return (key === "year" ? /^\d{4}$/ : /^\d{1,2}$/).test(value) ? Number(value) : Number.NaN;
    };
    const day = part("day");
    if (!day) return null;
    try {
      values.add(
        datePartsToExcelSerial(
          {
            year: part("year"),
            month: part("month"),
            day,
            hour: part("hour"),
            minute: part("minute"),
            second: part("second"),
            millisecond: 0,
          },
          system,
        ),
      );
    } catch {
      return null;
    }
  }
  return values.size ? values : null;
}

// Only an export-time copy of the column can have this key. No new snapshot fields.
export const nativeDates = Symbol("nativeDates");
export type DateProjection = SheetFilterColumn | string;
type ProjectedColumn = SheetFilterColumn & { [nativeDates]?: DateProjection };

function secondGroupsXml(keys: Set<number>, system: ExcelDateSystem): string | undefined {
  const groups: string[] = [];
  for (const key of keys) {
    try {
      const { year, month, day, hour, minute, second } = excelSerialToDateParts(
        key / secondsPerDay,
        system,
      );
      if (!day) return;
      groups.push(
        `<dateGroupItem year="${year}" month="${month}" day="${day}" hour="${hour}" minute="${minute}" second="${second}" dateTimeGrouping="second"/>`,
      );
    } catch {
      return;
    }
  }
  return `<filters>${groups.join("")}</filters>`;
}

/** WPS matches plain value lists against display text. Use bounds or native seconds for calendar values. */
export function projectDateFilters(
  sheet: Sheet,
  evaluator: SheetEvaluator,
  system: ExcelDateSystem,
  onLoss: () => void,
): Sheet {
  let budget = MAX_SPARSE_CELLS;
  function calendarColumn(range: CellRange, column: number): boolean {
    for (let row = range.start.row + 1; row <= range.end.row && budget > 0; row++) {
      budget--;
      const address = { row, column };
      const value = evaluator.getComputedValue(address);
      if (typeof value === "number")
        return Boolean(calendarDateFormat(getCellStyle(sheet, address)?.numberFormat, value));
    }
    return false;
  }

  function project(column: SheetFilterColumn, range: CellRange): ProjectedColumn {
    const { condition, allowedValues } = column;
    if (!allowedValues.length) return column;
    // Ordinary numeric lists need no date sets or scan of the rest of the column.
    if (
      !condition &&
      (allowedValues[0]?.kind !== "number" || !calendarColumn(range, column.column))
    )
      return column;
    let selected = allowedValues;
    if (condition) {
      if (
        condition.kind !== "date" &&
        !(condition.kind === "compound" && condition.conditions.every((c) => c.kind === "date"))
      )
        return column;
      // A native column cannot express an intersection of a date rule and checked items.
      onLoss();
      const rule = { ...column, allowedValues: [] };
      selected = allowedValues.filter((value) => doesSheetFilterColumnMatch(rule, value));
    }
    // Keep the original fields for the worksheet/table ownership comparison.
    const output = (projection: DateProjection): ProjectedColumn => ({
      ...column,
      [nativeDates]: projection,
    });
    const fallback = () =>
      condition ? output({ column: column.column, allowedValues: selected }) : column;
    const exact = new Set<number>();
    for (const item of selected) {
      if (item.kind !== "number") return fallback();
      exact.add(item.value);
    }
    // An empty list loses its criterion in WPS. Non-overlapping bounds keep zero rows.
    if (!exact.size)
      return output({
        column: column.column,
        allowedValues: [],
        condition: {
          kind: "compound",
          operator: "and",
          conditions: [
            { kind: "number", operator: "greaterThanOrEqual", value: 0 },
            { kind: "number", operator: "lessThan", value: 0 },
          ],
        },
      });
    if (exact.size === 1) {
      const [value] = exact;
      return output({
        column: column.column,
        allowedValues: [],
        condition: { kind: "number", operator: "between", value: value!, value2: value! },
      });
    }
    const keys = new Set<number>();
    for (const value of exact) keys.add(secondKey(value));
    let collision = false;
    for (let row = range.start.row + 1; row <= range.end.row; row++) {
      if (--budget < 0) {
        collision = true;
        break;
      }
      const value = evaluator.getComputedValue({ row, column: column.column });
      if (typeof value === "number" && keys.has(secondKey(value)) && !exact.has(value)) {
        collision = true;
        break;
      }
    }
    const groups = !collision && secondGroupsXml(keys, system);
    if (groups) return output(groups);
    // A native group would also include an unchecked value from the same second.
    if (!condition) onLoss();
    return fallback();
  }

  function forFilter(filter: SheetFilter | null): SheetFilter | null {
    if (!filter || filter.advanced || !filter.columns.some((column) => column.allowedValues.length))
      return filter;
    const columns = filter.columns.map((column) => project(column, filter.range));
    return columns.some((column, i) => column !== filter.columns[i])
      ? { ...filter, columns }
      : filter;
  }
  const filter = forFilter(sheet.filter);
  const tables = sheet.tables?.map((table) => {
    const next = forFilter(table.filter);
    return next === table.filter ? table : { ...table, filter: next };
  });
  return filter !== sheet.filter || tables?.some((table, i) => table !== sheet.tables?.[i])
    ? { ...sheet, filter, tables }
    : sheet;
}

function dateSerial(year: number, month: number, day: number, system: ExcelDateSystem): number {
  return datePartsToExcelSerial(
    { year, month, day, hour: 0, minute: 0, second: 0, millisecond: 0 },
    system,
  );
}

function periodEnd(year: number, month: number | undefined, system: ExcelDateSystem): number {
  return !month || month === 12
    ? dateSerial(year, 12, 31, system)
    : dateSerial(year, month + 1, 1, system) - 1;
}

function readGroup(attrs: string, system: ExcelDateSystem): SheetFilterValueCondition | null {
  const group = attribute(attrs, "dateTimeGrouping");
  if (group !== "day" && group !== "month" && group !== "year") return null;
  const y = attribute(attrs, "year") ?? "";
  const m = attribute(attrs, "month");
  const d = attribute(attrs, "day");
  if (
    !/^\d{4}$/.test(y) ||
    (group === "year" ? m !== undefined : !/^\d{1,2}$/.test(m ?? "")) ||
    (group === "day" ? !/^\d{1,2}$/.test(d ?? "") : d !== undefined) ||
    ["hour", "minute", "second"].some((key) => attribute(attrs, key) !== undefined)
  )
    return null;
  const year = Number(y),
    month = m === undefined ? undefined : Number(m);
  const day = d === undefined ? 1 : Number(d);
  if (day < 1) return null;
  try {
    const value = dateSerial(year, month ?? 1, day, system);
    return group === "day"
      ? { kind: "date", operator: "equals", value }
      : { kind: "date", operator: "between", value, value2: periodEnd(year, month, system) };
  } catch {
    return null;
  }
}

/** Native group items are alternatives, never an intersection with a value list. */
export function readDateGroups(body: string, system: ExcelDateSystem): SheetFilterCondition | null {
  const groups: SheetFilterValueCondition[] = [];
  for (const match of body.matchAll(/<dateGroupItem\b([^>]*)\/?\s*>/gi)) {
    if (groups.length === 2) return null;
    const parsed = readGroup(match[1]!, system);
    if (!parsed) return null;
    groups.push(parsed);
  }
  return groups.length === 2
    ? { kind: "compound", operator: "or", conditions: [groups[0]!, groups[1]!] }
    : (groups[0] ?? null);
}

function groupXml(
  condition: SheetFilterValueCondition,
  system: ExcelDateSystem,
): string | undefined {
  if (
    condition.kind !== "date" ||
    !Number.isInteger(condition.value) ||
    (condition.operator !== "equals" && condition.operator !== "between")
  )
    return;
  try {
    const { year, month, day } = excelSerialToDateParts(condition.value, system);
    if (day === 0) return;
    const start = `<dateGroupItem year="${year}"`;
    if (condition.operator === "equals")
      return `${start} month="${month}" day="${day}" dateTimeGrouping="day"/>`;
    if (day !== 1) return;
    if (month === 1 && condition.value2 === periodEnd(year, undefined, system))
      return `${start} dateTimeGrouping="year"/>`;
    if (condition.value2 === periodEnd(year, month, system))
      return `${start} month="${month}" dateTimeGrouping="month"/>`;
  } catch {
    // Outside the calendar, preserve the native numeric criterion.
  }
  return;
}

export function dateGroupsXml(
  condition: SheetFilterCondition,
  system: ExcelDateSystem,
): string | undefined {
  if (condition.kind === "compound" && condition.operator === "or") {
    const [first, second] = condition.conditions;
    const left = groupXml(first, system),
      right = groupXml(second, system);
    if (left && right) return `<filters>${left}${right}</filters>`;
  } else if (condition.kind === "date") {
    const item = groupXml(condition, system);
    if (item) return `<filters>${item}</filters>`;
  }
  return;
}
