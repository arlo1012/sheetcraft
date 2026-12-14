import { describe, expect, test, vi } from "vitest";
import type { ChartData, SheetChart } from "@sheetcraft/core/sheet-charts";
import {
  chartFormatTargetKey,
  compactChartAxis,
  initializeChartAxisTitle,
  chartFormatTargetLabelKeys,
  commitChartFormatNumberDraft,
  createChartFormatDraft,
  editChartFormatDraft,
  getChartFormatCapabilities,
  getChartFormatIntentSettings,
  getChartFormatSeries,
  getChartFormatTargets,
  isChartValueAxisDraftValid,
  getChartValueAxisDraftError,
  parseChartFormatNumber,
  setChartFormatField,
  setChartTextFontFamily,
  syncChartFormatDraft,
} from "../../../modules/charts/chart-format-pane";
import { getChartFormatClickTarget } from "../../../modules/charts/chart-format-selection";

function chart(changes: Partial<SheetChart> = {}): SheetChart {
  return {
    type: "column",
    title: "Sales",
    range: null,
    headerRow: true,
    headerColumn: true,
    seriesBy: "columns",
    legend: true,
    labels: false,
    stacked: false,
    showHidden: false,
    source: {
      kind: "series",
      categories: { kind: "generated" },
      series: [
        {
          id: "apples",
          colorIndex: 0,
          name: { kind: "literal", text: "Apples" },
          values: { kind: "literal", values: [10, 20] },
        },
        {
          id: "pears",
          colorIndex: 1,
          name: { kind: "literal", text: "Pears" },
          values: { kind: "literal", values: [30, 40] },
        },
      ],
    },
    ...changes,
  };
}
const data: ChartData = {
  categories: ["East", "North"],
  records: [],
  series: [
    { id: "apples", name: "Same name", values: [10, 20] },
    { id: "pears", name: "Same name", values: [30, 40] },
  ],
};

describe("chart format applicability and stable target identity", () => {
  test("series retain stable IDs after reorder and duplicate names", () => {
    const reordered = { ...data, series: [...data.series].reverse() };
    expect(getChartFormatSeries(chart(), reordered).map((entry) => entry.id)).toEqual([
      "pears",
      "apples",
    ]);
    expect(getChartFormatTargets(chart(), reordered).slice(-2).map(chartFormatTargetKey)).toEqual([
      "series:pears",
      "series:apples",
    ]);
    expect(
      getChartFormatSeries(chart(), {
        ...data,
        series: [{ id: "foreign", name: "Same name", values: [1] }],
      }),
    ).toEqual([]);
  });
  test("rectangle, cache and pivot do not synthesize editable series identity", () => {
    for (const source of [
      chart({ source: undefined }),
      chart({ source: undefined, pivotTableId: "pivot" }),
      chart({ source: undefined, dataCache: data }),
    ]) {
      const targets = getChartFormatTargets(source, data).map(chartFormatTargetKey);
      expect(targets).toContain("title");
      expect(targets).toContain("plot");
      expect(targets).toContain("valueAxis");
      expect(targets.some((key) => key.startsWith("series:"))).toBe(false);
    }
  });
  test("secondary axis requires an applicable visible live source series", () => {
    const secondary = chart({
      format: {
        series: [
          { id: "apples", axis: "secondary" },
          { id: "dormant", axis: "secondary" },
        ],
      },
    });
    expect(getChartFormatTargets(secondary, data).map(chartFormatTargetKey)).toContain(
      "secondaryValueAxis",
    );
    expect(
      getChartFormatTargets(secondary, { ...data, series: [data.series[1]!] }).map(
        chartFormatTargetKey,
      ),
    ).not.toContain("secondaryValueAxis");
    expect(
      getChartFormatTargets({ ...secondary, type: "radar" }, data).map(chartFormatTargetKey),
    ).not.toContain("secondaryValueAxis");
    expect(getChartFormatCapabilities({ ...secondary, type: "radar" }, data)).toMatchObject({
      seriesAxis: false,
      seriesStroke: true,
      seriesSmooth: false,
      seriesMarkers: true,
    });
  });
  test("no source data and no visible title offer no fake element targets", () => {
    expect(
      getChartFormatTargets(
        chart({
          title: "",
          source: { kind: "series", categories: { kind: "generated" }, series: [] },
        }),
        { categories: [], series: [], records: [] },
      ),
    ).toEqual([{ kind: "chart" }]);
    expect(
      getChartFormatTargets(chart({ elements: { titlePosition: "none" } }), data).some(
        (target) => target.kind === "title",
      ),
    ).toBe(false);
    expect(
      getChartFormatCapabilities(chart({ type: "scatter", source: undefined }), data),
    ).toMatchObject({
      categoryAxis: false,
      xValueAxis: true,
      valueAxis: true,
      plot: true,
      bar: false,
      series: false,
    });
    expect(
      getChartFormatCapabilities(chart({ type: "radar", source: undefined }), data),
    ).toMatchObject({
      categoryAxis: true,
      xValueAxis: false,
      valueAxis: true,
      plot: true,
      bar: false,
    });
    expect(
      getChartFormatTargets(chart({ type: "scatter", source: undefined }), data).map(
        chartFormatTargetKey,
      ),
    ).toEqual(["chart", "title", "legend", "plot", "xValueAxis", "valueAxis"]);
    expect(
      getChartFormatTargets(chart({ type: "radar", source: undefined }), data).map(
        chartFormatTargetKey,
      ),
    ).toEqual(["chart", "title", "legend", "plot", "categoryAxis", "valueAxis"]);
    expect(
      getChartFormatCapabilities(chart({ type: "wordCloud", source: undefined }), data),
    ).toMatchObject({ categoryAxis: false, valueAxis: false, plot: false, title: true });
  });
});

describe("complete numeric drafts", () => {
  test.each(["-", "1e", "1e+", "Infinity", "NaN", "0x10", "12px", "1,000", "1e999"])(
    "%s is retained as an invalid complete draft",
    (text) => {
      const draft = createChartFormatDraft();
      editChartFormatDraft(draft, text);
      const apply = vi.fn(() => true);
      expect(commitChartFormatNumberDraft(draft, "min", apply)).toBe(false);
      expect(draft).toMatchObject({ text, dirty: true, error: "number" });
      expect(apply).not.toHaveBeenCalled();
    },
  );
  test.each([
    ["-1.2e+3", -1200],
    [".5", 0.5],
    ["", undefined],
    ["  ", undefined],
    ["-0", 0],
  ] as const)("parses %s without confusing auto and zero", (text, value) => {
    expect(parseChartFormatNumber(text, "min")).toEqual({ valid: true, value });
  });
  test.each([
    ["fontSize", "0"],
    ["fontSize", "257"],
    ["strokeWidth", "33"],
    ["markerSizePt", "1"],
    ["markerSizePt", "73"],
    ["markerSizePt", "5.5"],
    ["labelAngle", "91"],
    ["gapWidth", "501"],
    ["overlap", "-101"],
    ["majorUnit", "0"],
    ["minorUnit", "-1"],
  ] as const)("enforces %s range", (field, value) => {
    expect(parseChartFormatNumber(value, field)).toEqual({ valid: false });
  });
  test("Enter then blur accepts exactly one edit; false apply retains the full draft", () => {
    const draft = createChartFormatDraft(10);
    editChartFormatDraft(draft, "2e1");
    const reject = vi.fn(() => false);
    expect(commitChartFormatNumberDraft(draft, "min", reject)).toBe(false);
    expect(draft).toMatchObject({ text: "2e1", dirty: true, error: "rejected" });
    syncChartFormatDraft(draft, 15);
    expect(draft.text).toBe("2e1");
    const accept = vi.fn(() => true);
    expect(commitChartFormatNumberDraft(draft, "min", accept)).toBe(true);
    expect(commitChartFormatNumberDraft(draft, "min", accept)).toBe(true);
    expect(accept).toHaveBeenCalledTimes(1);
    expect(accept).toHaveBeenCalledWith(20);
  });
  test("composition and cross-field validation never commit partial values", () => {
    const draft = createChartFormatDraft();
    editChartFormatDraft(draft, "20");
    draft.composing = true;
    const apply = vi.fn(() => true);
    expect(commitChartFormatNumberDraft(draft, "min", apply)).toBe(false);
    expect(draft.error).toBe("composition");
    draft.composing = false;
    expect(
      commitChartFormatNumberDraft(draft, "min", apply, (min) =>
        isChartValueAxisDraftValid({ min, max: 10 }),
      ),
    ).toBe(false);
    expect(draft.error).toBe("bounds");
    expect(apply).not.toHaveBeenCalled();
  });
  test("units must divide evenly and not exceed 100 minor splits", () => {
    expect(isChartValueAxisDraftValid({ min: 20, max: 180, majorUnit: 40, minorUnit: 8 })).toBe(
      true,
    );
    for (const axis of [
      { min: 20, max: 20 },
      { majorUnit: 40, minorUnit: 6 },
      { majorUnit: 40, minorUnit: 50 },
      { majorUnit: 40, minorUnit: 0.01 },
    ])
      expect(isChartValueAxisDraftValid(axis)).toBe(false);
  });
});

describe("sparse branch replacement", () => {
  test("automatic reset removes only the explicit field", () => {
    expect(setChartFormatField({ min: 20, reverse: true }, "min", undefined)).toEqual({
      reverse: true,
    });
    expect(setChartFormatField({ min: 20 }, "min", undefined)).toBeUndefined();
  });
  test("global bar layout remains chart-wide when a series is selected", () => {
    const current = { bar: { gapWidth: 50 }, series: [{ id: "apples", color: "#00FF00" }] };
    const result = getChartFormatIntentSettings(current, {
      kind: "chart",
      format: { gapWidth: 50, overlap: 50 },
    });
    expect(result).toEqual({ bar: { gapWidth: 50, overlap: 50 }, series: current.series });
    expect(current).toEqual({
      bar: { gapWidth: 50 },
      series: [{ id: "apples", color: "#00FF00" }],
    });
  });
  test("series edits preserve source order, dormant IDs, other branches and input", () => {
    const current = {
      title: { fontSize: 18 },
      series: [
        { id: "dormant", axis: "secondary" as const },
        { id: "pears", color: "#FF0000" },
      ],
    };
    const result = getChartFormatIntentSettings(current, {
      kind: "series",
      seriesId: "pears",
      format: { color: "#0000FF", markers: false },
    });
    expect(result?.series).toEqual([
      { id: "dormant", axis: "secondary" },
      { id: "pears", color: "#0000FF", markers: false },
    ]);
    expect(current.series[1]?.color).toBe("#FF0000");
    expect(
      getChartFormatIntentSettings(result, { kind: "series", seriesId: "pears", format: undefined })
        ?.series,
    ).toEqual([{ id: "dormant", axis: "secondary" }]);
    expect(
      getChartFormatIntentSettings(
        { valueAxis: { min: 20 } },
        { kind: "valueAxis", format: undefined },
      ),
    ).toBeUndefined();
    const withX = getChartFormatIntentSettings(undefined, {
      kind: "xValueAxis",
      format: { min: 0, max: 100, majorUnit: 20 },
    });
    expect(withX).toEqual({ xValueAxis: { min: 0, max: 100, majorUnit: 20 } });
    expect(
      getChartFormatIntentSettings(withX, { kind: "xValueAxis", format: undefined }),
    ).toBeUndefined();
  });
});

test("legend is a visible supported data-bearing target with a stable key", () => {
  expect(getChartFormatTargets(chart(), data).map(chartFormatTargetKey)).toContain("legend");
  for (const type of ["treemap", "sankey", "wordCloud"] as const)
    expect(getChartFormatTargets(chart({ type }), data).map(chartFormatTargetKey)).not.toContain(
      "legend",
    );
  expect(
    getChartFormatTargets(chart({ legend: false }), data).map(chartFormatTargetKey),
  ).not.toContain("legend");
});

test("Ribbon and pane share exhaustive, distinct labels for every non-series target", () => {
  expect(chartFormatTargetLabelKeys).toEqual({
    chart: "chart.formatChartArea",
    title: "chart.title",
    legend: "chart.legend",
    plot: "chart.formatPlotArea",
    categoryAxis: "chart.formatCategoryAxis",
    xValueAxis: "chart.formatXValueAxis",
    valueAxis: "chart.formatValueAxis",
    secondaryValueAxis: "chart.formatSecondaryValueAxis",
  });
  const targets = getChartFormatTargets(chart(), data);
  expect(targets[2]?.kind).toBe("legend");
  expect(
    targets
      .filter((target) => target.kind !== "series")
      .map((target) => chartFormatTargetLabelKeys[target.kind]),
  ).toContain("chart.legend");
});

test.each([
  [{ min: NaN, max: -1, majorUnit: 0 }, "number"],
  [{ min: 10, max: 10, majorUnit: 0 }, "bounds"],
  [{ majorUnit: 0, minorUnit: -1 }, "positiveUnit"],
  [{ minorUnit: -1 }, "positiveUnit"],
  [{ majorUnit: 1, minorUnit: 2 }, "minorTooLarge"],
  [{ majorUnit: 101, minorUnit: 1 }, "divisionLimit"],
  [{ majorUnit: Number.MAX_VALUE, minorUnit: Number.MIN_VALUE }, "divisionLimit"],
  [{ majorUnit: 10, minorUnit: 3 }, "unevenDivision"],
  [{ majorUnit: 10 + 2e-9, minorUnit: 1 }, "unevenDivision"],
  [{ majorUnit: 10 + 0.5e-9, minorUnit: 1 }, undefined],
  [{ majorUnit: 100, minorUnit: 1 }, undefined],
  [{ majorUnit: 1, minorUnit: 1 }, undefined],
  [{}, undefined],
] as const)("axis reason preserves validation precedence and tolerance for %j", (axis, reason) => {
  expect(getChartValueAxisDraftError(axis)).toBe(reason);
  expect(isChartValueAxisDraftValid(axis)).toBe(reason === undefined);
});

test("single-family selection replaces script bindings atomically, default clears font choices only", () => {
  const current = {
    scriptFonts: { latin: { kind: "theme", role: "minor", slot: "latin" } },
    bold: true,
    fontSize: 17,
  } as const;
  expect(setChartTextFontFamily(current, "Arial")).toEqual({
    fontFamily: "Arial",
    bold: true,
    fontSize: 17,
  });
  expect(setChartTextFontFamily(current, undefined)).toEqual({ bold: true, fontSize: 17 });
  expect(setChartTextFontFamily({ fontFamily: "Arial" }, undefined)).toBeUndefined();
  expect(setChartTextFontFamily({ scriptFonts: current.scriptFonts }, undefined)).toBeUndefined();
  expect(setChartFormatField(current, "fontSize", undefined)).toEqual({
    scriptFonts: current.scriptFonts,
    bold: true,
  });
  expect(current.scriptFonts.latin.kind).toBe("theme");
});

describe("axis title typography model", () => {
  test("independent empty text survives compaction and nested script choices are detached", () => {
    expect(compactChartAxis({ titleText: {}, text: {} })).toEqual({ titleText: {} });
    const original = {
      titleText: {
        scriptFonts: {
          latin: { kind: "theme" as const, role: "minor" as const, slot: "latin" as const },
        },
      },
    };
    const next = getChartFormatIntentSettings(undefined, { kind: "valueAxis", format: original });
    expect(next?.valueAxis?.titleText).toEqual(original.titleText);
    expect(next?.valueAxis?.titleText?.scriptFonts?.latin).not.toBe(
      original.titleText.scriptFonts.latin,
    );
  });
  test("new titles use physical direction while preserving dormant independent settings", () => {
    expect(initializeChartAxisTitle({}, "column", "categoryAxis", "Categories")).toMatchObject({
      titleRotation: 0,
      titleText: { fontSize: 40 / 3, bold: true },
    });
    expect(initializeChartAxisTitle({}, "bar", "categoryAxis", "Categories").titleRotation).toBe(
      -90,
    );
    expect(initializeChartAxisTitle({}, "bar", "valueAxis", "Values").titleRotation).toBe(0);
    expect(initializeChartAxisTitle({}, "scatter", "xValueAxis", "X Values").titleRotation).toBe(0);
    expect(
      getChartFormatClickTarget(
        { componentType: "xAxis", componentIndex: 0 },
        chart({ type: "scatter", source: undefined }),
        data,
      ),
    ).toEqual({ kind: "xValueAxis" });
    expect(
      initializeChartAxisTitle(
        { titleText: {}, titleRotation: 45 },
        "column",
        "valueAxis",
        "Values",
      ),
    ).toMatchObject({ titleText: {}, titleRotation: 45 });
  });
  test("rotation draft bounds are independent from the tick angle", () => {
    expect(parseChartFormatNumber("-90", "titleRotation")).toEqual({ valid: true, value: -90 });
    expect(parseChartFormatNumber("90.1", "titleRotation")).toEqual({ valid: false });
    expect(parseChartFormatNumber("", "titleRotation")).toEqual({ valid: true, value: undefined });
  });
});
