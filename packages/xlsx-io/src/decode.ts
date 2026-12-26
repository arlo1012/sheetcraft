import type { SheetDrawing } from "@sheetcraft/core/sheet-drawings";
import {
  createFormulaError,
  datePartsToExcelSerial,
  formulaErrorCodeFromToken,
  type CellContent,
} from "@sheetcraft/core/formula";
import type { CellStyle } from "@sheetcraft/core/style";
import {
  normalizeCellTextFontRuns,
  type CellTextFontRun,
  type CellTextRunStyle,
} from "@sheetcraft/core/text-font-runs";
import {
  createSheet,
  DEFAULT_COLUMN_WIDTH,
  DEFAULT_ROW_HEIGHT,
  MAX_COLUMN_WIDTH,
  MAX_ROW_HEIGHT,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  MIN_COLUMN_WIDTH,
  MIN_ROW_HEIGHT,
  normalizeCellHyperlink,
  normalizeCellNote,
  normalizeWorkbookPerson,
  replaceSheetSparseState,
  setCellThreadedComments,
  type CellHyperlink,
  type CellNamedStyleBinding,
  type CellNote,
  type CellRange,
  type CellThreadedComment,
  type SheetFilter,
  type Workbook,
  type WorkbookPerson,
} from "@sheetcraft/core/workbook";
import type { CellSparkline } from "@sheetcraft/core/sparklines";
import { readProjectedDefaultFontColors } from "./cell-font-defaults.js";
import { parseWpsDispimgFormula } from "./cell-image-reader.js";
import { readXlsxCellNoteVmlBoxes, readXlsxCellNotes } from "./cell-notes.js";
import { readXlsxCellStyles, readXlsxNamedCellStyleBindings } from "./cell-styles.js";
import { collectNativeChartParts, type NativeChartPackage } from "./chart-package-parts.js";
import {
  addWarning,
  cellAddressLabel,
  columnLabel,
  MAX_SPARSE_CELLS,
  parseCellRangeRef,
  rangesIntersect,
  sheetFilterOutsideTables,
} from "./codec-shared.js";
import { readXlsxColumnCharts } from "./column-chart-reader.js";
import { excelColumnWidthToPixels } from "./column-width.js";
import { readXlsxConditionalFormatMetadata } from "./conditional-formatting.js";
import { secondGroupReaders } from "./worksheet-filter-dates.js";
import { readXlsxDataMetadata } from "./data-tools-metadata.js";
import { readDefinedNames } from "./defined-names.js";
import { readXlsxHyperlinks } from "./hyperlinks.js";
import {
  findFormulaSupportLoss,
  formulaSupportLossLocation,
} from "./native/formula-compatibility.js";
import { restoreFilterVisibility } from "./native/filter-visibility.js";
import type { NativeRow } from "./native/model.js";
import { readNativeWorkbook } from "./native/reader.js";
import { OoxmlPackage, type ArchiveEntries } from "./ooxml-package.js";
import { readXlsxPageSetups } from "./page-setup.js";
import { readXlsxPictures } from "./picture-reader.js";
import { readXlsxPivotCharts } from "./pivot-chart-reader.js";
import { readXlsxPivotTables } from "./pivot-tables.js";
import { readXlsxProtection } from "./protection.js";
import { CompatibilityReportBuilder } from "./report.js";
import { readXlsxSparklines } from "./sparklines.js";
import { readStyle } from "./style-mapper.js";
import { validateImportedCalculatedColumns } from "./table-calculated-columns.js";
import { readXlsxTableMetadata, xlsxPivotTableStyleId, xlsxTableStyleId } from "./table-styles.js";
import { readXlsxTextRunStyleLosses } from "./text-run-loss.js";
import { readXlsxTextBoxes } from "./textbox-reader.js";
import { readXlsxThemeStyleBindings } from "./theme-style-bindings.js";
import {
  isThreadedCommentFallbackNote,
  readXlsxPersons,
  readXlsxThreadedComments,
} from "./threaded-comments.js";
import { XlsxCompatibilityError, type XlsxDecodeResult } from "./types.js";
import { readWorkbookCalculationSettings } from "./workbook-calculation.js";
import { readXlsxWorkbookTheme } from "./workbook-theme.js";
import { reportUnknownWorksheetExtensions } from "./worksheet-extensions.js";

function workbookId(): string {
  const runtimeCrypto = (globalThis as unknown as { crypto?: { randomUUID?: () => string } })
    .crypto;
  return `xlsx-${runtimeCrypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
}

function parseAddress(value: string): { row: number; column: number } | null {
  const match = /^([A-Z]+)([1-9]\d*)$/i.exec(value);
  if (!match) return null;
  const column =
    [...(match[1] ?? "").toUpperCase()].reduce(
      (result, character) => result * 26 + character.charCodeAt(0) - 64,
      0,
    ) - 1;
  const row = Number(match[2]) - 1;
  return row >= 0 && row < MAX_SHEET_ROWS && column >= 0 && column < MAX_SHEET_COLUMNS
    ? { row, column }
    : null;
}

/**
 * XLSX has no flag corresponding to Core's merged-cell filter opt-in. A
 * worksheet AutoFilter that intersects a valid imported merge is therefore
 * necessarily using that opt-in when reconstructed at the Core boundary.
 */
function restoreMergedCellFilterSupport(
  filter: SheetFilter | null,
  mergedCells: readonly CellRange[],
): SheetFilter | null {
  if (!filter || !mergedCells.some((range) => rangesIntersect(range, filter.range))) return filter;
  return { ...filter, allowMergedCells: true };
}

function orderedRows(rows: ReadonlyMap<number, NativeRow>): Iterable<NativeRow> {
  let prev = 0;
  let sorted = true;
  for (const row of rows.values()) {
    if (row.number <= prev) {
      sorted = false;
      break;
    }
    prev = row.number;
  }
  return sorted ? rows.values() : [...rows.values()].sort((a, b) => a.number - b.number);
}

function createAxisOffsetLookup(
  sizes: readonly { index: number; size: number }[],
  defaultSize: number,
): (index: number) => number {
  if (!sizes.length) return (index) => index * defaultSize;
  const sorted = [...sizes].sort((a, b) => a.index - b.index);
  const indices: number[] = [];
  const prefixDeltas: number[] = [];
  let runningDelta = 0;
  for (const entry of sorted) {
    runningDelta += entry.size - defaultSize;
    indices.push(entry.index);
    prefixDeltas.push(runningDelta);
  }
  return (index) => {
    let low = 0;
    let high = indices.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (indices[mid]! < index) low = mid + 1;
      else high = mid;
    }
    return index * defaultSize + (low > 0 ? prefixDeltas[low - 1]! : 0);
  };
}

function areThemeColorRefsEqual(
  left: CellTextRunStyle["textColorTheme"],
  right: CellTextRunStyle["textColorTheme"],
): boolean {
  if (left === undefined && right === undefined) return true;
  if (!left || !right) return false;
  return left.slot === right.slot && (left.tint ?? 0) === (right.tint ?? 0);
}

function stripRedundantCellStyleFromFontRuns(
  text: string,
  fontRuns: readonly CellTextFontRun[],
  style: CellStyle | undefined,
  effectiveCellTextColor: string | undefined,
): CellTextFontRun[] | undefined {
  const stripped = fontRuns.map((run) => {
    const next: { start: number; end: number } & {
      -readonly [K in keyof CellTextRunStyle]?: CellTextRunStyle[K];
    } = { ...run };
    if (next.fontFamily === style?.fontFamily && next.fontTheme === style?.fontTheme) {
      delete next.fontFamily;
      delete next.fontTheme;
    } else if (
      next.fontFamily === undefined &&
      next.fontTheme !== undefined &&
      next.fontTheme === style?.fontTheme
    ) {
      delete next.fontTheme;
    }
    if (next.fontSize !== undefined && next.fontSize === style?.fontSize) {
      delete next.fontSize;
    }
    if (next.bold === true && style?.bold === true) {
      delete next.bold;
    }
    if (next.italic === true && style?.italic === true) {
      delete next.italic;
    }
    if (next.strikethrough === true && style?.strikethrough === true) {
      delete next.strikethrough;
    }
    if (
      next.underline !== undefined &&
      next.underline !== false &&
      next.underline === style?.underline
    ) {
      delete next.underline;
    }
    if (
      next.fontScript !== undefined &&
      next.fontScript !== false &&
      next.fontScript === style?.fontScript
    ) {
      delete next.fontScript;
    }
    if (areThemeColorRefsEqual(next.textColorTheme, style?.textColorTheme)) {
      if (next.textColorTheme !== undefined) {
        delete next.textColorTheme;
        if (next.textColor === effectiveCellTextColor) delete next.textColor;
      } else if (next.textColor !== undefined && next.textColor === effectiveCellTextColor) {
        delete next.textColor;
      }
    }
    return next;
  });
  return normalizeCellTextFontRuns(text, stripped);
}

function readContent(
  value: unknown,
  formula: string | undefined,
  formulaResult: unknown,
  dateSystem: "1900" | "1904",
  issueLocation: string,
  report: CompatibilityReportBuilder,
): CellContent | undefined {
  function readFormula(source: string): CellContent {
    const normalized = source.startsWith("=") ? source : `=${source}`;
    const loss = findFormulaSupportLoss(normalized);
    if (loss)
      addWarning(report, "feature-omitted", formulaSupportLossLocation(issueLocation, loss));
    return { kind: "formula", formula: { source: normalized } };
  }
  if (formula !== undefined) {
    const formulaValue = value as Record<string, unknown> | null;
    if (
      (formulaResult !== undefined && formulaResult !== null) ||
      (formulaValue?.result !== undefined && formulaValue.result !== null)
    )
      addWarning(report, "formula-cache-discarded", issueLocation);
    return readFormula(formula);
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    return { kind: "literal", value };
  if (value instanceof Date) {
    addWarning(report, "date-normalized", issueLocation);
    return {
      kind: "literal",
      value: datePartsToExcelSerial(
        {
          year: value.getUTCFullYear(),
          month: value.getUTCMonth() + 1,
          day: value.getUTCDate(),
          hour: value.getUTCHours(),
          minute: value.getUTCMinutes(),
          second: value.getUTCSeconds(),
          millisecond: value.getUTCMilliseconds(),
        },
        dateSystem,
      ),
    };
  }
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.text === "string") {
    const fontRuns = Array.isArray(record.fontRuns)
      ? normalizeCellTextFontRuns(record.text, record.fontRuns)
      : undefined;
    return {
      kind: "literal",
      value: record.text,
      ...(fontRuns?.length ? { fontRuns } : {}),
    };
  }
  if (typeof record.formula === "string") {
    if (record.result !== undefined && record.result !== null)
      addWarning(report, "formula-cache-discarded", issueLocation);
    return readFormula(record.formula);
  }
  if (typeof record.error === "string") {
    const code = formulaErrorCodeFromToken(record.error);
    return code ? { kind: "error", error: createFormulaError(code) } : undefined;
  }
  addWarning(report, "cell-value-omitted", issueLocation);
  return undefined;
}

function collectReferencedImageAssetIds(workbook: Workbook): Set<string> {
  const ids = new Set<string>();
  for (const sheet of workbook.sheets.values()) {
    if (sheet.pageDecoration?.backgroundAssetId) ids.add(sheet.pageDecoration.backgroundAssetId);
    for (const image of sheet.floatingImages) {
      if ("assetId" in image) ids.add(image.assetId);
    }
    for (const cell of sheet.cells.values()) {
      if (cell.content?.kind === "image") ids.add(cell.content.image.assetId);
    }
  }
  return ids;
}

export async function decodeWithNativeXlsx(
  source: Uint8Array | ArchiveEntries,
  preflight?: {
    nativeCharts?: NativeChartPackage;
    decodedTexts?: ReadonlyMap<string, string>;
  },
): Promise<XlsxDecodeResult> {
  const report = new CompatibilityReportBuilder();
  const pkg =
    source instanceof Uint8Array
      ? OoxmlPackage.fromValidatedBytes(source)
      : OoxmlPackage.fromValidatedEntries(source, preflight?.decodedTexts);
  const rawConditionalFormats = readXlsxConditionalFormatMetadata(pkg, report);
  const textRunStyleLosses = readXlsxTextRunStyleLosses(pkg);
  const cellStyles = readXlsxCellStyles(pkg.stylesBytes, pkg.themeBytes);
  const namedStyleBindings = readXlsxNamedCellStyleBindings(pkg.stylesBytes);
  const themeStyleBindings = readXlsxThemeStyleBindings(pkg.stylesBytes);
  const projectedDefaultFontColors = readProjectedDefaultFontColors(pkg);
  const rawHyperlinks = readXlsxHyperlinks(pkg, (sheetIndex, reference) =>
    addWarning(report, "feature-omitted", `worksheet${sheetIndex + 1}.hyperlink:${reference}`),
  );
  const rawNotes = readXlsxCellNotes(pkg, (sheetIndex, reference) =>
    addWarning(report, "feature-omitted", `worksheet${sheetIndex + 1}.note:${reference}`),
  );
  const rawNoteBoxes = readXlsxCellNoteVmlBoxes(pkg);
  const rawPersons = readXlsxPersons(pkg);
  const rawThreadedComments = readXlsxThreadedComments(pkg, (sheetIndex, reference) =>
    addWarning(
      report,
      "feature-omitted",
      `worksheet${sheetIndex + 1}.threadedComment:${reference}`,
    ),
  );
  const personsById = new Map<string, WorkbookPerson>(
    rawPersons.map((person) => [person.id, person]),
  );
  const protection = readXlsxProtection(pkg, report);
  if (report.hasBlocks())
    throw new XlsxCompatibilityError(
      "The XLSX workbook contains unsupported protected or incompatible content.",
      report.build(),
    );
  const nativeData = readNativeWorkbook(pkg);
  if (nativeData.sheets.length === 0) throw new Error("The workbook contains no worksheets.");
  reportUnknownWorksheetExtensions(
    pkg,
    nativeData.sheets.map(({ name }) => name),
    report,
  );
  const rawSparklines = readXlsxSparklines(
    pkg,
    nativeData.sheets.map((sheet) => sheet.name),
    (index, reference) =>
      addWarning(report, "feature-omitted", `worksheet${index + 1}.sparkline:${reference}`),
  );
  const pageSetups = readXlsxPageSetups(
    pkg,
    nativeData.sheets.map((sheet) => ({ name: sheet.name })),
    report,
  );
  const dateSystem = nativeData.properties.date1904 ? "1904" : "1900";
  const secondReaders = secondGroupReaders(nativeData.sheets);
  const rawDataMetadata = readXlsxDataMetadata(pkg, dateSystem, secondReaders);
  const rawTables = readXlsxTableMetadata(pkg, report, dateSystem, secondReaders);
  const calculation = readWorkbookCalculationSettings(pkg);
  const theme = readXlsxWorkbookTheme(pkg.themeBytes, () =>
    report.add("style-omitted", "warning", "xl/theme/theme1.xml.chartFontSlots"),
  );
  const nativeCharts =
    preflight?.nativeCharts ??
    (await collectNativeChartParts(
      pkg.entries,
      async (part) => pkg.getBytes(part),
      undefined,
      pkg.decodedTexts,
    ));
  let importedCells = 0;
  const sheets = nativeData.sheets.map((sourceSheet, sheetIndex) => {
    const sheet = createSheet(
      sourceSheet.name || `Sheet${sheetIndex + 1}`,
      `xlsx-sheet-${sheetIndex + 1}`,
    );
    for (const reference of textRunStyleLosses[sheetIndex] ?? [])
      addWarning(report, "style-omitted", `${sheet.name}!${reference}.fontRuns`);
    const cells: Array<{
      address: { row: number; column: number };
      content?: CellContent;
      style?: CellStyle;
      hyperlink?: CellHyperlink;
      namedStyle?: CellNamedStyleBinding;
      note?: CellNote;
      sparkline?: CellSparkline;
    }> = [];
    const rowHeights: Array<{ index: number; size: number }> = [];
    const columnWidths: Array<{ index: number; size: number }> = [];
    const rowStyles: Array<{ index: number; style: CellStyle }> = [];
    const columnStyles: Array<{ index: number; style: CellStyle }> = [];
    const hiddenRows: number[] = [];
    const hiddenColumns: number[] = [];
    const importedCellAddresses = new Set<string>();
    const metadata = rawDataMetadata[sheetIndex];
    const derivedFilterRows = new Set([
      ...(metadata?.filterHiddenRows ?? []),
      ...(metadata?.colorSetHiddenRows ?? []),
    ]);
    const manualRows = new Set(metadata?.manualHiddenRows ?? []);
    const conditionalFormats = rawConditionalFormats[sheetIndex]?.rules ?? [];
    const tables = rawTables.sheets[sheetIndex] ?? [];
    const sourceDefaultColumnWidth = sourceSheet.properties.defaultColWidth;
    const defaultColumnWidth =
      typeof sourceDefaultColumnWidth === "number" && Number.isFinite(sourceDefaultColumnWidth)
        ? Math.max(
            MIN_COLUMN_WIDTH,
            Math.min(MAX_COLUMN_WIDTH, excelColumnWidthToPixels(sourceDefaultColumnWidth)),
          )
        : DEFAULT_COLUMN_WIDTH;
    const sourceDefaultRowHeight = sourceSheet.properties.defaultRowHeight;
    const sourceDefaultRowPixels =
      typeof sourceDefaultRowHeight === "number" && Number.isFinite(sourceDefaultRowHeight)
        ? (sourceDefaultRowHeight * 4) / 3
        : DEFAULT_ROW_HEIGHT;
    const roundedDefaultRowHeight = Math.round(sourceDefaultRowPixels);
    const defaultRowHeight = Math.max(
      MIN_ROW_HEIGHT,
      Math.min(MAX_ROW_HEIGHT, roundedDefaultRowHeight),
    );
    if (!Number.isInteger(sourceDefaultRowPixels) || defaultRowHeight !== roundedDefaultRowHeight)
      addWarning(report, "dimension-approximated", `${sourceSheet.name}.defaultRowHeight`);

    const sheetHyperlinks = rawHyperlinks[sheetIndex];
    const sheetNotes = rawNotes[sheetIndex];
    const sheetThreadedComments = rawThreadedComments[sheetIndex];
    const pendingThreadedComments: Array<{
      address: { row: number; column: number };
      comments: CellThreadedComment[];
    }> = [];

    for (const row of orderedRows(sourceSheet.rows)) {
      const rowNumber = row.number;
      if (typeof rowNumber !== "number" || !Number.isInteger(rowNumber) || rowNumber < 1) continue;
      const rowIndex = rowNumber - 1;
      if (
        row.hidden === true &&
        (manualRows.has(rowIndex) ||
          (!derivedFilterRows.has(rowIndex) &&
            !metadata?.outlineGroups.some(
              (group) =>
                group.axis === "row" &&
                group.collapsed &&
                group.start <= rowIndex &&
                group.end >= rowIndex,
            )))
      )
        hiddenRows.push(rowIndex);
      if (typeof row.height === "number") {
        const coreHeight = (row.height * 4) / 3;
        const roundedHeight = Math.round(coreHeight);
        const size = Math.max(MIN_ROW_HEIGHT, Math.min(MAX_ROW_HEIGHT, roundedHeight));
        if (size !== defaultRowHeight) rowHeights.push({ index: rowIndex, size });
        if (!Number.isInteger(coreHeight) || size !== roundedHeight)
          addWarning(report, "dimension-approximated", `${sourceSheet.name}!${rowNumber}`);
      }
      if (row.style && rowIndex >= 0 && rowIndex < MAX_SHEET_ROWS) {
        let rowDecodedStyle = readStyle(
          row.style,
          row.numFmt,
          `${sourceSheet.name}!row:${rowNumber}`,
          report,
        );
        const rowThemeStyle = themeStyleBindings.get(row.styleId ?? -1);
        if (rowThemeStyle) rowDecodedStyle = { ...rowDecodedStyle, ...rowThemeStyle };
        if (rowDecodedStyle && projectedDefaultFontColors.has(row.styleId ?? 0)) {
          delete rowDecodedStyle.textColor;
          delete rowDecodedStyle.textColorTheme;
        }
        if (rowDecodedStyle && Object.keys(rowDecodedStyle).length > 0) {
          rowStyles.push({ index: rowIndex, style: rowDecodedStyle });
        }
      }
      for (const [columnNumber, cell] of row.cells) {
        const columnIndex = columnNumber - 1;
        if (
          rowIndex < 0 ||
          rowIndex >= MAX_SHEET_ROWS ||
          columnIndex < 0 ||
          columnIndex >= MAX_SHEET_COLUMNS
        ) {
          addWarning(report, "feature-omitted", `${sourceSheet.name}!${cell.address}`);
          continue;
        }
        const cellAddress = { row: rowIndex, column: columnIndex };
        const upperAddress = cell.address.toUpperCase();
        const issueLocation = `${sourceSheet.name}!${upperAddress}`;
        if (cell.omittedFormula)
          addWarning(
            report,
            "formula-definition-omitted",
            `${issueLocation}.formula.${cell.omittedFormula}`,
          );
        let content: CellContent | undefined;
        if (cell.valueMetadataIndex !== undefined) {
          const entry = nativeCharts.cellImages.byValueMetadataIndex.get(cell.valueMetadataIndex);
          if (entry) {
            content = {
              kind: "image",
              image: { assetId: entry.assetId, altText: entry.altText },
            };
          }
        }
        if (!content) {
          const dispimg = parseWpsDispimgFormula(cell.formula);
          const entry = dispimg ? nativeCharts.cellImages.byDispimgId.get(dispimg.id) : undefined;
          if (entry) {
            content = {
              kind: "image",
              image: { assetId: entry.assetId, altText: entry.altText },
            };
          } else {
            content = readContent(
              cell.value,
              cell.formula,
              cell.result,
              dateSystem,
              issueLocation,
              report,
            );
          }
        }
        let style = readStyle(cell.style, cell.numFmt, issueLocation, report);
        const rawStyleId = cell.styleId;
        const themeStyle = themeStyleBindings.get(rawStyleId ?? -1);
        if (themeStyle) style = { ...style, ...themeStyle };
        const effectiveCellTextColor = style?.textColor;
        if (style && projectedDefaultFontColors.has(rawStyleId ?? 0)) {
          delete style.textColor;
          delete style.textColorTheme;
        }
        if (
          content?.kind === "literal" &&
          typeof content.value === "string" &&
          content.fontRuns?.length
        ) {
          const strippedRuns = stripRedundantCellStyleFromFontRuns(
            content.value,
            content.fontRuns,
            style,
            effectiveCellTextColor,
          );
          content = {
            kind: "literal",
            value: content.value,
            ...(strippedRuns?.length ? { fontRuns: strippedRuns } : {}),
          };
        }
        const rawHyperlink = sheetHyperlinks?.get(upperAddress);
        let hyperlink: CellHyperlink | undefined;
        if (rawHyperlink) {
          try {
            hyperlink = normalizeCellHyperlink(rawHyperlink);
          } catch {
            addWarning(report, "feature-omitted", `${issueLocation}.hyperlink`);
          }
        }
        const namedStyle = namedStyleBindings.get(rawStyleId ?? -1);
        const threadedComments = sheetThreadedComments?.get(upperAddress);
        const rawNote = sheetNotes?.get(upperAddress);
        const note =
          rawNote && threadedComments?.length && isThreadedCommentFallbackNote(rawNote)
            ? undefined
            : rawNote;
        if (content || style || hyperlink || note) {
          importedCells += 1;
          if (importedCells > MAX_SPARSE_CELLS) {
            report.add("archive-limit", "block", issueLocation);
            throw new XlsxCompatibilityError(
              "The workbook exceeds the XLSX v1 cell limit.",
              report.build(),
            );
          }
          cells.push({
            address: cellAddress,
            ...(content ? { content } : {}),
            ...(style ? { style } : {}),
            ...(hyperlink ? { hyperlink } : {}),
            ...(namedStyle ? { namedStyle } : {}),
            ...(note ? { note } : {}),
          });
          importedCellAddresses.add(upperAddress);
        }
        if (threadedComments?.length) {
          if (!importedCellAddresses.has(upperAddress)) {
            importedCells += 1;
            if (importedCells > MAX_SPARSE_CELLS) {
              report.add("archive-limit", "block", issueLocation);
              throw new XlsxCompatibilityError(
                "The workbook exceeds the XLSX v1 cell limit.",
                report.build(),
              );
            }
            importedCellAddresses.add(upperAddress);
          }
          pendingThreadedComments.push({ address: cellAddress, comments: threadedComments });
        }
      }
    }
    for (const [reference, rawNote] of sheetNotes ?? []) {
      if (importedCellAddresses.has(reference)) continue;
      if (sheetThreadedComments?.has(reference) && isThreadedCommentFallbackNote(rawNote)) {
        continue;
      }
      const cellAddress = parseAddress(reference);
      if (!cellAddress) {
        addWarning(report, "feature-omitted", `${sourceSheet.name}!${reference}`);
        continue;
      }
      importedCells += 1;
      if (importedCells > MAX_SPARSE_CELLS) {
        report.add("archive-limit", "block", `${sourceSheet.name}!${reference}`);
        throw new XlsxCompatibilityError(
          "The workbook exceeds the XLSX v1 cell limit.",
          report.build(),
        );
      }
      cells.push({ address: cellAddress, note: rawNote });
      importedCellAddresses.add(reference);
    }
    for (const [reference, threadedComments] of sheetThreadedComments ?? []) {
      if (importedCellAddresses.has(reference)) continue;
      const cellAddress = parseAddress(reference);
      if (!cellAddress) {
        addWarning(report, "feature-omitted", `${sourceSheet.name}!${reference}`);
        continue;
      }
      importedCells += 1;
      if (importedCells > MAX_SPARSE_CELLS) {
        report.add("archive-limit", "block", `${sourceSheet.name}!${reference}`);
        throw new XlsxCompatibilityError(
          "The workbook exceeds the XLSX v1 cell limit.",
          report.build(),
        );
      }
      pendingThreadedComments.push({ address: cellAddress, comments: threadedComments });
      importedCellAddresses.add(reference);
    }
    const cellsByKey = new Map(
      cells.map((cell) => [`${cell.address.row}:${cell.address.column}`, cell]),
    );
    for (const [reference, sparkline] of rawSparklines[sheetIndex] ?? []) {
      const address = parseAddress(reference);
      if (!address) continue;
      const existing = cellsByKey.get(`${address.row}:${address.column}`);
      if (existing) existing.sparkline = sparkline;
      else {
        importedCells++;
        if (importedCells > MAX_SPARSE_CELLS) {
          report.add("archive-limit", "block", `${sourceSheet.name}!${reference}`);
          throw new XlsxCompatibilityError(
            "The workbook exceeds the XLSX cell limit.",
            report.build(),
          );
        }
        cells.push({ address, sparkline });
      }
    }
    for (const column of [...sourceSheet.columns.values()].sort((a, b) => a.number - b.number)) {
      const index = column.number;
      const width = column.width;
      if (typeof index !== "number" || !Number.isInteger(index) || index < 1) continue;
      const columnIndex = index;
      if (
        column.hidden === true &&
        !metadata?.outlineGroups.some(
          (group) =>
            group.axis === "column" &&
            group.collapsed &&
            group.start <= columnIndex - 1 &&
            group.end >= columnIndex - 1,
        )
      )
        hiddenColumns.push(columnIndex - 1);
      if (column.style && columnIndex - 1 >= 0 && columnIndex - 1 < MAX_SHEET_COLUMNS) {
        let colDecodedStyle = readStyle(
          column.style,
          column.numFmt,
          `${sourceSheet.name}!col:${columnIndex}`,
          report,
        );
        const colThemeStyle = themeStyleBindings.get(column.styleId ?? -1);
        if (colThemeStyle) colDecodedStyle = { ...colDecodedStyle, ...colThemeStyle };
        if (colDecodedStyle && projectedDefaultFontColors.has(column.styleId ?? 0)) {
          delete colDecodedStyle.textColor;
          delete colDecodedStyle.textColorTheme;
        }
        if (colDecodedStyle && Object.keys(colDecodedStyle).length > 0) {
          columnStyles.push({ index: columnIndex - 1, style: colDecodedStyle });
        }
      }
      if (width === undefined) continue;
      const pixels = excelColumnWidthToPixels(width);
      const size = Math.max(MIN_COLUMN_WIDTH, Math.min(MAX_COLUMN_WIDTH, pixels));
      if (size !== defaultColumnWidth) columnWidths.push({ index: columnIndex - 1, size });
      addWarning(
        report,
        "dimension-approximated",
        `${sourceSheet.name}!${columnLabel(columnIndex - 1)}`,
      );
    }
    const sheetNoteBoxes = rawNoteBoxes[sheetIndex];
    if (sheetNoteBoxes?.size) {
      const columnOffsetBefore = createAxisOffsetLookup(columnWidths, defaultColumnWidth);
      const rowOffsetBefore = createAxisOffsetLookup(rowHeights, defaultRowHeight);
      for (const cell of cells) {
        if (!cell.note) continue;
        const reference = cellAddressLabel(cell.address.row, cell.address.column);
        const geometry = sheetNoteBoxes.get(reference);
        // The native OOXML writer synthesizes this fixed default VML rectangle
        // for notes without an explicit product box. Keep `box` absent so
        // ordinary notes roundtrip without acquiring a misleading geometry contract.
        if (
          !geometry ||
          (Math.abs(geometry.left - 140.4) < 0.01 &&
            Math.abs(geometry.top - 14) < 0.01 &&
            Math.abs(geometry.width - 130.4) < 0.01 &&
            Math.abs(geometry.height - 78.8) < 0.01)
        )
          continue;
        try {
          cell.note = normalizeCellNote({
            ...cell.note,
            box: {
              offsetX: geometry.left - columnOffsetBefore(cell.address.column + 1),
              offsetY: geometry.top - rowOffsetBefore(cell.address.row),
              width: geometry.width,
              height: geometry.height,
            },
          });
        } catch {
          addWarning(report, "feature-omitted", `${sourceSheet.name}!${reference}.note.box`);
        }
      }
    }
    const view = (sourceSheet.views ?? []).find((candidate) => candidate.state === "frozen");
    const freezePanes = {
      rows: Number.isInteger(view?.ySplit) ? Number(view?.ySplit) : 0,
      columns: Number.isInteger(view?.xSplit) ? Number(view?.xSplit) : 0,
    };
    const mergedCells = sourceSheet.merges.flatMap((value) => {
      const range = parseCellRangeRef(value);
      if (!range) {
        addWarning(report, "feature-omitted", `${sourceSheet.name}!${value}`);
        return [];
      }
      if (
        (range.start.row < freezePanes.rows && range.end.row >= freezePanes.rows) ||
        (range.start.column < freezePanes.columns && range.end.column >= freezePanes.columns)
      ) {
        addWarning(report, "feature-omitted", `${sourceSheet.name}!${value}`);
        return [];
      }
      return [range];
    });
    if (metadata?.unsupportedFilters) addWarning(report, "filter-omitted", sourceSheet.name);
    if (metadata?.unsupportedValidations)
      addWarning(report, "feature-omitted", `${sourceSheet.name}.dataValidations`);
    replaceSheetSparseState(sheet, {
      cells,
      rowHeights,
      columnWidths,
      ...(rowStyles.length ? { rowStyles } : {}),
      ...(columnStyles.length ? { columnStyles } : {}),
      hiddenRows,
      hiddenColumns,
      defaultColumnWidth,
      defaultRowHeight,
      freezePanes,
      filter: restoreMergedCellFilterSupport(
        sheetFilterOutsideTables(
          (metadata?.filter ?? null) as typeof sheet.filter,
          tables,
          report,
          sourceSheet.name,
        ),
        mergedCells,
      ),
      mergedCells,
      dataValidations: (metadata?.dataValidations ?? []).map((validation, index) => ({
        id: `xlsx-validation-${sheetIndex + 1}-${index + 1}`,
        ...validation,
      })),
      outlineGroups: (metadata?.outlineGroups ?? []).map((group, index) => ({
        id: `xlsx-outline-${sheetIndex + 1}-${index + 1}`,
        ...group,
      })),
      conditionalFormats,
      tables,
      protection: protection.sheets[sheetIndex]?.protection,
      ...(pageSetups[sheetIndex] ? { pageSetup: pageSetups[sheetIndex] } : {}),
      floatingImages: [],
    });
    restoreFilterVisibility(sheet, sourceSheet, metadata, report);
    for (const { address, comments } of pendingThreadedComments) {
      setCellThreadedComments(sheet, address, comments);
      for (const comment of comments) {
        if (!personsById.has(comment.personId)) {
          personsById.set(
            comment.personId,
            normalizeWorkbookPerson({ id: comment.personId, displayName: comment.personId }),
          );
        }
        for (const mention of comment.mentions ?? []) {
          if (!personsById.has(mention.mentionpersonId)) {
            personsById.set(
              mention.mentionpersonId,
              normalizeWorkbookPerson({
                id: mention.mentionpersonId,
                displayName: mention.mentionpersonId,
              }),
            );
          }
        }
      }
    }
    sheet.properties.protected = protection.sheets[sheetIndex]?.protected ?? false;
    sheet.properties.hidden = sourceSheet.state === "hidden" || sourceSheet.state === "veryHidden";
    if (sourceSheet.state === "veryHidden")
      addWarning(report, "feature-omitted", `${sourceSheet.name}.veryHidden`);
    if (sourceSheet.properties.tabColor !== undefined) {
      const argb = sourceSheet.properties.tabColor.argb;
      if (typeof argb === "string" && /^ff[0-9a-f]{6}$/i.test(argb))
        sheet.properties.tabColor = `#${argb.slice(2).toUpperCase()}`;
      else addWarning(report, "feature-omitted", `${sourceSheet.name}.tabColor`);
    }
    return sheet;
  });
  const firstVisibleSheetIndex = sheets.findIndex((sheet) => !sheet.properties.hidden);
  if (firstVisibleSheetIndex < 0)
    throw new RangeError("The XLSX workbook must contain a visible worksheet.");
  const activeTab = nativeData.views?.[0]?.activeTab;
  const activeSheetIndex =
    typeof activeTab === "number" &&
    Number.isInteger(activeTab) &&
    activeTab >= 0 &&
    activeTab < sheets.length &&
    !sheets[activeTab]?.properties.hidden
      ? activeTab
      : firstVisibleSheetIndex;
  if (activeTab !== undefined && activeSheetIndex !== activeTab)
    addWarning(report, "feature-omitted", "workbook.activeTab");
  const persons = [...personsById.values()];
  const workbook: Workbook = {
    id: workbookId(),
    structureProtected: protection.structureProtected,
    ...(protection.structurePassword ? { structurePassword: protection.structurePassword } : {}),
    dateSystem,
    calculation,
    theme,
    activeSheetId: sheets[activeSheetIndex]!.id,
    sheets: new Map(sheets.map((sheet) => [sheet.id, sheet])),
    definedNames: readDefinedNames(
      pkg,
      sheets,
      report,
      nativeData.sheets.map(({ autoFilter }) => autoFilter),
    ),
    tableStyles: rawTables.tableStyles,
    pivotTableStyles: rawTables.pivotTableStyles,
    ...(cellStyles.length ? { cellStyles } : {}),
    ...(persons.length ? { persons } : {}),
    ...(xlsxTableStyleId(rawTables.defaultTableStyleName)
      ? {
          defaultTableStyleId: xlsxTableStyleId(rawTables.defaultTableStyleName),
        }
      : {}),
    ...(xlsxPivotTableStyleId(rawTables.defaultPivotTableStyleName)
      ? {
          defaultPivotTableStyleId: xlsxPivotTableStyleId(rawTables.defaultPivotTableStyleName),
        }
      : {}),
  };
  validateImportedCalculatedColumns(workbook, report);
  const pivots = readXlsxPivotTables(pkg, workbook, report);
  const drawingOrder = new Map<SheetDrawing, number>();
  const rememberDrawing = (sourceDrawing: { drawingOrder?: number }, drawing: SheetDrawing) => {
    if (sourceDrawing.drawingOrder !== undefined)
      drawingOrder.set(drawing, sourceDrawing.drawingOrder);
  };
  readXlsxPivotCharts(workbook, nativeCharts.charts, pivots, report, rememberDrawing);
  readXlsxColumnCharts(workbook, nativeCharts.charts, report, rememberDrawing);
  readXlsxPictures(workbook, nativeCharts.pictures, nativeCharts.backgrounds, report);
  readXlsxTextBoxes(workbook, nativeCharts.textBoxes, report, rememberDrawing);
  for (const sheet of workbook.sheets.values())
    sheet.drawings?.sort(
      (a, b) =>
        (drawingOrder.get(a) ?? Number.MAX_SAFE_INTEGER) -
        (drawingOrder.get(b) ?? Number.MAX_SAFE_INTEGER),
    );
  for (const part of nativeCharts.pictureObjectOrderWarnings)
    report.add("feature-omitted", "warning", `${part}.pictureObjectOrder`);
  if (report.hasBlocks())
    throw new XlsxCompatibilityError(
      "The XLSX workbook contains unsupported protected or incompatible content.",
      report.build(),
    );
  const referencedAssetIds = collectReferencedImageAssetIds(workbook);
  const images = nativeCharts.images.filter((image) => referencedAssetIds.has(image.assetId));
  return {
    workbook,
    report: report.build(),
    ...(images.length ? { images } : {}),
  };
}
