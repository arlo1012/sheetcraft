import { attr, child, flag, type XmlNode } from "../pivot-xml.js";
import { OoxmlPackage } from "../ooxml-package.js";
import { hasFixedArrayShapeMismatch } from "./formula-compatibility.js";
import type {
  NativeCell,
  NativeRow,
  NativeSheetData,
  NativeStyle,
  NativeWorkbookData,
} from "./model.js";
import {
  cellPosition,
  columnName,
  columnNumber,
  translateSharedFormula,
} from "./reader-formulas.js";
import { readIsoDate } from "./reader-date.js";
import { assertNativeVisibleSheets, nativeSheetState } from "./sheet-state.js";
import {
  colorPalette,
  readColor,
  readRichText,
  readStyles,
  type Palette,
} from "./reader-styles.js";
import { decodeSpreadsheetText, elements as nodes, textValue } from "./reader-xml.js";

const MAX_CELLS = 1_000_000;
const MAX_FORMULA_SOURCE_UNITS = 8_192;
const MAX_EXPANDED_FORMULA_UNITS = 32 * 1024 * 1024;
type ImportBudget = { cells: number; formulaUnits: number };
function reserveFormula(source: string, budget: ImportBudget): string {
  if (source.length > MAX_FORMULA_SOURCE_UNITS)
    throw new Error("The XLSX formula exceeds the supported source length.");
  budget.formulaUnits += source.length;
  if (budget.formulaUnits > MAX_EXPANDED_FORMULA_UNITS)
    throw new Error("The XLSX workbook exceeds the expanded formula limit.");
  return source;
}
function numberAttribute(node: XmlNode, name: string): number | undefined {
  const value = attr(node, name);
  const number = value === "" ? NaN : Number(value);
  return Number.isFinite(number) ? number : undefined;
}
function integer(value: string, fallback?: number): number {
  if (!value && fallback !== undefined) return fallback;
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number))
    throw new Error("Invalid XLSX integer.");
  return number;
}
function views(root: XmlNode, kind: "workbookView" | "sheetView"): Record<string, unknown>[] {
  const container = child(root, kind === "workbookView" ? "bookViews" : "sheetViews");
  return nodes(container[kind]).map((view) => {
    const result: Record<string, unknown> = {};
    for (const key of [
      "activeTab",
      "firstSheet",
      "xWindow",
      "yWindow",
      "windowWidth",
      "windowHeight",
      "zoomScale",
      "zoomScaleNormal",
      "workbookViewId",
    ])
      if (numberAttribute(view, key) !== undefined) result[key] = numberAttribute(view, key);
    // Keep malformed active-tab attributes available for the public codec's
    // diagnosed visible-sheet fallback rather than silently dropping them.
    if (view["@_activeTab"] !== undefined && result.activeTab === undefined)
      result.activeTab = attr(view, "activeTab");
    for (const key of ["showGridLines", "showRowColHeaders", "rightToLeft", "tabSelected"])
      if (view[`@_${key}`] !== undefined) result[key] = flag(view, key);
    if (view.pane !== undefined) {
      const pane = child(view, "pane");
      const state = attr(pane, "state", "split");
      result.state = state === "frozenSplit" ? "frozen" : state;
      result.xSplit = numberAttribute(pane, "xSplit") ?? 0;
      result.ySplit = numberAttribute(pane, "ySplit") ?? 0;
      for (const key of ["topLeftCell", "activePane"])
        if (attr(pane, key)) result[key] = attr(pane, key);
    }
    return result;
  });
}
function styleAt(styles: NativeStyle[], id: string | number): NativeStyle {
  const index = typeof id === "number" ? id : integer(id, 0);
  if (!styles[index]) throw new Error("Invalid XLSX cell style index.");
  return styles[index]!;
}
function readRichTextCellValue(value: unknown, palette: Palette): unknown {
  const parsed = readRichText(value, palette);
  return parsed.fontRuns?.length ? { text: parsed.text, fontRuns: parsed.fontRuns } : parsed.text;
}

function cellValue(cell: XmlNode, strings: unknown[], palette: Palette): unknown {
  const type = attr(cell, "t", "n");
  if (type === "inlineStr") return readRichTextCellValue(child(cell, "is"), palette);
  if (cell.v === undefined) return null;
  const value = textValue(cell.v);
  if (type === "s") {
    const index = integer(value);
    if (index >= strings.length) throw new Error("Invalid XLSX shared-string index.");
    return strings[index];
  }
  if (type === "str") return decodeSpreadsheetText(value);
  if (type === "b") {
    if (!["0", "1", "true", "false"].includes(value)) throw new Error("Invalid XLSX boolean.");
    return value === "1" || value === "true";
  }
  if (type === "e") return { error: value };
  if (type === "d") return readIsoDate(value);
  if (type !== "n") throw new Error(`Unsupported XLSX cell type: ${type}`);
  const decimal = value.trim();
  if (!decimal) return null;
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(decimal))
    throw new Error("Invalid XLSX number.");
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error("Invalid XLSX number.");
  return number;
}

type SharedFormula = { source: string; row: number; column: number };
type ArraySpillRange = {
  rootRow: number;
  rootColumn: number;
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
};

function tryCellPosition(reference: string): { row: number; column: number } | null {
  const match = /^([A-Z]{1,3})([1-9]\d*)$/i.exec(reference);
  if (!match) return null;
  const row = Number(match[2]);
  const column = columnNumber(match[1] ?? "");
  if (!Number.isSafeInteger(row) || row < 1 || row > 1_048_576 || column < 1 || column > 16_384)
    return null;
  return { row, column };
}

function parseArraySpillRange(
  reference: string,
  rootRow: number,
  rootColumn: number,
): ArraySpillRange | null {
  const trimmed = reference.trim().toUpperCase();
  if (!trimmed) return null;
  const parts = trimmed.split(":");
  if (parts.length > 2) return null;
  const [startRef, endRef = startRef] = parts;
  const first = tryCellPosition(startRef ?? "");
  const last = tryCellPosition(endRef ?? "");
  if (!first || !last || first.row > last.row || first.column > last.column) return null;
  const count = (last.row - first.row + 1) * (last.column - first.column + 1);
  if (count > MAX_CELLS) return null;
  return {
    rootRow,
    rootColumn,
    startRow: first.row,
    endRow: last.row,
    startColumn: first.column,
    endColumn: last.column,
  };
}
function readWorksheet(
  root: XmlNode,
  name: string,
  styles: NativeStyle[],
  strings: unknown[],
  budget: ImportBudget,
  palette: ReturnType<typeof colorPalette>,
): NativeSheetData {
  const format = child(root, "sheetFormatPr");
  const properties: NativeSheetData["properties"] = {};
  for (const key of ["defaultRowHeight", "defaultColWidth"] as const)
    if (numberAttribute(format, key) !== undefined) properties[key] = numberAttribute(format, key);
  const sheetProperties = child(root, "sheetPr");
  if (flag(sheetProperties, "filterMode")) properties.filterMode = true;
  const tabColor = readColor(child(sheetProperties, "tabColor"), palette);
  if (sheetProperties.tabColor !== undefined)
    properties.tabColor = typeof tabColor?.argb === "string" ? { argb: tabColor.argb } : {};
  const sheet: NativeSheetData = {
    name,
    properties,
    views: views(root, "sheetView"),
    rows: new Map(),
    columns: new Map(),
    merges: [],
    images: [],
  };
  const columnStyles = new Map<number, NativeStyle>();
  let expandedColumns = 0;
  for (const node of nodes(child(root, "cols").col)) {
    const min = integer(attr(node, "min"));
    const max = integer(attr(node, "max"));
    if (min < 1 || max < min || max > 16_384 || (expandedColumns += max - min + 1) > MAX_CELLS)
      throw new Error("Invalid XLSX column range.");
    const width = numberAttribute(node, "width");
    const colStyleId = node["@_style"] === undefined ? undefined : integer(attr(node, "style"), 0);
    const style = colStyleId === undefined ? undefined : styleAt(styles, colStyleId);
    for (let index = min; index <= max; index++) {
      sheet.columns.set(index, {
        number: index,
        ...(width === undefined ? {} : { width }),
        ...(flag(node, "hidden") ? { hidden: true } : {}),
        ...(style ? { style, styleId: colStyleId } : {}),
        ...(typeof style?.numFmt === "string" ? { numFmt: style.numFmt } : {}),
      });
      if (style) columnStyles.set(index, style);
    }
  }
  const shared = new Map<number, SharedFormula>();
  const pending: Array<{ cell: NativeCell; id: number; row: number; column: number }> = [];
  const arraySpills: ArraySpillRange[] = [];
  let nextRow = 1;
  for (const node of nodes(child(root, "sheetData").row)) {
    const index = integer(attr(node, "r"), nextRow);
    if (index < 1 || index > 1_048_576 || sheet.rows.has(index))
      throw new Error("Invalid XLSX row index.");
    nextRow = index + 1;
    const row: NativeRow = { number: index, cells: new Map() };
    const height = numberAttribute(node, "ht");
    if (height !== undefined) row.height = height;
    if (flag(node, "hidden")) row.hidden = true;
    const rowStyleId = node["@_s"] === undefined ? undefined : integer(attr(node, "s"), 0);
    const rowStyle = rowStyleId === undefined ? undefined : styleAt(styles, rowStyleId);
    if (rowStyle) {
      row.style = rowStyle;
      row.styleId = rowStyleId;
      if (typeof rowStyle.numFmt === "string") row.numFmt = rowStyle.numFmt;
    }
    let nextColumn = 1;
    for (const source of nodes(node.c)) {
      if (++budget.cells > MAX_CELLS)
        throw new Error("The XLSX workbook exceeds the sparse cell limit.");
      const reference = attr(source, "r", `${columnName(nextColumn)}${index}`).toUpperCase();
      const position = cellPosition(reference);
      if (position.row !== index || row.cells.has(position.column))
        throw new Error("Invalid XLSX cell position.");
      nextColumn = position.column + 1;
      const styleId = source["@_s"] === undefined ? undefined : integer(attr(source, "s"), 0);
      const valueMetadataIndex =
        source["@_vm"] === undefined ? undefined : integer(attr(source, "vm"), 0);
      const style =
        styleId === undefined
          ? { ...columnStyles.get(position.column), ...rowStyle }
          : styleAt(styles, styleId);
      // A present cell with no local or inherited style still uses cell XF zero.
      const resolvedStyle =
        styleId === undefined && !rowStyle && !columnStyles.has(position.column)
          ? styles[0]!
          : style;
      const value = cellValue(source, strings, palette);
      const cell: NativeCell = {
        address: reference,
        value,
        style: resolvedStyle,
        ...(styleId === undefined ? {} : { styleId }),
        ...(valueMetadataIndex !== undefined && valueMetadataIndex >= 1
          ? { valueMetadataIndex }
          : {}),
      };
      if (typeof resolvedStyle.numFmt === "string") cell.numFmt = resolvedStyle.numFmt;
      if (source.f !== undefined) {
        const formula = typeof source.f === "object" ? (source.f as XmlNode) : {};
        const formulaType = attr(formula, "t");
        const dataTable = formulaType === "dataTable";
        const sourceText = dataTable ? "" : textValue(source.f);
        const sharedFormula = formulaType === "shared";
        if (dataTable) {
          // The table definition lives in the formula attributes. Keep the stored
          // value and report the omitted definition without reading the table range.
          cell.omittedFormula = "dataTable";
        } else if (sharedFormula) {
          const id = integer(attr(formula, "si"));
          if (sourceText) {
            if (shared.has(id)) throw new Error("Duplicate XLSX shared-formula definition.");
            shared.set(id, { source: sourceText, ...position });
            cell.formula = reserveFormula(sourceText, budget);
          } else pending.push({ cell, id, ...position });
        } else if (sourceText) {
          const formulaSource = reserveFormula(sourceText, budget);
          if (formulaType === "array") {
            const arrayRange = parseArraySpillRange(
              attr(formula, "ref"),
              position.row,
              position.column,
            );
            if (arrayRange) {
              const rows = arrayRange.endRow - arrayRange.startRow + 1;
              const columns = arrayRange.endColumn - arrayRange.startColumn + 1;
              if (
                source["@_cm"] === undefined &&
                arrayRange.startRow === position.row &&
                arrayRange.startColumn === position.column &&
                hasFixedArrayShapeMismatch(formulaSource, rows, columns)
              ) {
                // Recalculating as a spill would change the fixed output cells.
                cell.omittedFormula = "legacyArray";
              } else if (rows > 1 || columns > 1) arraySpills.push(arrayRange);
            }
          }
          if (!cell.omittedFormula) cell.formula = formulaSource;
        }
        if (!cell.omittedFormula && (sharedFormula || sourceText)) {
          const formulaResult =
            typeof value === "object" &&
            value !== null &&
            "text" in value &&
            typeof (value as { text?: unknown }).text === "string"
              ? (value as { text: string }).text
              : value;
          if (formulaResult !== null) cell.result = formulaResult;
          cell.value = {
            ...(cell.formula === undefined ? {} : { formula: cell.formula }),
            ...(formulaResult === null ? {} : { result: formulaResult }),
          };
        }
      }
      row.cells.set(position.column, cell);
    }
    sheet.rows.set(index, row);
  }
  for (const entry of pending) {
    const master = shared.get(entry.id);
    if (!master) throw new Error("Missing XLSX shared-formula definition.");
    entry.cell.formula = reserveFormula(
      translateSharedFormula(master.source, entry.row - master.row, entry.column - master.column),
      budget,
    );
    entry.cell.value = {
      formula: entry.cell.formula,
      ...(entry.cell.result === undefined ? {} : { result: entry.cell.result }),
    };
  }
  if (arraySpills.length) {
    for (const row of sheet.rows.values()) {
      const rowRanges = arraySpills.filter(
        (range) => row.number >= range.startRow && row.number <= range.endRow,
      );
      if (!rowRanges.length) continue;
      for (const [columnNumber, cell] of row.cells) {
        if (
          cell.formula !== undefined ||
          cell.omittedFormula !== undefined ||
          cell.value === null ||
          cell.value === undefined
        )
          continue;
        if (
          rowRanges.some(
            (range) =>
              columnNumber >= range.startColumn &&
              columnNumber <= range.endColumn &&
              !(row.number === range.rootRow && columnNumber === range.rootColumn),
          )
        ) {
          cell.value = null;
        }
      }
    }
  }
  for (const node of nodes(child(root, "mergeCells").mergeCell)) {
    const reference = attr(node, "ref").toUpperCase();
    if (reference.split(":").length > 2) throw new Error("Invalid XLSX merged range.");
    const [start, end = start] = reference.split(":");
    const first = cellPosition(start ?? ""),
      last = cellPosition(end ?? "");
    if (first.row > last.row || first.column > last.column)
      throw new Error("Invalid XLSX merged range.");
    sheet.merges.push(`${start}:${end}`);
  }
  if (root.autoFilter !== undefined) sheet.autoFilter = attr(child(root, "autoFilter"), "ref");
  return sheet;
}

/** First-party sparse OOXML reader. ZIP preflight remains the public import security boundary. */
export function readNativeWorkbook(source: OoxmlPackage | Uint8Array): NativeWorkbookData {
  const pkg = source instanceof OoxmlPackage ? source : OoxmlPackage.fromValidatedBytes(source);
  const packageRelationships = pkg.relationships("");
  const workbookPart =
    [...packageRelationships.values()].find((rel) => rel.type.endsWith("/officeDocument"))
      ?.target ?? "xl/workbook.xml";
  const parsedXml = pkg.getValidatedXml(workbookPart);
  if (parsedXml.workbook === undefined) throw new Error("Missing XLSX workbook root.");
  const root = child(parsedXml, "workbook");
  const relations = pkg.relationships(workbookPart);
  const partByType = (type: string) =>
    [...relations.values()].find((rel) => rel.type.endsWith(`/${type}`))?.target;
  const stylesPart = partByType("styles");
  const stringsPart = partByType("sharedStrings");
  const themePart = partByType("theme");
  for (const part of [stylesPart, stringsPart, themePart])
    if (part !== undefined && !pkg.has(part)) throw new Error(`Missing linked XLSX part: ${part}`);
  const themeXml = themePart ? pkg.getValidatedXml(themePart) : undefined;
  const resolvedStylesPart = stylesPart ?? (pkg.has("xl/styles.xml") ? "xl/styles.xml" : undefined);
  const stylesXml = resolvedStylesPart ? pkg.getValidatedXml(resolvedStylesPart) : undefined;
  const palette = colorPalette(themeXml, stylesXml ? child(stylesXml, "styleSheet") : undefined);
  const styles = readStyles(stylesXml, themeXml, palette);
  const strings = stringsPart
    ? nodes(child(pkg.getValidatedXml(stringsPart), "sst").si).map((si) =>
        readRichTextCellValue(si, palette),
      )
    : [];
  const workbook: NativeWorkbookData = {
    properties: { date1904: flag(child(root, "workbookPr"), "date1904") },
    calcProperties: { fullCalcOnLoad: flag(child(root, "calcPr"), "fullCalcOnLoad") },
    views: views(root, "workbookView"),
    sheets: [],
    images: [],
  };
  const budget: ImportBudget = { cells: 0, formulaUnits: 0 };
  const names = new Set<string>();
  for (const sheet of nodes(child(root, "sheets").sheet)) {
    const state = nativeSheetState(attr(sheet, "state", "visible"));
    // Worksheet titles are XML attributes, not escaped spreadsheet cell strings.
    const name = attr(sheet, "name");
    if (
      !name.trim() ||
      name.length > 31 ||
      /[*?:\\/[\]]/.test(name) ||
      name.startsWith("'") ||
      name.endsWith("'") ||
      name === "History" ||
      names.has(name.toLowerCase())
    )
      throw new Error("Invalid or duplicate XLSX worksheet name.");
    names.add(name.toLowerCase());
    const relationship = relations.get(attr(sheet, "id"));
    if (!relationship || !relationship.type.endsWith("/worksheet"))
      throw new Error("Missing or unsupported XLSX worksheet relationship.");
    const parsedWorksheet = pkg.getValidatedXml(relationship.target);
    if (parsedWorksheet.worksheet === undefined) throw new Error("Missing XLSX worksheet root.");
    const worksheet = readWorksheet(
      child(parsedWorksheet, "worksheet"),
      name,
      styles,
      strings,
      budget,
      palette,
    );
    worksheet.state = state;
    workbook.sheets.push(worksheet);
  }
  assertNativeVisibleSheets(workbook.sheets);
  return workbook;
}
