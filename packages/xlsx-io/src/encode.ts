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
  createWorkbookEvaluator,
  getDefaultColumnWidth,
  getDefaultRowHeight,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  normalizeCellStyleForBinding,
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
import type { XlsxDataMetadata } from "./data-tools-metadata.js";
import { collectDefinedNames } from "./defined-names.js";
import { finalizeXlsxExport } from "./export-finalizer.js";
import {
  createFormulaCacheEligibility,
  createIterativeFormulaCache,
  formulaCacheValue,
} from "./formula-cache.js";
import {
  assertSupportedXlsxImageAppearance,
  assertSupportedXlsxPicture,
  createXlsxImageExporter,
} from "./image-export.js";
import type { NativeCellImage } from "./native-cell-images.js";
import { reportUnsupportedNativeChartElements } from "./native-chart-elements.js";
import {
  supportsNativeLineSeriesStyles,
  unsupportedNativeChartStyles,
} from "./native-chart-style-capabilities.js";
import { NativeWorkbook } from "./native/workbook.js";
import { collectPrintAreaDefinedNames, collectPrintTitleDefinedNames } from "./page-setup.js";
import { CompatibilityReportBuilder } from "./report.js";
import { qualifyXlsxStructuredReferences } from "./structured-reference-export.js";
import { writeStyle } from "./style-mapper.js";
import { assertSupportedXlsxTableTotals } from "./table-totals.js";
import { assertSupportedNativeTextBox } from "./textbox-capabilities.js";
import {
  XlsxCompatibilityError,
  type XlsxCompatibilityReport,
  type XlsxEncodeOptions,
} from "./types.js";

function hasColorSetFilter(filter: SheetFilter | null): boolean {
  return Boolean(filter?.columns.some((column) => column.condition?.kind === "color-set"));
}

/**
 * AutoFilter criteria alone do not establish the initial visible rows in an
 * XLSX viewer. Materialize Core's current result, using the same workbook-aware
 * evaluator as formula caches, including table-owned and advanced filters.
 */
function filterHiddenRows(sheet: Sheet, evaluator: SheetEvaluator): number[] {
  const rows: number[] = [];
  for (const interval of createSheetFilterHiddenRowIntervals(sheet, evaluator)) {
    const start = Math.max(0, interval.start);
    const end = Math.min(MAX_SHEET_ROWS - 1, interval.end);
    for (let row = start; row <= end; row += 1) {
      rows.push(row);
      if (rows.length > MAX_SPARSE_CELLS)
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

const DYNAMIC_ARRAY_FUNCTIONS = new Set([
  "SEQUENCE",
  "FILTER",
  "SORT",
  "UNIQUE",
  "TAKE",
  "DROP",
  "HSTACK",
  "VSTACK",
  "CHOOSECOLS",
  "CHOOSEROWS",
  "TRANSPOSE",
]);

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
  // Admit only native-capable element leaves before any resource reads.
  // Other chart features keep their independent, fail-closed guards.
  let customChartSource = false;
  let detailedChartFormat = false;
  for (const sheet of sheets) {
    for (const drawing of sheet.drawings ?? []) {
      if (
        drawing.kind === "chart" &&
        Object.getOwnPropertyDescriptor(drawing.chart, "type")?.value === "combo"
      ) {
        detailedChartFormat = true;
        report.add(
          "feature-omitted",
          "block",
          `${sheet.name}.drawings[${JSON.stringify(drawing.id)}].chart.type`,
        );
        continue;
      }
      if (drawing.kind === "chart") {
        const styleIssues = unsupportedNativeChartStyles(drawing.chart);
        for (const field of styleIssues) {
          detailedChartFormat = true;
          report.add(
            "feature-omitted",
            "block",
            `${sheet.name}.drawings[${JSON.stringify(drawing.id)}].chart.${field}`,
          );
        }
        if (styleIssues.length) continue;
      }
      if (drawing.kind === "chart" && "seriesFilter" in drawing.chart) {
        detailedChartFormat = true;
        report.add(
          "feature-omitted",
          "block",
          `${sheet.name}.drawings[${JSON.stringify(drawing.id)}].chart.seriesFilter`,
        );
      }
      if (
        drawing.kind === "chart" &&
        "rectangleSeries" in drawing.chart &&
        !supportsNativeLineSeriesStyles(drawing.chart)
      ) {
        detailedChartFormat = true;
        report.add(
          "feature-omitted",
          "block",
          `${sheet.name}.drawings[${JSON.stringify(drawing.id)}].chart.rectangleSeries`,
        );
      }
      if (
        drawing.kind === "chart" &&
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
      if (drawing.kind === "chart" && "source" in drawing.chart) {
        customChartSource = true;
        report.add(
          "feature-omitted",
          "block",
          `${sheet.name}.drawings[${JSON.stringify(drawing.id)}].chart.source`,
        );
      }
      if (drawing.kind !== "chart") continue;
      reportUnsupportedNativeChartElements(
        drawing.chart,
        `${sheet.name}.drawings[${JSON.stringify(drawing.id)}].chart`,
        report,
      );
    }
  }
  if (report.hasBlocks())
    throw new XlsxCompatibilityError(
      detailedChartFormat
        ? "Chart subtypes and detailed presentation are not yet supported by XLSX export."
        : customChartSource
          ? "Custom chart series sources are not yet supported by XLSX export."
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
  const target = new NativeWorkbook();
  target.views = [{ activeTab: activeSheetIndex }];
  const imageExporter = createXlsxImageExporter(target, options);
  const cellImages: NativeCellImage[] = [];
  const dataMetadata: Array<
    Omit<XlsxDataMetadata, "unsupportedFilters" | "unsupportedValidations">
  > = [];
  const conditionalFormats: SheetConditionalFormatRule[][] = [];
  const pageSetups: Array<SheetPageSetup | undefined> = [];
  const sheetBackgrounds: Array<string | undefined> = [];
  target.properties.date1904 = workbook.dateSystem === "1904";
  target.calcProperties.fullCalcOnLoad = true;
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
    const output = target.addWorksheet(sheet.name, {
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
    });
    output.state = sheet.properties.hidden ? "hidden" : "visible";
    // Pinned tabs are a local UI ordering feature with no standard XLSX field.
    if (sheet.properties.pinned) addWarning(report, "feature-omitted", `${sheet.name}.pinned`);
    output.properties.defaultRowHeight = (getDefaultRowHeight(sheet) * 3) / 4;
    output.properties.defaultColWidth = pixelsToExcelColumnWidth(getDefaultColumnWidth(sheet));
    if (sheet.properties.tabColor) {
      output.properties.tabColor = {
        argb: `FF${sheet.properties.tabColor.slice(1).toUpperCase()}`,
      };
    }
    for (const [index, size] of sheet.rowHeights) {
      output.getRow(index + 1).height = (size * 3) / 4;
    }
    const filteredRows = filterHiddenRows(sheet, evaluator);
    const filters = [sheet.filter, ...(sheet.tables ?? []).map((table) => table.filter)];
    const advancedIntervals = filters.flatMap((filter) => filter?.advanced?.hiddenRows ?? []);
    // Advanced criteria are intentionally omitted. Keep their visibility-only
    // downgrade on import instead of removing rows with no restorable filter.
    const derivedFilterRows = filteredRows.filter(
      (row) =>
        !sheet.hiddenRows?.has(row) &&
        !advancedIntervals.some((interval) => interval.start <= row && interval.end >= row),
    );
    for (const index of new Set([...(sheet.hiddenRows ?? []), ...filteredRows])) {
      output.getRow(index + 1).hidden = true;
    }
    for (const [index, size] of sheet.columnWidths) {
      output.getColumn(index + 1).width = pixelsToExcelColumnWidth(size);
    }
    for (const index of sheet.hiddenColumns ?? []) {
      output.getColumn(index + 1).hidden = true;
    }
    const subtotalMetadata = sheet.subtotalMetadata ?? [];
    const pageBreakRows = subtotalMetadata.some((entry) => entry.pageBreakRows !== undefined)
      ? subtotalMetadata.flatMap((entry) => entry.pageBreakRows ?? [])
      : undefined;
    let summaryBelow: boolean | undefined;
    for (const entry of subtotalMetadata)
      if (entry.summaryBelow !== undefined) summaryBelow = entry.summaryBelow;
    const exportFilter = sheetFilterOutsideTables(
      sheet.filter,
      sheet.tables ?? [],
      report,
      sheet.name,
    );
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
      const outputCell = output.getCellAt(row, column, cellRef);
      if (cell.content?.kind === "literal") {
        outputCell.value = cell.content.value;
        if (cell.content.fontRuns?.length)
          addWarning(report, "style-omitted", `${issueLocation}.fontRuns`);
      } else if (cell.content?.kind === "formula") {
        if (isSimulationTableFormula(cell.content.formula.source)) {
          outputCell.value = formulaSnapshotValue(evaluator.getComputedValue({ row, column }));
          addWarning(report, "feature-omitted", issueLocation);
        } else {
          const eligible = isFormulaCacheEligible(sheet.id, row, column);
          const result = eligible
            ? formulaCacheValue(evaluator.getComputedValue({ row, column }))
            : iterativeFormulaCache(sheet.id, row, column);
          outputCell.value = {
            formula: qualifyXlsxStructuredReferences(
              cell.content.formula.source,
              workbook,
              sheet.id,
              { row, column },
            ).slice(1),
            ...(result !== undefined ? { result } : {}),
          };
          if (result === undefined) addWarning(report, "formula-not-calculated", issueLocation);
          const runtime = eligible ? evaluator.getRuntimeValue?.({ row, column }) : undefined;
          const isArrayRuntime = runtime !== undefined && isFormulaArray(runtime);
          const rows = isArrayRuntime ? runtime.rows.length : 1;
          const cols = isArrayRuntime ? (runtime.rows[0]?.length ?? 1) : 1;
          const spillsMultiple = isArrayRuntime && (rows > 1 || cols > 1);
          if (hasDynamicArrayAst(cell.content.formula.source) || spillsMultiple) {
            const endRow = row + rows - 1;
            const endColumn = column + cols - 1;
            outputCell.dynamicArrayRef =
              spillsMultiple && endRow < MAX_SHEET_ROWS && endColumn < MAX_SHEET_COLUMNS
                ? `${cellRef}:${cellAddressLabel(endRow, endColumn)}`
                : cellRef;
          }
        }
      } else if (cell.content?.kind === "error")
        outputCell.value = {
          error: {
            NULL: "#NULL!",
            DIV0: "#DIV/0!",
            VALUE: "#VALUE!",
            REF: "#REF!",
            NAME: "#NAME?",
            NUM: "#NUM!",
            NA: "#N/A",
            SPILL: "#SPILL!",
            CALC: "#CALC!",
            GETTING_DATA: "#GETTING_DATA",
            PARSE: "#PARSE!",
            CYCLE: "#CYCLE!",
          }[cell.content.error.code],
        };
      else if (cell.content?.kind === "image") {
        // Keep a real cell in sheetData. The finalizer attaches its rich value.
        outputCell.value = { error: "#VALUE!" };
        cellImages.push({
          sheetIndex,
          address: cellRef,
          ...imageExporter.registerCellImage(cell.content.image, issueLocation),
        });
      }
      writeStyle(
        outputCell,
        normalizeCellStyleForBinding(cell.style, cell.namedStyle),
        issueLocation,
        report,
      );
      if (cell.note) outputCell.note = { texts: [{ text: cell.note.text }] };
    }
    // The exchange model shares the anchor style across the merge. Apply styles first
    // so every physical cell in the merged area receives its perimeter borders.
    for (const range of sheet.mergedCells) {
      output.mergeCells(
        `${cellAddressLabel(range.start.row, range.start.column)}:${cellAddressLabel(range.end.row, range.end.column)}`,
      );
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
    for (const row of output.data.rows.values()) {
      if (row.height === undefined && !autoFitRows.has(row.number))
        row.height = (getDefaultRowHeight(sheet) * 3) / 4;
    }
  }
  const pkgBuilder = target.xlsx.writePackage();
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
      [...workbook.sheets.values()],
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
