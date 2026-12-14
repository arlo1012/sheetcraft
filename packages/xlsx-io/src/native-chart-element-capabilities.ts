import type { SheetChart } from "@sheetcraft/core/sheet-charts";

const elementKeys = [
  "titlePosition",
  "legendPosition",
  "legendOverlay",
  "labelPosition",
  "dataTable",
  "labelContent",
  "labelScope",
  "trendline",
  "errorBars",
] as const;
export const nativeLegendPositions = {
  top: "t",
  bottom: "b",
  left: "l",
  right: "r",
  topRight: "tr",
} as const;
export const nativeLabelPositions = {
  center: "ctr",
  insideEnd: "inEnd",
  insideBase: "inBase",
  outsideEnd: "outEnd",
} as const;

function ownData(value: object, key: string): unknown {
  const field = Object.getOwnPropertyDescriptor(value, key);
  if (!field || !("value" in field)) throw new Error("Expected an own chart data field.");
  return field.value;
}

const supportedElementTypes = new Set([
  "column",
  "bar",
  "line",
  "area",
  "pie",
  "doughnut",
  "scatter",
  "radar",
  "combo",
]);

function comboHasColumnSeries(chart: SheetChart): boolean {
  try {
    const format = "format" in chart ? ownData(chart, "format") : undefined;
    const rawSeries =
      format && typeof format === "object" && !Array.isArray(format) && "series" in format
        ? ownData(format, "series")
        : undefined;
    const lineIds = new Set<string>();
    if (Array.isArray(rawSeries)) {
      for (let i = 0; i < rawSeries.length; i++) {
        const item = ownData(rawSeries, String(i));
        if (item && typeof item === "object" && !Array.isArray(item)) {
          const id = ownData(item, "id");
          const drawType = "drawType" in item ? ownData(item, "drawType") : undefined;
          if (typeof id === "string" && drawType === "line") lineIds.add(id);
        }
      }
    }
    const hiddenIds = new Set<string>();
    if ("seriesFilter" in chart) {
      const filter = ownData(chart, "seriesFilter");
      if (
        filter &&
        typeof filter === "object" &&
        !Array.isArray(filter) &&
        "hiddenSeriesIds" in filter
      ) {
        const ids = ownData(filter, "hiddenSeriesIds");
        if (Array.isArray(ids)) {
          for (let i = 0; i < ids.length; i++) {
            const id = ownData(ids, String(i));
            if (typeof id === "string") hiddenIds.add(id);
          }
        }
      }
    }
    if ("source" in chart) {
      const source = ownData(chart, "source");
      if (!source || typeof source !== "object" || Array.isArray(source)) return false;
      const entries = ownData(source, "series");
      if (!Array.isArray(entries)) return false;
      for (let i = 0; i < entries.length; i++) {
        const entry = ownData(entries, String(i));
        if (!entry || typeof entry !== "object") return false;
        const id = ownData(entry, "id");
        if (typeof id === "string" && !hiddenIds.has(id) && !lineIds.has(id)) return true;
      }
      return false;
    }
    const range = ownData(chart, "range");
    if (!range || typeof range !== "object") return false;
    const start = ownData(range, "start") as Record<string, unknown>;
    const end = ownData(range, "end") as Record<string, unknown>;
    const seriesBy = ownData(chart, "seriesBy");
    if (seriesBy !== "rows" && seriesBy !== "columns") return false;
    const header = ownData(chart, seriesBy === "rows" ? "headerRow" : "headerColumn");
    const axis = seriesBy === "rows" ? "row" : "column";
    const first = Number(ownData(start, axis)) + Number(header);
    const last = Number(ownData(end, axis));
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last < first) return false;
    const boundByIndex = new Map<number, string>();
    if ("rectangleSeries" in chart) {
      const rect = ownData(chart, "rectangleSeries");
      if (rect && typeof rect === "object" && seriesBy in rect) {
        const list = ownData(rect, seriesBy);
        if (Array.isArray(list)) {
          for (let i = 0; i < list.length; i++) {
            const entry = ownData(list, String(i));
            if (entry && typeof entry === "object") {
              const index = ownData(entry, "index");
              const id = ownData(entry, "id");
              if (typeof index === "number" && typeof id === "string") boundByIndex.set(index, id);
            }
          }
        }
      }
    }
    for (let idx = first; idx <= last; idx++) {
      const id = boundByIndex.get(idx);
      if (id !== undefined && hiddenIds.has(id)) continue;
      if (id === undefined || !lineIds.has(id)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * A leaf capability gate, not a generic permission to serialize all elements.
 * Inspect descriptors before reads so rejected payloads cannot invoke getters.
 */
export function unsupportedNativeChartElements(chart: SheetChart): readonly string[] {
  if (!("elements" in chart)) return [];
  try {
    const raw = ownData(chart, "elements");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return ["elements"];
    const prototype: unknown = Object.getPrototypeOf(raw);
    if (prototype !== null && prototype !== Object.prototype) return ["elements"];
    const fields: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const key of elementKeys) if (key in raw && !Object.hasOwn(raw, key)) return ["elements"];
    for (const key of Reflect.ownKeys(raw)) {
      if (typeof key !== "string" || !elementKeys.includes(key as (typeof elementKeys)[number]))
        return ["elements"];
      fields[key] = ownData(raw, key);
    }
    const type = ownData(chart, "type");
    if (
      typeof type !== "string" ||
      !supportedElementTypes.has(type) ||
      "pivotTableId" in chart ||
      "dataCache" in chart
    )
      return ["elements"];
    const title = ownData(chart, "title"),
      legend = ownData(chart, "legend"),
      labels = ownData(chart, "labels");
    if (typeof title !== "string" || typeof legend !== "boolean" || typeof labels !== "boolean")
      return ["elements"];
    const cartesian = ["column", "bar", "line", "area", "combo"].includes(type);
    const hasColumnLabels =
      type === "column" || type === "bar" || (type === "combo" && comboHasColumnSeries(chart));
    const issues = new Set<string>();
    const reject = (key: (typeof elementKeys)[number]) => issues.add(`elements.${key}`);
    if (Object.hasOwn(fields, "titlePosition")) {
      const value = fields.titlePosition;
      if (
        !["none", "above", "overlay"].includes(value as string) ||
        // Native deletion has no place for the retained, hidden title text.
        (value === "none" ? title !== "" : title === "")
      )
        reject("titlePosition");
    }
    if (Object.hasOwn(fields, "legendPosition")) {
      const value = fields.legendPosition;
      if (typeof value !== "string" || !Object.hasOwn(nativeLegendPositions, value) || !legend)
        reject("legendPosition");
    }
    if (
      Object.hasOwn(fields, "legendOverlay") &&
      (typeof fields.legendOverlay !== "boolean" || !legend)
    )
      reject("legendOverlay");
    if (Object.hasOwn(fields, "labelPosition")) {
      const value = fields.labelPosition;
      if (
        typeof value !== "string" ||
        !Object.hasOwn(nativeLabelPositions, value) ||
        !labels ||
        !hasColumnLabels
      )
        reject("labelPosition");
    }
    if (Object.hasOwn(fields, "labelContent")) {
      const value = fields.labelContent;
      if (value !== "value" && !(value === "seriesAndValue" && labels && cartesian))
        reject("labelContent");
    }
    if (Object.hasOwn(fields, "labelScope")) {
      const value = fields.labelScope;
      if (
        value !== "all" &&
        !((value === "lastCategory" || value === "lastSeries") && labels && cartesian)
      )
        reject("labelScope");
    }
    for (const [key, defaultValue] of [
      ["dataTable", "none"],
      ["trendline", "none"],
      ["errorBars", "none"],
    ] as const)
      if (Object.hasOwn(fields, key) && fields[key] !== defaultValue) reject(key);
    return [...issues];
  } catch {
    return ["elements"];
  }
}
