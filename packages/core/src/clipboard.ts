import { formatCellAddress, normalizeCellRange } from "./coordinates.js";
import { cloneCellSparkline, type CellSparkline } from "./sparklines.js";
import { getCellSparkline } from "./workbook.js";
import {
  formatComputedValueForDisplay,
  formatCellValueForDisplay,
  parseCellInput,
} from "./input.js";
export {
  clearConditionalFormatRanges,
  copyConditionalFormatRules,
} from "./conditional-formatting-transfer.js";
import { translateFormulaForCopy } from "./formula/references.js";
import {
  createFormulaError,
  isFormulaError,
  type CellContent,
  type FormulaValue,
} from "./formula/types.js";
import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  createSheetEvaluator,
  cloneCellContent,
  cloneCellNote,
  cloneCellThreadedComments,
  getCellContent,
  getCellNote,
  getCellThreadedComments,
  type CellAddress,
  type CellRange,
  type CellThreadedComment,
  type CellValue,
  type Sheet,
  type SheetEvaluator,
} from "./workbook.js";

export type CellValueMatrix = CellValue[][];
export type CellContentMatrix = (CellContent | null)[][];
export type CellSparklineMatrix = (CellSparkline | null)[][];
export type CellNoteMatrix = (import("./workbook.js").CellNote | null)[][];
export type CellThreadedCommentMatrix = (CellThreadedComment[] | null)[][];
export type CellComputedValueMatrix = FormulaValue[][];

export type CellMatrixSize = {
  rowCount: number;
  columnCount: number;
};

export type PastePlan = {
  anchor: CellAddress;
  range: CellRange;
  values: CellValueMatrix;
};

export type PasteSpecialWhat =
  | "all"
  | "formulas"
  | "values"
  | "formats"
  | "notes"
  | "validations"
  | "column-widths"
  | "all-except-borders";

export type PasteSpecialOperation = "none" | "add" | "subtract" | "multiply" | "divide";

export type GridPasteSpecialOptions = Readonly<{
  what: PasteSpecialWhat;
  operation?: PasteSpecialOperation;
  skipBlanks?: boolean;
  transpose?: boolean;
  link?: boolean;
}>;

export function getCellMatrixSize<Value>(values: readonly (readonly Value[])[]): CellMatrixSize {
  const firstRow = values[0];
  if (!firstRow || firstRow.length === 0) {
    throw new RangeError("A cell matrix must contain at least one cell.");
  }

  const columnCount = firstRow.length;
  if (values.some((row) => row.length !== columnCount)) {
    throw new RangeError("A cell matrix must be rectangular.");
  }

  return { rowCount: values.length, columnCount };
}

export function getCellRangeContents(sheet: Sheet, range: CellRange): CellContentMatrix {
  const normalized = normalizeCellRange(range);
  const contents: CellContentMatrix = [];

  for (let row = normalized.start.row; row <= normalized.end.row; row += 1) {
    const rowContents: Array<CellContent | null> = [];
    for (let column = normalized.start.column; column <= normalized.end.column; column += 1) {
      rowContents.push(getCellContent(sheet, { row, column }));
    }
    contents.push(rowContents);
  }

  return contents;
}

/** A cloned sparse-note projection that follows the copied cell rectangle. */
export function getCellRangeNotes(sheet: Sheet, range: CellRange): CellNoteMatrix {
  const normalized = normalizeCellRange(range);
  const notes: CellNoteMatrix = [];
  for (let row = normalized.start.row; row <= normalized.end.row; row += 1) {
    const rowNotes: Array<import("./workbook.js").CellNote | null> = [];
    for (let column = normalized.start.column; column <= normalized.end.column; column += 1) {
      rowNotes.push(cloneCellNote(getCellNote(sheet, { row, column })) ?? null);
    }
    notes.push(rowNotes);
  }
  return notes;
}

/** A cloned sparse threaded-comment projection that follows the copied cell rectangle. */
export function getCellRangeThreadedComments(
  sheet: Sheet,
  range: CellRange,
): CellThreadedCommentMatrix {
  const normalized = normalizeCellRange(range);
  const comments: CellThreadedCommentMatrix = [];
  for (let row = normalized.start.row; row <= normalized.end.row; row += 1) {
    const rowComments: Array<CellThreadedComment[] | null> = [];
    for (let column = normalized.start.column; column <= normalized.end.column; column += 1) {
      rowComments.push(
        cloneCellThreadedComments(getCellThreadedComments(sheet, { row, column })) ?? null,
      );
    }
    comments.push(rowComments);
  }
  return comments;
}

export function getCellRangeSparklines(sheet: Sheet, range: CellRange): CellSparklineMatrix {
  const normalized = normalizeCellRange(range);
  const result: CellSparklineMatrix = [];
  for (let row = normalized.start.row; row <= normalized.end.row; row++) {
    const values: Array<CellSparkline | null> = [];
    for (let column = normalized.start.column; column <= normalized.end.column; column++)
      values.push(cloneCellSparkline(getCellSparkline(sheet, { row, column })) ?? null);
    result.push(values);
  }
  return result;
}

export function getCellRangeComputedValues(
  sheet: Sheet,
  range: CellRange,
  evaluator: SheetEvaluator = createSheetEvaluator(sheet),
): CellComputedValueMatrix {
  const normalized = normalizeCellRange(range);
  const values: CellComputedValueMatrix = [];
  for (let row = normalized.start.row; row <= normalized.end.row; row += 1) {
    const rowValues: FormulaValue[] = [];
    for (let column = normalized.start.column; column <= normalized.end.column; column += 1) {
      rowValues.push(evaluator.getComputedValue({ row, column }));
    }
    values.push(rowValues);
  }
  return values;
}

/** Values-only clipboard projection. Formula errors become their display token text. */
export function getCellRangeValues(
  sheet: Sheet,
  range: CellRange,
  evaluator?: SheetEvaluator,
): CellValueMatrix {
  const normalized = normalizeCellRange(range);
  return getCellRangeComputedValues(sheet, range, evaluator).map((row, rowIndex) =>
    row.map((value, columnIndex) =>
      getCellContent(sheet, {
        row: normalized.start.row + rowIndex,
        column: normalized.start.column + columnIndex,
      })?.kind === "image"
        ? null
        : isFormulaError(value)
          ? formatComputedValueForDisplay(value)
          : value,
    ),
  );
}

export function translateCellContentForCopy(
  content: CellContent | null,
  source: CellAddress,
  destination: CellAddress,
): CellContent | null {
  if (!content) return null;
  if (content.kind !== "formula") return cloneCellContent(content);
  return {
    kind: "formula",
    formula: {
      source: translateFormulaForCopy(content.formula.source, {
        row: destination.row - source.row,
        column: destination.column - source.column,
      }),
    },
  };
}

/**
 * Produces raw contents for a copy paste. Formula references move with every
 * individual source-to-destination cell; callers use the unmodified content
 * matrix for cut/move operations.
 */
export function translateCellContentMatrixForCopy(
  contents: readonly (readonly (CellContent | null)[])[],
  sourceAnchor: CellAddress,
  destinationAnchor: CellAddress,
): CellContentMatrix {
  getCellMatrixSize(contents);
  return contents.map((row, rowOffset) =>
    row.map((content, columnOffset) =>
      translateCellContentForCopy(
        content,
        { row: sourceAnchor.row + rowOffset, column: sourceAnchor.column + columnOffset },
        { row: destinationAnchor.row + rowOffset, column: destinationAnchor.column + columnOffset },
      ),
    ),
  );
}

function encodeTsvField(value: CellValue): string {
  const text = formatCellValueForDisplay(value);
  return /[\t\r\n"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function serializeCellValuesToTsv(values: readonly (readonly CellValue[])[]): string {
  getCellMatrixSize(values);
  return values.map((row) => row.map(encodeTsvField).join("\t")).join("\r\n");
}

function findTsvClosingQuote(text: string, start: number): number {
  for (let index = start + 1; index < text.length; index += 1) {
    if (text[index] !== '"') continue;
    const next = text[index + 1];
    if (next === '"') {
      index += 1;
      continue;
    }
    return next === undefined || next === "\t" || next === "\r" || next === "\n" ? index : -1;
  }
  return -1;
}

/** Parses raw TSV fields. A supplied limit rejects the matrix before padding uneven rows. */
export function parseTsvToCellTexts(text: string): string[][];
export function parseTsvToCellTexts(text: string, maxCells: number): string[][] | null;
export function parseTsvToCellTexts(text: string, maxCells = Infinity): string[][] | null {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let columnCount = 1;
  let endedWithRowSeparator = false;

  function appendField(): boolean {
    row.push(field);
    columnCount = Math.max(columnCount, row.length);
    return (rows.length + 1) * columnCount <= maxCells;
  }

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    endedWithRowSeparator = false;

    // A literal leading quote must leave later tabs and row separators visible.
    if (character === '"' && field === "") {
      const closing = findTsvClosingQuote(text, index);
      if (closing !== -1) {
        field = text.slice(index + 1, closing).replaceAll('""', '"');
        index = closing;
        continue;
      }
    }
    if (character === "\t" || character === "\r" || character === "\n") {
      if (!appendField()) return null;
      field = "";
      if (character === "\t") continue;
      rows.push(row);
      row = [];
      endedWithRowSeparator = true;
      if (character === "\r" && text[index + 1] === "\n") {
        index += 1;
      }
      continue;
    }

    field += character;
  }

  if (!endedWithRowSeparator) {
    if (!appendField()) return null;
    rows.push(row);
  }

  return rows.map((row) => Array.from({ length: columnCount }, (_, column) => row[column] ?? ""));
}

export function parseTsvToCellValues(text: string): CellValueMatrix {
  return parseTsvToCellTexts(text).map((row) => row.map(parseCellInput));
}

function createRangeFromMatrix(anchor: CellAddress, size: CellMatrixSize): CellRange | null {
  const end = {
    row: anchor.row + size.rowCount - 1,
    column: anchor.column + size.columnCount - 1,
  };
  if (
    anchor.row < 0 ||
    anchor.column < 0 ||
    end.row >= MAX_SHEET_ROWS ||
    end.column >= MAX_SHEET_COLUMNS
  ) {
    return null;
  }

  return { start: { ...anchor }, end };
}

export function tileCellMatrix<Value>(
  values: readonly (readonly Value[])[],
  targetSize: CellMatrixSize,
): Value[][] {
  const sourceSize = getCellMatrixSize(values);
  if (
    !Number.isInteger(targetSize.rowCount) ||
    !Number.isInteger(targetSize.columnCount) ||
    targetSize.rowCount <= 0 ||
    targetSize.columnCount <= 0
  ) {
    throw new RangeError("A target cell matrix must contain at least one cell.");
  }
  return Array.from({ length: targetSize.rowCount }, (_, row) =>
    Array.from({ length: targetSize.columnCount }, (_, column) => {
      const sourceRow = values[row % sourceSize.rowCount];
      if (!sourceRow) {
        throw new RangeError("A cell matrix must contain at least one cell.");
      }
      return sourceRow[column % sourceSize.columnCount] as Value;
    }),
  );
}

export function createPastePlan(
  values: readonly (readonly CellValue[])[],
  targetRange: CellRange,
  activeCell: CellAddress,
  options?: { pasteFromActiveCell?: boolean },
): PastePlan | null {
  const sourceSize = getCellMatrixSize(values);
  const normalizedTarget = normalizeCellRange(targetRange);
  const targetSize = {
    rowCount: normalizedTarget.end.row - normalizedTarget.start.row + 1,
    columnCount: normalizedTarget.end.column - normalizedTarget.start.column + 1,
  };
  const targetIsSingleCell = targetSize.rowCount === 1 && targetSize.columnCount === 1;

  if (targetIsSingleCell || options?.pasteFromActiveCell) {
    const range = createRangeFromMatrix(activeCell, sourceSize);
    return range
      ? {
          anchor: { ...activeCell },
          range,
          values: values.map((row) => [...row]),
        }
      : null;
  }

  if (
    targetSize.rowCount % sourceSize.rowCount !== 0 ||
    targetSize.columnCount % sourceSize.columnCount !== 0
  ) {
    return null;
  }

  return {
    anchor: { ...normalizedTarget.start },
    range: normalizedTarget,
    values: tileCellMatrix(values, targetSize),
  };
}

const PASTE_OPERATION_OPERATORS: Record<
  Exclude<PasteSpecialOperation, "none">,
  "+" | "-" | "*" | "/"
> = {
  add: "+",
  subtract: "-",
  multiply: "*",
  divide: "/",
};

function stripFormulaLeadingEquals(source: string): string {
  return (source.startsWith("=") ? source.slice(1) : source).trim();
}

function formatNumericFormulaOperand(value: number): string {
  return value < 0 ? `(${value})` : String(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function formatLinkSheetName(sheetName: string): string {
  return /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(sheetName)
    ? sheetName
    : `'${sheetName.replaceAll("'", "''")}'`;
}

export function transposeMatrix<T>(matrix: readonly (readonly T[])[]): T[][] {
  if (matrix.length === 0) return [];
  const { rowCount, columnCount } = getCellMatrixSize(matrix);
  return Array.from({ length: columnCount }, (_, column) =>
    Array.from({ length: rowCount }, (_, row) => matrix[row]![column] as T),
  );
}

/**
 * Combines a destination cell and a copied source literal/formula under a Paste
 * Special arithmetic operation while preserving non-numeric text cells cleanly.
 */
export function applyPasteSpecialOperation(
  destContent: CellContent | null,
  destEvaluated: FormulaValue,
  sourceLiteralOrFormula: { content: CellContent | null; value: FormulaValue },
  operation: PasteSpecialOperation,
  translatedSourceFormula?: string,
): CellContent | null {
  const srcContent = sourceLiteralOrFormula.content;
  const srcValue = sourceLiteralOrFormula.value;
  const srcFormulaSource =
    translatedSourceFormula ??
    (srcContent?.kind === "formula" ? srcContent.formula.source : undefined);

  if (operation === "none") {
    if (translatedSourceFormula !== undefined) {
      return { kind: "formula", formula: { source: translatedSourceFormula } };
    }
    if (srcContent) return cloneCellContent(srcContent);
    if (srcValue === null) return null;
    if (isFormulaError(srcValue)) return { kind: "error", error: { ...srcValue } };
    return { kind: "literal", value: srcValue };
  }

  if (destContent?.kind === "image" || destContent?.kind === "error") {
    return cloneCellContent(destContent);
  }
  if (destContent?.kind === "literal" && !isFiniteNumber(destContent.value)) {
    return cloneCellContent(destContent);
  }
  if (
    destContent?.kind === "formula" &&
    (typeof destEvaluated === "string" || typeof destEvaluated === "boolean")
  ) {
    return cloneCellContent(destContent);
  }

  const destIsFormula = destContent?.kind === "formula";
  const destNum =
    destContent?.kind === "literal" && isFiniteNumber(destContent.value) ? destContent.value : 0;

  if (srcFormulaSource === undefined) {
    if (srcContent?.kind === "image") {
      return destContent ? cloneCellContent(destContent) : null;
    }
    if (srcContent?.kind === "error") {
      return cloneCellContent(srcContent);
    }
    if (isFormulaError(srcValue)) {
      return { kind: "error", error: { ...srcValue } };
    }
    if (srcContent === null && srcValue === null) {
      if (destContent === null) return null;
      const op = PASTE_OPERATION_OPERATORS[operation];
      if (destIsFormula) {
        return {
          kind: "formula",
          formula: { source: `=(${stripFormulaLeadingEquals(destContent.formula.source)})${op}0` },
        };
      }
      if (operation === "divide") {
        return { kind: "error", error: createFormulaError("DIV0") };
      }
      const computed = operation === "multiply" ? 0 : destNum;
      return { kind: "literal", value: Object.is(computed, -0) ? 0 : computed };
    }

    const literalVal = srcContent?.kind === "literal" ? srcContent.value : srcValue;
    if (!isFiniteNumber(literalVal)) {
      return destContent !== null
        ? cloneCellContent(destContent)
        : srcContent
          ? cloneCellContent(srcContent)
          : literalVal === null
            ? null
            : { kind: "literal", value: literalVal };
    }

    const op = PASTE_OPERATION_OPERATORS[operation];
    if (destIsFormula) {
      return {
        kind: "formula",
        formula: {
          source: `=(${stripFormulaLeadingEquals(destContent.formula.source)})${op}${formatNumericFormulaOperand(literalVal)}`,
        },
      };
    }
    if (operation === "divide" && literalVal === 0) {
      return { kind: "error", error: createFormulaError("DIV0") };
    }
    const computed =
      operation === "add"
        ? destNum + literalVal
        : operation === "subtract"
          ? destNum - literalVal
          : operation === "multiply"
            ? destNum * literalVal
            : destNum / literalVal;
    if (!Number.isFinite(computed)) {
      return { kind: "error", error: createFormulaError("NUM") };
    }
    return { kind: "literal", value: Object.is(computed, -0) ? 0 : computed };
  }

  if (typeof srcValue === "string" || typeof srcValue === "boolean") {
    return destContent !== null
      ? cloneCellContent(destContent)
      : { kind: "formula", formula: { source: srcFormulaSource } };
  }

  const op = PASTE_OPERATION_OPERATORS[operation];
  const srcExpr = `(${stripFormulaLeadingEquals(srcFormulaSource)})`;
  const destExpr = destIsFormula
    ? `(${stripFormulaLeadingEquals(destContent.formula.source)})`
    : formatNumericFormulaOperand(destNum);
  return {
    kind: "formula",
    formula: { source: `=${destExpr}${op}${srcExpr}` },
  };
}

export function buildPasteLinkFormula(
  sourceSheetName: string,
  isCrossSheet: boolean,
  address: CellAddress,
): string {
  const cellRef = formatCellAddress(address);
  return isCrossSheet ? `=${formatLinkSheetName(sourceSheetName)}!${cellRef}` : `=${cellRef}`;
}
