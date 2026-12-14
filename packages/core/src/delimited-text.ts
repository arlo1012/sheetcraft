import {
  FORMULA_ERROR_TOKENS,
  isFormulaError,
  type CellContent,
  type FormulaValue,
} from "./formula/types.js";
import { formatCellNumberValue } from "./number-format.js";
import { MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from "./sheet-limits.js";
import {
  createCellKey,
  createSheet,
  createWorkbook,
  createWorkbookEvaluator,
  setCellContent,
  type CellAddress,
  type Sheet,
  type Workbook,
} from "./workbook.js";

export type DelimitedEncoding =
  | "auto"
  | "utf-8"
  | "utf-8-bom"
  | "gb18030"
  | "gbk"
  | "utf-16le"
  | "utf-16be";

export type ResolvedDelimitedEncoding =
  | "utf-8"
  | "utf-8-bom"
  | "gb18030"
  | "gbk"
  | "utf-16le"
  | "utf-16be";

export type DelimitedExportEncoding = "utf-8-bom" | "utf-8" | "utf-16le";

export type DelimitedDelimiter = "," | "\t" | ";";

export interface DecodeDelimitedBytesResult {
  text: string;
  encoding: ResolvedDelimitedEncoding;
}

export interface ParseDelimitedOptions {
  delimiter?: DelimitedDelimiter;
}

export interface BuildDelimitedSheetOptions {
  sheetName?: string;
  sheetId?: string;
  parseFormulas?: boolean;
  preserveLeadingZeros?: boolean;
  maxRows?: number;
  maxColumns?: number;
}

export interface SerializeDelimitedOptions {
  delimiter?: DelimitedDelimiter;
  valueMode?: "formatted" | "raw";
  lineEnding?: "\r\n" | "\n";
  dateSystem?: "1900" | "1904";
  locale?: string;
}

type TextDecoderLike = {
  decode: (input?: Uint8Array) => string;
};

type TextDecoderConstructorLike = new (
  label?: string,
  options?: { fatal?: boolean },
) => TextDecoderLike;

type TextEncoderLike = {
  encode: (input?: string) => Uint8Array;
};

type TextEncoderConstructorLike = new () => TextEncoderLike;

const DELIMITER_CANDIDATES: readonly DelimitedDelimiter[] = [",", "\t", ";"];
const MAX_SAMPLE_LINES = 20;
const NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const LEADING_ZERO_INTEGER_PATTERN = /^[+-]?0\d+$/;
const BOOLEAN_TRUE_PATTERN = /^true$/i;
const BOOLEAN_FALSE_PATTERN = /^false$/i;

function getTextDecoderConstructor(): TextDecoderConstructorLike {
  const ctor = (
    globalThis as unknown as {
      TextDecoder?: TextDecoderConstructorLike;
    }
  ).TextDecoder;
  if (typeof ctor !== "function") {
    throw new Error("TextDecoder is not available in this runtime.");
  }
  return ctor;
}

function getTextEncoderConstructor(): TextEncoderConstructorLike {
  const ctor = (
    globalThis as unknown as {
      TextEncoder?: TextEncoderConstructorLike;
    }
  ).TextEncoder;
  if (typeof ctor !== "function") {
    throw new Error("TextEncoder is not available in this runtime.");
  }
  return ctor;
}

function hasUtf8Bom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

function hasUtf16LeBom(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe;
}

function hasUtf16BeBom(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff;
}

/** Decodes raw delimited-text bytes, detecting BOMs and UTF-8 vs GB18030 when set to `"auto"`. */
export function decodeDelimitedBytes(
  bytes: Uint8Array,
  encoding: DelimitedEncoding = "auto",
): DecodeDelimitedBytesResult {
  const TextDecoderCtor = getTextDecoderConstructor();

  if (encoding === "auto") {
    if (hasUtf8Bom(bytes)) {
      return {
        text: new TextDecoderCtor("utf-8").decode(bytes.subarray(3)),
        encoding: "utf-8-bom",
      };
    }
    if (hasUtf16LeBom(bytes)) {
      return {
        text: new TextDecoderCtor("utf-16le").decode(bytes.subarray(2)),
        encoding: "utf-16le",
      };
    }
    if (hasUtf16BeBom(bytes)) {
      return {
        text: new TextDecoderCtor("utf-16be").decode(bytes.subarray(2)),
        encoding: "utf-16be",
      };
    }

    try {
      return {
        text: new TextDecoderCtor("utf-8", { fatal: true }).decode(bytes),
        encoding: "utf-8",
      };
    } catch {
      // Fall through to GB18030 detection when bytes are not valid UTF-8.
    }

    try {
      return {
        text: new TextDecoderCtor("gb18030", { fatal: true }).decode(bytes),
        encoding: "gb18030",
      };
    } catch {
      return {
        text: new TextDecoderCtor("utf-8").decode(bytes),
        encoding: "utf-8",
      };
    }
  }

  if (encoding === "utf-8-bom" || encoding === "utf-8") {
    const payload = hasUtf8Bom(bytes) ? bytes.subarray(3) : bytes;
    return {
      text: new TextDecoderCtor("utf-8").decode(payload),
      encoding,
    };
  }

  if (encoding === "utf-16le") {
    const payload = hasUtf16LeBom(bytes) ? bytes.subarray(2) : bytes;
    return {
      text: new TextDecoderCtor("utf-16le").decode(payload),
      encoding: "utf-16le",
    };
  }

  if (encoding === "utf-16be") {
    const payload = hasUtf16BeBom(bytes) ? bytes.subarray(2) : bytes;
    return {
      text: new TextDecoderCtor("utf-16be").decode(payload),
      encoding: "utf-16be",
    };
  }

  if (encoding === "gbk") {
    let decoder: TextDecoderLike;
    try {
      decoder = new TextDecoderCtor("gbk");
    } catch {
      decoder = new TextDecoderCtor("gb18030");
    }
    return {
      text: decoder.decode(bytes),
      encoding: "gbk",
    };
  }

  return {
    text: new TextDecoderCtor("gb18030").decode(bytes),
    encoding: "gb18030",
  };
}

/** Detects `,`, `\t`, or `;` by filename extension hint or RFC 4180 quote-aware line sampling. */
export function detectDelimiter(text: string, filenameHint?: string): DelimitedDelimiter {
  if (filenameHint && /\.(?:tsv|tab)$/i.test(filenameHint.trim())) {
    return "\t";
  }

  const samples: Array<readonly [number, number, number]> = [];
  let commaCount = 0;
  let tabCount = 0;
  let semicolonCount = 0;
  let inQuotes = false;
  let atFieldStart = true;
  let lineHasContent = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (inQuotes) {
      lineHasContent = true;
      if (character === '"') {
        if (text[index + 1] === '"') {
          index += 1;
        } else {
          inQuotes = false;
        }
      }
      continue;
    }

    if (character === '"' && atFieldStart) {
      inQuotes = true;
      atFieldStart = false;
      lineHasContent = true;
      continue;
    }

    if (character === ",") {
      commaCount += 1;
      lineHasContent = true;
      atFieldStart = true;
      continue;
    }

    if (character === "\t") {
      tabCount += 1;
      lineHasContent = true;
      atFieldStart = true;
      continue;
    }

    if (character === ";") {
      semicolonCount += 1;
      lineHasContent = true;
      atFieldStart = true;
      continue;
    }

    if (character === "\r" || character === "\n") {
      if (character === "\r" && text[index + 1] === "\n") {
        index += 1;
      }
      if (lineHasContent) {
        samples.push([commaCount, tabCount, semicolonCount]);
        if (samples.length >= MAX_SAMPLE_LINES) {
          break;
        }
      }
      commaCount = 0;
      tabCount = 0;
      semicolonCount = 0;
      atFieldStart = true;
      lineHasContent = false;
      continue;
    }

    lineHasContent = true;
    atFieldStart = false;
  }

  if (lineHasContent && samples.length < MAX_SAMPLE_LINES) {
    samples.push([commaCount, tabCount, semicolonCount]);
  }

  if (samples.length === 0) {
    return ",";
  }

  let bestDelimiter: DelimitedDelimiter = ",";
  let bestScore = 0;

  for (let candidateIndex = 0; candidateIndex < DELIMITER_CANDIDATES.length; candidateIndex += 1) {
    const candidate = DELIMITER_CANDIDATES[candidateIndex]!;
    let totalCount = 0;
    let nonZeroLines = 0;

    for (const sample of samples) {
      const count = sample[candidateIndex]!;
      totalCount += count;
      if (count > 0) {
        nonZeroLines += 1;
      }
    }

    if (totalCount === 0) {
      continue;
    }

    const lineCount = samples.length;
    const mean = totalCount / lineCount;
    let squaredDiffSum = 0;
    for (const sample of samples) {
      const diff = sample[candidateIndex]! - mean;
      squaredDiffSum += diff * diff;
    }
    const cv = Math.sqrt(squaredDiffSum / lineCount) / mean;
    const consistency = 1 / (1 + cv);
    const coverage = nonZeroLines / lineCount;
    const score = coverage * consistency * (1 + Math.log1p(mean));

    if (score > bestScore) {
      bestScore = score;
      bestDelimiter = candidate;
    }
  }

  return bestDelimiter;
}

/** Parses RFC 4180 delimited text into a matrix of raw field strings. */
export function parseDelimitedText(text: string, options?: ParseDelimitedOptions): string[][] {
  if (text === "") {
    return [];
  }

  const delimiter = options?.delimiter ?? ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let hasFieldContent = false;
  let endedWithRowSeparator = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    endedWithRowSeparator = false;

    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"' && !hasFieldContent) {
      inQuotes = true;
      hasFieldContent = true;
      continue;
    }

    if (character === delimiter) {
      row.push(field);
      field = "";
      hasFieldContent = false;
      continue;
    }

    if (character === "\r" || character === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      hasFieldContent = false;
      endedWithRowSeparator = true;
      if (character === "\r" && text[index + 1] === "\n") {
        index += 1;
      }
      continue;
    }

    field += character;
    hasFieldContent = true;
  }

  if (!endedWithRowSeparator || row.length > 0 || hasFieldContent) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function exceedsSpreadsheetPrecision(value: string): boolean {
  const significantDigits = value
    .replace(/^[+-]/, "")
    .replace(/e.*$/i, "")
    .replace(".", "")
    .replace(/^0+/, "");
  return significantDigits.length > 15;
}

/** Converts a delimited string field into sparse `CellContent` without stripping leading `'`. */
export function parseDelimitedCellValue(
  raw: string,
  options?: Pick<BuildDelimitedSheetOptions, "parseFormulas" | "preserveLeadingZeros">,
): CellContent | null {
  if (raw === "") {
    return null;
  }

  if (raw.startsWith("=")) {
    return options?.parseFormulas === true
      ? { kind: "formula", formula: { source: raw } }
      : { kind: "literal", value: raw };
  }

  const trimmed = raw.trim();
  if (trimmed === "") {
    return { kind: "literal", value: raw };
  }

  if (BOOLEAN_TRUE_PATTERN.test(trimmed)) {
    return { kind: "literal", value: true };
  }
  if (BOOLEAN_FALSE_PATTERN.test(trimmed)) {
    return { kind: "literal", value: false };
  }

  if (options?.preserveLeadingZeros !== false && LEADING_ZERO_INTEGER_PATTERN.test(trimmed)) {
    return { kind: "literal", value: raw };
  }

  if (NUMBER_PATTERN.test(trimmed) && !exceedsSpreadsheetPrecision(trimmed)) {
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) {
      return { kind: "literal", value: parsed === 0 ? 0 : parsed };
    }
  }

  return { kind: "literal", value: raw };
}

/** Builds a sparse `Sheet` from parsed delimited rows, enforcing row and column limits. */
export function buildSheetFromDelimitedRows(
  rows: readonly (readonly string[])[],
  options?: BuildDelimitedSheetOptions,
): Sheet {
  const maxRows = options?.maxRows ?? MAX_SHEET_ROWS;
  const maxColumns = options?.maxColumns ?? MAX_SHEET_COLUMNS;

  if (!Number.isInteger(maxRows) || maxRows < 0 || maxRows > MAX_SHEET_ROWS) {
    throw new RangeError(`maxRows must be an integer between 0 and ${MAX_SHEET_ROWS}.`);
  }
  if (!Number.isInteger(maxColumns) || maxColumns < 0 || maxColumns > MAX_SHEET_COLUMNS) {
    throw new RangeError(`maxColumns must be an integer between 0 and ${MAX_SHEET_COLUMNS}.`);
  }
  if (rows.length > maxRows) {
    throw new RangeError(`Delimited row count ${rows.length} exceeds the maximum of ${maxRows}.`);
  }
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex]!;
    if (row.length > maxColumns) {
      throw new RangeError(
        `Delimited column count ${row.length} in row ${rowIndex + 1} exceeds the maximum of ${maxColumns}.`,
      );
    }
  }

  const sheet = createSheet(options?.sheetName ?? "Sheet1", options?.sheetId ?? "sheet-1");
  const parseOptions = {
    parseFormulas: options?.parseFormulas,
    preserveLeadingZeros: options?.preserveLeadingZeros,
  };

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex]!;
    for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
      const content = parseDelimitedCellValue(row[columnIndex]!, parseOptions);
      if (content !== null) {
        setCellContent(sheet, { row: rowIndex, column: columnIndex }, content);
      }
    }
  }

  return sheet;
}

/** Builds a single-sheet `Workbook` populated from parsed delimited rows. */
export function createWorkbookFromDelimitedRows(
  rows: readonly (readonly string[])[],
  options?: BuildDelimitedSheetOptions & { workbookId?: string },
): Workbook {
  const sheet = buildSheetFromDelimitedRows(rows, options);
  const workbook = createWorkbook({
    id: options?.workbookId ?? "workbook-1",
    sheetId: sheet.id,
    sheetName: sheet.name,
  });
  workbook.sheets.set(sheet.id, sheet);
  return workbook;
}

function parseCellKey(key: string): CellAddress {
  const separator = key.indexOf(":");
  return {
    row: Number(key.slice(0, separator)),
    column: Number(key.slice(separator + 1)),
  };
}

function escapeDelimitedField(field: string, delimiter: DelimitedDelimiter): string {
  if (
    field.includes(delimiter) ||
    field.includes('"') ||
    field.includes("\r") ||
    field.includes("\n")
  ) {
    return `"${field.replaceAll('"', '""')}"`;
  }
  return field;
}

function formatDelimitedCellValue(
  value: FormulaValue,
  cell: ReturnType<Sheet["cells"]["get"]>,
  valueMode: "formatted" | "raw",
  dateSystem: "1900" | "1904",
  locale: string | undefined,
): string {
  if (value === null) {
    return "";
  }
  if (isFormulaError(value)) {
    return FORMULA_ERROR_TOKENS[value.code];
  }
  if (typeof value === "boolean") {
    return value ? "TRUE" : "FALSE";
  }
  if (valueMode === "raw") {
    return typeof value === "number" ? String(value) : value;
  }
  if (typeof value === "string" && !cell?.style?.numberFormat) {
    return value;
  }
  return formatCellNumberValue(value, cell?.style?.numberFormat, {
    dateSystem,
    ...(locale !== undefined ? { locale } : {}),
  }).text;
}

/** Evaluates and serializes a worksheet's sparse non-empty cells and spills to RFC 4180 delimited text. */
export function serializeSheetToDelimitedText(
  workbook: Workbook,
  sheetId: string,
  options?: SerializeDelimitedOptions,
): string {
  const sheet = workbook.sheets.get(sheetId);
  if (!sheet) {
    throw new Error(`Sheet ${sheetId} does not exist.`);
  }

  const delimiter = options?.delimiter ?? ",";
  const valueMode = options?.valueMode ?? "formatted";
  const lineEnding = options?.lineEnding ?? "\r\n";
  const dateSystem = options?.dateSystem ?? workbook.dateSystem;
  const locale = options?.locale;

  const evaluator = createWorkbookEvaluator(workbook, sheetId);

  let maxRow = -1;
  let maxColumn = -1;

  for (const [key, cell] of sheet.cells) {
    const content = cell.content;
    if (!content || content.kind === "image") {
      continue;
    }
    if (content.kind === "literal" && content.value === "") {
      continue;
    }
    const address = parseCellKey(key);
    if (content.kind === "formula") {
      evaluator.getComputedValue(address);
    }
    if (address.row > maxRow) {
      maxRow = address.row;
    }
    if (address.column > maxColumn) {
      maxColumn = address.column;
    }
  }

  const spillValues = new Map<string, FormulaValue>();
  for (const projection of evaluator.getSpillProjections?.() ?? []) {
    const key = createCellKey(projection.address);
    spillValues.set(key, projection.value);
    if (projection.address.row > maxRow) {
      maxRow = projection.address.row;
    }
    if (projection.address.column > maxColumn) {
      maxColumn = projection.address.column;
    }
  }

  if (maxRow < 0 || maxColumn < 0) {
    return "";
  }

  const serializedRows: string[] = [];
  for (let row = 0; row <= maxRow; row += 1) {
    const fields: string[] = [];
    for (let column = 0; column <= maxColumn; column += 1) {
      const address = { row, column };
      const key = createCellKey(address);
      const cell = sheet.cells.get(key);
      const content = cell?.content;

      if (content?.kind === "image") {
        fields.push("");
        continue;
      }

      let value: FormulaValue;
      if (content) {
        value =
          content.kind === "literal"
            ? content.value
            : content.kind === "error"
              ? content.error
              : evaluator.getComputedValue(address);
      } else if (spillValues.has(key)) {
        value = spillValues.get(key) ?? null;
      } else {
        fields.push("");
        continue;
      }

      const formatted = formatDelimitedCellValue(value, cell, valueMode, dateSystem, locale);
      fields.push(escapeDelimitedField(formatted, delimiter));
    }
    serializedRows.push(fields.join(delimiter));
  }

  return serializedRows.join(lineEnding);
}

/** Encodes delimited text into bytes with the requested export encoding and BOM. */
export function encodeDelimitedBytes(
  text: string,
  encoding: DelimitedExportEncoding = "utf-8-bom",
): Uint8Array {
  if (encoding === "utf-16le") {
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes[0] = 0xff;
    bytes[1] = 0xfe;
    for (let index = 0; index < text.length; index += 1) {
      const codeUnit = text.charCodeAt(index);
      const offset = 2 + index * 2;
      bytes[offset] = codeUnit & 0xff;
      bytes[offset + 1] = codeUnit >>> 8;
    }
    return bytes;
  }

  const TextEncoderCtor = getTextEncoderConstructor();
  const utf8Bytes = new TextEncoderCtor().encode(text);
  if (encoding === "utf-8") {
    return utf8Bytes;
  }

  const bomBytes = new Uint8Array(3 + utf8Bytes.length);
  bomBytes[0] = 0xef;
  bomBytes[1] = 0xbb;
  bomBytes[2] = 0xbf;
  bomBytes.set(utf8Bytes, 3);
  return bomBytes;
}
