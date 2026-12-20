import {
  datePartsToExcelSerial,
  excelSerialToDateParts,
  type ExcelDateSystem,
} from "@sheetcraft/core/formula";
import type { SheetFilterCondition, SheetFilterValueCondition } from "@sheetcraft/core/workbook";
import { attribute } from "./xml-text.js";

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
