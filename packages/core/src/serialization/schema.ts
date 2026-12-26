import type { CellStyleDefinition } from "../cell-styles.js";
import type { WorkbookCalculationSettings } from "../calculation.js";
import type { SheetConditionalFormatRule } from "../conditional-formatting.js";
import type { SheetDashboard } from "../dashboard.js";
import type { ExcelDateSystem } from "../formula/date-system.js";
import type { CellContent } from "../formula/types.js";
import type { SheetPageDecoration, WatermarkPreset } from "../page-decoration.js";
import type { SheetPageSetup } from "../page-setup.js";
import type { SheetPivotTable } from "../pivot-tables.js";
import type { PivotTableStyleDefinition } from "../pivot-table-styles.js";
import type { SheetProtection } from "../protection.js";
import type { ProtectionPassword } from "../protection-password.js";
import type { SheetDrawing } from "../sheet-drawings.js";
import type { CellSparkline } from "../sparklines.js";
import type { CellStyle } from "../style.js";
import type { TableStyleDefinition } from "../table-styles.js";
import type { WorkbookDomainError } from "../errors.js";
import type {
  CellAddress,
  CellHyperlink,
  CellNamedStyleBinding,
  CellNote,
  CellRange,
  CellThreadedComment,
  DefinedName,
  FloatingImage,
  FreezePanes,
  SheetDataValidation,
  SheetDuplicateRule,
  SheetFilter,
  SheetOutlineGroup,
  SheetProperties,
  SheetSparseDimension,
  SheetSubtotalMetadata,
  SheetTable,
  WorkbookPerson,
} from "../workbook.js";
import type { WorkbookTheme } from "../workbook-theme.js";
import { WorkbookDomainError as DomainError } from "../errors.js";

export const CURRENT_SNAPSHOT_VERSION = 116 as const;

export type CellSnapshot = {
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

export type DefinedNameSnapshot = DefinedName;

export type SheetSnapshot = {
  id: string;
  name: string;
  properties: SheetProperties;
  cells: CellSnapshot[];
  rowHeights: SheetSparseDimension[];
  columnWidths: SheetSparseDimension[];
  rowStyles?: Array<{ index: number; style: CellStyle }>;
  columnStyles?: Array<{ index: number; style: CellStyle }>;
  defaultStyle?: CellStyle;
  hiddenRows?: number[];
  hiddenColumns?: number[];
  defaultRowHeight?: number;
  defaultColumnWidth?: number;
  freezePanes: FreezePanes;
  filter: SheetFilter | null;
  mergedCells: CellRange[];
  floatingImages: FloatingImage[];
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
  dashboard?: SheetDashboard;
};

export type WorkbookSnapshot = {
  version: typeof CURRENT_SNAPSHOT_VERSION;
  id: string;
  activeSheetId: string;
  structureProtected?: boolean;
  structurePassword?: ProtectionPassword;
  dateSystem: ExcelDateSystem;
  calculation: WorkbookCalculationSettings;
  theme: WorkbookTheme;
  sheets: SheetSnapshot[];
  definedNames: DefinedNameSnapshot[];
  tableStyles?: TableStyleDefinition[];
  defaultTableStyleId?: string;
  pivotTableStyles?: PivotTableStyleDefinition[];
  defaultPivotTableStyleId?: string;
  cellStyles?: CellStyleDefinition[];
  watermarkPresets: WatermarkPreset[];
  persons?: WorkbookPerson[];
};

export type UnknownRecord = Record<string, unknown>;

export function failSnapshot(path: string, reason: string): never {
  const error: WorkbookDomainError = new DomainError(
    { code: "invalid_snapshot", details: { path, reason } },
    `Invalid workbook snapshot at ${path}: ${reason}`,
  );
  throw error;
}

export function asRecord(value: unknown, path: string): UnknownRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return failSnapshot(path, "Expected an object.");
  }
  return value as UnknownRecord;
}

export function asArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) {
    return failSnapshot(path, "Expected an array.");
  }
  return value;
}

export function asIdentifier(value: unknown, path: string): string {
  if (typeof value !== "string" || !value.trim()) {
    return failSnapshot(path, "Expected a non-empty string.");
  }
  return value;
}

export function asInteger(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    return failSnapshot(path, "Expected a safe integer.");
  }
  return value;
}

export function parseAddress(value: unknown, path: string): CellAddress {
  const record = asRecord(value, path);
  return {
    row: asInteger(record.row, `${path}.row`),
    column: asInteger(record.column, `${path}.column`),
  };
}

export function parseRange(value: unknown, path: string): CellRange {
  const record = asRecord(value, path);
  return {
    start: parseAddress(record.start, `${path}.start`),
    end: parseAddress(record.end, `${path}.end`),
  };
}
