import { createBuiltinTableStyles } from "@sheetcraft/core/table-styles";
import { getSheetChartData } from "@sheetcraft/core/sheet-charts";
import {
  createWorkbookEvaluator,
  getActiveSheet,
  setCellContent,
  type Sheet,
  type Workbook,
} from "@sheetcraft/core/workbook";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { expect, test } from "vitest";
import { decodeXlsx, encodeXlsx } from "../../index.js";
import { nativeColumnFixture } from "./native-column-fixture.js";

const chartPart = "xl/charts/chart1.xml";

async function fullCacheFixture(
  hidden: "manual" | "worksheet" | "table" | "none",
  allowed = ["east", "south"],
  lastRowValue?: string | null,
) {
  const { workbook, sheet, drawing } = nativeColumnFixture();
  if (lastRowValue !== undefined) {
    setCellContent(
      sheet,
      { row: 3, column: 1 },
      lastRowValue === null ? null : { kind: "literal", value: lastRowValue },
    );
    setCellContent(sheet, { row: 3, column: 2 }, null);
  }
  const range = drawing.chart.range!;
  const filter: NonNullable<Sheet["filter"]> = {
    range,
    columns: [
      {
        column: 0,
        allowedValues: allowed.map((value) => ({ kind: "string" as const, value })),
      },
    ],
  };
  if (hidden === "manual") sheet.hiddenRows = new Set([2]);
  if (hidden === "worksheet") sheet.filter = filter;
  if (hidden === "table") {
    sheet.tables = [
      {
        id: "table",
        name: "Produce",
        range,
        columns: [
          { id: "a", name: "region" },
          { id: "b", name: "apple" },
          { id: "c", name: "pear" },
        ],
        style: createBuiltinTableStyles()[1]!,
        headerRow: true,
        totalRow: false,
        firstColumn: false,
        lastColumn: false,
        bandedRows: true,
        bandedColumns: false,
        filterButton: true,
        filter,
      },
    ];
  }
  drawing.chart.showHidden = true;
  const entries = unzipSync((await encodeXlsx(workbook)).bytes);
  return { entries, xml: strFromU8(entries[chartPart]!), range };
}

// WPS keeps <c:f> intact, drops the hidden point and assigns dense cache indices.
function compactCaches(xml: string, keep: readonly number[] = [0, 2]): string {
  return xml.replace(/<c:(strCache|numCache)>(.*?)<\/c:\1>/g, (cache: string) => {
    if (!cache.includes('<c:ptCount val="3"/>')) return cache;
    return cache
      .replace('<c:ptCount val="3"/>', `<c:ptCount val="${keep.length}"/>`)
      .replace(/<c:pt idx="(\d+)">.*?<\/c:pt>/g, (point, index) => {
        const dense = keep.indexOf(Number(index));
        return dense === -1 ? "" : point.replace(`idx="${index}"`, `idx="${dense}"`);
      });
  });
}

function plotVisible(xml: string): string {
  return xml.replace('<c:plotVisOnly val="0"/>', '<c:plotVisOnly val="1"/>');
}

function emptyWpsCaches(xml: string): string {
  return xml
    .replaceAll(
      /<c:cat><c:strRef>(<c:f>.*?<\/c:f>).*?<\/c:cat>/g,
      '<c:cat><c:numRef>$1<c:numCache><c:ptCount val="0"/></c:numCache></c:numRef></c:cat>',
    )
    .replaceAll(/(<c:val><c:numRef><c:f>.*?<\/c:f>)<c:numCache>.*?<\/c:numCache>/g, "$1");
}

function getChart(workbook: Workbook) {
  const sheet = getActiveSheet(workbook);
  const drawing = sheet.drawings?.[0];
  if (drawing?.kind !== "chart") throw new Error("Missing native chart.");
  return { chart: drawing.chart, sheet, evaluator: createWorkbookEvaluator(workbook, sheet.id) };
}

test.each(["manual", "worksheet", "table"] as const)(
  "keeps full live references but only visible cached rows for %s hides",
  async (hidden) => {
    const { entries, xml, range } = await fullCacheFixture(hidden);
    const compact = plotVisible(compactCaches(xml));
    expect(compact).not.toBe(xml);
    entries[chartPart] = strToU8(compact);

    const decoded = await decodeXlsx(zipSync(entries));
    expect(decoded.report.issues.some(({ code }) => code === "feature-omitted")).toBe(false);
    const drawing = getActiveSheet(decoded.workbook).drawings?.[0];
    expect(drawing).toMatchObject({ kind: "chart", chart: { range, showHidden: false } });

    const exported = await encodeXlsx(decoded.workbook);
    const output = strFromU8(unzipSync(exported.bytes)[chartPart]!);
    for (const column of ["A", "B", "C"])
      expect(output).toContain(`&apos;Data&apos;!$${column}$2:$${column}$4`);
    expect(output).toContain('<c:plotVisOnly val="1"/>');
    expect(output.match(/<c:ptCount val="2"\/>/g)).toHaveLength(4);
    expect(output).toContain('<c:pt idx="1"><c:v>south</c:v></c:pt>');
    expect(output).toContain('<c:pt idx="1"><c:v>120</c:v></c:pt>');
    for (const value of ["north", 100, 80]) expect(output).not.toContain(`<c:v>${value}</c:v>`);
    const reopened = (await decodeXlsx(exported.bytes)).workbook;
    const sheet = getActiveSheet(reopened);
    const restored = sheet.drawings?.[0];
    if (restored?.kind !== "chart") throw new Error("Missing round-tripped chart.");
    expect(restored.chart).toMatchObject({ range, showHidden: false });
    const data = getSheetChartData(
      sheet,
      { ...restored.chart, showHidden: true },
      createWorkbookEvaluator(reopened, sheet.id),
    );
    expect(data.categories).toEqual(["east", "north", "south"]);
    expect(data.series.map(({ values }) => values)).toEqual([
      [60, 100, 120],
      [70, 80, 90],
    ]);
  },
);

test.each([
  ["not a visible-only chart", "manual", (xml: string) => compactCaches(xml)],
  ["the dropped row is visible", "none", (xml: string) => plotVisible(compactCaches(xml))],
  [
    "stale numerical results",
    "manual",
    (xml: string) => plotVisible(compactCaches(xml)).replace("<c:v>120</c:v>", "<c:v>100</c:v>"),
  ],
  [
    "a different category",
    "manual",
    (xml: string) =>
      plotVisible(compactCaches(xml)).replaceAll("<c:v>south</c:v>", "<c:v>north</c:v>"),
  ],
  ["an omitted visible row", "manual", (xml: string) => plotVisible(compactCaches(xml, [0]))],
  [
    "only one of the caches is packed",
    "manual",
    (xml: string) =>
      plotVisible(compactCaches(xml)).replace(
        /<c:numCache>.*?<\/c:numCache>/,
        xml.match(/<c:numCache>.*?<\/c:numCache>/)![0],
      ),
  ],
] as const)("omits unsafe compact caches when %s", async (_reason, hidden, corrupt) => {
  const { entries, xml } = await fullCacheFixture(hidden);
  entries[chartPart] = strToU8(corrupt(xml));
  const decoded = await decodeXlsx(zipSync(entries));
  expect(getActiveSheet(decoded.workbook).drawings ?? []).toEqual([]);
  expect(decoded.report.issues).toContainEqual(
    expect.objectContaining({
      code: "feature-omitted",
      locations: [chartPart],
    }),
  );
});

test("retains verified full caches with either visibility setting", async () => {
  const { entries, xml } = await fullCacheFixture("worksheet", ["absent"]);
  for (const showHidden of [true, false]) {
    entries[chartPart] = strToU8(showHidden ? xml : plotVisible(xml));
    const decoded = await decodeXlsx(zipSync(entries));
    expect(getActiveSheet(decoded.workbook).drawings?.[0]).toMatchObject({
      kind: "chart",
      chart: { showHidden },
    });
  }
});

test.each(["worksheet", "table"] as const)(
  "retains a live chart when %s filtering hides all its data",
  async (filter) => {
    const { entries, xml, range } = await fullCacheFixture(filter, ["absent"], null);
    entries[chartPart] = strToU8(plotVisible(emptyWpsCaches(xml)));
    const { workbook } = await decodeXlsx(zipSync(entries));
    const encoded = await encodeXlsx(workbook);
    const output = strFromU8(unzipSync(encoded.bytes)[chartPart]!);
    expect(output).toContain('<c:plotVisOnly val="1"/>');
    expect(output).toContain(
      '<c:cat><c:numRef><c:f>&apos;Data&apos;!$A$2:$A$4</c:f><c:numCache><c:ptCount val="0"/></c:numCache></c:numRef></c:cat>',
    );
    expect(output).toContain(
      "<c:val><c:numRef><c:f>&apos;Data&apos;!$B$2:$B$4</c:f></c:numRef></c:val>",
    );
    expect(output).not.toContain("<c:v>100</c:v>");

    const reopened = (await decodeXlsx(encoded.bytes)).workbook;
    const { chart, sheet, evaluator } = getChart(reopened);
    expect(chart).toMatchObject({ range, seriesBy: "columns", showHidden: false });
    expect(getSheetChartData(sheet, chart, evaluator).categories).toEqual([]);
    if (filter === "worksheet") sheet.filter = null;
    else sheet.tables![0]!.filter = null;
    const visible = getSheetChartData(sheet, chart, evaluator);
    expect(visible.categories).toEqual(["east", "north", "south"]);
    expect(visible.series.map(({ values }) => values)).toEqual([
      [60, 100, null],
      [70, 80, null],
    ]);
  },
);

test("retains the visible category when every plotted value is really blank", async () => {
  const { entries, xml, range } = await fullCacheFixture("worksheet", ["south"], null);
  entries[chartPart] = strToU8(plotVisible(compactCaches(xml, [2])));
  const { workbook } = await decodeXlsx(zipSync(entries));
  const encoded = await encodeXlsx(workbook);
  const output = strFromU8(unzipSync(encoded.bytes)[chartPart]!);
  expect(output).toContain('<c:pt idx="0"><c:v>south</c:v></c:pt>');
  expect(output).toContain(
    '<c:f>&apos;Data&apos;!$B$2:$B$4</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="1"/></c:numCache>',
  );
  const { chart, sheet, evaluator } = getChart((await decodeXlsx(encoded.bytes)).workbook);
  expect(chart.range).toEqual(range);
  expect(getSheetChartData(sheet, chart, evaluator).series.map(({ values }) => values)).toEqual([
    [null],
    [null],
  ]);
});

test("keeps the last-category label definition when all rows are filtered out", async () => {
  const { entries, xml } = await fullCacheFixture("worksheet", ["absent"]);
  entries[chartPart] = strToU8(plotVisible(emptyWpsCaches(xml)));
  const { workbook } = await decodeXlsx(zipSync(entries));
  const { chart } = getChart(workbook);
  chart.labels = true;
  chart.elements = { labelScope: "lastCategory" };
  const encoded = await encodeXlsx(workbook);
  const {
    chart: reopened,
    sheet,
    evaluator,
  } = getChart((await decodeXlsx(encoded.bytes)).workbook);
  expect(reopened.elements?.labelScope).toBe("lastCategory");
  expect(getSheetChartData(sheet, reopened, evaluator).categories).toEqual([]);
});

test.each([null, "100", "pending"])(
  "verifies the physical row behind a compacted zero over %j",
  async (tail) => {
    const { entries, xml } = await fullCacheFixture("worksheet", ["east", "south"], tail);
    entries[chartPart] = strToU8(
      plotVisible(compactCaches(xml)).replace(
        /<\/c:numCache>/,
        '<c:pt idx="1"><c:v>0</c:v></c:pt></c:numCache>',
      ),
    );
    const { workbook, report } = await decodeXlsx(zipSync(entries));
    if (tail !== "pending") {
      expect(getActiveSheet(workbook).drawings ?? []).toEqual([]);
      return;
    }
    expect(report.issues).toContainEqual(
      expect.objectContaining({ code: "chart-cache-normalized" }),
    );
    const { chart, sheet, evaluator } = getChart(workbook);
    expect(getSheetChartData(sheet, chart, evaluator).series[0]?.values).toEqual([60, null]);
  },
);

test.each([
  ["visible rows", "none", (xml: string) => plotVisible(emptyWpsCaches(xml))],
  ["show-hidden", "worksheet", emptyWpsCaches],
  [
    "an unproven category ref",
    "worksheet",
    (xml: string) => plotVisible(emptyWpsCaches(xml).replaceAll("$A$2:$A$4", "$A$2:$A$3")),
  ],
  [
    "an unexpected cached point",
    "worksheet",
    (xml: string) =>
      plotVisible(
        emptyWpsCaches(xml).replaceAll(
          '<c:ptCount val="0"/>',
          '<c:ptCount val="0"/><c:pt idx="0"><c:v>1</c:v></c:pt>',
        ),
      ),
  ],
] as const)("omits a zero-cache chart with %s", async (_reason, hidden, change) => {
  const { entries, xml } = await fullCacheFixture(hidden, ["absent"]);
  entries[chartPart] = strToU8(change(xml));
  const { workbook, report } = await decodeXlsx(zipSync(entries));
  expect(getActiveSheet(workbook).drawings ?? []).toEqual([]);
  expect(report.issues).toContainEqual(expect.objectContaining({ code: "feature-omitted" }));
});
