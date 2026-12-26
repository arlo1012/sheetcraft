import {
  normalizeWorkbookCalculationSettings,
  type WorkbookCalculationSettings,
} from "../calculation.js";
import {
  cloneCellStyleDefinition,
  normalizeWorkbookCellStyles,
  type CellStyleDefinition,
} from "../cell-styles.js";
import { normalizeDashboard } from "../dashboard.js";
import { normalizeExcelDateSystem, type ExcelDateSystem } from "../formula/date-system.js";
import { parseA1FormulaReference } from "../formula/reference-model.js";
import { cloneWatermarkPresets, normalizeWatermarkPresets } from "../page-decoration.js";
import {
  clonePivotTableStyleDefinition,
  type PivotTableStyleDefinition,
} from "../pivot-table-styles.js";
import { normalizeProtectionPassword, type ProtectionPassword } from "../protection-password.js";
import { cloneTableStyleDefinition, type TableStyleDefinition } from "../table-styles.js";
import {
  cloneWorkbookPersons,
  createSheetSparseState,
  DEFAULT_COLUMN_WIDTH,
  DEFAULT_ROW_HEIGHT,
  getWorkbookSheets,
  normalizePivotTableStyleDefinition,
  normalizeTableStyleDefinition,
  normalizeWorkbookPersons,
  type DefinedName,
  type Sheet,
  type Workbook,
  type WorkbookPerson,
} from "../workbook.js";
import {
  cloneWorkbookTheme,
  normalizeWorkbookTheme,
  type WorkbookTheme,
} from "../workbook-theme.js";
import { parseSheetSnapshot } from "./metadata.js";
import { migrateWorkbookSnapshot } from "./migrations.js";
import {
  asArray,
  asIdentifier,
  asRecord,
  CURRENT_SNAPSHOT_VERSION,
  failSnapshot,
  parseAddress,
  type SheetSnapshot,
  type WorkbookSnapshot,
} from "./schema.js";

function isSnapshotDefinedName(name: string): boolean {
  return (
    /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) &&
    !parseA1FormulaReference(name) &&
    !/^R\d+C\d+$/i.test(name) &&
    !/^(TRUE|FALSE)$/i.test(name)
  );
}

function parseDefinedNames(value: unknown, sheetIds: Set<string>): Map<string, DefinedName> {
  const names = new Map<string, DefinedName>();
  const keys = new Set<string>();
  for (const [index, candidate] of asArray(value, "$.definedNames").entries()) {
    const path = `$.definedNames[${index}]`;
    const record = asRecord(candidate, path);
    const id = asIdentifier(record.id, `${path}.id`);
    const name = asIdentifier(record.name, `${path}.name`);
    if (!isSnapshotDefinedName(name)) return failSnapshot(`${path}.name`, "Invalid name.");
    const scopeSheetId =
      record.scopeSheetId === undefined
        ? undefined
        : asIdentifier(record.scopeSheetId, `${path}.scopeSheetId`);
    if (scopeSheetId && !sheetIds.has(scopeSheetId)) {
      return failSnapshot(`${path}.scopeSheetId`, "Sheet does not exist.");
    }
    const comment = record.comment;
    if (comment !== undefined && (typeof comment !== "string" || comment.length > 255)) {
      return failSnapshot(`${path}.comment`, "Expected a string no longer than 255 characters.");
    }
    const reference = asRecord(record.reference, `${path}.reference`);
    const referenceSheetId = asIdentifier(reference.sheetId, `${path}.reference.sheetId`);
    if (!sheetIds.has(referenceSheetId)) {
      return failSnapshot(`${path}.reference.sheetId`, "Sheet does not exist.");
    }
    const definition: DefinedName = {
      id,
      name,
      ...(scopeSheetId ? { scopeSheetId } : {}),
      ...(comment !== undefined ? { comment } : {}),
      reference: {
        sheetId: referenceSheetId,
        start: parseAddress(reference.start, `${path}.reference.start`),
        end: parseAddress(reference.end, `${path}.reference.end`),
      },
    };
    const key = `${scopeSheetId ?? "workbook"}:${name.toUpperCase()}`;
    if (names.has(id) || keys.has(key)) return failSnapshot(path, "Duplicate defined name.");
    names.set(id, definition);
    keys.add(key);
  }
  return names;
}

export function serializeSheet(sheet: Sheet): SheetSnapshot {
  const {
    drawings,
    pivotTables,
    defaultRowHeight,
    rowStyles,
    columnStyles,
    defaultStyle,
    cells,
    ...state
  } = createSheetSparseState(sheet);
  return {
    ...(sheet.dashboard ? { dashboard: normalizeDashboard(sheet.dashboard) } : {}),
    ...(drawings?.length ? { drawings } : {}),
    ...(pivotTables?.length ? { pivotTables } : {}),
    id: sheet.id,
    name: sheet.name,
    properties: { ...sheet.properties },
    cells,
    ...state,
    ...(rowStyles?.length ? { rowStyles } : {}),
    ...(columnStyles?.length ? { columnStyles } : {}),
    ...(defaultStyle ? { defaultStyle } : {}),
    ...(defaultRowHeight !== undefined && defaultRowHeight !== DEFAULT_ROW_HEIGHT
      ? { defaultRowHeight }
      : {}),
    hiddenRows: state.hiddenRows ?? [],
    hiddenColumns: state.hiddenColumns ?? [],
    defaultColumnWidth: state.defaultColumnWidth ?? DEFAULT_COLUMN_WIDTH,
  };
}

export function deserializeSheet(value: unknown): Sheet {
  return parseSheetSnapshot(value, "$");
}

export type SerializeWorkbookAsyncOptions = {
  /** Time budget in ms before yielding between sheets (default 8). */
  yieldBudgetMs?: number;
  /** Optional callback returning true to abort serialization early when a newer edit supersedes it. */
  shouldAbort?: () => boolean;
  /** Optional custom yield function (defaults to `setTimeout(0)`). */
  yieldToMain?: () => Promise<void>;
};

const DEFAULT_SERIALIZATION_YIELD_BUDGET_MS = 8;

function defaultYieldToMain(): Promise<void> {
  const host = globalThis as unknown as {
    setTimeout?: (callback: () => void, ms: number) => unknown;
  };
  if (typeof host.setTimeout === "function") {
    return new Promise<void>((resolve) => {
      host.setTimeout!(resolve, 0);
    });
  }
  return Promise.resolve();
}

function getMonotonicNow(): number {
  const host = globalThis as unknown as {
    performance?: { now?: () => number };
  };
  return typeof host.performance?.now === "function" ? host.performance.now() : Date.now();
}

function buildWorkbookSnapshot(workbook: Workbook, sheets: SheetSnapshot[]): WorkbookSnapshot {
  return {
    version: CURRENT_SNAPSHOT_VERSION,
    ...(workbook.structureProtected ? { structureProtected: true } : {}),
    ...(workbook.structurePassword
      ? { structurePassword: normalizeProtectionPassword(workbook.structurePassword) }
      : {}),
    calculation: normalizeWorkbookCalculationSettings(workbook.calculation),
    theme: cloneWorkbookTheme(workbook.theme),
    dateSystem: normalizeExcelDateSystem(workbook.dateSystem),
    id: workbook.id,
    activeSheetId: workbook.activeSheetId,
    sheets,
    definedNames: [...workbook.definedNames.values()].map((definition) => ({
      ...definition,
      reference: {
        sheetId: definition.reference.sheetId,
        start: { ...definition.reference.start },
        end: { ...definition.reference.end },
      },
    })),
    tableStyles: (workbook.tableStyles ?? []).map(cloneTableStyleDefinition),
    ...(workbook.defaultTableStyleId ? { defaultTableStyleId: workbook.defaultTableStyleId } : {}),
    pivotTableStyles: (workbook.pivotTableStyles ?? []).map(clonePivotTableStyleDefinition),
    ...(workbook.defaultPivotTableStyleId
      ? { defaultPivotTableStyleId: workbook.defaultPivotTableStyleId }
      : {}),
    cellStyles: (workbook.cellStyles ?? []).map(cloneCellStyleDefinition),
    watermarkPresets: cloneWatermarkPresets(workbook.watermarkPresets),
    ...(workbook.persons?.length ? { persons: cloneWorkbookPersons(workbook.persons) } : {}),
  };
}

export function serializeWorkbook(workbook: Workbook): WorkbookSnapshot {
  const sheets = getWorkbookSheets(workbook).map(serializeSheet);
  return buildWorkbookSnapshot(workbook, sheets);
}

/**
 * Cooperatively serializes a workbook sheet-by-sheet, yielding back to the event
 * loop once `yieldBudgetMs` elapses so large workbooks do not block input frames.
 * Returns `null` if `shouldAbort` reports that a newer edit superseded this snapshot.
 */
export async function serializeWorkbookAsync(
  workbook: Workbook,
  options?: SerializeWorkbookAsyncOptions,
): Promise<WorkbookSnapshot | null> {
  const shouldAbort = options?.shouldAbort;
  if (shouldAbort?.()) {
    return null;
  }
  const yieldBudgetMs = options?.yieldBudgetMs ?? DEFAULT_SERIALIZATION_YIELD_BUDGET_MS;
  const yieldToMain = options?.yieldToMain ?? defaultYieldToMain;
  const sourceSheets = getWorkbookSheets(workbook);
  const sheets: SheetSnapshot[] = [];
  let sliceStart = getMonotonicNow();

  for (let index = 0; index < sourceSheets.length; index += 1) {
    if (index > 0 && getMonotonicNow() - sliceStart >= yieldBudgetMs) {
      await yieldToMain();
      if (shouldAbort?.()) {
        return null;
      }
      sliceStart = getMonotonicNow();
    }
    sheets.push(serializeSheet(sourceSheets[index]!));
  }

  if (shouldAbort?.()) {
    return null;
  }
  return buildWorkbookSnapshot(workbook, sheets);
}

export function deserializeWorkbook(value: unknown): Workbook {
  const record = asRecord(value, "$.");
  const migrated = migrateWorkbookSnapshot(record);

  const id = asIdentifier(migrated.id, "$.id");
  const activeSheetId = asIdentifier(migrated.activeSheetId, "$.activeSheetId");
  const sheetValues = asArray(migrated.sheets, "$.sheets");
  if (sheetValues.length === 0) {
    return failSnapshot("$.sheets", "A workbook must contain at least one sheet.");
  }

  const structurePassword = normalizeProtectionPassword(
    migrated.structurePassword as ProtectionPassword | undefined,
  );
  if (
    migrated.structureProtected !== undefined &&
    typeof migrated.structureProtected !== "boolean"
  ) {
    return failSnapshot("$.structureProtected", "Expected a boolean.");
  }

  let dateSystem: ExcelDateSystem;
  try {
    dateSystem = normalizeExcelDateSystem(migrated.dateSystem);
  } catch {
    return failSnapshot("$.dateSystem", "Expected '1900' or '1904'.");
  }

  const sheets = sheetValues.map((sheet, index) => parseSheetSnapshot(sheet, `$.sheets[${index}]`));
  const sheetIds = new Set<string>();
  const sheetNames = new Set<string>();
  for (const sheet of sheets) {
    if (sheetIds.has(sheet.id)) {
      return failSnapshot("$.sheets", `Duplicate sheet ID ${sheet.id}.`);
    }
    sheetIds.add(sheet.id);
    const normalizedName = sheet.name.toLowerCase();
    if (sheetNames.has(normalizedName)) {
      return failSnapshot("$.sheets", `Duplicate sheet name ${sheet.name}.`);
    }
    sheetNames.add(normalizedName);
  }

  for (const sheet of sheets) {
    for (const cell of sheet.cells.values()) {
      const spark = cell.sparkline;
      if (spark?.source && spark.sourceSheetId && !sheetIds.has(spark.sourceSheetId)) {
        return failSnapshot("$.sheets", "Missing sparkline data source worksheet.");
      }
      if (spark?.dateRange && spark.dateSheetId && !sheetIds.has(spark.dateSheetId)) {
        return failSnapshot("$.sheets", "Missing sparkline date source worksheet.");
      }
    }
  }

  if (!sheetIds.has(activeSheetId)) {
    return failSnapshot("$.activeSheetId", `Sheet ${activeSheetId} does not exist.`);
  }
  if (sheets.every((sheet) => sheet.properties.hidden)) {
    return failSnapshot("$.sheets", "A workbook must contain a visible sheet.");
  }
  if (sheets.find((sheet) => sheet.id === activeSheetId)?.properties.hidden) {
    return failSnapshot("$.activeSheetId", "The active sheet cannot be hidden.");
  }

  const definedNames = parseDefinedNames(migrated.definedNames, sheetIds);

  let calculation: WorkbookCalculationSettings;
  const settings = asRecord(migrated.calculation, "$.calculation");
  try {
    calculation = normalizeWorkbookCalculationSettings(settings as WorkbookCalculationSettings);
  } catch (error) {
    return failSnapshot(
      "$.calculation",
      error instanceof Error ? error.message : "Invalid calculation settings.",
    );
  }

  let theme: WorkbookTheme;
  try {
    theme = normalizeWorkbookTheme(migrated.theme as WorkbookTheme);
  } catch (error) {
    return failSnapshot(
      "$.theme",
      error instanceof Error ? error.message : "Invalid workbook theme.",
    );
  }

  const tableStyles =
    migrated.tableStyles !== undefined
      ? asArray(migrated.tableStyles, "$.tableStyles").map((style, index) => {
          try {
            return normalizeTableStyleDefinition(style as TableStyleDefinition);
          } catch (error) {
            return failSnapshot(
              `$.tableStyles[${index}]`,
              error instanceof Error ? error.message : "Invalid table style.",
            );
          }
        })
      : [];

  const pivotTableStyles =
    migrated.pivotTableStyles !== undefined
      ? asArray(migrated.pivotTableStyles, "$.pivotTableStyles").map((style, index) => {
          try {
            return normalizePivotTableStyleDefinition(style as PivotTableStyleDefinition);
          } catch (error) {
            return failSnapshot(
              `$.pivotTableStyles[${index}]`,
              error instanceof Error ? error.message : "Invalid pivot table style.",
            );
          }
        })
      : [];

  const cellStyles =
    migrated.cellStyles !== undefined
      ? (() => {
          try {
            return normalizeWorkbookCellStyles(
              asArray(migrated.cellStyles, "$.cellStyles") as CellStyleDefinition[],
            );
          } catch (error) {
            return failSnapshot(
              "$.cellStyles",
              error instanceof Error ? error.message : "Invalid cell styles.",
            );
          }
        })()
      : [];

  let watermarkPresets: ReturnType<typeof normalizeWatermarkPresets>;
  try {
    watermarkPresets = normalizeWatermarkPresets(migrated.watermarkPresets);
  } catch (error) {
    return failSnapshot(
      "$.watermarkPresets",
      error instanceof Error ? error.message : "Invalid watermark presets.",
    );
  }

  let persons: WorkbookPerson[] | undefined;
  try {
    persons = normalizeWorkbookPersons(migrated.persons);
  } catch (error) {
    return failSnapshot(
      "$.persons",
      error instanceof Error ? error.message : "Invalid workbook persons.",
    );
  }

  return {
    id,
    ...(migrated.structureProtected ? { structureProtected: true } : {}),
    ...(structurePassword ? { structurePassword } : {}),
    dateSystem,
    calculation,
    theme,
    activeSheetId,
    sheets: new Map(sheets.map((sheet) => [sheet.id, sheet])),
    definedNames,
    tableStyles,
    pivotTableStyles,
    cellStyles,
    watermarkPresets,
    ...(persons?.length ? { persons } : {}),
    ...(typeof migrated.defaultTableStyleId === "string"
      ? { defaultTableStyleId: migrated.defaultTableStyleId }
      : {}),
    ...(typeof migrated.defaultPivotTableStyleId === "string"
      ? { defaultPivotTableStyleId: migrated.defaultPivotTableStyleId }
      : {}),
  };
}
