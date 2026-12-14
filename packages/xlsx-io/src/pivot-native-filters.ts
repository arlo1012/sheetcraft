import {
  datePartsToExcelSerial,
  excelSerialToDateParts,
  type ExcelDateSystem,
  type FormulaValue,
} from "@sheetcraft/core/formula";
import type {
  PivotLabelCondition,
  PivotValueCondition,
  SheetPivotTable,
} from "@sheetcraft/core/pivot-tables";
import { readPivotCacheValue } from "./pivot-cache-values.js";
import { nativePivotDateTime } from "./pivot-native-groups.js";
import type { CompatibilityReportBuilder } from "./report.js";
import { attr, child, flag, nodes, xml, type XmlNode } from "./pivot-xml.js";

const captions: Record<string, string> = {
  equals: "captionEqual",
  notEquals: "captionNotEqual",
  beginsWith: "captionBeginsWith",
  doesNotBeginWith: "captionNotBeginsWith",
  endsWith: "captionEndsWith",
  doesNotEndWith: "captionNotEndsWith",
  contains: "captionContains",
  doesNotContain: "captionNotContains",
  greaterThan: "captionGreaterThan",
  greaterThanOrEqual: "captionGreaterThanOrEqual",
  lessThan: "captionLessThan",
  lessThanOrEqual: "captionLessThanOrEqual",
  between: "captionBetween",
  notBetween: "captionNotBetween",
};
const numericCaptionOps = new Set([
  "equals",
  "notEquals",
  "greaterThan",
  "greaterThanOrEqual",
  "lessThan",
  "lessThanOrEqual",
  "between",
  "notBetween",
]);
const dateFilters: Record<string, string> = {
  equals: "dateEqual",
  notEquals: "dateNotEqual",
  greaterThan: "dateNewerThan",
  greaterThanOrEqual: "dateNewerThanOrEqual",
  lessThan: "dateOlderThan",
  lessThanOrEqual: "dateOlderThanOrEqual",
  between: "dateBetween",
  notBetween: "dateNotBetween",
};
const values: Record<string, string> = {
  equals: "valueEqual",
  notEquals: "valueNotEqual",
  greaterThan: "valueGreaterThan",
  greaterThanOrEqual: "valueGreaterThanOrEqual",
  lessThan: "valueLessThan",
  lessThanOrEqual: "valueLessThanOrEqual",
  between: "valueBetween",
  notBetween: "valueNotBetween",
};
const customOperator: Record<string, string> = {
  equals: "equal",
  notEquals: "notEqual",
  greaterThan: "greaterThan",
  greaterThanOrEqual: "greaterThanOrEqual",
  lessThan: "lessThan",
  lessThanOrEqual: "lessThanOrEqual",
};
const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const DYNAMIC_DATE_TYPES = new Set([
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
]);

function customXml(
  condition:
    | Extract<PivotValueCondition | PivotLabelCondition, { kind: "text" | "number" | "date" }>
    | { kind: "text"; operator: string; value: string; value2?: string },
): string {
  let value = condition.value;
  let operator = customOperator[condition.operator] ?? "equal";
  if (condition.operator.includes("BeginWith") || condition.operator === "beginsWith")
    value = `${value}*`;
  if (condition.operator.includes("EndWith") || condition.operator === "endsWith")
    value = `*${value}`;
  if (condition.operator === "contains" || condition.operator === "doesNotContain")
    value = `*${value}*`;
  if (condition.operator.startsWith("doesNot")) operator = "notEqual";
  if (condition.operator === "between" || condition.operator === "notBetween") {
    const inverse = condition.operator === "notBetween";
    return `<customFilters and="${inverse ? 0 : 1}"><customFilter operator="${inverse ? "lessThan" : "greaterThanOrEqual"}" val="${xml(condition.value)}"/><customFilter operator="${inverse ? "greaterThan" : "lessThanOrEqual"}" val="${xml(condition.value2)}"/></customFilters>`;
  }
  return `<customFilters><customFilter operator="${operator}" val="${xml(value)}"/></customFilters>`;
}

function isValidNativeDate(serial: number, dateSystem: ExcelDateSystem): boolean {
  try {
    nativePivotDateTime(serial, dateSystem);
    return true;
  } catch {
    return false;
  }
}

export function nativePivotFiltersXml(
  table: SheetPivotTable,
  report?: CompatibilityReportBuilder,
  dateSystem: ExcelDateSystem = "1900",
): string {
  const filters: string[] = [];
  for (const rule of table.axisFilters ?? []) {
    const add = (condition: PivotLabelCondition | PivotValueCondition, measure?: number) => {
      const base = `fld="${rule.field}" id="${filters.length}"${measure === undefined ? "" : ` iMeasureFld="${measure}"`}`;
      let content: string;
      let type: string;
      let strings = "";
      if (condition.kind === "rank" && measure !== undefined) {
        const mode = condition.mode ?? (condition.percent ? "percent" : "items");
        type = mode === "items" ? "count" : mode;
        content = `<top10 top="${condition.bottom ? 0 : 1}" percent="${mode === "percent" ? 1 : 0}" val="${condition.count}"/>`;
      } else if (condition.kind === "text" || condition.kind === "number") {
        if (condition.kind === "text" && measure !== undefined) {
          report?.add("filter-omitted", "warning", `${table.name}.nativeCondition`);
          return;
        }
        type = (measure === undefined ? captions : values)[condition.operator]!;
        content = customXml(condition);
        if (measure === undefined)
          strings = ` stringValue1="${xml(condition.value)}"${condition.value2 === undefined ? "" : ` stringValue2="${xml(condition.value2)}"`}`;
      } else if (condition.kind === "date" && measure === undefined) {
        let d1: string;
        let d2: string | undefined;
        try {
          d1 = nativePivotDateTime(condition.value, dateSystem);
          d2 =
            condition.value2 === undefined
              ? undefined
              : nativePivotDateTime(condition.value2, dateSystem);
        } catch {
          report?.add("filter-omitted", "warning", `${table.name}.nativeCondition`);
          return;
        }
        type = dateFilters[condition.operator]!;
        content = customXml({
          kind: "text",
          operator: condition.operator,
          value: d1,
          ...(d2 !== undefined ? { value2: d2 } : {}),
        });
        strings = ` stringValue1="${xml(d1)}"${d2 === undefined ? "" : ` stringValue2="${xml(d2)}"`}`;
      } else {
        report?.add("filter-omitted", "warning", `${table.name}.nativeCondition`);
        return;
      }
      filters.push(
        `<filter ${base} type="${type}"${strings}><autoFilter ref="A1"><filterColumn colId="0">${content}</filterColumn></autoFilter></filter>`,
      );
    };
    if (rule.labelCondition) add(rule.labelCondition);
    if (rule.valueCondition) add(rule.valueCondition.condition, rule.valueCondition.measure);
  }
  return filters.length ? `<filters count="${filters.length}">${filters.join("")}</filters>` : "";
}

function stripCustomWildcards(raw: string, operator: string): string {
  if (operator === "beginsWith" || operator === "doesNotBeginWith")
    return raw.endsWith("*") ? raw.slice(0, -1) : raw;
  if (operator === "endsWith" || operator === "doesNotEndWith")
    return raw.startsWith("*") ? raw.slice(1) : raw;
  if (operator === "contains" || operator === "doesNotContain") {
    let text = raw;
    if (text.startsWith("*")) text = text.slice(1);
    if (text.endsWith("*")) text = text.slice(0, -1);
    return text;
  }
  return raw;
}

function parseNativeFilterDate(raw: string, dateSystem: ExcelDateSystem): number {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("Invalid pivot date filter operand.");
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed))
    return readPivotCacheValue("d", `${trimmed}T00:00:00`, dateSystem) as number;
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed))
    return readPivotCacheValue("d", trimmed, dateSystem) as number;
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric)) return numeric;
  throw new Error("Invalid pivot date filter operand.");
}

function dateSerial(year: number, month: number, day: number, dateSystem: ExcelDateSystem): number {
  const normalized = new Date(Date.UTC(year, month - 1, day));
  return datePartsToExcelSerial(
    {
      year: normalized.getUTCFullYear(),
      month: normalized.getUTCMonth() + 1,
      day: normalized.getUTCDate(),
      hour: 0,
      minute: 0,
      second: 0,
      millisecond: 0,
    },
    dateSystem,
  );
}

function dynamicDateCondition(
  type: string,
  dynamicNode: XmlNode,
  dateSystem: ExcelDateSystem,
): PivotLabelCondition {
  const rawStart = attr(dynamicNode, "valIso") || attr(dynamicNode, "val");
  const rawMax = attr(dynamicNode, "maxValIso") || attr(dynamicNode, "maxVal");
  if (rawStart !== "") {
    const start = parseNativeFilterDate(rawStart, dateSystem);
    if (rawMax === "") return { kind: "date", operator: "equals", value: start };
    const maxRaw = parseNativeFilterDate(rawMax, dateSystem);
    if (
      (type === "today" || type === "yesterday" || type === "tomorrow") &&
      (maxRaw === start || maxRaw - start === 1)
    )
      return { kind: "date", operator: "equals", value: start };
    const maxIso = attr(dynamicNode, "maxValIso");
    const end =
      (maxIso === "" || /T00:00:00(?:\.000)?Z?$/.test(maxIso)) &&
      Number.isInteger(maxRaw) &&
      maxRaw > start
        ? maxRaw - 1
        : maxRaw;
    return { kind: "date", operator: "between", value: start, value2: Math.max(start, end) };
  }
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const d = now.getDate();
  const dow = now.getDay();
  const todaySerial = dateSerial(y, m, d, dateSystem);
  const q = Math.floor((m - 1) / 3);
  switch (type) {
    case "today":
      return { kind: "date", operator: "equals", value: todaySerial };
    case "yesterday":
      return { kind: "date", operator: "equals", value: todaySerial - 1 };
    case "tomorrow":
      return { kind: "date", operator: "equals", value: todaySerial + 1 };
    case "thisWeek":
      return {
        kind: "date",
        operator: "between",
        value: todaySerial - dow,
        value2: todaySerial - dow + 6,
      };
    case "lastWeek":
      return {
        kind: "date",
        operator: "between",
        value: todaySerial - dow - 7,
        value2: todaySerial - dow - 1,
      };
    case "nextWeek":
      return {
        kind: "date",
        operator: "between",
        value: todaySerial - dow + 7,
        value2: todaySerial - dow + 13,
      };
    case "thisMonth":
      return {
        kind: "date",
        operator: "between",
        value: dateSerial(y, m, 1, dateSystem),
        value2: dateSerial(y, m + 1, 1, dateSystem) - 1,
      };
    case "lastMonth":
      return {
        kind: "date",
        operator: "between",
        value: dateSerial(y, m - 1, 1, dateSystem),
        value2: dateSerial(y, m, 1, dateSystem) - 1,
      };
    case "nextMonth":
      return {
        kind: "date",
        operator: "between",
        value: dateSerial(y, m + 1, 1, dateSystem),
        value2: dateSerial(y, m + 2, 1, dateSystem) - 1,
      };
    case "thisQuarter":
      return {
        kind: "date",
        operator: "between",
        value: dateSerial(y, q * 3 + 1, 1, dateSystem),
        value2: dateSerial(y, q * 3 + 4, 1, dateSystem) - 1,
      };
    case "lastQuarter":
      return {
        kind: "date",
        operator: "between",
        value: dateSerial(y, (q - 1) * 3 + 1, 1, dateSystem),
        value2: dateSerial(y, q * 3 + 1, 1, dateSystem) - 1,
      };
    case "nextQuarter":
      return {
        kind: "date",
        operator: "between",
        value: dateSerial(y, (q + 1) * 3 + 1, 1, dateSystem),
        value2: dateSerial(y, (q + 2) * 3 + 1, 1, dateSystem) - 1,
      };
    case "thisYear":
      return {
        kind: "date",
        operator: "between",
        value: dateSerial(y, 1, 1, dateSystem),
        value2: dateSerial(y + 1, 1, 1, dateSystem) - 1,
      };
    case "lastYear":
      return {
        kind: "date",
        operator: "between",
        value: dateSerial(y - 1, 1, 1, dateSystem),
        value2: dateSerial(y, 1, 1, dateSystem) - 1,
      };
    case "nextYear":
      return {
        kind: "date",
        operator: "between",
        value: dateSerial(y + 1, 1, 1, dateSystem),
        value2: dateSerial(y + 2, 1, 1, dateSystem) - 1,
      };
    case "yearToDate":
      return {
        kind: "date",
        operator: "between",
        value: dateSerial(y, 1, 1, dateSystem),
        value2: todaySerial,
      };
    default:
      throw new Error("Unsupported dynamic pivot date filter.");
  }
}

export function readNativePivotFilters(
  root: XmlNode,
  table: SheetPivotTable,
  dateSystem: ExcelDateSystem = "1900",
  cache?: { shared: FormulaValue[][] },
): void {
  for (const filter of nodes(child(root, "filters").filter)) {
    const field = Number(attr(filter, "fld", "-1"));
    const axis = table.rowFields.includes(field)
      ? "rows"
      : table.columnFields.includes(field)
        ? "columns"
        : undefined;
    if (!axis) throw new Error("Unsupported pivot filter field.");
    const rules = (table.axisFilters ??= []);
    let rule = rules.find((entry) => entry.axis === axis && entry.field === field);
    if (!rule) {
      rule = { axis, field };
      rules.push(rule);
    }
    const type = attr(filter, "type");
    const filterColumn = nodes(child(filter, "autoFilter").filterColumn)[0] ?? {};
    const column = nodes(filterColumn.customFilters);
    const customs = nodes((column[0] ?? {}).customFilter);
    const measure = Number(attr(filter, "iMeasureFld", "-1"));
    const numeric = (index: number) => {
      const value = Number(attr(customs[index] ?? {}, "val", "NaN"));
      if (!Number.isFinite(value)) throw new Error("Invalid pivot filter operand.");
      return value;
    };
    const captionOp = Object.entries(captions).find(([, name]) => name === type)?.[0];
    const valueOp = Object.entries(values).find(([, name]) => name === type)?.[0];
    const dateOp = Object.entries(dateFilters).find(([, name]) => name === type)?.[0];
    if (captionOp) {
      const hasS1 = "@_stringValue1" in filter;
      const hasS2 = "@_stringValue2" in filter;
      const v1 = hasS1
        ? attr(filter, "stringValue1")
        : stripCustomWildcards(attr(customs[0] ?? {}, "val"), captionOp);
      const v2 = hasS2 ? attr(filter, "stringValue2") : attr(customs[1] ?? {}, "val");
      const isBetween = type.endsWith("Between");
      const isNumericText = (text: string) => text.trim() !== "" && Number.isFinite(Number(text));
      const isGrouped = (table.groups ?? []).some((group) => group.field === field);
      const sharedItems = cache?.shared[field] ?? [];
      const hasNumbers = sharedItems.some((item) => typeof item === "number");
      const hasStrings = sharedItems.some((item) => typeof item === "string" && item !== "");
      const asNumeric =
        numericCaptionOps.has(captionOp) &&
        !isGrouped &&
        isNumericText(v1) &&
        (!isBetween || isNumericText(v2)) &&
        ((hasNumbers && !hasStrings) || (!hasNumbers && !hasStrings && !hasS1));
      if (asNumeric)
        rule.labelCondition = {
          kind: "number",
          operator: captionOp,
          value: Number(v1),
          ...(isBetween ? { value2: Number(v2) } : {}),
        } as PivotLabelCondition;
      else
        rule.labelCondition = {
          kind: "text",
          operator: captionOp,
          value: v1,
          ...(isBetween ? { value2: v2 } : {}),
        } as PivotLabelCondition;
    } else if (valueOp && measure >= 0) {
      rule.valueCondition = {
        measure,
        condition: {
          kind: "number",
          operator: valueOp,
          value: numeric(0),
          ...(type.endsWith("Between") ? { value2: numeric(1) } : {}),
        } as PivotValueCondition,
      };
    } else if (["count", "percent", "sum"].includes(type) && measure >= 0) {
      const top = child(filterColumn, "top10");
      rule.valueCondition = {
        measure,
        condition: {
          kind: "rank",
          bottom: !flag(top, "top", true),
          percent: type === "percent",
          count: Number(attr(top, "val")),
          mode: type === "count" ? "items" : (type as "percent" | "sum"),
        },
      };
    } else if (dateOp) {
      const isBetween = type.endsWith("Between");
      const raw1 =
        customs[0] !== undefined
          ? attr(customs[0], "val")
          : "@_stringValue1" in filter
            ? attr(filter, "stringValue1")
            : attr(child(filterColumn, "dynamicFilter"), "valIso") ||
              attr(child(filterColumn, "dynamicFilter"), "val");
      const raw2 =
        customs[1] !== undefined
          ? attr(customs[1], "val")
          : "@_stringValue2" in filter
            ? attr(filter, "stringValue2")
            : attr(child(filterColumn, "dynamicFilter"), "maxValIso") ||
              attr(child(filterColumn, "dynamicFilter"), "maxVal");
      if (raw1 === "" && dateOp === "equals") {
        const groupItem = child(child(filterColumn, "filters"), "dateGroupItem");
        const year = Number(attr(groupItem, "year"));
        const month = Number(attr(groupItem, "month"));
        const day = Number(attr(groupItem, "day"));
        if (!Number.isInteger(year) || year < 1900 || year > 9999)
          throw new Error("Invalid pivot date filter.");
        const hasMonth = Number.isInteger(month) && month >= 1 && month <= 12;
        const hasDay = hasMonth && Number.isInteger(day) && day >= 1 && day <= 31;
        const start = dateSerial(year, hasMonth ? month : 1, hasDay ? day : 1, dateSystem);
        if (hasDay) rule.labelCondition = { kind: "date", operator: "equals", value: start };
        else {
          const end =
            (hasMonth
              ? dateSerial(year, month + 1, 1, dateSystem)
              : dateSerial(year + 1, 1, 1, dateSystem)) - 1;
          rule.labelCondition = { kind: "date", operator: "between", value: start, value2: end };
        }
      } else {
        const value = parseNativeFilterDate(raw1, dateSystem);
        const value2 = isBetween ? parseNativeFilterDate(raw2, dateSystem) : undefined;
        rule.labelCondition = {
          kind: "date",
          operator: dateOp,
          value,
          ...(value2 !== undefined ? { value2 } : {}),
        } as PivotLabelCondition;
      }
    } else if (DYNAMIC_DATE_TYPES.has(type)) {
      rule.labelCondition = dynamicDateCondition(
        type,
        child(filterColumn, "dynamicFilter"),
        dateSystem,
      );
    } else if (/^M(1[0-2]|[1-9])$/.test(type) || /^Q[1-4]$/.test(type)) {
      const isMonth = type.startsWith("M");
      const index = Number(type.slice(1));
      const group = (table.groups ?? []).find((entry) => entry.field === field);
      if (
        group?.kind === "date" &&
        ((isMonth && group.unit === "months") || (!isMonth && group.unit === "quarters"))
      ) {
        const label = isMonth
          ? (group.labels?.[index] ?? MONTH_LABELS[index - 1]!)
          : (group.labels?.[index] ?? `Q${index}`);
        rule.labelCondition = { kind: "text", operator: "equals", value: label };
      } else {
        const nums = (cache?.shared[field] ?? []).filter(
          (value): value is number =>
            typeof value === "number" && Number.isFinite(value) && value >= 0,
        );
        const years = [
          ...new Set(nums.map((serial) => excelSerialToDateParts(serial, dateSystem).year)),
        ].sort((a, b) => a - b);
        const targetYears = years.length ? years : [new Date().getFullYear()];
        const rangeForYear = (year: number) => {
          const startMonth = isMonth ? index : (index - 1) * 3 + 1;
          const endMonth = isMonth ? index + 1 : index * 3 + 1;
          return {
            kind: "date" as const,
            operator: "between" as const,
            value: dateSerial(year, startMonth, 1, dateSystem),
            value2: dateSerial(year, endMonth, 1, dateSystem) - 1,
          };
        };
        if (targetYears.length === 1) {
          rule.labelCondition = rangeForYear(targetYears[0]!);
        } else if (targetYears.length === 2) {
          rule.labelCondition = {
            kind: "compound",
            operator: "or",
            conditions: [rangeForYear(targetYears[0]!), rangeForYear(targetYears[1]!)],
          };
        } else {
          const matched = nums.filter((serial) => {
            const month = excelSerialToDateParts(serial, dateSystem).month;
            return isMonth ? month === index : Math.floor((month - 1) / 3) + 1 === index;
          });
          if (rule.values === undefined) rule.values = matched;
          else {
            const allowed = new Set(matched);
            rule.values = rule.values.filter(
              (value) => typeof value === "number" && allowed.has(value),
            );
          }
        }
      }
    } else throw new Error("Unsupported pivot filter.");
  }
}

/** Extra product rules keep their cached result until the user explicitly refreshes externally. */
export function canRefreshNativePivotOnLoad(
  table: SheetPivotTable,
  dateSystem: ExcelDateSystem = "1900",
): boolean {
  return (
    table.includeHidden &&
    (table.axisFilters ?? []).every((rule) => {
      const label = rule.labelCondition;
      const labelOk =
        !label ||
        label.kind === "text" ||
        label.kind === "number" ||
        (label.kind === "date" &&
          isValidNativeDate(label.value, dateSystem) &&
          (label.value2 === undefined || isValidNativeDate(label.value2, dateSystem)));
      const valueOk =
        !rule.valueCondition ||
        rule.valueCondition.condition.kind === "number" ||
        rule.valueCondition.condition.kind === "rank";
      return labelOk && valueOk;
    })
  );
}
