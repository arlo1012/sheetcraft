import { datePartsToExcelSerial, type ExcelDateSystem } from "./formula/date-system.js";
import type { SheetFilterCondition } from "./workbook.js";

export const FILTER_DATE_PERIODS = [
  "today",
  "yesterday",
  "tomorrow",
  "thisWeek",
  "lastWeek",
  "nextWeek",
  "thisMonth",
  "lastMonth",
  "nextMonth",
  "thisQuarter",
  "lastQuarter",
  "nextQuarter",
  "thisYear",
  "lastYear",
  "nextYear",
  "yearToDate",
] as const;
export type FilterDatePeriod = (typeof FILTER_DATE_PERIODS)[number];
type Compound = Extract<SheetFilterCondition, { kind: "compound" }>;

export function isFilterDatePeriod(value: unknown): value is FilterDatePeriod {
  return typeof value === "string" && FILTER_DATE_PERIODS.some((period) => period === value);
}

export function isValidFilterDatePeriod(condition: Compound): boolean {
  const [lower, upper] = condition.conditions;
  if (
    !isFilterDatePeriod(condition.datePeriod) ||
    condition.operator !== "and" ||
    lower.kind !== "date" ||
    lower.operator !== "greaterThanOrEqual" ||
    lower.value2 !== undefined ||
    upper.kind !== "date" ||
    upper.operator !== "lessThan" ||
    upper.value2 !== undefined ||
    !Number.isInteger(lower.value) ||
    !Number.isInteger(upper.value) ||
    lower.value < 0 ||
    upper.value > 2_958_466 // Exclusive end after 9999-12-31 in the 1900 system.
  )
    return false;
  const days = upper.value - lower.value;
  const period = condition.datePeriod;
  if (period.endsWith("Week")) return days === 7;
  if (period.endsWith("Month")) return days >= 28 && days <= 31;
  if (period.endsWith("Quarter")) return days >= 90 && days <= 92;
  if (period.endsWith("Year")) return days === 365 || days === 366;
  if (period === "yearToDate") return days >= 1 && days <= 366;
  return days === 1;
}

/** Use saved inclusive/exclusive serial bounds until the user reapplies the filter. */
export function filterDatePeriodFromBounds(
  period: FilterDatePeriod,
  start: number,
  end: number,
): Compound {
  return {
    kind: "compound",
    operator: "and",
    datePeriod: period,
    conditions: [
      { kind: "date", operator: "greaterThanOrEqual", value: start },
      { kind: "date", operator: "lessThan", value: end },
    ],
  };
}

/** Resolve local calendar days once, without adding elapsed milliseconds across DST. */
export function getFilterDatePeriodBounds(
  period: FilterDatePeriod,
  now: Date,
  dateSystem: ExcelDateSystem,
) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const serial = (year: number, month: number, day: number) =>
    datePartsToExcelSerial(
      { year, month, day, hour: 0, minute: 0, second: 0, millisecond: 0 },
      dateSystem,
    );
  const today = serial(year, month + 1, now.getDate());
  if (period === "today" || period === "yesterday" || period === "tomorrow") {
    const start = today + (period === "today" ? 0 : period === "yesterday" ? -1 : 1);
    return { start, end: start + 1 };
  }
  if (period === "yearToDate") return { start: serial(year, 1, 1), end: today + 1 };
  const offset = period.startsWith("last") ? -1 : period.startsWith("next") ? 1 : 0;
  if (period.endsWith("Week")) {
    // The native dynamic filter uses Sunday as the start of the week.
    const start = today - now.getDay() + offset * 7;
    return { start, end: start + 7 };
  }
  const width = period.endsWith("Month") ? 1 : period.endsWith("Quarter") ? 3 : 12;
  const first = (Math.floor(month / width) + offset) * width;
  const monthStart = (index: number) => {
    const date = new Date(Date.UTC(year, index, 1));
    return serial(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  };
  return { start: monthStart(first), end: monthStart(first + width) };
}

export function createFilterDatePeriodCondition(
  period: FilterDatePeriod,
  now: Date,
  dateSystem: ExcelDateSystem,
): Compound {
  const { start, end } = getFilterDatePeriodBounds(period, now, dateSystem);
  return filterDatePeriodFromBounds(period, start, end);
}
