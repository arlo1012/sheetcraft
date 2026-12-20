import type { ExcelDateSystem } from "@sheetcraft/core/formula";
import { validateCellNumberFormatCode } from "@sheetcraft/core/number-format";
import { strFromU8, strToU8 } from "fflate/browser";
import { OoxmlPackage } from "./ooxml-package.js";
import {
  createBuiltinTableStyles,
  TABLE_STYLE_ELEMENTS,
  type TableStyleDefinition,
  type TableStyleElementFormat,
} from "@sheetcraft/core/table-styles";
import {
  PIVOT_TABLE_STYLE_ELEMENTS,
  type PivotTableStyleDefinition,
} from "@sheetcraft/core/pivot-table-styles";
import type {
  CellRange,
  Sheet,
  SheetFilter,
  SheetTable,
  Workbook,
} from "@sheetcraft/core/workbook";
import type { CompatibilityReportBuilder } from "./report.js";
import type { CellBorder } from "@sheetcraft/core/style";
import { readXlsxDxfEntries, readXlsxDxfStyle, xlsxDxfXml } from "./conditional-formatting.js";
import type { SecondGroupValues } from "./worksheet-filter-dates.js";
import { readXlsxAutoFilter, writeXlsxAutoFilter } from "./data-tools-metadata.js";
import { materializeXlsxStyleColors } from "./xlsx-colors.js";
import { readGeneratedTableTotalsCells, xlsxTableTotalsColumn } from "./table-totals.js";

import { attr, child, nodes, parseXml, type XmlNode } from "./pivot-xml.js";
import {
  calculatedColumnXml,
  calculatedColumnNamespaces,
  readCalculatedColumnFormula,
} from "./table-calculated-columns.js";
import { columnIndex, columnLabel } from "./codec-shared.js";
import { builtinNumberFormat, builtinNumberFormatId } from "./number-format.js";
import { xlsxNumberFormats } from "./cell-styles.js";
import { attribute, escapeXml as encodeXml } from "./xml-text.js";

type ImportedTable = SheetTable;
const SHARED_TABLE_STYLE_ELEMENTS = TABLE_STYLE_ELEMENTS.filter((element) =>
  (PIVOT_TABLE_STYLE_ELEMENTS as readonly string[]).includes(element),
);

function truthy(value: string | undefined): boolean {
  return /^(1|true)$/i.test(value ?? "");
}

// CT_TableStyle defaults both gallery-availability attributes to true.
// Availability does not invalidate an existing table's explicit style reference.
function styleAvailable(value: string | undefined): boolean {
  return value === undefined || truthy(value.trim());
}

function parseRange(reference: string): CellRange | null {
  const match = /^\$?([A-Z]+)\$?([1-9]\d*)(?::\$?([A-Z]+)\$?([1-9]\d*))?$/i.exec(reference.trim());
  if (!match) return null;
  const startColumn = columnIndex(match[1] ?? "");
  const endColumn = columnIndex(match[3] ?? match[1] ?? "");
  const startRow = Number(match[2]) - 1;
  const endRow = Number(match[4] ?? match[2]) - 1;
  if (startColumn === null || endColumn === null || startRow < 0 || endRow < 0) return null;
  return {
    start: { row: Math.min(startRow, endRow), column: Math.min(startColumn, endColumn) },
    end: { row: Math.max(startRow, endRow), column: Math.max(startColumn, endColumn) },
  };
}

function rangeReference(range: CellRange): string {
  return `${columnLabel(range.start.column)}${range.start.row + 1}:${columnLabel(range.end.column)}${range.end.row + 1}`;
}

/**
 * A native worksheet AutoFilter cannot overlap a structured table. The Core
 * model can still contain a pre-existing, narrower worksheet filter after a
 * table gains columns. When both filters address precisely the same header
 * and body rows, owning it in the table changes no row-selection semantics.
 * This is an export-only projection; the original Core filter is untouched.
 */
export function projectXlsxTableFilterOwnership(
  sheets: readonly Sheet[],
  report?: CompatibilityReportBuilder,
): Sheet[] {
  return sheets.map((sheet) => {
    const filter = sheet.filter;
    if (!filter || filter.advanced) return sheet;
    const overlaps = (sheet.tables ?? []).filter(
      (table) =>
        filter.range.start.row <= table.range.end.row &&
        filter.range.end.row >= table.range.start.row &&
        filter.range.start.column <= table.range.end.column &&
        filter.range.end.column >= table.range.start.column,
    );
    if (!overlaps.length) return sheet;
    const overlapError = () =>
      new RangeError(
        `Cannot export overlapping worksheet/table filter without changing its criteria or row or column domain: ${sheet.name}!${rangeReference(filter.range)}.`,
      );
    if (overlaps.length !== 1) throw overlapError();
    const table = overlaps[0]!;
    if (table.filter) {
      // Keep the existing codec deduplication only for an identical contract.
      // Different criteria cannot be merged or discarded without changing rows.
      if (JSON.stringify(filter) === JSON.stringify(table.filter)) return sheet;
      throw overlapError();
    }
    if (
      !table.headerRow ||
      filter.range.start.row !== table.range.start.row ||
      filter.range.end.row !== table.range.end.row - (table.totalRow ? 1 : 0) ||
      filter.range.start.column < table.range.start.column ||
      filter.range.end.column > table.range.end.column ||
      filter.columns.some(
        (column) =>
          !Number.isInteger(column.column) ||
          column.column < filter.range.start.column ||
          column.column > filter.range.end.column,
      )
    )
      throw overlapError();
    const nativeRange = {
      start: { ...table.range.start },
      end: { ...table.range.end, row: table.range.end.row - (table.totalRow ? 1 : 0) },
    };
    report?.add(
      "filter-table-normalized",
      "warning",
      `${sheet.name}!${rangeReference(filter.range)} -> ${table.name}[${rangeReference(nativeRange)}]`,
    );
    return {
      ...sheet,
      filter: null,
      tables: sheet.tables!.map((candidate) =>
        candidate === table
          ? { ...candidate, filter: { ...filter, range: nativeRange } }
          : candidate,
      ),
    };
  });
}

function tableRelationshipTargets(pkg: OoxmlPackage, sheetPath: string): Map<string, string> {
  const targets = new Map<string, string>();
  for (const [id, relation] of pkg.relationships(sheetPath)) {
    if (/\/table$/i.test(relation.type)) targets.set(id, relation.target);
  }
  return targets;
}

function builtinStyle(name: string): TableStyleDefinition | undefined {
  const match = /^TableStyle(Light|Medium|Dark)(\d+)$/i.exec(name);
  const source = match
    ? createBuiltinTableStyles().find((style) => style.name === `${match[1]} ${match[2]}`)
    : undefined;
  return source
    ? { ...source, id: `xlsx-excel-style-${name}`, name: `Excel ${name}`, category: "custom" }
    : undefined;
}

function fallbackExcelStyle(name: string): TableStyleDefinition {
  const source = createBuiltinTableStyles().find((style) => style.name === "Medium 1")!;
  return { ...source, id: `xlsx-excel-style-${name}`, name: `Excel ${name}`, category: "custom" };
}

function styleElements(
  body: string,
  dxfs: readonly string[],
  supported: ReadonlySet<string>,
): Partial<Record<string, TableStyleElementFormat>> {
  const elements: Partial<Record<string, TableStyleElementFormat>> = {};
  for (const element of body.matchAll(/<tableStyleElement\b([^>]*)\/?\s*>/gi)) {
    const elementAttrs = element[1] ?? "";
    const type = attribute(elementAttrs, "type");
    const dxfId = Number(attribute(elementAttrs, "dxfId"));
    if (!type || !supported.has(type) || !Number.isInteger(dxfId) || !dxfs[dxfId]) continue;
    const parsed = readXlsxDxfStyle(dxfs[dxfId]);
    const border = /<border\b[^>]*>([\s\S]*?)<\/border>/i.exec(dxfs[dxfId] ?? "")?.[1] ?? "";
    const innerBorder = (name: "horizontal" | "vertical"): CellBorder | null | undefined => {
      const entry = new RegExp(`<${name}\\b([^>]*)(?:\\/>|>([\\s\\S]*?)<\\/${name}>)`, "i").exec(
        border,
      );
      if (!entry) return undefined;
      const style = attribute(entry[1] ?? "", "style") as CellBorder["style"] | undefined;
      const color = /<color\b[^>]*\brgb="(?:FF)?([0-9A-F]{6})"[^>]*\/?\s*>/i.exec(
        entry[2] ?? "",
      )?.[1];
      return style && color ? { style, color: `#${color.toLowerCase()}` } : null;
    };
    const innerHorizontal = innerBorder("horizontal");
    const innerVertical = innerBorder("vertical");
    elements[type] = {
      style: parsed.style,
      ...(Number.isInteger(Number(attribute(elementAttrs, "size")))
        ? { stripeSize: Number(attribute(elementAttrs, "size")) }
        : {}),
      ...(innerHorizontal !== undefined ? { innerHorizontal } : {}),
      ...(innerVertical !== undefined ? { innerVertical } : {}),
    };
  }
  return elements;
}

function customStyles(
  stylesXml: string | undefined,
  dxfs: readonly string[],
): {
  definitions: Map<string, TableStyleDefinition>;
  available: Map<string, TableStyleDefinition>;
} {
  const definitions = new Map<string, TableStyleDefinition>();
  const available = new Map<string, TableStyleDefinition>();
  const body = /<tableStyles\b[^>]*>([\s\S]*?)<\/tableStyles>/i.exec(stylesXml ?? "")?.[1] ?? "";
  for (const tableStyle of body.matchAll(
    /<tableStyle\b([^>]*?)(?:\/>|>([\s\S]*?)<\/tableStyle>)/gi,
  )) {
    const attrs = tableStyle[1] ?? "";
    const name = attribute(attrs, "name");
    if (!name) continue;
    const elements = styleElements(
      tableStyle[2] ?? "",
      dxfs,
      new Set<string>(TABLE_STYLE_ELEMENTS),
    ) as TableStyleDefinition["elements"];
    const style: TableStyleDefinition = {
      id: `xlsx-table-style-${name}`,
      name,
      category: "custom",
      elements,
    };
    definitions.set(name, style);
    if (styleAvailable(attribute(attrs, "table"))) available.set(name, style);
  }
  return { definitions, available };
}

function customPivotStyles(
  stylesXml: string | undefined,
  dxfs: readonly string[],
): Map<string, PivotTableStyleDefinition> {
  const result = new Map<string, PivotTableStyleDefinition>();
  const body = /<tableStyles\b[^>]*>([\s\S]*?)<\/tableStyles>/i.exec(stylesXml ?? "")?.[1] ?? "";
  for (const tableStyle of body.matchAll(
    /<tableStyle\b([^>]*?)(?:\/>|>([\s\S]*?)<\/tableStyle>)/gi,
  )) {
    const attrs = tableStyle[1] ?? "";
    const name = attribute(attrs, "name");
    if (!name || !styleAvailable(attribute(attrs, "pivot"))) continue;
    result.set(name, {
      id: `xlsx-pivot-table-style-${name}`,
      name,
      category: "custom",
      elements: styleElements(
        tableStyle[2] ?? "",
        dxfs,
        new Set<string>(PIVOT_TABLE_STYLE_ELEMENTS),
      ) as PivotTableStyleDefinition["elements"],
    });
  }
  return result;
}

function tableFilter(
  xml: string,
  dxfs: readonly string[],
  name: string,
  dateSystem: ExcelDateSystem,
  report?: CompatibilityReportBuilder,
  expandSeconds?: SecondGroupValues,
): SheetFilter | null {
  const { value, unsupported } = readXlsxAutoFilter(
    xml,
    dxfs,
    undefined,
    dateSystem,
    expandSeconds,
  );
  if (unsupported) report?.add("filter-omitted", "warning", name);
  return value as SheetFilter | null;
}

function tableFilterButton(
  xml: string,
  columnCount: number,
  name: string,
  report?: CompatibilityReportBuilder,
): boolean {
  const filter = /<autoFilter\b[^>]*(?:\/>|>([\s\S]*?)<\/autoFilter>)/i.exec(xml);
  if (!filter) return false;
  const hidden = new Set<number>();
  const seen = new Set<number>();
  let unsupported = false;
  let hasVisibilityMetadata = false;
  for (const column of (filter[1] ?? "").matchAll(/<filterColumn\b([^>]*)\/?\s*>/gi)) {
    const attrs = column[1] ?? "";
    const rawIndex = attribute(attrs, "colId");
    const index = Number(rawIndex);
    if (
      !/^\d+$/.test(rawIndex ?? "") ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= columnCount ||
      seen.has(index)
    ) {
      unsupported = true;
      continue;
    }
    seen.add(index);
    const hide = attribute(attrs, "hiddenButton");
    const show = attribute(attrs, "showButton");
    hasVisibilityMetadata ||= hide !== undefined || show !== undefined;
    if ([hide, show].some((flag) => flag !== undefined && !/^(0|1|true|false)$/i.test(flag))) {
      unsupported = true;
      continue;
    }
    if (truthy(hide) || /^(0|false)$/i.test(show ?? "")) hidden.add(index);
  }
  if (unsupported || (hidden.size > 0 && hidden.size !== columnCount))
    report?.add("feature-omitted", "warning", `${name}.filterButtonVisibility`);
  if (!unsupported && columnCount > 0 && hidden.size === columnCount) return false;
  if (unsupported || hasVisibilityMetadata) return true;
  // Read earlier product workbooks exported with the attribute on tableColumn.
  const legacy = [...xml.matchAll(/<tableColumn\b([^>]*)\/?\s*>/gi)];
  return !(
    legacy.length === columnCount &&
    legacy.length > 0 &&
    legacy.every((column) => truthy(attribute(column[1] ?? "", "hiddenButton")))
  );
}

// A table data DXF is independent of cell overrides. Accept only a standalone
// number format, never make font/fill/border loss look like a successful import.
function columnFormatCode(dxf: string): string | undefined {
  const attrs =
    /^<dxf\s*>\s*<numFmt((?:\s+(?:numFmtId|formatCode)\s*=\s*(?:"[^"<]*"|'[^'<]*')){2})\s*\/>\s*<\/dxf>$/.exec(
      dxf,
    )?.[1];
  if (!attrs) return;
  const id = attribute(attrs, "numFmtId");
  const code = attribute(attrs, "formatCode");
  if (!id || !/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)) || !code || code.length > 255)
    return;
  if (Number(id) < 164 && builtinNumberFormat(Number(id)) !== code) return;
  return code;
}

function reportUnsupportedTableMetadata(
  root: XmlNode,
  name: string,
  columns: SheetTable["columns"],
  report?: CompatibilityReportBuilder,
): void {
  if (!report) return;
  const inspect = (node: XmlNode, allowed: readonly string[], location: string) => {
    if (Object.keys(node).some((key) => key !== "@_xmlns" && !allowed.includes(key)))
      report.add("feature-omitted", "warning", location);
  };
  inspect(
    root,
    [
      "@_id",
      "@_name",
      "@_displayName",
      "@_ref",
      "@_headerRowCount",
      "@_totalsRowCount",
      "@_totalsRowShown",
      "tableColumns",
      "autoFilter",
      "tableStyleInfo",
    ],
    `${name}.tableMetadata`,
  );
  inspect(
    child(root, "tableStyleInfo"),
    ["@_name", "@_showFirstColumn", "@_showLastColumn", "@_showRowStripes", "@_showColumnStripes"],
    `${name}.tableStyleInfo`,
  );
  inspect(child(root, "tableColumns"), ["@_count", "tableColumn"], `${name}.tableColumns`);
  for (const [index, column] of nodes(child(root, "tableColumns").tableColumn).entries())
    inspect(
      column,
      [
        "@_id",
        "@_name",
        "@_hiddenButton",
        ...(columns[index]?.dataNumberFormatCode === undefined ? [] : ["@_dataDxfId"]),
        "@_totalsRowLabel",
        "@_totalsRowFunction",
        "calculatedColumnFormula",
        "totalsRowFormula",
      ],
      `${name}[${attr(column, "name")}].columnMetadata`,
    );
}

function readTable(
  xml: string,
  styles: ReadonlyMap<string, TableStyleDefinition>,
  dxfs: readonly string[],
  columnFormats: ReadonlyMap<number, string>,
  dateSystem: ExcelDateSystem,
  report?: CompatibilityReportBuilder,
  expandSeconds?: SecondGroupValues,
): ImportedTable | null {
  let root: XmlNode;
  try {
    root = child(parseXml(strToU8(xml)), "table");
  } catch {
    report?.add("feature-omitted", "warning", "table.invalidXml");
    return null;
  }
  const range = parseRange(attr(root, "ref"));
  const name = attr(root, "displayName") || attr(root, "name");
  if (!range || !name) return null;
  const info = child(root, "tableStyleInfo");
  const styleName = info["@_name"] === undefined ? undefined : attr(info, "name");
  const style: TableStyleDefinition =
    styleName === undefined
      ? { id: "table-none", name: "None", category: "custom", elements: {} }
      : (styles.get(styleName) ?? builtinStyle(styleName) ?? fallbackExcelStyle(styleName));
  const namespaces = calculatedColumnNamespaces(xml);
  const scalarLayout =
    ["0", "1"].includes(attr(root, "headerRowCount", "1")) &&
    ["0", "1"].includes(attr(root, "totalsRowCount", "0"));
  const columns = nodes(child(root, "tableColumns").tableColumn).map((column, index) => {
    const id = attr(column, "id") || String(index + 1);
    const columnName = attr(column, "name") || `Column${index + 1}`;
    const knownColumn =
      scalarLayout &&
      namespaces.get(JSON.stringify([attr(column, "id"), attr(column, "name")])) === true;
    const dxfId = attr(column, "dataDxfId");
    const format =
      knownColumn && /^\d+$/.test(dxfId) ? columnFormats.get(Number(dxfId)) : undefined;
    const calculatedColumnFormula = readCalculatedColumnFormula(
      column,
      report,
      `${name}[${columnName}]`,
      knownColumn,
    );
    return {
      id,
      name: columnName,
      ...(format && validateCellNumberFormatCode(format) ? { dataNumberFormatCode: format } : {}),
      ...(calculatedColumnFormula === undefined ? {} : { calculatedColumnFormula }),
    };
  });
  reportUnsupportedTableMetadata(root, name, columns, report);
  if (root.autoFilter !== undefined && !/<autoFilter\b/i.test(xml))
    report?.add("feature-omitted", "warning", `${name}.filterNamespace`);
  return {
    id: attr(root, "id") || `xlsx-table-${name}`,
    name,
    range,
    columns,
    style,
    headerRow: Number(attr(root, "headerRowCount", "1")) !== 0,
    totalRow: Number(attr(root, "totalsRowCount", "0")) > 0,
    firstColumn: truthy(attr(info, "showFirstColumn")),
    lastColumn: truthy(attr(info, "showLastColumn")),
    bandedRows: info["@_showRowStripes"] === undefined || truthy(attr(info, "showRowStripes")),
    bandedColumns: truthy(attr(info, "showColumnStripes")),
    filterButton: tableFilterButton(xml, columns.length, name, report),
    filter: tableFilter(xml, dxfs, name, dateSystem, report, expandSeconds),
  };
}

export function readXlsxTableMetadata(
  source: OoxmlPackage | Uint8Array,
  report?: CompatibilityReportBuilder,
  dateSystem: ExcelDateSystem = "1900",
  secondReaders?: readonly SecondGroupValues[],
): {
  sheets: ImportedTable[][];
  tableStyles: TableStyleDefinition[];
  defaultTableStyleName?: string;
  pivotTableStyles: PivotTableStyleDefinition[];
  defaultPivotTableStyleName?: string;
} {
  const pkg = OoxmlPackage.resolve(source);
  const stylesXml = pkg.stylesText ?? "";
  const columnFormats = new Map<number, string>();
  const dxfs = readXlsxDxfEntries(stylesXml, (element, index) => {
    const code = columnFormatCode(element);
    if (code !== undefined) columnFormats.set(index, code);
  });
  const themeXml = pkg.themeText;
  // Table-style DXFs currently store resolved colors in Core. Resolve their
  // actual workbook palette/tint without changing live cell-theme bindings.
  const styleDxfs = dxfs.map((dxf) => materializeXlsxStyleColors(dxf, themeXml));
  const styles = customStyles(stylesXml, styleDxfs);
  const pivotStyles = customPivotStyles(stylesXml, styleDxfs);
  const sheets = pkg.worksheetParts.map(({ path, xml }, index) => {
    const targets = tableRelationshipTargets(pkg, path);
    return [...xml.matchAll(/<tablePart\b([^>]*)\/?\s*>/gi)].flatMap((part) => {
      const table = pkg.getText(targets.get(attribute(part[1] ?? "", "r:id") ?? "") ?? "");
      const parsed =
        table !== undefined
          ? readTable(
              table,
              styles.definitions,
              dxfs,
              columnFormats,
              dateSystem,
              report,
              secondReaders?.[index],
            )
          : null;
      return parsed ? [parsed] : [];
    });
  });
  const tableStylesAttrs = /<tableStyles\b([^>]*)/i.exec(stylesXml)?.[1] ?? "";
  const defaultTableStyleName = attribute(tableStylesAttrs, "defaultTableStyle");
  const defaultPivotTableStyleName = attribute(tableStylesAttrs, "defaultPivotStyle");
  const defaultStyle = defaultTableStyleName
    ? (styles.definitions.get(defaultTableStyleName) ??
      builtinStyle(defaultTableStyleName) ??
      fallbackExcelStyle(defaultTableStyleName))
    : undefined;
  if (
    defaultStyle &&
    (!styles.definitions.has(defaultTableStyleName!) ||
      styles.available.has(defaultTableStyleName!))
  )
    styles.available.set(defaultTableStyleName!, defaultStyle);
  return {
    sheets,
    tableStyles: [...styles.available.values()],
    pivotTableStyles: [...pivotStyles.values()],
    ...(defaultTableStyleName ? { defaultTableStyleName } : {}),
    ...(defaultPivotTableStyleName ? { defaultPivotTableStyleName } : {}),
  };
}

export function xlsxTableStyleId(name: string | undefined): string | undefined {
  if (!name) return undefined;
  return /^TableStyle(Light|Medium|Dark)(\d+)$/i.test(name)
    ? `xlsx-excel-style-${name}`
    : `xlsx-table-style-${name}`;
}

export function xlsxPivotTableStyleId(name: string | undefined): string | undefined {
  return name ? `xlsx-pivot-table-style-${name}` : undefined;
}

function xlsxStyleName(style: TableStyleDefinition): string {
  return /^(?:Light|Medium|Dark) \d+$|^TableStyle(?:Light|Medium|Dark)\d+$/i.test(style.name)
    ? `Sheetcraft ${style.name}`
    : style.name;
}

function tableDxfXml(element: TableStyleElementFormat): string {
  const sides = (
    [
      ["vertical", element.innerVertical],
      ["horizontal", element.innerHorizontal],
    ] as const
  )
    .flatMap(([name, border]) =>
      border === undefined
        ? []
        : [
            border === null
              ? `<${name}/>`
              : `<${name} style="${border.style}"><color rgb="FF${border.color.slice(1).toUpperCase()}"/></${name}>`,
          ],
    )
    .join("");
  const dxf = xlsxDxfXml(element.style);
  if (!sides) return dxf;
  return /<border\b[^>]*>/i.test(dxf)
    ? dxf.replace(/<\/border>/i, `${sides}</border>`)
    : dxf.replace(/<\/dxf>/i, `<border>${sides}</border></dxf>`);
}

function tableXml(
  table: SheetTable,
  tableId: number,
  sheet: Sheet,
  totalsCells: ReturnType<typeof readGeneratedTableTotalsCells>,
  columnDxfIds: ReadonlyMap<string, number>,
  workbook?: Workbook,
  report?: CompatibilityReportBuilder,
): string {
  const name = encodeXml(table.name);
  const columns = table.columns
    .map((column, index) => {
      const totals = xlsxTableTotalsColumn(sheet, table, index, totalsCells);
      const dxfId = column.dataNumberFormatCode
        ? columnDxfIds.get(column.dataNumberFormatCode)
        : undefined;
      const attrs = `id="${index + 1}" name="${encodeXml(column.name)}"${dxfId === undefined ? "" : ` dataDxfId="${dxfId}"`}${totals.attributes}`;
      const body = calculatedColumnXml(workbook, sheet, table, index, report) + totals.body;
      return body ? `<tableColumn ${attrs}>${body}</tableColumn>` : `<tableColumn ${attrs}/>`;
    })
    .join("");
  const filterValue =
    table.filter ??
    (table.headerRow && table.filterButton
      ? {
          range: {
            start: table.range.start,
            end: { ...table.range.end, row: table.range.end.row - (table.totalRow ? 1 : 0) },
          },
          columns: [],
        }
      : null);
  const filter = filterValue
    ? writeXlsxAutoFilter(filterValue as Parameters<typeof writeXlsxAutoFilter>[0], {
        hideButtons: !table.filterButton,
        dateSystem: workbook?.dateSystem,
      })
    : "";
  const style = xlsxStyleName(table.style);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="${tableId}" name="${name}" displayName="${name}" ref="${rangeReference(table.range)}"${table.headerRow ? "" : ' headerRowCount="0"'}${table.totalRow ? ' totalsRowCount="1"' : ""}>${filter}<tableColumns count="${table.columns.length}">${columns}</tableColumns><tableStyleInfo name="${encodeXml(style)}" showFirstColumn="${table.firstColumn ? 1 : 0}" showLastColumn="${table.lastColumn ? 1 : 0}" showRowStripes="${table.bandedRows ? 1 : 0}" showColumnStripes="${table.bandedColumns ? 1 : 0}"/></table>`;
}

function writeTableStyles(
  entries: Record<string, Uint8Array>,
  styles: readonly TableStyleDefinition[],
  columnFormats: ReadonlySet<string>,
  defaultStyleId?: string,
  pivotStyles: readonly PivotTableStyleDefinition[] = [],
  defaultPivotStyleId?: string,
) {
  let source = strFromU8(entries["xl/styles.xml"]!);
  const custom = styles.filter((style) => Object.keys(style.elements).length);
  const customPivots = pivotStyles.filter((style) => Object.keys(style.elements).length);
  const dxfXml = readXlsxDxfEntries(source).map((entry) => `<dxf>${entry}</dxf>`);
  const dxfIds = new Map(dxfXml.map((xml, id) => [xml, id]));
  function registerDxf(xml: string): number {
    const existing = dxfIds.get(xml);
    if (existing !== undefined) return existing;
    const id = dxfXml.length;
    dxfXml.push(xml);
    dxfIds.set(xml, id);
    return id;
  }
  const columnDxfIds = new Map<string, number>();
  if (columnFormats.size) {
    const formats = xlsxNumberFormats(source);
    for (const code of columnFormats) {
      const id = builtinNumberFormatId(code) ?? formats.id(code);
      columnDxfIds.set(
        code,
        registerDxf(`<dxf><numFmt numFmtId="${id}" formatCode="${encodeXml(code)}"/></dxf>`),
      );
    }
    source = formats.write();
  }
  const entriesByName = new Map<
    string,
    {
      name: string;
      table: boolean;
      pivot: boolean;
      elements: Partial<Record<string, TableStyleElementFormat>>;
    }
  >();
  const pivotStyleNames = new Map<string, string>();
  const hasConflictingSharedElements = (
    tableElements: Partial<Record<string, TableStyleElementFormat>>,
    pivotElements: Partial<Record<string, TableStyleElementFormat>>,
  ) =>
    SHARED_TABLE_STYLE_ELEMENTS.some(
      (element) =>
        JSON.stringify(tableElements[element]) !== JSON.stringify(pivotElements[element]),
    );
  const nextAvailableName = (base: string): string => {
    let name = base;
    let suffix = 2;
    while (entriesByName.has(name.toLowerCase())) name = `${base} ${suffix++}`;
    return name;
  };
  for (const style of custom)
    entriesByName.set(xlsxStyleName(style).toLowerCase(), {
      name: xlsxStyleName(style),
      table: true,
      pivot: false,
      elements: { ...style.elements },
    });
  for (const style of customPivots) {
    const existing = entriesByName.get(style.name.toLowerCase());
    const conflicts = existing && hasConflictingSharedElements(existing.elements, style.elements);
    const name = conflicts ? nextAvailableName(`Sheetcraft Pivot ${style.name}`) : style.name;
    pivotStyleNames.set(style.id, name);
    const entry = entriesByName.get(name.toLowerCase());
    if (entry) {
      entry.pivot = true;
      for (const [type, value] of Object.entries(style.elements))
        if (!(type in entry.elements)) entry.elements[type] = value;
    } else
      entriesByName.set(name.toLowerCase(), {
        name,
        table: false,
        pivot: true,
        elements: { ...style.elements },
      });
  }
  const tableStyles = [...entriesByName.values()]
    .map((entry) => {
      const elements = Object.entries(entry.elements)
        .flatMap(([type, value]) => {
          if (!value) return [];
          const dxfId = registerDxf(tableDxfXml(value));
          return [
            `<tableStyleElement type="${type}" dxfId="${dxfId}"${value.stripeSize ? ` size="${value.stripeSize}"` : ""}/>`,
          ];
        })
        .join("");
      return `<tableStyle name="${encodeXml(entry.name)}" pivot="${entry.pivot ? 1 : 0}" table="${entry.table ? 1 : 0}" count="${Object.keys(entry.elements).length}">${elements}</tableStyle>`;
    })
    .join("");
  const defaultStyle =
    styles.find((style) => style.id === defaultStyleId) ??
    styles.find((style) => style.category === "medium") ??
    styles[0];
  const defaultPivotStyle = pivotStyles.find((style) => style.id === defaultPivotStyleId);
  const defaultPivotName =
    (defaultPivotStyle ? pivotStyleNames.get(defaultPivotStyle.id) : undefined) ??
    (defaultPivotStyleId?.startsWith("xlsx-pivot-table-style-")
      ? defaultPivotStyleId.slice("xlsx-pivot-table-style-".length)
      : "PivotStyleLight16");
  const dxfsContainer = `<dxfs count="${dxfXml.length}">${dxfXml.join("")}</dxfs>`;
  const tableStylesContainer = `<tableStyles count="${entriesByName.size}" defaultTableStyle="${encodeXml(defaultStyle ? xlsxStyleName(defaultStyle) : "TableStyleMedium2")}" defaultPivotStyle="${encodeXml(defaultPivotName)}">${tableStyles}</tableStyles>`;
  const withDxfs = /<dxfs\b[^>]*>([\s\S]*?)<\/dxfs>|<dxfs\b[^>]*\/?\s*>/i.test(source)
    ? source.replace(/<dxfs\b[^>]*>([\s\S]*?)<\/dxfs>|<dxfs\b[^>]*\/?\s*>/i, () => dxfsContainer)
    : source.replace(/<tableStyles\b/i, () => `${dxfsContainer}<tableStyles`);
  entries["xl/styles.xml"] = strToU8(
    withDxfs.replace(
      /<tableStyles\b[^>]*(?:\/>|>[\s\S]*?<\/tableStyles>)/i,
      () => tableStylesContainer,
    ),
  );
  return { pivotStyleNames, columnDxfIds };
}

function nextRelationshipId(xml: string): number {
  return Math.max(0, ...[...xml.matchAll(/\bId="rId(\d+)"/g)].map((entry) => Number(entry[1]))) + 1;
}

function addContentType(entries: Record<string, Uint8Array>, tableId: number): void {
  const path = "[Content_Types].xml";
  const xml = strFromU8(entries[path]!);
  const partName = `/xl/tables/table${tableId}.xml`;
  if (!xml.includes(`PartName="${partName}"`))
    entries[path] = strToU8(
      xml.replace(
        /<\/Types>/i,
        `<Override PartName="${partName}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/></Types>`,
      ),
    );
}

export function writeXlsxTableMetadata(
  entries: Record<string, Uint8Array>,
  sheets: readonly Sheet[],
  styles: readonly TableStyleDefinition[] = [],
  defaultStyleId?: string,
  pivotStyles: readonly PivotTableStyleDefinition[] = [],
  defaultPivotStyleId?: string,
  context?: { workbook?: Workbook; report?: CompatibilityReportBuilder },
): Map<string, string> {
  if (
    !sheets.some((sheet) => sheet.tables?.length) &&
    !styles.length &&
    !pivotStyles.length &&
    !defaultStyleId &&
    !defaultPivotStyleId
  )
    return new Map();
  const stylesById = new Map(styles.map((style) => [style.id, style]));
  const columnFormats = new Set<string>();
  for (const table of sheets.flatMap((sheet) => sheet.tables ?? [])) {
    if (!stylesById.has(table.style.id)) stylesById.set(table.style.id, table.style);
    for (const column of table.columns) {
      const code = column.dataNumberFormatCode;
      if (code === undefined || columnFormats.has(code)) continue;
      if (validateCellNumberFormatCode(code)) columnFormats.add(code);
      else
        context?.report?.add(
          "feature-omitted",
          "warning",
          `${table.name}[${column.name}].columnMetadata`,
        );
    }
  }
  const { pivotStyleNames, columnDxfIds } = writeTableStyles(
    entries,
    [...stylesById.values()],
    columnFormats,
    defaultStyleId,
    pivotStyles,
    defaultPivotStyleId,
  );
  let tableId = 1;
  for (const [sheetIndex, sheet] of sheets.entries()) {
    const tables = sheet.tables ?? [];
    if (!tables.length) continue;
    const path = `xl/worksheets/sheet${sheetIndex + 1}.xml`;
    const worksheet = entries[path];
    if (!worksheet) continue;
    const totalsCells = readGeneratedTableTotalsCells(strFromU8(worksheet), tables);
    const relsPath = `xl/worksheets/_rels/sheet${sheetIndex + 1}.xml.rels`;
    let rels = strFromU8(
      entries[relsPath] ??
        strToU8(
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
        ),
    );
    let relationshipId = nextRelationshipId(rels);
    const parts: string[] = [];
    for (const table of tables) {
      const currentId = tableId++;
      const relation = `rId${relationshipId++}`;
      entries[`xl/tables/table${currentId}.xml`] = strToU8(
        tableXml(
          table,
          currentId,
          sheet,
          totalsCells,
          columnDxfIds,
          context?.workbook,
          context?.report,
        ),
      );
      addContentType(entries, currentId);
      rels = rels.replace(
        /<\/Relationships>/i,
        `<Relationship Id="${relation}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table${currentId}.xml"/></Relationships>`,
      );
      parts.push(`<tablePart r:id="${relation}"/>`);
    }
    entries[relsPath] = strToU8(rels);
    const xml = strFromU8(worksheet).replace(
      /<tableParts\b[^>]*(?:\/>|>[\s\S]*?<\/tableParts>)/i,
      "",
    );
    entries[path] = strToU8(
      xml.replace(
        /<\/worksheet>/i,
        (match) => `<tableParts count="${parts.length}">${parts.join("")}</tableParts>${match}`,
      ),
    );
  }
  return pivotStyleNames;
}
