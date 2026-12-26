import { readonly, shallowRef } from "vue";
import {
  DEFAULT_CELL_VERTICAL_ALIGNMENT,
  type VerticalCellAlignment,
} from "@sheetcraft/core/style";
import {
  DEFAULT_COLUMN_WIDTH,
  DEFAULT_ROW_HEIGHT,
  MAX_COLUMN_WIDTH,
  MAX_ROW_HEIGHT,
  MIN_COLUMN_WIDTH,
  MIN_ROW_HEIGHT,
  type Sheet,
  type Workbook,
} from "@sheetcraft/core/workbook";
import { getLocalStorage } from "../storage/localStorage";

export type SheetDefaultsPresetId = "wps" | "excel" | "comfortable";

export type SheetDefaultsConfig = Readonly<{
  preset: SheetDefaultsPresetId;
  defaultColumnWidth: number;
  defaultRowHeight: number;
  defaultVerticalAlign: VerticalCellAlignment;
  rowHeaderBaseWidth: number;
  rowHeaderDigitStep: number;
  columnHeaderHeight: number;
}>;

export const DEFAULT_SHEET_DEFAULTS_PRESET: SheetDefaultsPresetId = "wps";
export const SHEET_DEFAULTS_STORAGE_KEY = "sheetcraft:sheet-defaults";

export const SHEET_DEFAULTS_PRESETS: Readonly<Record<SheetDefaultsPresetId, SheetDefaultsConfig>> =
  {
    wps: {
      preset: "wps",
      defaultColumnWidth: 72,
      defaultRowHeight: 22,
      defaultVerticalAlign: "middle",
      rowHeaderBaseWidth: 36,
      rowHeaderDigitStep: 7,
      columnHeaderHeight: 24,
    },
    excel: {
      preset: "excel",
      defaultColumnWidth: 64,
      defaultRowHeight: 20,
      defaultVerticalAlign: "bottom",
      rowHeaderBaseWidth: 36,
      rowHeaderDigitStep: 7,
      columnHeaderHeight: 22,
    },
    comfortable: {
      preset: "comfortable",
      defaultColumnWidth: 96,
      defaultRowHeight: 24,
      defaultVerticalAlign: "middle",
      rowHeaderBaseWidth: 48,
      rowHeaderDigitStep: 7,
      columnHeaderHeight: 28,
    },
  };

const VERTICAL_ALIGNMENTS = new Set<VerticalCellAlignment>([
  "top",
  "middle",
  "bottom",
  "justify",
  "distributed",
]);

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function normalizePresetId(value: unknown): SheetDefaultsPresetId {
  if (value === "wps" || value === "excel" || value === "comfortable") return value;
  return DEFAULT_SHEET_DEFAULTS_PRESET;
}

function normalizeConfig(value: unknown): SheetDefaultsConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...SHEET_DEFAULTS_PRESETS[DEFAULT_SHEET_DEFAULTS_PRESET] };
  }
  const raw = value as Record<string, unknown>;
  const preset = normalizePresetId(raw.preset);
  const base = SHEET_DEFAULTS_PRESETS[preset];
  const verticalAlign =
    typeof raw.defaultVerticalAlign === "string" &&
    VERTICAL_ALIGNMENTS.has(raw.defaultVerticalAlign as VerticalCellAlignment)
      ? (raw.defaultVerticalAlign as VerticalCellAlignment)
      : (base.defaultVerticalAlign ?? DEFAULT_CELL_VERTICAL_ALIGNMENT);
  return {
    preset,
    defaultColumnWidth: clampInt(
      raw.defaultColumnWidth,
      MIN_COLUMN_WIDTH,
      MAX_COLUMN_WIDTH,
      base.defaultColumnWidth,
    ),
    defaultRowHeight: clampInt(
      raw.defaultRowHeight,
      MIN_ROW_HEIGHT,
      MAX_ROW_HEIGHT,
      base.defaultRowHeight,
    ),
    defaultVerticalAlign: verticalAlign,
    rowHeaderBaseWidth: clampInt(raw.rowHeaderBaseWidth, 24, 96, base.rowHeaderBaseWidth),
    rowHeaderDigitStep: clampInt(raw.rowHeaderDigitStep, 4, 16, base.rowHeaderDigitStep),
    columnHeaderHeight: clampInt(raw.columnHeaderHeight, 18, 48, base.columnHeaderHeight),
  };
}

export function getSheetDefaultsConfig(): SheetDefaultsConfig {
  try {
    const raw = getLocalStorage()?.getItem(SHEET_DEFAULTS_STORAGE_KEY);
    if (!raw) return { ...SHEET_DEFAULTS_PRESETS[DEFAULT_SHEET_DEFAULTS_PRESET] };
    return normalizeConfig(JSON.parse(raw));
  } catch {
    return { ...SHEET_DEFAULTS_PRESETS[DEFAULT_SHEET_DEFAULTS_PRESET] };
  }
}

function persistSheetDefaultsConfig(config: SheetDefaultsConfig): void {
  try {
    getLocalStorage()?.setItem(SHEET_DEFAULTS_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage unavailability or quota failures; in-memory preference remains active.
  }
}

const activeConfig = shallowRef<SheetDefaultsConfig>(getSheetDefaultsConfig());

export function useSheetDefaults() {
  function setPreset(preset: SheetDefaultsPresetId): SheetDefaultsConfig {
    const next = { ...SHEET_DEFAULTS_PRESETS[preset] };
    activeConfig.value = next;
    persistSheetDefaultsConfig(next);
    return next;
  }

  function updateConfig(patch: Partial<SheetDefaultsConfig>): SheetDefaultsConfig {
    const next = normalizeConfig({ ...activeConfig.value, ...patch });
    activeConfig.value = next;
    persistSheetDefaultsConfig(next);
    return next;
  }

  function resetDefaults(): SheetDefaultsConfig {
    const next = { ...SHEET_DEFAULTS_PRESETS[DEFAULT_SHEET_DEFAULTS_PRESET] };
    activeConfig.value = next;
    try {
      getLocalStorage()?.removeItem(SHEET_DEFAULTS_STORAGE_KEY);
    } catch {
      // Ignore storage failures.
    }
    return next;
  }

  return {
    config: readonly(activeConfig),
    setPreset,
    updateConfig,
    resetDefaults,
  };
}

/** Widens the row header by `rowHeaderDigitStep` px per digit beyond 3 digits. */
export function getDynamicRowHeaderWidth(
  maxRowNumber: number,
  config?: Pick<SheetDefaultsConfig, "rowHeaderBaseWidth" | "rowHeaderDigitStep">,
): number {
  const base = config?.rowHeaderBaseWidth ?? SHEET_DEFAULTS_PRESETS.wps.rowHeaderBaseWidth;
  const step = config?.rowHeaderDigitStep ?? SHEET_DEFAULTS_PRESETS.wps.rowHeaderDigitStep;
  const digits = String(Math.max(1, Math.floor(maxRowNumber))).length;
  return digits <= 3 ? base : base + (digits - 3) * step;
}

export function isUntouchedBlankSheet(sheet: Sheet): boolean {
  return (
    sheet.cells.size === 0 &&
    sheet.rowHeights.size === 0 &&
    sheet.columnWidths.size === 0 &&
    (sheet.drawings?.length ?? 0) === 0 &&
    sheet.floatingImages.length === 0 &&
    (sheet.defaultRowHeight === undefined || sheet.defaultRowHeight === DEFAULT_ROW_HEIGHT) &&
    (sheet.defaultColumnWidth === undefined || sheet.defaultColumnWidth === DEFAULT_COLUMN_WIDTH)
  );
}

export function applySheetDefaultsToSheet(
  sheet: Sheet,
  config: SheetDefaultsConfig = getSheetDefaultsConfig(),
): Sheet {
  sheet.defaultColumnWidth = config.defaultColumnWidth;
  sheet.defaultRowHeight = config.defaultRowHeight;
  return sheet;
}

export function applySheetDefaultsToWorkbook(
  workbook: Workbook,
  config: SheetDefaultsConfig = getSheetDefaultsConfig(),
): Workbook {
  for (const sheet of workbook.sheets.values()) {
    applySheetDefaultsToSheet(sheet, config);
  }
  return workbook;
}
