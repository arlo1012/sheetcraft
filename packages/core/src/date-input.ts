import {
  datePartsToExcelSerial,
  excelSerialToDateParts,
  type ExcelDateSystem,
} from "./formula/date-system.js";

const SECONDS_PER_DAY = 86_400;
const MILLISECONDS_PER_DAY = SECONDS_PER_DAY * 1_000;
const DATE_INPUT =
  /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?: +(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,12}))?)?)?$/;

export function parseCalendarDateInput(
  input: string,
  dateSystem: ExcelDateSystem,
): number | undefined {
  const match = DATE_INPUT.exec(input);
  if (!match || match[0] !== input) return;
  const year = Number(match[1]);
  const month = Number(match[3]);
  const day = Number(match[4]);
  const hour = Number(match[5] ?? 0);
  const minute = Number(match[6] ?? 0);
  const seconds = Number(`${match[7] ?? 0}.${match[8] ?? 0}`);
  if (
    !day ||
    (year === 1900 && month === 2 && day === 29) ||
    hour >= 24 ||
    minute >= 60 ||
    seconds >= 60
  )
    return;
  try {
    const serial = datePartsToExcelSerial(
      { year, month, day, hour: 0, minute: 0, second: 0, millisecond: 0 },
      dateSystem,
    );
    const value = serial + (hour * 3600 + minute * 60 + seconds) / SECONDS_PER_DAY;
    return value < serial + 1 ? value : undefined;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return undefined;
  }
}

function padTwo(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatCalendarDateInput(
  serial: number,
  dateSystem: ExcelDateSystem,
): string | undefined {
  const wholeDay = Math.floor(serial);
  try {
    const parts = excelSerialToDateParts(wholeDay, dateSystem);
    const date = `${String(parts.year).padStart(4, "0")}-${padTwo(parts.month)}-${padTwo(parts.day)}`;
    if (parseCalendarDateInput(date, dateSystem) === undefined) return undefined;

    // Imported serials can contain sub-millisecond noise. Round within the original day.
    const elapsed = Math.min(
      Math.round((serial - wholeDay) * MILLISECONDS_PER_DAY),
      MILLISECONDS_PER_DAY - 1,
    );
    if (elapsed === 0) return date;
    const seconds = Math.floor(elapsed / 1_000);
    const hour = Math.floor(seconds / 3600);
    const minute = Math.floor(seconds / 60) % 60;
    const second = seconds % 60;
    const millisecond = elapsed % 1_000;
    const base = `${date} ${padTwo(hour)}:${padTwo(minute)}`;
    if (second === 0 && millisecond === 0) return base;
    const fraction = millisecond
      ? `.${String(millisecond).padStart(3, "0").replace(/0+$/, "")}`
      : "";
    return `${base}:${padTwo(second)}${fraction}`;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return undefined;
}
