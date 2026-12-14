import { describe, expect, test } from "vitest";
import type {
  EChartsOption,
  SeriesOption,
  XAXisComponentOption,
  YAXisComponentOption,
} from "echarts";
import type { ChartFormatSettings, ChartValueAxisFormat } from "@sheetcraft/core/chart-format";
import type { ChartData, ChartSeries, SheetChart } from "@sheetcraft/core/sheet-charts";
import type { CellNumberFormat } from "@sheetcraft/core/style";
import { init, type EChartsType } from "../../../modules/charts/chart-runtime";
import { createChartOption } from "../../../modules/charts/chart-option";
import {
  applyChartCommonFormat,
  chartBarGapRatios,
  resolveChartAxisIntervals,
} from "../../../modules/charts/chart-format-render";

type FixtureSeries = Omit<ChartSeries, "values"> & { values: readonly (number | null)[] };
type AxisOption = XAXisComponentOption | YAXisComponentOption;
type Rect = { x: number; y: number; width: number; height: number };
const dimensions = { width: 480, height: 300 };
const chart: SheetChart = {
  type: "column",
  range: null,
  title: "",
  headerRow: true,
  headerColumn: true,
  seriesBy: "columns",
  legend: false,
  labels: false,
  stacked: false,
  showHidden: false,
};

/** Complete, detached inputs catch renderer mutation without widening ChartData. */
function frozenData(
  entries: readonly FixtureSeries[],
  categories: readonly string[] = ["Alpha", "Beta"],
): ChartData {
  const data: ChartData = {
    categories: [...categories],
    series: entries.map((entry) => ({
      ...entry,
      values: [...entry.values],
      ...(entry.numberFormat ? { numberFormat: { ...entry.numberFormat } } : {}),
    })),
    records: [],
    diagnostics: [],
  };
  for (const entry of data.series) {
    Object.freeze(entry.values);
    if (entry.numberFormat) Object.freeze(entry.numberFormat);
    Object.freeze(entry);
  }
  Object.freeze(data.categories);
  Object.freeze(data.series);
  Object.freeze(data.records);
  Object.freeze(data.diagnostics);
  return Object.freeze(data);
}

const data = frozenData([
  { id: "a", colorIndex: 0, name: "Duplicate", values: [40, 70] },
  { id: "b", colorIndex: 1, name: "Duplicate", values: [60, 90] },
]);

function sourceChart(entries: readonly FixtureSeries[], changes: Partial<SheetChart>): SheetChart {
  return {
    ...chart,
    source: {
      kind: "series",
      categories: { kind: "generated" },
      series: entries.map((entry, index) => ({
        id: entry.id ?? `series-${index}`,
        colorIndex: entry.colorIndex ?? index,
        name: { kind: "literal", text: entry.name },
        values: {
          kind: "literal",
          values: entry.values.filter((value): value is number => value !== null),
        },
      })),
    },
    ...changes,
  };
}

function axes(option: EChartsOption, dimension: "xAxis" | "yAxis"): AxisOption[] {
  const entries = option[dimension];
  return entries ? (Array.isArray(entries) ? entries : [entries]) : [];
}

function axis(option: EChartsOption, dimension: "xAxis" | "yAxis", index = 0): AxisOption {
  const entry = axes(option, dimension)[index];
  if (!entry) throw new Error(`Missing ${dimension} ${index}.`);
  return entry;
}

function series(option: EChartsOption): SeriesOption[] {
  const entries = option.series;
  return entries ? (Array.isArray(entries) ? entries : [entries]) : [];
}

function axisLabel(option: AxisOption, value: number): string {
  if (option.type !== "value") throw new Error("Expected a value axis.");
  const formatter = option.axisLabel?.formatter;
  if (typeof formatter !== "function") throw new Error("Missing numeric label formatter.");
  return formatter(value, 0, null);
}

function render(option: EChartsOption, inspect: (instance: EChartsType, svg: Document) => void) {
  const instance = init(null, undefined, { renderer: "svg", ssr: true, ...dimensions });
  try {
    instance.setOption(option);
    const markup = instance.renderToSVGString();
    expect(markup).toContain("<svg");
    expect(markup).not.toMatch(/(?:NaN|Infinity)/);
    // happy-dom's XML parser does not admit ECharts' CSS CDATA; HTML preserves SVG nodes.
    inspect(instance, new DOMParser().parseFromString(markup, "text/html"));
  } finally {
    instance.dispose();
  }
}

function renderedRects(instance: EChartsType, fill: string): Rect[] {
  return instance
    .getZr()
    .storage.getDisplayList(true)
    .filter((element) => element.type === "rect" && element.style.fill === fill)
    .map((element) => {
      const rect = element.getBoundingRect().clone();
      const transform = element.getComputedTransform();
      if (transform) rect.applyTransform(transform);
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
}

function textRect(instance: EChartsType, text: string): Rect {
  const element = instance
    .getZr()
    .storage.getDisplayList(true)
    .find((entry) => entry.type === "tspan" && entry.style.text === text);
  if (!element) throw new Error(`Missing rendered text ${text}.`);
  const rect = element.getBoundingRect().clone();
  const transform = element.getComputedTransform();
  if (transform) rect.applyTransform(transform);
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

function firstRect(rectangles: readonly Rect[]): Rect {
  const rect = rectangles[0];
  if (!rect) throw new Error("Missing rendered bar.");
  return rect;
}

function textElements(svg: Document): Element[] {
  return Array.from(svg.querySelectorAll("text"));
}

describe("common chart formatting renderer", () => {
  test("title styling preserves an untouched value-axis formatter and actual numeric labels", () => {
    const large = frozenData([{ name: "Large", values: [1000, 1500] }]);
    const before = createChartOption({ ...chart, title: "Sales" }, large, dimensions);
    const after = createChartOption(
      { ...chart, title: "Sales", format: { title: { color: "#ff0000", fontSize: 20 } } },
      large,
      dimensions,
    );
    expect(axis(after, "yAxis").axisLabel?.formatter).toBe(
      axis(before, "yAxis").axisLabel?.formatter,
    );
    let baseline: string[] = [];
    render(before, (_instance, svg) => {
      baseline = textElements(svg).map((node) => node.textContent ?? "");
    });
    expect(baseline.some((label) => /^1,\d{3}$/.test(label))).toBe(true);
    render(after, (_instance, svg) => {
      expect(textElements(svg).map((node) => node.textContent ?? "")).toEqual(baseline);
    });
  });

  test("no format returns the exact original option and leaves frozen data untouched", () => {
    const original = createChartOption(chart, data, dimensions);
    const snapshot = JSON.stringify(data);
    Object.freeze(original);
    expect(applyChartCommonFormat(original, chart, data)).toBe(original);
    expect(JSON.stringify(data)).toBe(snapshot);
    expect(Object.isFrozen(data)).toBe(true);
    expect(data.series.every((entry) => Object.isFrozen(entry.values))).toBe(true);
    expect(original).toMatchObject({
      xAxis: { type: "category", data: ["Alpha", "Beta"] },
      yAxis: { type: "value" },
      series: [
        { type: "bar", id: "a", data: [40, 70], itemStyle: { color: "#2563eb" } },
        { type: "bar", id: "b", data: [60, 90], itemStyle: { color: "#16a34a" } },
      ],
    });
    render(original, (_instance, svg) => {
      expect(textElements(svg).map((entry) => entry.textContent)).toContain("Alpha");
    });
  });

  test("20..180 bounds, 40 major and 8 minor units produce real matching SVG ticks", () => {
    const settings: ChartValueAxisFormat = { min: 20, max: 180, majorUnit: 40, minorUnit: 8 };
    expect(resolveChartAxisIntervals(settings, [40, 90])).toEqual({
      min: 20,
      max: 180,
      interval: 40,
      minorDivisions: 5,
    });
    const option = createChartOption({ ...chart, format: { valueAxis: settings } }, data);
    expect(axis(option, "yAxis")).toMatchObject({
      min: 20,
      max: 180,
      interval: 40,
      minorTick: { show: true, splitNumber: 5 },
      minorSplitLine: { show: true },
    });
    render(option, (instance, svg) => {
      const labels = textElements(svg).map((entry) => entry.textContent);
      for (const value of [20, 60, 100, 140, 180]) expect(labels).toContain(String(value));
      const horizontalGridLines = instance
        .getZr()
        .storage.getDisplayList(true)
        .filter((entry) => entry.type === "line")
        .map((entry) => entry.getBoundingRect())
        // ZRender expands line bounds by its five-pixel stroke hit-test threshold.
        .filter((rect) => rect.width > 300 && rect.height < 10);
      for (let value = 28; value < 180; value += 8) {
        const pixel = instance.convertToPixel({ yAxisIndex: 0 }, value);
        expect(
          horizontalGridLines.some((rect) => Math.abs(rect.y + rect.height / 2 - pixel) < 1),
        ).toBe(true);
      }
      expect(instance.convertToPixel({ yAxisIndex: 0 }, 180)).toBeLessThan(
        instance.convertToPixel({ yAxisIndex: 0 }, 20),
      );
    });
  });

  test("reversed value scale moves category labels to the top and category reversal is real", () => {
    const option = createChartOption(
      {
        ...chart,
        format: {
          valueAxis: { min: 0, max: 100, reverse: true },
          categoryAxis: { reverse: true, text: { color: "#765432" } },
        },
      },
      data,
    );
    expect(axis(option, "yAxis").inverse).toBe(true);
    expect(axis(option, "xAxis")).toMatchObject({
      inverse: true,
      position: "top",
      axisLine: { onZero: false },
    });
    render(option, (instance, svg) => {
      const top = instance.convertToPixel({ yAxisIndex: 0 }, 0);
      expect(top).toBeLessThan(instance.convertToPixel({ yAxisIndex: 0 }, 100));
      expect(instance.convertToPixel({ xAxisIndex: 0 }, "Alpha")).toBeGreaterThan(
        instance.convertToPixel({ xAxisIndex: 0 }, "Beta"),
      );
      expect(textRect(instance, "Alpha").y).toBeLessThan(top);
      expect(
        textElements(svg)
          .find((entry) => entry.textContent === "Alpha")
          ?.getAttribute("fill"),
      ).toBe("#765432");
    });
  });

  test("one decimal and source-linked formats change text while values remain numeric", () => {
    const oneDecimal: CellNumberFormat = { kind: "number", fractionDigits: 1, useGrouping: false };
    const sourced = frozenData([
      { id: "a", name: "A", values: [20, 80], numberFormat: oneDecimal },
      { id: "b", name: "B", values: [40, 60], numberFormat: oneDecimal },
    ]);
    const manual = createChartOption(
      {
        ...chart,
        format: {
          valueAxis: {
            min: 0,
            max: 100,
            majorUnit: 20,
            numberFormat: oneDecimal,
            linkedToSource: false,
          },
        },
      },
      data,
    );
    expect(axisLabel(axis(manual, "yAxis"), 20)).toBe("20.0");
    expect(series(manual)[0]).toMatchObject({ data: [40, 70] });
    const linked = createChartOption(
      {
        ...chart,
        format: {
          valueAxis: {
            min: 0,
            max: 100,
            majorUnit: 20,
            linkedToSource: true,
            numberFormat: { kind: "percent", fractionDigits: 0 },
          },
        },
      },
      sourced,
    );
    expect(axisLabel(axis(linked, "yAxis"), 20)).toBe("20.0");
    render(linked, (instance, svg) => {
      expect(textElements(svg).map((entry) => entry.textContent)).toContain("20.0");
      expect(instance.convertToPixel({ yAxisIndex: 0 }, 80)).toBeLessThan(
        instance.convertToPixel({ yAxisIndex: 0 }, 20),
      );
    });
    const mixed = frozenData([
      { id: "a", name: "A", values: [20, 80], numberFormat: oneDecimal },
      {
        id: "b",
        name: "B",
        values: [40, 60],
        numberFormat: { kind: "percent", fractionDigits: 0 },
      },
    ]);
    expect(
      axisLabel(
        axis(
          createChartOption({ ...chart, format: { valueAxis: { linkedToSource: true } } }, mixed),
          "yAxis",
        ),
        20,
      ),
    ).toBe("20");
    expect(
      axisLabel(
        axis(
          createChartOption(
            { ...chart, format: { valueAxis: { linkedToSource: false } } },
            sourced,
          ),
          "yAxis",
        ),
        20,
      ),
    ).toBe("20");
  });

  test("custom negative sections paint the actual SVG tick labels in their section colors", () => {
    const option = createChartOption(
      {
        ...chart,
        format: {
          valueAxis: {
            min: -10,
            max: 10,
            majorUnit: 5,
            numberFormat: { kind: "custom", code: '[Green]0.0;[Red](0.0);[Blue]"zero"' },
            text: { color: "#654321" },
          },
        },
      },
      frozenData([{ name: "Signed", values: [-10, 10] }]),
    );
    expect(axisLabel(axis(option, "yAxis"), -5)).toBe("(5.0)");
    render(option, (_instance, svg) => {
      const labels = textElements(svg);
      expect(labels.find((entry) => entry.textContent === "(5.0)")?.getAttribute("fill")).toBe(
        "red",
      );
      expect(labels.find((entry) => entry.textContent === "5.0")?.getAttribute("fill")).toBe(
        "green",
      );
      expect(labels.find((entry) => entry.textContent === "zero")?.getAttribute("fill")).toBe(
        "blue",
      );
    });
  });

  test.each(["column", "bar"])(
    "%s gap 50 and overlap 50 produce actual widths and half-overlap",
    (type) => {
      const orientation: SheetChart["type"] = type === "bar" ? "bar" : "column";
      expect(chartBarGapRatios(2, 50, 50)).toEqual({ barGap: "-50%", barCategoryGap: "25%" });
      const option = createChartOption(
        {
          ...chart,
          type: orientation,
          format: {
            bar: { gapWidth: 50, overlap: 50 },
            series: [
              { id: "a", color: "#112233" },
              { id: "b", color: "#445566" },
            ],
          },
        },
        data,
      );
      expect(series(option)).toMatchObject([
        { id: "a", barGap: "-50%", barCategoryGap: "25%" },
        { id: "b", barGap: "-50%", barCategoryGap: "25%" },
      ]);
      render(option, (instance) => {
        const a = renderedRects(instance, "#112233");
        const b = renderedRects(instance, "#445566");
        expect(a).toHaveLength(2);
        expect(b).toHaveLength(2);
        const categoryDimension = orientation === "bar" ? "yAxis" : "xAxis";
        const band = Math.abs(
          instance.convertToPixel({ [categoryDimension + "Index"]: 0 }, "Beta") -
            instance.convertToPixel({ [categoryDimension + "Index"]: 0 }, "Alpha"),
        );
        const position = (rect: Rect) => (orientation === "bar" ? rect.y : rect.x);
        const width = (rect: Rect) => (orientation === "bar" ? rect.height : rect.width);
        a.sort((left, right) => position(left) - position(right));
        b.sort((left, right) => position(left) - position(right));
        const first = firstRect(a),
          second = firstRect(b),
          next = a[1];
        if (!next) throw new Error("Missing second category.");
        expect(width(first)).toBeCloseTo(band / 2, 5);
        expect(width(second)).toBeCloseTo(width(first), 5);
        expect(Math.abs(position(second) - position(first))).toBeCloseTo(width(first) / 2, 5);
        const categoryEnd = Math.max(
          position(first) + width(first),
          position(second) + width(second),
        );
        const nextStart = Math.min(position(next), position(b[1] ?? next));
        expect(nextStart - categoryEnd).toBeCloseTo(width(first) / 2, 5);
      });
    },
  );

  test("primary and secondary columns use independent value scales with actual category overlay", () => {
    const scaled = frozenData([
      { id: "a", colorIndex: 0, name: "Duplicate", values: [20, 80] },
      { id: "b", colorIndex: 1, name: "Duplicate", values: [200, 800] },
    ]);
    const option = createChartOption(
      sourceChart(scaled.series, {
        format: {
          valueAxis: { min: 0, max: 100, majorUnit: 20 },
          secondaryValueAxis: { min: 0, max: 1000, majorUnit: 200 },
          series: [
            { id: "a", color: "#112233" },
            { id: "b", axis: "secondary", color: "#445566" },
          ],
        },
      }),
      scaled,
    );
    expect(axes(option, "yAxis")).toHaveLength(2);
    expect(axes(option, "xAxis")).toHaveLength(2);
    expect(axis(option, "xAxis", 1).show).toBe(false);
    expect(series(option)).toMatchObject([
      { id: "a", yAxisIndex: 0, xAxisIndex: 0, itemStyle: { color: "#112233" } },
      { id: "b", yAxisIndex: 1, xAxisIndex: 1, itemStyle: { color: "#445566" } },
    ]);
    render(option, (instance, svg) => {
      expect(instance.convertToPixel({ yAxisIndex: 0 }, 80)).toBeCloseTo(
        instance.convertToPixel({ yAxisIndex: 1 }, 800),
        5,
      );
      expect(instance.convertToPixel({ yAxisIndex: 0 }, 80)).not.toBeCloseTo(
        instance.convertToPixel({ yAxisIndex: 1 }, 80),
        1,
      );
      const a = renderedRects(instance, "#112233");
      const b = renderedRects(instance, "#445566");
      expect(a).toHaveLength(2);
      expect(b).toHaveLength(2);
      for (let index = 0; index < 2; index++) {
        const primary = a[index],
          secondary = b[index];
        if (!primary || !secondary) throw new Error("Missing overlay bars.");
        expect(secondary.x).toBeCloseTo(primary.x, 5);
        expect(secondary.width).toBeCloseTo(primary.width, 5);
        expect(secondary.y).toBeCloseTo(primary.y, 5);
        expect(secondary.height).toBeCloseTo(primary.height, 5);
      }
      expect(textElements(svg).map((entry) => entry.textContent)).toContain("1000");
    });
  });

  test("stable ID styles survive reorder, removal and dormant-source restoration", () => {
    const format: ChartFormatSettings = {
      series: [
        { id: "a", color: "#aa0000", strokeWidth: 5, smooth: true, markers: false },
        {
          id: "b",
          axis: "secondary",
          color: "#0000bb",
          strokeWidth: 2,
          smooth: false,
          markers: true,
        },
        { id: "dormant", axis: "secondary", color: "#00cc00", strokeWidth: 7, markers: false },
      ],
    };
    const snapshot = JSON.stringify(format);
    const a = data.series[0],
      b = data.series[1];
    if (!a || !b) throw new Error("Missing fixture series.");
    const cases: readonly (readonly FixtureSeries[])[] = [
      [a, b],
      [b, a],
      [a],
      [{ id: "dormant", colorIndex: 5, name: "Duplicate", values: [10, 30] }, a],
    ];
    for (const entries of cases) {
      const current = frozenData(entries);
      const option = createChartOption(sourceChart(entries, { type: "line", format }), current);
      expect(series(option).map((entry) => entry.id)).toEqual(entries.map((entry) => entry.id));
      for (const entry of series(option)) {
        if (entry.type !== "line") throw new Error("Expected a line series.");
        const settings = format.series?.find((item) => item.id === entry.id);
        if (!settings) throw new Error("Missing stable-ID settings.");
        expect(entry.lineStyle).toMatchObject({
          color: settings.color,
          width: settings.strokeWidth,
        });
        expect(entry.showSymbol).toBe(settings.markers);
        expect(entry.yAxisIndex).toBe(settings.axis === "secondary" ? 1 : 0);
      }
      expect(axes(option, "yAxis")).toHaveLength(entries.some((entry) => entry.id !== "a") ? 2 : 1);
      render(option, (_instance, svg) => {
        for (const entry of entries) {
          const settings = format.series?.find((item) => item.id === entry.id);
          expect(
            svg.querySelector(
              `path[stroke="${settings?.color}"][stroke-width="${settings?.strokeWidth}"]`,
            ),
          ).not.toBeNull();
        }
      });
    }
    const empty = createChartOption(sourceChart([], { type: "line", format }), frozenData([], []));
    expect(empty).toEqual({ animation: false, backgroundColor: "#ffffff", series: [] });
    expect(JSON.stringify(format)).toBe(snapshot);
  });

  test("scatter X values and source formatting are excluded from the formatted Y axis", () => {
    const scatter = frozenData([
      {
        id: "x",
        name: "X",
        values: [1000, 2000],
        numberFormat: { kind: "number", fractionDigits: 0 },
      },
      { id: "y", name: "Y", values: [2, 4], numberFormat: { kind: "number", fractionDigits: 1 } },
    ]);
    const option = createChartOption(
      {
        ...chart,
        type: "scatter",
        format: {
          valueAxis: { minorUnit: 1, linkedToSource: true },
          categoryAxis: { reverse: true, title: "Ignored category" },
          series: [
            { id: "x", axis: "secondary" },
            { id: "y", axis: "secondary" },
          ],
        },
      },
      scatter,
    );
    expect(axis(option, "yAxis")).toMatchObject({ min: 0, max: 4, interval: 1 });
    expect(axes(option, "yAxis")).toHaveLength(1);
    expect(axis(option, "xAxis").inverse).toBeUndefined();
    expect(axis(option, "xAxis").name).toBeUndefined();
    expect(axisLabel(axis(option, "xAxis"), 1000)).toBe("1,000");
    expect(axisLabel(axis(option, "yAxis"), 2)).toBe("2.0");
    expect(series(option)).toMatchObject([
      {
        type: "scatter",
        data: [
          [1000, 2],
          [2000, 4],
        ],
      },
    ]);
    render(option, (instance, svg) => {
      expect(textElements(svg).map((entry) => entry.textContent)).toContain("2.0");
      expect(instance.convertToPixel({ yAxisIndex: 0 }, 4)).toBeLessThan(
        instance.convertToPixel({ yAxisIndex: 0 }, 2),
      );
    });
  });

  test("radar applies per-ID line and marker styles to real SVG polygons after reorder", () => {
    const radar = frozenData(
      [
        { id: "b", colorIndex: 1, name: "Duplicate", values: [40, 70, 60] },
        { id: "a", colorIndex: 0, name: "Duplicate", values: [60, 90, 70] },
      ],
      ["Alpha", "Beta", "Gamma"],
    );
    const option = createChartOption(
      sourceChart(radar.series, {
        type: "radar",
        format: {
          series: [
            { id: "a", color: "#aa0000", strokeWidth: 5, markers: false },
            { id: "b", color: "#0000bb", strokeWidth: 3, markers: true },
            { id: "dormant", color: "#00cc00", strokeWidth: 7 },
          ],
        },
      }),
      radar,
    );
    const entry = series(option)[0];
    if (!entry || entry.type !== "radar") throw new Error("Expected radar series.");
    expect(entry.data).toMatchObject([
      {
        id: "b",
        itemStyle: { color: "#0000bb" },
        lineStyle: { color: "#0000bb", width: 3 },
        symbol: "circle",
      },
      {
        id: "a",
        itemStyle: { color: "#aa0000" },
        lineStyle: { color: "#aa0000", width: 5 },
        symbol: "none",
      },
    ]);
    render(option, (_instance, svg) => {
      expect(svg.querySelector('polyline[stroke="#aa0000"][stroke-width="5"]')).not.toBeNull();
      expect(svg.querySelector('polyline[stroke="#0000bb"][stroke-width="3"]')).not.toBeNull();
      expect(svg.querySelectorAll('[fill="#aa0000"]')).toHaveLength(0);
      expect(svg.querySelectorAll('[fill="#0000bb"]')).toHaveLength(3);
      expect(svg.querySelector('[stroke="#00cc00"]')).toBeNull();
    });
  });
});

describe("chart axis numeric budget", () => {
  test("one-sided bounds outside source values retain a finite automatic opposite bound", () => {
    expect(resolveChartAxisIntervals({ min: 1000 }, [60, 100])).toEqual({ max: 1100 });
    expect(resolveChartAxisIntervals({ max: -100 }, [60, 100])).toEqual({ min: -110 });
    expect(
      createChartOption({ ...chart, format: { valueAxis: { min: 1000 } } }, data).yAxis,
    ).toMatchObject({ min: 1000, max: 1100 });
  });

  test("styles alone keep automatic scale and minor-only settings derive an exact subdivision", () => {
    expect(resolveChartAxisIntervals({ text: { color: "#123456" } }, [-40, 90])).toEqual({});
    const result = resolveChartAxisIntervals({ min: 20, max: 180, minorUnit: 8 }, [40, 90]);
    expect(result).toMatchObject({ min: 20, max: 180 });
    expect(result.interval).toBeGreaterThan(0);
    expect(result.interval! / 8).toBe(result.minorDivisions);
  });

  test("2048 ticks are accepted and the next major or minor tick is rejected", () => {
    expect(resolveChartAxisIntervals({ min: 0, max: 2047, majorUnit: 1 }, [1])).toEqual({
      min: 0,
      max: 2047,
      interval: 1,
    });
    expect(() => resolveChartAxisIntervals({ min: 0, max: 2048, majorUnit: 1 }, [1])).toThrow(
      /2048-tick/,
    );
    expect(() =>
      resolveChartAxisIntervals({ min: 0, max: 2048, majorUnit: 100, minorUnit: 1 }, [1]),
    ).toThrow(/2048-tick/);
    expect(() => resolveChartAxisIntervals({ majorUnit: 1 }, [2047.1])).toThrow(/2048-tick/);
  });

  test("nonfinite values, tiny unsafe units, extreme spans and invalid subdivisions fail closed", () => {
    for (const value of [NaN, Infinity, -Infinity]) {
      expect(() => resolveChartAxisIntervals({}, [value])).toThrow(RangeError);
    }
    const unsafe: ChartValueAxisFormat[] = [
      { min: -Number.MAX_VALUE, max: Number.MAX_VALUE, majorUnit: Number.MAX_VALUE },
      { min: Number.MAX_VALUE },
      { majorUnit: Number.MIN_VALUE },
      { minorUnit: Number.MIN_VALUE },
      { min: 10, max: 10 },
      { majorUnit: 0 },
      { majorUnit: 5, minorUnit: 2 },
      { majorUnit: 101, minorUnit: 1 },
      { majorUnit: 1, minorUnit: 2 },
    ];
    for (const settings of unsafe) {
      expect(() => resolveChartAxisIntervals(settings, [0, 100])).toThrow(RangeError);
    }
    const hugeStack = frozenData([
      { id: "a", name: "A", values: [Number.MAX_VALUE, 0] },
      { id: "b", name: "B", values: [Number.MAX_VALUE, 0] },
    ]);
    expect(() => createChartOption({ ...chart, stacked: true, format: {} }, hugeStack)).toThrow(
      /finite axis budget/,
    );
    expect(() =>
      createChartOption(
        { ...chart, format: {} },
        frozenData([{ name: "Nonfinite", values: [Infinity, 0] }]),
      ),
    ).toThrow(RangeError);
  });
});

describe("ordinary line marker point sizes", () => {
  test("maps explicit points to CSS pixels by stable ID through reorder/filter and renders actual SVG symbols", () => {
    const format: ChartFormatSettings = {
      series: [
        { id: "a", color: "#aa0000", markers: true, markerSizePt: 5 },
        { id: "b", color: "#0000bb", markers: true, markerSizePt: 9 },
        { id: "dormant", markerSizePt: 72 },
      ],
    };
    for (const entries of [data.series, [...data.series].reverse(), [data.series[1]!]]) {
      const source = sourceChart(data.series, { type: "line", format });
      const option = createChartOption(source, frozenData(entries), dimensions);
      const projected = series(option);
      for (const entry of projected) {
        if (entry.type !== "line") throw new Error("Expected line series");
        expect(entry.symbolSize).toBe(entry.id === "a" ? 20 / 3 : 12);
      }
      render(option, (instance, svg) => {
        for (const entry of entries) {
          const fill = entry.id === "a" ? "#aa0000" : "#0000bb";
          expect(svg.querySelectorAll(`[fill="${fill}"]`)).toHaveLength(2);
          const symbols = instance
            .getZr()
            .storage.getDisplayList(true)
            .filter((item) => item.style.fill === fill);
          expect(symbols).toHaveLength(2);
          for (const symbol of symbols) {
            // ECharts circle geometry is a unit-diameter path scaled by symbolSize / 2.
            const transform = symbol.getComputedTransform();
            expect(transform).not.toBeNull();
            expect(Math.abs(transform![0]!) * 2).toBeCloseTo(entry.id === "a" ? 20 / 3 : 12);
            expect(Math.abs(transform![3]!) * 2).toBeCloseTo(entry.id === "a" ? 20 / 3 : 12);
          }
        }
      });
    }
  });

  test("absence keeps legacy defaults and hidden markers never paint the dormant size", () => {
    const source = sourceChart(data.series, { type: "line" });
    const original = createChartOption(source, data, dimensions);
    const baseline = series(original);
    for (const entry of baseline) expect(entry).not.toHaveProperty("symbolSize");
    const hidden = createChartOption(
      {
        ...source,
        format: {
          series: [
            { id: "a", color: "#aa0000", markers: false, markerSizePt: 72 },
            { id: "b", color: "#0000bb", markers: true, markerSizePt: 9 },
          ],
        },
      },
      data,
      dimensions,
    );
    expect(series(hidden)).toMatchObject([
      { id: "a", symbol: "none", showSymbol: false, symbolSize: 96 },
      { id: "b", symbol: "circle", showSymbol: true, symbolSize: 12 },
    ]);
    render(hidden, (_instance, svg) => {
      expect(svg.querySelectorAll('[fill="#aa0000"]')).toHaveLength(0);
      expect(svg.querySelectorAll('[fill="#0000bb"]')).toHaveLength(2);
    });
  });

  test.each(["column", "bar", "area", "radar", "combo"] as const)(
    "retains but does not render dormant sizes on %s",
    (type) => {
      const format: ChartFormatSettings = { series: [{ id: "a", markerSizePt: 9 }] };
      const option = createChartOption(
        sourceChart(data.series, { type, format }),
        data,
        dimensions,
      );
      for (const entry of series(option)) {
        expect(entry).not.toHaveProperty("symbolSize");
        if (entry.type === "radar")
          for (const item of entry.data ?? []) expect(item).not.toHaveProperty("symbolSize");
      }
      expect(format.series?.[0]?.markerSizePt).toBe(9);
    },
  );
});

describe("ordinary line circle/square marker geometry", () => {
  test("stable IDs retain circle/square geometry and equal point diameters through reorder/filter", () => {
    const format: ChartFormatSettings = {
      series: [
        { id: "a", color: "#aa0000", markers: true, markerSizePt: 9, markerSymbol: "square" },
        { id: "b", color: "#0000bb", markers: true, markerSizePt: 9, markerSymbol: "circle" },
        { id: "dormant", markerSymbol: "square" },
      ],
    };
    for (const entries of [data.series, [...data.series].reverse(), [data.series[1]!]]) {
      const option = createChartOption(
        sourceChart(data.series, { type: "line", format }),
        frozenData(entries),
        dimensions,
      );
      for (const entry of series(option)) {
        expect(entry).toMatchObject({
          symbol: entry.id === "a" ? "rect" : "circle",
          symbolSize: 12,
        });
      }
      render(option, (instance, svg) => {
        for (const entry of entries) {
          const fill = entry.id === "a" ? "#aa0000" : "#0000bb";
          const paths = [...svg.querySelectorAll(`path[fill="${fill}"]`)];
          expect(paths).toHaveLength(2);
          for (const path of paths) {
            const d = path.getAttribute("d");
            if (entry.id === "a") {
              expect(d).toMatch(/[LlHhVv]/);
              expect(d).not.toMatch(/[AaCcQq]/);
            } else expect(d).toMatch(/[Aa]/);
          }
          const symbols = instance
            .getZr()
            .storage.getDisplayList(true)
            .filter((item) => item.style.fill === fill);
          for (const symbol of symbols) {
            const bounds = symbol.getBoundingRect().clone();
            bounds.applyTransform(symbol.getComputedTransform()!);
            expect(bounds.width).toBeCloseTo(12);
            expect(bounds.height).toBeCloseTo(12);
          }
        }
      });
    }
  });

  test("absent shape leaves legacy defaults untouched; shape-only edits never synthesize a size", () => {
    const source = sourceChart(data.series, { type: "line" });
    for (const entry of series(createChartOption(source, data, dimensions))) {
      expect(entry).not.toHaveProperty("symbol");
      expect(entry).not.toHaveProperty("symbolSize");
    }
    for (const markerSymbol of ["circle", "square"] as const) {
      const option = createChartOption(
        {
          ...source,
          format: { series: [{ id: "a", markerSymbol }] },
        },
        data,
        dimensions,
      );
      expect(series(option)[0]).toMatchObject({
        symbol: markerSymbol === "square" ? "rect" : "circle",
        showSymbol: true,
      });
      expect(series(option)[0]).not.toHaveProperty("symbolSize");
      expect(series(option)[1]).not.toHaveProperty("symbol");
    }
  });

  test.each([false, undefined])(
    "hidden per-series or subtype markers never paint saved square shape (%s)",
    (markers) => {
      const option = createChartOption(
        sourceChart(data.series, {
          type: "line",
          presentation: { lineMarkers: false },
          format: {
            series: [
              {
                id: "a",
                color: "#aa0000",
                markerSymbol: "square",
                markerSizePt: 9,
                ...(markers === undefined ? {} : { markers }),
              },
            ],
          },
        }),
        data,
        dimensions,
      );
      expect(series(option)[0]).toMatchObject({
        symbol: "none",
        showSymbol: false,
        symbolSize: 12,
      });
      render(option, (_instance, svg) =>
        expect(svg.querySelectorAll('[fill="#aa0000"]')).toHaveLength(0),
      );
    },
  );

  test("explicit visibility overrides a markerless subtype without losing the saved square", () => {
    const option = createChartOption(
      sourceChart(data.series, {
        type: "line",
        presentation: { lineMarkers: false },
        format: { series: [{ id: "a", markers: true, markerSymbol: "square", markerSizePt: 9 }] },
      }),
      data,
      dimensions,
    );
    expect(series(option)[0]).toMatchObject({ symbol: "rect", showSymbol: true, symbolSize: 12 });
  });

  test("native legend uses square keys but does not grow with the point diameter", () => {
    const nativeKey = (markerSizePt: number) => {
      const option = createChartOption(
        sourceChart(data.series, {
          type: "line",
          legend: true,
          format: {
            series: [
              { id: "a", color: "#aa0000", markers: true, markerSymbol: "square", markerSizePt },
            ],
          },
        }),
        data,
        dimensions,
      );
      let legendPath = "";
      render(option, (_instance, svg) => {
        const paths = [...svg.querySelectorAll('path[fill="#aa0000"]')];
        expect(paths).toHaveLength(3);
        // Native line legends add one normalized key after the plotted symbols.
        const key = paths.at(-1)!;
        legendPath = key.getAttribute("d")!;
        expect(legendPath).toMatch(/[LlHhVv]/);
        expect(legendPath).not.toMatch(/[AaCcQq]/);
      });
      return legendPath;
    };
    expect(nativeKey(72)).toBe(nativeKey(9));
  });

  test.each(["column", "bar", "area", "radar", "combo"] as const)(
    "retains but does not render square geometry for %s",
    (type) => {
      const source = sourceChart(data.series, { type, format: {} });
      const baseline = createChartOption(source, data, dimensions);
      const shaped = createChartOption(
        {
          ...source,
          format: { series: [{ id: "a", markerSymbol: "square" }] },
        },
        data,
        dimensions,
      );
      // Formatter closures are created per option; compare their unchanged data projection.
      expect(JSON.stringify(series(shaped))).toBe(JSON.stringify(series(baseline)));
    },
  );
});

describe("scatter xValueAxis and radar axis formatting", () => {
  test("scatter and bubble xValueAxis applies bounds, units, titles, reverse, gridlines, and number formatting", () => {
    const scatterData = frozenData([
      {
        id: "x",
        name: "Time",
        values: [1000, 3000],
        numberFormat: { kind: "number", fractionDigits: 0 },
      },
      { id: "y", name: "Score", values: [10, 50] },
    ]);
    const option = createChartOption(
      {
        ...chart,
        type: "scatter",
        format: {
          xValueAxis: {
            min: 0,
            max: 4000,
            majorUnit: 1000,
            minorUnit: 250,
            reverse: true,
            title: "Elapsed (K)",
            titleRotation: 0,
            displayUnit: "thousands",
            majorGridlines: false,
            minorGridlines: true,
            numberFormat: { kind: "number", fractionDigits: 1 },
            linkedToSource: false,
            text: { color: "#112233", fontSize: 13 },
            line: { stroke: "#445566", strokeWidth: 2 },
          },
        },
      },
      scatterData,
      dimensions,
    );
    const x = axis(option, "xAxis");
    expect(x).toMatchObject({
      type: "value",
      min: 0,
      max: 4000,
      interval: 1000,
      inverse: true,
      name: "Elapsed (K)",
      nameRotate: 0,
      splitLine: { show: false },
      minorSplitLine: { show: true },
      minorTick: { show: true, splitNumber: 4 },
      axisLine: { show: true, lineStyle: { color: "#445566", width: 2 } },
      axisLabel: { color: expect.any(Function), fontSize: 13 },
    });
    expect(axisLabel(x, 2000)).toBe("2.0");
    render(option, (instance, svg) => {
      const texts = textElements(svg).map((entry) => entry.textContent);
      expect(texts).toContain("Elapsed (K)");
      expect(texts).toContain("2.0");
      expect(instance.convertToPixel({ xAxisIndex: 0 }, 3000)).toBeLessThan(
        instance.convertToPixel({ xAxisIndex: 0 }, 1000),
      );
    });

    const bubbleData = frozenData([
      { id: "y", name: "Y", values: [20, 40] },
      { id: "size", name: "Size", values: [5, 10] },
    ]);
    const bubbleOpt = createChartOption(
      {
        ...chart,
        type: "bubble",
        format: { xValueAxis: { min: 0, max: 5, majorUnit: 1 } },
      },
      bubbleData,
      dimensions,
    );
    expect(axis(bubbleOpt, "xAxis")).toMatchObject({
      type: "value",
      boundaryGap: ["8%", "8%"],
      min: 0,
      max: 5,
      interval: 1,
    });
  });

  test("radar chart wires plot area, categoryAxis, and valueAxis formatting into option and SVG", () => {
    const radarData = frozenData(
      [
        { id: "a", name: "Plan", values: [40, 80, 60] },
        { id: "b", name: "Actual", values: [30, 50, 70] },
      ],
      ["Speed", "Quality", "Cost"],
    );
    const option = createChartOption(
      sourceChart(radarData.series, {
        type: "radar",
        format: {
          plot: { fill: "#eef2ff", stroke: "#cbd5e1", strokeWidth: 2 },
          categoryAxis: {
            show: true,
            reverse: true,
            labelAngle: 15,
            text: { color: "#1e293b", bold: true, fontSize: 13 },
          },
          valueAxis: {
            show: true,
            min: 0,
            max: 100,
            majorUnit: 25,
            majorGridlines: true,
            numberFormat: { kind: "percent", fractionDigits: 0 },
            linkedToSource: false,
            text: { color: "#0f172a" },
            line: { stroke: "#334155", strokeWidth: 2 },
          },
        },
      }),
      radarData,
      dimensions,
    );
    const radar = Array.isArray(option.radar) ? option.radar[0]! : option.radar!;
    expect(radar).toMatchObject({
      clockwise: false,
      splitNumber: 4,
      splitArea: { show: true, areaStyle: { color: ["#eef2ff"] } },
      splitLine: { show: true, lineStyle: { color: "#cbd5e1", width: 2 } },
      axisName: { show: true, rotate: 15, color: "#1e293b", fontWeight: "bold", fontSize: 13 },
      axisLine: { show: true, lineStyle: { color: "#334155", width: 2 } },
      axisLabel: { show: true },
    });
    expect(radar.indicator).toEqual([
      { name: "Speed", min: 0, max: 100 },
      { name: "Quality", min: 0, max: 100 },
      { name: "Cost", min: 0, max: 100 },
    ]);
    const formatter = radar.axisLabel?.formatter as (v: number) => string;
    expect(formatter(0.5)).toBe("50%");
    render(option, (_instance, svg) => {
      const texts = textElements(svg).map((entry) => entry.textContent);
      expect(texts).toContain("Speed");
      expect(texts).toContain("Quality");
    });
  });
});
