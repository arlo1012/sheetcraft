import type { ChartElementSettings, SheetChart } from "@sheetcraft/core/sheet-charts";
import { only, single } from "./chart-package-parts.js";
import { attr, nodes, type XmlNode } from "./pivot-xml.js";
import type { CompatibilityReportBuilder } from "./report.js";
import {
  nativeLegendPositions as legendPositions,
  nativeLabelPositions as labelPositions,
  unsupportedNativeChartElements,
} from "./native-chart-element-capabilities.js";

/** Called by the workbook preflight before any image/resource access. */
export function reportUnsupportedNativeChartElements(
  chart: SheetChart,
  chartLocation: string,
  report: CompatibilityReportBuilder,
): void {
  for (const field of unsupportedNativeChartElements(chart))
    report.add("feature-omitted", "block", `${chartLocation}.${field}`);
}

/** Ordinary-chart native values. PivotChart placement stays on its existing path. */
export function nativeChartElementValues(chart: SheetChart) {
  const issues = unsupportedNativeChartElements(chart);
  if (issues.length)
    throw new RangeError(`Unsupported native chart settings: ${issues.join(", ")}`);
  const elements = chart.elements;
  const hasComboColumns =
    chart.type === "combo" &&
    (() => {
      const lineIds = new Set(
        (chart.format?.series ?? [])
          .filter((entry) => entry.drawType === "line")
          .map((entry) => entry.id),
      );
      const hiddenIds = new Set(chart.seriesFilter?.hiddenSeriesIds ?? []);
      if (chart.source)
        return chart.source.series.some(
          (entry) => !hiddenIds.has(entry.id) && !lineIds.has(entry.id),
        );
      const range = chart.range;
      if (!range) return false;
      const by = chart.seriesBy;
      const header = by === "rows" ? chart.headerRow : chart.headerColumn;
      const axis = by === "rows" ? "row" : "column";
      const first = range.start[axis] + Number(header);
      const last = range.end[axis];
      const byIndex = new Map(
        (chart.rectangleSeries?.[by] ?? []).map((entry) => [entry.index, entry.id]),
      );
      for (let i = first; i <= last; i++) {
        const id = byIndex.get(i);
        if (id !== undefined && hiddenIds.has(id)) continue;
        if (id === undefined || !lineIds.has(id)) return true;
      }
      return false;
    })();
  const cartesian = ["column", "bar", "line", "area", "combo"].includes(chart.type);
  const labelPosition =
    chart.labels && (chart.type === "column" || chart.type === "bar" || hasComboColumns)
      ? labelPositions[elements?.labelPosition ?? "center"]
      : undefined;
  return {
    titleOverlay: elements?.titlePosition === "overlay",
    legendPosition: legendPositions[elements?.legendPosition ?? "bottom"],
    legendOverlay: elements?.legendOverlay ?? false,
    labelPosition,
    labelContent: chart.labels && cartesian ? (elements?.labelContent ?? "value") : undefined,
    labelScope: chart.labels && cartesian ? (elements?.labelScope ?? "all") : undefined,
  };
}

function leaf(node: XmlNode, name: string, allowed: readonly string[], fallback?: string): string {
  if (node[name] === undefined) {
    if (fallback === undefined) throw new Error(`Missing native chart ${name}.`);
    return fallback;
  }
  const value = single(node, name);
  if (
    Object.keys(value).some(
      (key) => key !== "@_val" && key !== "#text" && !key.startsWith("@_xmlns"),
    ) ||
    (value["#text"] !== undefined && String(value["#text"]).trim() !== "") ||
    !allowed.includes(attr(value, "val"))
  )
    throw new Error(`Unsupported native chart ${name}.`);
  return attr(value, "val");
}
function booleanLeaf(node: XmlNode, name: string, fallback: boolean): boolean {
  return ["1", "true"].includes(
    leaf(node, name, ["0", "1", "false", "true"], fallback ? "1" : "0"),
  );
}

function emptyLayout(node: XmlNode): void {
  if (node.layout === undefined || (typeof node.layout === "string" && node.layout.trim() === ""))
    return;
  const layout = single(node, "layout");
  if (
    Object.keys(layout).some((key) => key !== "#text" && !key.startsWith("@_xmlns")) ||
    (layout["#text"] !== undefined && String(layout["#text"]).trim() !== "")
  )
    throw new Error("Custom native element layouts are outside this slice.");
}

/** Empty c15 layout/leaderLines are not permission to discard dormant formatting. */
function emptyElement(parent: XmlNode, name: string): void {
  const value = parent[name];
  if (typeof value === "string" && value.trim() === "") return;
  const node = single(parent, name);
  if (
    Object.keys(node).some((key) => key !== "#text" && !key.startsWith("@_xmlns")) ||
    (node["#text"] !== undefined && String(node["#text"]).trim() !== "")
  )
    throw new Error("Nonempty dormant label extension.");
}
function attributes(node: XmlNode, expected: Readonly<Record<string, string>>): void {
  only(node, []);
  if (
    Object.keys(node).some(
      (key) =>
        key !== "#text" &&
        !key.startsWith("@_xmlns") &&
        (!key.startsWith("@_") || !Object.hasOwn(expected, key.slice(2))),
    ) ||
    (node["#text"] !== undefined && String(node["#text"]).trim() !== "") ||
    Object.entries(expected).some(([key, value]) => attr(node, key) !== value)
  )
    throw new Error("Unsupported native label attributes.");
}
export type NativeChartPlotFamily = {
  drawType: "column" | "bar" | "line" | "area" | "pie" | "doughnut" | "scatter" | "radar";
  node: XmlNode;
};

export type NativeChartElementReadOptions = {
  families?: readonly NativeChartPlotFamily[];
  orderedSeries?: readonly { drawType: NativeChartPlotFamily["drawType"]; node: XmlNode }[];
  categoryCount?: number;
};

function readFamilyDataLabelsFlag(
  family: XmlNode,
  flag: "showVal" | "showPercent" | "showCatName" | "showSerName",
): boolean {
  if (family.dLbls === undefined) return false;
  return booleanLeaf(single(family, "dLbls"), flag, false);
}

/** Determine active labels state (including pie percent formats and lastSeries overrides). */
export function readNativeChartLabelState(
  families: readonly NativeChartPlotFamily[],
  orderedSeries: readonly { drawType: NativeChartPlotFamily["drawType"]; node: XmlNode }[],
  type: SheetChart["type"],
): {
  labels: boolean;
  pieLabels?: "percent" | "categoryPercent";
  lastSeries: boolean;
} {
  if (type === "pie" || type === "doughnut") {
    const family = families[0]!.node;
    if (family.dLbls === undefined) return { labels: false, lastSeries: false };
    const labelsNode = single(family, "dLbls");
    only(labelsNode, [
      "delete",
      "dLblPos",
      "showLegendKey",
      "showVal",
      "showCatName",
      "showSerName",
      "showPercent",
      "showBubbleSize",
      "separator",
      "showLeaderLines",
      "spPr",
      "txPr",
    ]);
    for (const flag of ["showLegendKey", "showSerName", "showBubbleSize"])
      if (booleanLeaf(labelsNode, flag, false)) throw new Error("Unsupported pie label content.");
    if (labelsNode.showLeaderLines !== undefined)
      leaf(labelsNode, "showLeaderLines", ["0", "1", "false", "true"]);
    const showVal = booleanLeaf(labelsNode, "showVal", false);
    const showPercent = booleanLeaf(labelsNode, "showPercent", false);
    const showCatName = booleanLeaf(labelsNode, "showCatName", false);
    if (booleanLeaf(labelsNode, "delete", false) && (showVal || showPercent || showCatName))
      throw new Error("Conflicting pie label visibility.");
    if (showVal && !showPercent && !showCatName) return { labels: true, lastSeries: false };
    if (!showVal && showPercent && !showCatName)
      return { labels: true, pieLabels: "percent", lastSeries: false };
    if (!showVal && showPercent && showCatName)
      return { labels: true, pieLabels: "categoryPercent", lastSeries: false };
    if (!showVal && !showPercent && !showCatName) return { labels: false, lastSeries: false };
    throw new Error("Unsupported pie data-label combination.");
  }
  const familyFlags = families.map((entry) => readFamilyDataLabelsFlag(entry.node, "showVal"));
  if (familyFlags.some((flag) => flag !== familyFlags[0]))
    throw new Error("Conflicting multi-plot data-label visibility.");
  const familyVisible = familyFlags[0] ?? false;
  if (familyVisible) return { labels: true, lastSeries: false };
  const last = orderedSeries.at(-1);
  if (
    orderedSeries.length > 0 &&
    ["column", "bar", "line", "area", "combo"].includes(type) &&
    last?.node.dLbls !== undefined &&
    last.node.extLst === undefined &&
    single(last.node, "dLbls").extLst === undefined &&
    booleanLeaf(single(last.node, "dLbls"), "showVal", false) &&
    orderedSeries
      .slice(0, -1)
      .every(
        (entry) =>
          entry.node.dLbls !== undefined &&
          single(entry.node, "dLbls").extLst === undefined &&
          booleanLeaf(single(entry.node, "dLbls"), "delete", false),
      )
  )
    return { labels: true, lastSeries: true };
  return { labels: false, lastSeries: false };
}

function readSeriesSeparator(labelsNode: XmlNode, expected: boolean): void {
  if (labelsNode.separator === undefined) return;
  if (!expected || labelsNode.separator !== ", ")
    throw new Error("Unsupported native label separator.");
}

function readPointDeletes(
  labelsNode: XmlNode,
  visible: boolean,
  categoryCount: number | undefined,
): boolean {
  if (labelsNode.dLbl === undefined) return false;
  if (!visible || categoryCount === undefined || categoryCount < 1)
    throw new Error("Unsupported point label overrides.");
  const entries = nodes(labelsNode.dLbl);
  const expectedIndices = categoryCount === 1 ? 1 : categoryCount - 1;
  if (entries.length !== expectedIndices) throw new Error("Unsupported partial point labels.");
  const seen = new Set<number>();
  for (const entry of entries) {
    only(entry, ["idx", "delete"]);
    if (
      Object.keys(entry).some((key) => key.startsWith("@_") && !key.startsWith("@_xmlns")) ||
      (entry["#text"] !== undefined && String(entry["#text"]).trim() !== "")
    )
      throw new Error("Unsupported point label attributes.");
    const idxAttr = attr(single(entry, "idx"), "val");
    if (!/^\d+$/.test(idxAttr)) throw new Error("Invalid point label index.");
    const index = Number(idxAttr);
    if (!Number.isSafeInteger(index) || index >= categoryCount || seen.has(index))
      throw new Error("Duplicate or out-of-range point label index.");
    const deleted = booleanLeaf(entry, "delete", false);
    if (categoryCount === 1 ? deleted : !deleted)
      throw new Error("Unsupported point label visibility.");
    seen.add(index);
  }
  for (let i = 0; i < (categoryCount === 1 ? 1 : categoryCount - 1); i++)
    if (!seen.has(i)) throw new Error("Non-contiguous point label deletes.");
  return true;
}

function readUniformSeriesLabelPosition(
  family: XmlNode,
  type: SheetChart["type"],
  visible: boolean,
  orderedSeries: readonly { drawType: NativeChartPlotFamily["drawType"]; node: XmlNode }[],
  lastSeriesScope: boolean,
): { position?: string; seriesName?: boolean } {
  if (lastSeriesScope) {
    for (const item of orderedSeries.slice(0, -1)) {
      const labels = single(item.node, "dLbls");
      only(labels, ["delete"]);
      if (!booleanLeaf(labels, "delete", false)) throw new Error("Unsupported lastSeries labels.");
    }
    const last = orderedSeries.at(-1)!;
    const labels = single(last.node, "dLbls");
    only(labels, [
      "dLblPos",
      "showLegendKey",
      "showVal",
      "showCatName",
      "showSerName",
      "showPercent",
      "showBubbleSize",
      "separator",
      "showLeaderLines",
    ]);
    for (const flag of [
      "showLegendKey",
      "showCatName",
      "showPercent",
      "showBubbleSize",
      "showLeaderLines",
    ])
      if (booleanLeaf(labels, flag, false)) throw new Error("Unsupported lastSeries label flags.");
    leaf(labels, "showVal", ["1"]);
    const serName = booleanLeaf(labels, "showSerName", false);
    readSeriesSeparator(labels, serName);
    let position: string | undefined;
    if (labels.dLblPos !== undefined) {
      if (last.drawType !== "column" && last.drawType !== "bar")
        throw new Error("Line series cannot carry bar label positions.");
      position = leaf(labels, "dLblPos", Object.values(labelPositions));
    }
    return {
      ...(position !== undefined ? { position } : {}),
      ...(serName ? { seriesName: true } : {}),
    };
  }
  const active: string[] = [];
  for (const entry of orderedSeries) {
    const item = entry.node;
    if (item.dLbls === undefined) continue;
    const labels = single(item, "dLbls");
    if (labels.delete !== undefined) {
      only(labels, ["delete"]);
      if (!booleanLeaf(labels, "delete", false) || visible)
        throw new Error("Unsupported series labels.");
      continue;
    }
    if (entry.drawType === "line" || !visible) throw new Error("Unsupported active series labels.");
    only(labels, [
      "numFmt",
      "spPr",
      "txPr",
      "dLblPos",
      "showLegendKey",
      "showVal",
      "showCatName",
      "showSerName",
      "showPercent",
      "showBubbleSize",
      "showLeaderLines",
      "extLst",
    ]);
    if (
      Object.keys(labels).some((key) => key.startsWith("@_") && !key.startsWith("@_xmlns")) ||
      (labels["#text"] !== undefined && String(labels["#text"]).trim() !== "")
    )
      throw new Error("Unsupported series label attributes.");
    for (const style of ["spPr", "txPr"]) if (labels[style] !== undefined) single(labels, style);
    attributes(single(labels, "numFmt"), { formatCode: "General", sourceLinked: "1" });
    leaf(labels, "showVal", ["1"]);
    for (const flag of [
      "showLegendKey",
      "showCatName",
      "showSerName",
      "showPercent",
      "showBubbleSize",
      "showLeaderLines",
    ])
      leaf(labels, flag, ["0"]);
    const extensions = single(labels, "extLst");
    only(extensions, ["ext"]);
    if (extensions["#text"] !== undefined && String(extensions["#text"]).trim() !== "")
      throw new Error("Unsupported native label extension text.");
    const extension = single(extensions, "ext");
    only(extension, ["layout", "showLeaderLines", "leaderLines"]);
    if (
      attr(extension, "uri") !== "{CE6537A1-D6FC-4f65-9D91-7224C49458BB}" ||
      Object.keys(extension).some(
        (key) => key.startsWith("@_") && !key.startsWith("@_xmlns") && key !== "@_uri",
      )
    )
      throw new Error("Unsupported native label extension.");
    if (Object.keys(extensions).some((key) => key.startsWith("@_") && !key.startsWith("@_xmlns")))
      throw new Error("Unsupported native label extension list.");
    emptyElement(extension, "layout");
    emptyElement(extension, "leaderLines");
    leaf(extension, "showLeaderLines", ["0"]);
    active.push(leaf(labels, "dLblPos", Object.values(labelPositions)));
  }
  if (!active.length) return {};
  if (
    type === "combo" ||
    active.length !== orderedSeries.length ||
    active.some((position) => position !== active[0])
  )
    throw new Error("Series labels do not share one representable position.");
  const familyLabels = single(family, "dLbls");
  if (
    familyLabels.dLblPos !== undefined &&
    leaf(familyLabels, "dLblPos", Object.values(labelPositions)) !== active[0]
  )
    throw new Error("Conflicting family and series label positions.");
  return { position: active[0] };
}

/**
 * Recover native active values; unrepresentable dormant choices are rejected.
 * Defaults remain sparse; no private marker or raster fallback is required.
 * Typography remains a separately reported native-style limitation.
 */
export function readNativeChartElements(
  native: XmlNode,
  family: XmlNode,
  type: SheetChart["type"],
  titleText: string,
  options?: NativeChartElementReadOptions,
): ChartElementSettings | undefined {
  const result: ChartElementSettings = {};
  const defaultDrawType: NativeChartPlotFamily["drawType"] =
    type === "bar" || type === "column"
      ? type
      : type === "line" ||
          type === "area" ||
          type === "pie" ||
          type === "doughnut" ||
          type === "scatter" ||
          type === "radar"
        ? type
        : "column";
  const families = options?.families ?? [{ drawType: defaultDrawType, node: family }];
  const orderedSeries =
    options?.orderedSeries ??
    nodes(family.ser).map((node) => ({ drawType: defaultDrawType, node }));
  if (native.title !== undefined) {
    const title = single(native, "title");
    only(title, ["tx", "layout", "overlay", "spPr", "txPr"]);
    emptyLayout(title);
    if (booleanLeaf(native, "autoTitleDeleted", false))
      throw new Error("Conflicting native chart title visibility.");
    if (booleanLeaf(title, "overlay", false)) {
      if (!titleText) throw new Error("Unrepresentable implicit overlay title.");
      result.titlePosition = "overlay";
    }
  } else {
    // An absent title with empty Core text needs no sparse presence marker.
    booleanLeaf(native, "autoTitleDeleted", false);
  }
  if (native.legend !== undefined) {
    const legend = single(native, "legend");
    only(legend, ["legendPos", "legendEntry", "layout", "overlay", "spPr", "txPr"]);
    // WPS repeats the whole legend typography per entry. This is not permission
    // for per-entry overrides, deleted entries, invalid indices or local rich text.
    const indices = new Set<number>();
    const entries =
      legend.legendEntry === undefined
        ? []
        : Array.isArray(legend.legendEntry)
          ? legend.legendEntry
          : [legend.legendEntry];
    if (entries.length !== nodes(legend.legendEntry).length)
      throw new Error("Malformed legend entry.");
    for (const entry of nodes(legend.legendEntry)) {
      only(entry, ["idx", "txPr"]);
      if (
        Object.keys(entry).some((key) => key.startsWith("@_") && !key.startsWith("@_xmlns")) ||
        (entry["#text"] !== undefined && String(entry["#text"]).trim())
      )
        throw new Error("Unsupported legend-entry attributes.");
      const idx = single(entry, "idx");
      const value = attr(idx, "val"),
        index = Number(value);
      attributes(idx, { val: value });
      if (
        !/^\d+$/.test(value) ||
        !Number.isSafeInteger(index) ||
        index >= orderedSeries.length ||
        indices.has(index)
      )
        throw new Error("Invalid or duplicate legend-entry index.");
      indices.add(index);
      if (JSON.stringify(single(entry, "txPr")) !== JSON.stringify(single(legend, "txPr")))
        throw new Error("Per-entry legend text is outside the uniform-style slice.");
    }
    if (legend.legendEntry !== undefined && !nodes(legend.legendEntry).length)
      throw new Error("Malformed legend entry.");
    emptyLayout(legend);
    const position = leaf(legend, "legendPos", Object.values(legendPositions));
    if (position !== "b")
      result.legendPosition = Object.entries(legendPositions).find(
        ([, value]) => value === position,
      )![0] as ChartElementSettings["legendPosition"];
    if (booleanLeaf(legend, "overlay", false)) result.legendOverlay = true;
  }
  const labelState = readNativeChartLabelState(families, orderedSeries, type);
  if (type === "pie" || type === "doughnut") {
    return Object.keys(result).length ? result : undefined;
  }
  if (type === "scatter" || type === "radar") {
    if (family.dLbls !== undefined) {
      const labels = single(family, "dLbls");
      only(labels, [
        "delete",
        "showLegendKey",
        "showVal",
        "showCatName",
        "showSerName",
        "showPercent",
        "showBubbleSize",
        "spPr",
        "txPr",
      ]);
      const visible = booleanLeaf(labels, "showVal", false);
      for (const flag of [
        "showLegendKey",
        "showCatName",
        "showSerName",
        "showPercent",
        "showBubbleSize",
      ])
        if (booleanLeaf(labels, flag, false)) throw new Error("Unsupported native label content.");
      if (booleanLeaf(labels, "delete", false) && visible)
        throw new Error("Conflicting native chart data-label visibility.");
    }
    for (const entry of orderedSeries)
      if (entry.node.dLbls !== undefined) throw new Error("Unsupported series data labels.");
    return Object.keys(result).length ? result : undefined;
  }
  let familyPosition: string | undefined;
  let familySerName = false;
  let familyLastCategory = false;
  const familyVisible = labelState.labels && !labelState.lastSeries;
  const familyHasBars = families.some(
    (entry) => entry.drawType === "column" || entry.drawType === "bar",
  );
  for (const [familyIndex, entry] of families.entries()) {
    if (entry.node.dLbls === undefined) continue;
    const labels = single(entry.node, "dLbls");
    only(labels, [
      "dLbl",
      "delete",
      "dLblPos",
      "showLegendKey",
      "showVal",
      "showCatName",
      "showSerName",
      "showPercent",
      "showBubbleSize",
      "separator",
      "spPr",
      "txPr",
    ]);
    const visible = booleanLeaf(labels, "showVal", false);
    const serName = booleanLeaf(labels, "showSerName", false);
    if (serName && !visible) throw new Error("Unsupported label content without values.");
    readSeriesSeparator(labels, serName);
    for (const flag of ["showLegendKey", "showCatName", "showPercent", "showBubbleSize"])
      if (booleanLeaf(labels, flag, false)) throw new Error("Unsupported native label content.");
    if (booleanLeaf(labels, "delete", false) && visible)
      throw new Error("Conflicting native chart data-label visibility.");
    const lastCat = readPointDeletes(labels, visible, options?.categoryCount);
    if (familyIndex === 0) {
      familySerName = serName;
      familyLastCategory = lastCat;
    } else if (serName !== familySerName || lastCat !== familyLastCategory) {
      throw new Error("Conflicting multi-plot data-label options.");
    }
    if (labels.dLblPos !== undefined) {
      if ((entry.drawType !== "column" && entry.drawType !== "bar") || !visible)
        throw new Error("Inactive or line data-label positions are outside this slice.");
      const position = leaf(labels, "dLblPos", Object.values(labelPositions));
      if (familyPosition === undefined) familyPosition = position;
      else if (familyPosition !== position)
        throw new Error("Conflicting multi-plot bar label positions.");
    }
  }
  const seriesOverride = readUniformSeriesLabelPosition(
    family,
    type,
    familyVisible,
    orderedSeries,
    labelState.lastSeries,
  );
  if (labelState.lastSeries) {
    if (familyLastCategory)
      throw new Error("Conflicting lastCategory and lastSeries label scopes.");
    result.labelScope = "lastSeries";
    if (seriesOverride.seriesName) result.labelContent = "seriesAndValue";
  } else {
    if (familySerName) result.labelContent = "seriesAndValue";
    if (familyLastCategory) result.labelScope = "lastCategory";
  }
  const resolvedPos = labelState.lastSeries
    ? seriesOverride.position
    : (seriesOverride.position ?? (familyHasBars ? familyPosition : undefined));
  if (resolvedPos !== undefined && resolvedPos !== "ctr")
    result.labelPosition = Object.entries(labelPositions).find(
      ([, value]) => value === resolvedPos,
    )![0] as ChartElementSettings["labelPosition"];
  return Object.keys(result).length ? result : undefined;
}
