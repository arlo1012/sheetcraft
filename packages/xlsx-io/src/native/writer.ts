import { strToU8 } from "fflate/browser";
import {
  getCellTextStyleSegments,
  normalizeCellTextFontRuns,
  type CellTextRunStyle,
} from "@sheetcraft/core/text-font-runs";
import type { ThemeColorSlot } from "@sheetcraft/core/workbook-theme";
import { MAIN_NS, PACKAGE_NS, REL_NS, addRelationship, relationships, xml } from "../pivot-xml.js";
import { OoxmlPackageBuilder } from "../ooxml-package.js";
import type { NativeCell, NativeSheetData, NativeWorkbookData } from "./model.js";
import { NativeStyleWriter } from "./writer-styles.js";
import { writeNativeSheetAttachments, type NativePartType } from "./writer-attachments.js";
import { xlsxText } from "./writer-text.js";
import { writeNativeDefaultTheme } from "./writer-theme.js";
import { assertNativeWorksheetName } from "./writer-names.js";
import { assertNativeVisibleSheets, nativeSheetState } from "./sheet-state.js";
import { xlsxFormula } from "./writer-formulas.js";

const HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const CONTENT_NS = "http://schemas.openxmlformats.org/package/2006/content-types";
const SPREADSHEET_CONTENT = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
export const XDA_NS = "http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray";
export const XLDAPR_METADATA_TYPE =
  '<metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/>';
export const XLDAPR_FUTURE_METADATA =
  '<futureMetadata name="XLDAPR" count="1"><bk><extLst><ext uri="{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk></futureMetadata>';
export const XLDAPR_CELL_METADATA =
  '<cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata>';

function dynamicArrayMetadataXml(): string {
  return `${HEADER}<metadata xmlns="${MAIN_NS}" xmlns:xda="${XDA_NS}"><metadataTypes count="1">${XLDAPR_METADATA_TYPE}</metadataTypes>${XLDAPR_FUTURE_METADATA}${XLDAPR_CELL_METADATA}</metadata>`;
}

function columnLabel(number: number): string {
  let label = "";
  for (let value = number; value > 0; value = Math.floor((value - 1) / 26))
    label = String.fromCharCode(65 + ((value - 1) % 26)) + label;
  return label;
}

function dateSerial(date: Date, date1904: boolean): number {
  const days = date.getTime() / 86_400_000;
  if (!Number.isFinite(days)) throw new Error("Invalid XLSX date value.");
  if (date1904) return days + 24_107;
  const serial = days + 25_569;
  // Excel's fictitious 1900-02-29 occupies serial 60.
  return serial < 61 ? serial - 1 : serial;
}

function scalarValue(value: unknown, date1904: boolean): { type?: string; content: string } {
  if (value === undefined || value === null) return { content: "" };
  if (value instanceof Date) return { content: `<v>${dateSerial(value, date1904)}</v>` };
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return { type: "e", content: "<v>#NUM!</v>" };
    return { content: `<v>${value}</v>` };
  }
  if (typeof value === "boolean") return { type: "b", content: `<v>${value ? 1 : 0}</v>` };
  if (typeof value === "string") return { type: "str", content: `<v>${xlsxText(value)}</v>` };
  if (typeof value === "object" && "error" in value && typeof value.error === "string")
    return { type: "e", content: `<v>${xlsxText(value.error)}</v>` };
  throw new Error("Unsupported native XLSX cell value.");
}

const THEME_SLOT_INDEX: Record<ThemeColorSlot, number> = {
  light1: 0,
  dark1: 1,
  light2: 2,
  dark2: 3,
  accent1: 4,
  accent2: 5,
  accent3: 6,
  accent4: 7,
  accent5: 8,
  accent6: 9,
  hyperlink: 10,
  followedHyperlink: 11,
};

function runBaseStyleFromNativeFont(fontValue: unknown): CellTextRunStyle {
  if (!fontValue || typeof fontValue !== "object") return {};
  const font = fontValue as Record<string, unknown>;
  const result: { -readonly [K in keyof CellTextRunStyle]?: CellTextRunStyle[K] } = {};
  if (typeof font.name === "string" && font.name.trim()) result.fontFamily = font.name.trim();
  if (font.scheme === "major" || font.scheme === "minor") result.fontTheme = font.scheme;
  if (typeof font.size === "number" && Number.isFinite(font.size) && font.size >= 1)
    result.fontSize = font.size;
  if (typeof font.bold === "boolean") result.bold = font.bold;
  if (typeof font.italic === "boolean") result.italic = font.italic;
  if (typeof font.strike === "boolean") result.strikethrough = font.strike;
  if (
    font.underline === true ||
    font.underline === false ||
    font.underline === "double" ||
    font.underline === "singleAccounting" ||
    font.underline === "doubleAccounting"
  )
    result.underline = font.underline;
  else if (font.underline === "single") result.underline = true;
  else if (font.underline === "none") result.underline = false;
  if (font.vertAlign === "superscript" || font.vertAlign === "subscript")
    result.fontScript = font.vertAlign;
  else if (font.vertAlign === "baseline") result.fontScript = false;
  const color = font.color as Record<string, unknown> | undefined;
  if (typeof color?.argb === "string" && /^ff[0-9a-f]{6}$/i.test(color.argb))
    result.textColor = `#${color.argb.slice(2).toLowerCase()}`;
  return result;
}

function mergeRunStyle(
  segment: CellTextRunStyle,
  base: CellTextRunStyle,
  themeFonts?: { major?: string; minor?: string },
): CellTextRunStyle {
  const hasRunFont = segment.fontFamily !== undefined || segment.fontTheme !== undefined;
  const hasRunColor = segment.textColor !== undefined || segment.textColorTheme !== undefined;
  let fontFamily = hasRunFont ? segment.fontFamily : base.fontFamily;
  const fontTheme = hasRunFont ? segment.fontTheme : base.fontTheme;
  if (fontFamily === undefined && fontTheme !== undefined && themeFonts?.[fontTheme]) {
    fontFamily = themeFonts[fontTheme];
  }
  const textColor = hasRunColor ? segment.textColor : base.textColor;
  const textColorTheme = hasRunColor ? segment.textColorTheme : base.textColorTheme;
  const fontSize = segment.fontSize ?? base.fontSize;
  const bold = segment.bold !== undefined ? segment.bold : base.bold;
  const italic = segment.italic !== undefined ? segment.italic : base.italic;
  const underline = segment.underline !== undefined ? segment.underline : base.underline;
  const strikethrough =
    segment.strikethrough !== undefined ? segment.strikethrough : base.strikethrough;
  const fontScript = segment.fontScript !== undefined ? segment.fontScript : base.fontScript;
  return {
    ...(fontFamily !== undefined ? { fontFamily } : {}),
    ...(fontTheme !== undefined ? { fontTheme } : {}),
    ...(fontSize !== undefined ? { fontSize } : {}),
    ...(bold !== undefined ? { bold } : {}),
    ...(italic !== undefined ? { italic } : {}),
    ...(underline !== undefined ? { underline } : {}),
    ...(strikethrough !== undefined ? { strikethrough } : {}),
    ...(fontScript !== undefined ? { fontScript } : {}),
    ...(textColor !== undefined ? { textColor } : {}),
    ...(textColorTheme !== undefined ? { textColorTheme } : {}),
  };
}

/** Emits `<rPr>` in valid `CT_RPrElt` sequence (`rFont`, `b`, `i`, `strike`, `color`, `sz`, `u`, `vertAlign`, `scheme`). */
function richTextRunPropertiesXml(style: CellTextRunStyle): string {
  let body = "";
  if (style.fontFamily !== undefined) body += `<rFont val="${xml(style.fontFamily)}"/>`;
  if (style.bold === true) body += "<b/>";
  else if (style.bold === false) body += '<b val="0"/>';
  if (style.italic === true) body += "<i/>";
  else if (style.italic === false) body += '<i val="0"/>';
  if (style.strikethrough === true) body += "<strike/>";
  else if (style.strikethrough === false) body += '<strike val="0"/>';
  if (style.textColorTheme !== undefined) {
    const tintAttr =
      style.textColorTheme.tint !== undefined && style.textColorTheme.tint !== 0
        ? ` tint="${style.textColorTheme.tint}"`
        : "";
    body += `<color theme="${THEME_SLOT_INDEX[style.textColorTheme.slot]}"${tintAttr}/>`;
  } else if (style.textColor !== undefined) {
    body += `<color rgb="FF${style.textColor.slice(1).toUpperCase()}"/>`;
  }
  if (style.fontSize !== undefined) body += `<sz val="${style.fontSize}"/>`;
  if (style.underline === true) body += "<u/>";
  else if (style.underline === false) body += '<u val="none"/>';
  else if (typeof style.underline === "string") body += `<u val="${xml(style.underline)}"/>`;
  if (style.fontScript === "superscript" || style.fontScript === "subscript") {
    body += `<vertAlign val="${style.fontScript}"/>`;
  } else if (style.fontScript === false) {
    body += '<vertAlign val="baseline"/>';
  }
  if (style.fontTheme === "major" || style.fontTheme === "minor") {
    body += `<scheme val="${style.fontTheme}"/>`;
  }
  return body ? `<rPr>${body}</rPr>` : "";
}

function cellXml(
  cell: NativeCell,
  styles: NativeStyleWriter,
  date1904: boolean,
): { xml: string; dynamicArray: boolean } {
  const styleId = styles.cellStyle(cell);
  const attrs = ` r="${xml(cell.address)}"${styleId ? ` s="${styleId}"` : ""}`;
  const record =
    cell.value && typeof cell.value === "object"
      ? (cell.value as Record<string, unknown>)
      : undefined;
  const formula =
    cell.formula ?? (typeof record?.formula === "string" ? record.formula : undefined);
  if (formula !== undefined) {
    const cached = scalarValue(cell.result !== undefined ? cell.result : record?.result, date1904);
    const dynamicRef = cell.dynamicArrayRef;
    const cmAttr = dynamicRef ? ' cm="1"' : "";
    const formulaTag = dynamicRef ? `<f t="array" ref="${xml(dynamicRef)}">` : "<f>";
    return {
      xml: `<c${attrs}${cached.type ? ` t="${cached.type}"` : ""}${cmAttr}>${formulaTag}${xml(xlsxFormula(formula))}</f>${cached.content}</c>`,
      dynamicArray: Boolean(dynamicRef),
    };
  }
  let value = cell.value;
  if (Array.isArray(record?.richText)) {
    const hasStyledRun = record.richText.some(
      (run) => typeof run === "object" && run !== null && "font" in run && run.font !== undefined,
    );
    if (hasStyledRun && record.richText.length) {
      const baseStyle = runBaseStyleFromNativeFont(cell.style.font);
      const runsXml = record.richText
        .map((run) => {
          const item =
            typeof run === "object" && run !== null ? (run as Record<string, unknown>) : {};
          const text = "text" in item ? String(item.text ?? "") : "";
          const runStyle = runBaseStyleFromNativeFont(item.font);
          return `<r>${richTextRunPropertiesXml(mergeRunStyle(runStyle, baseStyle))}<t xml:space="preserve">${xlsxText(text)}</t></r>`;
        })
        .join("");
      return {
        xml: `<c${attrs} t="inlineStr"><is>${runsXml}</is></c>`,
        dynamicArray: false,
      };
    }
    value = record.richText
      .map((run) => (typeof run === "object" && run && "text" in run ? String(run.text) : ""))
      .join("");
  } else if (typeof record?.text === "string") {
    if (Array.isArray(record.fontRuns) && record.fontRuns.length) {
      const normalizedRuns = normalizeCellTextFontRuns(record.text, record.fontRuns);
      if (normalizedRuns?.length) {
        const baseStyle =
          (record.baseStyle as CellTextRunStyle | undefined) ??
          runBaseStyleFromNativeFont(cell.style.font);
        const themeFonts = record.themeFonts as { major?: string; minor?: string } | undefined;
        const runsXml = getCellTextStyleSegments({ text: record.text, fontRuns: normalizedRuns })
          .map((segment) => {
            const merged = mergeRunStyle(segment, baseStyle, themeFonts);
            return `<r>${richTextRunPropertiesXml(merged)}<t xml:space="preserve">${xlsxText(segment.text)}</t></r>`;
          })
          .join("");
        return {
          xml: `<c${attrs} t="inlineStr"><is>${runsXml}</is></c>`,
          dynamicArray: false,
        };
      }
    }
    value = record.text;
  }
  if (typeof value === "string")
    return {
      xml: `<c${attrs} t="inlineStr"><is><t xml:space="preserve">${xlsxText(value)}</t></is></c>`,
      dynamicArray: false,
    };
  const scalar = scalarValue(value, date1904);
  // Feature finalizers append style bindings to opening tags. Keep empty cells
  // paired too, so they never append an attribute after a self-closing slash.
  return {
    xml: `<c${attrs}${scalar.type ? ` t="${scalar.type}"` : ""}>${scalar.content}</c>`,
    dynamicArray: false,
  };
}

function sheetViewsXml(sheet: NativeSheetData): string {
  const views = sheet.views?.length ? sheet.views : [{}];
  return `<sheetViews>${views
    .map((view) => {
      let attrs = ' workbookViewId="0"';
      for (const key of [
        "showGridLines",
        "showRowColHeaders",
        "showRuler",
        "rightToLeft",
        "tabSelected",
      ])
        if (typeof view[key] === "boolean") attrs += ` ${key}="${view[key] ? 1 : 0}"`;
      for (const key of ["zoomScale", "zoomScaleNormal"])
        if (typeof view[key] === "number") attrs += ` ${key}="${view[key]}"`;
      if (typeof view.style === "string") attrs += ` view="${xml(view.style)}"`;
      const x = typeof view.xSplit === "number" ? view.xSplit : 0;
      const y = typeof view.ySplit === "number" ? view.ySplit : 0;
      if ((view.state !== "frozen" && view.state !== "split") || (!x && !y))
        return `<sheetView${attrs}/>`;
      const pane =
        typeof view.activePane === "string"
          ? view.activePane
          : x && y
            ? "bottomRight"
            : x
              ? "topRight"
              : "bottomLeft";
      const topLeft =
        typeof view.topLeftCell === "string" ? view.topLeftCell : `${columnLabel(x + 1)}${y + 1}`;
      const activeCell = typeof view.activeCell === "string" ? view.activeCell : topLeft;
      const splits = `${x ? ` xSplit="${x}"` : ""}${y ? ` ySplit="${y}"` : ""}`;
      return `<sheetView${attrs}><pane${splits} topLeftCell="${xml(topLeft)}" activePane="${xml(pane)}" state="${view.state}"/><selection pane="${xml(pane)}" activeCell="${xml(activeCell)}" sqref="${xml(activeCell)}"/></sheetView>`;
    })
    .join("")}</sheetViews>`;
}

function dimension(sheet: NativeSheetData): string {
  let top = Infinity,
    left = Infinity,
    bottom = 0,
    right = 0;
  const include = (address: string) => {
    const match = /^([A-Z]+)([1-9]\d*)$/i.exec(address);
    if (!match) throw new Error(`Invalid XLSX cell address: ${address}.`);
    const column = [...match[1]!.toUpperCase()].reduce(
      (value, letter) => value * 26 + letter.charCodeAt(0) - 64,
      0,
    );
    const row = Number(match[2]);
    top = Math.min(top, row);
    left = Math.min(left, column);
    bottom = Math.max(bottom, row);
    right = Math.max(right, column);
  };
  for (const row of sheet.rows.values())
    for (const cell of row.cells.values()) include(cell.address);
  for (const merge of sheet.merges) for (const endpoint of merge.split(":")) include(endpoint);
  if (!bottom) return "A1";
  const start = `${columnLabel(left)}${top}`;
  const end = `${columnLabel(right)}${bottom}`;
  return start === end ? start : `${start}:${end}`;
}

function autoFilterXml(filter: unknown): string {
  if (typeof filter === "string") return `<autoFilter ref="${xml(filter)}"/>`;
  if (!filter || typeof filter !== "object") return "";
  const record = filter as Record<string, unknown>;
  const endpoint = (value: unknown): string | undefined => {
    if (typeof value === "string") return value;
    if (!value || typeof value !== "object") return undefined;
    const address = value as Record<string, unknown>;
    return typeof address.row === "number" && typeof address.column === "number"
      ? `${columnLabel(address.column)}${address.row}`
      : undefined;
  };
  const start = endpoint(record.from),
    end = endpoint(record.to);
  return start && end ? `<autoFilter ref="${xml(`${start}:${end}`)}"/>` : "";
}

function sheetXml(
  sheet: NativeSheetData,
  styles: NativeStyleWriter,
  date1904: boolean,
  attachments: { drawing?: string; legacyDrawing?: string },
): { xml: string; hasDynamicArrays: boolean } {
  let hasDynamicArrays = false;
  const properties = sheet.properties.tabColor?.argb
    ? `<sheetPr>${`<tabColor rgb="${xml(sheet.properties.tabColor.argb)}"/>`}</sheetPr>`
    : "";
  // A Core default height is an explicit pixel dimension. Without customHeight,
  // WPS resets sparse/unmaterialized rows to its font-derived 15pt default.
  const format = `<sheetFormatPr defaultRowHeight="${sheet.properties.defaultRowHeight ?? 15}"${sheet.properties.defaultRowHeight !== undefined ? ' customHeight="1"' : ""}${sheet.properties.defaultColWidth !== undefined ? ` defaultColWidth="${sheet.properties.defaultColWidth}"` : ""}/>`;
  const columns = [...sheet.columns.values()]
    .sort((a, b) => a.number - b.number)
    .filter(
      (column) =>
        column.width !== undefined || column.hidden !== undefined || column.style !== undefined,
    );
  const cols = columns.length
    ? `<cols>${columns
        .map((column) => {
          const styleId = column.style ? styles.styleId(column.style, column.numFmt) : 0;
          const width = column.width ?? (styleId ? sheet.properties.defaultColWidth : undefined);
          return `<col min="${column.number}" max="${column.number}"${width !== undefined ? ` width="${width}"` : ""}${column.hidden ? ' hidden="1"' : ""}${styleId ? ` style="${styleId}"` : ""}${column.width !== undefined ? ' customWidth="1"' : ""}/>`;
        })
        .join("")}</cols>`
    : "";
  const rows = [...sheet.rows.values()]
    .sort((a, b) => a.number - b.number)
    .filter(
      (row) =>
        row.cells.size || row.height !== undefined || row.hidden || row.style !== undefined,
    );
  const data = rows
    .map((row) => {
      const rowStyleId = row.style ? styles.styleId(row.style, row.numFmt) : 0;
      const attrs = ` r="${row.number}"${rowStyleId ? ` s="${rowStyleId}" customFormat="1"` : ""}${row.height !== undefined ? ` ht="${row.height}" customHeight="1"` : ""}${row.hidden ? ' hidden="1"' : ""}`;
      const cells = [...row.cells.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, cell]) => {
          const rendered = cellXml(cell, styles, date1904);
          if (rendered.dynamicArray) hasDynamicArrays = true;
          return rendered.xml;
        })
        .join("");
      return `<row${attrs}>${cells}</row>`;
    })
    .join("");
  const merges = sheet.merges.length
    ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((ref) => `<mergeCell ref="${xml(ref)}"/>`).join("")}</mergeCells>`
    : "";
  return {
    xml: `${HEADER}<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">${properties}<dimension ref="${dimension(sheet)}"/>${sheetViewsXml(sheet)}${format}${cols}<sheetData>${data}</sheetData>${autoFilterXml(sheet.autoFilter)}${merges}<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>${attachments.drawing ? `<drawing r:id="${attachments.drawing}"/>` : ""}${attachments.legacyDrawing ? `<legacyDrawing r:id="${attachments.legacyDrawing}"/>` : ""}</worksheet>`,
    hasDynamicArrays,
  };
}

function workbookXml(workbook: NativeWorkbookData, sheetIds: string[]): string {
  const firstVisible = workbook.sheets.findIndex(
    (sheet) => nativeSheetState(sheet.state) === "visible",
  );
  const views = (workbook.views?.length ? workbook.views : [{}])
    .map((view) => {
      view = { ...view, activeTab: view.activeTab ?? firstVisible };
      const attrs = ["x", "y", "width", "height", "activeTab", "firstSheet", "visibility"]
        .filter((key) => view[key] !== undefined)
        .map((key) => {
          const name =
            (
              {
                x: "xWindow",
                y: "yWindow",
                width: "windowWidth",
                height: "windowHeight",
              } as Record<string, string>
            )[key] ?? key;
          return ` ${name}="${xml(view[key])}"`;
        })
        .join("");
      return `<workbookView${attrs}/>`;
    })
    .join("");
  const sheets = workbook.sheets
    .map(
      (sheet, index) =>
        `<sheet name="${xml(sheet.name)}" sheetId="${index + 1}"${nativeSheetState(sheet.state) === "visible" ? "" : ` state="${sheet.state}"`} r:id="${sheetIds[index]}"/>`,
    )
    .join("");
  return `${HEADER}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><fileVersion appName="Sheetcraft"/><workbookPr date1904="${workbook.properties.date1904 ? 1 : 0}"/><bookViews>${views}</bookViews><sheets>${sheets}</sheets><calcPr calcId="171027" fullCalcOnLoad="${workbook.calcProperties.fullCalcOnLoad ? 1 : 0}"/></workbook>`;
}

/** Generate the mutable package builder directly; finalizers patch entries before one zipSync. */
export function buildNativeWorkbookPackage(workbook: NativeWorkbookData): OoxmlPackageBuilder {
  assertNativeVisibleSheets(workbook.sheets);
  for (const view of workbook.views ?? []) {
    const activeTab = view.activeTab;
    if (activeTab === undefined) continue;
    if (
      typeof activeTab !== "number" ||
      !Number.isInteger(activeTab) ||
      activeTab < 0 ||
      activeTab >= workbook.sheets.length ||
      nativeSheetState(workbook.sheets[activeTab]?.state) !== "visible"
    )
      throw new RangeError("The XLSX active tab must identify a visible worksheet.");
  }
  const sheetNames: string[] = [];
  for (const sheet of workbook.sheets) {
    assertNativeWorksheetName(sheet.name, sheetNames);
    sheetNames.push(sheet.name);
  }
  const entries: Record<string, Uint8Array> = {};
  const styles = new NativeStyleWriter();
  const partTypes: NativePartType[] = [
    { part: "xl/workbook.xml", contentType: `${SPREADSHEET_CONTENT}sheet.main+xml` },
    { part: "xl/styles.xml", contentType: `${SPREADSHEET_CONTENT}styles+xml` },
    {
      part: "xl/theme/theme1.xml",
      contentType: "application/vnd.openxmlformats-officedocument.theme+xml",
    },
  ];
  let hasDynamicArrays = false;
  const sheetIds = workbook.sheets.map((sheet, index) => {
    const number = index + 1;
    const part = `xl/worksheets/sheet${number}.xml`;
    const attachments = writeNativeSheetAttachments(entries, sheet, workbook.images, number);
    const rendered = sheetXml(sheet, styles, Boolean(workbook.properties.date1904), attachments);
    if (rendered.hasDynamicArrays) hasDynamicArrays = true;
    entries[part] = strToU8(rendered.xml);
    partTypes.push(
      { part, contentType: `${SPREADSHEET_CONTENT}worksheet+xml` },
      ...attachments.partTypes,
    );
    return addRelationship(
      entries,
      "xl/workbook.xml",
      "worksheet",
      `worksheets/sheet${number}.xml`,
    );
  });
  addRelationship(entries, "xl/workbook.xml", "styles", "styles.xml");
  addRelationship(entries, "xl/workbook.xml", "theme", "theme/theme1.xml");
  if (hasDynamicArrays) {
    entries["xl/metadata.xml"] = strToU8(dynamicArrayMetadataXml());
    if (!partTypes.some((entry) => entry.part === "xl/metadata.xml")) {
      partTypes.push({
        part: "xl/metadata.xml",
        contentType: `${SPREADSHEET_CONTENT}sheetMetadata+xml`,
      });
    }
    const existingWorkbookRels = relationships(entries, "xl/workbook.xml");
    const hasSheetMetadataRel = [...existingWorkbookRels.values()].some(
      (rel) => rel.type === `${REL_NS}/sheetMetadata` || rel.target === "xl/metadata.xml",
    );
    if (!hasSheetMetadataRel) {
      addRelationship(entries, "xl/workbook.xml", "sheetMetadata", "metadata.xml");
    }
  }
  writeNativeDefaultTheme(entries);
  entries["xl/workbook.xml"] = strToU8(workbookXml(workbook, sheetIds));
  entries["xl/styles.xml"] = strToU8(styles.xml());
  entries["_rels/.rels"] = strToU8(
    `${HEADER}<Relationships xmlns="${PACKAGE_NS}"><Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  const mediaExtensions = new Set<string>();
  for (const [index, image] of workbook.images.entries()) {
    entries[`xl/media/image${index + 1}.${image.extension}`] = image.buffer;
    mediaExtensions.add(image.extension);
  }
  const defaults =
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>' +
    [...mediaExtensions]
      .map((extension) => `<Default Extension="${extension}" ContentType="image/${extension}"/>`)
      .join("");
  entries["[Content_Types].xml"] = strToU8(
    `${HEADER}<Types xmlns="${CONTENT_NS}">${defaults}${partTypes.map(({ part, contentType }) => `<Override PartName="/${part}" ContentType="${contentType}"/>`).join("")}</Types>`,
  );
  return new OoxmlPackageBuilder(entries);
}

/** Generate the package directly; higher-level feature writers extend these parts. */
export function writeNativeWorkbook(workbook: NativeWorkbookData): Uint8Array {
  return buildNativeWorkbookPackage(workbook).toZipBytes();
}
