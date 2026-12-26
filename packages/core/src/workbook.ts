import { normalizeCellImage, cloneCellImage, areCellImagesEqual } from "./cell-picture-frame.js";
import {
  normalizePictureProperties,
  arePicturePropertiesEqual,
  type PictureProperties,
} from "./picture-properties.js";
import {
  normalizePictureObject,
  clonePictureObject,
  arePictureObjectsEqual,
  type PictureObject,
} from "./picture-object.js";
import {
  normalizeCellTextFontRuns,
  cloneCellTextFontRuns,
  areCellTextFontRunsEqual,
} from "./text-font-runs.js";
import type { SheetPivotTable } from "./pivot-tables.js";
import { cloneCellSparkline, normalizeCellSparkline, type CellSparkline } from "./sparklines.js";
import {
  areCellThreadedCommentsEqual,
  areWorkbookPersonsEqual,
  cloneCellThreadedComments,
  cloneWorkbookPerson,
  cloneWorkbookPersons,
  normalizeCellThreadedComments,
  normalizeWorkbookPerson,
  normalizeWorkbookPersons,
  type CellThreadedComment,
  type ThreadedCommentMention,
  type WorkbookPerson,
} from "./threaded-comments.js";
export {
  areCellThreadedCommentsEqual,
  areWorkbookPersonsEqual,
  cloneCellThreadedComments,
  cloneWorkbookPerson,
  cloneWorkbookPersons,
  normalizeCellThreadedComments,
  normalizeWorkbookPerson,
  normalizeWorkbookPersons,
  type CellThreadedComment,
  type ThreadedCommentMention,
  type WorkbookPerson,
};
import type { SheetDrawing } from "./sheet-drawings.js";
import type { ProtectionPassword } from "./protection-password.js";
import type { SheetProtection } from "./protection.js";
import {
  createSheetEvaluator,
  createWorkbookEvaluator,
  type SheetEvaluator,
  type WorkbookEvaluatorOptions,
} from "./formula/evaluator.js";
export {
  createSheetEvaluator,
  createWorkbookEvaluator,
  type SheetEvaluator,
  type WorkbookEvaluatorOptions,
};
export {
  cloneSheetFilter,
  cloneSheetFilterCondition,
  cloneSheetTable,
  createSheetSparseState,
  getSheetMetadata,
  normalizePivotTableStyleDefinition,
  normalizeSheetFilter,
  normalizeSheetFilterCondition,
  normalizeSheetSparseState,
  normalizeTableStyleDefinition,
  replaceSheetSparseState,
  setSheetMetadata,
} from "./sheet-metadata.js";
import {
  DEFAULT_WORKBOOK_CALCULATION_SETTINGS,
  type WorkbookCalculationSettings,
} from "./calculation.js";
export {
  DEFAULT_WORKBOOK_CALCULATION_SETTINGS,
  normalizeWorkbookCalculationSettings,
  type WorkbookCalculationSettings,
} from "./calculation.js";
import { normalizeExcelDateSystem, type ExcelDateSystem } from "./formula/date-system.js";
import type { FilterDatePeriod } from "./filter-date-period.js";
export {
  createFilterDatePeriodCondition,
  filterDatePeriodFromBounds,
  FILTER_DATE_PERIODS,
  getFilterDatePeriodBounds,
  isFilterDatePeriod,
  isValidFilterDatePeriod,
  type FilterDatePeriod,
} from "./filter-date-period.js";
import type { TableStyleDefinition } from "./table-styles.js";
import type { PivotTableStyleDefinition } from "./pivot-table-styles.js";
import {
  CELL_STYLE_INCLUDES,
  type CellStyleDefinition,
  type CellStyleInclude,
} from "./cell-styles.js";
import {
  cloneWorkbookTheme,
  DEFAULT_WORKBOOK_THEME,
  type WorkbookTheme,
} from "./workbook-theme.js";
import {
  createFormulaError,
  isFormulaError,
  type CellContent,
  type FormulaErrorCode,
  type FormulaValue,
} from "./formula/types.js";
import type { IdFactory } from "./runtime.js";
import { isSheetAddressInBounds, MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from "./sheet-limits.js";
import {
  areCellStylesEqual,
  cloneCellStyle,
  normalizeCellStyle,
  normalizeDirectCellStyle,
  type CellStyle,
} from "./style.js";
import {
  areImageTransformsEqual,
  cloneImageTransform,
  normalizeImageTransform,
  type ImageTransform,
} from "./image-transform.js";

export type {
  PictureDetailedStyle,
  PictureChoice,
  PictureColor,
  PicturePaint,
  PicturePaintStop,
  PictureLine,
  PictureShadow,
  PictureReflection,
  PictureGlow,
  PictureSoftEdges,
  PictureFormat3d,
  PictureRotation3d,
} from "./picture-detailed-style.js";
import {
  cloneSheetPageSetup,
  DEFAULT_SHEET_PAGE_SETUP,
  type SheetPageSetup,
} from "./page-setup.js";
import type { SheetPageDecoration, WatermarkPreset } from "./page-decoration.js";
import type { SheetConditionalFormatRule } from "./conditional-formatting.js";
export type { SheetConditionalFormatRule } from "./conditional-formatting.js";

export {
  areImageTransformsEqual,
  cloneImageTransform,
  normalizeImageTransform,
  type ImageCrop,
  type ImageTransform,
  type ImageAppearance,
  type ImageThemeEffectSuppression,
  type ImageAnnotation,
  type ImageAnnotationPoint,
  normalizeImageAnnotations,
  normalizeImageAppearance,
} from "./image-transform.js";

export { MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from "./sheet-limits.js";
export const DEFAULT_ROW_HEIGHT = 24;
export const DEFAULT_COLUMN_WIDTH = 96;
export const MIN_ROW_HEIGHT = 16;
export const MAX_ROW_HEIGHT = 512;
export const MIN_COLUMN_WIDTH = 32;
export const MAX_COLUMN_WIDTH = 640;
export const MIN_FLOATING_IMAGE_SIZE = 1;
export const MAX_FLOATING_IMAGE_SIZE = 10_000;

export type CellValue = string | number | boolean | null;

export type CellAddress = {
  row: number;
  column: number;
};

export type CellRange = {
  start: CellAddress;
  end: CellAddress;
};

export type SheetDimensionAxis = "row" | "column";

export type FreezePanes = {
  rows: number;
  columns: number;
};

export type SheetFilterValue =
  | { kind: "blank" }
  | { kind: "boolean"; value: boolean }
  | { kind: "number"; value: number }
  | { kind: "string"; value: string }
  | { kind: "error"; code: FormulaErrorCode };

export type SheetFilterColumn = {
  column: number;
  allowedValues: SheetFilterValue[];
  condition?: SheetFilterCondition;
};
export type SheetFilterValueCondition =
  | {
      kind: "text";
      operator:
        | "contains"
        | "doesNotContain"
        | "beginsWith"
        | "doesNotBeginWith"
        | "endsWith"
        | "doesNotEndWith"
        | "equals"
        | "notEquals"
        | "greaterThan"
        | "greaterThanOrEqual"
        | "lessThan"
        | "lessThanOrEqual"
        | "between"
        | "notBetween";
      value: string;
      value2?: string;
    }
  | {
      kind: "number" | "date";
      operator:
        | "equals"
        | "notEquals"
        | "greaterThan"
        | "greaterThanOrEqual"
        | "lessThan"
        | "lessThanOrEqual"
        | "between"
        | "notBetween";
      value: number;
      value2?: number;
    };
export type SheetFilterCondition =
  | SheetFilterValueCondition
  | {
      kind: "compound";
      operator: "and" | "or";
      conditions: [SheetFilterValueCondition, SheetFilterValueCondition];
      /** Optional relative period for explicit reapplication of the saved date bounds. */
      datePeriod?: FilterDatePeriod;
    }
  | { kind: "color"; target: "fill" | "text"; color: string | null }
  | { kind: "color-set"; target: "fill" | "text"; colors: Array<string | null> }
  | { kind: "rank"; bottom: boolean; percent: boolean; count: number }
  | { kind: "average"; above: boolean };

/** Persisted filter criteria. Visibility is derived by the sheet-engine layer. */
export type SheetFilter = {
  range: CellRange;
  columns: SheetFilterColumn[];
  /** Enables merged cells to participate as one row block using their top-left value. */
  allowMergedCells?: boolean;
  advanced?: {
    criteria?: { sheetId: string; range: CellRange };
    uniqueOnly: boolean;
    hiddenRows: Array<{ start: number; end: number }>;
  };
};

export type SheetMetadata = {
  freezePanes: FreezePanes;
  filter: SheetFilter | null;
  mergedCells: CellRange[];
  dataValidations?: SheetDataValidation[];
  outlineGroups?: SheetOutlineGroup[];
  subtotalMetadata?: SheetSubtotalMetadata[];
  duplicateRules?: SheetDuplicateRule[];
  conditionalFormats?: SheetConditionalFormatRule[];
  tables?: SheetTable[];
  pageSetup?: SheetPageSetup;
  pageDecoration?: SheetPageDecoration;
  drawings?: SheetDrawing[];
  pivotTables?: SheetPivotTable[];
  protection?: SheetProtection;
};

export type SheetTableColumn = {
  id: string;
  name: string;
  /** Column metadata only. Explicit cell formats, including exceptions, remain independent. */
  dataNumberFormatCode?: string;
  /** Formula anchored at this column's first data row; cell contents retain exceptions. */
  calculatedColumnFormula?: string;
};
export function getTableDataRows(table: SheetTable): { start: number; end: number } {
  return {
    start: table.range.start.row + Number(table.headerRow),
    end: table.range.end.row - Number(table.totalRow),
  };
}
/** A structured table, with an inclusive worksheet range. */
export type SheetTable = {
  id: string;
  name: string;
  range: CellRange;
  columns: SheetTableColumn[];
  style: TableStyleDefinition;
  headerRow: boolean;
  totalRow: boolean;
  firstColumn: boolean;
  lastColumn: boolean;
  bandedRows: boolean;
  bandedColumns: boolean;
  filterButton: boolean;
  filter: SheetFilter | null;
};

export type DataValidationType =
  | "whole"
  | "decimal"
  | "list"
  | "date"
  | "time"
  | "textLength"
  | "custom";
export type DataValidationOperator =
  | "between"
  | "notBetween"
  | "equal"
  | "notEqual"
  | "greaterThan"
  | "lessThan"
  | "greaterThanOrEqual"
  | "lessThanOrEqual";
export type SheetDataValidation = {
  id: string;
  range: CellRange;
  type: DataValidationType;
  operator?: DataValidationOperator;
  formula1?: string;
  formula2?: string;
  list?: string[];
  allowBlank: boolean;
  showInput?: boolean;
  showError?: boolean;
  showDropdown?: boolean;
  promptTitle?: string;
  prompt?: string;
  errorTitle?: string;
  error?: string;
  errorStyle?: "stop" | "warning" | "information";
};
export type SheetOutlineGroup = {
  id: string;
  axis: SheetDimensionAxis;
  start: number;
  end: number;
  collapsed: boolean;
};
export type SheetSubtotalMetadata = {
  id: string;
  range: CellRange;
  generatedRows: number[];
  /** Zero-based columns inserted to hold subtotal labels or values. */
  generatedColumns?: number[];
  /** Omitted is the legacy below-details layout. */
  summaryBelow?: boolean;
  /** Zero-based rows which begin a printed page after a group boundary. */
  pageBreakRows?: number[];
};
export type SheetDuplicateRule = {
  id: string;
  kind: "highlight" | "reject";
  range: CellRange;
  fillColor?: string;
  textColor?: string;
};

/** A positioned image that is anchored to a sheet cell without owning its binary data. */
export type LegacyFloatingImage = PictureProperties & {
  id: string;
  assetId: string;
  altText: string;
  anchor: CellAddress;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  transform?: ImageTransform;
  hidden?: boolean;
  groupId?: string;
  lockAspectRatio?: boolean;
};
/** Versioned internal picture contract; runtime adapters declare which geometry they consume. */
export type FloatingImage = PictureObject;

export type Cell = {
  content?: CellContent;
  style?: CellStyle;
  /** Marks a cell as explicitly cleared back to plain inside a styled row/column/sheet. */
  styleReset?: true;
  /** A named style remains a reference so future style edits can update this cell. */
  namedStyle?: CellNamedStyleBinding;
  hyperlink?: CellHyperlink;
  note?: CellNote;
  threadedComments?: CellThreadedComment[];
  sparkline?: CellSparkline;
};

export type CellNamedStyleBinding = {
  styleId: string;
  includes: CellStyleInclude[];
  /** Individually formatted keys no longer follow their named style. */
  overrides?: Array<keyof CellStyle>;
};

export type CellHyperlink = {
  target: string;
  tooltip?: string;
  visited?: boolean;
};

/** A classic cell note used for review annotations. */
export type CellNote = {
  text: string;
  author?: string;
  /** Logical CSS pixels at 100% zoom, positioned from the anchor cell's top-right corner. */
  box?: CellNoteBox;
};

export type CellNoteBox = {
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
};

export type SheetProperties = {
  tabColor?: string;
  pinned: boolean;
  hidden: boolean;
  protected: boolean;
};

export type Sheet = {
  dashboard?: import("./dashboard.js").SheetDashboard;
  id: string;
  name: string;
  properties: SheetProperties;
  cells: Map<string, Cell>;
  rowHeights: Map<number, number>;
  columnWidths: Map<number, number>;
  /** Sparse row-level styles (precedence: defaultStyle < columnStyles < rowStyles < cell.style). */
  rowStyles?: Map<number, CellStyle>;
  /** Sparse column-level styles. */
  columnStyles?: Map<number, CellStyle>;
  /** Sheet-level default style for unmaterialized cells without row/column overrides. */
  defaultStyle?: CellStyle;
  /** Hidden axes retain their manual dimensions so unhiding is lossless. */
  hiddenRows?: Set<number>;
  hiddenColumns?: Set<number>;
  /** Sparse column widths fall back to this value. */
  /** Default nominal row height in CSS pixels; absent preserves the 24px baseline. */
  defaultRowHeight?: number;
  defaultColumnWidth?: number;
  freezePanes: FreezePanes;
  filter: SheetFilter | null;
  mergedCells: CellRange[];
  dataValidations?: SheetDataValidation[];
  outlineGroups?: SheetOutlineGroup[];
  subtotalMetadata?: SheetSubtotalMetadata[];
  duplicateRules?: SheetDuplicateRule[];
  conditionalFormats?: SheetConditionalFormatRule[];
  tables?: SheetTable[];
  pageSetup?: SheetPageSetup;
  pageDecoration?: SheetPageDecoration;
  drawings?: SheetDrawing[];
  pivotTables?: SheetPivotTable[];
  protection?: SheetProtection;
  /** Transient editable-range authorization; never serialized or copied. */
  protectionAccess?: Array<{ name: string; verifier: string | undefined }>;
  floatingImages: FloatingImage[];
};

export type SheetSparseCell = {
  address: CellAddress;
  content?: CellContent;
  style?: CellStyle;
  styleReset?: true;
  namedStyle?: CellNamedStyleBinding;
  hyperlink?: CellHyperlink;
  note?: CellNote;
  threadedComments?: CellThreadedComment[];
  sparkline?: CellSparkline;
};

export type SheetSparseDimension = {
  index: number;
  size: number;
};

export type SheetSparseAxisStyle = {
  index: number;
  style: CellStyle;
};

export type SheetSparseState = {
  cells: SheetSparseCell[];
  rowHeights: SheetSparseDimension[];
  columnWidths: SheetSparseDimension[];
  rowStyles?: SheetSparseAxisStyle[];
  columnStyles?: SheetSparseAxisStyle[];
  defaultStyle?: CellStyle;
  hiddenRows?: number[];
  hiddenColumns?: number[];
  /** Default nominal row height in CSS pixels; absent preserves the 24px baseline. */
  defaultRowHeight?: number;
  defaultColumnWidth?: number;
  freezePanes: FreezePanes;
  filter: SheetFilter | null;
  mergedCells: CellRange[];
  dataValidations?: SheetDataValidation[];
  outlineGroups?: SheetOutlineGroup[];
  subtotalMetadata?: SheetSubtotalMetadata[];
  duplicateRules?: SheetDuplicateRule[];
  conditionalFormats?: SheetConditionalFormatRule[];
  tables?: SheetTable[];
  pageSetup?: SheetPageSetup;
  pageDecoration?: SheetPageDecoration;
  drawings?: SheetDrawing[];
  pivotTables?: SheetPivotTable[];
  protection?: SheetProtection;
  floatingImages: FloatingImage[];
};

export type Workbook = {
  structureProtected?: boolean;
  structurePassword?: ProtectionPassword;
  id: string;
  /** Interpretation of date serials; cell numbers are not converted when this changes. */
  dateSystem: ExcelDateSystem;
  calculation: WorkbookCalculationSettings;
  /** Document-level colors and fonts used by theme-bound cell and table styles. */
  theme: WorkbookTheme;
  sheets: Map<string, Sheet>;
  activeSheetId: string;
  definedNames: Map<string, DefinedName>;
  tableStyles?: TableStyleDefinition[];
  defaultTableStyleId?: string;
  pivotTableStyles?: PivotTableStyleDefinition[];
  defaultPivotTableStyleId?: string;
  /** Workbook-local custom cell-style definitions. Gallery builtins are not persisted here. */
  cellStyles?: CellStyleDefinition[];
  /** Workbook-local watermarks saved for reuse in the watermark gallery. */
  watermarkPresets?: WatermarkPreset[];
  /** Author directory referenced by cell threaded comments and mentions. */
  persons?: WorkbookPerson[];
};

/** A workbook- or sheet-scoped name that points at one rectangular range. */
export type DefinedName = {
  id: string;
  name: string;
  scopeSheetId?: string;
  /** Optional user-facing description for the defined name. */
  comment?: string;
  reference: CellRange & { sheetId: string };
};

export type RemovedSheet = {
  sheet: Sheet;
  index: number;
};

const SHEET_IMAGE_CELL_KEYS = Symbol("sheetcraft.workbook.imageCellKeys");

type TrackedCellMap = Map<string, Cell> & {
  readonly [SHEET_IMAGE_CELL_KEYS]?: Set<string>;
};

function isImageCellValue(value: Cell | undefined): value is Cell {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const contentDescriptor = Object.getOwnPropertyDescriptor(value, "content");
  if (!contentDescriptor || !("value" in contentDescriptor)) return false;
  const content: unknown = contentDescriptor.value;
  if (!content || typeof content !== "object" || Array.isArray(content)) return false;
  const kindDescriptor = Object.getOwnPropertyDescriptor(content, "kind");
  return Boolean(kindDescriptor && "value" in kindDescriptor && kindDescriptor.value === "image");
}

/** Create a cell map that tracks keys of image-bearing cells without scanning on read. */
export function createSheetCellsMap(): Map<string, Cell> {
  const cells = new Map<string, Cell>();
  const imageKeys = new Set<string>();
  Object.defineProperties(cells, {
    [SHEET_IMAGE_CELL_KEYS]: {
      value: imageKeys,
      enumerable: false,
    },
    set: {
      value(this: Map<string, Cell>, key: string, value: Cell) {
        if (isImageCellValue(value)) imageKeys.add(key);
        else imageKeys.delete(key);
        return Map.prototype.set.call(this, key, value);
      },
      writable: true,
      configurable: true,
      enumerable: false,
    },
    delete: {
      value(this: Map<string, Cell>, key: string) {
        imageKeys.delete(key);
        return Map.prototype.delete.call(this, key);
      },
      writable: true,
      configurable: true,
      enumerable: false,
    },
    clear: {
      value(this: Map<string, Cell>) {
        imageKeys.clear();
        Map.prototype.clear.call(this);
      },
      writable: true,
      configurable: true,
      enumerable: false,
    },
  });
  return cells;
}

/** Visit each image-bearing cell on a sheet using the tracked key index when available. */
export function forEachSheetImageCell(
  sheet: Sheet,
  visitor: (cell: Cell, key: string) => void,
): void {
  const imageKeys = (sheet.cells as TrackedCellMap)[SHEET_IMAGE_CELL_KEYS];
  if (imageKeys !== undefined) {
    for (const key of imageKeys) {
      const cell = sheet.cells.get(key);
      if (isImageCellValue(cell)) visitor(cell, key);
    }
    return;
  }
  for (const [key, cell] of sheet.cells) {
    if (isImageCellValue(cell)) visitor(cell, key);
  }
}

export function createCellKey(address: CellAddress): string {
  return `${address.row}:${address.column}`;
}

export function createSheet(name = "Sheet1", id?: string, idFactory?: IdFactory): Sheet {
  return {
    id: id ?? createRequiredId("sheet", idFactory),
    name: normalizeSheetName(name),
    properties: { pinned: false, hidden: false, protected: false },
    cells: createSheetCellsMap(),
    rowHeights: new Map(),
    columnWidths: new Map(),
    hiddenRows: new Set(),
    hiddenColumns: new Set(),
    defaultColumnWidth: DEFAULT_COLUMN_WIDTH,
    freezePanes: { rows: 0, columns: 0 },
    filter: null,
    mergedCells: [],
    dataValidations: [],
    outlineGroups: [],
    subtotalMetadata: [],
    duplicateRules: [],
    conditionalFormats: [],
    tables: [],
    pageSetup: cloneSheetPageSetup(DEFAULT_SHEET_PAGE_SETUP),
    pageDecoration: {},
    floatingImages: [],
  };
}

export function normalizeSheetName(name: string): string {
  const normalizedName = name.trim();
  if (!normalizedName) {
    throw new Error("Sheet name cannot be empty.");
  }
  return normalizedName;
}

export function createWorkbook(options?: {
  id?: string;
  sheetId?: string;
  sheetName?: string;
  idFactory?: IdFactory;
  dateSystem?: ExcelDateSystem;
}): Workbook {
  const idFactory = options?.idFactory;
  if (!options?.id && !idFactory) {
    throw new Error("A workbook ID or IdFactory is required.");
  }
  const sheet = createSheet(options?.sheetName, options?.sheetId, idFactory);

  return {
    id: options?.id ?? createRequiredId("workbook", idFactory),
    dateSystem: normalizeExcelDateSystem(options?.dateSystem ?? "1900"),
    calculation: { ...DEFAULT_WORKBOOK_CALCULATION_SETTINGS },
    theme: cloneWorkbookTheme(DEFAULT_WORKBOOK_THEME),
    sheets: new Map([[sheet.id, sheet]]),
    activeSheetId: sheet.id,
    definedNames: new Map(),
    tableStyles: [],
    pivotTableStyles: [],
    cellStyles: [],
    watermarkPresets: [],
  };
}

export function getDefinedName(
  workbook: Workbook,
  name: string,
  sheetId: string,
): DefinedName | null {
  const normalized = name.toUpperCase();
  const local = [...workbook.definedNames.values()].find(
    (item) => item.scopeSheetId === sheetId && item.name.toUpperCase() === normalized,
  );
  return (
    local ??
    [...workbook.definedNames.values()].find(
      (item) => item.scopeSheetId === undefined && item.name.toUpperCase() === normalized,
    ) ??
    null
  );
}

function createRequiredId(prefix: string, idFactory: IdFactory | undefined): string {
  if (!idFactory) {
    throw new Error(`A ${prefix} ID or IdFactory is required.`);
  }
  const id = idFactory(prefix);
  if (!id || !id.trim()) {
    throw new Error(`IdFactory returned an empty ${prefix} ID.`);
  }
  return id;
}

export function getActiveSheet(workbook: Workbook): Sheet {
  const sheet = workbook.sheets.get(workbook.activeSheetId);
  if (!sheet) {
    throw new Error(`Active sheet ${workbook.activeSheetId} does not exist.`);
  }

  return sheet;
}

export function getWorkbookSheets(workbook: Workbook): Sheet[] {
  return [...workbook.sheets.values()];
}

export function getSheetIndex(workbook: Workbook, sheetId: string): number {
  return getWorkbookSheets(workbook).findIndex((sheet) => sheet.id === sheetId);
}

export function getNextSheetName(workbook: Workbook): string {
  const names = new Set(getWorkbookSheets(workbook).map((sheet) => sheet.name.toLowerCase()));
  let index = 1;
  while (names.has(`sheet${index}`)) {
    index += 1;
  }
  return `Sheet${index}`;
}

export function getNextDuplicateSheetName(workbook: Workbook, sourceName: string): string {
  const name = normalizeSheetName(sourceName);
  const names = new Set(getWorkbookSheets(workbook).map((sheet) => sheet.name.toLowerCase()));
  let index = 2;
  let candidate = `${name} (${index})`;
  while (names.has(candidate.toLowerCase())) {
    index += 1;
    candidate = `${name} (${index})`;
  }
  return candidate;
}

function assertSheetNameAvailable(
  workbook: Workbook,
  name: string,
  excludedSheetId?: string,
): void {
  const normalizedName = normalizeSheetName(name).toLowerCase();
  const duplicate = getWorkbookSheets(workbook).some(
    (sheet) => sheet.id !== excludedSheetId && sheet.name.toLowerCase() === normalizedName,
  );
  if (duplicate) {
    throw new Error(`A sheet named ${name.trim()} already exists.`);
  }
}

function replaceWorkbookSheets(workbook: Workbook, sheets: readonly Sheet[]): void {
  // Replacing the map publishes the reordered collection in one assignment. In
  // particular, reactive consumers never observe a transient empty map while an
  // insertion or move is rebuilding its order.
  workbook.sheets = new Map(sheets.map((sheet) => [sheet.id, sheet]));
}

export function insertSheet(workbook: Workbook, sheet: Sheet, index = workbook.sheets.size): void {
  if (workbook.sheets.has(sheet.id)) {
    throw new Error(`Sheet ${sheet.id} already exists.`);
  }
  if (!Number.isInteger(index) || index < 0 || index > workbook.sheets.size) {
    throw new RangeError(`Sheet index ${index} is outside the workbook.`);
  }
  assertSheetNameAvailable(workbook, sheet.name);

  const sheets = getWorkbookSheets(workbook);
  sheets.splice(index, 0, sheet);
  replaceWorkbookSheets(workbook, sheets);
}

export function removeSheet(workbook: Workbook, sheetId: string): RemovedSheet {
  if (workbook.sheets.size <= 1) {
    throw new Error("A workbook must contain at least one sheet.");
  }
  const index = getSheetIndex(workbook, sheetId);
  if (index < 0) {
    throw new Error(`Sheet ${sheetId} does not exist.`);
  }

  const sheets = getWorkbookSheets(workbook);
  const nextActiveSheetId =
    workbook.activeSheetId === sheetId
      ? (sheets[index + 1] ?? sheets[index - 1])?.id
      : workbook.activeSheetId;
  if (!nextActiveSheetId) {
    throw new Error("Unable to select a sheet after deletion.");
  }
  const [sheet] = sheets.splice(index, 1);
  if (!sheet) {
    throw new Error(`Sheet ${sheetId} disappeared while removing it.`);
  }
  // Publish a surviving active sheet before the removed sheet disappears so a
  // synchronous observer can resolve the active sheet at each publication.
  workbook.activeSheetId = nextActiveSheetId;
  replaceWorkbookSheets(workbook, sheets);
  return { sheet, index };
}

/** Moves a sheet to its final zero-based position without changing the active sheet. */
export function moveSheet(workbook: Workbook, sheetId: string, toIndex: number): boolean {
  const fromIndex = getSheetIndex(workbook, sheetId);
  if (fromIndex < 0) {
    throw new Error(`Sheet ${sheetId} does not exist.`);
  }
  if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex >= workbook.sheets.size) {
    throw new RangeError(`Sheet index ${toIndex} is outside the workbook.`);
  }
  if (fromIndex === toIndex) {
    return false;
  }

  const sheets = getWorkbookSheets(workbook);
  const [sheet] = sheets.splice(fromIndex, 1);
  if (!sheet) {
    throw new Error(`Sheet ${sheetId} disappeared while moving it.`);
  }
  sheets.splice(toIndex, 0, sheet);
  replaceWorkbookSheets(workbook, sheets);
  return true;
}

export function renameSheet(workbook: Workbook, sheetId: string, name: string): boolean {
  const sheet = workbook.sheets.get(sheetId);
  if (!sheet) {
    throw new Error(`Sheet ${sheetId} does not exist.`);
  }
  const normalizedName = normalizeSheetName(name);
  if (sheet.name === normalizedName) {
    return false;
  }
  assertSheetNameAvailable(workbook, normalizedName, sheetId);
  sheet.name = normalizedName;
  return true;
}

export function setActiveSheet(workbook: Workbook, sheetId: string): boolean {
  const sheet = workbook.sheets.get(sheetId);
  if (!sheet) {
    throw new Error(`Sheet ${sheetId} does not exist.`);
  }
  if (sheet.properties.hidden) {
    throw new Error(`Sheet ${sheetId} is hidden.`);
  }
  if (workbook.activeSheetId === sheetId) {
    return false;
  }
  workbook.activeSheetId = sheetId;
  return true;
}

export function getCell(sheet: Sheet, address: CellAddress): Cell | undefined {
  return sheet.cells.get(createCellKey(address));
}

export function getCellValue(sheet: Sheet, address: CellAddress): CellValue {
  const value = getCellComputedValue(sheet, address);
  return typeof value === "object" ? null : value;
}

/** Returns the raw, persisted content. Formula results are never stored in a cell. */
export function getCellContent(sheet: Sheet, address: CellAddress): CellContent | null {
  const content = getCell(sheet, address)?.content;
  return content ? cloneCellContent(content) : null;
}

export function getCellComputedValue(sheet: Sheet, address: CellAddress): FormulaValue {
  return createSheetEvaluator(sheet).getComputedValue(address);
}

export function getCellStyle(sheet: Sheet, address: CellAddress): Readonly<CellStyle> | undefined {
  return getCell(sheet, address)?.style;
}

/** Merges sheet default, column, and row styles in precedence order (default < column < row). */
export function getAxisBaseStyle(sheet: Sheet, address: CellAddress): CellStyle | undefined {
  const defaultStyle = sheet.defaultStyle;
  const columnStyle = sheet.columnStyles?.get(address.column);
  const rowStyle = sheet.rowStyles?.get(address.row);
  if (!defaultStyle && !columnStyle && !rowStyle) return undefined;
  if (defaultStyle && !columnStyle && !rowStyle) return { ...defaultStyle };
  if (!defaultStyle && columnStyle && !rowStyle) return { ...columnStyle };
  if (!defaultStyle && !columnStyle && rowStyle) return { ...rowStyle };
  return { ...defaultStyle, ...columnStyle, ...rowStyle };
}

/** Returns a cell's effective style including inherited row, column, and default sheet styles. */
export function getEffectiveCellStyle(
  sheet: Sheet,
  address: CellAddress,
): Readonly<CellStyle> | undefined {
  const cell = getCell(sheet, address);
  if (cell?.style !== undefined) return cell.style;
  if (cell?.styleReset) return undefined;
  return getAxisBaseStyle(sheet, address);
}

export function getRowStyle(sheet: Sheet, row: number): Readonly<CellStyle> | undefined {
  assertDimensionIndex(row, MAX_SHEET_ROWS, "Row");
  return sheet.rowStyles?.get(row);
}

export function setRowStyle(
  sheet: Sheet,
  row: number,
  style: CellStyle | null | undefined,
): boolean {
  assertDimensionIndex(row, MAX_SHEET_ROWS, "Row");
  const normalized = normalizeDirectCellStyle(style);
  const current = sheet.rowStyles?.get(row);
  if (areCellStylesEqual(current, normalized)) return false;
  if (normalized) {
    (sheet.rowStyles ?? (sheet.rowStyles = new Map<number, CellStyle>())).set(row, normalized);
  } else {
    sheet.rowStyles?.delete(row);
    if (sheet.rowStyles?.size === 0) delete sheet.rowStyles;
  }
  return true;
}

export function getColumnStyle(sheet: Sheet, column: number): Readonly<CellStyle> | undefined {
  assertDimensionIndex(column, MAX_SHEET_COLUMNS, "Column");
  return sheet.columnStyles?.get(column);
}

export function setColumnStyle(
  sheet: Sheet,
  column: number,
  style: CellStyle | null | undefined,
): boolean {
  assertDimensionIndex(column, MAX_SHEET_COLUMNS, "Column");
  const normalized = normalizeDirectCellStyle(style);
  const current = sheet.columnStyles?.get(column);
  if (areCellStylesEqual(current, normalized)) return false;
  if (normalized) {
    (sheet.columnStyles ?? (sheet.columnStyles = new Map<number, CellStyle>())).set(
      column,
      normalized,
    );
  } else {
    sheet.columnStyles?.delete(column);
    if (sheet.columnStyles?.size === 0) delete sheet.columnStyles;
  }
  return true;
}

export function getDefaultSheetStyle(sheet: Sheet): Readonly<CellStyle> | undefined {
  return sheet.defaultStyle;
}

export function setDefaultSheetStyle(
  sheet: Sheet,
  style: CellStyle | null | undefined,
): boolean {
  const normalized = normalizeDirectCellStyle(style);
  if (areCellStylesEqual(sheet.defaultStyle, normalized)) return false;
  if (normalized) sheet.defaultStyle = normalized;
  else delete sheet.defaultStyle;
  return true;
}

export function getCellStyleReset(sheet: Sheet, address: CellAddress): boolean {
  return Boolean(getCell(sheet, address)?.styleReset);
}

export function setCellStyleReset(
  sheet: Sheet,
  address: CellAddress,
  reset: boolean,
): boolean {
  if (!isCellAddressInBounds(address)) throw new RangeError("Cell address is outside the sheet.");
  const key = createCellKey(address);
  const cell = sheet.cells.get(key);
  const nextReset = reset ? (true as const) : undefined;
  if (cell?.styleReset === nextReset) return false;
  if (nextReset && cell?.style) return false;
  if (
    cell?.content !== undefined ||
    cell?.style ||
    nextReset ||
    cell?.namedStyle ||
    cell?.hyperlink ||
    cell?.note ||
    cell?.threadedComments ||
    cell?.sparkline
  ) {
    sheet.cells.set(key, {
      ...(cell?.content !== undefined ? { content: cell.content } : {}),
      ...(cell?.style ? { style: cell.style } : {}),
      ...(nextReset ? { styleReset: nextReset } : {}),
      ...(cell?.namedStyle ? { namedStyle: cloneCellNamedStyleBinding(cell.namedStyle) } : {}),
      ...(cell?.hyperlink ? { hyperlink: cloneCellHyperlink(cell.hyperlink) } : {}),
      ...(cell?.note ? { note: cloneCellNote(cell.note) } : {}),
      ...(cell?.threadedComments
        ? { threadedComments: cloneCellThreadedComments(cell.threadedComments) }
        : {}),
      ...(cell?.sparkline ? { sparkline: cloneCellSparkline(cell.sparkline) } : {}),
    });
  } else {
    sheet.cells.delete(key);
  }
  return true;
}

export function getCellNamedStyle(
  sheet: Sheet,
  address: CellAddress,
): Readonly<CellNamedStyleBinding> | undefined {
  return getCell(sheet, address)?.namedStyle;
}

export function getCellHyperlink(
  sheet: Sheet,
  address: CellAddress,
): Readonly<CellHyperlink> | undefined {
  return getCell(sheet, address)?.hyperlink;
}

export function getCellNote(sheet: Sheet, address: CellAddress): Readonly<CellNote> | undefined {
  return getCell(sheet, address)?.note;
}

export function getCellThreadedComments(
  sheet: Sheet,
  address: CellAddress,
): readonly CellThreadedComment[] | undefined {
  return getCell(sheet, address)?.threadedComments;
}

export function getWorkbookPerson(
  workbook: Workbook,
  personId: string,
): Readonly<WorkbookPerson> | undefined {
  const normalizedId = personId.trim();
  if (!normalizedId) return undefined;
  return workbook.persons?.find((person) => person.id === normalizedId);
}

export function upsertWorkbookPerson(workbook: Workbook, person: WorkbookPerson): boolean {
  const normalized = normalizeWorkbookPerson(person);
  const existing = workbook.persons ?? [];
  const index = existing.findIndex((entry) => entry.id === normalized.id);
  const current = index >= 0 ? existing[index] : undefined;
  if (
    current &&
    current.displayName === normalized.displayName &&
    current.userId === normalized.userId &&
    current.providerId === normalized.providerId
  ) {
    return false;
  }
  const next = [...existing];
  if (index >= 0) next[index] = normalized;
  else next.push(normalized);
  workbook.persons = next;
  return true;
}

const VALID_CELL_STYLE_OVERRIDE_KEYS = new Set<string>([
  "fontFamily",
  "fontSize",
  "bold",
  "italic",
  "underline",
  "strikethrough",
  "fontScript",
  "textColor",
  "fillColor",
  "fillPattern",
  "fillPatternColor",
  "fillGradient",
  "horizontalAlign",
  "verticalAlign",
  "indent",
  "shrinkToFit",
  "textDirection",
  "textRotation",
  "wrapText",
  "numberFormat",
  "borderTop",
  "borderRight",
  "borderBottom",
  "borderLeft",
  "borderDiagonalUp",
  "borderDiagonalDown",
]);

export function normalizeCellNamedStyleBinding(
  value: CellNamedStyleBinding | null | undefined,
): CellNamedStyleBinding | undefined {
  if (value === null || value === undefined) return undefined;
  if (
    !value ||
    typeof value !== "object" ||
    typeof value.styleId !== "string" ||
    !value.styleId.trim()
  ) {
    throw new TypeError("Cell named style binding is invalid.");
  }
  if (!Array.isArray(value.includes) || value.includes.length === 0) {
    throw new TypeError("Cell named style binding must include at least one format group.");
  }
  const includes = CELL_STYLE_INCLUDES.filter((include) => value.includes.includes(include));
  if (includes.length !== value.includes.length)
    throw new TypeError("Cell named style binding include is invalid.");
  const overrides = value.overrides === undefined ? [] : value.overrides;
  if (
    !Array.isArray(overrides) ||
    overrides.some((key) => typeof key !== "string" || !VALID_CELL_STYLE_OVERRIDE_KEYS.has(key))
  ) {
    throw new TypeError("Cell named style binding override is invalid.");
  }
  const uniqueOverrides = [...new Set(overrides)] as Array<keyof CellStyle>;
  return {
    styleId: value.styleId.trim(),
    includes,
    ...(uniqueOverrides.length ? { overrides: uniqueOverrides } : {}),
  };
}

export function cloneCellNamedStyleBinding(
  value: CellNamedStyleBinding | null | undefined,
): CellNamedStyleBinding | undefined {
  const normalized = normalizeCellNamedStyleBinding(value);
  return (
    normalized && {
      ...normalized,
      includes: [...normalized.includes],
      ...(normalized.overrides ? { overrides: [...normalized.overrides] } : {}),
    }
  );
}

// The escape range deliberately admits printable spaces in quoted sheet references.
// eslint-disable-next-line no-control-regex
const HYPERLINK_TARGET_PATTERN = /^(?:https?:\/\/|mailto:|#[^\u0000-\u001f\u007f]+$)/i;

export function normalizeCellHyperlink(
  value: CellHyperlink | null | undefined,
): CellHyperlink | undefined {
  if (value === null || value === undefined) return undefined;
  if (!value || typeof value !== "object" || typeof value.target !== "string") {
    throw new TypeError("Cell hyperlink must be an object with a target.");
  }
  const target = value.target.trim();
  if (!target || target.length > 2_048 || !HYPERLINK_TARGET_PATTERN.test(target)) {
    throw new TypeError(
      "Cell hyperlink target must be an http(s), mailto, or internal # reference.",
    );
  }
  if (
    value.tooltip !== undefined &&
    (typeof value.tooltip !== "string" || value.tooltip.length > 255)
  ) {
    throw new TypeError("Cell hyperlink tooltip is invalid.");
  }
  if (value.visited !== undefined && typeof value.visited !== "boolean") {
    throw new TypeError("Cell hyperlink visited flag is invalid.");
  }
  return {
    target,
    ...(value.tooltip?.trim() ? { tooltip: value.tooltip.trim() } : {}),
    ...(value.visited ? { visited: true } : {}),
  };
}

export function cloneCellHyperlink(
  value: CellHyperlink | null | undefined,
): CellHyperlink | undefined {
  const normalized = normalizeCellHyperlink(value);
  return normalized && { ...normalized };
}

export function normalizeCellNote(value: CellNote | null | undefined): CellNote | undefined {
  if (value === null || value === undefined) return undefined;
  if (!value || typeof value !== "object" || typeof value.text !== "string") {
    throw new TypeError("Cell note must be an object with text.");
  }
  const text = value.text;
  if (!text.trim() || text.length > 32_767) {
    throw new TypeError("Cell note text must be between 1 and 32767 characters.");
  }
  if (
    value.author !== undefined &&
    (typeof value.author !== "string" || value.author.length > 255)
  ) {
    throw new TypeError("Cell note author is invalid.");
  }
  const box = normalizeCellNoteBox(value.box);
  const author = value.author?.trim();
  return { text, ...(author ? { author } : {}), ...(box ? { box } : {}) };
}

function normalizeCellNoteBox(value: CellNoteBox | undefined): CellNoteBox | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") throw new TypeError("Cell note box is invalid.");
  const { offsetX, offsetY, width, height } = value;
  if (!Number.isFinite(offsetX) || !Number.isFinite(offsetY)) {
    throw new TypeError("Cell note box offsets must be finite numbers.");
  }
  if (!Number.isFinite(width) || width < 80 || width > 2_000) {
    throw new TypeError("Cell note box width must be between 80 and 2000.");
  }
  if (!Number.isFinite(height) || height < 40 || height > 2_000) {
    throw new TypeError("Cell note box height must be between 40 and 2000.");
  }
  return { offsetX, offsetY, width, height };
}

export function cloneCellNote(value: CellNote | null | undefined): CellNote | undefined {
  const normalized = normalizeCellNote(value);
  return normalized && { ...normalized, ...(normalized.box ? { box: { ...normalized.box } } : {}) };
}

export function setCellValue(sheet: Sheet, address: CellAddress, value: CellValue): boolean {
  return setCellContent(
    sheet,
    address,
    value === null || value === "" ? null : { kind: "literal", value },
  );
}

export function setCellContent(
  sheet: Sheet,
  address: CellAddress,
  content: CellContent | null | undefined,
): boolean {
  if (!isCellAddressInBounds(address)) throw new RangeError("Cell address is outside the sheet.");
  const normalizedContent = normalizeCellContent(content);
  const key = createCellKey(address);
  const cell = sheet.cells.get(key);
  if (areCellContentsEqual(cell?.content, normalizedContent)) return false;
  if (!normalizedContent) {
    if (
      cell?.style ||
      cell?.styleReset ||
      cell?.namedStyle ||
      cell?.hyperlink ||
      cell?.note ||
      cell?.threadedComments ||
      cell?.sparkline
    )
      sheet.cells.set(key, {
        ...(cell.style ? { style: cell.style } : {}),
        ...(cell.styleReset ? { styleReset: true } : {}),
        ...(cell.namedStyle ? { namedStyle: cloneCellNamedStyleBinding(cell.namedStyle) } : {}),
        ...(cell.hyperlink ? { hyperlink: cloneCellHyperlink(cell.hyperlink) } : {}),
        ...(cell.note ? { note: cloneCellNote(cell.note) } : {}),
        ...(cell.threadedComments
          ? { threadedComments: cloneCellThreadedComments(cell.threadedComments) }
          : {}),
        ...(cell.sparkline ? { sparkline: cloneCellSparkline(cell.sparkline) } : {}),
      });
    else sheet.cells.delete(key);
  } else {
    sheet.cells.set(key, {
      content: normalizedContent,
      ...(cell?.style ? { style: cell.style } : {}),
      ...(cell?.styleReset ? { styleReset: true } : {}),
      ...(cell?.namedStyle ? { namedStyle: cloneCellNamedStyleBinding(cell.namedStyle) } : {}),
      ...(cell?.hyperlink ? { hyperlink: cloneCellHyperlink(cell.hyperlink) } : {}),
      ...(cell?.note ? { note: cloneCellNote(cell.note) } : {}),
      ...(cell?.threadedComments
        ? { threadedComments: cloneCellThreadedComments(cell.threadedComments) }
        : {}),
      ...(cell?.sparkline ? { sparkline: cloneCellSparkline(cell.sparkline) } : {}),
    });
  }
  return true;
}

export function setCellStyle(
  sheet: Sheet,
  address: CellAddress,
  style: CellStyle | null | undefined,
): boolean {
  const normalizedStyle = normalizeDirectCellStyle(style);
  const key = createCellKey(address);
  const cell = sheet.cells.get(key);
  if (areCellStylesEqual(cell?.style, normalizedStyle) && !cell?.namedStyle && !cell?.styleReset) {
    return false;
  }

  if (cell?.content !== undefined) {
    sheet.cells.set(key, {
      content: cell.content,
      ...(normalizedStyle ? { style: normalizedStyle } : {}),
      ...(cell.hyperlink ? { hyperlink: cloneCellHyperlink(cell.hyperlink) } : {}),
      ...(cell.note ? { note: cloneCellNote(cell.note) } : {}),
      ...(cell.threadedComments
        ? { threadedComments: cloneCellThreadedComments(cell.threadedComments) }
        : {}),
      ...(cell.sparkline ? { sparkline: cloneCellSparkline(cell.sparkline) } : {}),
    });
  } else if (
    normalizedStyle ||
    cell?.hyperlink ||
    cell?.note ||
    cell?.threadedComments ||
    cell?.sparkline
  ) {
    sheet.cells.set(key, {
      ...(normalizedStyle ? { style: normalizedStyle } : {}),
      ...(cell?.hyperlink ? { hyperlink: cloneCellHyperlink(cell.hyperlink) } : {}),
      ...(cell?.note ? { note: cloneCellNote(cell.note) } : {}),
      ...(cell?.threadedComments
        ? { threadedComments: cloneCellThreadedComments(cell.threadedComments) }
        : {}),
      ...(cell?.sparkline ? { sparkline: cloneCellSparkline(cell.sparkline) } : {}),
    });
  } else {
    sheet.cells.delete(key);
  }
  return true;
}

export function setCellNamedStyle(
  sheet: Sheet,
  address: CellAddress,
  style: CellStyle | null | undefined,
  namedStyle: CellNamedStyleBinding | null | undefined,
  styleReset?: boolean,
): boolean {
  const normalizedBinding = normalizeCellNamedStyleBinding(namedStyle);
  const normalizedStyle = normalizeCellStyleForBinding(style, normalizedBinding);
  const nextReset = normalizedStyle || !styleReset ? undefined : (true as const);
  const key = createCellKey(address);
  const cell = sheet.cells.get(key);
  if (
    areCellStylesEqual(cell?.style, normalizedStyle) &&
    cell?.styleReset === nextReset &&
    JSON.stringify(cell?.namedStyle) === JSON.stringify(normalizedBinding)
  )
    return false;
  if (
    cell?.content !== undefined ||
    normalizedStyle ||
    nextReset ||
    normalizedBinding ||
    cell?.hyperlink ||
    cell?.note ||
    cell?.threadedComments ||
    cell?.sparkline
  ) {
    sheet.cells.set(key, {
      ...(cell?.content !== undefined ? { content: cell.content } : {}),
      ...(normalizedStyle ? { style: normalizedStyle } : {}),
      ...(nextReset ? { styleReset: nextReset } : {}),
      ...(normalizedBinding ? { namedStyle: normalizedBinding } : {}),
      ...(cell?.hyperlink ? { hyperlink: cloneCellHyperlink(cell.hyperlink) } : {}),
      ...(cell?.note ? { note: cloneCellNote(cell.note) } : {}),
      ...(cell?.threadedComments
        ? { threadedComments: cloneCellThreadedComments(cell.threadedComments) }
        : {}),
      ...(cell?.sparkline ? { sparkline: cloneCellSparkline(cell.sparkline) } : {}),
    });
  } else sheet.cells.delete(key);
  return true;
}

/** A named style's materialized font color is definition-owned until directly overridden. */
export function normalizeCellStyleForBinding(
  style: CellStyle | null | undefined,
  binding?: CellNamedStyleBinding,
): CellStyle | undefined {
  return binding?.includes.includes("font") && !binding.overrides?.includes("textColor")
    ? normalizeCellStyle(style)
    : normalizeDirectCellStyle(style);
}

export function setCellHyperlink(
  sheet: Sheet,
  address: CellAddress,
  hyperlink: CellHyperlink | null | undefined,
): boolean {
  const normalized = normalizeCellHyperlink(hyperlink);
  const key = createCellKey(address);
  const cell = sheet.cells.get(key);
  if (JSON.stringify(cell?.hyperlink) === JSON.stringify(normalized)) return false;
  if (
    cell?.content !== undefined ||
    cell?.style ||
    cell?.styleReset ||
    cell?.namedStyle ||
    normalized ||
    cell?.note ||
    cell?.threadedComments ||
    cell?.sparkline
  ) {
    sheet.cells.set(key, {
      ...(cell?.content !== undefined ? { content: cell.content } : {}),
      ...(cell?.style ? { style: cloneCellStyle(cell.style) } : {}),
      ...(cell?.styleReset ? { styleReset: true } : {}),
      ...(cell?.namedStyle ? { namedStyle: cloneCellNamedStyleBinding(cell.namedStyle) } : {}),
      ...(normalized ? { hyperlink: normalized } : {}),
      ...(cell?.note ? { note: cloneCellNote(cell.note) } : {}),
      ...(cell?.threadedComments
        ? { threadedComments: cloneCellThreadedComments(cell.threadedComments) }
        : {}),
      ...(cell?.sparkline ? { sparkline: cloneCellSparkline(cell.sparkline) } : {}),
    });
  } else sheet.cells.delete(key);
  return true;
}

export function setCellNote(
  sheet: Sheet,
  address: CellAddress,
  note: CellNote | null | undefined,
): boolean {
  if (!isCellAddressInBounds(address)) throw new RangeError("Cell address is outside the sheet.");
  const normalized = normalizeCellNote(note);
  const key = createCellKey(address);
  const cell = sheet.cells.get(key);
  if (JSON.stringify(cell?.note) === JSON.stringify(normalized)) return false;
  if (
    cell?.content !== undefined ||
    cell?.style ||
    cell?.styleReset ||
    cell?.namedStyle ||
    cell?.hyperlink ||
    cell?.threadedComments ||
    cell?.sparkline ||
    normalized
  ) {
    sheet.cells.set(key, {
      ...(cell?.content !== undefined ? { content: cloneCellContent(cell.content) } : {}),
      ...(cell?.style ? { style: cloneCellStyle(cell.style) } : {}),
      ...(cell?.styleReset ? { styleReset: true } : {}),
      ...(cell?.namedStyle ? { namedStyle: cloneCellNamedStyleBinding(cell.namedStyle) } : {}),
      ...(cell?.hyperlink ? { hyperlink: cloneCellHyperlink(cell.hyperlink) } : {}),
      ...(normalized ? { note: normalized } : {}),
      ...(cell?.threadedComments
        ? { threadedComments: cloneCellThreadedComments(cell.threadedComments) }
        : {}),
      ...(cell?.sparkline ? { sparkline: cloneCellSparkline(cell.sparkline) } : {}),
    });
  } else sheet.cells.delete(key);
  return true;
}

export function setCellThreadedComments(
  sheet: Sheet,
  address: CellAddress,
  threadedComments: readonly CellThreadedComment[] | null | undefined,
): boolean {
  if (!isCellAddressInBounds(address)) throw new RangeError("Cell address is outside the sheet.");
  const normalized = normalizeCellThreadedComments(threadedComments);
  const key = createCellKey(address);
  const cell = sheet.cells.get(key);
  if (areCellThreadedCommentsEqual(cell?.threadedComments, normalized)) return false;
  if (
    cell?.content !== undefined ||
    cell?.style ||
    cell?.styleReset ||
    cell?.namedStyle ||
    cell?.hyperlink ||
    cell?.note ||
    cell?.sparkline ||
    normalized
  ) {
    sheet.cells.set(key, {
      ...(cell?.content !== undefined ? { content: cloneCellContent(cell.content) } : {}),
      ...(cell?.style ? { style: cloneCellStyle(cell.style) } : {}),
      ...(cell?.styleReset ? { styleReset: true } : {}),
      ...(cell?.namedStyle ? { namedStyle: cloneCellNamedStyleBinding(cell.namedStyle) } : {}),
      ...(cell?.hyperlink ? { hyperlink: cloneCellHyperlink(cell.hyperlink) } : {}),
      ...(cell?.note ? { note: cloneCellNote(cell.note) } : {}),
      ...(normalized ? { threadedComments: normalized } : {}),
      ...(cell?.sparkline ? { sparkline: cloneCellSparkline(cell.sparkline) } : {}),
    });
  } else sheet.cells.delete(key);
  return true;
}

export function getCellSparkline(sheet: Sheet, address: CellAddress): CellSparkline | undefined {
  return getCell(sheet, address)?.sparkline;
}
export function setCellSparkline(
  sheet: Sheet,
  address: CellAddress,
  value: CellSparkline | null | undefined,
): boolean {
  if (!isCellAddressInBounds(address)) throw new RangeError("Cell address is outside the sheet.");
  const normalized = normalizeCellSparkline(value);
  const key = createCellKey(address);
  const cell = sheet.cells.get(key);
  if (JSON.stringify(cell?.sparkline) === JSON.stringify(normalized)) return false;
  const { sparkline: _previous, ...rest } = cell ?? {};
  if (normalized) sheet.cells.set(key, { ...rest, sparkline: normalized });
  else if (Object.keys(rest).length) sheet.cells.set(key, rest);
  else sheet.cells.delete(key);
  return true;
}

export function normalizeCellContent(
  content: CellContent | null | undefined,
): CellContent | undefined {
  if (content === null || content === undefined) return undefined;
  if ("fontRuns" in content && (content.kind !== "literal" || typeof content.value !== "string")) {
    throw new TypeError("Font runs are only supported on string literal cell content.");
  }
  if (content.kind === "literal") {
    const value = content.value;
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
      throw new TypeError("Literal cell content must be a string, finite number, or boolean.");
    }
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new TypeError("Literal cell content numbers must be finite.");
    }
    if (typeof value === "string") {
      const fontRuns = normalizeCellTextFontRuns(value, content.fontRuns);
      return { kind: "literal", value, ...(fontRuns ? { fontRuns } : {}) };
    }
    return { kind: "literal", value };
  }
  if (content.kind === "error" && isFormulaError(content.error)) {
    return { kind: "error", error: createFormulaError(content.error.code) };
  }
  if (content.kind === "image") {
    return { kind: "image", image: normalizeCellImage(content.image) };
  }
  if (
    content.kind === "formula" &&
    typeof content.formula?.source === "string" &&
    content.formula.source.startsWith("=")
  ) {
    return { kind: "formula", formula: { source: content.formula.source } };
  }
  throw new TypeError("Invalid cell content or formula source.");
}

export function cloneCellContent(content: CellContent): CellContent {
  if (content.kind === "error") {
    return { kind: "error", error: createFormulaError(content.error.code) };
  }
  if (content.kind === "literal") {
    if (typeof content.value !== "string") return { kind: "literal", value: content.value };
    const fontRuns = cloneCellTextFontRuns(content.fontRuns);
    return { kind: "literal", value: content.value, ...(fontRuns ? { fontRuns } : {}) };
  }
  if (content.kind === "formula")
    return { kind: "formula", formula: { source: content.formula.source } };
  return { kind: "image", image: cloneCellImage(content.image) };
}

export function areCellContentsEqual(
  left: CellContent | undefined,
  right: CellContent | undefined,
): boolean {
  if (!left || !right) return left === right;
  return (
    left.kind === right.kind &&
    (left.kind === "literal" && right.kind === "literal"
      ? Object.is(left.value, right.value) &&
        areCellTextFontRunsEqual(left.fontRuns, right.fontRuns)
      : left.kind === "error" && right.kind === "error"
        ? left.error.code === right.error.code
        : left.kind === "formula" &&
            right.kind === "formula" &&
            left.formula.source === right.formula.source
          ? true
          : left.kind === "image" &&
            right.kind === "image" &&
            areCellImagesEqual(left.image, right.image))
  );
}

function assertDimensionIndex(index: number, maximum: number, axis: string): void {
  if (!Number.isInteger(index) || index < 0 || index >= maximum) {
    throw new RangeError(`${axis} index ${index} is outside the sheet.`);
  }
}

function assertDimensionSize(size: number, minimum: number, maximum: number, axis: string): void {
  if (!Number.isInteger(size) || size < minimum || size > maximum) {
    throw new RangeError(`${axis} size must be an integer between ${minimum} and ${maximum}.`);
  }
}

function setDimension(
  dimensions: Map<number, number>,
  index: number,
  size: number,
  defaultSize: number,
): boolean {
  const previousSize = dimensions.get(index) ?? defaultSize;
  if (previousSize === size) {
    return false;
  }

  if (size === defaultSize) {
    dimensions.delete(index);
  } else {
    dimensions.set(index, size);
  }
  return true;
}

export function getRowHeight(sheet: Sheet, row: number): number {
  assertDimensionIndex(row, MAX_SHEET_ROWS, "Row");
  if (sheet.hiddenRows?.has(row)) return 0;
  return sheet.rowHeights.get(row) ?? getDefaultRowHeight(sheet);
}

export function getColumnWidth(sheet: Sheet, column: number): number {
  assertDimensionIndex(column, MAX_SHEET_COLUMNS, "Column");
  if (sheet.hiddenColumns?.has(column)) return 0;
  return sheet.columnWidths.get(column) ?? getDefaultColumnWidth(sheet);
}

export function getDefaultRowHeight(sheet: Sheet): number {
  return sheet.defaultRowHeight ?? DEFAULT_ROW_HEIGHT;
}

export function getDefaultColumnWidth(sheet: Sheet): number {
  return sheet.defaultColumnWidth ?? DEFAULT_COLUMN_WIDTH;
}

export function setRowHeight(sheet: Sheet, row: number, height: number): boolean {
  assertDimensionIndex(row, MAX_SHEET_ROWS, "Row");
  assertDimensionSize(height, MIN_ROW_HEIGHT, MAX_ROW_HEIGHT, "Row height");
  return setDimension(sheet.rowHeights, row, height, getDefaultRowHeight(sheet));
}

export function setColumnWidth(sheet: Sheet, column: number, width: number): boolean {
  assertDimensionIndex(column, MAX_SHEET_COLUMNS, "Column");
  assertDimensionSize(width, MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH, "Column width");
  return setDimension(sheet.columnWidths, column, width, getDefaultColumnWidth(sheet));
}

export function setDefaultColumnWidth(sheet: Sheet, width: number): boolean {
  assertDimensionSize(width, MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH, "Default column width");
  const previous = getDefaultColumnWidth(sheet);
  if (previous === width) return false;
  sheet.defaultColumnWidth = width;
  for (const [index, current] of sheet.columnWidths) {
    if (current === width) sheet.columnWidths.delete(index);
  }
  return true;
}

export function setSheetDimensionHidden(
  sheet: Sheet,
  axis: SheetDimensionAxis,
  index: number,
  hidden: boolean,
): boolean {
  const maximum = axis === "row" ? MAX_SHEET_ROWS : MAX_SHEET_COLUMNS;
  assertDimensionIndex(index, maximum, axis === "row" ? "Row" : "Column");
  const property = axis === "row" ? "hiddenRows" : "hiddenColumns";
  const dimensions = sheet[property];
  if ((dimensions?.has(index) ?? false) === hidden) return false;
  if (hidden) (dimensions ?? (sheet[property] = new Set<number>())).add(index);
  else dimensions?.delete(index);
  return true;
}

export function cloneLegacyFloatingImage(image: LegacyFloatingImage): LegacyFloatingImage {
  const properties = normalizePictureProperties(image);
  const { transform, altTitle: _title, locked: _locked, printObject: _print, ...fields } = image;
  const normalizedTransform = cloneImageTransform(transform);
  return {
    ...fields,
    ...properties,
    anchor: { ...image.anchor },
    ...(normalizedTransform ? { transform: normalizedTransform } : {}),
  };
}

function normalizeLegacyFloatingImage(image: LegacyFloatingImage): LegacyFloatingImage {
  if (!image || typeof image !== "object") throw new TypeError("Invalid floating image.");
  if (Object.hasOwn(image, "frame"))
    throw new TypeError("A frame-aware picture cannot be normalized as legacy geometry.");
  if (typeof image.id !== "string" || !image.id.trim())
    throw new TypeError("Floating image ID must be non-empty.");
  if (typeof image.assetId !== "string" || !image.assetId.trim())
    throw new TypeError("Floating image asset ID must be non-empty.");
  if (typeof image.altText !== "string")
    throw new TypeError("Floating image alt text must be a string.");
  if (!isCellAddressInBounds(image.anchor))
    throw new RangeError("Floating image anchor is outside the sheet.");
  if (
    !Number.isFinite(image.offsetX) ||
    image.offsetX < 0 ||
    !Number.isFinite(image.offsetY) ||
    image.offsetY < 0
  ) {
    throw new RangeError("Floating image offsets must be finite and non-negative.");
  }
  if (
    !Number.isFinite(image.width) ||
    image.width < MIN_FLOATING_IMAGE_SIZE ||
    image.width > MAX_FLOATING_IMAGE_SIZE ||
    !Number.isFinite(image.height) ||
    image.height < MIN_FLOATING_IMAGE_SIZE ||
    image.height > MAX_FLOATING_IMAGE_SIZE
  ) {
    throw new RangeError(
      `Floating image dimensions must be between ${MIN_FLOATING_IMAGE_SIZE} and ${MAX_FLOATING_IMAGE_SIZE}.`,
    );
  }
  if (image.hidden !== undefined && typeof image.hidden !== "boolean")
    throw new TypeError("Invalid image visibility.");
  if (image.lockAspectRatio !== undefined && typeof image.lockAspectRatio !== "boolean")
    throw new TypeError("Invalid image aspect ratio lock.");
  if (image.groupId !== undefined && (typeof image.groupId !== "string" || !image.groupId.trim()))
    throw new TypeError("Invalid image group.");
  const transform = normalizeImageTransform(image.transform);
  return { ...cloneLegacyFloatingImage(image), ...(transform ? { transform } : {}) };
}

export function normalizeLegacyFloatingImageForSheet(
  image: LegacyFloatingImage,
): LegacyFloatingImage {
  return normalizeLegacyFloatingImage(image);
}
export function cloneFloatingImage<T extends FloatingImage>(image: T): T {
  return clonePictureObject(image);
}
function normalizeFloatingImage(image: FloatingImage, ids?: Set<string>): FloatingImage {
  const normalized = normalizePictureObject(image);
  if (ids?.has(normalized.id)) throw new Error(`Duplicate floating image ${normalized.id}.`);
  ids?.add(normalized.id);
  return normalized;
}
export function normalizeFloatingImageForSheet<T extends FloatingImage>(image: T): T {
  return normalizeFloatingImage(image) as T;
}
export function areLegacyFloatingImagesEqual(
  left: LegacyFloatingImage | undefined,
  right: LegacyFloatingImage | undefined,
): boolean {
  return (
    !!left &&
    !!right &&
    left.id === right.id &&
    left.assetId === right.assetId &&
    left.altText === right.altText &&
    arePicturePropertiesEqual(left, right) &&
    left.hidden === right.hidden &&
    left.groupId === right.groupId &&
    left.lockAspectRatio === right.lockAspectRatio &&
    left.anchor.row === right.anchor.row &&
    left.anchor.column === right.anchor.column &&
    left.offsetX === right.offsetX &&
    left.offsetY === right.offsetY &&
    left.width === right.width &&
    left.height === right.height &&
    areImageTransformsEqual(left.transform, right.transform)
  );
}

function areFloatingImagesEqual(
  left: FloatingImage | undefined,
  right: FloatingImage | undefined,
): boolean {
  return !!left && !!right && arePictureObjectsEqual(left, right);
}

/** Domain equality for ordered picture collections, independent of object-key order. */
export function areFloatingImageCollectionsEqual(
  left: readonly FloatingImage[],
  right: readonly FloatingImage[],
): boolean {
  return (
    left.length === right.length &&
    left.every((image, index) => areFloatingImagesEqual(image, right[index]))
  );
}

export function isCellAddressInBounds(address: CellAddress): boolean {
  return isSheetAddressInBounds(address);
}
