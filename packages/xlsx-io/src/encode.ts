import { createSheetFilterHiddenRowIntervals } from "@sheetcraft/core/commands";
import type { SheetConditionalFormatRule } from "@sheetcraft/core/conditional-formatting";
import {
  FORMULA_ERROR_TOKENS,
  isFormulaArray,
  isFormulaError,
  normalizeFormulaFunctionName,
  parseFormula,
  type FormulaExpression,
  type FormulaValue,
} from "@sheetcraft/core/formula";
import type { SheetPageSetup } from "@sheetcraft/core/page-setup";
import { createPictureSheetMetrics } from "@sheetcraft/core/picture-axis-metrics";
import { canReuseFixedDrawingExportEncoding } from "@sheetcraft/core/picture-frame";
import { isFramedPictureObject } from "@sheetcraft/core/picture-object";
import { hasShapeObjectFrame } from "@sheetcraft/core/sheet-drawings";
import {
  DEFAULT_CELL_FONT_SIZE,
  DEFAULT_CELL_TEXT_COLOR,
  type CellStyle,
} from "@sheetcraft/core/style";
import type { CellTextFontRun, CellTextRunStyle } from "@sheetcraft/core/text-font-runs";
import { resolveThemeFont, type WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import {
  createWorkbookEvaluator,
  getDefaultColumnWidth,
  getDefaultRowHeight,
  getEffectiveCellStyle,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  normalizeCellStyleForBinding,
  type CellRange,
  type Sheet,
  type SheetEvaluator,
  type SheetFilter,
  type Workbook,
} from "@sheetcraft/core/workbook";
import { getAutoFitRowNumbers } from "./auto-fit-rows.js";
import {
  addWarning,
  cellAddressLabel,
  MAX_SPARSE_CELLS,
  sheetFilterOutsideTables,
} from "./codec-shared.js";
import { pixelsToExcelColumnWidth } from "./column-width.js";
import { projectDateFilters } from "./worksheet-filter-dates.js";
import { hasUnsupportedFilterPair, type XlsxDataMetadata } from "./data-tools-metadata.js";
import { hasXlsxDataValidationExportLoss } from "./data-validations.js";
import { collectDefinedNames } from "./defined-names.js";
import { finalizeXlsxExport } from "./export-finalizer.js";
import {
  createFormulaCacheEligibility,
  createIterativeFormulaCache,
  DYNAMIC_ARRAY_FUNCTIONS,
  formulaCacheValue,
} from "./formula-cache.js";
import {
  assertSupportedXlsxImageAppearance,
  assertSupportedXlsxPicture,
  createXlsxImageExporter,
} from "./image-export.js";
import type { NativeCellImage } from "./native-cell-images.js";
import { unsupportedNativeChartIssues } from "./chart-capabilities.js";
import {
  findFormulaSupportLoss,
  formulaSupportLossLocation,
} from "./native/formula-compatibility.js";
import type {
  NativeCell,
  NativeColumn,
  NativeRow,
  NativeSheetData,
  NativeWorkbookData,
} from "./native/model.js";
import { buildNativeWorkbookPackage } from "./native/writer.js";
import { assertNativeWorksheetName } from "./native/writer-names.js";
import { collectPrintAreaDefinedNames, collectPrintTitleDefinedNames } from "./page-setup.js";
import { CompatibilityReportBuilder } from "./report.js";
import { qualifyXlsxStructuredReferences } from "./structured-reference-export.js";
import { writeStyle } from "./style-mapper.js";
import { assertSupportedXlsxTableTotals } from "./table-totals.js";
import { assertSupportedNativeShape } from "./shape-capabilities.js";
import { assertSupportedNativeTextBox } from "./textbox-capabilities.js";
import {
  buildThreadedCommentFallbackText,
  writeXlsxPersons,
  writeXlsxThreadedComments,
} from "./threaded-comments.js";
import {
  XlsxCompatibilityError,
  type XlsxCompatibilityReport,
  type XlsxEncodeOptions,
} from "./types.js";

function buildRichTextNativeValue(
  value: string,
  fontRuns: readonly CellTextFontRun[],
  cellStyle: CellStyle | undefined,
  theme: WorkbookTheme | undefined,
) {
  const fontTheme = cellStyle?.fontTheme;
  const fontFamily =
    (fontTheme && theme ? resolveThemeFont(theme, fontTheme) : undefined) ??
    cellStyle?.fontFamily ??
    "Calibri";
  const fontSize = cellStyle?.fontSize ?? DEFAULT_CELL_FONT_SIZE;
  const textColorTheme = cellStyle?.textColorTheme;
  const textColor = cellStyle?.textColor ?? (textColorTheme ? undefined : DEFAULT_CELL_TEXT_COLOR);
  const baseStyle: CellTextRunStyle = {
    fontFamily,
    ...(fontTheme !== undefined ? { fontTheme } : {}),
    fontSize,
    ...(cellStyle?.bold ? { bold: true } : {}),
    ...(cellStyle?.italic ? { italic: true } : {}),
    ...(cellStyle?.underline !== undefined ? { underline: cellStyle.underline } : {}),
    ...(cellStyle?.strikethrough ? { strikethrough: true } : {}),
    ...(cellStyle?.fontScript !== undefined ? { fontScript: cellStyle.fontScript } : {}),
    ...(textColor !== undefined ? { textColor } : {}),
    ...(textColorTheme !== undefined ? { textColorTheme } : {}),
  };
  const themeFonts = theme
    ? {
        major: resolveThemeFont(theme, "major"),
        minor: resolveThemeFont(theme, "minor"),
      }
    : undefined;
  return {
    text: value,
    fontRuns,
    baseStyle,
    ...(themeFonts ? { themeFonts } : {}),
  };
}

function hasColorSetFilter(filter: SheetFilter | null): boolean {
  return Boolean(filter?.columns.some((column) => column.condition?.kind === "color-set"));
}

/**
 * AutoFilter criteria alone do not establish the initial visible rows in an
 * XLSX viewer. Materialize Core's current result, using the same workbook-aware
 * evaluator as formula caches, including table-owned and advanced filters.
 */
const MAX_FILTER_HIDDEN_ROWS = 200_000;

function filterHiddenRows(sheet: Sheet, evaluator: SheetEvaluator): number[] {
  const rows: number[] = [];
  for (const interval of createSheetFilterHiddenRowIntervals(sheet, evaluator)) {
    const start = Math.max(0, interval.start);
    const end = Math.min(MAX_SHEET_ROWS - 1, interval.end);
    for (let row = start; row <= end; row += 1) {
      rows.push(row);
      if (rows.length > MAX_FILTER_HIDDEN_ROWS)
        throw new RangeError("The workbook exceeds the XLSX v1 hidden-row export limit.");
    }
  }
  return rows;
}

/**
 * SIMTABLE is an internal, dynamic What-If Data Table formula. Excel and WPS
 * do not implement it, so its results must be exported as values rather than
 * a formula which recalculates to #NAME?.
 */
function isSimulationTableFormula(source: string): boolean {
  const parsed = parseFormula(source);
  return (
    parsed.ok &&
    parsed.ast.expression.kind === "function" &&
    parsed.ast.expression.name.toUpperCase() === "SIMTABLE"
  );
}

function hasDynamicArrayAst(source: string): boolean {
  const parsed = parseFormula(source);
  if (!parsed.ok) return false;
  const pending: FormulaExpression[] = [parsed.ast.expression];
  while (pending.length) {
    const next = pending.pop()!;
    if (next.kind === "spill" || next.kind === "array") return true;
    if (next.kind === "function") {
      if (DYNAMIC_ARRAY_FUNCTIONS.has(normalizeFormulaFunctionName(next.name))) return true;
      pending.push(...next.args);
    } else if (next.kind === "call") {
      pending.push(next.callee, ...next.args);
    } else if (next.kind === "union") {
      pending.push(...next.areas);
    } else if (next.kind === "unary") {
      pending.push(next.operand);
    } else if (next.kind === "binary") {
      pending.push(next.left, next.right);
    }
  }
  return false;
}

function formulaSnapshotValue(value: FormulaValue): unknown {
  if (!isFormulaError(value)) return value;
  return { error: FORMULA_ERROR_TOKENS[value.code] };
}

function ensureRow(sheet: NativeSheetData, rowNumber: number): NativeRow {
  let row = sheet.rows.get(rowNumber);
  if (!row) {
    row = { number: rowNumber, cells: new Map() };
    sheet.rows.set(rowNumber, row);
  }
  return row;
}

function ensureColumn(sheet: NativeSheetData, columnNumber: number): NativeColumn {
  let column = sheet.columns.get(columnNumber);
  if (!column) {
    column = { number: columnNumber };
    sheet.columns.set(columnNumber, column);
  }
  return column;
}

function ensureCell(
  sheet: NativeSheetData,
  rowIndex: number,
  columnIndex: number,
  address: string,
): NativeCell {
  const row = ensureRow(sheet, rowIndex + 1);
  let cell = row.cells.get(columnIndex + 1);
  if (!cell) {
    cell = { address, value: null, style: {} };
    row.cells.set(columnIndex + 1, cell);
  }
  return cell;
}

function addMergeRange(output: NativeSheetData, range: CellRange): void {
  const { start, end } = range;
  if (
    !Number.isInteger(start.row) ||
    !Number.isInteger(start.column) ||
    !Number.isInteger(end.row) ||
    !Number.isInteger(end.column) ||
    start.row < 0 ||
    start.column < 0 ||
    end.row < start.row ||
    end.column < start.column ||
    end.row >= MAX_SHEET_ROWS ||
    end.column >= MAX_SHEET_COLUMNS
  )
    throw new RangeError("Invalid XLSX merged range.");
  const first = cellAddressLabel(start.row, start.column);
  const last = cellAddressLabel(end.row, end.column);
  output.merges.push(`${first}:${last}`);
  // Pin row heights for sparse merged rows without allocating empty/null cells inside the merge.
  const rowCount = end.row - start.row + 1;
  if (rowCount <= 10_000) {
    for (let rowIndex = start.row; rowIndex <= end.row; rowIndex += 1) {
      ensureRow(output, rowIndex + 1);
    }
  }
  const anchor = output.rows.get(start.row + 1)?.cells.get(start.column + 1);
  if (!anchor || (anchor.style.border === undefined && anchor.style.fill === undefined)) return;
  const area = rowCount * (end.column - start.column + 1);
  if (area > MAX_SPARSE_CELLS)
    throw new RangeError("The XLSX merged range exceeds the sparse cell limit.");
  for (let rowIndex = start.row; rowIndex <= end.row; rowIndex += 1) {
    const row = ensureRow(output, rowIndex + 1);
    for (let columnIndex = start.column; columnIndex <= end.column; columnIndex += 1) {
      if (rowIndex === start.row && columnIndex === start.column) continue;
      const existing = row.cells.get(columnIndex + 1);
      if (existing) {
        existing.value = null;
        existing.formula = undefined;
        existing.result = undefined;
        existing.dynamicArrayRef = undefined;
        existing.style = anchor.style;
        existing.numFmt = anchor.numFmt;
      } else {
        row.cells.set(columnIndex + 1, {
          address: cellAddressLabel(rowIndex, columnIndex),
          value: null,
          style: anchor.style,
          ...(anchor.numFmt !== undefined ? { numFmt: anchor.numFmt } : {}),
        });
      }
    }
  }
}

export async function encodeWithNativeXlsx(
  workbook: Workbook,
  options?: XlsxEncodeOptions,
): Promise<{ bytes: Uint8Array; report: XlsxCompatibilityReport }> {
  const report = new CompatibilityReportBuilder();
  const sheets = [...workbook.sheets.values()];
  if (!sheets.length) throw new RangeError("The workbook contains no worksheets.");
  for (const sheet of sheets) {
    for (const image of sheet.floatingImages)
      assertSupportedXlsxPicture(
        image,
        `${sheet.name}.floatingImages[${JSON.stringify(image.id)}]`,
        sheet,
      );
    for (const [key, cell] of sheet.cells) {
      if (cell.content?.kind !== "image") continue;
      const [row, column] = key.split(":").map(Number);
      if (row === undefined || column === undefined) continue;
      assertSupportedXlsxImageAppearance(
        cell.content.image,
        `${sheet.name}!${cellAddressLabel(row, column)}`,
      );
    }
  }
  // Admit only native-capable chart leaves before any resource reads.
  let detailedChartFormat = false;
  for (const sheet of sheets) {
    for (const drawing of sheet.drawings ?? []) {
      if (drawing.kind !== "chart") continue;
      if ("pivotTableId" in drawing.chart || "dataCache" in drawing.chart) {
        if ("rectangleSeries" in drawing.chart) {
          detailedChartFormat = true;
          report.add(
            "feature-omitted",
            "block",
            `${sheet.name}.drawings[${JSON.stringify(drawing.id)}].chart.rectangleSeries`,
          );
        }
        if (
          drawing.chart.stacked &&
          ["column", "bar", "line", "area"].includes(drawing.chart.type)
        ) {
          detailedChartFormat = true;
          report.add(
            "feature-omitted",
            "block",
            `${sheet.name}.drawings[${JSON.stringify(drawing.id)}].chart.stacked`,
          );
        }
        continue;
      }
      const issues = unsupportedNativeChartIssues(drawing.chart);
      if (
        !("source" in drawing.chart) &&
        Object.getOwnPropertyDescriptor(drawing.chart, "range")?.value === null &&
        issues.every((issue) => issue === "range")
      ) {
        continue;
      }
      for (const field of issues) {
        detailedChartFormat = true;
        report.add(
          "feature-omitted",
          "block",
          `${sheet.name}.drawings[${JSON.stringify(drawing.id)}].chart.${field}`,
        );
      }
    }
  }
  if (report.hasBlocks())
    throw new XlsxCompatibilityError(
      detailedChartFormat
        ? "Chart subtypes and detailed presentation are not yet supported by XLSX export."
        : "Some chart element settings are not supported by XLSX export.",
      report.build(),
    );
  assertSupportedXlsxTableTotals(sheets, report);
  for (const sheet of sheets) {
    if (typeof sheet.properties.hidden !== "boolean")
      throw new RangeError("Invalid XLSX worksheet hidden state.");
    if (
      sheet.properties.tabColor !== undefined &&
      (typeof sheet.properties.tabColor !== "string" ||
        !/^#[0-9a-f]{6}$/i.test(sheet.properties.tabColor))
    )
      throw new RangeError("Invalid XLSX worksheet tab color.");
  }
  if (sheets.every((sheet) => sheet.properties.hidden))
    throw new RangeError("The XLSX workbook must contain a visible worksheet.");
  const activeSheetIndex = sheets.findIndex((sheet) => sheet.id === workbook.activeSheetId);
  if (activeSheetIndex < 0 || sheets[activeSheetIndex]?.properties.hidden)
    throw new RangeError("The XLSX active sheet must identify a visible worksheet.");
  for (const sheet of sheets) {
    for (const drawing of sheet.drawings ?? []) {
      if (drawing.kind === "textBox" && hasShapeObjectFrame(drawing)) {
        assertSupportedNativeTextBox(
          drawing,
          sheet,
          `${sheet.name}.drawings[${JSON.stringify(drawing.id)}]`,
        );
        const anchor = drawing.shapeFrame.anchor;
        if (
          anchor.mode === "fixed" &&
          anchor.exportEncoding &&
          !canReuseFixedDrawingExportEncoding(
            anchor.exportEncoding,
            { x: anchor.x, y: anchor.y, ...anchor.size },
            createPictureSheetMetrics(sheet),
          )
        )
          report.add(
            "dimension-approximated",
            "warning",
            `${sheet.name}.drawings[${JSON.stringify(drawing.id)}].shapeFrame.anchor.exportEncoding`,
          );
        continue;
      }
      if (drawing.kind === "shape" && hasShapeObjectFrame(drawing)) {
        assertSupportedNativeShape(
          drawing,
          sheet,
          `${sheet.name}.drawings[${JSON.stringify(drawing.id)}]`,
        );
        const anchor = drawing.shapeFrame.anchor;
        if (
          anchor.mode === "fixed" &&
          anchor.exportEncoding &&
          !canReuseFixedDrawingExportEncoding(
            anchor.exportEncoding,
            { x: anchor.x, y: anchor.y, ...anchor.size },
            createPictureSheetMetrics(sheet),
          )
        )
          report.add(
            "dimension-approximated",
            "warning",
            `${sheet.name}.drawings[${JSON.stringify(drawing.id)}].shapeFrame.anchor.exportEncoding`,
          );
        continue;
      }
      if (!hasShapeObjectFrame(drawing)) {
        if (
          (drawing.kind === "shape" || drawing.kind === "textBox") &&
          (drawing.hidden ||
            (!drawing.shapeGeometry &&
              !drawing.shapePath &&
              (drawing.shapeFlipX || drawing.shapeFlipY)))
        ) {
          const issueLocation = `${sheet.name}.drawings[${JSON.stringify(drawing.id)}].${drawing.hidden ? "hidden" : "shapeFlip"}`;
          throw new XlsxCompatibilityError(
            `Shape visibility and legacy flips are not yet supported by XLSX export at ${issueLocation}.`,
            {
              issues: [
                {
                  code: "feature-omitted",
                  severity: "block",
                  count: 1,
                  locations: [issueLocation],
                },
              ],
            },
          );
        }
        continue;
      }
      const issueLocation = `${sheet.name}.drawings[${JSON.stringify(drawing.id)}].shapeFrame`;
      throw new XlsxCompatibilityError(
        `Canonical shape placement is not yet supported by XLSX export at ${issueLocation}.`,
        {
          issues: [
            { code: "feature-omitted", severity: "block", count: 1, locations: [issueLocation] },
          ],
        },
      );
    }
  }
  const target: NativeWorkbookData = {
    properties: { date1904: workbook.dateSystem === "1904" },
    calcProperties: { fullCalcOnLoad: true },
    views: [{ activeTab: activeSheetIndex }],
    sheets: [],
    images: [],
  };
  const imageExporter = createXlsxImageExporter(target, options);
  const cellImages: NativeCellImage[] = [];
  const exportSheets: Sheet[] = [];
  const dataMetadata: Array<
    Omit<XlsxDataMetadata, "unsupportedFilters" | "unsupportedValidations">
  > = [];
  const conditionalFormats: SheetConditionalFormatRule[][] = [];
  const pageSetups: Array<SheetPageSetup | undefined> = [];
  const sheetBackgrounds: Array<string | undefined> = [];
  let encodedCells = 0;
  const workbookEvaluator = createWorkbookEvaluator(workbook, sheets[0]!.id);
  const isFormulaCacheEligible = createFormulaCacheEligibility(workbook);
  const iterativeFormulaCache = createIterativeFormulaCache(workbook, workbookEvaluator);
  if (workbook.watermarkPresets?.length)
    addWarning(report, "feature-omitted", "workbook.watermarkPresets");
  for (const [sheetIndex, sheet] of sheets.entries()) {
    pageSetups.push(sheet.pageSetup);
    // Tiled watermarks have no native worksheet field; do not silently claim XLSX fidelity.
    if (sheet.pageDecoration?.watermark)
      addWarning(report, "feature-omitted", `${sheet.name}.watermark`);
    sheetBackgrounds.push(
      sheet.pageDecoration?.backgroundAssetId
        ? imageExporter.registerSheetBackground(
            sheet.pageDecoration.backgroundAssetId,
            `${sheet.name}.background`,
          )
        : undefined,
    );
    // One fresh calculation cycle resolves workbook names, qualified references,
    // tables, and the workbook's date system without reusing persisted caches.
    const evaluator =
      workbookEvaluator.forSheet?.(sheet.id) ?? createWorkbookEvaluator(workbook, sheet.id);
    assertNativeWorksheetName(
      sheet.name,
      target.sheets.map((entry) => entry.name),
    );
    // Pinned tabs are a local UI ordering feature with no standard XLSX field.
    if (sheet.properties.pinned) addWarning(report, "feature-omitted", `${sheet.name}.pinned`);
    const output: NativeSheetData = {
      name: sheet.name,
      state: sheet.properties.hidden ? "hidden" : "visible",
      properties: {
        defaultRowHeight: (getDefaultRowHeight(sheet) * 3) / 4,
        defaultColWidth: pixelsToExcelColumnWidth(getDefaultColumnWidth(sheet)),
        ...(sheet.properties.tabColor
          ? { tabColor: { argb: `FF${sheet.properties.tabColor.slice(1).toUpperCase()}` } }
          : {}),
      },
      views: [
        {
          tabSelected: sheetIndex === activeSheetIndex,
          ...(sheet.freezePanes.rows || sheet.freezePanes.columns
            ? {
                state: "frozen",
                ySplit: sheet.freezePanes.rows,
                xSplit: sheet.freezePanes.columns,
              }
            : {}),
        },
      ],
      rows: new Map(),
      columns: new Map(),
      merges: [],
      images: [],
    };
    target.sheets.push(output);
    for (const [index, size] of sheet.rowHeights) {
      ensureRow(output, index + 1).height = (size * 3) / 4;
    }
    for (const [index, style] of sheet.rowStyles ?? []) {
      const targetRow = ensureRow(output, index + 1);
      const container: { style: Record<string, unknown>; numFmt?: string } = { style: {} };
      writeStyle(container, style, `${sheet.name}!row:${index + 1}`, report);
      if (Object.keys(container.style).length || container.numFmt) {
        targetRow.style = container.style;
        if (container.numFmt) targetRow.numFmt = container.numFmt;
      }
    }
    const filteredRows = filterHiddenRows(sheet, evaluator);
    const filters = [sheet.filter, ...(sheet.tables ?? []).map((table) => table.filter)];
    let filterLoss = filters.some((filter) =>
      filter?.columns.some((column) =>
        hasUnsupportedFilterPair(column.condition, workbook.dateSystem),
      ),
    );
    const exportSheet = projectDateFilters(sheet, evaluator, workbook.dateSystem, () => {
      filterLoss = true;
    });
    if (filterLoss) addWarning(report, "filter-omitted", sheet.name);
    exportSheets.push(exportSheet);
    const advancedIntervals = filters.flatMap((filter) => filter?.advanced?.hiddenRows ?? []);
    // Advanced criteria are intentionally omitted. Keep their visibility-only
    // downgrade on import instead of removing rows with no restorable filter.
    const derivedFilterRows = filteredRows.filter(
      (row) =>
        !sheet.hiddenRows?.has(row) &&
        !advancedIntervals.some((interval) => interval.start <= row && interval.end >= row),
    );
    for (const index of new Set([...(sheet.hiddenRows ?? []), ...filteredRows])) {
      ensureRow(output, index + 1).hidden = true;
    }
    for (const [index, size] of sheet.columnWidths) {
      ensureColumn(output, index + 1).width = pixelsToExcelColumnWidth(size);
    }
    for (const [index, style] of sheet.columnStyles ?? []) {
      const targetColumn = ensureColumn(output, index + 1);
      const container: { style: Record<string, unknown>; numFmt?: string } = { style: {} };
      writeStyle(container, style, `${sheet.name}!col:${index + 1}`, report);
      if (Object.keys(container.style).length || container.numFmt) {
        targetColumn.style = container.style;
        if (container.numFmt) targetColumn.numFmt = container.numFmt;
      }
    }
    for (const index of sheet.hiddenColumns ?? []) {
      ensureColumn(output, index + 1).hidden = true;
    }
    const subtotalMetadata = sheet.subtotalMetadata ?? [];
    const pageBreakRows = subtotalMetadata.some((entry) => entry.pageBreakRows !== undefined)
      ? subtotalMetadata.flatMap((entry) => entry.pageBreakRows ?? [])
      : undefined;
    let summaryBelow: boolean | undefined;
    for (const entry of subtotalMetadata)
      if (entry.summaryBelow !== undefined) summaryBelow = entry.summaryBelow;
    const exportFilter = sheetFilterOutsideTables(
      exportSheet.filter,
      exportSheet.tables ?? [],
      report,
      sheet.name,
    );
    if (hasXlsxDataValidationExportLoss(sheet.dataValidations ?? [], sheet.name))
      addWarning(report, "feature-omitted", `${sheet.name}.dataValidations`);
    dataMetadata.push({
      // Advanced Filter has different criteria semantics. Do not serialize its
      // list range as an ordinary AutoFilter and imply that it is equivalent.
      filter: exportFilter?.advanced
        ? null
        : (exportFilter as unknown as XlsxDataMetadata["filter"]),
      hiddenRows: [...new Set([...(sheet.hiddenRows ?? []), ...filteredRows])],
      filterHiddenRows: derivedFilterRows,
      manualHiddenRows: [...(sheet.hiddenRows ?? [])],
      // Retain the original provenance format for older Sheetcraft readers.
      colorSetHiddenRows: filters.some(hasColorSetFilter) ? derivedFilterRows : [],
      filterMode: filters.some((filter) => filter?.advanced || filter?.columns.length),
      dataValidations: (sheet.dataValidations ?? []).map((validation) => {
        const { id: _id, ...value } = validation as { id?: unknown } & Record<string, unknown>;
        return value as XlsxDataMetadata["dataValidations"][number];
      }),
      outlineGroups: (sheet.outlineGroups ?? []).map((group) => {
        const { id: _id, ...value } = group as { id?: unknown } & Record<string, unknown>;
        return value as XlsxDataMetadata["outlineGroups"][number];
      }),
      ...(pageBreakRows === undefined ? {} : { pageBreakRows }),
      ...(summaryBelow === undefined ? {} : { summaryBelow }),
    });
    conditionalFormats.push(sheet.conditionalFormats ?? []);
    if (exportFilter?.advanced)
      addWarning(report, "advanced-filter-criteria-omitted", `${sheet.name}.advancedFilter`);
    // Duplicate highlighting and duplicate-entry rejection are product-owned
    // rules. Do not serialize them as ordinary XLSX conditional formatting or
    // validation, because that would imply equivalent behavior after import.
    if (sheet.duplicateRules?.length)
      addWarning(report, "feature-omitted", `${sheet.name}.duplicateRules`);
    for (const [key, cell] of sheet.cells) {
      encodedCells += 1;
      if (encodedCells > MAX_SPARSE_CELLS)
        throw new RangeError("The workbook exceeds the XLSX v1 cell limit.");
      const [row, column] = key.split(":").map(Number);
      if (row === undefined || column === undefined) continue;
      const cellRef = cellAddressLabel(row, column);
      const issueLocation = `${sheet.name}!${cellRef}`;
      const outputCell = ensureCell(output, row, column, cellRef);
      const effectiveStyle = cell.style
        ? normalizeCellStyleForBinding(cell.style, cell.namedStyle)
        : cell.styleReset
          ? undefined
          : getEffectiveCellStyle(sheet, { row, column });
      const resolvedStyle = effectiveStyle;
      if (cell.content?.kind === "literal") {
        outputCell.value = cell.content.fontRuns?.length
          ? buildRichTextNativeValue(
              cell.content.value,
              cell.content.fontRuns,
              resolvedStyle,
              workbook.theme,
            )
          : cell.content.value;
      } else if (cell.content?.kind === "formula") {
        if (isSimulationTableFormula(cell.content.formula.source)) {
          outputCell.value = formulaSnapshotValue(evaluator.getComputedValue({ row, column }));
          addWarning(report, "feature-omitted", issueLocation);
        } else {
          const source = cell.content.formula.source;
          const loss = findFormulaSupportLoss(source);
          if (loss)
            addWarning(report, "feature-omitted", formulaSupportLossLocation(issueLocation, loss));
          const external = loss?.kind === "externalReference";
          const eligible = !external && isFormulaCacheEligible(sheet.id, row, column);
          const result = external
            ? undefined
            : eligible
              ? formulaCacheValue(evaluator.getComputedValue({ row, column }))
              : iterativeFormulaCache(sheet.id, row, column);
          outputCell.value = {
            formula: qualifyXlsxStructuredReferences(source, workbook, sheet.id, {
              row,
              column,
            }).slice(1),
            ...(result !== undefined ? { result } : {}),
          };
          if (result === undefined) addWarning(report, "formula-not-calculated", issueLocation);
          const runtime = eligible ? evaluator.getRuntimeValue?.({ row, column }) : undefined;
          const isArrayRuntime = runtime !== undefined && isFormulaArray(runtime);
          const rows = isArrayRuntime ? runtime.rows.length : 1;
          const cols = isArrayRuntime ? (runtime.rows[0]?.length ?? 1) : 1;
          const spillsMultiple = isArrayRuntime && (rows > 1 || cols > 1);
          if (!external && (hasDynamicArrayAst(source) || spillsMultiple)) {
            const endRow = row + rows - 1;
            const endColumn = column + cols - 1;
            outputCell.dynamicArrayRef =
              spillsMultiple && endRow < MAX_SHEET_ROWS && endColumn < MAX_SHEET_COLUMNS
                ? `${cellRef}:${cellAddressLabel(endRow, endColumn)}`
                : cellRef;
          }
        }
      } else if (cell.content?.kind === "error")
        outputCell.value = { error: FORMULA_ERROR_TOKENS[cell.content.error.code] };
      else if (cell.content?.kind === "image") {
        // Keep a real cell in sheetData. The finalizer attaches its rich value.
        outputCell.value = { error: "#VALUE!" };
        cellImages.push({
          sheetIndex,
          address: cellRef,
          ...imageExporter.registerCellImage(cell.content.image, issueLocation),
        });
      }
      writeStyle(outputCell, resolvedStyle, issueLocation, report);
      if (cell.note) outputCell.note = { texts: [{ text: cell.note.text }] };
      else if (cell.threadedComments?.length)
        outputCell.note = {
          texts: [{ text: buildThreadedCommentFallbackText(cell.threadedComments) }],
        };
    }
    // The exchange model shares the anchor border/fill style across the merge. Apply
    // styles first so every physical cell in a bordered/filled merge receives them.
    for (const range of sheet.mergedCells) {
      addMergeRange(output, range);
    }
    for (const image of sheet.floatingImages) {
      assertSupportedXlsxPicture(
        image,
        `${sheet.name}.floatingImages[${JSON.stringify(image.id)}]`,
        sheet,
      );
      if (isFramedPictureObject(image)) {
        const anchor = image.frame.anchor;
        if (
          anchor.mode === "fixed" &&
          anchor.exportEncoding &&
          !canReuseFixedDrawingExportEncoding(
            anchor.exportEncoding,
            { x: anchor.x, y: anchor.y, ...anchor.size },
            createPictureSheetMetrics(sheet),
          )
        )
          report.add(
            "picture-geometry-approximated",
            "warning",
            `${sheet.name}.floatingImages[${JSON.stringify(image.id)}].frame.anchor.exportEncoding`,
          );
      }
      if (image.hidden) {
        addWarning(
          report,
          "image-omitted",
          `${sheet.name}.floatingImages[${JSON.stringify(image.id)}].hidden`,
        );
        continue;
      }
      const issueLocation = isFramedPictureObject(image)
        ? `${sheet.name}.floatingImages[${JSON.stringify(image.id)}]`
        : `${sheet.name}!${cellAddressLabel(image.anchor.row, image.anchor.column)}`;
      const effects = workbook.theme?.effects;
      const appearance = image.transform?.appearance;
      // Pictures do not reference the workbook's native effect-style library.
      // Diagnose only inherited effects actually visible in the Core renderer;
      // an explicit own shadow replaces the inherited shadow on legacy images.
      if (
        effects &&
        ((effects.shadow !== "none" &&
          !appearance?.suppressThemeEffects?.shadow &&
          !appearance?.shadow &&
          (appearance?.opacity ?? 1) > 0) ||
          (effects.reflection &&
            !appearance?.suppressThemeEffects?.reflection &&
            (appearance?.opacity ?? 1) > 0) ||
          (effects.bevel && !appearance?.suppressThemeEffects?.bevel) ||
          (effects.outlineWidth > 0 && !appearance?.suppressThemeEffects?.outline))
      )
        addWarning(
          report,
          "style-omitted",
          `${sheet.name}.floatingImages[${JSON.stringify(image.id)}].inheritedThemeEffects`,
        );
      imageExporter.addFloatingImage(output, sheet, image, issueLocation);
    }
    // Leave wrapped content rows without a fixed height for Excel to fit on load.
    // Pin other materialized rows, including merged/styled blanks; keep gaps sparse.
    const autoFitRows = getAutoFitRowNumbers(sheet);
    for (const row of output.rows.values()) {
      if (row.height === undefined && !autoFitRows.has(row.number))
        row.height = (getDefaultRowHeight(sheet) * 3) / 4;
    }
  }
  const pkgBuilder = buildNativeWorkbookPackage(target);
  writeXlsxPersons(pkgBuilder.entries, workbook);
  writeXlsxThreadedComments(pkgBuilder.entries, sheets);
  return {
    bytes: finalizeXlsxExport(
      pkgBuilder,
      cellImages,
      [
        ...collectDefinedNames(workbook, report),
        ...collectPrintAreaDefinedNames(workbook),
        ...collectPrintTitleDefinedNames(workbook),
      ],
      workbook.calculation,
      dataMetadata,
      conditionalFormats,
      exportSheets,
      workbook.tableStyles ?? [],
      workbook.defaultTableStyleId,
      workbook.pivotTableStyles ?? [],
      workbook.defaultPivotTableStyleId,
      workbook.cellStyles,
      pageSetups,
      workbook.theme,
      report,
      sheetBackgrounds,
      Boolean(workbook.structureProtected),
      workbook.structurePassword,
      workbook,
      options?.filename ?? "workbook.xlsx",
    ),
    report: report.build(),
  };
}
