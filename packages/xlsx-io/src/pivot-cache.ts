import { readPivotCacheValue, pivotCacheValueXml } from "./pivot-cache-values.js";
import { nativePivotGroupXml, nativePivotDateTime } from "./pivot-native-groups.js";
import { canRefreshNativePivotOnLoad } from "./pivot-native-filters.js";
import { XMLParser } from "fast-xml-parser";
import { strToU8, strFromU8 } from "fflate/browser";
import type { Workbook, CellValue } from "@sheetcraft/core/workbook";
import {
  MAX_PIVOT_CACHE_CELLS,
  getPivotGroupLabels,
  getRawPivotTableSource,
  resolvePivotTableSource,
  type PivotDateGroupUnit,
  type PivotFieldGroup,
  type SheetPivotTable,
} from "@sheetcraft/core/pivot-tables";
import { isFormulaError, type FormulaValue } from "@sheetcraft/core/formula";
import {
  MAIN_NS,
  REL_NS,
  attr,
  child,
  nodes,
  parseXml,
  rangeRef,
  xml,
  type XmlNode,
} from "./pivot-xml.js";

const DATE_UNIT_HEADERS: Record<PivotDateGroupUnit, string> = {
  seconds: "Seconds",
  minutes: "Minutes",
  hours: "Hours",
  days: "Days",
  months: "Months",
  quarters: "Quarters",
  years: "Years",
};

export function resolveVirtualCacheHeaders(
  rawHeaders: readonly string[],
  groups: readonly PivotFieldGroup[] | undefined,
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

export const pivotValueKey = (value: FormulaValue): string =>
  value === null || value === "" ? "blank" : JSON.stringify(value);
export type PivotCache = {
  headers: string[];
  shared: FormulaValue[][];
  records: number[][];
  numberFormats: number[];
  valueNumberFormats?: Array<number | undefined>;
  calculatedFieldNumberFormats?: number[];
};
export function createPivotCache(workbook: Workbook, table: SheetPivotTable): PivotCache {
  const source = table.dataCache
    ? { headers: table.dataCache.headers, records: () => table.dataCache!.records.values() }
    : getRawPivotTableSource(workbook, table);
  const shared = source.headers.map(() => [] as FormulaValue[]);
  const indices = source.headers.map(() => new Map<string, number>());
  const records = [...source.records()].map((record) =>
    source.headers.map((_, field) => {
      const value = record[field] ?? null;
      const key = pivotValueKey(value);
      const existing = indices[field]!.get(key);
      if (existing !== undefined) return existing;
      const index = shared[field]!.length;
      shared[field]!.push(value);
      indices[field]!.set(key, index);
      return index;
    }),
  );
  for (const item of table.calculatedItems ?? []) {
    if (item.field < 0 || item.field >= shared.length) continue;
    const key = pivotValueKey(item.name);
    if (indices[item.field]!.has(key)) continue;
    const index = shared[item.field]!.length;
    shared[item.field]!.push(item.name);
    indices[item.field]!.set(key, index);
  }
  return { headers: source.headers, shared, records, numberFormats: source.headers.map(() => 0) };
}
function sourceXml(workbook: Workbook, table: SheetPivotTable): string {
  if (!table.consolidation) {
    if (table.sourceTableId !== undefined) {
      const { sourceTable } = resolvePivotTableSource(workbook, table);
      if (!sourceTable) throw new Error("Missing bound pivot source table.");
      return `<cacheSource type="worksheet"><worksheetSource name="${xml(sourceTable.name)}"/></cacheSource>`;
    }
    if (!table.source) throw new Error("Missing pivot source.");
    return `<cacheSource type="worksheet"><worksheetSource ref="${rangeRef(table.source)}" sheet="${xml(workbook.sheets.get(table.sourceSheetId)!.name)}"/></cacheSource>`;
  }
  const consolidation = table.consolidation;
  const count = consolidation.pageFields?.count ?? consolidation.labels.length - 3;
  const pages = Array.from({ length: count }, (_, index) => [
    ...new Set(
      consolidation.ranges.map((area) => (area.pageItems ?? [area.label])[index] ?? area.label),
    ),
  ]);
  return `<cacheSource type="consolidation"><consolidation autoPage="0">${count ? `<pages count="${count}">${pages.map((items) => `<page count="${items.length}">${items.map((name) => `<pageItem name="${xml(name)}"/>`).join("")}</page>`).join("")}</pages>` : ""}<rangeSets count="${consolidation.ranges.length}">${consolidation.ranges
    .map((area) => {
      if (!area.range) throw new Error("Missing consolidation range.");
      const items = area.pageItems ?? [area.label];
      return `<rangeSet ref="${rangeRef(area.range)}" sheet="${xml(workbook.sheets.get(area.sheetId)!.name)}"${pages.map((values, index) => ` i${index + 1}="${values.indexOf(items[index] ?? area.label)}"`).join("")}/>`;
    })
    .join("")}</rangeSets></consolidation></cacheSource>`;
}
/** Cache source edits are independent of the pivot definition and grouping metadata. */
export function pivotCacheSourceFingerprint(cacheRoot: XmlNode): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value as XmlNode)
        .filter(([key]) => !key.startsWith("@_xmlns"))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonical(item)]),
    );
  };
  return JSON.stringify(canonical(child(cacheRoot, "cacheSource")));
}
export function nativePivotSourceFingerprint(workbook: Workbook, table: SheetPivotTable): string {
  return pivotCacheSourceFingerprint(parseXml(strToU8(sourceXml(workbook, table))));
}
export function cacheDefinitionXml(
  workbook: Workbook,
  table: SheetPivotTable,
  cache: PivotCache,
  recordId: string,
): Uint8Array {
  const calcFieldBase = Math.max(
    cache.headers.length,
    ...(table.groups?.map((group) => group.field + 1) ?? [0]),
  );
  const virtualHeaders = resolveVirtualCacheHeaders(cache.headers, table.groups);
  const calculatedFields = table.calculatedFields ?? [];
  const totalFields = calcFieldBase + calculatedFields.length;
  const physicalFieldsXml = cache.headers.map((name, field) => {
    const values = cache.shared[field]!;
    const group = table.groups?.find((group) => group.field === field);
    const date =
      table.groups?.some(
        (candidate) =>
          (candidate.baseField ?? candidate.field) === field && candidate.kind === "date",
      ) ?? false;
    const numbers = values.filter((value): value is number => typeof value === "number");
    const blank = values.some((value) => value === null || value === "");
    // Office treats boolean/error items as strings for these type flags and excludes
    // blank items from mixed types. Semi-mixed means any text/blank/boolean/error.
    const types = new Set(
      values
        .filter((value) => value !== null && value !== "")
        .map((value) => (typeof value === "number" ? (date ? "date" : "number") : "string")),
    );
    const numeric = types.has("number");
    const strings = types.has("string");
    // MS-OI29500 18.10.1.90: even containsInteger="0" requires containsNumber="1".
    const integer = numeric ? ` containsInteger="${numbers.every(Number.isInteger) ? 1 : 0}"` : "";
    return `<cacheField name="${xml(name)}" numFmtId="${cache.numberFormats[field] ?? 0}"><sharedItems count="${values.length}" containsSemiMixedTypes="${strings || blank ? 1 : 0}" containsNonDate="${numeric || strings ? 1 : 0}" containsDate="${types.has("date") ? 1 : 0}" containsString="${strings ? 1 : 0}" containsBlank="${blank ? 1 : 0}" containsNumber="${numeric ? 1 : 0}"${integer} containsMixedTypes="${types.size > 1 ? 1 : 0}">${values.map((value) => (date && typeof value === "number" ? `<d v="${nativePivotDateTime(value, workbook.dateSystem)}"/>` : pivotCacheValueXml(value))).join("")}</sharedItems>${group ? nativePivotGroupXml(group, workbook.dateSystem, table.groups) : ""}</cacheField>`;
  });
  const virtualFieldsXml = Array.from(
    { length: calcFieldBase - cache.headers.length },
    (_, offset) => {
      const field = cache.headers.length + offset;
      const group = table.groups?.find((candidate) => candidate.field === field);
      const groupXml = group ? nativePivotGroupXml(group, workbook.dateSystem, table.groups) : "";
      return `<cacheField name="${xml(virtualHeaders[field]!)}" numFmtId="0" databaseField="0">${groupXml}</cacheField>`;
    },
  );
  const calculatedFieldsXml = calculatedFields.map((cf, index) => {
    const formula = cf.formula.trim().replace(/^=\s*/, "");
    const numFmtId = cache.calculatedFieldNumberFormats?.[index] ?? 0;
    return `<cacheField name="${xml(cf.name)}" numFmtId="${numFmtId}" databaseField="0" formula="${xml(formula)}"/>`;
  });
  const calculatedItemsXml = table.calculatedItems?.length
    ? `<calculatedItems count="${table.calculatedItems.length}">${table.calculatedItems
        .map((item) => {
          const formula = item.formula.trim().replace(/^=\s*/, "");
          const group = table.groups?.find((candidate) => candidate.field === item.field);
          const members = group
            ? getPivotGroupLabels(group, workbook.dateSystem)
            : cache.shared[item.field];
          const memberIndex =
            members?.findIndex((v) => pivotValueKey(v) === pivotValueKey(item.name)) ?? -1;
          const area =
            memberIndex >= 0
              ? `<pivotArea type="normal" dataOnly="0" outline="0"><references count="1"><reference field="${item.field}" count="1" selected="0"><x v="${memberIndex}"/></reference></references></pivotArea>`
              : "";
          return `<calculatedItem field="${item.field}" formula="${xml(formula)}"${item.solveOrder !== undefined ? ` solveOrder="${item.solveOrder}"` : ""}${memberIndex >= 0 ? "" : ` name="${xml(item.name)}"`}>${area}</calculatedItem>`;
        })
        .join("")}</calculatedItems>`
    : "";
  return strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><pivotCacheDefinition xmlns="${MAIN_NS}" xmlns:r="${REL_NS}" r:id="${recordId}" refreshOnLoad="${table.sourceTableId === undefined && !table.dataCache && canRefreshNativePivotOnLoad(table, workbook.dateSystem) ? 1 : 0}" enableRefresh="1" saveData="1" createdVersion="6" refreshedVersion="6" minRefreshableVersion="3" recordCount="${cache.records.length}">${sourceXml(workbook, table)}<cacheFields count="${totalFields}">${physicalFieldsXml.join("")}${virtualFieldsXml.join("")}${calculatedFieldsXml.join("")}</cacheFields>${calculatedItemsXml}</pivotCacheDefinition>`,
  );
}
export function cacheRecordsXml(cache: PivotCache): Uint8Array {
  return strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><pivotCacheRecords xmlns="${MAIN_NS}" count="${cache.records.length}">${cache.records.map((record) => `<r>${record.map((index) => `<x v="${index}"/>`).join("")}</r>`).join("")}</pivotCacheRecords>`,
  );
}
/** Mixed s/n/b/m children must retain their original shared-item positions. */
export function readPivotSharedItems(
  bytes: Uint8Array,
  dateSystem: "1900" | "1904" = "1900",
): {
  headers: string[];
  shared: FormulaValue[][];
  databaseFields: number[];
  databaseHeaders: string[];
} {
  const root = child(parseXml(bytes), "pivotCacheDefinition");
  const fields = nodes(child(root, "cacheFields").cacheField);
  if (!fields.length || fields.length > 16384) throw new Error("Invalid pivot cache fields.");
  const parser = new XMLParser({
    ignoreAttributes: false,
    removeNSPrefix: true,
    preserveOrder: true,
    parseAttributeValue: false,
    parseTagValue: false,
  });
  const ordered = parser.parse(strFromU8(bytes)) as XmlNode[];
  const children = (list: XmlNode[], key: string): XmlNode[] =>
    list.flatMap((node) => (Array.isArray(node[key]) ? (node[key] as XmlNode[]) : []));
  const rawFields = children(children(ordered, "pivotCacheDefinition"), "cacheFields").filter(
    (node) => "cacheField" in node,
  );
  const shared = rawFields.map((field) =>
    children(children([field], "cacheField"), "sharedItems").map((item): FormulaValue => {
      const kind = Object.keys(item).find((key) => key !== ":@");
      const attributes = (item[":@"] ?? {}) as XmlNode;
      const value = attr(attributes, "v");
      return readPivotCacheValue(kind, value, dateSystem);
    }),
  );
  const headers = fields.map((field) => attr(field, "name"));
  const databaseFields: number[] = [];
  for (const [index, field] of fields.entries()) {
    const isVirtual = attr(field, "databaseField", "1") === "0";
    const hasFormula = attr(field, "formula") !== "";
    if (hasFormula && !isVirtual)
      throw new Error("Unsupported non-virtual calculated cache field.");
    if (!isVirtual && !hasFormula) databaseFields.push(index);
  }
  return {
    headers,
    shared,
    databaseFields,
    databaseHeaders: databaseFields.map((index) => headers[index]!),
  };
}
export function primitivePivotValue(value: FormulaValue): CellValue {
  if (isFormulaError(value))
    throw new Error("Error members cannot be selected by this pivot model.");
  return value;
}

export function readPivotCacheRecords(
  bytes: Uint8Array,
  cache: { headers: string[]; shared: FormulaValue[][]; databaseFields?: number[] },
  dateSystem: "1900" | "1904",
): FormulaValue[][] {
  const databaseFields = cache.databaseFields ?? cache.headers.map((_, index) => index);
  const width = databaseFields.length;
  const parser = new XMLParser({
    ignoreAttributes: false,
    removeNSPrefix: true,
    preserveOrder: true,
    parseAttributeValue: false,
    parseTagValue: false,
  });
  const ordered = parser.parse(strFromU8(bytes)) as XmlNode[];
  const root = ordered.find((node) => "pivotCacheRecords" in node);
  const rows = (root?.pivotCacheRecords ?? []) as XmlNode[];
  const records = rows.filter((node) => "r" in node);
  if ((records.length + 1) * width > MAX_PIVOT_CACHE_CELLS)
    throw new Error("Pivot cache is too large.");
  return records.map((node) => {
    const items = node.r as XmlNode[];
    if (items.length !== width) throw new Error("Invalid cache record width.");
    return items.map((item, column) => {
      const field = databaseFields[column]!;
      const kind = Object.keys(item).find((key) => key !== ":@");
      const value = attr((item[":@"] ?? {}) as XmlNode, "v");
      if (kind !== "x") return readPivotCacheValue(kind, value, dateSystem);
      const index = Number(value);
      if (!Number.isInteger(index) || index < 0 || index >= cache.shared[field]!.length)
        throw new Error("Invalid cache item index.");
      return cache.shared[field]![index]!;
    });
  });
}
