import { chartPlotSeries, isXYChart } from "./chart-bubble";
import { formatChartCommas, measureChartTextWidth } from "./chart-text-format";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import {
  chartRichStyles,
  chartRichText,
  createChartTextPlan,
  truncateChartText,
} from "./chart-script-fonts";
import type {
  EChartsOption,
  ScrollableLegendComponentOption,
  SeriesOption,
  XAXisComponentOption,
  YAXisComponentOption,
} from "echarts";
import {
  normalizeChartFormat,
  type ChartAxisDisplayUnit,
  type ChartFormatSettings,
  type ChartTextFormat,
  type ChartValueAxisFormat,
} from "@sheetcraft/core/chart-format";
import { formatCellNumberValue } from "@sheetcraft/core/number-format";
import type { CellNumberFormat } from "@sheetcraft/core/style";
import type { ChartData, ChartSeries, SheetChart } from "@sheetcraft/core/sheet-charts";
import type { ChartPresentationSettings } from "@sheetcraft/core/chart-presentation";
import type { ChartComboSeriesChange } from "@sheetcraft/core/chart-combo";
import {
  chartXAxisIntervalSeries,
  chartXValueSeries,
  effectiveChartMinorGridlines,
  getChartComboDataSeriesSettings,
  isChartSecondaryAxisSeries,
  resolveChartValueAxisState,
} from "./chart-axis-state";
export { getChartComboDataSeriesSettings, resolveChartAxisIntervals } from "./chart-axis-state";
import {
  getChartPresentationTextColor,
  getChartRenderPresentation,
} from "./chart-presentation-render";

type AxisWithoutMainType<T> = T extends unknown ? Omit<T, "mainType"> : never;
type AxisOption = AxisWithoutMainType<XAXisComponentOption | YAXisComponentOption>;
type ValueAxisOption = Extract<AxisOption, { type?: "value" }>;
type RadarComponent = NonNullable<Exclude<EChartsOption["radar"], unknown[]>>;
function textStyle(format?: ChartTextFormat) {
  return {
    ...(format?.fontFamily !== undefined ? { fontFamily: format.fontFamily } : {}),
    ...(format?.fontSize !== undefined ? { fontSize: format.fontSize } : {}),
    ...(format?.color !== undefined ? { color: format.color } : {}),
    ...(format?.bold !== undefined
      ? { fontWeight: format.bold ? ("bold" as const) : ("normal" as const) }
      : {}),
    ...(format?.italic !== undefined
      ? { fontStyle: format.italic ? ("italic" as const) : ("normal" as const) }
      : {}),
  };
}

function uniformFormat(series: ChartSeries[]): CellNumberFormat | undefined {
  const first = series[0]?.numberFormat;
  return first &&
    series.every((entry) => JSON.stringify(entry.numberFormat) === JSON.stringify(first))
    ? first
    : undefined;
}

const DISPLAY_UNIT_DIVISORS: Record<Exclude<ChartAxisDisplayUnit, "none">, number> = {
  hundreds: 100,
  thousands: 1_000,
  tenThousands: 10_000,
  millions: 1_000_000,
  hundredMillions: 100_000_000,
};

const DISPLAY_UNIT_SUFFIX: Record<Exclude<ChartAxisDisplayUnit, "none">, string> = {
  hundreds: "×100",
  thousands: "×1K",
  tenThousands: "×1W",
  millions: "×1M",
  hundredMillions: "×100M",
};

function valueAxisNumberConfig(
  settings: ChartValueAxisFormat | undefined,
  entries: ChartSeries[],
  sourceGroupChanged: boolean,
  percent: boolean,
) {
  const displayUnit =
    !percent && settings?.displayUnit && settings.displayUnit !== "none"
      ? settings.displayUnit
      : undefined;
  const unitDivisor = displayUnit ? DISPLAY_UNIT_DIVISORS[displayUnit] : 1;
  const overrideNumber =
    percent ||
    sourceGroupChanged ||
    displayUnit !== undefined ||
    settings?.numberFormat !== undefined ||
    settings?.linkedToSource !== undefined;
  const numberFormat: CellNumberFormat | undefined = percent
    ? settings?.linkedToSource === true
      ? { kind: "percent", fractionDigits: 0 }
      : (settings?.numberFormat ?? { kind: "percent", fractionDigits: 0 })
    : settings?.linkedToSource === true
      ? uniformFormat(entries)
      : (settings?.numberFormat ??
        (settings?.linkedToSource === false ? undefined : uniformFormat(entries)));
  return { displayUnit, unitDivisor, overrideNumber, numberFormat };
}

function valueAxisLabelProps(
  settings: ChartValueAxisFormat | undefined,
  number: ReturnType<typeof valueAxisNumberConfig>,
) {
  return {
    ...textStyle(settings?.text),
    ...(number.overrideNumber
      ? {
          formatter: (value: number | string) => {
            const parsed = typeof value === "number" ? value : Number(value);
            return formatCellNumberValue(parsed / number.unitDivisor, number.numberFormat).text;
          },
        }
      : {}),
    ...(number.overrideNumber && number.numberFormat
      ? {
          color: (value?: string | number) => {
            const parsed = typeof value === "number" ? value : Number(value);
            return Number.isFinite(parsed)
              ? (formatCellNumberValue(parsed / number.unitDivisor, number.numberFormat).color ??
                  settings?.text?.color ??
                  "#6e7079")
              : (settings?.text?.color ?? "#6e7079");
          },
        }
      : {}),
  };
}

function axisLineProps(
  line: { stroke?: string; strokeWidth?: number } | undefined,
  base?: NonNullable<AxisOption["axisLine"]>,
) {
  if (!line) return {};
  return {
    axisLine: {
      ...base,
      show: line.stroke !== "transparent" && line.strokeWidth !== 0,
      lineStyle: {
        ...base?.lineStyle,
        ...(line.stroke ? { color: line.stroke } : {}),
        ...(line.strokeWidth !== undefined ? { width: line.strokeWidth } : {}),
      },
    },
  };
}

function applyRadarFormat(
  radar: RadarComponent,
  format: ChartFormatSettings,
  data: ChartData,
): RadarComponent {
  const next: RadarComponent = { ...radar };
  const plot = format.plot;
  if (plot) {
    if (plot.fill !== undefined)
      next.splitArea = {
        ...radar.splitArea,
        show: plot.fill !== "transparent",
        ...(plot.fill !== "transparent"
          ? { areaStyle: { ...radar.splitArea?.areaStyle, color: [plot.fill] } }
          : {}),
      };
    if (plot.stroke !== undefined || plot.strokeWidth !== undefined)
      next.splitLine = {
        ...next.splitLine,
        show:
          (radar.splitLine?.show ?? true) &&
          plot.stroke !== "transparent" &&
          plot.strokeWidth !== 0,
        lineStyle: {
          ...radar.splitLine?.lineStyle,
          ...(plot.stroke ? { color: plot.stroke } : {}),
          ...(plot.strokeWidth !== undefined ? { width: plot.strokeWidth } : {}),
        },
      };
  }
  const category = format.categoryAxis;
  if (category) {
    if (category.reverse !== undefined) next.clockwise = !category.reverse;
    next.axisName = {
      ...radar.axisName,
      ...(category.show !== undefined ? { show: category.show } : {}),
      ...textStyle(category.text),
      ...(category.labelAngle !== undefined ? { rotate: category.labelAngle } : {}),
    };
  }
  const val = format.valueAxis;
  if (val) {
    const state = resolveChartValueAxisState(val, data.series, false, false);
    const effective = state.settings ?? val;
    const number = valueAxisNumberConfig(effective, data.series, false, false);
    const existingMax =
      radar.indicator?.reduce((max, item) => Math.max(max, item.max ?? 1), 1) ?? 1;
    const min = state.intervals.min ?? effective.min;
    const max = state.intervals.max ?? effective.max;
    if (radar.indicator && (min !== undefined || max !== undefined))
      next.indicator = radar.indicator.map((item) => ({
        ...item,
        ...(min !== undefined ? { min } : {}),
        ...(max !== undefined ? { max } : {}),
      }));
    if (state.intervals.interval !== undefined) {
      const spanMin = min ?? 0;
      const spanMax = max ?? existingMax;
      next.splitNumber = Math.max(
        1,
        Math.min(200, Math.round((spanMax - spanMin) / state.intervals.interval)),
      );
    }
    if (effective.majorGridlines !== undefined)
      next.splitLine = { ...next.splitLine, show: effective.majorGridlines };
    if (effective.show !== undefined || effective.text !== undefined || number.overrideNumber)
      next.axisLabel = {
        ...radar.axisLabel,
        show: effective.show ?? true,
        ...valueAxisLabelProps(effective, number),
      };
  }
  Object.assign(next, axisLineProps(val?.line ?? category?.line, radar.axisLine));
  return next;
}

function valueAxis(
  base: ValueAxisOption,
  settings: ChartValueAxisFormat | undefined,
  entries: ChartSeries[],
  stacked: boolean,
  sourceGroupChanged = false,
  percent = false,
  intervalEntries: ChartSeries[] = entries,
): ValueAxisOption {
  const state = resolveChartValueAxisState(settings, intervalEntries, stacked, percent);
  settings = state.settings;
  const { percentageDomain, intervals } = state;
  const number = valueAxisNumberConfig(settings, entries, sourceGroupChanged, percent);
  const { minorDivisions, ...domain } = intervals;
  const explicitAxisName =
    settings?.titleVisible === false
      ? ""
      : settings?.title !== undefined
        ? settings.title
        : undefined;
  const axisName =
    explicitAxisName !== undefined
      ? explicitAxisName
      : number.displayUnit
        ? DISPLAY_UNIT_SUFFIX[number.displayUnit]
        : undefined;
  const result: ValueAxisOption = {
    ...base,
    type: "value",
    ...percentageDomain,
    ...domain,
    ...(settings?.show !== undefined ? { show: settings.show } : {}),
    ...(settings?.min !== undefined ? { min: settings.min } : {}),
    ...(settings?.max !== undefined ? { max: settings.max } : {}),
    ...(settings?.reverse !== undefined ? { inverse: settings.reverse } : {}),
    ...(axisName !== undefined
      ? {
          name: axisName,
          nameLocation: "middle",
          nameGap: 42,
        }
      : {}),
    nameTextStyle: { ...base.nameTextStyle, ...textStyle(settings?.titleText ?? settings?.text) },
    ...(settings?.titleRotation !== undefined
      ? { nameRotate: settings.titleRotation === 0 ? 0 : -settings.titleRotation }
      : {}),
    axisLabel: {
      ...base.axisLabel,
      ...valueAxisLabelProps(settings, number),
    },
    ...axisLineProps(settings?.line, base.axisLine),
    ...(minorDivisions !== undefined
      ? {
          minorTick: { show: minorDivisions > 1, splitNumber: minorDivisions },
          minorSplitLine: { show: effectiveChartMinorGridlines(settings, minorDivisions) },
        }
      : {}),
    ...(settings?.majorGridlines !== undefined
      ? { splitLine: { ...base.splitLine, show: settings.majorGridlines } }
      : {}),
    ...(settings?.minorGridlines !== undefined
      ? {
          minorSplitLine: {
            ...base.minorSplitLine,
            show: effectiveChartMinorGridlines(settings, minorDivisions),
          },
          ...(settings.minorGridlines
            ? { minorTick: { ...base.minorTick, show: true, splitNumber: minorDivisions ?? 5 } }
            : {}),
        }
      : {}),
  };
  return result;
}

/** WPS gap is a percentage of a bar, while ECharts category gap is of the whole band. */
export function chartBarGapRatios(
  groups: number,
  gapWidth: number | undefined,
  overlap: number | undefined,
) {
  const gap = overlap === undefined ? 0.1 : -overlap / 100;
  const span = Math.max(1, groups) + (Math.max(1, groups) - 1) * gap;
  return {
    ...(overlap !== undefined ? { barGap: `${gap * 100}%` } : {}),
    ...(gapWidth !== undefined
      ? { barCategoryGap: `${(100 * (gapWidth / 100)) / (span + gapWidth / 100)}%` }
      : {}),
  };
}

/** Seed surface-readable defaults without coupling separately editable elements. */
function presentationText(
  option: EChartsOption,
  presentation: ChartPresentationSettings | undefined,
  color: string | undefined,
): EChartsOption {
  if (!presentation || color === undefined) return option;
  // Empty explicit sources intentionally keep the entire interior cleared.
  if (Array.isArray(option.series) && !option.series.length && !option.title) return option;
  const legend = (entry: ScrollableLegendComponentOption) => ({
    ...entry,
    textStyle: { color, ...entry.textStyle },
    pageTextStyle: { color, ...entry.pageTextStyle },
  });
  const tooltip = (entry: Exclude<EChartsOption["tooltip"], undefined | unknown[]>) => {
    // Keep an explicit tooltip scheme together; changing only its other half
    // could turn readable custom dark-on-light text into light-on-light text.
    if (entry.backgroundColor !== undefined || entry.textStyle?.color !== undefined) return entry;
    return {
      ...entry,
      // A light recipe text color must travel with its opaque panel background.
      ...(presentation.background !== undefined
        ? { backgroundColor: presentation.background }
        : {}),
      textStyle: { color, ...entry.textStyle },
    };
  };
  const labels = (entry: SeriesOption): SeriesOption => {
    switch (entry.type) {
      case "bar":
        return { ...entry, label: { color, ...entry.label } };
      case "line":
        return { ...entry, label: { color, ...entry.label } };
      case "scatter":
        return { ...entry, label: { color, ...entry.label } };
      case "pie":
        return { ...entry, label: { color, ...entry.label } };
      case "radar":
        return { ...entry, label: { color, ...entry.label } };
      case "treemap":
        return { ...entry, label: { color, ...entry.label } };
      case "sankey":
        return { ...entry, label: { color, ...entry.label } };
      case "themeRiver":
        return { ...entry, label: { color, ...entry.label } };
      default:
        return entry;
    }
  };
  const singleAxis = <T extends Exclude<EChartsOption["singleAxis"], undefined | unknown[]>>(
    entry: T,
  ): T => {
    const next = { ...entry };
    next.axisLabel = { color, ...entry.axisLabel };
    next.nameTextStyle = { color, ...entry.nameTextStyle };
    return next;
  };
  const axis = <T extends AxisOption>(entry: T): T => {
    const next = { ...entry };
    next.axisLabel = { color, ...entry.axisLabel };
    next.nameTextStyle = { color, ...entry.nameTextStyle };
    return next;
  };
  return {
    ...option,
    textStyle: { color, ...option.textStyle },
    ...(option.legend
      ? { legend: Array.isArray(option.legend) ? option.legend.map(legend) : legend(option.legend) }
      : {}),
    ...(option.tooltip
      ? {
          tooltip: Array.isArray(option.tooltip)
            ? option.tooltip.map(tooltip)
            : tooltip(option.tooltip),
        }
      : {}),
    ...(option.series
      ? { series: Array.isArray(option.series) ? option.series.map(labels) : labels(option.series) }
      : {}),
    ...(option.radar && !Array.isArray(option.radar)
      ? { radar: { ...option.radar, axisName: { color, ...option.radar.axisName } } }
      : {}),
    ...(option.singleAxis
      ? {
          singleAxis: Array.isArray(option.singleAxis)
            ? option.singleAxis.map(singleAxis)
            : singleAxis(option.singleAxis),
        }
      : {}),
    ...(option.xAxis
      ? { xAxis: Array.isArray(option.xAxis) ? option.xAxis.map(axis) : axis(option.xAxis) }
      : {}),
    ...(option.yAxis
      ? { yAxis: Array.isArray(option.yAxis) ? option.yAxis.map(axis) : axis(option.yAxis) }
      : {}),
  };
}

/** Keep the original option when neither format nor surface text defaults are requested. */
export function applyChartCommonFormat(
  option: EChartsOption,
  chart: SheetChart,
  data: ChartData,
  comboSeriesChanges?: readonly ChartComboSeriesChange[],
): EChartsOption {
  const presentation = getChartRenderPresentation(chart);
  const percent = presentation?.percentStacked === true;
  option = presentationText(option, presentation, getChartPresentationTextColor(chart));
  const field = Object.getOwnPropertyDescriptor(chart, "format");
  const combo = chart.type === "combo";
  if (!field && !combo) return option;
  if (field && !("value" in field)) throw new TypeError("Chart format requires an own data field.");
  const format = field ? normalizeChartFormat(field.value) : {};
  const next: EChartsOption = { ...option };
  if (format.title && option.title && !Array.isArray(option.title))
    next.title = {
      ...option.title,
      textStyle: { ...option.title.textStyle, ...textStyle(format.title) },
    };
  if (format.legend && option.legend) {
    const settings = format.legend;
    const legend = (entry: ScrollableLegendComponentOption): ScrollableLegendComponentOption => ({
      ...entry,
      textStyle: { ...entry.textStyle, ...textStyle(settings.text) },
      ...(settings.surface
        ? {
            backgroundColor: settings.surface.fill ?? "transparent",
            borderColor:
              settings.surface.stroke ?? (settings.surface.strokeWidth ? "#d1d5db" : "transparent"),
            borderWidth: settings.surface.strokeWidth ?? (settings.surface.stroke ? 1 : 0),
          }
        : {}),
    });
    next.legend = Array.isArray(option.legend) ? option.legend.map(legend) : legend(option.legend);
  }
  const bars = chart.type === "bar" || chart.type === "column";
  const lines = chart.type === "line" || chart.type === "area";
  const cartesian = bars || lines || combo || isXYChart(chart.type);
  const selectedFormat = (entry: ChartSeries | undefined) =>
    entry?.id !== undefined ? format.series?.find((item) => item.id === entry.id) : undefined;
  const secondary = (entry: ChartSeries) =>
    isChartSecondaryAxisSeries(chart, entry, format, comboSeriesChanges);
  if (cartesian && format.plot && option.grid && !Array.isArray(option.grid))
    next.grid = {
      ...option.grid,
      show: true,
      backgroundColor: format.plot.fill ?? "transparent",
      borderColor: format.plot.stroke ?? (format.plot.strokeWidth ? "#d1d5db" : "transparent"),
      borderWidth: format.plot.strokeWidth ?? (format.plot.stroke ? 1 : 0),
    };
  if (!cartesian) {
    if (chart.type === "radar") {
      if (option.radar && !Array.isArray(option.radar))
        next.radar = applyRadarFormat(option.radar, format, data);
      if (Array.isArray(option.series))
        next.series = option.series.map((series) =>
          series.type !== "radar"
            ? series
            : {
                ...series,
                data: series.data?.map((item, index) => {
                  const settings = selectedFormat(data.series[index]);
                  if (!settings || !item || typeof item !== "object" || Array.isArray(item))
                    return item;
                  return {
                    ...item,
                    ...(settings.color
                      ? { itemStyle: { ...item.itemStyle, color: settings.color } }
                      : {}),
                    lineStyle: {
                      ...item.lineStyle,
                      ...(settings.color ? { color: settings.color } : {}),
                      ...(settings.strokeWidth !== undefined
                        ? { width: settings.strokeWidth }
                        : {}),
                    },
                    ...(settings.markers !== undefined
                      ? { symbol: settings.markers ? "circle" : "none" }
                      : {}),
                  };
                }),
              },
        );
    }
    return next;
  }
  const x = option.xAxis,
    y = option.yAxis;
  if (!x || !y || Array.isArray(x) || Array.isArray(y)) return next;
  const horizontal = chart.type === "bar";
  const valueSeries = chartPlotSeries(chart, data);
  const primary = valueSeries.filter((entry) => !secondary(entry));
  const secondaryEntries = data.series.filter(secondary);
  const hasSecondary = secondaryEntries.length > 0;
  const secondaryColumns =
    combo &&
    secondaryEntries.some(
      (entry) =>
        getChartComboDataSeriesSettings(chart, entry, comboSeriesChanges).drawType === "column",
    );
  const isStacked = chart.stacked && (bars || lines);
  const mainBase = horizontal ? x : y;
  if (mainBase.type !== "value")
    throw new TypeError("Chart formatting requires an actual value axis.");
  const mainAxis = valueAxis(mainBase, format.valueAxis, primary, isStacked, hasSecondary, percent);
  let category: AxisOption = horizontal ? y : x;
  if (isXYChart(chart.type) && category.type === "value") {
    category = valueAxis(
      category,
      format.xValueAxis,
      chartXValueSeries(chart, data),
      false,
      false,
      false,
      chartXAxisIntervalSeries(chart, data),
    );
  } else if (format.categoryAxis && !isXYChart(chart.type) && category.type === "category") {
    const settings = format.categoryAxis;
    category = {
      ...category,
      ...(settings.show !== undefined ? { show: settings.show } : {}),
      ...(settings.reverse !== undefined ? { inverse: settings.reverse } : {}),
      ...(settings.titleVisible === false || settings.title !== undefined
        ? {
            name: settings.titleVisible === false ? "" : settings.title,
            nameLocation: "middle",
            nameGap: 32,
          }
        : {}),
      nameTextStyle: {
        ...category.nameTextStyle,
        ...textStyle(settings.titleText ?? settings.text),
      },
      ...(settings.titleRotation !== undefined
        ? { nameRotate: settings.titleRotation === 0 ? 0 : -settings.titleRotation }
        : {}),
      axisLabel: {
        ...category.axisLabel,
        ...textStyle(settings.text),
        ...(settings.labelAngle !== undefined ? { rotate: settings.labelAngle } : {}),
      },
      ...(settings.line
        ? {
            axisLine: {
              ...category.axisLine,
              show: settings.line.stroke !== "transparent" && settings.line.strokeWidth !== 0,
              lineStyle: {
                ...category.axisLine?.lineStyle,
                ...(settings.line.stroke ? { color: settings.line.stroke } : {}),
                ...(settings.line.strokeWidth !== undefined
                  ? { width: settings.line.strokeWidth }
                  : {}),
              },
            },
          }
        : {}),
    };
  }
  if (format.valueAxis?.reverse && !isXYChart(chart.type))
    category = {
      ...category,
      position: horizontal ? "right" : "top",
      axisLine: { ...category.axisLine, onZero: false },
    };
  const reversedBarCategories = horizontal && format.categoryAxis?.reverse === true;
  if (reversedBarCategories) {
    mainAxis.position = "top";
    mainAxis.axisLine = { ...mainAxis.axisLine, onZero: false };
    // The primary scale moves above the plot, between its top edge and the chart title.
    const grid = next.grid;
    if (grid && !Array.isArray(grid) && typeof grid.top === "number" && mainAxis.show !== false) {
      const tickSpace = (format.valueAxis?.text?.fontSize ?? 12) + 12;
      next.grid = { ...grid, top: grid.top + tickSpace };
    }
  }
  const otherAxis = hasSecondary
    ? valueAxis(
        {
          type: "value",
          position: horizontal ? "top" : "right",
          ...(reversedBarCategories
            ? { offset: (format.valueAxis?.text?.fontSize ?? 12) + 12 }
            : {}),
        },
        format.secondaryValueAxis,
        secondaryEntries,
        isStacked,
        true,
        percent,
      )
    : undefined;
  if (horizontal) {
    next.xAxis = otherAxis ? [mainAxis, otherAxis] : mainAxis;
    next.yAxis = hasSecondary && bars ? [category, { ...category, show: false }] : category;
  } else {
    next.yAxis = otherAxis ? [mainAxis, otherAxis] : mainAxis;
    next.xAxis =
      (hasSecondary && bars) || secondaryColumns
        ? [category, { ...category, show: false }]
        : category;
  }
  if (Array.isArray(option.series))
    next.series = option.series.map((series, index): SeriesOption => {
      const entry = valueSeries[index];
      const settings = selectedFormat(entry);
      if (series.type !== "bar" && series.type !== "line") return series;
      const isSecondary = entry !== undefined && secondary(entry);
      const axisIndex = isSecondary ? 1 : 0;
      const common = {
        ...(horizontal
          ? { xAxisIndex: axisIndex, yAxisIndex: bars ? axisIndex : 0 }
          : {
              yAxisIndex: axisIndex,
              xAxisIndex: bars || (combo && series.type === "bar") ? axisIndex : 0,
            }),
        ...(isStacked ? { stack: isSecondary ? "secondary-total" : "primary-total" } : {}),
        ...(settings?.color ? { itemStyle: { ...series.itemStyle, color: settings.color } } : {}),
        ...(hasSecondary ? { z: isSecondary ? 3 : 2 } : {}),
      };
      if (series.type === "line")
        return {
          ...series,
          ...common,
          type: "line",
          lineStyle: {
            ...series.lineStyle,
            ...(settings?.color ? { color: settings.color } : {}),
            ...(settings?.strokeWidth !== undefined ? { width: settings.strokeWidth } : {}),
          },
          ...(combo
            ? { smooth: false }
            : chart.type !== "scatter" && settings?.smooth !== undefined
              ? { smooth: settings.smooth }
              : {}),
          ...(!combo && chart.type !== "scatter" && settings?.markers !== undefined
            ? { showSymbol: settings.markers, symbol: settings.markers ? "circle" : "none" }
            : {}),
          // Shape is independent of size and visibility. Keep legacy implicit symbols
          // unchanged, and never turn hidden markers back on by applying a saved shape.
          ...(chart.type === "line" && settings?.markerSymbol !== undefined
            ? {
                symbol:
                  (settings.markers ?? chart.presentation?.lineMarkers ?? true)
                    ? settings.markerSymbol === "square"
                      ? "rect"
                      : "circle"
                    : "none",
              }
            : {}),
          // Marker sizes are points in the document, but ECharts uses CSS pixels.
          // Other chart families retain this leaf without rendering it.
          ...(chart.type === "line" && settings?.markerSizePt !== undefined
            ? { symbolSize: (settings.markerSizePt * 4) / 3 }
            : {}),
          ...(chart.type === "area" && settings?.color
            ? { areaStyle: { ...series.areaStyle, color: settings.color } }
            : {}),
        };
      return {
        ...series,
        ...common,
        type: "bar",
        ...(format.bar
          ? chartBarGapRatios(
              isStacked
                ? 1
                : (isSecondary ? secondaryEntries : primary).filter(
                    (entry) =>
                      !combo ||
                      getChartComboDataSeriesSettings(chart, entry, comboSeriesChanges).drawType ===
                        "column",
                  ).length,
              format.bar.gapWidth,
              format.bar.overlap,
            )
          : {}),
      };
    });
  return next;
}

/** Last-stage text projection: preserve existing numeric/identity formatters and
 * compose rich script faces only after ordinary chart layout/style decisions. */
export function applyChartScriptFontFormat(
  option: EChartsOption,
  chart: SheetChart,
  theme?: WorkbookTheme,
  resolveFontFamily?: (family: string) => string,
): EChartsOption {
  const f = chart.format;
  if (!f || typeof Intl.Segmenter !== "function") return option;
  type BaseText = {
    fontFamily?: string;
    fontSize?: number | string;
    fontWeight?: string | number;
    fontStyle?: string;
    width?: number | string;
  };
  const baseSize = (base?: BaseText) => {
    const value =
      typeof base?.fontSize === "string" ? Number.parseFloat(base.fontSize) : base?.fontSize;
    return value !== undefined && Number.isFinite(value) ? value : 12;
  };
  const paint = (text: string, settings: ChartTextFormat, base?: BaseText) => {
    const fallback = base?.fontFamily ?? "sans-serif";
    const effective = { ...settings, fontSize: settings.fontSize ?? baseSize(base) };
    const make = (value: string) =>
      createChartTextPlan(value, effective, theme, fallback, resolveFontFamily);
    const measure = (value: string, family: string) =>
      measureChartTextWidth(
        value,
        `${effective.italic ? "italic" : (base?.fontStyle ?? "normal")} ${effective.bold === undefined ? (base?.fontWeight ?? "normal") : effective.bold ? "bold" : "normal"} ${effective.fontSize}px ${family}`,
      );
    const plan =
      typeof base?.width === "number"
        ? truncateChartText(text, base.width, make, measure)
        : make(text);
    return chartRichText(plan);
  };
  const rich = (settings: ChartTextFormat, base?: BaseText) => ({
    fontFamily: base?.fontFamily ?? "sans-serif",
    rich: chartRichStyles(
      { ...settings, fontSize: settings.fontSize ?? baseSize(base) },
      theme,
      base?.fontFamily ?? "sans-serif",
    ),
    // Native rich truncation can split graphemes. Width is handled before encoding.
    overflow: "none" as const,
  });
  const axis = <T extends AxisOption>(
    entry: T,
    settings?: { text?: ChartTextFormat; titleText?: ChartTextFormat },
  ): T => {
    const ticks = settings?.text;
    const title = settings?.titleText ?? ticks;
    const formatter = entry.axisLabel?.formatter;
    return {
      ...entry,
      ...(title?.scriptFonts
        ? {
            ...(entry.name ? { name: paint(entry.name, title, entry.nameTextStyle) } : {}),
            nameTextStyle: { ...entry.nameTextStyle, ...rich(title, entry.nameTextStyle) },
          }
        : {}),
      ...(ticks?.scriptFonts
        ? {
            axisLabel: {
              ...entry.axisLabel,
              ...rich(ticks, entry.axisLabel),
              formatter: (value: string | number, index: number, extra?: unknown) => {
                const text =
                  typeof formatter === "function"
                    ? (
                        formatter as (
                          value: string | number,
                          index: number,
                          extra?: unknown,
                        ) => string
                      )(value, index, extra)
                    : typeof formatter === "string"
                      ? formatter.replaceAll("{value}", String(value))
                      : entry.type === "value" && typeof value === "number"
                        ? formatChartCommas(value)
                        : String(value);
                return paint(text, ticks, entry.axisLabel);
              },
            },
          }
        : {}),
    };
  };
  const axes = (entries: EChartsOption["xAxis"] | EChartsOption["yAxis"], horizontal: boolean) => {
    if (!entries) return entries;
    const apply = (entry: AxisOption, index: number) =>
      axis(
        entry,
        entry.type === "category"
          ? f.categoryAxis
          : horizontal && isXYChart(chart.type)
            ? f.xValueAxis
            : index > 0 && horizontal === (chart.type === "bar")
              ? f.secondaryValueAxis
              : f.valueAxis,
      );
    return Array.isArray(entries) ? entries.map(apply) : apply(entries, 0);
  };
  const radarOption = (): EChartsOption["radar"] => {
    if (!option.radar || Array.isArray(option.radar)) return option.radar;
    const catText = f.categoryAxis?.text;
    const valText = f.valueAxis?.text;
    if (!catText?.scriptFonts && !valText?.scriptFonts) return option.radar;
    const r = option.radar;
    const labelFmt = r.axisLabel?.formatter;
    const nameFmt = r.axisName?.formatter;
    return {
      ...r,
      ...(catText?.scriptFonts
        ? {
            axisName: {
              ...r.axisName,
              ...rich(catText, r.axisName),
              formatter: (name?: string, indicator?: unknown) =>
                paint(
                  typeof nameFmt === "function"
                    ? nameFmt(name, indicator as never)
                    : typeof nameFmt === "string"
                      ? nameFmt.replaceAll("{value}", name ?? "")
                      : (name ?? ""),
                  catText,
                  r.axisName,
                ),
            },
          }
        : {}),
      ...(valText?.scriptFonts
        ? {
            axisLabel: {
              ...r.axisLabel,
              ...rich(valText, r.axisLabel),
              formatter: (value: string | number, index: number, extra?: unknown) =>
                paint(
                  typeof labelFmt === "function"
                    ? labelFmt(value as never, index, extra as never)
                    : typeof labelFmt === "string"
                      ? labelFmt.replaceAll("{value}", String(value))
                      : typeof value === "number"
                        ? formatChartCommas(value)
                        : String(value),
                  valText,
                  r.axisLabel,
                ),
            },
          }
        : {}),
    };
  };
  const legend = (entry: ScrollableLegendComponentOption): ScrollableLegendComponentOption => {
    const settings = f.legend?.text;
    if (!settings?.scriptFonts) return entry;
    const formatter = entry.formatter;
    return {
      ...entry,
      textStyle: { ...entry.textStyle, ...rich(settings, entry.textStyle) },
      formatter: (name: string) =>
        paint(
          typeof formatter === "function"
            ? formatter(name)
            : typeof formatter === "string"
              ? formatter.replaceAll("{name}", name)
              : name,
          settings,
          entry.textStyle,
        ),
    };
  };
  return {
    ...option,
    ...(option.title && !Array.isArray(option.title) && f.title?.scriptFonts
      ? {
          title: {
            ...option.title,
            text: paint(option.title.text ?? "", f.title, option.title.textStyle),
            textStyle: { ...option.title.textStyle, ...rich(f.title, option.title.textStyle) },
          },
        }
      : {}),
    ...(option.legend
      ? { legend: Array.isArray(option.legend) ? option.legend.map(legend) : legend(option.legend) }
      : {}),
    ...(option.xAxis ? { xAxis: axes(option.xAxis, true) as EChartsOption["xAxis"] } : {}),
    ...(option.yAxis ? { yAxis: axes(option.yAxis, false) as EChartsOption["yAxis"] } : {}),
    ...(option.radar ? { radar: radarOption() } : {}),
  };
}
