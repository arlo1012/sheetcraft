import {
  datePartsToExcelSerial,
  excelSerialToDateParts,
  type ExcelDateParts,
} from "../date-system.js";
import { isFormulaError, type FormulaValue } from "../types.js";
import type { FormulaFunctionContext, FormulaFunctionDefinition } from "./contracts.js";
import {
  defineFunction,
  finiteNumber,
  formulaError,
  isOmittedArgument,
  scalar,
  values,
} from "./helpers.js";

function number(
  context: FormulaFunctionContext,
  index: number,
): number | ReturnType<typeof formulaError> {
  return finiteNumber(scalar(context.evaluateArgument(index)));
}

function whole(
  context: FormulaFunctionContext,
  index: number,
): number | ReturnType<typeof formulaError> {
  const value = number(context, index);
  return isFormulaError(value) ? value : Math.trunc(value);
}

function optionalWhole(
  context: FormulaFunctionContext,
  index: number,
  defaultValue: number,
): number | ReturnType<typeof formulaError> {
  if (context.argumentCount <= index) return defaultValue;
  const argument = context.evaluateArgument(index);
  if (isOmittedArgument(argument)) return defaultValue;
  const value = finiteNumber(scalar(argument));
  return isFormulaError(value) ? value : Math.trunc(value);
}

function system(context: FormulaFunctionContext) {
  return context.dateSystem ?? "1900";
}

function dateParts(
  context: FormulaFunctionContext,
  index: number,
  preserveTime = false,
): ExcelDateParts | ReturnType<typeof formulaError> {
  const value = number(context, index);
  if (isFormulaError(value)) return value;
  try {
    return excelSerialToDateParts(preserveTime ? value : Math.floor(value), system(context));
  } catch {
    return formulaError("NUM");
  }
}

function serial(parts: ExcelDateParts, context: FormulaFunctionContext): FormulaValue {
  try {
    return datePartsToExcelSerial(parts, system(context));
  } catch {
    return formulaError("NUM");
  }
}

function daysInMonth(year: number, month: number): number {
  return month === 2
    ? year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
      ? 29
      : 28
    : [4, 6, 9, 11].includes(month)
      ? 30
      : 31;
}

function normalizedDate(
  year: number,
  month: number,
  day: number,
  context: FormulaFunctionContext,
): FormulaValue {
  if (year >= 0 && year <= 1899) year += 1900;
  if (year < 0 || year >= 10_000) return formulaError("NUM");
  year += Math.floor((month - 1) / 12);
  month = ((((month - 1) % 12) + 12) % 12) + 1;
  if (year < 1 || year > 9_999) return formulaError("NUM");
  const first = serial(
    { year, month, day: 1, hour: 0, minute: 0, second: 0, millisecond: 0 },
    context,
  );
  if (typeof first !== "number") return isFormulaError(first) ? first : formulaError("NUM");
  const result = first + day - 1;
  if (!Number.isFinite(result)) return formulaError("NUM");
  try {
    excelSerialToDateParts(result, system(context));
    return result;
  } catch {
    return formulaError("NUM");
  }
}

function shiftedMonth(context: FormulaFunctionContext, endOfMonth: boolean): FormulaValue {
  const source = dateParts(context, 0);
  const months = whole(context, 1);
  if (isFormulaError(source) || isFormulaError(months))
    return isFormulaError(source) ? source : months;
  let year = source.year + Math.floor((source.month - 1 + months) / 12);
  const month = ((((source.month - 1 + months) % 12) + 12) % 12) + 1;
  if (year < 1 || year > 9_999) return formulaError("NUM");
  // Serial 60 is the only deliberately non-Gregorian date. Moving it by months follows its displayed day.
  const day = endOfMonth
    ? daysInMonth(year, month)
    : Math.min(source.day, daysInMonth(year, month));
  return serial({ year, month, day, hour: 0, minute: 0, second: 0, millisecond: 0 }, context);
}

function weekday(context: FormulaFunctionContext): FormulaValue {
  const value = serialDay(context, 0);
  const returnType = optionalWhole(context, 1, 1);
  if (isFormulaError(value) || isFormulaError(returnType))
    return isFormulaError(value) ? value : returnType;
  const sundayZero = (((value + (system(context) === "1900" ? 6 : 5)) % 7) + 7) % 7;
  if (returnType === 1) return sundayZero + 1;
  if (returnType === 2 || returnType === 11) return ((sundayZero + 6) % 7) + 1;
  if (returnType === 3) return (sundayZero + 6) % 7;
  const starts: Record<number, number> = { 12: 2, 13: 3, 14: 4, 15: 5, 16: 6, 17: 0 };
  return starts[returnType] === undefined
    ? formulaError("NUM")
    : ((sundayZero - starts[returnType] + 7) % 7) + 1;
}

function clock(context: FormulaFunctionContext): ExcelDateParts | ReturnType<typeof formulaError> {
  if (context.now) return context.now();
  const now = new Date();
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
    hour: now.getHours(),
    minute: now.getMinutes(),
    second: now.getSeconds(),
    millisecond: now.getMilliseconds(),
  };
}

function serialDay(
  context: FormulaFunctionContext,
  index: number,
): number | ReturnType<typeof formulaError> {
  const value = number(context, index);
  if (isFormulaError(value)) return value;
  const day = Math.floor(value);
  try {
    excelSerialToDateParts(day, system(context));
    return day;
  } catch {
    return formulaError("NUM");
  }
}

function sundayZero(day: number, context: FormulaFunctionContext): number {
  return (((day + (system(context) === "1900" ? 6 : 5)) % 7) + 7) % 7;
}

function holidays(
  context: FormulaFunctionContext,
  start: number,
): Set<number> | ReturnType<typeof formulaError> {
  const result = new Set<number>();
  for (let index = start; index < context.argumentCount; index += 1) {
    for (const value of values(context.evaluateArgument(index))) {
      if (value === null) continue;
      const date = finiteNumber(value);
      if (isFormulaError(date)) return date;
      const day = Math.floor(date);
      try {
        excelSerialToDateParts(day, system(context));
      } catch {
        return formulaError("NUM");
      }
      result.add(day);
    }
  }
  return result;
}

function weekendDays(
  context: FormulaFunctionContext,
  index: number,
): Set<number> | ReturnType<typeof formulaError> {
  if (context.argumentCount <= index) return new Set([0, 6]);
  const source = scalar(context.evaluateArgument(index));
  if (isFormulaError(source)) return source;
  if (typeof source === "number" && Number.isFinite(source)) {
    const code = Math.trunc(source);
    if (code >= 1 && code <= 7) return new Set([(code + 5) % 7, (code + 6) % 7]);
    if (code >= 11 && code <= 17) return new Set([(code - 11) % 7]);
    return formulaError("NUM");
  }
  if (typeof source !== "string" || !/^[01]{7}$/.test(source) || source === "1111111")
    return formulaError("VALUE");
  return new Set([...source].flatMap((value, index) => (value === "1" ? [(index + 1) % 7] : [])));
}

function isWeekendIntl(
  day: number,
  context: FormulaFunctionContext,
  weekend: ReadonlySet<number>,
): boolean {
  return weekend.has(sundayZero(day, context));
}

function businessDays(
  start: number,
  end: number,
  context: FormulaFunctionContext,
  weekend: ReadonlySet<number>,
  offDays: ReadonlySet<number>,
): number {
  const direction = start <= end ? 1 : -1;
  const first = Math.min(start, end);
  const last = Math.max(start, end);
  const span = last - first + 1;
  const completeWeeks = Math.floor(span / 7);
  let total = completeWeeks * (7 - weekend.size);
  for (let day = first + completeWeeks * 7; day <= last; day += 1)
    if (!isWeekendIntl(day, context, weekend)) total += 1;
  for (const day of offDays)
    if (day >= first && day <= last && !isWeekendIntl(day, context, weekend)) total -= 1;
  return direction * total;
}

function workdayResult(
  start: number,
  count: number,
  context: FormulaFunctionContext,
  weekend: ReadonlySet<number>,
  offDays: ReadonlySet<number>,
): FormulaValue {
  const direction = count < 0 ? -1 : 1;
  let remaining = Math.abs(count);
  let day = start;
  const workingDaysPerWeek = 7 - weekend.size;
  if (offDays.size === 0 && remaining >= workingDaysPerWeek) {
    const weeks = Math.floor(remaining / workingDaysPerWeek);
    day += direction * weeks * 7;
    remaining -= weeks * workingDaysPerWeek;
  }
  while (remaining > 0) {
    day += direction;
    try {
      excelSerialToDateParts(day, system(context));
    } catch {
      return formulaError("NUM");
    }
    if (!isWeekendIntl(day, context, weekend) && !offDays.has(day)) remaining -= 1;
  }
  try {
    excelSerialToDateParts(day, system(context));
    return day;
  } catch {
    return formulaError("NUM");
  }
}

function days360(start: ExcelDateParts, end: ExcelDateParts, european: boolean): number {
  let startDay = start.day;
  let endDay = end.day;
  if (european) {
    startDay = Math.min(startDay, 30);
    endDay = Math.min(endDay, 30);
  } else {
    const startLast = start.day === daysInMonth(start.year, start.month);
    const endLast = end.day === daysInMonth(end.year, end.month);
    if (startLast) startDay = 30;
    if (endDay === 31 && startDay >= 30) endDay = 30;
    if (startLast && endLast) endDay = 30;
  }
  return (end.year - start.year) * 360 + (end.month - start.month) * 30 + endDay - startDay;
}

function isoWeek(_parts: ExcelDateParts, day: number, context: FormulaFunctionContext): number {
  const mondayZero = (sundayZero(day, context) + 6) % 7;
  const thursday = day + 3 - mondayZero;
  const year = datePartsFromSerial(thursday, context).year;
  const jan4 = serial(
    { year, month: 1, day: 4, hour: 0, minute: 0, second: 0, millisecond: 0 },
    context,
  );
  if (typeof jan4 !== "number") return 0;
  const firstThursday = jan4 + 3 - ((sundayZero(jan4, context) + 6) % 7);
  return Math.floor((thursday - firstThursday) / 7) + 1;
}

function yearFracActual(start: number, end: number, context: FormulaFunctionContext): number {
  if (start === end) return 0;
  const direction = start < end ? 1 : -1;
  let cursor = direction > 0 ? start : end;
  const limit = direction > 0 ? end : start;
  let result = 0;
  while (cursor < limit) {
    const year = datePartsFromSerial(cursor, context).year;
    const nextYear = serial(
      { year: year + 1, month: 1, day: 1, hour: 0, minute: 0, second: 0, millisecond: 0 },
      context,
    );
    if (typeof nextYear !== "number") return Number.NaN;
    const boundary = Math.min(limit, nextYear);
    result += (boundary - cursor) / (daysInMonth(year, 2) === 29 ? 366 : 365);
    cursor = boundary;
  }
  return direction * result;
}

function datePartsFromSerial(day: number, context: FormulaFunctionContext): ExcelDateParts {
  return excelSerialToDateParts(day, system(context));
}

const MONTH_NAMES: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function parseYearToken(raw: string): number | null {
  if (!/^\d{2}$|^\d{4}$/.test(raw)) return null;
  const parsed = Number(raw);
  if (raw.length === 4) return parsed >= 1 && parsed <= 9_999 ? parsed : null;
  return parsed <= 29 ? 2000 + parsed : 1900 + parsed;
}

function defaultYear(context: FormulaFunctionContext): number | null {
  const now = clock(context);
  return isFormulaError(now) ? null : now.year;
}

function parseDatePartsText(
  raw: string,
  context: FormulaFunctionContext,
): { year: number; month: number; day: number } | null {
  const normalized = raw.trim().replace(/\s+/g, " ");
  if (!normalized) return null;

  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(normalized);
  if (match) {
    return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  }

  match = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(normalized);
  if (match) {
    return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  }

  match = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(normalized);
  if (match) {
    const year = parseYearToken(match[3]!);
    return year === null ? null : { year, month: Number(match[1]), day: Number(match[2]) };
  }

  match = /^(\d{1,2})\/(\d{1,2})$/.exec(normalized);
  if (match) {
    const year = defaultYear(context);
    return year === null ? null : { year, month: Number(match[1]), day: Number(match[2]) };
  }

  match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(normalized);
  if (match) {
    return { year: Number(match[3]), month: Number(match[1]), day: Number(match[2]) };
  }

  match = /^(\d{1,2})[-\s]+([A-Za-z]+)\.?(?:[-\s,]+(\d{2}|\d{4}))?$/.exec(normalized);
  if (match) {
    const month = MONTH_NAMES[match[2]!.toLowerCase()];
    const year = match[3] ? parseYearToken(match[3]) : defaultYear(context);
    return month && year !== null ? { year, month, day: Number(match[1]) } : null;
  }

  match = /^([A-Za-z]+)\.?(?:\s+|-)(\d{1,2})(?:(?:,\s*|\s+|-)(\d{2}|\d{4}))?$/.exec(normalized);
  if (match) {
    const month = MONTH_NAMES[match[1]!.toLowerCase()];
    const year = match[3] ? parseYearToken(match[3]) : defaultYear(context);
    return month && year !== null ? { year, month, day: Number(match[2]) } : null;
  }

  match = /^(\d{4})[-\s]+([A-Za-z]+)\.?[-\s]+(\d{1,2})$/.exec(normalized);
  if (match) {
    const month = MONTH_NAMES[match[2]!.toLowerCase()];
    return month ? { year: Number(match[1]), month, day: Number(match[3]) } : null;
  }

  return null;
}

function parseTimeFractionText(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const amPmMatch = /^(\d{1,2})(?::(\d{1,2})(?::(\d{1,2})(?:\.(\d+))?)?)?\s*(AM|PM)$/i.exec(
    trimmed,
  );
  if (amPmMatch) {
    const rawHour = Number(amPmMatch[1]);
    const minute = amPmMatch[2] !== undefined ? Number(amPmMatch[2]) : 0;
    const second = amPmMatch[3] !== undefined ? Number(amPmMatch[3]) : 0;
    const fraction = amPmMatch[4] !== undefined ? Number(`0.${amPmMatch[4]}`) : 0;
    if (rawHour < 1 || rawHour > 12 || minute < 0 || minute > 59 || second < 0 || second > 59) {
      return null;
    }
    const isPm = amPmMatch[5]!.toUpperCase() === "PM";
    const hour = isPm ? (rawHour === 12 ? 12 : rawHour + 12) : rawHour === 12 ? 0 : rawHour;
    return (hour * 3_600 + minute * 60 + second + fraction) / 86_400;
  }

  const h24Match = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.(\d+))?)?$/.exec(trimmed);
  if (h24Match) {
    const hour = Number(h24Match[1]);
    const minute = Number(h24Match[2]);
    const second = h24Match[3] !== undefined ? Number(h24Match[3]) : 0;
    const fraction = h24Match[4] !== undefined ? Number(`0.${h24Match[4]}`) : 0;
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
      return null;
    }
    return (hour * 3_600 + minute * 60 + second + fraction) / 86_400;
  }

  return null;
}

function splitDateAndTime(
  raw: string,
  context: FormulaFunctionContext,
): { dateText: string; timeText: string } | null {
  const trimmed = raw.trim();
  const isoMatch = /^(.+?)T(\d{1,2}:\d{1,2}(?::\d{1,2}(?:\.\d+)?)?)Z?$/i.exec(trimmed);
  if (isoMatch) {
    return { dateText: isoMatch[1]!, timeText: isoMatch[2]! };
  }
  const trailingMatch =
    /^(.+?)\s+(\d{1,2}(?::\d{1,2}(?::\d{1,2}(?:\.\d+)?)?)?\s*(?:AM|PM)|\d{1,2}:\d{1,2}(?::\d{1,2}(?:\.\d+)?)?)$/i.exec(
      trimmed,
    );
  if (trailingMatch) {
    // Reject strings like "Jan 5, 2024" where trailing number isn't a time (2024 already excluded above).
    const dateCandidate = trailingMatch[1]!;
    if (parseDatePartsText(dateCandidate, context) !== null) {
      return { dateText: dateCandidate, timeText: trailingMatch[2]! };
    }
  }
  return null;
}

function toValidDateSerial(
  parts: { year: number; month: number; day: number },
  context: FormulaFunctionContext,
): number | null {
  try {
    return datePartsToExcelSerial(
      { ...parts, hour: 0, minute: 0, second: 0, millisecond: 0 },
      system(context),
    );
  } catch {
    return null;
  }
}

function datedif(context: FormulaFunctionContext): FormulaValue {
  const startDay = serialDay(context, 0);
  const endDay = serialDay(context, 1);
  const unitRaw = scalar(context.evaluateArgument(2));
  if (isFormulaError(startDay)) return startDay;
  if (isFormulaError(endDay)) return endDay;
  if (isFormulaError(unitRaw)) return unitRaw;
  if (startDay > endDay) return formulaError("NUM");
  const unit = typeof unitRaw === "string" ? unitRaw.toUpperCase() : "";
  if (unit === "D") return endDay - startDay;

  const start = datePartsFromSerial(startDay, context);
  const end = datePartsFromSerial(endDay, context);
  const years =
    end.year -
    start.year -
    (end.month < start.month || (end.month === start.month && end.day < start.day) ? 1 : 0);
  if (unit === "Y") return years;

  const months =
    (end.year - start.year) * 12 + (end.month - start.month) - (end.day < start.day ? 1 : 0);
  if (unit === "M") return months;
  if (unit === "YM") return months % 12;

  if (unit === "MD") {
    if (end.day >= start.day) return end.day - start.day;
    if (months === 0) return endDay - startDay;
    const anchorYear = start.year + Math.floor((start.month - 1 + months) / 12);
    const anchorMonth = ((((start.month - 1 + months) % 12) + 12) % 12) + 1;
    const maxDay =
      system(context) === "1900" && anchorYear === 1900 && anchorMonth === 2
        ? 29
        : daysInMonth(anchorYear, anchorMonth);
    const anchorDay = Math.min(start.day, maxDay);
    const anchorSerial = serial(
      {
        year: anchorYear,
        month: anchorMonth,
        day: anchorDay,
        hour: 0,
        minute: 0,
        second: 0,
        millisecond: 0,
      },
      context,
    );
    return typeof anchorSerial === "number" ? endDay - anchorSerial : anchorSerial;
  }

  if (unit === "YD") {
    if (years === 0) return endDay - startDay;
    const anchorYear = start.year + years;
    if (start.day === 0) {
      const jan1 = serial(
        { year: anchorYear, month: 1, day: 1, hour: 0, minute: 0, second: 0, millisecond: 0 },
        context,
      );
      return typeof jan1 === "number" ? endDay - (jan1 - 1) : jan1;
    }
    const maxDay =
      system(context) === "1900" && anchorYear === 1900 && start.month === 2
        ? 29
        : daysInMonth(anchorYear, start.month);
    const anchorSerial = serial(
      {
        year: anchorYear,
        month: start.month,
        day: Math.min(start.day, maxDay),
        hour: 0,
        minute: 0,
        second: 0,
        millisecond: 0,
      },
      context,
    );
    return typeof anchorSerial === "number" ? endDay - anchorSerial : anchorSerial;
  }

  return formulaError("NUM");
}

export const DATE_FUNCTIONS = [
  defineFunction(
    {
      name: "DATE",
      category: "Date",
      minArgs: 3,
      maxArgs: 3,
      arguments: [{ name: "year" }, { name: "month" }, { name: "day" }],
      lazy: false,
    },
    (context) => {
      const year = whole(context, 0);
      const month = whole(context, 1);
      const day = whole(context, 2);
      return isFormulaError(year)
        ? year
        : isFormulaError(month)
          ? month
          : isFormulaError(day)
            ? day
            : normalizedDate(year, month, day, context);
    },
  ),
  defineFunction(
    {
      name: "NETWORKDAYS.INTL",
      category: "Date",
      minArgs: 2,
      maxArgs: null,
      arguments: [
        { name: "start_date" },
        { name: "end_date" },
        { name: "weekend", optional: true },
        { name: "holidays", optional: true },
      ],
      lazy: false,
    },
    (context) => {
      const start = serialDay(context, 0);
      const end = serialDay(context, 1);
      const weekend = weekendDays(context, 2);
      const offDays = holidays(context, 3);
      if (isFormulaError(start)) return start;
      if (isFormulaError(end)) return end;
      if (isFormulaError(weekend)) return weekend;
      if (isFormulaError(offDays)) return offDays;
      return businessDays(start, end, context, weekend, offDays);
    },
  ),
  defineFunction(
    {
      name: "WORKDAY.INTL",
      category: "Date",
      minArgs: 2,
      maxArgs: null,
      arguments: [
        { name: "start_date" },
        { name: "days" },
        { name: "weekend", optional: true },
        { name: "holidays", optional: true },
      ],
      lazy: false,
    },
    (context) => {
      const start = serialDay(context, 0);
      const count = whole(context, 1);
      const weekend = weekendDays(context, 2);
      const offDays = holidays(context, 3);
      if (isFormulaError(start)) return start;
      if (isFormulaError(count)) return count;
      if (isFormulaError(weekend)) return weekend;
      if (isFormulaError(offDays)) return offDays;
      return workdayResult(start, count, context, weekend, offDays);
    },
  ),
  defineFunction(
    {
      name: "YEARFRAC",
      category: "Date",
      minArgs: 2,
      maxArgs: 3,
      arguments: [{ name: "start_date" }, { name: "end_date" }, { name: "basis", optional: true }],
      lazy: false,
    },
    (context) => {
      const startDay = serialDay(context, 0);
      const endDay = serialDay(context, 1);
      const basis = optionalWhole(context, 2, 0);
      if (isFormulaError(startDay) || isFormulaError(endDay) || isFormulaError(basis))
        return isFormulaError(startDay) ? startDay : isFormulaError(endDay) ? endDay : basis;
      if (basis < 0 || basis > 4) return formulaError("NUM");
      const start = datePartsFromSerial(startDay, context);
      const end = datePartsFromSerial(endDay, context);
      const result =
        basis === 0
          ? days360(start, end, false) / 360
          : basis === 1
            ? yearFracActual(startDay, endDay, context)
            : basis === 2
              ? (endDay - startDay) / 360
              : basis === 3
                ? (endDay - startDay) / 365
                : days360(start, end, true) / 360;
      return Number.isFinite(result) ? result : formulaError("NUM");
    },
  ),
  defineFunction(
    {
      name: "TIME",
      category: "Date",
      minArgs: 3,
      maxArgs: 3,
      arguments: [{ name: "hour" }, { name: "minute" }, { name: "second" }],
      lazy: false,
    },
    (context) => {
      const hour = whole(context, 0);
      const minute = whole(context, 1);
      const second = whole(context, 2);
      if (isFormulaError(hour) || isFormulaError(minute) || isFormulaError(second))
        return isFormulaError(hour) ? hour : isFormulaError(minute) ? minute : second;
      if (
        hour < 0 ||
        minute < 0 ||
        second < 0 ||
        hour > 32_767 ||
        minute > 32_767 ||
        second > 32_767
      )
        return formulaError("NUM");
      const totalSeconds = hour * 3_600 + minute * 60 + second;
      const result = (totalSeconds % 86_400) / 86_400;
      return Number.isFinite(result) ? result : formulaError("NUM");
    },
  ),
  ...(["YEAR", "MONTH", "DAY", "HOUR", "MINUTE", "SECOND"] as const).map((name) =>
    defineFunction(
      {
        name,
        category: "Date",
        minArgs: 1,
        maxArgs: 1,
        arguments: [{ name: "serial_number" }],
        lazy: false,
      },
      (context) => {
        const parts = dateParts(
          context,
          0,
          name === "HOUR" || name === "MINUTE" || name === "SECOND",
        );
        if (isFormulaError(parts)) return parts;
        return name === "YEAR"
          ? parts.year
          : name === "MONTH"
            ? parts.month
            : name === "DAY"
              ? parts.day
              : name === "HOUR"
                ? parts.hour
                : name === "MINUTE"
                  ? parts.minute
                  : parts.second;
      },
    ),
  ),
  defineFunction(
    {
      name: "DAYS",
      category: "Date",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "end_date" }, { name: "start_date" }],
      lazy: false,
    },
    (context) => {
      const end = number(context, 0);
      const start = number(context, 1);
      return isFormulaError(end)
        ? end
        : isFormulaError(start)
          ? start
          : Math.floor(end) - Math.floor(start);
    },
  ),
  defineFunction(
    {
      name: "EDATE",
      category: "Date",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "start_date" }, { name: "months" }],
      lazy: false,
    },
    (context) => shiftedMonth(context, false),
  ),
  defineFunction(
    {
      name: "EOMONTH",
      category: "Date",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "start_date" }, { name: "months" }],
      lazy: false,
    },
    (context) => shiftedMonth(context, true),
  ),
  defineFunction(
    {
      name: "WEEKDAY",
      category: "Date",
      minArgs: 1,
      maxArgs: 2,
      arguments: [{ name: "serial_number" }, { name: "return_type", optional: true }],
      lazy: false,
    },
    weekday,
  ),
  defineFunction(
    {
      name: "DAYS360",
      category: "Date",
      minArgs: 2,
      maxArgs: 3,
      arguments: [{ name: "start_date" }, { name: "end_date" }, { name: "method", optional: true }],
      lazy: false,
    },
    (context) => {
      const start = dateParts(context, 0);
      const end = dateParts(context, 1);
      const method = optionalWhole(context, 2, 0);
      if (isFormulaError(start) || isFormulaError(end) || isFormulaError(method))
        return isFormulaError(start) ? start : isFormulaError(end) ? end : method;
      return days360(start, end, method !== 0);
    },
  ),
  defineFunction(
    {
      name: "NETWORKDAYS",
      category: "Date",
      minArgs: 2,
      maxArgs: null,
      arguments: [
        { name: "start_date" },
        { name: "end_date" },
        { name: "holidays", optional: true },
      ],
      lazy: false,
    },
    (context) => {
      const start = serialDay(context, 0);
      const end = serialDay(context, 1);
      const offDays = holidays(context, 2);
      if (isFormulaError(start)) return start;
      if (isFormulaError(end)) return end;
      if (isFormulaError(offDays)) return offDays;
      return businessDays(start, end, context, new Set([0, 6]), offDays);
    },
  ),
  defineFunction(
    {
      name: "WORKDAY",
      category: "Date",
      minArgs: 2,
      maxArgs: null,
      arguments: [{ name: "start_date" }, { name: "days" }, { name: "holidays", optional: true }],
      lazy: false,
    },
    (context) => {
      const start = serialDay(context, 0);
      const count = whole(context, 1);
      const offDays = holidays(context, 2);
      if (isFormulaError(start)) return start;
      if (isFormulaError(count)) return count;
      if (isFormulaError(offDays)) return offDays;
      return workdayResult(start, count, context, new Set([0, 6]), offDays);
    },
  ),
  defineFunction(
    {
      name: "WEEKNUM",
      category: "Date",
      minArgs: 1,
      maxArgs: 2,
      arguments: [{ name: "serial_number" }, { name: "return_type", optional: true }],
      lazy: false,
    },
    (context) => {
      const day = serialDay(context, 0);
      const returnType = optionalWhole(context, 1, 1);
      if (isFormulaError(day) || isFormulaError(returnType))
        return isFormulaError(day) ? day : returnType;
      const parts = datePartsFromSerial(day, context);
      if (returnType === 21) return isoWeek(parts, day, context);
      const starts: Record<number, number> = {
        1: 0,
        2: 1,
        11: 1,
        12: 2,
        13: 3,
        14: 4,
        15: 5,
        16: 6,
        17: 0,
      };
      const start = starts[returnType];
      if (start === undefined) return formulaError("NUM");
      const yearStart = serial(
        { year: parts.year, month: 1, day: 1, hour: 0, minute: 0, second: 0, millisecond: 0 },
        context,
      );
      return typeof yearStart !== "number"
        ? formulaError("NUM")
        : Math.floor((day - yearStart + ((sundayZero(yearStart, context) - start + 7) % 7)) / 7) +
            1;
    },
  ),
  defineFunction(
    {
      name: "ISOWEEKNUM",
      category: "Date",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "date" }],
      lazy: false,
    },
    (context) => {
      const day = serialDay(context, 0);
      return isFormulaError(day) ? day : isoWeek(datePartsFromSerial(day, context), day, context);
    },
  ),
  defineFunction(
    {
      name: "TODAY",
      category: "Date",
      minArgs: 0,
      maxArgs: 0,
      arguments: [],
      lazy: false,
      volatile: true,
    },
    (context) => {
      const now = clock(context);
      return isFormulaError(now)
        ? now
        : serial({ ...now, hour: 0, minute: 0, second: 0, millisecond: 0 }, context);
    },
  ),
  defineFunction(
    {
      name: "NOW",
      category: "Date",
      minArgs: 0,
      maxArgs: 0,
      arguments: [],
      lazy: false,
      volatile: true,
    },
    (context) => {
      const now = clock(context);
      return isFormulaError(now) ? now : serial(now, context);
    },
  ),
  defineFunction(
    {
      name: "DATEDIF",
      category: "Date",
      minArgs: 3,
      maxArgs: 3,
      arguments: [{ name: "start_date" }, { name: "end_date" }, { name: "unit" }],
      lazy: false,
    },
    datedif,
  ),
  defineFunction(
    {
      name: "DATEVALUE",
      category: "Date",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "date_text" }],
      lazy: false,
    },
    (context) => {
      const raw = scalar(context.evaluateArgument(0));
      if (isFormulaError(raw)) return raw;
      if (typeof raw !== "string") return formulaError("VALUE");
      const trimmed = raw.trim();
      const split = splitDateAndTime(trimmed, context);
      if (split) {
        if (parseTimeFractionText(split.timeText) === null) return formulaError("VALUE");
        const parts = parseDatePartsText(split.dateText, context);
        const day = parts ? toValidDateSerial(parts, context) : null;
        return day === null ? formulaError("VALUE") : day;
      }
      const parts = parseDatePartsText(trimmed, context);
      const day = parts ? toValidDateSerial(parts, context) : null;
      return day === null ? formulaError("VALUE") : day;
    },
  ),
  defineFunction(
    {
      name: "TIMEVALUE",
      category: "Date",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "time_text" }],
      lazy: false,
    },
    (context) => {
      const raw = scalar(context.evaluateArgument(0));
      if (isFormulaError(raw)) return raw;
      if (typeof raw !== "string") return formulaError("VALUE");
      const trimmed = raw.trim();
      const directTime = parseTimeFractionText(trimmed);
      if (directTime !== null) return directTime;
      const split = splitDateAndTime(trimmed, context);
      if (split) {
        const parts = parseDatePartsText(split.dateText, context);
        const day = parts ? toValidDateSerial(parts, context) : null;
        const time = day !== null ? parseTimeFractionText(split.timeText) : null;
        return time === null ? formulaError("VALUE") : time;
      }
      return formulaError("VALUE");
    },
  ),
] as const satisfies readonly FormulaFunctionDefinition[];
