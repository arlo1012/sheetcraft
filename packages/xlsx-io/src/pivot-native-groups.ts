import { excelSerialToDateParts, type ExcelDateSystem } from "@sheetcraft/core/formula";
import {
  getPivotGroupLabels,
  type PivotFieldGroup,
  type PivotDateGroupUnit,
} from "@sheetcraft/core/pivot-tables";
import { strToU8 } from "fflate/browser";
import { readPivotCacheValue } from "./pivot-cache-values.js";
import { attr, child, nodes, parseXml, xml, type XmlNode } from "./pivot-xml.js";
const DATE_UNITS: readonly PivotDateGroupUnit[] = [
  "seconds",
  "minutes",
  "hours",
  "days",
  "months",
  "quarters",
  "years",
];
const DATE_UNIT_HEADERS: Record<PivotDateGroupUnit, string> = {
  seconds: "Seconds",
  minutes: "Minutes",
  hours: "Hours",
  days: "Days",
  months: "Months",
  quarters: "Quarters",
  years: "Years",
};

export const nativePivotDateTime = (serial: number, system: ExcelDateSystem) => {
  const p = excelSerialToDateParts(serial, system);
  if (p.day === 0 || (p.year === 1900 && p.month === 2 && p.day === 29))
    throw new Error("Excel-only date boundaries cannot be written as XML dateTime.");
  return `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}T${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}:${String(p.second).padStart(2, "0")}.${String(p.millisecond).padStart(3, "0")}`;
};
export function nativePivotGroupXml(
  group: PivotFieldGroup,
  system: ExcelDateSystem,
  groups?: readonly PivotFieldGroup[],
): string {
  const base = group.baseField ?? group.field;
  const parent =
    group.parentUnit !== undefined && groups
      ? groups.find(
          (candidate) =>
            (candidate.baseField ?? candidate.field) === base &&
            candidate.kind === "date" &&
            candidate.unit === group.parentUnit,
        )
      : undefined;
  const parAttr = parent ? ` par="${parent.field}"` : "";
  const range =
    group.kind === "number"
      ? ` startNum="${group.start}" endNum="${group.end}" groupInterval="${group.interval}"`
      : ` groupBy="${group.unit}" startDate="${nativePivotDateTime(group.start, system)}" endDate="${nativePivotDateTime(group.end, system)}"${group.unit === "days" ? ` groupInterval="${group.interval}"` : ""}`;
  const labels = getPivotGroupLabels(group, system);
  return `<fieldGroup base="${base}"${parAttr}><rangePr autoStart="${group.autoStart ? 1 : 0}" autoEnd="${group.autoEnd ? 1 : 0}"${range}/><groupItems count="${labels.length}">${labels.map((label) => `<s v="${xml(label)}"/>`).join("")}</groupItems></fieldGroup>`;
}
export function cacheGroupFingerprint(root: XmlNode): string {
  return JSON.stringify(
    nodes(child(root, "cacheFields").cacheField).map((field) => field.fieldGroup ?? null),
  );
}
export function nativeGroupFingerprint(
  groups: PivotFieldGroup[] | undefined,
  width: number,
  system: ExcelDateSystem,
): string {
  const fields = Array.from({ length: width }, (_, field) => {
    const group = groups?.find((group) => group.field === field);
    return group
      ? child(parseXml(strToU8(nativePivotGroupXml(group, system, groups))), "fieldGroup")
      : null;
  });
  return JSON.stringify(fields);
}

function resolveDateBound(
  range: XmlNode,
  attrName: "startDate" | "endDate",
  fallbackAttr: "minDate" | "maxDate",
  baseFieldNode: XmlNode,
  isStart: boolean,
  auto: boolean,
  system: ExcelDateSystem,
): number {
  const raw = attr(range, attrName);
  if (raw !== "") return readPivotCacheValue("d", raw, system) as number;
  if (!auto) throw new Error("Missing pivot group date bound.");
  const shared = child(baseFieldNode, "sharedItems");
  const fallback = attr(shared, fallbackAttr);
  if (fallback !== "") return readPivotCacheValue("d", fallback, system) as number;
  const dates = nodes(shared.d).map(
    (item) => readPivotCacheValue("d", attr(item, "v"), system) as number,
  );
  if (dates.length) return isStart ? Math.min(...dates) : Math.max(...dates);
  throw new Error("Missing pivot group date bound.");
}

export function readNativePivotGroups(root: XmlNode, system: ExcelDateSystem): PivotFieldGroup[] {
  const cacheFields = nodes(child(root, "cacheFields").cacheField);
  type ParsedGroup =
    | {
        index: number;
        base: number;
        par: number | undefined;
        kind: "number";
        start: number;
        end: number;
        interval: number;
        labels: string[];
        autoStart: boolean;
        autoEnd: boolean;
      }
    | {
        index: number;
        base: number;
        par: number | undefined;
        kind: "date";
        unit: PivotDateGroupUnit;
        start: number;
        end: number;
        interval: number;
        labels: string[];
        autoStart: boolean;
        autoEnd: boolean;
      };
  const parsed = new Map<number, ParsedGroup>();
  const baseCounts = new Map<number, number>();
  for (const [index, field] of cacheFields.entries()) {
    if (!("fieldGroup" in field)) continue;
    const group = child(field, "fieldGroup");
    const range = child(group, "rangePr");
    const base = Number(attr(group, "base", "-1"));
    const parAttr = attr(group, "par");
    const par = parAttr === "" ? undefined : Number(parAttr);
    if (
      !("rangePr" in group) ||
      "discretePr" in group ||
      !Number.isInteger(base) ||
      base < 0 ||
      base >= cacheFields.length ||
      attr(cacheFields[base]!, "databaseField", "1") === "0" ||
      attr(cacheFields[base]!, "formula") !== ""
    )
      throw new Error("Unsupported nested or discrete pivot grouping.");
    const items = child(group, "groupItems");
    if (Object.keys(items).some((key) => !key.startsWith("@_") && key !== "s"))
      throw new Error("Unsupported pivot group labels.");
    const labels = nodes(items.s).map((item) => attr(item, "v"));
    if (labels.length < 3 || labels.length > 10000) throw new Error("Invalid pivot group labels.");
    const autoStart = ["1", "true"].includes(attr(range, "autoStart", "1"));
    const autoEnd = ["1", "true"].includes(attr(range, "autoEnd", "1"));
    const by = attr(range, "groupBy", "range");
    if (by === "range") {
      if (index !== base || par !== undefined)
        throw new Error("Unsupported nested or discrete pivot grouping.");
      parsed.set(index, {
        index,
        base,
        par,
        kind: "number",
        start: Number(attr(range, "startNum")),
        end: Number(attr(range, "endNum")),
        interval: Number(attr(range, "groupInterval", "1")),
        labels,
        autoStart,
        autoEnd,
      });
    } else {
      if (!DATE_UNITS.includes(by as PivotDateGroupUnit))
        throw new Error("Unsupported pivot date unit.");
      if (index !== base && attr(field, "databaseField", "1") !== "0")
        throw new Error('Derived pivot group field must have databaseField="0".');
      if (
        par !== undefined &&
        (!Number.isInteger(par) ||
          par < 0 ||
          par >= cacheFields.length ||
          par === index ||
          !("fieldGroup" in cacheFields[par]!))
      )
        throw new Error("Unsupported nested or discrete pivot grouping.");
      parsed.set(index, {
        index,
        base,
        par,
        kind: "date",
        unit: by as PivotDateGroupUnit,
        start: resolveDateBound(
          range,
          "startDate",
          "minDate",
          cacheFields[base]!,
          true,
          autoStart,
          system,
        ),
        end: resolveDateBound(
          range,
          "endDate",
          "maxDate",
          cacheFields[base]!,
          false,
          autoEnd,
          system,
        ),
        interval: Number(attr(range, "groupInterval", "1")),
        labels,
        autoStart,
        autoEnd,
      });
    }
    baseCounts.set(base, (baseCounts.get(base) ?? 0) + 1);
  }
  const result: PivotFieldGroup[] = [];
  for (const [index, entry] of parsed) {
    if (entry.kind === "number") {
      result.push({
        field: index,
        kind: "number",
        start: entry.start,
        end: entry.end,
        interval: entry.interval,
        labels: entry.labels,
        autoStart: entry.autoStart,
        autoEnd: entry.autoEnd,
      });
      continue;
    }
    let parentUnit: PivotDateGroupUnit | undefined;
    if (entry.par !== undefined) {
      const parent = parsed.get(entry.par);
      if (
        !parent ||
        parent.kind !== "date" ||
        parent.base !== entry.base ||
        parent.unit === entry.unit
      )
        throw new Error("Unsupported nested or discrete pivot grouping.");
      const seen = new Set<number>([index]);
      let cursor: number | undefined = entry.par;
      while (cursor !== undefined) {
        if (seen.has(cursor)) throw new Error("Cyclic pivot group hierarchy.");
        seen.add(cursor);
        cursor = parsed.get(cursor)?.par;
      }
      parentUnit = parent.unit;
    }
    const isMultiOrDerived =
      index !== entry.base || (baseCounts.get(entry.base) ?? 0) > 1 || entry.par !== undefined;
    const fieldName = attr(cacheFields[index]!, "name").trim();
    const defaultHeader = DATE_UNIT_HEADERS[entry.unit];
    const headerCollision =
      index !== entry.base &&
      cacheFields
        .slice(0, index)
        .some((other) => attr(other, "name").trim().toLowerCase() === fieldName.toLowerCase());
    const caption =
      index !== entry.base && fieldName && (fieldName !== defaultHeader || headerCollision)
        ? fieldName
        : undefined;
    result.push({
      field: index,
      ...(isMultiOrDerived ? { baseField: entry.base } : {}),
      ...(parentUnit !== undefined ? { parentUnit } : {}),
      ...(caption !== undefined ? { caption } : {}),
      kind: "date",
      unit: entry.unit,
      start: entry.start,
      end: entry.end,
      interval: entry.interval,
      labels: entry.labels,
      autoStart: entry.autoStart,
      autoEnd: entry.autoEnd,
    });
  }
  return result;
}
