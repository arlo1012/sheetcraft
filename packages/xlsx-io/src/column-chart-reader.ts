import { readNativeChartStyles, type NativeChartSeriesStyleMeta } from "./native-chart-styles.js";
import { normalizeSheetChart, type SheetChart } from "@sheetcraft/core/sheet-charts";
import type {
  ChartPresentationSettings,
  PieStyle,
  ScatterStyle,
} from "@sheetcraft/core/chart-presentation";
import {
  createChartSourceHiddenRowTest,
  type ChartSourceSeries,
} from "@sheetcraft/core/chart-source";
import { normalizeSheetDrawing, type SheetChartDrawing } from "@sheetcraft/core/sheet-drawings";
import {
  createWorkbookEvaluator,
  getCellContent,
  type CellRange,
  type Sheet,
  type Workbook,
} from "@sheetcraft/core/workbook";
import {
  chartBoolean,
  chartReferenceRange,
  chartSheetReferenceRange,
  readChartCache,
  readChartLiteralCache,
  readChartTitle,
} from "./chart-cache-reader.js";
import { only, single, type NativeChartPart } from "./chart-package-parts.js";
import {
  readNativeChartElements,
  readNativeChartLabelState,
  type NativeChartPlotFamily,
} from "./native-chart-elements.js";
import { readNativeChartGeometry } from "./drawing-geometry.js";
import { ordinaryColumnChartSource } from "./column-charts.js";
import { attr, child, nodes, type XmlNode } from "./pivot-xml.js";
import type { CompatibilityReportBuilder } from "./report.js";

function sameRange(a: CellRange, b: CellRange): boolean {
  return (
    a.start.row === b.start.row &&
    a.start.column === b.start.column &&
    a.end.row === b.end.row &&
    a.end.column === b.end.column
  );
}
function textCacheMatches(reference: XmlNode, expected: readonly string[]): boolean {
  // WPS omits category cache points for actual blank cells. Their positions
  // remain meaningful; only an independently verified empty source label may
  // match a missing point. Linked PivotChart's stricter cache reader is unchanged.
  const cache = readChartCache(reference, false, true);
  return (
    cache.length === expected.length &&
    cache.every(
      (value, index) => value === expected[index] || (value === null && expected[index] === ""),
    )
  );
}

function rectangularCategoryCacheMatches(
  series: XmlNode,
  sheet: Sheet,
  range: CellRange,
  categories: readonly string[],
): boolean {
  const cat = single(series, "cat");
  // With no visible rows WPS uses a numeric placeholder for the text range.
  const kind = categories.length ? "strRef" : "numRef";
  only(cat, [kind]);
  const reference = single(cat, kind);
  if (!sameRange(chartReferenceRange(reference, sheet.name), range)) return false;
  if (categories.length) return textCacheMatches(reference, categories);
  only(reference, ["f", "numCache"]);
  const cache = single(reference, "numCache");
  only(cache, ["ptCount"]);
  const count = single(cache, "ptCount");
  return (
    attr(count, "val") === "0" &&
    Object.keys(count).every((key) => key === "@_val" || key.startsWith("@_xmlns"))
  );
}

function numericCacheMatches(
  reference: XmlNode,
  expected: readonly (number | null)[],
  span: CellRange,
  sheet: Sheet,
  labels: boolean,
  allowTextZero: boolean,
  pointRows?: readonly number[],
): { matches: boolean; normalized: boolean } {
  const cache = readChartCache(reference, true);
  let normalized = false;
  const matches =
    cache.length === expected.length &&
    cache.every((value, index) => {
      if (value === expected[index]) return true;
      if (!allowTextZero || labels || expected[index] !== null || value !== 0) return false;
      // Observed WPS saves ordinary nonnumeric text as 0 in numCache. Recover
      // Core's missing point from the literal worksheet source, with a warning.
      // WPS also retains an exact empty literal string's source identity while
      // caching it as zero. That is distinguishable from a genuinely blank cell.
      // Never normalize real numbers, blanks, whitespace-only text, booleans,
      // errors, numeric-looking strings, formulas or value-labelled zeros.
      const cell = getCellContent(sheet, {
        row:
          pointRows?.[index] ??
          span.start.row + (span.start.column === span.end.column ? index : 0),
        column: span.start.column + (span.start.row === span.end.row ? index : 0),
      });
      if (
        cell?.kind === "literal" &&
        typeof cell.value === "string" &&
        (cell.value === "" || (cell.value.trim() !== "" && !Number.isFinite(Number(cell.value))))
      ) {
        normalized = true;
        return true;
      }
      return false;
    });
  return { matches, normalized };
}

function readScatterValueCache(node: XmlNode): Array<string | number | null> {
  if (node.numLit !== undefined) {
    only(node, ["numLit"]);
    return readChartLiteralCache(single(node, "numLit"), true);
  }
  return readChartCache(single(node, "numRef"), true);
}

function recoverScatterSource(
  workbook: Workbook,
  sheet: Sheet,
  series: readonly XmlNode[],
  base: Omit<SheetChart, "range" | "headerRow" | "headerColumn" | "seriesBy">,
): { chart: SheetChart; normalized: boolean } {
  const firstX = single(series[0]!, "xVal");
  const hasPhysicalX = firstX.numRef !== undefined;
  const xRanges = hasPhysicalX
    ? series.map((item) => {
        const xVal = single(item, "xVal");
        only(xVal, ["numRef"]);
        return chartReferenceRange(single(xVal, "numRef"), sheet.name);
      })
    : undefined;
  if (xRanges && xRanges.some((r) => !sameRange(r, xRanges[0]!)))
    throw new Error("Scatter series must share one X value range.");
  const xLiteralValues = !hasPhysicalX ? readScatterValueCache(firstX) : undefined;
  if (xLiteralValues && (!xLiteralValues.length || xLiteralValues.some((v, idx) => v !== idx + 1)))
    throw new Error("Unsupported literal X scatter coordinates.");
  if (!hasPhysicalX && series.length !== 1)
    throw new Error("Multi-series scatter requires a physical X value range.");
  const yRanges = series.map((item) => {
    const yVal = single(item, "yVal");
    only(yVal, ["numRef"]);
    return chartReferenceRange(single(yVal, "numRef"), sheet.name);
  });
  const allBands = hasPhysicalX ? [xRanges![0]!, ...yRanges] : yRanges;
  const block = {
    start: {
      row: Math.min(...allBands.map((span) => span.start.row)),
      column: Math.min(...allBands.map((span) => span.start.column)),
    },
    end: {
      row: Math.max(...allBands.map((span) => span.end.row)),
      column: Math.max(...allBands.map((span) => span.end.column)),
    },
  };
  const candidates: Array<{ chart: SheetChart; normalized: boolean }> = [];
  for (const seriesBy of ["columns", "rows"] as const)
    for (const headerRow of [true, false])
      for (const headerColumn of [true, false]) {
        if ((seriesBy === "columns" && headerColumn) || (seriesBy === "rows" && headerRow))
          continue;
        try {
          const chart = normalizeSheetChart({
            ...base,
            seriesBy,
            headerRow,
            headerColumn,
            range: {
              start: {
                row: block.start.row - Number(headerRow),
                column: block.start.column - Number(headerColumn),
              },
              end: block.end,
            },
          });
          const source = ordinaryColumnChartSource(workbook, sheet, chart);
          if (!source) continue;
          if (hasPhysicalX) {
            if (source.valueRanges.length !== 1 + series.length) continue;
            if (!sameRange(xRanges![0]!, source.valueRanges[0]!)) continue;
            const xCheck = numericCacheMatches(
              single(firstX, "numRef"),
              source.data.series[0]!.values,
              source.valueRanges[0]!,
              sheet,
              false,
              false,
            );
            if (!xCheck.matches) continue;
          } else if (source.valueRanges.length !== 1) continue;
          let matches = true;
          for (const [index, item] of series.entries()) {
            const valOffset = hasPhysicalX ? 1 + index : 0;
            const yRef = single(single(item, "yVal"), "numRef");
            if (!sameRange(yRanges[index]!, source.valueRanges[valOffset]!)) {
              matches = false;
              break;
            }
            const yCheck = numericCacheMatches(
              yRef,
              source.data.series[1 + index]!.values,
              source.valueRanges[valOffset]!,
              sheet,
              chart.labels,
              false,
            );
            if (!yCheck.matches) {
              matches = false;
              break;
            }
            only(single(item, "tx"), ["strRef"]);
            const title = single(single(item, "tx"), "strRef");
            const nameRange = source.nameRanges[valOffset]!;
            const currentName = source.names[1 + index]!;
            const legacyName = String(index + 1);
            const cachedName = nameRange
              ? currentName
              : title.f === JSON.stringify(currentName)
                ? currentName
                : title.f === JSON.stringify(legacyName)
                  ? legacyName
                  : undefined;
            if (
              (nameRange && !sameRange(chartReferenceRange(title, sheet.name), nameRange)) ||
              cachedName === undefined ||
              !textCacheMatches(title, [cachedName])
            ) {
              matches = false;
              break;
            }
          }
          if (matches) candidates.push({ chart, normalized: false });
        } catch {
          /* ignore non-matching orientation/headers */
        }
      }
  if (candidates.length !== 1) throw new Error("Missing or ambiguous scatter chart source.");
  return candidates[0]!;
}

function readVectorValuesFromSheet(
  sheet: Sheet,
  evaluator: ReturnType<typeof createWorkbookEvaluator>,
  range: CellRange,
  numeric: boolean,
): Array<string | number | null> {
  if (range.start.row !== range.end.row && range.start.column !== range.end.column)
    throw new Error("Chart vector range must be 1D.");
  const vertical = range.start.column === range.end.column;
  const count =
    Math.max(range.end.row - range.start.row, range.end.column - range.start.column) + 1;
  const out: Array<string | number | null> = [];
  for (let i = 0; i < count; i++) {
    const cell = {
      row: range.start.row + (vertical ? i : 0),
      column: range.start.column + (vertical ? 0 : i),
    };
    const v = evaluator.getComputedValue(cell);
    if (numeric) {
      if (typeof v === "number" && Number.isFinite(v)) out.push(v);
      else if (v === null && getCellContent(sheet, cell) === null) out.push(null);
      else throw new Error("Non-numeric value cell in explicit source.");
    } else {
      if (v === null) out.push("");
      else if (typeof v === "string" || (typeof v === "number" && Number.isFinite(v)))
        out.push(String(v));
      else throw new Error("Unsupported category value in explicit source.");
    }
  }
  return out;
}

function recoverExplicitSource(
  workbook: Workbook,
  sheet: Sheet,
  series: readonly XmlNode[],
  base: Omit<SheetChart, "range" | "headerRow" | "headerColumn" | "seriesBy">,
): { chart: SheetChart; normalized: boolean } {
  if (!["column", "bar", "line", "area", "radar", "combo"].includes(base.type))
    throw new Error("Chart type does not support explicit series sources.");
  const evaluator = createWorkbookEvaluator(workbook, sheet.id);
  const evalFor = (target: Sheet) =>
    target.id === sheet.id
      ? evaluator
      : evaluator.forSheet
        ? evaluator.forSheet(target.id)
        : createWorkbookEvaluator(workbook, target.id);

  const hasCat = series[0]!.cat !== undefined;
  if (series.some((item) => (item.cat !== undefined) !== hasCat))
    throw new Error("Inconsistent series categories.");
  let categories: { kind: "generated" } | { kind: "range"; sheetId: string; range: CellRange };
  let expectedCatStrings: string[] | undefined;
  let expectedLen: number | undefined;

  if (!hasCat) {
    categories = { kind: "generated" };
  } else {
    const catNode = single(series[0]!, "cat");
    only(catNode, ["strRef"]);
    const catRef = single(catNode, "strRef");
    const target = chartSheetReferenceRange(catRef, workbook);
    const catStrings = readVectorValuesFromSheet(
      target.sheet,
      evalFor(target.sheet),
      target.range,
      false,
    ) as string[];
    if (!textCacheMatches(catRef, catStrings)) throw new Error("Mismatched category cache.");
    for (const item of series.slice(1)) {
      const sibling = single(item, "cat");
      only(sibling, ["strRef"]);
      const siblingRef = single(sibling, "strRef");
      const siblingTarget = chartSheetReferenceRange(siblingRef, workbook);
      if (
        siblingTarget.sheet.id !== target.sheet.id ||
        !sameRange(siblingTarget.range, target.range) ||
        !textCacheMatches(siblingRef, catStrings)
      )
        throw new Error("Mismatched sibling category reference.");
    }
    categories = { kind: "range", sheetId: target.sheet.id, range: target.range };
    expectedCatStrings = catStrings;
    expectedLen = catStrings.length;
  }

  const explicitSeries: ChartSourceSeries[] = [];
  for (const [index, item] of series.entries()) {
    const tx = single(item, "tx");
    let nameEntry: ChartSourceSeries["name"];
    if (tx.v !== undefined) {
      only(tx, ["v"]);
      if (typeof tx.v !== "string") throw new Error("Invalid literal series name.");
      nameEntry = { kind: "literal", text: tx.v };
    } else {
      only(tx, ["strRef"]);
      const nameRef = single(tx, "strRef");
      const target = chartSheetReferenceRange(nameRef, workbook);
      if (
        target.range.start.row !== target.range.end.row ||
        target.range.start.column !== target.range.end.column
      )
        throw new Error("Series name must reference a single cell.");
      const cellVal = evalFor(target.sheet).getComputedValue(target.range.start);
      if (
        cellVal !== null &&
        typeof cellVal !== "string" &&
        !(typeof cellVal === "number" && Number.isFinite(cellVal))
      )
        throw new Error("Unsupported series name cell value.");
      const nameStr = cellVal === null ? "" : String(cellVal);
      if (!textCacheMatches(nameRef, [nameStr])) throw new Error("Mismatched series name cache.");
      nameEntry = { kind: "cell", sheetId: target.sheet.id, cell: target.range.start };
    }

    const valNode = single(item, "val");
    let valueEntry: ChartSourceSeries["values"];
    if (valNode.numLit !== undefined) {
      only(valNode, ["numLit"]);
      const raw = readChartLiteralCache(single(valNode, "numLit"), true);
      if (!raw.length || raw.some((v) => typeof v !== "number" || !Number.isFinite(v)))
        throw new Error("Invalid literal series numbers.");
      if (expectedLen === undefined) expectedLen = raw.length;
      else if (raw.length !== expectedLen) throw new Error("Mismatched literal series length.");
      valueEntry = { kind: "literal", values: raw as number[] };
    } else {
      only(valNode, ["numRef"]);
      const valRef = single(valNode, "numRef");
      const target = chartSheetReferenceRange(valRef, workbook);
      const liveNums = readVectorValuesFromSheet(
        target.sheet,
        evalFor(target.sheet),
        target.range,
        true,
      ) as Array<number | null>;
      if (expectedLen === undefined) expectedLen = liveNums.length;
      else if (liveNums.length !== expectedLen) throw new Error("Mismatched value series length.");
      const cachedNums = readChartCache(valRef, true);
      if (cachedNums.length !== liveNums.length || cachedNums.some((v, idx) => v !== liveNums[idx]))
        throw new Error("Mismatched value series cache.");
      valueEntry = { kind: "range", sheetId: target.sheet.id, range: target.range };
    }

    explicitSeries.push({
      id: `series-${index + 1}`,
      colorIndex: index,
      name: nameEntry,
      values: valueEntry,
    });
  }

  if (!explicitSeries.length || (expectedCatStrings && expectedCatStrings.length !== expectedLen))
    throw new Error("Empty or mismatched explicit chart source.");
  return {
    chart: normalizeSheetChart({
      ...base,
      range: null,
      seriesBy: "columns",
      headerRow: false,
      headerColumn: false,
      source: { kind: "series", categories, series: explicitSeries },
    }),
    normalized: false,
  };
}

function recoverSource(
  workbook: Workbook,
  sheet: Sheet,
  series: readonly XmlNode[],
  base: Omit<SheetChart, "range" | "headerRow" | "headerColumn" | "seriesBy">,
  categoryCount: number | undefined,
): { chart: SheetChart; normalized: boolean } {
  let isRowHidden: ReturnType<typeof createChartSourceHiddenRowTest> | undefined;
  const values = series.map((item) => {
    only(single(item, "val"), ["numRef"]);
    return chartReferenceRange(single(single(item, "val"), "numRef"), sheet.name);
  });
  const block = {
    start: {
      row: Math.min(...values.map((span) => span.start.row)),
      column: Math.min(...values.map((span) => span.start.column)),
    },
    end: {
      row: Math.max(...values.map((span) => span.end.row)),
      column: Math.max(...values.map((span) => span.end.column)),
    },
  };
  const candidates: Array<{ chart: SheetChart; normalized: boolean }> = [];
  for (const seriesBy of ["columns", "rows"] as const)
    for (const headerRow of [true, false])
      for (const headerColumn of [true, false]) {
        try {
          const chart = normalizeSheetChart({
            ...base,
            seriesBy,
            headerRow,
            headerColumn,
            range: {
              start: {
                row: block.start.row - Number(headerRow),
                column: block.start.column - Number(headerColumn),
              },
              end: block.end,
            },
          });
          let source = ordinaryColumnChartSource(workbook, sheet, chart);
          if (!source || source.valueRanges.length !== series.length) continue;
          const fullCount =
            seriesBy === "columns"
              ? block.end.row - block.start.row + 1
              : block.end.column - block.start.column + 1;
          if (source.data.categories.length < fullCount && categoryCount === fullCount) {
            // Also accept a producer that saved every point, provided every
            // cache matches the full range. Keep the chart's visibility setting.
            source = ordinaryColumnChartSource(workbook, sheet, { ...chart, showHidden: true });
            if (!source) continue;
          }
          const noVisibleRows = source.data.categories.length === 0;
          let pointRows: number[] | undefined;
          if (!noVisibleRows && source.data.categories.length < fullCount) {
            isRowHidden ??= createChartSourceHiddenRowTest(
              sheet,
              createWorkbookEvaluator(workbook, sheet.id),
            );
            pointRows = [];
            // A compact cache index must be resolved to the original visible row
            // before applying the ordinary text-as-zero compatibility rule.
            for (let row = block.start.row; row <= block.end.row; row++) {
              if (!isRowHidden(row)) pointRows.push(row);
            }
            if (pointRows.length !== source.data.categories.length) continue;
          }
          let matches = true;
          let normalized = false;
          for (const [index, item] of series.entries()) {
            const value = single(single(item, "val"), "numRef");
            if (!sameRange(values[index]!, source.valueRanges[index]!)) {
              matches = false;
              break;
            }
            if (noVisibleRows) {
              only(value, ["f"]);
            } else {
              const numeric = numericCacheMatches(
                value,
                source.data.series[index]!.values,
                source.valueRanges[index]!,
                sheet,
                chart.labels,
                chart.type === "column",
                pointRows,
              );
              if (!numeric.matches) {
                matches = false;
                break;
              }
              normalized ||= numeric.normalized;
            }
            only(single(item, "tx"), ["strRef"]);
            const title = single(single(item, "tx"), "strRef");
            const nameRange = source.nameRanges[index]!;
            const currentName = source.names[index]!;
            // Only a proven headerless rectangular source has no name range.
            // Accept its current default, or the previously supported ordinal
            // default, without treating arbitrary literal names as generated.
            const legacyName = String(index + 1);
            const cachedName = nameRange
              ? currentName
              : title.f === JSON.stringify(currentName)
                ? currentName
                : title.f === JSON.stringify(legacyName)
                  ? legacyName
                  : undefined;
            if (
              (nameRange && !sameRange(chartReferenceRange(title, sheet.name), nameRange)) ||
              cachedName === undefined ||
              !textCacheMatches(title, [cachedName])
            ) {
              matches = false;
              break;
            }
            // Legacy generated labels migrate to the current Core default;
            // this is reported rather than described as label-lossless.
            if (!nameRange && cachedName !== currentName) normalized = true;
            const categoriesMatch = source.categoryRange
              ? rectangularCategoryCacheMatches(
                  item,
                  sheet,
                  source.categoryRange,
                  source.data.categories,
                )
              : item.cat === undefined;
            if (!categoriesMatch) {
              matches = false;
              break;
            }
          }
          if (matches) candidates.push({ chart, normalized });
        } catch {
          /* This option does not prove the actual native references. */
        }
      }
  if (candidates.length !== 1) throw new Error("Missing or ambiguous rectangular chart source.");
  return candidates[0]!;
}

function validateAxisBase(
  axis: XmlNode,
  expectedPositions?: readonly string[],
  requireHorizontalCross = false,
): void {
  const scaling = single(axis, "scaling");
  only(scaling, ["orientation", "min", "max"]);
  const orientation = attr(single(scaling, "orientation"), "val");
  if (orientation !== "minMax" && orientation !== "maxMin")
    throw new Error("Unsupported chart axis orientation.");
  chartBoolean(axis, "delete", false);
  const pos = attr(single(axis, "axPos"), "val");
  if (expectedPositions && !expectedPositions.includes(pos))
    throw new Error("Unproven chart axis position.");
  if (requireHorizontalCross) {
    if (attr(single(axis, "crosses"), "val") !== "autoZero")
      throw new Error("Unproven horizontal axis crossing.");
    if (axis.crossBetween !== undefined && attr(single(axis, "crossBetween"), "val") !== "between")
      throw new Error("Unproven horizontal category placement.");
  }
}

function readSeriesCategoryCount(
  orderedSeries: readonly { node: XmlNode }[],
  isScatter: boolean,
): number | undefined {
  const first = orderedSeries[0]?.node;
  if (!first) return undefined;
  const node = isScatter
    ? single(first, "yVal")
    : first.cat !== undefined
      ? single(first, "cat")
      : single(first, "val");
  const ref = node.strRef ?? node.numRef ?? node.strLit ?? node.numLit;
  if (!ref || typeof ref !== "object") return undefined;
  const r = ref as XmlNode;
  const root = (r.strCache as XmlNode | undefined) ?? (r.numCache as XmlNode | undefined) ?? r;
  const count = root.ptCount ? Number(attr(single(root, "ptCount"), "val")) : undefined;
  return count !== undefined && Number.isSafeInteger(count) ? count : undefined;
}

function readLineSmoothing(node: XmlNode, fallback: boolean): boolean {
  if (node.smooth === undefined) return fallback;
  const flag = single(node, "smooth");
  if (
    Array.isArray(node.smooth) ||
    Object.keys(flag).some((key) => key !== "@_val" && !key.startsWith("@_xmlns"))
  )
    throw new Error("Unsupported line smoothing flag.");
  return chartBoolean(node, "smooth", fallback);
}

/** Recover proven ordinary OOXML charts (column/bar/line/area/pie/doughnut/scatter/radar/combo). */
export function readXlsxColumnCharts(
  workbook: Workbook,
  parts: readonly NativeChartPart[],
  report: CompatibilityReportBuilder,
  onDrawing?: (source: NativeChartPart, drawing: SheetChartDrawing) => void,
): void {
  const sheets = [...workbook.sheets.values()];
  for (const [index, part] of parts.entries()) {
    if (part.kind !== "ordinary") continue;
    let omissionLocation = part.chartPart;
    try {
      const sheet = sheets[part.sheetIndex];
      if (!sheet) throw new Error("Missing chart sheet.");
      const drawingName = attr(
        child(single(part.frame, "nvGraphicFramePr"), "cNvPr"),
        "name",
        "Chart",
      );
      const chartLocation = `${sheet.name}.drawings[${JSON.stringify(drawingName)}].chart`;
      const native = single(part.chartSpace, "chart");
      const plot = single(native, "plotArea");

      const plotKeys = [
        "barChart",
        "lineChart",
        "areaChart",
        "pieChart",
        "pie3DChart",
        "doughnutChart",
        "ofPieChart",
        "scatterChart",
        "radarChart",
      ] as const;
      const plotEntries = plotKeys.flatMap((key) =>
        plot[key] === undefined ? [] : nodes(plot[key]).map((node) => ({ key, node })),
      );
      if (!plotEntries.length) throw new Error("Missing plot.");

      if (
        native.dispBlanksAs !== undefined &&
        attr(single(native, "dispBlanksAs"), "val") !== "gap"
      )
        throw new Error("Unsupported missing-point behavior.");

      let chartType: SheetChart["type"];
      let stacked = false;
      let percentStacked = false;
      let pieStyle: PieStyle | undefined;
      let pieExploded = false;
      let doughnutHole: number | undefined;
      let scatterStyle: ScatterStyle | undefined;
      const families: NativeChartPlotFamily[] = [];
      let barPlot: XmlNode | undefined;
      const orderedMeta: Array<NativeChartSeriesStyleMeta & { idx: number }> = [];
      let primaryPlot: XmlNode = plotEntries[0]!.node;

      const pieEntry = plotEntries.find((entry) =>
        ["pieChart", "pie3DChart", "doughnutChart", "ofPieChart"].includes(entry.key),
      );
      if (pieEntry) {
        chartType = pieEntry.key === "doughnutChart" ? "doughnut" : "pie";
        if (pieEntry.key === "pie3DChart") pieStyle = "threeD";
        else if (pieEntry.key === "ofPieChart") {
          const ofType = attr(single(pieEntry.node, "ofPieType"), "val");
          pieStyle = ofType === "bar" ? "barOfPie" : "pieOfPie";
        } else if (pieEntry.key === "doughnutChart" && pieEntry.node.holeSize !== undefined) {
          const hole = Number(attr(single(pieEntry.node, "holeSize"), "val"));
          if (hole !== 50) doughnutHole = hole;
        }
        chartBoolean(pieEntry.node, "varyColors", true);
        families.push({ drawType: chartType, node: pieEntry.node });
        for (const ser of nodes(pieEntry.node.ser)) {
          if (ser.explosion !== undefined) {
            const val = Number(attr(single(ser, "explosion"), "val"));
            if (val > 0) pieExploded = true;
          }
          orderedMeta.push({
            idx: Number(attr(single(ser, "idx"), "val")),
            drawType: chartType,
            axis: "primary",
            node: ser,
          });
        }
      } else if (plotEntries[0]!.key === "scatterChart") {
        chartType = "scatter";
        const scatterNode = plotEntries[0]!.node;
        const styleVal = attr(single(scatterNode, "scatterStyle"), "val") as ScatterStyle;
        if (styleVal !== "marker") scatterStyle = styleVal;
        if (chartBoolean(scatterNode, "varyColors", false))
          throw new Error("Unsupported scatter varyColors.");
        const valAxes = nodes(plot.valAx);
        validateAxisBase(valAxes[0]!, ["b"]);
        validateAxisBase(valAxes[1]!, ["l"]);
        families.push({ drawType: "scatter", node: scatterNode });
        for (const ser of nodes(scatterNode.ser)) {
          orderedMeta.push({
            idx: Number(attr(single(ser, "idx"), "val")),
            drawType: "scatter",
            axis: "primary",
            node: ser,
          });
        }
      } else if (plotEntries[0]!.key === "radarChart") {
        chartType = "radar";
        const radarNode = plotEntries[0]!.node;
        if (chartBoolean(radarNode, "varyColors", false))
          throw new Error("Unsupported radar varyColors.");
        validateAxisBase(single(plot, "catAx"), ["b"]);
        validateAxisBase(single(plot, "valAx"), ["l"]);
        families.push({ drawType: "radar", node: radarNode });
        for (const ser of nodes(radarNode.ser)) {
          orderedMeta.push({
            idx: Number(attr(single(ser, "idx"), "val")),
            drawType: "radar",
            axis: "primary",
            node: ser,
          });
        }
      } else {
        const hasBar = plotEntries.some((entry) => entry.key === "barChart");
        const hasLine = plotEntries.some((entry) => entry.key === "lineChart");
        const hasArea = plotEntries.some((entry) => entry.key === "areaChart");
        const barDir = hasBar
          ? attr(single(plotEntries.find((e) => e.key === "barChart")!.node, "barDir"), "val")
          : undefined;
        const horizontal = barDir === "bar";
        chartType =
          hasBar && hasLine
            ? "combo"
            : hasLine
              ? "line"
              : hasArea
                ? "area"
                : horizontal
                  ? "bar"
                  : "column";
        const catAxes = nodes(plot.catAx);
        const valAxes = nodes(plot.valAx);
        const primaryValId = attr(single(valAxes[0]!, "axId"), "val");
        validateAxisBase(
          catAxes[0]!,
          chartType === "line" || horizontal ? [horizontal ? "l" : "b"] : undefined,
          horizontal,
        );
        validateAxisBase(
          valAxes[0]!,
          chartType === "line" || horizontal ? [horizontal ? "b" : "l"] : undefined,
          horizontal,
        );
        if (valAxes[1]) validateAxisBase(valAxes[1]);

        let expectedGrouping: string | undefined;
        for (const entry of plotEntries) {
          if (chartBoolean(entry.node, "varyColors", false))
            throw new Error("Unsupported cartesian varyColors.");
          const grouping = attr(single(entry.node, "grouping"), "val");
          if (chartType === "combo") {
            if (grouping !== (entry.key === "barChart" ? "clustered" : "standard"))
              throw new Error("Unsupported combo grouping.");
          } else {
            const normGrouping = grouping === "clustered" ? "standard" : grouping;
            if (expectedGrouping === undefined) expectedGrouping = normGrouping;
            else if (expectedGrouping !== normGrouping)
              throw new Error("Conflicting multi-plot grouping.");
          }
          const axisIds = nodes(entry.node.axId).map((n) => attr(n, "val"));
          const axis: "primary" | "secondary" =
            axisIds[1] === primaryValId ? "primary" : "secondary";
          const drawType: NativeChartSeriesStyleMeta["drawType"] =
            entry.key === "lineChart"
              ? "line"
              : entry.key === "areaChart"
                ? "area"
                : horizontal
                  ? "bar"
                  : "column";
          if (entry.key === "barChart") {
            if (attr(single(entry.node, "barDir"), "val") !== barDir)
              throw new Error("Conflicting bar directions.");
            if (!barPlot) barPlot = entry.node;
          }
          let lineFamilySmoothing = false;
          if (entry.key === "lineChart") {
            const marker = single(entry.node, "marker");
            if (
              Array.isArray(entry.node.marker) ||
              Object.keys(marker).some((key) => key !== "@_val" && !key.startsWith("@_xmlns"))
            )
              throw new Error("Invalid line marker flag.");
            chartBoolean(entry.node, "marker", false);
            omissionLocation = `${chartLocation}.lineFamilySmoothing (${part.chartPart})`;
            lineFamilySmoothing = readLineSmoothing(entry.node, false);
            if (lineFamilySmoothing && chartType !== "combo")
              throw new Error("Unsupported line family smoothing.");
            omissionLocation = part.chartPart;
            if (
              chartType === "line" &&
              (native.dispBlanksAs === undefined ||
                attr(single(native, "dispBlanksAs"), "val") !== "gap")
            )
              throw new Error("Unproven line missing-point behavior.");
          }
          families.push({ drawType, node: entry.node });
          for (const [seriesIndex, item] of nodes(entry.node.ser).entries()) {
            let smooth = false;
            if (entry.key === "lineChart") {
              const marker = single(item, "marker");
              only(marker, ["symbol", "size", "spPr"]);
              const symbols = nodes(marker.symbol);
              const symbolNode = symbols[0];
              const symbol = symbolNode ? attr(symbolNode, "val") : "";
              if (
                symbols.length !== 1 ||
                Array.isArray(marker.symbol) ||
                !symbolNode ||
                Object.keys(symbolNode).some(
                  (key) => key !== "@_val" && !key.startsWith("@_xmlns"),
                ) ||
                !["circle", "square", "none"].includes(symbol)
              ) {
                report.add(
                  "style-omitted",
                  "warning",
                  `${part.chartPart}.format.series[${seriesIndex}].markers`,
                );
                throw new Error("Unsupported native marker shape.");
              }
              const sizes = nodes(marker.size);
              const size = sizes[0];
              const rawSize = size ? attr(size, "val") : "";
              if (
                (symbol === "circle" || symbol === "square") &&
                (sizes.length !== 1 ||
                  Array.isArray(marker.size) ||
                  !size ||
                  Object.keys(size).some((key) => key !== "@_val" && !key.startsWith("@_xmlns")) ||
                  !/^\+?\d+$/.test(rawSize) ||
                  !Number.isSafeInteger(Number(rawSize)) ||
                  Number(rawSize) < 2 ||
                  Number(rawSize) > 72)
              ) {
                report.add(
                  "style-omitted",
                  "warning",
                  `${part.chartPart}.format.series[${seriesIndex}].markerSize`,
                );
                throw new Error("Invalid native marker size.");
              }
              const nativeIndex = attr(single(item, "idx"), "val", String(seriesIndex));
              omissionLocation = `${chartLocation}.series[${nativeIndex}].smooth (${part.chartPart})`;
              smooth = readLineSmoothing(item, lineFamilySmoothing);
              omissionLocation = part.chartPart;
            }
            orderedMeta.push({
              idx: Number(attr(single(item, "idx"), "val")),
              drawType,
              axis,
              node: item,
              ...(chartType === "combo" && smooth ? { smooth: true } : {}),
            });
          }
        }
        stacked = expectedGrouping === "stacked" || expectedGrouping === "percentStacked";
        percentStacked = expectedGrouping === "percentStacked";
        if (barPlot) primaryPlot = barPlot;
      }

      orderedMeta.sort((a, b) => a.idx - b.idx);
      const orderedSeriesNodes = orderedMeta.map((entry) => entry.node);
      const categoryCount = readSeriesCategoryCount(orderedMeta, chartType === "scatter");
      const labelState = readNativeChartLabelState(families, orderedMeta, chartType);
      const titleText = readChartTitle(native, true);
      const elements = readNativeChartElements(native, primaryPlot, chartType, titleText, {
        families,
        orderedSeries: orderedMeta,
        categoryCount,
      });

      const basePresentation: ChartPresentationSettings = {
        ...(percentStacked ? { percentStacked: true as const } : {}),
        ...(pieStyle ? { pieStyle } : {}),
        ...(pieExploded ? { pieExploded: true as const } : {}),
        ...(doughnutHole !== undefined ? { doughnutHole } : {}),
        ...(labelState.pieLabels ? { pieLabels: labelState.pieLabels } : {}),
        ...(scatterStyle ? { scatterStyle } : {}),
      };
      const base = {
        type: chartType,
        title: titleText,
        legend: native.legend !== undefined,
        labels: labelState.labels,
        stacked,
        showHidden: !chartBoolean(native, "plotVisOnly", true),
        ...(elements ? { elements } : {}),
        ...(Object.keys(basePresentation).length ? { presentation: basePresentation } : {}),
      };

      for (const family of families) {
        if (nodes(family.node.dLbls).length > 1) throw new Error("Ambiguous plot data labels.");
      }
      if (nodes(native.legend).length > 1) throw new Error("Ambiguous chart presentation.");

      let recovered: { chart: SheetChart; normalized: boolean };
      if (chartType === "scatter") {
        recovered = recoverScatterSource(workbook, sheet, orderedSeriesNodes, base);
      } else {
        try {
          recovered = recoverSource(workbook, sheet, orderedSeriesNodes, base, categoryCount);
        } catch (err) {
          if (["column", "bar", "line", "area", "radar", "combo"].includes(chartType)) {
            recovered = recoverExplicitSource(workbook, sheet, orderedSeriesNodes, base);
          } else {
            throw err;
          }
        }
      }

      const { chart, normalized } = recovered;
      const categoryNames =
        chart.type === "pie" || chart.type === "doughnut"
          ? ordinaryColumnChartSource(workbook, sheet, chart)?.data.categories
          : undefined;
      readNativeChartStyles(
        part.chartSpace,
        native,
        plot,
        primaryPlot,
        chart,
        part.chartPart,
        report,
        part.textThemeColor,
        part.textThemeFonts,
        {
          orderedSeries: orderedMeta,
          ...(barPlot ? { barPlot } : {}),
          ...(categoryNames ? { categoryNames } : {}),
        },
      );
      const geometry = readNativeChartGeometry(
        sheet,
        part.anchorKind,
        part.anchor,
        part.frame,
        part.wpsChartProperties,
      );
      let id = `xlsx-column-chart-${part.sheetIndex}-${index}`;
      while (sheet.drawings?.some((drawing) => drawing.id === id)) id += "_2";
      const drawing = normalizeSheetDrawing({
        id,
        name: drawingName,
        kind: "chart",
        ...geometry,
        chart,
        text: "",
        shape: "rectangle",
        fill: "#ffffff",
        stroke: "#d9e2ef",
        strokeWidth: 1,
        color: "#0f172a",
        fontSize: 14,
        bold: false,
        italic: false,
        rotation: 0,
      }) as SheetChartDrawing;
      (sheet.drawings ??= []).push(drawing);
      onDrawing?.(part, drawing);
      // Element positions are retained; native fonts, colors and strokes remain approximate.
      report.add("style-omitted", "warning", part.chartPart);
      if (normalized) report.add("chart-cache-normalized", "warning", part.chartPart);
      if (geometry.approximated) report.add("dimension-approximated", "warning", part.drawingPart);
    } catch {
      report.add("feature-omitted", "warning", omissionLocation);
    }
  }
}
