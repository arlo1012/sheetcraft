import { describe, expect, test } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { deserializeWorkbook, serializeWorkbook } from "@sheetcraft/core/serialization";
import { CHART_AXIS_DISPLAY_UNITS } from "@sheetcraft/core/chart-format";
import { getSheetChartData, type SheetChart } from "@sheetcraft/core/sheet-charts";
import { createSheet, createWorkbookEvaluator, setCellContent } from "@sheetcraft/core/workbook";
import { decodeXlsx, encodeXlsx } from "../../index.js";
import { isSupportedNativeChart, unsupportedNativeChartIssues } from "../../chart-capabilities.js";
import { writeXlsxColumnCharts } from "../../column-charts.js";
import { CompatibilityReportBuilder } from "../../report.js";
import { nativeColumnFixture } from "./native-column-fixture.js";

function importedChart(result: Awaited<ReturnType<typeof decodeXlsx>>) {
  const sheet = [...result.workbook.sheets.values()][0]!;
  const drawing = sheet.drawings?.find((entry) => entry.kind === "chart");
  if (!drawing || drawing.kind !== "chart") throw new Error("Missing chart drawing.");
  return { sheet, chart: drawing.chart };
}

function chartXml(bytes: Uint8Array): string {
  return strFromU8(unzipSync(bytes)["xl/charts/chart1.xml"]!);
}

async function packageWithCharts(
  workbook: ReturnType<typeof nativeColumnFixture>["workbook"],
): Promise<Uint8Array> {
  const clean = deserializeWorkbook(serializeWorkbook(workbook));
  for (const sheet of clean.sheets.values()) sheet.drawings = [];
  const base = await encodeXlsx(clean);
  const entries = unzipSync(base.bytes);
  const report = new CompatibilityReportBuilder();
  writeXlsxColumnCharts(entries, workbook, report);
  return zipSync(entries);
}

function smoothingComboFixture() {
  const fixture = nativeColumnFixture();
  fixture.drawing.chart.type = "combo";
  fixture.drawing.chart.rectangleSeries = {
    rows: [],
    columns: [
      { index: 1, id: "column" },
      { index: 2, id: "line" },
    ],
  };
  fixture.drawing.chart.format = {
    series: [
      { id: "column", drawType: "column" },
      { id: "line", drawType: "line", axis: "secondary" },
    ],
  };
  return fixture;
}

async function comboWithNativeSmoothing(family: string, series: string | null) {
  const output = await encodeXlsx(smoothingComboFixture().workbook);
  const entries = unzipSync(output.bytes);
  const path = "xl/charts/chart1.xml";
  const xml = strFromU8(entries[path]!);
  const changed = xml.replace(
    /(<c:lineChart>[\s\S]*?<c:ser>[\s\S]*?)<c:smooth val="0"\/>([\s\S]*?<\/c:ser>[\s\S]*?)<c:smooth val="0"\/>(?=<c:axId)/,
    (_match, prefix: string, rest: string) =>
      `${prefix}${series === null ? "" : `<c:smooth val="${series}"/>`}${rest}<c:smooth val="${family}"/>`,
  );
  expect(changed).not.toBe(xml);
  entries[path] = strToU8(changed);
  return zipSync(entries);
}

describe("full axis formatting, labels, combo, explicit source, and seriesFilter", () => {
  test.each(CHART_AXIS_DISPLAY_UNITS.filter((unit) => unit !== "none"))(
    "valueAxis displayUnit %s round-trips directly through encodeXlsx/decodeXlsx",
    async (displayUnit) => {
      const f = nativeColumnFixture();
      f.drawing.chart.format = {
        valueAxis: {
          displayUnit,
          show: true,
          reverse: true,
          min: 10,
          max: 210,
          majorUnit: 50,
          minorUnit: 25,
          majorGridlines: false,
          minorGridlines: true,
          line: { stroke: "#1f2937", strokeWidth: 2 },
        },
        categoryAxis: {
          show: false,
          reverse: true,
          line: { stroke: "transparent", strokeWidth: 0 },
        },
        plot: { fill: "#f1f5f9", stroke: "#94a3b8", strokeWidth: 1 },
        bar: { gapWidth: 90, overlap: -15 },
      };
      expect(isSupportedNativeChart(f.drawing.chart)).toBe(true);
      const out = await encodeXlsx(f.workbook);
      const xml = chartXml(out.bytes);
      expect(xml).toContain(`<c:builtInUnit val="${displayUnit}"/>`);
      expect(xml).toContain('<c:majorUnit val="50"/>');
      expect(xml).toContain('<c:minorUnit val="25"/>');
      expect(xml).toContain("<c:minorGridlines/>");

      const decoded = await decodeXlsx(out.bytes);
      const { chart } = importedChart(decoded);
      expect(chart.format?.valueAxis).toEqual({
        displayUnit,
        reverse: true,
        min: 10,
        max: 210,
        majorUnit: 50,
        minorUnit: 25,
        majorGridlines: false,
        minorGridlines: true,
        line: { stroke: "#1f2937", strokeWidth: 2 },
      });
      expect(chart.format?.categoryAxis).toEqual({
        show: false,
        reverse: true,
        line: { stroke: "transparent", strokeWidth: 0 },
      });
      expect(chart.format?.plot).toEqual({ fill: "#f1f5f9", stroke: "#94a3b8", strokeWidth: 1 });
      expect(chart.format?.bar).toEqual({ gapWidth: 90, overlap: -15 });
      expect(
        importedChart(await decodeXlsx((await encodeXlsx(decoded.workbook)).bytes)).chart,
      ).toEqual(chart);
    },
  );

  test("valueAxis show=false round-trips", async () => {
    const f = nativeColumnFixture();
    f.drawing.chart.format = { valueAxis: { show: false } };
    const decoded = await decodeXlsx((await encodeXlsx(f.workbook)).bytes);
    expect(importedChart(decoded).chart.format?.valueAxis).toEqual({ show: false });
  });

  test.each([
    { labelContent: "seriesAndValue" as const, labelScope: "all" as const },
    {
      labelContent: "value" as const,
      labelScope: "lastCategory" as const,
      labelPosition: "outsideEnd" as const,
    },
    {
      labelContent: "seriesAndValue" as const,
      labelScope: "lastSeries" as const,
      labelPosition: "insideEnd" as const,
    },
  ])("data label modes %j round-trip directly through encodeXlsx/decodeXlsx", async (elements) => {
    const f = nativeColumnFixture();
    f.drawing.chart.labels = true;
    f.drawing.chart.elements = elements;
    expect(isSupportedNativeChart(f.drawing.chart)).toBe(true);
    const out = await encodeXlsx(f.workbook);
    const decoded = await decodeXlsx(out.bytes);
    const { chart } = importedChart(decoded);
    expect(chart.labels).toBe(true);
    expect(chart.elements).toEqual({
      ...(elements.labelPosition ? { labelPosition: elements.labelPosition } : {}),
      ...(elements.labelContent === "seriesAndValue" ? { labelContent: "seriesAndValue" } : {}),
      ...(elements.labelScope !== "all" ? { labelScope: elements.labelScope } : {}),
    });
    expect(
      importedChart(await decodeXlsx((await encodeXlsx(decoded.workbook)).bytes)).chart,
    ).toEqual(chart);
  });

  test("combo barChart+lineChart with primary & secondary valAx, markers, and labels round-trips", async () => {
    const f = nativeColumnFixture();
    f.drawing.chart.type = "combo";
    f.drawing.chart.labels = true;
    f.drawing.chart.elements = { labelPosition: "outsideEnd", labelScope: "lastCategory" };
    f.drawing.chart.rectangleSeries = {
      rows: [],
      columns: [
        { index: 1, id: "rev" },
        { index: 2, id: "margin" },
      ],
    };
    f.drawing.chart.format = {
      plot: { fill: "#ffffff", stroke: "#e2e8f0", strokeWidth: 1 },
      bar: { gapWidth: 120, overlap: 0 },
      valueAxis: { min: 0, max: 150, title: "Revenue" },
      secondaryValueAxis: {
        min: 0,
        max: 100,
        majorUnit: 25,
        title: "Margin",
        minorGridlines: true,
        line: { stroke: "#dc2626", strokeWidth: 2 },
      },
      series: [
        { id: "rev", drawType: "column", axis: "primary", color: "#2563eb" },
        {
          id: "margin",
          drawType: "line",
          axis: "secondary",
          color: "#dc2626",
          strokeWidth: 4,
          markers: true,
          markerSizePt: 7,
          markerSymbol: "square",
        },
      ],
    };
    expect(unsupportedNativeChartIssues(f.drawing.chart)).toEqual([]);
    expect(isSupportedNativeChart(f.drawing.chart)).toBe(true);

    const bytes = await packageWithCharts(f.workbook);
    const xml = chartXml(bytes);
    expect(xml).toContain("<c:barChart>");
    expect(xml).toContain("<c:lineChart>");
    expect(xml).toContain('<c:axId val="4"/>');

    const decoded = await decodeXlsx(bytes);
    const { chart } = importedChart(decoded);
    expect(chart.type).toBe("combo");
    expect(chart.labels).toBe(true);
    expect(chart.elements).toEqual({ labelPosition: "outsideEnd", labelScope: "lastCategory" });
    expect(chart.presentation?.palette).toEqual(["#2563eb", "#dc2626"]);
    expect(chart.format?.secondaryValueAxis).toMatchObject({
      min: 0,
      max: 100,
      majorUnit: 25,
      title: "Margin",
      minorGridlines: true,
      line: { stroke: "#dc2626", strokeWidth: 2 },
    });
    const marginStyle = chart.format?.series?.find((entry) => entry.axis === "secondary");
    expect(marginStyle).toMatchObject({
      drawType: "line",
      axis: "secondary",
      strokeWidth: 4,
      markers: true,
      markerSizePt: 7,
      markerSymbol: "square",
    });

    const again = await decodeXlsx(await packageWithCharts(decoded.workbook));
    expect(importedChart(again).chart).toEqual(chart);
  });

  test.each([
    ["1", "1", true],
    ["1", null, true],
    ["1", "0", false],
    ["0", "1", true],
  ] as const)(
    "round-trips a combo line with family %s and series %s smoothing",
    async (family, series, smooth) => {
      const decoded = await decodeXlsx(await comboWithNativeSmoothing(family, series));
      const { chart } = importedChart(decoded);
      expect(chart.type).toBe("combo");
      const line = chart.format?.series?.find((item) => item.drawType === "line");
      expect(line?.axis).toBe("secondary");
      expect(line?.smooth ?? false).toBe(smooth);
      expect(decoded.report.issues.filter((issue) => issue.code === "feature-omitted")).toEqual([]);
      const restored = deserializeWorkbook(serializeWorkbook(decoded.workbook));
      const exported = await encodeXlsx(restored);
      expect(chartXml(exported.bytes)).toMatch(
        new RegExp(`<c:smooth val="${Number(smooth)}"/><\\/c:ser>`),
      );
      expect(importedChart(await decodeXlsx(exported.bytes)).chart).toEqual(chart);
    },
  );

  test.each([
    ["0", "invalid", 'Data.drawings["Sales"].chart.series[1].smooth (xl/charts/chart1.xml)'],
    ["invalid", "0", 'Data.drawings["Sales"].chart.lineFamilySmoothing (xl/charts/chart1.xml)'],
  ] as const)(
    "locates unsupported smoothing with family %s and series %s",
    async (family, series, location) => {
      const decoded = await decodeXlsx(await comboWithNativeSmoothing(family, series));
      expect([...decoded.workbook.sheets.values()][0]?.drawings ?? []).toEqual([]);
      expect(decoded.report.issues).toContainEqual({
        code: "feature-omitted",
        severity: "warning",
        count: 1,
        locations: [location],
      });
    },
  );

  test("locates invalid smoothing attached to a combo column before export", async () => {
    const fixture = smoothingComboFixture();
    fixture.drawing.chart.format!.series![0]!.smooth = true;
    await expect(encodeXlsx(fixture.workbook)).rejects.toMatchObject({
      report: {
        issues: [
          expect.objectContaining({
            code: "feature-omitted",
            severity: "block",
            locations: ['Data.drawings["column-chart"].chart.format.series[0].smooth'],
          }),
        ],
      },
    });
  });

  test("per-series smooth and same-name distinct series colors round-trip", async () => {
    const f = nativeColumnFixture();
    setCellContent(f.sheet, { row: 0, column: 1 }, { kind: "literal", value: "North" });
    setCellContent(f.sheet, { row: 0, column: 2 }, { kind: "literal", value: "North" });
    f.drawing.chart.type = "line";
    f.drawing.chart.rectangleSeries = {
      rows: [],
      columns: [
        { index: 1, id: "s1" },
        { index: 2, id: "s2" },
      ],
    };
    f.drawing.chart.format = {
      series: [
        {
          id: "s1",
          color: "#1d4ed8",
          smooth: true,
          strokeWidth: 3,
          markers: true,
          markerSizePt: 5,
        },
        { id: "s2", color: "#ea580c", smooth: false, strokeWidth: 2, markers: false },
      ],
    };
    expect(isSupportedNativeChart(f.drawing.chart)).toBe(true);

    const bytes = await packageWithCharts(f.workbook);
    expect(chartXml(bytes)).toContain('<c:smooth val="1"/>');
    const decoded = await decodeXlsx(bytes);
    const { chart } = importedChart(decoded);
    expect(chart.format?.series).toHaveLength(2);
    expect(chart.format?.series?.[0]).toMatchObject({
      color: "#1d4ed8",
      smooth: true,
      strokeWidth: 3,
      markers: true,
      markerSizePt: 5,
    });
    expect(chart.format?.series?.[1]).toMatchObject({
      color: "#ea580c",
      strokeWidth: 2,
      markers: false,
    });
    expect(chart.format?.series?.[1]?.smooth).toBeUndefined();

    const again = await decodeXlsx(await packageWithCharts(decoded.workbook));
    expect(importedChart(again).chart).toEqual(chart);
  });

  test("explicit cross-sheet/literal/generated chart.source round-trips losslessly", async () => {
    const f = nativeColumnFixture();
    const other = createSheet("Summary", "sheet-2");
    setCellContent(other, { row: 0, column: 0 }, { kind: "literal", value: "Other Qtr" });
    setCellContent(other, { row: 1, column: 0 }, { kind: "literal", value: 111 });
    setCellContent(other, { row: 2, column: 0 }, { kind: "literal", value: 222 });
    setCellContent(other, { row: 3, column: 0 }, { kind: "literal", value: 333 });
    f.workbook.sheets.set(other.id, other);

    f.drawing.chart = {
      type: "column",
      range: null,
      title: "Explicit Source",
      headerRow: false,
      headerColumn: false,
      seriesBy: "columns",
      legend: true,
      labels: false,
      stacked: false,
      showHidden: false,
      source: {
        kind: "series",
        categories: {
          kind: "range",
          sheetId: f.sheet.id,
          range: { start: { row: 1, column: 0 }, end: { row: 3, column: 0 } },
        },
        series: [
          {
            id: "cross",
            colorIndex: 0,
            name: { kind: "cell", sheetId: other.id, cell: { row: 0, column: 0 } },
            values: {
              kind: "range",
              sheetId: other.id,
              range: { start: { row: 1, column: 0 }, end: { row: 3, column: 0 } },
            },
          },
          {
            id: "lit",
            colorIndex: 1,
            name: { kind: "literal", text: "Manual Target" },
            values: { kind: "literal", values: [150, 200, 250] },
          },
        ],
      },
    };
    expect(unsupportedNativeChartIssues(f.drawing.chart)).toEqual([]);
    expect(isSupportedNativeChart(f.drawing.chart)).toBe(true);

    const bytes = await packageWithCharts(f.workbook);
    const xml = chartXml(bytes);
    expect(xml).toContain("<c:tx><c:v>Manual Target</c:v></c:tx>");
    expect(xml).toContain("<c:numLit>");
    expect(xml).toContain("&apos;Summary&apos;!$A$2:$A$4");

    const decoded = await decodeXlsx(bytes);
    const { sheet, chart } = importedChart(decoded);
    expect(chart.range).toBeNull();
    expect(chart.source?.series).toHaveLength(2);
    expect(chart.source?.series[0]?.name).toMatchObject({
      kind: "cell",
      cell: { row: 0, column: 0 },
    });
    expect(chart.source?.series[1]).toMatchObject({
      name: { kind: "literal", text: "Manual Target" },
      values: { kind: "literal", values: [150, 200, 250] },
    });
    const evaluator = createWorkbookEvaluator(decoded.workbook, sheet.id);
    const resolve = (id: string) => [...decoded.workbook.sheets.values()].find((s) => s.id === id);
    const data = getSheetChartData(sheet, chart, evaluator, resolve);
    expect(data.categories).toEqual(["east", "north", "south"]);
    expect(data.series.map((s) => ({ name: s.name, values: s.values }))).toEqual([
      { name: "Other Qtr", values: [111, 222, 333] },
      { name: "Manual Target", values: [150, 200, 250] },
    ]);

    const again = await decodeXlsx(await packageWithCharts(decoded.workbook));
    expect(importedChart(again).chart).toEqual(chart);
  });

  test("generated categories on chart.source round-trip cleanly", async () => {
    const f = nativeColumnFixture();
    f.drawing.chart = {
      type: "line",
      range: null,
      title: "",
      headerRow: false,
      headerColumn: false,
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
            id: "a",
            colorIndex: 0,
            name: { kind: "literal", text: "Generated Cat Line" },
            values: {
              kind: "range",
              sheetId: f.sheet.id,
              range: { start: { row: 1, column: 1 }, end: { row: 3, column: 1 } },
            },
          },
        ],
      },
    };
    const decoded = await decodeXlsx(await packageWithCharts(f.workbook));
    const { chart } = importedChart(decoded);
    expect(chart.source?.categories).toEqual({ kind: "generated" });
    expect(chart.source?.series[0]?.name).toEqual({ kind: "literal", text: "Generated Cat Line" });
  });

  test("chart.seriesFilter omits hidden bands cleanly and rejects all-hidden charts in capability checks", async () => {
    const f = nativeColumnFixture();
    f.drawing.chart.rectangleSeries = {
      rows: [],
      columns: [
        { index: 1, id: "s1" },
        { index: 2, id: "s2" },
      ],
    };
    f.drawing.chart.seriesFilter = { hiddenSeriesIds: ["s1"] };
    expect(isSupportedNativeChart(f.drawing.chart)).toBe(true);

    const decoded = await decodeXlsx(await packageWithCharts(f.workbook));
    const { sheet, chart } = importedChart(decoded);
    // Remaining category column A + series column C are discontiguous -> recovered via explicit live source
    const resolve = (id: string) => [...decoded.workbook.sheets.values()].find((s) => s.id === id);
    const data = getSheetChartData(
      sheet,
      chart,
      createWorkbookEvaluator(decoded.workbook, sheet.id),
      resolve,
    );
    expect(data.series).toHaveLength(1);
    expect(data.series[0]!.name).toBe("pear");
    expect(data.series[0]!.values).toEqual([70, 80, 90]);
    expect(chart.presentation?.palette).toEqual(["#16a34a"]);

    f.drawing.chart.seriesFilter = { hiddenSeriesIds: ["s1", "s2"] };
    expect(isSupportedNativeChart(f.drawing.chart)).toBe(false);
    expect(unsupportedNativeChartIssues(f.drawing.chart as SheetChart).length).toBeGreaterThan(0);
  });

  test("bar reverse axes and standalone line secondaryValueAxis round-trip", async () => {
    const barF = nativeColumnFixture();
    barF.drawing.chart.type = "bar";
    barF.drawing.chart.format = {
      categoryAxis: { reverse: true },
      valueAxis: { reverse: true, majorGridlines: false },
    };
    const barDecoded = await decodeXlsx((await encodeXlsx(barF.workbook)).bytes);
    expect(importedChart(barDecoded).chart.format).toEqual(barF.drawing.chart.format);

    const lineF = nativeColumnFixture();
    lineF.drawing.chart.type = "line";
    lineF.drawing.chart.rectangleSeries = {
      rows: [],
      columns: [
        { index: 1, id: "p" },
        { index: 2, id: "s" },
      ],
    };
    lineF.drawing.chart.format = {
      valueAxis: { min: 0, max: 200 },
      secondaryValueAxis: { min: 50, max: 150, title: "Right Y" },
      series: [{ id: "s", axis: "secondary", strokeWidth: 4, markers: true, markerSizePt: 6 }],
    };
    expect(isSupportedNativeChart(lineF.drawing.chart)).toBe(true);
    const lineDecoded = await decodeXlsx(await packageWithCharts(lineF.workbook));
    const { chart: lineChart } = importedChart(lineDecoded);
    expect(lineChart.format?.secondaryValueAxis).toMatchObject({
      min: 50,
      max: 150,
      title: "Right Y",
    });
    expect(lineChart.format?.series?.[1]).toMatchObject({
      axis: "secondary",
      strokeWidth: 4,
      markers: true,
      markerSizePt: 6,
    });
  });
});
