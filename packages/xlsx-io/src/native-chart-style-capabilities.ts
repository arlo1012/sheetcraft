import { CHART_AXIS_DISPLAY_UNITS, type ChartAxisDisplayUnit } from "@sheetcraft/core/chart-format";
import { normalizeChartRectangleSeries } from "@sheetcraft/core/chart-range-series";
import type { CellNumberFormat } from "@sheetcraft/core/style";
import { toExcelNumberFormat } from "./number-format.js";
import type { SheetChart } from "@sheetcraft/core/sheet-charts";
import { MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from "@sheetcraft/core/workbook";
import { unsupportedNativeChartElements } from "./native-chart-element-capabilities.js";

/** One concrete family name, never a CSS fallback list or a theme font token. */
export function isNativeChartFontFamily(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 256 &&
    value === value.trim() &&
    /^[-_\p{L}][-_\p{L}\p{N} ]*$/u.test(value) &&
    !/ {2}/.test(value) &&
    !value.startsWith("+") &&
    !/^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-.+|inherit|initial|unset|revert)$/i.test(
      value,
    )
  );
}
export function nativeChartRgb(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value)) return;
  return (
    value.length === 4
      ? value
          .slice(1)
          .split("")
          .map((v) => v + v)
          .join("")
      : value.slice(1)
  ).toUpperCase();
}
function own(value: object, key: string): unknown {
  const field = Object.getOwnPropertyDescriptor(value, key);
  if (!field || !("value" in field)) throw new Error("Expected an own data field.");
  return field.value;
}
function record(value: unknown, known: readonly string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    ![null, Object.prototype].includes(Object.getPrototypeOf(value) as object | null)
  )
    throw new Error("Expected record.");
  for (const key of known)
    if (key in value && !Object.hasOwn(value, key)) throw new Error("Inherited field.");
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") throw new Error("Unknown symbol.");
    out[key] = own(value, key);
  }
  return out;
}
/** A deliberately narrow axis contract; other cell formats are not chart admission. */
export function nativeValueAxisNumberCode(value: unknown): string | undefined {
  try {
    const fields = record(value, ["kind", "fractionDigits", "useGrouping", "code"]);
    if (fields.kind === "custom")
      return Object.keys(fields).length === 2 && fields.code === "General" ? "General" : undefined;
    if (
      !["number", "percent"].includes(fields.kind as string) ||
      Object.keys(fields).some((key) => !["kind", "fractionDigits", "useGrouping"].includes(key)) ||
      typeof fields.fractionDigits !== "number" ||
      !Number.isInteger(fields.fractionDigits) ||
      fields.fractionDigits < 0 ||
      fields.fractionDigits > 20 ||
      ("useGrouping" in fields && typeof fields.useGrouping !== "boolean")
    )
      return undefined;
    return toExcelNumberFormat(fields as CellNumberFormat);
  } catch {
    return undefined;
  }
}

function validScriptFonts(value: unknown): boolean {
  try {
    const slots = record(value, ["latin", "eastAsia", "complexScript"]);
    if (!Object.keys(slots).length) return false;
    return Object.entries(slots).every(([slot, value]) => {
      if (!["latin", "eastAsia", "complexScript"].includes(slot)) return false;
      const choice = record(value, ["kind", "family", "role", "slot"]);
      if (choice.kind === "automatic") return Object.keys(choice).length === 1;
      if (choice.kind === "family")
        return Object.keys(choice).length === 2 && isNativeChartFontFamily(choice.family);
      return (
        choice.kind === "theme" &&
        Object.keys(choice).length === 3 &&
        ["major", "minor"].includes(String(choice.role)) &&
        choice.slot === slot
      );
    });
  } catch {
    return false;
  }
}
const textKeys = ["scriptFonts", "fontFamily", "fontSize", "bold", "color", "italic"];
const formatKeys = [
  "title",
  "legend",
  "plot",
  "categoryAxis",
  "valueAxis",
  "xValueAxis",
  "secondaryValueAxis",
  "bar",
  "series",
];
const axisKeys = [
  "show",
  "reverse",
  "labelAngle",
  "title",
  "titleVisible",
  "titleText",
  "titleRotation",
  "text",
  "line",
  "min",
  "max",
  "majorUnit",
  "minorUnit",
  "displayUnit",
  "majorGridlines",
  "minorGridlines",
  "numberFormat",
  "linkedToSource",
];
const categoryAxisKeys = new Set([
  "show",
  "reverse",
  "labelAngle",
  "title",
  "titleVisible",
  "titleText",
  "titleRotation",
  "text",
  "line",
]);
const valueAxisKeys = new Set([
  "show",
  "reverse",
  "min",
  "max",
  "majorUnit",
  "minorUnit",
  "displayUnit",
  "majorGridlines",
  "minorGridlines",
  "title",
  "titleVisible",
  "titleText",
  "titleRotation",
  "text",
  "line",
  "numberFormat",
  "linkedToSource",
]);
const supportedChartTypes = new Set([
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
const sourceCapableTypes = new Set(["column", "bar", "line", "area", "radar", "combo"]);
const stackedCapableTypes = new Set(["column", "bar", "line", "area"]);
const secondaryAxisCapableTypes = new Set(["column", "bar", "line", "area", "combo"]);
const seriesKeys = [
  "id",
  "drawType",
  "axis",
  "color",
  "strokeWidth",
  "smooth",
  "markers",
  "markerSizePt",
  "markerSymbol",
];
const presentationKeys = [
  "palette",
  "percentStacked",
  "lineMarkers",
  "scatterStyle",
  "pieStyle",
  "pieLabels",
  "pieExploded",
  "doughnutHole",
  "animated",
  "stockStyle",
  "bubbleShading",
  "pieLabelPlacement",
  "pieFill",
  "pieStroke",
  "pieFocusFirst",
  "doughnutRim",
  "themeAccent",
  "background",
];

function arrayItems(raw: unknown, maxLength: number): unknown[] {
  if (
    !Array.isArray(raw) ||
    Object.getPrototypeOf(raw) !== Array.prototype ||
    raw.length > maxLength ||
    Reflect.ownKeys(raw).length !== raw.length + 1
  )
    throw new Error("Invalid array.");
  return Array.from({ length: raw.length }, (_, index) => own(raw, String(index)));
}

function validCellAddress(value: unknown): { row: number; column: number } {
  const cell = record(value, ["row", "column"]);
  if (
    Object.keys(cell).length !== 2 ||
    typeof cell.row !== "number" ||
    typeof cell.column !== "number" ||
    !Number.isSafeInteger(cell.row) ||
    !Number.isSafeInteger(cell.column) ||
    cell.row < 0 ||
    cell.column < 0 ||
    cell.row >= MAX_SHEET_ROWS ||
    cell.column >= MAX_SHEET_COLUMNS
  )
    throw new Error("Invalid cell address.");
  return { row: cell.row, column: cell.column };
}

function validCellRange(
  value: unknown,
  require1D = false,
): {
  start: { row: number; column: number };
  end: { row: number; column: number };
} {
  const raw = record(value, ["start", "end"]);
  if (Object.keys(raw).length !== 2) throw new Error("Invalid cell range.");
  const start = validCellAddress(raw.start);
  const end = validCellAddress(raw.end);
  if (start.row > end.row || start.column > end.column) throw new Error("Inverted range.");
  if ((end.row - start.row + 1) * (end.column - start.column + 1) > 10000)
    throw new Error("Range exceeds cell limit.");
  if (require1D && start.row !== end.row && start.column !== end.column)
    throw new Error("Vector range must be 1D.");
  return { start, end };
}

function vectorLength(range: {
  start: { row: number; column: number };
  end: { row: number; column: number };
}): number {
  return Math.max(range.end.row - range.start.row, range.end.column - range.start.column) + 1;
}

function validXmlChars(value: string): boolean {
  return [...value].every((character) => {
    const scalar = character.codePointAt(0)!;
    return (
      scalar === 9 ||
      scalar === 10 ||
      scalar === 13 ||
      (scalar >= 0x20 && scalar <= 0xd7ff) ||
      (scalar >= 0xe000 && scalar <= 0xfffd) ||
      (scalar >= 0x10000 && scalar <= 0x10ffff)
    );
  });
}

function readSeriesFilterIds(chart: SheetChart, type: string): Set<string> | undefined {
  if (!("seriesFilter" in chart)) return undefined;
  if (!sourceCapableTypes.has(type)) throw new Error("Series filter unsupported on chart type.");
  const raw = record(own(chart, "seriesFilter"), ["hiddenSeriesIds"]);
  if (!("hiddenSeriesIds" in raw) || Object.keys(raw).length !== 1)
    throw new Error("Invalid seriesFilter.");
  const entries = arrayItems(raw.hiddenSeriesIds, 512);
  const ids = new Set<string>();
  for (const entry of entries) {
    if (typeof entry !== "string" || !entry.trim() || entry.length > 128)
      throw new Error("Invalid hidden series ID.");
    ids.add(entry);
  }
  return ids;
}

type ResolvedSourceSeriesInfo = {
  type: string;
  stacked: boolean;
  percentStacked: boolean;
  labels: boolean;
  activeSeriesCount: number;
  activeSliceLimitOk: boolean;
  activeIds: Set<string> | undefined;
  allKnownIds: Set<string> | undefined;
};

function resolveChartStyleContext(chart: SheetChart): ResolvedSourceSeriesInfo {
  if ("pivotTableId" in chart || "dataCache" in chart)
    throw new Error("Pivot and cache charts unsupported.");
  const type = own(chart, "type");
  if (typeof type !== "string" || !supportedChartTypes.has(type))
    throw new Error("Unsupported chart type.");
  const stacked = own(chart, "stacked");
  if (typeof stacked !== "boolean" || (stacked && !stackedCapableTypes.has(type)))
    throw new Error("Unsupported stacked mode.");
  const labels = own(chart, "labels");
  if (typeof labels !== "boolean") throw new Error("Invalid labels flag.");
  let percentStacked = false;
  if ("presentation" in chart) {
    const pres = record(own(chart, "presentation"), presentationKeys);
    percentStacked = pres.percentStacked === true;
  }
  const hiddenIds = readSeriesFilterIds(chart, type) ?? new Set<string>();
  if ("source" in chart) {
    if (!sourceCapableTypes.has(type) || own(chart, "range") !== null || "rectangleSeries" in chart)
      throw new Error("Invalid chart source ownership.");
    const rawSource = record(own(chart, "source"), ["kind", "categories", "series"]);
    if (rawSource.kind !== "series" || Object.keys(rawSource).length !== 3)
      throw new Error("Invalid chart source.");
    const categories = record(rawSource.categories, ["kind", "sheetId", "range"]);
    let expectedLength: number | undefined;
    if (categories.kind === "range") {
      if (
        typeof categories.sheetId !== "string" ||
        !categories.sheetId.trim() ||
        categories.sheetId.length > 1024 ||
        categories.range === null ||
        Object.keys(categories).length !== 3
      )
        throw new Error("Invalid source categories.");
      expectedLength = vectorLength(validCellRange(categories.range, true));
    } else if (categories.kind !== "generated" || Object.keys(categories).length !== 1) {
      throw new Error("Invalid generated categories.");
    }
    const entries = arrayItems(rawSource.series, 256);
    if (!entries.length) throw new Error("Empty source series.");
    const allIds = new Set<string>();
    const activeIds = new Set<string>();
    let totalCells = expectedLength ?? 0;
    for (const rawEntry of entries) {
      const entry = record(rawEntry, ["id", "colorIndex", "name", "values"]);
      if (
        Object.keys(entry).length !== 4 ||
        typeof entry.id !== "string" ||
        !entry.id.trim() ||
        entry.id.length > 128 ||
        allIds.has(entry.id) ||
        typeof entry.colorIndex !== "number" ||
        !Number.isSafeInteger(entry.colorIndex) ||
        entry.colorIndex < 0 ||
        entry.colorIndex >= 10000
      )
        throw new Error("Invalid source series entry.");
      allIds.add(entry.id);
      const name = record(entry.name, ["kind", "text", "sheetId", "cell"]);
      if (name.kind === "literal") {
        if (
          typeof name.text !== "string" ||
          name.text.length > 32767 ||
          !validXmlChars(name.text) ||
          Object.keys(name).length !== 2
        )
          throw new Error("Invalid literal series name.");
      } else if (name.kind === "cell") {
        if (
          typeof name.sheetId !== "string" ||
          !name.sheetId.trim() ||
          name.sheetId.length > 1024 ||
          name.cell === null ||
          Object.keys(name).length !== 3
        )
          throw new Error("Invalid cell series name.");
        validCellAddress(name.cell);
        totalCells += 1;
      } else {
        throw new Error("Invalid source series name kind.");
      }
      const values = record(entry.values, ["kind", "values", "sheetId", "range"]);
      let valueLen: number;
      if (values.kind === "literal") {
        if (Object.keys(values).length !== 2) throw new Error("Invalid literal series values.");
        const nums = arrayItems(values.values, 10000);
        if (nums.some((v) => typeof v !== "number" || !Number.isFinite(v)))
          throw new Error("Invalid literal number.");
        valueLen = nums.length;
      } else if (values.kind === "range") {
        if (
          typeof values.sheetId !== "string" ||
          !values.sheetId.trim() ||
          values.sheetId.length > 1024 ||
          values.range === null ||
          Object.keys(values).length !== 3
        )
          throw new Error("Invalid range series values.");
        valueLen = vectorLength(validCellRange(values.range, true));
      } else {
        throw new Error("Invalid source series values kind.");
      }
      if (!valueLen) throw new Error("Empty series values.");
      if (expectedLength === undefined) expectedLength = valueLen;
      else if (valueLen !== expectedLength) throw new Error("Mismatched series lengths.");
      totalCells += valueLen;
      if (!hiddenIds.has(entry.id)) activeIds.add(entry.id);
    }
    if (totalCells > 10000 || !activeIds.size)
      throw new Error("Invalid source bounds or visibility.");
    return {
      type,
      stacked,
      percentStacked,
      labels,
      activeSeriesCount: activeIds.size,
      activeSliceLimitOk: (expectedLength ?? 0) <= 16,
      activeIds,
      allKnownIds: allIds,
    };
  }
  const range = validCellRange(own(chart, "range"), false);
  const by = own(chart, "seriesBy");
  if (by !== "columns" && by !== "rows") throw new Error("Invalid seriesBy.");
  const header = own(chart, by === "columns" ? "headerColumn" : "headerRow");
  const catHeader = own(chart, by === "columns" ? "headerRow" : "headerColumn");
  if (typeof header !== "boolean" || typeof catHeader !== "boolean")
    throw new Error("Invalid header flag.");
  const first = range.start[by === "columns" ? "column" : "row"] + Number(header);
  const last = range.end[by === "columns" ? "column" : "row"];
  const catFirst = range.start[by === "columns" ? "row" : "column"] + Number(catHeader);
  const catLast = range.end[by === "columns" ? "row" : "column"];
  if (last < first || catLast < catFirst) throw new Error("Empty data range.");
  const rawCount = last - first + 1;
  const sliceCount = catLast - catFirst + 1;
  if ("rectangleSeries" in chart) {
    if (!sourceCapableTypes.has(type)) throw new Error("Rectangle series unsupported on type.");
    const bindings = normalizeChartRectangleSeries(own(chart, "rectangleSeries"), range);
    if (bindings[by === "rows" ? "columns" : "rows"].length)
      throw new Error("Opposite-direction bindings.");
    if (bindings[by].some((entry) => entry.index < first))
      throw new Error("Dormant header binding.");
    const indexToId = new Map(bindings[by].map((entry) => [entry.index, entry.id]));
    const activeIds = new Set<string>();
    const allKnownIds = new Set<string>();
    let visibleCount = 0;
    for (let idx = first; idx <= last; idx++) {
      const id = indexToId.get(idx);
      if (id !== undefined) {
        allKnownIds.add(id);
        if (hiddenIds.has(id)) continue;
        activeIds.add(id);
      }
      visibleCount++;
    }
    if (!visibleCount) throw new Error("All series hidden.");
    return {
      type,
      stacked,
      percentStacked,
      labels,
      activeSeriesCount: visibleCount,
      activeSliceLimitOk: sliceCount <= 16,
      activeIds,
      allKnownIds,
    };
  }
  const plottedCount =
    type === "scatter" ? Math.max(1, rawCount - 1) : type === "pie" ? 1 : rawCount;
  return {
    type,
    stacked,
    percentStacked,
    labels,
    activeSeriesCount: plottedCount,
    activeSliceLimitOk: sliceCount <= 16,
    activeIds: undefined,
    allKnownIds: undefined,
  };
}
/** Explicit single-line content only; implicit application placeholders are not text. */
export function isNativeAxisTitle(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 1000 &&
    !!value.trim() &&
    [...value].every((character) => {
      const scalar = character.codePointAt(0)!;
      return (
        (scalar >= 0x20 && scalar <= 0xd7ff) ||
        (scalar >= 0xe000 && scalar <= 0xfffd) ||
        (scalar >= 0x10000 && scalar <= 0x10ffff)
      );
    })
  );
}

/** Only active, explicitly styled ordinary line bands can be encoded natively.
 * Dormant/header/opposite-direction identities have no native representation.
 * Descriptor-safe because this also runs before the workbook export boundary.
 */
export function supportsNativeLineSeriesStyles(chart: SheetChart): boolean {
  try {
    if (
      own(chart, "type") !== "line" ||
      own(chart, "stacked") !== false ||
      ["pivotTableId", "dataCache", "source", "seriesFilter"].some((key) => key in chart)
    )
      return false;
    const rawRange = record(own(chart, "range"), ["start", "end"]);
    const start = record(rawRange.start, ["row", "column"]);
    const end = record(rawRange.end, ["row", "column"]);
    if (
      Object.keys(rawRange).length !== 2 ||
      Object.keys(start).length !== 2 ||
      Object.keys(end).length !== 2 ||
      ![start.row, start.column, end.row, end.column].every(
        (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0,
      ) ||
      (start.row as number) > (end.row as number) ||
      (start.column as number) > (end.column as number) ||
      (end.row as number) >= MAX_SHEET_ROWS ||
      (end.column as number) >= MAX_SHEET_COLUMNS
    )
      return false;
    const range = {
      start: { row: start.row as number, column: start.column as number },
      end: { row: end.row as number, column: end.column as number },
    };
    const by = own(chart, "seriesBy");
    if (by !== "rows" && by !== "columns") return false;
    const header = own(chart, by === "rows" ? "headerRow" : "headerColumn");
    if (typeof header !== "boolean") return false;
    const bindings = normalizeChartRectangleSeries(own(chart, "rectangleSeries"), range);
    if (bindings[by === "rows" ? "columns" : "rows"].length) return false;
    const first = range.start[by === "rows" ? "row" : "column"] + Number(header);
    const last = range.end[by === "rows" ? "row" : "column"];
    if (
      last < first ||
      last - first >= 16 ||
      !bindings[by].length ||
      bindings[by].some((entry) => entry.index < first)
    )
      return false;
    const format = record(own(chart, "format"), formatKeys);
    const rawEntries = format.series;
    if (
      !Array.isArray(rawEntries) ||
      Object.getPrototypeOf(rawEntries) !== Array.prototype ||
      rawEntries.length > 16 ||
      Reflect.ownKeys(rawEntries).length !== rawEntries.length + 1
    )
      return false;
    const entries = Array.from({ length: rawEntries.length }, (_, index) =>
      own(rawEntries, String(index)),
    );
    const presentation =
      "presentation" in chart ? record(own(chart, "presentation"), presentationKeys) : undefined;
    if (
      presentation &&
      "lineMarkers" in presentation &&
      typeof presentation.lineMarkers !== "boolean"
    )
      return false;
    const ids = new Set<string>();
    for (const value of entries) {
      const entry = record(value, ["id", "strokeWidth", "markers", "markerSizePt", "markerSymbol"]);
      if (
        Object.keys(entry).some(
          (key) => !["id", "strokeWidth", "markers", "markerSizePt", "markerSymbol"].includes(key),
        ) ||
        typeof entry.id !== "string" ||
        ids.has(entry.id) ||
        !bindings[by].some((binding) => binding.id === entry.id) ||
        !(
          "strokeWidth" in entry ||
          "markers" in entry ||
          "markerSizePt" in entry ||
          "markerSymbol" in entry
        )
      )
        return false;
      if (
        "strokeWidth" in entry &&
        !(
          typeof entry.strokeWidth === "number" &&
          Number.isFinite(entry.strokeWidth) &&
          entry.strokeWidth > 0 &&
          entry.strokeWidth <= 32 &&
          Math.abs(entry.strokeWidth * 9525 - Math.round(entry.strokeWidth * 9525)) < 1e-8
        )
      )
        return false;
      if ("markers" in entry && typeof entry.markers !== "boolean") return false;
      if (
        "markerSizePt" in entry &&
        !(
          typeof entry.markerSizePt === "number" &&
          Number.isSafeInteger(entry.markerSizePt) &&
          entry.markerSizePt >= 2 &&
          entry.markerSizePt <= 72 &&
          // WPS removes c:size when markers are hidden. Keep the latent Core
          // value, but never export a representation that would discard it.
          (entry.markers ?? presentation?.lineMarkers ?? true) === true
        )
      )
        return false;
      if (
        "markerSymbol" in entry &&
        !(
          (entry.markerSymbol === "circle" || entry.markerSymbol === "square") &&
          // Native none has no latent shape. Preserve hidden Core data rather
          // than silently replace it with the visible marker default on import.
          (entry.markers ?? presentation?.lineMarkers ?? true) === true
        )
      )
        return false;
      ids.add(entry.id);
    }
    return entries.length === bindings[by].length;
  } catch {
    return false;
  }
}

/** Shared fail-closed leaf admission, safe before any resource access or caller getters. */
export function unsupportedNativeChartStyles(chart: SheetChart): readonly string[] {
  const issues = new Set<string>();
  const text = (value: unknown, path: string, legend = false) => {
    let fields: Record<string, unknown>;
    try {
      fields = record(value, textKeys);
    } catch {
      issues.add(path);
      return;
    }
    if ("fontFamily" in fields && "scriptFonts" in fields) issues.add(`${path}.scriptFonts`);
    for (const [key, choice] of Object.entries(fields)) {
      const valid =
        key === "scriptFonts"
          ? validScriptFonts(choice)
          : key === "fontFamily"
            ? isNativeChartFontFamily(choice)
            : key === "fontSize"
              ? typeof choice === "number" &&
                Number.isFinite(choice) &&
                choice >= 4 / 3 &&
                choice <= 256 &&
                (legend
                  ? Math.round(choice * 75) / 75 === choice
                  : Math.abs(choice * 75 - Math.round(choice * 75)) < 1e-8)
              : key === "bold" || (legend && key === "italic")
                ? typeof choice === "boolean"
                : key === "color"
                  ? nativeChartRgb(choice) !== undefined
                  : false;
      if (!valid) issues.add(`${path}.${key}`);
    }
  };
  const checkSurface = (choice: unknown, path: string) => {
    try {
      for (const [paint, setting] of Object.entries(
        record(choice, ["fill", "stroke", "strokeWidth"]),
      )) {
        const valid =
          paint === "fill" || paint === "stroke"
            ? setting === "transparent" || nativeChartRgb(setting) !== undefined
            : paint === "strokeWidth" &&
              typeof setting === "number" &&
              Number.isFinite(setting) &&
              setting > 0 &&
              setting <= 32 &&
              Math.round(setting * 9525) / 9525 === setting;
        if (!valid) issues.add(`${path}.${paint}`);
      }
    } catch {
      issues.add(path);
    }
  };
  const validAxisLine = (choice: unknown): boolean => {
    try {
      for (const [leaf, setting] of Object.entries(record(choice, ["stroke", "strokeWidth"]))) {
        if (leaf === "stroke") {
          if (setting !== "transparent" && nativeChartRgb(setting) === undefined) return false;
        } else if (leaf === "strokeWidth") {
          if (
            typeof setting !== "number" ||
            !Number.isFinite(setting) ||
            setting < 0 ||
            setting > 32 ||
            Math.abs(setting * 9525 - Math.round(setting * 9525)) >= 1e-8
          )
            return false;
        } else return false;
      }
      return true;
    } catch {
      return false;
    }
  };
  const hasStyle = "format" in chart || "presentation" in chart;
  if (!hasStyle) return [];
  let context: ResolvedSourceSeriesInfo | undefined;
  let scatterStyle = "marker";
  try {
    context = resolveChartStyleContext(chart);
    if (
      context.activeSeriesCount < 1 ||
      context.activeSeriesCount > 16 ||
      ((context.type === "pie" || context.type === "doughnut") && !context.activeSliceLimitOk)
    )
      context = undefined;
    if ("presentation" in chart) {
      const pres = record(own(chart, "presentation"), presentationKeys);
      if (typeof pres.scatterStyle === "string") scatterStyle = pres.scatterStyle;
    }
  } catch {
    context = undefined;
  }
  const hasSecondarySeries = (() => {
    if (!context || !secondaryAxisCapableTypes.has(context.type) || !("format" in chart))
      return false;
    try {
      const format = record(own(chart, "format"), formatKeys);
      if (!("series" in format)) return false;
      const entries = arrayItems(format.series, 16);
      return entries.some((raw) => {
        const entry = record(raw, seriesKeys);
        return (
          typeof entry.id === "string" &&
          context!.activeIds?.has(entry.id) === true &&
          entry.axis === "secondary"
        );
      });
    } catch {
      return false;
    }
  })();

  for (const top of ["format", "presentation"] as const) {
    if (!(top in chart)) continue;
    if (!context) {
      issues.add(top);
      continue;
    }
    let fields: Record<string, unknown>;
    try {
      fields = record(own(chart, top), top === "format" ? formatKeys : presentationKeys);
    } catch {
      issues.add(top);
      continue;
    }
    for (const [key, value] of Object.entries(fields)) {
      const path = `${top}.${key}`;
      if (top === "format") {
        if (key === "title") {
          try {
            if (!own(chart, "title")) {
              issues.add(path);
              continue;
            }
          } catch {
            issues.add(path);
            continue;
          }
          text(value, path);
        } else if (key === "legend") {
          try {
            if (own(chart, "legend") !== true) {
              issues.add(path);
              continue;
            }
            for (const [leaf, choice] of Object.entries(record(value, ["text", "surface"]))) {
              if (leaf === "text") text(choice, `${path}.text`, true);
              else if (leaf === "surface") checkSurface(choice, `${path}.surface`);
              else issues.add(`${path}.${leaf}`);
            }
          } catch {
            issues.add(path);
          }
        } else if (key === "plot") {
          checkSurface(value, path);
        } else if (key === "bar") {
          if (!["column", "bar", "combo"].includes(context.type)) {
            issues.add(path);
            continue;
          }
          try {
            for (const [leaf, setting] of Object.entries(record(value, ["gapWidth", "overlap"]))) {
              const valid =
                leaf === "gapWidth"
                  ? typeof setting === "number" &&
                    Number.isSafeInteger(setting) &&
                    setting >= 0 &&
                    setting <= 500
                  : leaf === "overlap" &&
                    typeof setting === "number" &&
                    Number.isSafeInteger(setting) &&
                    setting >= -100 &&
                    setting <= 100;
              if (!valid) issues.add(`${path}.${leaf}`);
            }
          } catch {
            issues.add(path);
          }
        } else if (key === "series") {
          if (
            context.type === "pie" ||
            context.type === "doughnut" ||
            context.activeIds === undefined
          ) {
            issues.add(path);
            continue;
          }
          try {
            const entries = arrayItems(value, 16);
            const seen = new Set<string>();
            const lineMarkers = (() => {
              if (!("presentation" in chart)) return true;
              const pres = record(own(chart, "presentation"), presentationKeys);
              return typeof pres.lineMarkers === "boolean" ? pres.lineMarkers : true;
            })();
            for (const [index, rawEntry] of entries.entries()) {
              const entry = record(rawEntry, seriesKeys);
              if (
                Object.keys(entry).some((field) => !seriesKeys.includes(field)) ||
                typeof entry.id !== "string" ||
                seen.has(entry.id) ||
                !context.activeIds.has(entry.id)
              ) {
                issues.add(path);
                break;
              }
              seen.add(entry.id);
              const hasPayload = seriesKeys.some((field) => field !== "id" && field in entry);
              if (!hasPayload) {
                issues.add(path);
                break;
              }
              if ("drawType" in entry) {
                if (
                  context.type !== "combo" ||
                  (entry.drawType !== "column" && entry.drawType !== "line")
                ) {
                  issues.add(path);
                  break;
                }
              }
              if ("axis" in entry) {
                if (
                  !secondaryAxisCapableTypes.has(context.type) ||
                  (entry.axis !== "primary" && entry.axis !== "secondary")
                ) {
                  issues.add(path);
                  break;
                }
              }
              if ("color" in entry && nativeChartRgb(entry.color) === undefined) {
                issues.add(path);
                break;
              }
              const drawsLine =
                context.type === "line" ||
                context.type === "radar" ||
                (context.type === "combo" && (entry.drawType ?? "column") === "line") ||
                (context.type === "scatter" && scatterStyle !== "marker");
              if ("strokeWidth" in entry) {
                if (
                  !drawsLine ||
                  typeof entry.strokeWidth !== "number" ||
                  !Number.isFinite(entry.strokeWidth) ||
                  entry.strokeWidth <= 0 ||
                  entry.strokeWidth > 32 ||
                  Math.abs(entry.strokeWidth * 9525 - Math.round(entry.strokeWidth * 9525)) >= 1e-8
                ) {
                  issues.add(path);
                  break;
                }
              }
              if ("smooth" in entry) {
                if (
                  (context.type !== "line" &&
                    !(context.type === "combo" && entry.drawType === "line")) ||
                  typeof entry.smooth !== "boolean"
                ) {
                  issues.add(`${path}[${index}].smooth`);
                  break;
                }
              }
              const supportsMarkers =
                context.type === "line" ||
                context.type === "radar" ||
                (context.type === "combo" && (entry.drawType ?? "column") === "line");
              const effectiveMarkers =
                typeof entry.markers === "boolean"
                  ? entry.markers
                  : context.type === "line"
                    ? lineMarkers
                    : context.type === "radar";
              if ("markers" in entry && (!supportsMarkers || typeof entry.markers !== "boolean")) {
                issues.add(path);
                break;
              }
              if (
                "markerSizePt" in entry &&
                !(
                  supportsMarkers &&
                  effectiveMarkers &&
                  typeof entry.markerSizePt === "number" &&
                  Number.isSafeInteger(entry.markerSizePt) &&
                  entry.markerSizePt >= 2 &&
                  entry.markerSizePt <= 72
                )
              ) {
                issues.add(path);
                break;
              }
              if (
                "markerSymbol" in entry &&
                !(
                  supportsMarkers &&
                  effectiveMarkers &&
                  (entry.markerSymbol === "circle" || entry.markerSymbol === "square")
                )
              ) {
                issues.add(path);
                break;
              }
            }
          } catch {
            issues.add(path);
          }
        } else if (
          key === "categoryAxis" ||
          key === "valueAxis" ||
          key === "xValueAxis" ||
          key === "secondaryValueAxis"
        ) {
          const axisValid =
            key === "categoryAxis"
              ? ["column", "bar", "line", "area", "radar", "combo"].includes(context.type)
              : key === "valueAxis"
                ? ["column", "bar", "line", "area", "scatter", "radar", "combo"].includes(
                    context.type,
                  )
                : key === "xValueAxis"
                  ? context.type === "scatter"
                  : secondaryAxisCapableTypes.has(context.type) && hasSecondarySeries;
          if (!axisValid) {
            issues.add(path);
            continue;
          }
          try {
            const axis = record(value, axisKeys);
            const allowedKeys = key === "categoryAxis" ? categoryAxisKeys : valueAxisKeys;
            const visibleTitle = isNativeAxisTitle(axis.title) && axis.titleVisible !== false;
            const latent = axis.titleText !== undefined || axis.titleRotation !== undefined;
            const minVal = typeof axis.min === "number" ? axis.min : undefined;
            const maxVal = typeof axis.max === "number" ? axis.max : undefined;
            const majorUnitVal = typeof axis.majorUnit === "number" ? axis.majorUnit : undefined;
            const minorUnitVal = typeof axis.minorUnit === "number" ? axis.minorUnit : undefined;
            for (const [leaf, choice] of Object.entries(axis)) {
              if (!allowedKeys.has(leaf)) {
                issues.add(`${path}.${leaf}`);
                continue;
              }
              if (leaf === "text") text(choice, `${path}.text`);
              else if (leaf === "title") {
                if (!visibleTitle && !(choice === "" && axis.titleVisible !== true && !latent))
                  issues.add(`${path}.title`);
              } else if (leaf === "titleVisible") {
                if (
                  typeof choice !== "boolean" ||
                  (choice && !visibleTitle) ||
                  (!choice && ((axis.title !== undefined && axis.title !== "") || latent))
                )
                  issues.add(`${path}.titleVisible`);
              } else if (leaf === "titleText") {
                if (!visibleTitle) issues.add(`${path}.titleText`);
                text(choice, `${path}.titleText`, true);
              } else if (leaf === "titleRotation") {
                if (
                  !visibleTitle ||
                  typeof choice !== "number" ||
                  !Number.isFinite(choice) ||
                  Math.abs(choice) > 90 ||
                  Math.round(choice * 60000) / 60000 !== choice
                )
                  issues.add(`${path}.titleRotation`);
              } else if (leaf === "show" || leaf === "reverse") {
                if (typeof choice !== "boolean") issues.add(`${path}.${leaf}`);
              } else if (leaf === "line") {
                if (!validAxisLine(choice)) issues.add(`${path}.${leaf}`);
              } else if (key === "categoryAxis" && leaf === "labelAngle") {
                if (
                  typeof choice !== "number" ||
                  !Number.isFinite(choice) ||
                  choice < -90 ||
                  choice > 90 ||
                  Math.round(choice * 60000) / 60000 !== choice
                )
                  issues.add(`${path}.${leaf}`);
              } else if (
                leaf === "majorGridlines" ||
                leaf === "minorGridlines" ||
                leaf === "linkedToSource"
              ) {
                if (typeof choice !== "boolean") issues.add(`${path}.${leaf}`);
              } else if (leaf === "min" || leaf === "max") {
                if (
                  typeof choice !== "number" ||
                  !Number.isFinite(choice) ||
                  (minVal !== undefined && maxVal !== undefined && minVal >= maxVal)
                )
                  issues.add(`${path}.${leaf}`);
              } else if (leaf === "majorUnit" || leaf === "minorUnit") {
                const spanOk =
                  minVal === undefined ||
                  maxVal === undefined ||
                  (typeof choice === "number" &&
                    choice > 0 &&
                    Number.isFinite((maxVal - minVal) / choice) &&
                    Math.ceil((maxVal - minVal) / choice) + 1 <= 2048);
                const split =
                  majorUnitVal !== undefined && minorUnitVal !== undefined
                    ? majorUnitVal / minorUnitVal
                    : undefined;
                const splitOk =
                  split === undefined ||
                  (Number.isFinite(split) &&
                    split >= 1 &&
                    split <= 100 &&
                    Math.abs(split - Math.round(split)) <=
                      Number.EPSILON * 16 * Math.max(1, split));
                if (
                  typeof choice !== "number" ||
                  !Number.isFinite(choice) ||
                  choice <= 0 ||
                  !spanOk ||
                  (leaf === "minorUnit" && !splitOk)
                )
                  issues.add(`${path}.${leaf}`);
              } else if (leaf === "displayUnit") {
                if (
                  typeof choice !== "string" ||
                  !CHART_AXIS_DISPLAY_UNITS.includes(choice as ChartAxisDisplayUnit) ||
                  (context.percentStacked && choice !== "none")
                )
                  issues.add(`${path}.${leaf}`);
              } else if (leaf === "numberFormat") {
                if (nativeValueAxisNumberCode(choice) === undefined || axis.linkedToSource === true)
                  issues.add(`${path}.${leaf}`);
              } else issues.add(`${path}.${leaf}`);
            }
          } catch {
            issues.add(path);
          }
        } else issues.add(path);
      } else if (key === "palette") {
        try {
          if (
            !Array.isArray(value) ||
            !value.length ||
            value.length > 16 ||
            Object.getPrototypeOf(value) !== Array.prototype
          )
            throw new Error("Invalid palette.");
          for (const index of Array.from({ length: value.length }, (_, i) => i))
            if (nativeChartRgb(own(value, String(index))) === undefined)
              throw new Error("Invalid palette color.");
          if (Reflect.ownKeys(value).length !== value.length + 1)
            throw new Error("Invalid palette fields.");
        } catch {
          issues.add(path);
        }
      } else if (key === "percentStacked") {
        if (value !== true || !context.stacked || !stackedCapableTypes.has(context.type))
          issues.add(path);
      } else if (key === "lineMarkers") {
        if (typeof value !== "boolean" || context.type !== "line") issues.add(path);
      } else if (key === "scatterStyle") {
        if (
          typeof value !== "string" ||
          !["marker", "smoothMarker", "smooth", "lineMarker", "line"].includes(value) ||
          context.type !== "scatter"
        )
          issues.add(path);
      } else if (key === "pieStyle") {
        if (
          typeof value !== "string" ||
          !["threeD", "pieOfPie", "barOfPie"].includes(value) ||
          context.type !== "pie"
        )
          issues.add(path);
      } else if (key === "pieLabels") {
        if (
          typeof value !== "string" ||
          !["percent", "categoryPercent"].includes(value) ||
          (context.type !== "pie" && context.type !== "doughnut") ||
          !context.labels
        )
          issues.add(path);
      } else if (key === "pieExploded") {
        if (value !== true || (context.type !== "pie" && context.type !== "doughnut"))
          issues.add(path);
      } else if (key === "doughnutHole") {
        if (
          typeof value !== "number" ||
          !Number.isSafeInteger(value) ||
          value < 10 ||
          value > 90 ||
          context.type !== "doughnut"
        )
          issues.add(path);
      } else issues.add(path);
    }
  }
  return [...issues];
}

/** Complete descriptor-safe capability gate for all natively encodable ordinary charts. */
export function unsupportedNativeChartIssues(chart: SheetChart): readonly string[] {
  const issues = new Set<string>();
  try {
    if (!chart || (typeof chart !== "object" && typeof chart !== "function")) return ["chart"];
    if ("pivotTableId" in chart) issues.add("pivotTableId");
    if ("dataCache" in chart) issues.add("dataCache");
    const type = own(chart, "type");
    if (typeof type !== "string" || !supportedChartTypes.has(type)) {
      issues.add("type");
      return [...issues];
    }
    const stacked = own(chart, "stacked");
    if (typeof stacked !== "boolean" || (stacked && !stackedCapableTypes.has(type)))
      issues.add("stacked");
    if ("seriesFilter" in chart) {
      try {
        readSeriesFilterIds(chart, type);
      } catch {
        issues.add("seriesFilter");
      }
    }
    if ("source" in chart) {
      try {
        resolveChartStyleContext(chart);
      } catch {
        if (
          !issues.has("pivotTableId") &&
          !issues.has("dataCache") &&
          !issues.has("seriesFilter")
        ) {
          issues.add("source");
        }
      }
    } else if (!issues.has("seriesFilter")) {
      try {
        resolveChartStyleContext(chart);
      } catch {
        if (!issues.has("pivotTableId") && !issues.has("dataCache")) {
          if ("rectangleSeries" in chart) {
            try {
              if (!sourceCapableTypes.has(type)) {
                throw new Error("Rectangle series unsupported on chart type.");
              }
              const range = validCellRange(own(chart, "range"), false);
              normalizeChartRectangleSeries(own(chart, "rectangleSeries"), range);
            } catch {
              issues.add("rectangleSeries");
            }
          }
          if (!issues.has("rectangleSeries")) issues.add("range");
        }
      }
    }
    for (const issue of unsupportedNativeChartElements(chart)) issues.add(issue);
    for (const issue of unsupportedNativeChartStyles(chart)) issues.add(issue);
  } catch {
    issues.add("chart");
  }
  return [...issues];
}

export function isSupportedNativeChart(chart: SheetChart): boolean {
  try {
    return unsupportedNativeChartIssues(chart).length === 0;
  } catch {
    return false;
  }
}
