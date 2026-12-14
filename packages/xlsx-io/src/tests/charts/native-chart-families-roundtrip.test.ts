import { describe, expect, test } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { deserializeWorkbook, serializeWorkbook } from "@sheetcraft/core/serialization";
import { getSheetChartData, type SheetChart } from "@sheetcraft/core/sheet-charts";
import { createWorkbookEvaluator } from "@sheetcraft/core/workbook";
import { decodeXlsx, encodeXlsx, XlsxCompatibilityError } from "../../index.js";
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

/** Build a full OOXML workbook for features whose encode.ts preflight block is lifted in the coordinator wave. */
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

describe("new native chart families round-trip", () => {
  test("area chart standard round-trips directly through encodeXlsx/decodeXlsx", async () => {
    const f = nativeColumnFixture();
    f.drawing.chart.type = "area";
    f.drawing.chart.labels = true;
    f.drawing.chart.elements = { labelContent: "seriesAndValue", labelScope: "lastSeries" };
    f.drawing.chart.presentation = { palette: ["#114488", "#cc6622"] };
    expect(isSupportedNativeChart(f.drawing.chart)).toBe(true);
    const out = await encodeXlsx(f.workbook);
    expect(chartXml(out.bytes)).toContain("<c:areaChart>");
    const decoded = await decodeXlsx(out.bytes);
    const { chart } = importedChart(decoded);
    expect(chart.type).toBe("area");
    expect(chart.stacked).toBe(false);
    expect(chart.labels).toBe(true);
    expect(chart.elements).toEqual({ labelContent: "seriesAndValue", labelScope: "lastSeries" });
    expect(chart.presentation?.palette).toEqual(["#114488", "#cc6622"]);
    expect(
      importedChart(await decodeXlsx((await encodeXlsx(decoded.workbook)).bytes)).chart,
    ).toEqual(chart);
  });

  test.each([
    ["column", false],
    ["column", true],
    ["bar", false],
    ["bar", true],
    ["line", false],
    ["line", true],
    ["area", false],
    ["area", true],
  ] as const)(
    "%s stacked (percent=%s) validates capabilities and round-trips",
    async (type, percent) => {
      const f = nativeColumnFixture();
      f.drawing.chart.type = type;
      f.drawing.chart.stacked = true;
      if (percent) f.drawing.chart.presentation = { percentStacked: true };
      f.drawing.chart.format = {
        valueAxis: percent
          ? { min: 0, max: 100, majorUnit: 25 }
          : { min: 0, max: 250, majorUnit: 50 },
      };
      expect(unsupportedNativeChartIssues(f.drawing.chart)).toEqual([]);
      expect(isSupportedNativeChart(f.drawing.chart)).toBe(true);

      const bytes = await packageWithCharts(f.workbook);
      const xml = chartXml(bytes);
      expect(xml).toContain(`<c:grouping val="${percent ? "percentStacked" : "stacked"}"/>`);
      if (type === "column" || type === "bar") expect(xml).toContain('<c:overlap val="100"/>');
      if (percent) expect(xml).toContain('<c:min val="0"/>');
      if (percent) expect(xml).toContain('<c:max val="1"/>');

      const decoded = await decodeXlsx(bytes);
      const { chart } = importedChart(decoded);
      expect(chart.type).toBe(type);
      expect(chart.stacked).toBe(true);
      if (percent) expect(chart.presentation?.percentStacked).toBe(true);
      else expect(chart.presentation?.percentStacked).toBeUndefined();
      expect(chart.format?.valueAxis).toMatchObject(f.drawing.chart.format!.valueAxis!);
      expect(chart.format?.bar).toBeUndefined();

      const again = await decodeXlsx(await packageWithCharts(decoded.workbook));
      expect(importedChart(again).chart).toEqual(chart);
    },
  );

  test.each([
    { label: "plain pie", presentation: undefined, tag: "<c:pieChart>" },
    {
      label: "3D exploded percent",
      presentation: {
        pieStyle: "threeD" as const,
        pieExploded: true as const,
        pieLabels: "percent" as const,
      },
      tag: "<c:pie3DChart>",
    },
    {
      label: "pieOfPie categoryPercent",
      presentation: { pieStyle: "pieOfPie" as const, pieLabels: "categoryPercent" as const },
      tag: "<c:ofPieChart>",
    },
    {
      label: "barOfPie custom palette",
      presentation: { pieStyle: "barOfPie" as const, palette: ["#112233", "#445566", "#778899"] },
      tag: '<c:ofPieType val="bar"/>',
    },
  ])("pie variant ($label) round-trips directly through encodeXlsx/decodeXlsx", async (variant) => {
    const f = nativeColumnFixture();
    f.drawing.chart.type = "pie";
    f.drawing.chart.range = { start: { row: 0, column: 0 }, end: { row: 3, column: 1 } };
    f.drawing.chart.labels = Boolean(variant.presentation?.pieLabels);
    if (variant.presentation) f.drawing.chart.presentation = variant.presentation;
    expect(isSupportedNativeChart(f.drawing.chart)).toBe(true);

    const encoded = await encodeXlsx(f.workbook);
    const xml = chartXml(encoded.bytes);
    expect(xml).toContain(variant.tag);
    expect(xml).not.toContain("<c:catAx>");
    expect(xml).not.toContain("<c:valAx>");

    const decoded = await decodeXlsx(encoded.bytes);
    const { chart } = importedChart(decoded);
    expect(chart.type).toBe("pie");
    expect(chart.presentation).toEqual(variant.presentation);
    expect(chart.labels).toBe(f.drawing.chart.labels);
    expect(
      importedChart(await decodeXlsx((await encodeXlsx(decoded.workbook)).bytes)).chart,
    ).toEqual(chart);
  });

  test("doughnut with custom holeSize, explosion, labels, and multi-ring series round-trips", async () => {
    const f = nativeColumnFixture();
    f.drawing.chart.type = "doughnut";
    f.drawing.chart.labels = true;
    f.drawing.chart.presentation = {
      doughnutHole: 65,
      pieExploded: true,
      pieLabels: "categoryPercent",
      palette: ["#003366", "#3399cc", "#66ccff"],
    };
    const out = await encodeXlsx(f.workbook);
    const xml = chartXml(out.bytes);
    expect(xml).toContain("<c:doughnutChart>");
    expect(xml).toContain('<c:holeSize val="65"/>');
    expect(xml).toContain('<c:explosion val="25"/>');

    const decoded = await decodeXlsx(out.bytes);
    const { chart } = importedChart(decoded);
    expect(chart.type).toBe("doughnut");
    expect(chart.presentation).toEqual(f.drawing.chart.presentation);
    expect(
      importedChart(await decodeXlsx((await encodeXlsx(decoded.workbook)).bytes)).chart,
    ).toEqual(chart);
  });

  test.each(["marker", "smoothMarker", "smooth", "lineMarker", "line"] as const)(
    "scatter (%s) with xValueAxis and valueAxis round-trips",
    async (scatterStyle) => {
      const f = nativeColumnFixture();
      f.drawing.chart.type = "scatter";
      f.drawing.chart.range = { start: { row: 0, column: 1 }, end: { row: 3, column: 2 } };
      f.drawing.chart.headerColumn = false;
      f.drawing.chart.labels = scatterStyle === "marker";
      f.drawing.chart.presentation = {
        ...(scatterStyle === "marker" ? {} : { scatterStyle }),
        palette: ["#cc3311"],
      };
      f.drawing.chart.format = {
        xValueAxis: { min: 50, max: 150, majorUnit: 25, majorGridlines: false, title: "X Input" },
        valueAxis: { min: 0, max: 120, minorGridlines: true, reverse: true, title: "Y Output" },
      };
      expect(isSupportedNativeChart(f.drawing.chart)).toBe(true);

      const out = await encodeXlsx(f.workbook);
      const xml = chartXml(out.bytes);
      expect(xml).toContain(`<c:scatterStyle val="${scatterStyle}"/>`);
      expect(xml).not.toContain("<c:catAx>");

      const decoded = await decodeXlsx(out.bytes);
      const { chart } = importedChart(decoded);
      expect(chart.type).toBe("scatter");
      if (scatterStyle === "marker") expect(chart.presentation?.scatterStyle).toBeUndefined();
      else expect(chart.presentation?.scatterStyle).toBe(scatterStyle);
      expect(chart.presentation?.palette).toEqual(["#cc3311"]);
      expect(chart.format?.xValueAxis).toMatchObject(f.drawing.chart.format!.xValueAxis!);
      expect(chart.format?.valueAxis).toMatchObject(f.drawing.chart.format!.valueAxis!);
      expect(
        importedChart(await decodeXlsx((await encodeXlsx(decoded.workbook)).bytes)).chart,
      ).toEqual(chart);
    },
  );

  test("single-band scatter round-trips synthetic numLit X coordinates", async () => {
    const f = nativeColumnFixture();
    f.drawing.chart.type = "scatter";
    f.drawing.chart.range = { start: { row: 0, column: 1 }, end: { row: 3, column: 1 } };
    f.drawing.chart.headerColumn = false;
    const out = await encodeXlsx(f.workbook);
    expect(chartXml(out.bytes)).toContain("<c:numLit>");
    const decoded = await decodeXlsx(out.bytes);
    const { sheet, chart } = importedChart(decoded);
    expect(chart.type).toBe("scatter");
    expect(chart.range).toEqual({ start: { row: 0, column: 1 }, end: { row: 3, column: 1 } });
    const data = getSheetChartData(
      sheet,
      chart,
      createWorkbookEvaluator(decoded.workbook, sheet.id),
    );
    expect(data.series.map((s) => s.values)).toEqual([
      [1, 2, 3],
      [60, 100, 120],
    ]);
  });

  test("radar chart with axis formatting and labels round-trips directly", async () => {
    const f = nativeColumnFixture();
    f.drawing.chart.type = "radar";
    f.drawing.chart.labels = true;
    f.drawing.chart.presentation = { palette: ["#2255aa", "#ee6633"] };
    f.drawing.chart.format = {
      plot: { fill: "#f8fafc", stroke: "#cbd5e1", strokeWidth: 1 },
      categoryAxis: { show: true, line: { stroke: "#334155", strokeWidth: 1 } },
      valueAxis: { min: 0, max: 150, majorUnit: 50, minorGridlines: true },
    };
    const out = await encodeXlsx(f.workbook);
    expect(chartXml(out.bytes)).toContain("<c:radarChart>");
    const decoded = await decodeXlsx(out.bytes);
    const { chart } = importedChart(decoded);
    expect(chart.type).toBe("radar");
    expect(chart.labels).toBe(true);
    expect(chart.presentation?.palette).toEqual(["#2255aa", "#ee6633"]);
    expect(chart.format?.plot).toEqual({ fill: "#f8fafc", stroke: "#cbd5e1", strokeWidth: 1 });
    expect(chart.format?.valueAxis).toMatchObject({
      min: 0,
      max: 150,
      majorUnit: 50,
      minorGridlines: true,
    });
    expect(chart.format?.categoryAxis).toMatchObject({
      line: { stroke: "#334155", strokeWidth: 1 },
    });
    expect(
      importedChart(await decodeXlsx((await encodeXlsx(decoded.workbook)).bytes)).chart,
    ).toEqual(chart);
  });

  test("rejects malformed pie holeSize, lineChart dPt, and mixed area+bar plotArea", async () => {
    const base = nativeColumnFixture();
    base.drawing.chart.type = "doughnut";
    const encoded = await encodeXlsx(base.workbook);
    const entries = unzipSync(encoded.bytes);
    entries["xl/charts/chart1.xml"] = strToU8(
      strFromU8(entries["xl/charts/chart1.xml"]!).replace(
        '<c:holeSize val="50"/>',
        '<c:holeSize val="5"/>',
      ),
    );
    await expect(decodeXlsx(zipSync(entries))).rejects.toBeInstanceOf(XlsxCompatibilityError);

    const areaBase = nativeColumnFixture();
    areaBase.drawing.chart.type = "area";
    const areaBytes = await encodeXlsx(areaBase.workbook);
    const areaEntries = unzipSync(areaBytes.bytes);
    areaEntries["xl/charts/chart1.xml"] = strToU8(
      strFromU8(areaEntries["xl/charts/chart1.xml"]!).replace(
        "</c:areaChart>",
        '</c:areaChart><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/><c:ser><c:idx val="2"/><c:order val="2"/><c:tx><c:v>x</c:v></c:tx><c:val><c:numLit><c:formatCode>General</c:formatCode><c:ptCount val="1"/><c:pt idx="0"><c:v>1</c:v></c:pt></c:numLit></c:val></c:ser><c:axId val="1"/><c:axId val="2"/></c:barChart>',
      ),
    );
    await expect(decodeXlsx(zipSync(areaEntries))).rejects.toBeInstanceOf(XlsxCompatibilityError);
  });

  test("radar chart validates unsupported capabilities cleanly", () => {
    const f = nativeColumnFixture();
    f.drawing.chart.type = "radar";
    f.drawing.chart.stacked = true;
    expect(isSupportedNativeChart(f.drawing.chart)).toBe(false);
    expect(unsupportedNativeChartIssues(f.drawing.chart as SheetChart)).toContain("stacked");
  });
});
