import { nativeChartAxisTitle } from "./native-chart-axis-titles.js";
import {
  nativeChartAxisLine,
  nativeChartSeriesColors,
  nativeChartLegendSurface,
  nativeChartSurface,
  nativeChartTextBody,
  nativeChartTextProperties,
} from "./native-chart-styles.js";
import { DEFAULT_CHART_PALETTE } from "@sheetcraft/core/chart-presentation";
import { nativeChartRgb, nativeValueAxisNumberCode } from "./native-chart-style-capabilities.js";
import { strToU8 } from "fflate/browser";
import { formatCellAddress } from "@sheetcraft/core/coordinates";
import type { ChartValueAxisFormat } from "@sheetcraft/core/chart-format";
import type { ChartData, SheetChart } from "@sheetcraft/core/sheet-charts";
import type { SheetChartDrawing } from "@sheetcraft/core/sheet-drawings";
import type { CellNumberFormat } from "@sheetcraft/core/style";
import type { CellRange, Workbook } from "@sheetcraft/core/workbook";
import { nativeChartElementValues } from "./native-chart-elements.js";
import { toExcelNumberFormat } from "./number-format.js";
import { xml } from "./pivot-xml.js";

const CHART_NS = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const ART_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export type ColumnChartSeriesSourceRef = {
  valueRange: CellRange | null;
  valueSheetName: string;
  valueLiterals?: Array<number | null>;
  nameRange: CellRange | null;
  nameSheetName: string;
  nameLiteral?: boolean;
};

export type ColumnChartSource = {
  data: ChartData;
  valueRanges: CellRange[];
  nameRanges: Array<CellRange | null>;
  categoryRange: CellRange | null;
  names: string[];
  categorySheetName?: string;
  xValueRange?: CellRange | null;
  xValueSheetName?: string;
  xValueLiterals?: Array<number | null>;
  xName?: string;
  xNameRange?: CellRange | null;
  xNameSheetName?: string;
  xNumberFormat?: CellNumberFormat;
  seriesRefs?: ColumnChartSeriesSourceRef[];
};

export function validXmlText(value: string): boolean {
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

export function columnChartReference(sheet: string, range: CellRange): string {
  const prefix = `'${sheet.replace(/'/g, "''")}'!`;
  const absolute = (cell: CellRange["start"]) =>
    formatCellAddress(cell).replace(/^([A-Z]+)(\d+)$/, "$$$1$$$2");
  const first = absolute(range.start);
  const last = absolute(range.end);
  return `${prefix}${first}${first === last ? "" : `:${last}`}`;
}

function stringCache(values: readonly string[]): string {
  return `<c:ptCount val="${values.length}"/>${values
    .map((value, index) => `<c:pt idx="${index}"><c:v>${xml(value)}</c:v></c:pt>`)
    .join("")}`;
}

function numericPoints(values: readonly (number | null)[]): string {
  return values
    .flatMap((value, point) =>
      value === null ? [] : [`<c:pt idx="${point}"><c:v>${value}</c:v></c:pt>`],
    )
    .join("");
}

function seriesTitleXml(
  name: string,
  nameRange: CellRange | null,
  nameSheet: string,
  literal: boolean,
): string {
  if (literal) return `<c:tx><c:v>${xml(name)}</c:v></c:tx>`;
  // WPS's Edit Series producer uses a quoted string constant when no
  // worksheet title cell exists. Only generated Core index names use it.
  const nameReference = nameRange
    ? columnChartReference(nameSheet, nameRange)
    : JSON.stringify(name);
  return `<c:tx><c:strRef><c:f>${xml(nameReference)}</c:f><c:strCache>${stringCache([name])}</c:strCache></c:strRef></c:tx>`;
}

function valueAxisXml(
  axId: string,
  axPos: string,
  crossAx: string,
  axis: ChartValueAxisFormat | undefined,
  percentStacked: boolean,
  crossBetween: "between" | "midCat",
): string {
  const scaleFactor = percentStacked ? 100 : 1;
  const axisNumberCode =
    axis?.numberFormat === undefined ? "General" : nativeValueAxisNumberCode(axis.numberFormat);
  if (
    axisNumberCode === undefined ||
    (axis?.linkedToSource === true && axis.numberFormat !== undefined)
  )
    throw new Error("Unsupported value axis number format.");
  const sourceLinked = axis?.linkedToSource ?? axis?.numberFormat === undefined;
  const maxXml = axis?.max !== undefined ? `<c:max val="${axis.max / scaleFactor}"/>` : "";
  const minXml = axis?.min !== undefined ? `<c:min val="${axis.min / scaleFactor}"/>` : "";
  const majorGrid = axis?.majorGridlines === false ? "" : "<c:majorGridlines/>";
  const minorGrid = axis?.minorGridlines === true ? "<c:minorGridlines/>" : "";
  const lineXml = nativeChartAxisLine(axis?.line);
  const majorUnitXml =
    axis?.majorUnit !== undefined ? `<c:majorUnit val="${axis.majorUnit / scaleFactor}"/>` : "";
  const minorUnitXml =
    axis?.minorUnit !== undefined ? `<c:minorUnit val="${axis.minorUnit / scaleFactor}"/>` : "";
  const dispUnitsXml =
    axis?.displayUnit !== undefined && axis.displayUnit !== "none" && !percentStacked
      ? `<c:dispUnits><c:builtInUnit val="${axis.displayUnit}"/></c:dispUnits>`
      : "";
  return `<c:valAx><c:axId val="${axId}"/><c:scaling><c:orientation val="${axis?.reverse ? "maxMin" : "minMax"}"/>${maxXml}${minXml}</c:scaling><c:delete val="${axis?.show === false ? "1" : "0"}"/><c:axPos val="${axPos}"/>${majorGrid}${minorGrid}${nativeChartAxisTitle(axis, nativeChartTextProperties)}<c:numFmt formatCode="${xml(axisNumberCode)}" sourceLinked="${Number(sourceLinked)}"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${lineXml}${nativeChartTextBody(axis?.text)}<c:crossAx val="${crossAx}"/><c:crosses val="autoZero"/><c:crossBetween val="${crossBetween}"/>${majorUnitXml}${minorUnitXml}${dispUnitsXml}</c:valAx>`;
}

function categoryAxisXml(
  axId: string,
  axPos: string,
  crossAx: string,
  deleted: boolean,
  axis: NonNullable<SheetChart["format"]>["categoryAxis"] | undefined,
  includeExtras = true,
): string {
  const isDeleted = deleted || axis?.show === false;
  const lineXml = includeExtras ? nativeChartAxisLine(axis?.line) : "";
  const titleXml = includeExtras ? nativeChartAxisTitle(axis, nativeChartTextProperties) : "";
  const bodyXml = includeExtras ? nativeChartTextBody(axis?.text, false, axis?.labelAngle) : "";
  return `<c:catAx><c:axId val="${axId}"/><c:scaling><c:orientation val="${includeExtras && axis?.reverse ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="${Number(isDeleted)}"/><c:axPos val="${axPos}"/>${titleXml}<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${lineXml}${bodyXml}<c:crossAx val="${crossAx}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx>`;
}

function seriesMarkerXml(
  markers: boolean,
  symbol: "circle" | "square" | undefined,
  sizePt: number | undefined,
  paint: string,
  hasColor: boolean,
): string {
  return !markers
    ? `<c:marker><c:symbol val="none"/></c:marker>`
    : `<c:marker><c:symbol val="${symbol ?? "circle"}"/><c:size val="${sizePt ?? 5}"/>${hasColor ? `<c:spPr><a:solidFill>${paint}</a:solidFill><a:ln><a:solidFill>${paint}</a:solidFill></a:ln></c:spPr>` : ""}</c:marker>`;
}

export function columnChartXml(
  workbook: Workbook,
  sheetName: string,
  drawing: SheetChartDrawing,
  source: ColumnChartSource,
  pivotIdentity?: string,
): Uint8Array {
  const chart = drawing.chart;
  if (pivotIdentity !== undefined) {
    const category = source.categoryRange
      ? `<c:cat><c:strRef><c:f>${xml(columnChartReference(sheetName, source.categoryRange))}</c:f><c:strCache>${stringCache(source.data.categories)}</c:strCache></c:strRef></c:cat>`
      : "";
    const series = source.data.series
      .map((item, index) => {
        const name = source.names[index]!;
        const nameRange = source.nameRanges[index]!;
        const nameReference = nameRange
          ? columnChartReference(sheetName, nameRange)
          : JSON.stringify(name);
        const numberFormat = item.numberFormat ? toExcelNumberFormat(item.numberFormat) : "General";
        const points = numericPoints(item.values);
        const paint = `<a:schemeClr val="accent${(index % 6) + 1}"/>`;
        return `<c:ser><c:idx val="${index}"/><c:order val="${index}"/><c:tx><c:strRef><c:f>${xml(nameReference)}</c:f><c:strCache>${stringCache([name])}</c:strCache></c:strRef></c:tx><c:spPr><a:solidFill>${paint}</a:solidFill><a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/>${category}<c:val><c:numRef><c:f>${xml(columnChartReference(sheetName, source.valueRanges[index]!))}</c:f><c:numCache><c:formatCode>${xml(numberFormat)}</c:formatCode><c:ptCount val="${source.data.categories.length}"/>${points}</c:numCache></c:numRef></c:val></c:ser>`;
      })
      .join("");
    const title = chart.title
      ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${xml(chart.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
      : `<c:autoTitleDeleted val="1"/>`;
    const labels = `<c:dLbls><c:showLegendKey val="0"/><c:showVal val="${Number(chart.labels)}"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>`;
    const legend = chart.legend
      ? `<c:legend><c:legendPos val="r"/><c:layout/><c:overlay val="0"/></c:legend>`
      : "";
    return strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="${CHART_NS}" xmlns:a="${ART_NS}" xmlns:r="${REL_NS}"><c:date1904 val="${Number(workbook.dateSystem === "1904")}"/><c:style val="2"/><c:pivotSource><c:name>${xml(pivotIdentity)}</c:name><c:fmtId val="0"/></c:pivotSource><c:chart>${title}<c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}${labels}<c:gapWidth val="150"/><c:overlap val="0"/><c:axId val="1"/><c:axId val="2"/></c:barChart><c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="2"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="1"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx></c:plotArea>${legend}<c:plotVisOnly val="${Number(!chart.showHidden)}"/><c:dispBlanksAs val="gap"/><c:showDLblsOverMax val="0"/></c:chart><c:extLst><c:ext uri="{781A3756-C4B2-4CAC-9D66-4F8BD8637D16}" xmlns:c14="http://schemas.microsoft.com/office/drawing/2007/8/2/chart"><c14:pivotOptions><c14:dropZoneFilter val="1"/><c14:dropZoneCategories val="1"/><c14:dropZoneData val="1"/><c14:dropZoneSeries val="1"/><c14:dropZonesVisible val="1"/></c14:pivotOptions></c:ext></c:extLst></c:chartSpace>`,
    );
  }

  const elements = nativeChartElementValues(chart);
  const percentStacked = chart.stacked && chart.presentation?.percentStacked === true;
  const grouping = percentStacked ? "percentStacked" : chart.stacked ? "stacked" : "clustered";
  const lineGrouping = percentStacked ? "percentStacked" : chart.stacked ? "stacked" : "standard";
  const noVisibleRows = source.data.categories.length === 0;
  const categoryFormula = source.categoryRange
    ? `<c:f>${xml(columnChartReference(source.categorySheetName ?? sheetName, source.categoryRange))}</c:f>`
    : "";
  const category = !categoryFormula
    ? ""
    : noVisibleRows
      ? `<c:cat><c:numRef>${categoryFormula}<c:numCache><c:ptCount val="0"/></c:numCache></c:numRef></c:cat>`
      : `<c:cat><c:strRef>${categoryFormula}<c:strCache>${stringCache(source.data.categories)}</c:strCache></c:strRef></c:cat>`;
  const isScatter = chart.type === "scatter";
  const isPie = chart.type === "pie" || chart.type === "doughnut";
  const plottedOffset = isScatter && source.data.series.length > 1 ? 1 : 0;
  const plottedCount =
    chart.type === "pie"
      ? Math.min(1, source.data.series.length)
      : source.data.series.length - plottedOffset;
  const plottedSeries = source.data.series.slice(plottedOffset, plottedOffset + plottedCount);
  const plottedNames = source.names.slice(plottedOffset, plottedOffset + plottedCount);
  const valueRangeOffset =
    isScatter && source.valueRanges.length === source.data.series.length ? 1 : 0;
  const nameRangeOffset =
    isScatter && source.nameRanges.length === source.data.series.length ? 1 : 0;
  const colors = nativeChartSeriesColors(
    chart,
    plottedNames,
    plottedSeries.map((entry) => ({ id: entry.id, colorIndex: entry.colorIndex })),
  );
  const seriesFormatById = new Map((chart.format?.series ?? []).map((entry) => [entry.id, entry]));

  const titleStyle = {
    ...(chart.format?.title?.scriptFonts ? {} : { fontFamily: "Arial" }),
    fontSize: 15,
    bold: false,
    ...chart.format?.title,
  };
  const title = chart.title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${nativeChartTextProperties(titleStyle)}</a:pPr><a:r><a:t>${xml(chart.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="${Number(elements.titleOverlay)}"/></c:title>`
    : `<c:autoTitleDeleted val="1"/>`;
  const legend = chart.legend
    ? `<c:legend><c:legendPos val="${elements.legendPosition}"/><c:layout/><c:overlay val="${Number(elements.legendOverlay)}"/>${nativeChartLegendSurface(chart.format?.legend?.surface)}${nativeChartTextBody(chart.format?.legend?.text, true)}</c:legend>`
    : "";
  const plotSurface = nativeChartSurface(chart.format?.plot);

  const serNameFlag = elements.labelContent === "seriesAndValue" ? "1" : "0";
  const separatorXml =
    elements.labelContent === "seriesAndValue" ? "<c:separator>, </c:separator>" : "";
  const buildFamilyLabels = (includePos: boolean): string => {
    if (elements.labelScope === "lastSeries") {
      return `<c:dLbls><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>`;
    }
    const pointDeletes =
      elements.labelScope === "lastCategory"
        ? source.data.categories.length === 1
          ? '<c:dLbl><c:idx val="0"/><c:delete val="0"/></c:dLbl>'
          : Array.from(
              { length: source.data.categories.length - 1 },
              (_, pt) => `<c:dLbl><c:idx val="${pt}"/><c:delete val="1"/></c:dLbl>`,
            ).join("")
        : "";
    const posXml =
      includePos && elements.labelPosition ? `<c:dLblPos val="${elements.labelPosition}"/>` : "";
    return `<c:dLbls>${pointDeletes}${posXml}<c:showLegendKey val="0"/><c:showVal val="${Number(chart.labels)}"/><c:showCatName val="0"/><c:showSerName val="${serNameFlag}"/><c:showPercent val="0"/><c:showBubbleSize val="0"/>${separatorXml}</c:dLbls>`;
  };
  const seriesLabelsXml = (globalIndex: number, includePos: boolean): string => {
    if (elements.labelScope !== "lastSeries") return "";
    if (globalIndex < plottedSeries.length - 1) return `<c:dLbls><c:delete val="1"/></c:dLbls>`;
    const posXml =
      includePos && elements.labelPosition ? `<c:dLblPos val="${elements.labelPosition}"/>` : "";
    return `<c:dLbls>${posXml}<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="${serNameFlag}"/><c:showPercent val="0"/><c:showBubbleSize val="0"/>${separatorXml}</c:dLbls>`;
  };

  let view3DXml = "";
  let plotsXml = "";
  let axesXml = "";

  if (isPie) {
    const palette = chart.presentation?.palette ?? DEFAULT_CHART_PALETTE;
    const pieStyle = chart.presentation?.pieStyle;
    const dPts = source.data.categories
      .map((_, k) => {
        const rgb = nativeChartRgb(palette[k % palette.length]!)!;
        return `<c:dPt><c:idx val="${k}"/><c:invertIfNegative val="0"/><c:spPr><a:solidFill><a:srgbClr val="${rgb}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr></c:dPt>`;
      })
      .join("");
    const explosionXml = chart.presentation?.pieExploded ? '<c:explosion val="25"/>' : "";
    const pieSerXml = plottedSeries
      .map((entry, index) => {
        const name = plottedNames[index]!;
        const ref = source.seriesRefs?.[index];
        const nameRange = ref ? ref.nameRange : (source.nameRanges[index] ?? null);
        const nameSheet = ref ? ref.nameSheetName : sheetName;
        const tx = seriesTitleXml(name, nameRange, nameSheet, ref?.nameLiteral === true);
        const numberFormat = entry.numberFormat
          ? toExcelNumberFormat(entry.numberFormat)
          : "General";
        const valRange = ref ? ref.valueRange : source.valueRanges[index]!;
        const valSheet = ref ? ref.valueSheetName : sheetName;
        const points = numericPoints(entry.values);
        const fillRgb = nativeChartRgb(colors[index] ?? palette[0]!)!;
        return `<c:ser><c:idx val="${index}"/><c:order val="${index}"/>${tx}<c:spPr><a:solidFill><a:srgbClr val="${fillRgb}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/>${dPts}${explosionXml}${category}<c:val><c:numRef><c:f>${xml(columnChartReference(valSheet, valRange!))}</c:f><c:numCache><c:formatCode>${xml(numberFormat)}</c:formatCode><c:ptCount val="${source.data.categories.length}"/>${points}</c:numCache></c:numRef></c:val></c:ser>`;
      })
      .join("");
    const pieLabelsMode = chart.presentation?.pieLabels;
    const showVal = pieLabelsMode ? 0 : Number(chart.labels);
    const showCat = pieLabelsMode === "categoryPercent" ? 1 : 0;
    const showPct = pieLabelsMode ? 1 : 0;
    const pieLabels = `<c:dLbls><c:showLegendKey val="0"/><c:showVal val="${showVal}"/><c:showCatName val="${showCat}"/><c:showSerName val="0"/><c:showPercent val="${showPct}"/><c:showBubbleSize val="0"/><c:showLeaderLines val="${Number(chart.labels)}"/></c:dLbls>`;
    if (chart.type === "doughnut") {
      plotsXml = `<c:doughnutChart><c:varyColors val="1"/>${pieSerXml}${pieLabels}<c:firstSliceAng val="0"/><c:holeSize val="${chart.presentation?.doughnutHole ?? 50}"/></c:doughnutChart>`;
    } else if (pieStyle === "threeD") {
      view3DXml = `<c:view3D><c:rotX val="30"/><c:rotY val="0"/><c:perspective val="30"/></c:view3D>`;
      plotsXml = `<c:pie3DChart><c:varyColors val="1"/>${pieSerXml}${pieLabels}</c:pie3DChart>`;
    } else if (pieStyle === "pieOfPie" || pieStyle === "barOfPie") {
      plotsXml = `<c:ofPieChart><c:ofPieType val="${pieStyle === "barOfPie" ? "bar" : "pie"}"/><c:varyColors val="1"/>${pieSerXml}${pieLabels}<c:splitType val="pos"/><c:splitPos val="${Math.ceil(source.data.categories.length / 3)}"/><c:secondPieSize val="75"/></c:ofPieChart>`;
    } else {
      plotsXml = `<c:pieChart><c:varyColors val="1"/>${pieSerXml}${pieLabels}<c:firstSliceAng val="0"/></c:pieChart>`;
    }
  } else if (isScatter) {
    const scatterStyle = chart.presentation?.scatterStyle ?? "marker";
    const hasLine = scatterStyle !== "marker";
    const hasMarkers =
      scatterStyle === "marker" || scatterStyle === "lineMarker" || scatterStyle === "smoothMarker";
    const isSmooth = scatterStyle === "smooth" || scatterStyle === "smoothMarker";
    const xSeries = source.data.series[0]!;
    const xFmt = source.xNumberFormat
      ? toExcelNumberFormat(source.xNumberFormat)
      : xSeries.numberFormat
        ? toExcelNumberFormat(xSeries.numberFormat)
        : "General";
    const xPoints = numericPoints(xSeries.values);
    const xValXml = source.xValueRange
      ? `<c:xVal><c:numRef><c:f>${xml(columnChartReference(source.xValueSheetName ?? sheetName, source.xValueRange))}</c:f><c:numCache><c:formatCode>${xml(xFmt)}</c:formatCode><c:ptCount val="${xSeries.values.length}"/>${xPoints}</c:numCache></c:numRef></c:xVal>`
      : `<c:xVal><c:numLit><c:formatCode>${xml(xFmt)}</c:formatCode><c:ptCount val="${xSeries.values.length}"/>${xPoints}</c:numLit></c:xVal>`;
    const scatterSer = plottedSeries
      .map((entry, index) => {
        const name = plottedNames[index]!;
        const nameRange = source.nameRanges[nameRangeOffset + index] ?? null;
        const tx = seriesTitleXml(name, nameRange, sheetName, false);
        const numberFormat = entry.numberFormat
          ? toExcelNumberFormat(entry.numberFormat)
          : "General";
        const valRange = source.valueRanges[valueRangeOffset + index]!;
        const points = numericPoints(entry.values);
        const paint = colors[index]
          ? `<a:srgbClr val="${nativeChartRgb(colors[index])!}"/>`
          : `<a:schemeClr val="accent${(index % 6) + 1}"/>`;
        const marker = seriesMarkerXml(hasMarkers, "circle", 5, paint, Boolean(colors[index]));
        const spPr = hasLine
          ? `<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill>${paint}</a:solidFill><a:round/></a:ln></c:spPr>`
          : `<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>`;
        return `<c:ser><c:idx val="${index}"/><c:order val="${index}"/>${tx}${spPr}${marker}${xValXml}<c:yVal><c:numRef><c:f>${xml(columnChartReference(sheetName, valRange))}</c:f><c:numCache><c:formatCode>${xml(numberFormat)}</c:formatCode><c:ptCount val="${entry.values.length}"/>${points}</c:numCache></c:numRef></c:yVal><c:smooth val="${Number(isSmooth)}"/></c:ser>`;
      })
      .join("");
    const scatterLabels = buildFamilyLabels(false);
    plotsXml = `<c:scatterChart><c:scatterStyle val="${scatterStyle}"/><c:varyColors val="0"/>${scatterSer}${scatterLabels}<c:axId val="1"/><c:axId val="2"/></c:scatterChart>`;
    axesXml =
      valueAxisXml("1", "b", "2", chart.format?.xValueAxis, false, "midCat") +
      valueAxisXml("2", "l", "1", chart.format?.valueAxis, false, "midCat");
  } else if (chart.type === "radar") {
    const radarSer = plottedSeries
      .map((entry, index) => {
        const ref = source.seriesRefs?.[index];
        const name = plottedNames[index]!;
        const nameRange = ref ? ref.nameRange : (source.nameRanges[index] ?? null);
        const nameSheet = ref ? ref.nameSheetName : sheetName;
        const tx = seriesTitleXml(name, nameRange, nameSheet, ref?.nameLiteral === true);
        const numberFormat = entry.numberFormat
          ? toExcelNumberFormat(entry.numberFormat)
          : "General";
        const valRange = ref ? ref.valueRange : source.valueRanges[index]!;
        const valSheet = ref ? ref.valueSheetName : sheetName;
        const points = numericPoints(entry.values);
        const settings = entry.id !== undefined ? seriesFormatById.get(entry.id) : undefined;
        const lineWidth = Math.round((settings?.strokeWidth ?? 3) * 9525);
        const paint = colors[index]
          ? `<a:srgbClr val="${nativeChartRgb(colors[index])!}"/>`
          : `<a:schemeClr val="accent${(index % 6) + 1}"/>`;
        const marker = seriesMarkerXml(
          settings?.markers !== false,
          settings?.markerSymbol,
          settings?.markerSizePt,
          paint,
          Boolean(colors[index]),
        );
        const valXml =
          valRange === null
            ? `<c:val><c:numLit><c:formatCode>${xml(numberFormat)}</c:formatCode><c:ptCount val="${source.data.categories.length}"/>${points}</c:numLit></c:val>`
            : `<c:val><c:numRef><c:f>${xml(columnChartReference(valSheet, valRange))}</c:f><c:numCache><c:formatCode>${xml(numberFormat)}</c:formatCode><c:ptCount val="${source.data.categories.length}"/>${points}</c:numCache></c:numRef></c:val>`;
        return `<c:ser><c:idx val="${index}"/><c:order val="${index}"/>${tx}<c:spPr><a:ln w="${lineWidth}" cap="rnd"><a:solidFill>${paint}</a:solidFill><a:round/></a:ln></c:spPr>${marker}${category}${valXml}</c:ser>`;
      })
      .join("");
    const radarLabels = buildFamilyLabels(false);
    plotsXml = `<c:radarChart><c:radarStyle val="marker"/><c:varyColors val="0"/>${radarSer}${radarLabels}<c:axId val="1"/><c:axId val="2"/></c:radarChart>`;
    axesXml =
      categoryAxisXml("1", "b", "2", false, chart.format?.categoryAxis) +
      valueAxisXml("2", "l", "1", chart.format?.valueAxis, false, "between");
  } else {
    const horizontal = chart.type === "bar";
    const isCombo = chart.type === "combo";
    const buildSeriesXml = (
      entry: ChartData["series"][number],
      index: number,
      drawKind: "column" | "bar" | "line" | "area",
    ): string => {
      const ref = source.seriesRefs?.[index];
      const name = plottedNames[index]!;
      const nameRange = ref ? ref.nameRange : (source.nameRanges[index] ?? null);
      const nameSheet = ref ? ref.nameSheetName : sheetName;
      const tx = seriesTitleXml(name, nameRange, nameSheet, ref?.nameLiteral === true);
      const numberFormat = entry.numberFormat ? toExcelNumberFormat(entry.numberFormat) : "General";
      const valRange = ref ? ref.valueRange : source.valueRanges[index]!;
      const valSheet = ref ? ref.valueSheetName : sheetName;
      const points = numericPoints(entry.values);
      const settings = entry.id !== undefined ? seriesFormatById.get(entry.id) : undefined;
      const paint = colors[index]
        ? `<a:srgbClr val="${nativeChartRgb(colors[index])!}"/>`
        : `<a:schemeClr val="accent${(index % 6) + 1}"/>`;
      const cache = noVisibleRows
        ? ""
        : `<c:numCache><c:formatCode>${xml(numberFormat)}</c:formatCode><c:ptCount val="${source.data.categories.length}"/>${points}</c:numCache>`;
      const valXml =
        valRange === null
          ? `<c:val><c:numLit><c:formatCode>${xml(numberFormat)}</c:formatCode><c:ptCount val="${source.data.categories.length}"/>${points}</c:numLit></c:val>`
          : `<c:val><c:numRef><c:f>${xml(columnChartReference(valSheet, valRange))}</c:f>${cache}</c:numRef></c:val>`;
      const serLbls = seriesLabelsXml(index, drawKind === "column" || drawKind === "bar");
      if (drawKind === "line") {
        const lineWidth = Math.round((settings?.strokeWidth ?? 3) * 9525);
        const markersOn =
          settings?.markers ?? (isCombo ? false : (chart.presentation?.lineMarkers ?? true));
        const marker = seriesMarkerXml(
          markersOn,
          settings?.markerSymbol,
          settings?.markerSizePt,
          paint,
          Boolean(colors[index]),
        );
        return `<c:ser><c:idx val="${index}"/><c:order val="${index}"/>${tx}<c:spPr><a:ln w="${lineWidth}" cap="rnd"><a:solidFill>${paint}</a:solidFill><a:round/></a:ln></c:spPr>${marker}${serLbls}${category}${valXml}<c:smooth val="${Number(settings?.smooth === true)}"/></c:ser>`;
      }
      if (drawKind === "area") {
        return `<c:ser><c:idx val="${index}"/><c:order val="${index}"/>${tx}<c:spPr><a:solidFill>${paint}</a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>${serLbls}${category}${valXml}</c:ser>`;
      }
      return `<c:ser><c:idx val="${index}"/><c:order val="${index}"/>${tx}<c:spPr><a:solidFill>${paint}</a:solidFill><a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/>${serLbls}${category}${valXml}</c:ser>`;
    };

    const grouped = plottedSeries.map((entry, index) => {
      const settings = entry.id !== undefined ? seriesFormatById.get(entry.id) : undefined;
      const drawKind: "column" | "bar" | "line" | "area" = isCombo
        ? settings?.drawType === "line"
          ? "line"
          : "column"
        : chart.type === "bar" || chart.type === "line" || chart.type === "area"
          ? chart.type
          : "column";
      const axis: "primary" | "secondary" =
        settings?.axis === "secondary" ? "secondary" : "primary";
      return { entry, index, drawKind, axis };
    });
    const hasSecondary = grouped.some((item) => item.axis === "secondary");
    const groups: Array<{
      drawKind: "column" | "bar" | "line" | "area";
      axis: "primary" | "secondary";
      items: typeof grouped;
    }> = [];
    for (const axis of ["primary", "secondary"] as const) {
      for (const drawKind of ["column", "bar", "area", "line"] as const) {
        const items = grouped.filter((item) => item.drawKind === drawKind && item.axis === axis);
        if (items.length) groups.push({ drawKind, axis, items });
      }
    }
    const gapWidth = chart.format?.bar?.gapWidth ?? (horizontal ? 140 : 150);
    const overlap = chart.format?.bar?.overlap ?? (chart.stacked ? 100 : horizontal ? -40 : 0);
    plotsXml = groups
      .map((group) => {
        const catId = group.axis === "primary" ? "1" : "3";
        const valId = group.axis === "primary" ? "2" : "4";
        const serBody = group.items
          .map((item) => buildSeriesXml(item.entry, item.index, group.drawKind))
          .join("");
        const axIds = `<c:axId val="${catId}"/><c:axId val="${valId}"/>`;
        if (group.drawKind === "line") {
          const familyMarkers = isCombo ? false : (chart.presentation?.lineMarkers ?? true);
          return `<c:lineChart><c:grouping val="${lineGrouping}"/><c:varyColors val="0"/>${serBody}${buildFamilyLabels(false)}<c:marker val="${Number(familyMarkers)}"/><c:smooth val="0"/>${axIds}</c:lineChart>`;
        }
        if (group.drawKind === "area") {
          return `<c:areaChart><c:grouping val="${lineGrouping}"/><c:varyColors val="0"/>${serBody}${buildFamilyLabels(false)}${axIds}</c:areaChart>`;
        }
        return `<c:barChart><c:barDir val="${horizontal ? "bar" : "col"}"/><c:grouping val="${grouping}"/><c:varyColors val="0"/>${serBody}${buildFamilyLabels(true)}<c:gapWidth val="${gapWidth}"/><c:overlap val="${overlap}"/>${axIds}</c:barChart>`;
      })
      .join("");
    axesXml =
      categoryAxisXml("1", horizontal ? "l" : "b", "2", false, chart.format?.categoryAxis) +
      valueAxisXml(
        "2",
        horizontal ? "b" : "l",
        "1",
        chart.format?.valueAxis,
        percentStacked,
        "between",
      ) +
      (hasSecondary
        ? categoryAxisXml("3", horizontal ? "r" : "t", "4", true, undefined, false) +
          valueAxisXml(
            "4",
            horizontal ? "t" : "r",
            "3",
            chart.format?.secondaryValueAxis,
            percentStacked,
            "between",
          )
        : "");
  }

  return strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="${CHART_NS}" xmlns:a="${ART_NS}" xmlns:r="${REL_NS}"><c:date1904 val="${Number(workbook.dateSystem === "1904")}"/><c:style val="2"/><c:chart>${title}${view3DXml}<c:plotArea><c:layout/>${plotsXml}${axesXml}${plotSurface}</c:plotArea>${legend}<c:plotVisOnly val="${Number(!chart.showHidden)}"/><c:dispBlanksAs val="gap"/><c:showDLblsOverMax val="0"/></c:chart></c:chartSpace>`,
  );
}
