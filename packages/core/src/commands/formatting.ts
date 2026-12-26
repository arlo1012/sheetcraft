import { normalizeCommandCellContent } from "./values.js";
import { areCellImagesEqual } from "../cell-picture-frame.js";
import type { CellContent, CellTextFontRun, CellTextRunStyle } from "../formula/types.js";
import {
  CELL_TEXT_RUN_STYLE_KEYS,
  areCellTextFontRunsEqual,
  normalizeCellTextFontRuns,
} from "../text-font-runs.js";
import {
  MAX_CELL_STYLE_PATCH_CELLS,
  MAX_CELL_INDENT,
  MAX_NUMBER_FORMAT_FRACTION_DIGITS,
  MIN_CELL_INDENT,
  MIN_NUMBER_FORMAT_FRACTION_DIGITS,
  areCellStylesEqual,
  cloneCellStyle,
  normalizeCellBorderFormatPatch,
  mergeCellStyle,
  normalizeCellBorderAction,
  normalizeCellStyle,
  normalizeCellStylePatch,
  normalizeDirectCellStylePatch,
  type CellBorderAction,
  type CellBorder,
  type CellBorderFormatPatch,
  type CellStyle,
  type CellStylePatch,
  type CellNumberFormat,
} from "../style.js";
import { classifyStyleRange, isCellStyleRangeSupported } from "../style-state.js";
import {
  applyCellStyleIncludes,
  getCellStyleDefinitionPatch,
  getCellStylePatchIncludes,
  normalizeCellStyleIncludes,
  type CellStyleDefinition,
} from "../cell-styles.js";
import { cloneCellSparkline } from "../sparklines.js";
import {
  cloneCellContent,
  cloneCellHyperlink,
  cloneCellNamedStyleBinding,
  cloneCellNote,
  cloneCellThreadedComments,
  createCellKey,
  getAxisBaseStyle,
  getCellStyle,
  getCellStyleReset,
  getCellContent,
  getEffectiveCellStyle,
  setCellContent,
  getCellNamedStyle,
  setCellNamedStyle,
  setColumnStyle,
  setDefaultSheetStyle,
  setRowStyle,
  type CellAddress,
  type CellRange,
  type Workbook,
  type Sheet,
} from "../workbook.js";
import { MergedCellRangeResolver } from "../merged-cells.js";
import {
  getExactCellBorderPatch,
  getExplicitCellBorderPatch,
  getCellBorderTargetKey,
  reconcileCellBorderTargets,
  type CellBorderPatch,
  type CellBorderSide,
} from "./borders.js";
import type {
  ApplyCellBordersCommand,
  ApplyCellFormatCommand,
  AdjustCellIndentCommand,
  AdjustCellNumberFormatDecimalsCommand,
  ApplyCellStyleCommand,
  CellFormatChange,
  MoveCellRangeDeltaCell,
  RestoreCellStylesCommand,
  RestoreMergedCellsCommand,
} from "./contracts.js";
import {
  applyMergeCellsCommand,
  applyRestoreMergedCellsCommand,
  applyUnmergeCellsCommand,
} from "./metadata.js";
import {
  assertCellAddress,
  assertCellRange,
  getSheetOrThrow,
  invalidCommandPayload,
  normalizeRange,
  validateCommandPayload,
} from "./helpers.js";

function assertSupportedRange(range: CellRange): void {
  if (!isCellStyleRangeSupported(range)) {
    const rowCount = range.end.row - range.start.row + 1;
    const columnCount = range.end.column - range.start.column + 1;
    throw invalidCommandPayload(
      "range",
      rowCount * columnCount,
      `Cell style changes are limited to ${MAX_CELL_STYLE_PATCH_CELLS} cells per command.`,
    );
  }
}

function assertBoundedCellRange(range: CellRange): void {
  const rowCount = range.end.row - range.start.row + 1;
  const columnCount = range.end.column - range.start.column + 1;
  if (rowCount * columnCount > MAX_CELL_STYLE_PATCH_CELLS) {
    throw invalidCommandPayload(
      "range",
      rowCount * columnCount,
      `Cell style changes are limited to ${MAX_CELL_STYLE_PATCH_CELLS} cells per command.`,
    );
  }
}

export function createApplyCellStyleCommand(
  sheetId: string,
  range: CellRange,
  patch: CellStylePatch | CellStyleDefinition,
): ApplyCellStyleCommand {
  const normalizedRange = normalizeRange(range);
  assertCellRange(normalizedRange);
  assertSupportedRange(normalizedRange);
  const definition =
    "category" in patch && "style" in patch ? (patch as CellStyleDefinition) : undefined;
  const normalizedPatch = validateCommandPayload("patch", patch, () =>
    definition
      ? normalizeCellStylePatch(getCellStyleDefinitionPatch(definition))
      : normalizeDirectCellStylePatch(patch as CellStylePatch),
  );
  const includes = definition
    ? definition.includes === undefined
      ? getCellStylePatchIncludes(normalizedPatch)
      : normalizeCellStyleIncludes(definition.includes)
    : undefined;
  return {
    type: "applyCellStyle",
    sheetId,
    range: normalizedRange,
    patch: normalizedPatch,
    ...(definition ? { styleId: definition.id, includes } : {}),
  };
}

export function createApplyCellBordersCommand(
  sheetId: string,
  range: CellRange,
  action: CellBorderAction,
): ApplyCellBordersCommand {
  const normalizedRange = normalizeRange(range);
  assertCellRange(normalizedRange);
  assertSupportedRange(normalizedRange);
  return {
    type: "applyCellBorders",
    sheetId,
    range: normalizedRange,
    action: validateCommandPayload("action", action, () => normalizeCellBorderAction(action)),
  };
}

function normalizeCellFormatChange(change: CellFormatChange): CellFormatChange {
  if (!change || typeof change !== "object") {
    throw new TypeError("Cell format change must be an object.");
  }
  const normalized: CellFormatChange = {};
  if ("style" in change && change.style !== undefined) {
    normalized.style = normalizeDirectCellStylePatch(change.style);
  }
  if ("borders" in change && change.borders !== undefined) {
    if (!Array.isArray(change.borders)) {
      throw new TypeError("Cell format borders must be an array.");
    }
    normalized.borders = change.borders.map((action) => normalizeCellBorderAction(action));
  }
  if ("borderFormat" in change && change.borderFormat !== undefined) {
    normalized.borderFormat = normalizeCellBorderFormatPatch(change.borderFormat);
  }
  if ("merge" in change && change.merge !== undefined) {
    if (typeof change.merge !== "boolean")
      throw new TypeError("Cell format merge must be a boolean.");
    normalized.merge = change.merge;
  }
  if (
    !normalized.style &&
    !normalized.borders &&
    !normalized.borderFormat &&
    normalized.merge === undefined
  ) {
    throw new TypeError(
      "Cell format change must contain a style, borders, border format, or merge state.",
    );
  }
  return normalized;
}

export function createApplyCellFormatCommand(
  sheetId: string,
  range: CellRange,
  change: CellFormatChange,
): ApplyCellFormatCommand {
  const normalizedRange = normalizeRange(range);
  assertCellRange(normalizedRange);
  assertSupportedRange(normalizedRange);
  return {
    type: "applyCellFormat",
    sheetId,
    range: normalizedRange,
    change: validateCommandPayload("change", change, () => normalizeCellFormatChange(change)),
  };
}

export function createAdjustCellNumberFormatDecimalsCommand(
  sheetId: string,
  range: CellRange,
  delta: -1 | 1,
): AdjustCellNumberFormatDecimalsCommand {
  const normalizedRange = normalizeRange(range);
  assertCellRange(normalizedRange);
  assertSupportedRange(normalizedRange);
  if (delta !== -1 && delta !== 1) {
    throw invalidCommandPayload("delta", delta, "Number format decimal delta must be -1 or 1.");
  }
  return { type: "adjustCellNumberFormatDecimals", sheetId, range: normalizedRange, delta };
}

export function createAdjustCellIndentCommand(
  sheetId: string,
  range: CellRange,
  delta: -1 | 1,
): AdjustCellIndentCommand {
  const normalizedRange = normalizeRange(range);
  assertCellRange(normalizedRange);
  assertSupportedRange(normalizedRange);
  if (delta !== -1 && delta !== 1) {
    throw invalidCommandPayload("delta", delta, "Cell indent delta must be -1 or 1.");
  }
  return { type: "adjustCellIndent", sheetId, range: normalizedRange, delta };
}

export function createRestoreCellStylesCommand(
  sheetId: string,
  changes: readonly RestoreCellStylesCommand["changes"][number][],
  options?: {
    reconcileBorders?: boolean;
    rowStyles?: Array<{ index: number; style: CellStyle | null }>;
    columnStyles?: Array<{ index: number; style: CellStyle | null }>;
    hasDefaultStyle?: boolean;
    defaultStyle?: CellStyle | null;
  },
): RestoreCellStylesCommand {
  return {
    type: "restoreCellStyles",
    sheetId,
    changes: validateCommandPayload("changes", changes, () =>
      changes.map((change) => ({
        address: { ...change.address },
        ...("content" in change
          ? { content: normalizeCommandCellContent(change.content ?? null, "changes.content") }
          : {}),
        style:
          validateCommandPayload("changes.style", change.style, () =>
            cloneCellStyle(change.style ?? undefined),
          ) ?? null,
        ...(change.styleReset ? { styleReset: true } : {}),
        ...("namedStyle" in change
          ? {
              namedStyle:
                validateCommandPayload("changes.namedStyle", change.namedStyle, () =>
                  cloneCellNamedStyleBinding(change.namedStyle),
                ) ?? null,
            }
          : {}),
      })),
    ),
    ...(options?.reconcileBorders ? { reconcileBorders: true } : {}),
    ...(options?.rowStyles?.length
      ? {
          rowStyles: options.rowStyles.map((entry) => ({
            index: entry.index,
            style: cloneCellStyle(entry.style ?? undefined) ?? null,
          })),
        }
      : {}),
    ...(options?.columnStyles?.length
      ? {
          columnStyles: options.columnStyles.map((entry) => ({
            index: entry.index,
            style: cloneCellStyle(entry.style ?? undefined) ?? null,
          })),
        }
      : {}),
    ...(options?.hasDefaultStyle
      ? { defaultStyle: cloneCellStyle(options.defaultStyle ?? undefined) ?? null }
      : {}),
  };
}

function rollbackStyleChanges(
  sheet: Sheet,
  changes: readonly RestoreCellStylesCommand["changes"][number][],
): void {
  for (let index = changes.length - 1; index >= 0; index -= 1) {
    const change = changes[index]!;
    setCellNamedStyle(
      sheet,
      change.address,
      change.style,
      change.namedStyle ?? null,
      change.styleReset,
    );
    if ("content" in change) {
      setCellContent(sheet, change.address, change.content ?? null);
    }
  }
}

const FONT_GROUP_RUN_STYLE_KEYS: ReadonlySet<keyof CellTextRunStyle> = new Set(
  CELL_TEXT_RUN_STYLE_KEYS,
);

function getStrippedFontRunStyleKeys(patch: CellStylePatch): ReadonlySet<keyof CellTextRunStyle> {
  const stripped = new Set<keyof CellTextRunStyle>();
  for (const key of CELL_TEXT_RUN_STYLE_KEYS) {
    if (key in patch) stripped.add(key);
  }
  if ("fontFamily" in patch || "fontTheme" in patch) {
    stripped.add("fontFamily");
    stripped.add("fontTheme");
  }
  if ("textColor" in patch || "textColorTheme" in patch) {
    stripped.add("textColor");
    stripped.add("textColorTheme");
  }
  return stripped;
}

function stripCellContentFontRunKeys(
  content: CellContent | null,
  strippedKeys: ReadonlySet<keyof CellTextRunStyle>,
): CellContent | null {
  if (
    strippedKeys.size === 0 ||
    content?.kind !== "literal" ||
    typeof content.value !== "string" ||
    !content.fontRuns?.length
  ) {
    return null;
  }
  const candidateRuns: CellTextFontRun[] = [];
  for (const run of content.fontRuns) {
    const remaining: { start: number; end: number } & {
      -readonly [K in keyof CellTextRunStyle]?: CellTextRunStyle[K];
    } = { start: run.start, end: run.end };
    for (const key of CELL_TEXT_RUN_STYLE_KEYS) {
      if (strippedKeys.has(key) || run[key] === undefined) continue;
      if (key === "textColorTheme" && run.textColorTheme) {
        remaining.textColorTheme = { ...run.textColorTheme };
      } else {
        Object.assign(remaining, { [key]: run[key] });
      }
    }
    candidateRuns.push(remaining);
  }
  const nextRuns = normalizeCellTextFontRuns(content.value, candidateRuns);
  if (areCellTextFontRunsEqual(content.fontRuns, nextRuns)) return null;
  return {
    kind: "literal",
    value: content.value,
    ...(nextRuns ? { fontRuns: nextRuns } : {}),
  };
}

function parseCellKeyLocal(key: string): CellAddress {
  const sep = key.indexOf(":");
  return { row: Number(key.slice(0, sep)), column: Number(key.slice(sep + 1)) };
}

function hasClearingKey(patch: CellStylePatch): boolean {
  for (const key of Object.keys(patch) as Array<keyof CellStyle>) {
    const value = patch[key];
    if (value === null || value === false || value === undefined) return true;
  }
  return false;
}

function createAxisStyleSnapshotter(sheet: Sheet) {
  let hasDefaultStyle = false;
  let previousDefaultStyle: CellStyle | null = null;
  const previousRowStyles = new Map<number, CellStyle | null>();
  const previousColumnStyles = new Map<number, CellStyle | null>();
  const reverseChanges: RestoreCellStylesCommand["changes"] = [];
  const seenCells = new Set<string>();

  return {
    patchDefault(patch: CellStylePatch): void {
      if (!hasDefaultStyle) {
        hasDefaultStyle = true;
        previousDefaultStyle = cloneCellStyle(sheet.defaultStyle) ?? null;
      }
      const next = mergeCellStyle(sheet.defaultStyle, patch);
      setDefaultSheetStyle(sheet, next);
    },
    patchRow(row: number, patch: CellStylePatch): void {
      if (!previousRowStyles.has(row)) {
        previousRowStyles.set(row, cloneCellStyle(sheet.rowStyles?.get(row)) ?? null);
      }
      const current = sheet.rowStyles?.get(row) ?? sheet.defaultStyle;
      const next = mergeCellStyle(current, patch);
      setRowStyle(
        sheet,
        row,
        next && areCellStylesEqual(next, sheet.defaultStyle) ? undefined : next,
      );
    },
    patchColumn(column: number, patch: CellStylePatch): void {
      if (!previousColumnStyles.has(column)) {
        previousColumnStyles.set(column, cloneCellStyle(sheet.columnStyles?.get(column)) ?? null);
      }
      const current = sheet.columnStyles?.get(column) ?? sheet.defaultStyle;
      const next = mergeCellStyle(current, patch);
      setColumnStyle(
        sheet,
        column,
        next && areCellStylesEqual(next, sheet.defaultStyle) ? undefined : next,
      );
    },
    captureCellBeforeAxisMutation(address: CellAddress): {
      key: string;
      previousStyle: CellStyle | undefined;
      previousReset: boolean;
      previousNamedStyle: ReturnType<typeof cloneCellNamedStyleBinding>;
      previousContent: CellContent | null;
      effectiveBefore: Readonly<CellStyle> | undefined;
    } {
      const key = createCellKey(address);
      const previousStyle = cloneCellStyle(getCellStyle(sheet, address) as CellStyle | undefined);
      const previousReset = getCellStyleReset(sheet, address);
      const previousNamedStyle = cloneCellNamedStyleBinding(getCellNamedStyle(sheet, address));
      const rawPreviousContent = getCellContent(sheet, address);
      const previousContent = rawPreviousContent ? cloneCellContent(rawPreviousContent) : null;
      const effectiveBefore = previousStyle ?? (previousReset ? undefined : getAxisBaseStyle(sheet, address));
      return {
        key,
        previousStyle,
        previousReset,
        previousNamedStyle,
        previousContent,
        effectiveBefore,
      };
    },
    applyCapturedCellPatch(
      address: CellAddress,
      snapshot: {
        key: string;
        previousStyle: CellStyle | undefined;
        previousReset: boolean;
        previousNamedStyle: ReturnType<typeof cloneCellNamedStyleBinding>;
        previousContent: CellContent | null;
        effectiveBefore: Readonly<CellStyle> | undefined;
      },
      patch: CellStylePatch,
    ): void {
      const nextNamedStyle = snapshot.previousNamedStyle
        ? {
            ...snapshot.previousNamedStyle,
            overrides: [
              ...new Set([
                ...(snapshot.previousNamedStyle.overrides ?? []),
                ...(Object.keys(patch) as Array<keyof CellStyle>),
              ]),
            ],
          }
        : undefined;
      const strippedContent = stripCellContentFontRunKeys(
        snapshot.previousContent,
        getStrippedFontRunStyleKeys(patch),
      );
      const nextStyle = normalizeCellStyle(
        mergeCellStyle(snapshot.effectiveBefore as CellStyle | undefined, patch),
      );
      const axisBase = getAxisBaseStyle(sheet, address);
      const collapsesToBase =
        !nextNamedStyle && areCellStylesEqual(nextStyle, axisBase);
      const targetStyle = collapsesToBase ? null : (nextStyle ?? null);
      const targetReset = !collapsesToBase && !nextStyle && Boolean(axisBase);
      const styleChanged = setCellNamedStyle(
        sheet,
        address,
        targetStyle,
        nextNamedStyle,
        targetReset,
      );
      if (strippedContent) {
        setCellContent(sheet, address, strippedContent);
      }
      if ((styleChanged || strippedContent) && !seenCells.has(snapshot.key)) {
        seenCells.add(snapshot.key);
        reverseChanges.push({
          address: { ...address },
          style: snapshot.previousStyle ?? null,
          ...(snapshot.previousReset ? { styleReset: true } : {}),
          namedStyle: snapshot.previousNamedStyle ?? null,
          ...(strippedContent ? { content: snapshot.previousContent } : {}),
        });
      }
    },
    buildInverse(sheetId: string): RestoreCellStylesCommand | null {
      const rowStyles = [...previousRowStyles].flatMap(([index, style]) =>
        areCellStylesEqual(sheet.rowStyles?.get(index), style ?? undefined)
          ? []
          : [{ index, style }],
      );
      const columnStyles = [...previousColumnStyles].flatMap(([index, style]) =>
        areCellStylesEqual(sheet.columnStyles?.get(index), style ?? undefined)
          ? []
          : [{ index, style }],
      );
      const defaultChanged =
        hasDefaultStyle &&
        !areCellStylesEqual(sheet.defaultStyle, previousDefaultStyle ?? undefined);
      if (!reverseChanges.length && !rowStyles.length && !columnStyles.length && !defaultChanged) {
        return null;
      }
      return createRestoreCellStylesCommand(sheetId, reverseChanges, {
        ...(rowStyles.length ? { rowStyles } : {}),
        ...(columnStyles.length ? { columnStyles } : {}),
        ...(defaultChanged
          ? { hasDefaultStyle: true, defaultStyle: previousDefaultStyle }
          : {}),
      });
    },
  };
}

function applyAxisStylePatch(
  sheet: Sheet,
  range: CellRange,
  kind: "sheet" | "rows" | "columns",
  patch: CellStylePatch,
  tracker: ReturnType<typeof createAxisStyleSnapshotter>,
): void {
  const clearing = hasClearingKey(patch);
  const effectivePatch: CellStylePatch = { ...patch };
  // Pre-capture all affected materialized cells BEFORE mutating axis/default layers
  // so cells without explicit direct styles still compute their prior effective style accurately.
  const cellSnapshots: Array<{
    address: CellAddress;
    snapshot: ReturnType<typeof tracker.captureCellBeforeAxisMutation>;
  }> = [];
  const seenKeys = new Set<string>();
  const recordCell = (address: CellAddress) => {
    const key = createCellKey(address);
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    cellSnapshots.push({ address, snapshot: tracker.captureCellBeforeAxisMutation(address) });
  };
  for (const key of sheet.cells.keys()) {
    const address = parseCellKeyLocal(key);
    if (
      kind === "sheet" ||
      (kind === "rows" && address.row >= range.start.row && address.row <= range.end.row) ||
      (kind === "columns" &&
        address.column >= range.start.column &&
        address.column <= range.end.column)
    ) {
      recordCell(address);
    }
  }
  if (kind === "rows" && clearing && sheet.columnStyles?.size) {
    for (let row = range.start.row; row <= range.end.row; row += 1) {
      for (const col of sheet.columnStyles.keys()) {
        recordCell({ row, column: col });
      }
    }
  } else if (kind === "columns" && sheet.rowStyles?.size) {
    for (const row of sheet.rowStyles.keys()) {
      for (let col = range.start.column; col <= range.end.column; col += 1) {
        recordCell({ row, column: col });
      }
    }
  }

  // Mutate axis / default layers.
  if (kind === "sheet") {
    tracker.patchDefault(effectivePatch);
    if (sheet.rowStyles) {
      for (const row of sheet.rowStyles.keys()) {
        tracker.patchRow(row, effectivePatch);
      }
    }
    if (sheet.columnStyles) {
      for (const col of sheet.columnStyles.keys()) {
        tracker.patchColumn(col, effectivePatch);
      }
    }
  } else if (kind === "rows") {
    for (let row = range.start.row; row <= range.end.row; row += 1) {
      tracker.patchRow(row, effectivePatch);
    }
  } else {
    for (let col = range.start.column; col <= range.end.column; col += 1) {
      tracker.patchColumn(col, effectivePatch);
    }
  }

  // Reconcile materialized cells and intersection cells against their updated axis bases.
  for (const { address, snapshot } of cellSnapshots) {
    tracker.applyCapturedCellPatch(address, snapshot, effectivePatch);
  }
}

function getAxisBorderPatchForIndex(
  range: CellRange,
  kind: "sheet" | "rows" | "columns",
  action: CellBorderAction,
  index: number,
): CellStylePatch {
  if (action.preset === "none") {
    return {
      borderTop: null,
      borderRight: null,
      borderBottom: null,
      borderLeft: null,
      borderDiagonalUp: null,
      borderDiagonalDown: null,
    };
  }
  const border = action.border ?? null;
  const patch: CellStylePatch = {};
  const apply = (side: CellBorderSide) => Object.assign(patch, { [side]: border });
  if (kind === "sheet") {
    if (action.preset === "all") {
      apply("borderTop");
      apply("borderRight");
      apply("borderBottom");
      apply("borderLeft");
    } else if (action.preset === "innerHorizontal") {
      apply("borderBottom");
    } else if (action.preset === "innerVertical") {
      apply("borderRight");
    } else if (action.preset === "inner") {
      apply("borderRight");
      apply("borderBottom");
    } else if (action.preset === "diagonalUp") {
      patch.borderDiagonalUp = border;
    } else if (action.preset === "diagonalDown") {
      patch.borderDiagonalDown = border;
    }
    return patch;
  }
  if (kind === "rows") {
    const isTop = index === range.start.row;
    const isBottom = index === range.end.row;
    if (action.preset === "all") {
      apply("borderTop");
      apply("borderRight");
      apply("borderBottom");
      apply("borderLeft");
    } else if (action.preset === "outer") {
      if (isTop) apply("borderTop");
      if (isBottom) apply("borderBottom");
    } else if (action.preset === "inner") {
      apply("borderRight");
      if (!isBottom) apply("borderBottom");
    } else if (action.preset === "top" && isTop) apply("borderTop");
    else if (action.preset === "bottom" && isBottom) apply("borderBottom");
    else if (action.preset === "innerHorizontal" && !isBottom) apply("borderBottom");
    else if (action.preset === "innerVertical") apply("borderRight");
    else if (action.preset === "diagonalUp") patch.borderDiagonalUp = border;
    else if (action.preset === "diagonalDown") patch.borderDiagonalDown = border;
    return patch;
  }
  const isLeft = index === range.start.column;
  const isRight = index === range.end.column;
  if (action.preset === "all") {
    apply("borderTop");
    apply("borderRight");
    apply("borderBottom");
    apply("borderLeft");
  } else if (action.preset === "outer") {
    if (isLeft) apply("borderLeft");
    if (isRight) apply("borderRight");
  } else if (action.preset === "inner") {
    if (!isRight) apply("borderRight");
    apply("borderBottom");
  } else if (action.preset === "left" && isLeft) apply("borderLeft");
  else if (action.preset === "right" && isRight) apply("borderRight");
  else if (action.preset === "innerVertical" && !isRight) apply("borderRight");
  else if (action.preset === "innerHorizontal") apply("borderBottom");
  else if (action.preset === "diagonalUp") patch.borderDiagonalUp = border;
  else if (action.preset === "diagonalDown") patch.borderDiagonalDown = border;
  return patch;
}

function applyAxisBorderAction(
  sheet: Sheet,
  range: CellRange,
  kind: "sheet" | "rows" | "columns",
  action: CellBorderAction,
  tracker: ReturnType<typeof createAxisStyleSnapshotter>,
): void {
  if (kind === "sheet") {
    const patch = getAxisBorderPatchForIndex(range, "sheet", action, 0);
    if (Object.keys(patch).length > 0) {
      applyAxisStylePatch(sheet, range, "sheet", patch, tracker);
    }
    return;
  }
  if (kind === "rows") {
    for (let row = range.start.row; row <= range.end.row; row += 1) {
      const patch = getAxisBorderPatchForIndex(range, "rows", action, row);
      if (Object.keys(patch).length === 0) continue;
      applyAxisStylePatch(
        sheet,
        { start: { row, column: range.start.column }, end: { row, column: range.end.column } },
        "rows",
        patch,
        tracker,
      );
    }
    return;
  }
  for (let col = range.start.column; col <= range.end.column; col += 1) {
    const patch = getAxisBorderPatchForIndex(range, "columns", action, col);
    if (Object.keys(patch).length === 0) continue;
    applyAxisStylePatch(
      sheet,
      { start: { row: range.start.row, column: col }, end: { row: range.end.row, column: col } },
      "columns",
      patch,
      tracker,
    );
  }
}

function applyStylePatches(
  workbook: Workbook,
  sheetId: string,
  patches: ReadonlyMap<string, { address: CellAddress; patch: CellStylePatch }>,
): RestoreCellStylesCommand | null {
  const sheet = getSheetOrThrow(workbook, sheetId);
  const reverseChanges: RestoreCellStylesCommand["changes"] = [];
  try {
    for (const { address, patch } of patches.values()) {
      const previousStyle = cloneCellStyle(getCellStyle(sheet, address) as CellStyle | undefined);
      const previousReset = getCellStyleReset(sheet, address);
      const previousNamedStyle = cloneCellNamedStyleBinding(getCellNamedStyle(sheet, address));
      const effectiveStyle =
        previousStyle ?? (previousReset ? undefined : getAxisBaseStyle(sheet, address));
      const nextNamedStyle = previousNamedStyle
        ? {
            ...previousNamedStyle,
            overrides: [
              ...new Set([
                ...(previousNamedStyle.overrides ?? []),
                ...(Object.keys(patch) as Array<keyof CellStyle>),
              ]),
            ],
          }
        : undefined;
      const rawPreviousContent = getCellContent(sheet, address);
      const previousContent = rawPreviousContent ? cloneCellContent(rawPreviousContent) : null;
      const strippedContent = stripCellContentFontRunKeys(
        previousContent,
        getStrippedFontRunStyleKeys(patch),
      );
      const nextStyle = normalizeCellStyle(mergeCellStyle(effectiveStyle, patch));
      const axisBase = getAxisBaseStyle(sheet, address);
      const collapsesToBase = !nextNamedStyle && areCellStylesEqual(nextStyle, axisBase);
      const targetStyle = collapsesToBase ? null : (nextStyle ?? null);
      const targetReset = !collapsesToBase && !nextStyle && Boolean(axisBase);
      const styleChanged = setCellNamedStyle(
        sheet,
        address,
        targetStyle,
        nextNamedStyle,
        targetReset,
      );
      if (strippedContent) {
        try {
          setCellContent(sheet, address, strippedContent);
        } catch (error) {
          if (styleChanged) {
            setCellNamedStyle(
              sheet,
              address,
              previousStyle ?? null,
              previousNamedStyle ?? null,
              previousReset,
            );
          }
          throw error;
        }
      }
      if (!styleChanged && !strippedContent) continue;
      reverseChanges.push({
        address: { ...address },
        style: previousStyle ?? null,
        ...(previousReset ? { styleReset: true } : {}),
        namedStyle: previousNamedStyle ?? null,
        ...(strippedContent ? { content: previousContent } : {}),
      });
    }
    return reverseChanges.length > 0
      ? createRestoreCellStylesCommand(sheetId, reverseChanges)
      : null;
  } catch (error) {
    rollbackStyleChanges(sheet, reverseChanges);
    throw error;
  }
}

function addPatch(
  patches: Map<string, { address: CellAddress; patch: CellStylePatch }>,
  address: CellAddress,
  patch: CellStylePatch,
): void {
  const key = getCellBorderTargetKey(address);
  const existing = patches.get(key);
  if (existing) Object.assign(existing.patch, patch);
  else patches.set(key, { address: { ...address }, patch: { ...patch } });
}

function getMergeAwareAddress(
  resolver: MergedCellRangeResolver,
  address: CellAddress,
): CellAddress {
  return resolver.getAnchor(address) ?? address;
}

function isInternalMergedBorderSide(
  resolver: MergedCellRangeResolver,
  address: CellAddress,
  side: CellBorderSide,
): boolean {
  const range = resolver.getRangeAtAddress(address);
  if (!range) return false;
  if (side === "borderTop") return address.row > range.start.row;
  if (side === "borderRight") return address.column < range.end.column;
  if (side === "borderBottom") return address.row < range.end.row;
  return address.column > range.start.column;
}

function excludeInternalMergedBorderSides(
  patch: CellStylePatch,
  resolver: MergedCellRangeResolver,
  address: CellAddress,
): CellStylePatch {
  const filtered = { ...patch };
  for (const side of ["borderTop", "borderRight", "borderBottom", "borderLeft"] as const) {
    if (side in filtered && isInternalMergedBorderSide(resolver, address, side)) {
      delete filtered[side];
    }
  }
  return filtered;
}

export function applyCellStyleCommand(
  workbook: Workbook,
  command: ApplyCellStyleCommand,
): RestoreCellStylesCommand | null {
  const range = normalizeRange(command.range);
  assertCellRange(range);
  assertSupportedRange(range);
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const mergeResolver = new MergedCellRangeResolver(sheet.mergedCells);
  const normalizedPatch = validateCommandPayload("patch", command.patch, () =>
    command.styleId && command.includes
      ? normalizeCellStylePatch(command.patch)
      : normalizeDirectCellStylePatch(command.patch),
  );
  const rangeKind = classifyStyleRange(range);
  if (rangeKind !== "cells" && (!command.styleId || !command.includes)) {
    const tracker = createAxisStyleSnapshotter(sheet);
    applyAxisStylePatch(sheet, range, rangeKind, normalizedPatch, tracker);
    return tracker.buildInverse(command.sheetId);
  }
  if (rangeKind !== "cells") {
    assertBoundedCellRange(range);
  }
  const patches: StylePatchMap = new Map();
  const targets: BorderPatchMap = new Map();
  for (let row = range.start.row; row <= range.end.row; row += 1) {
    for (let column = range.start.column; column <= range.end.column; column += 1) {
      const physicalAddress = { row, column };
      const address = getMergeAwareAddress(mergeResolver, physicalAddress);
      const visiblePatch = excludeInternalMergedBorderSides(
        normalizedPatch,
        mergeResolver,
        physicalAddress,
      );
      addPatch(patches, address, visiblePatch);
      const visibleBorderPatch = getExplicitCellBorderPatch(visiblePatch);
      if (Object.keys(visibleBorderPatch).length > 0)
        addTargetBorderPatch(targets, physicalAddress, visibleBorderPatch);
    }
  }
  if (!command.styleId || !command.includes) {
    return reconcileAndApply(workbook, command.sheetId, mergeResolver, patches, targets);
  }
  const includes = normalizeCellStyleIncludes(command.includes);
  const sheetReverse: RestoreCellStylesCommand["changes"] = [];
  try {
    for (const { address, patch } of patches.values()) {
      const previousStyle = cloneCellStyle(getCellStyle(sheet, address) as CellStyle | undefined);
      const previousNamedStyle = cloneCellNamedStyleBinding(getCellNamedStyle(sheet, address));
      const nextStyle = mergeCellStyle(
        undefined,
        applyCellStyleIncludes(previousStyle, patch, includes),
      );
      const priorOverrides = new Set(previousNamedStyle?.overrides ?? []);
      for (const key of Object.keys(patch) as Array<keyof CellStyle>) priorOverrides.delete(key);
      const rawPreviousContent = getCellContent(sheet, address);
      const previousContent = rawPreviousContent ? cloneCellContent(rawPreviousContent) : null;
      const strippedContent = includes.includes("font")
        ? stripCellContentFontRunKeys(previousContent, FONT_GROUP_RUN_STYLE_KEYS)
        : null;
      const styleChanged = setCellNamedStyle(sheet, address, nextStyle, {
        styleId: command.styleId,
        includes,
        ...(priorOverrides.size ? { overrides: [...priorOverrides] } : {}),
      });
      if (strippedContent) {
        try {
          setCellContent(sheet, address, strippedContent);
        } catch (error) {
          if (styleChanged) {
            setCellNamedStyle(sheet, address, previousStyle ?? null, previousNamedStyle ?? null);
          }
          throw error;
        }
      }
      if (styleChanged || strippedContent) {
        sheetReverse.push({
          ...(strippedContent ? { content: previousContent } : {}),
          address: { ...address },
          style: previousStyle ?? null,
          namedStyle: previousNamedStyle ?? null,
        });
      }
    }
    return sheetReverse.length
      ? createRestoreCellStylesCommand(command.sheetId, sheetReverse)
      : null;
  } catch (error) {
    rollbackStyleChanges(sheet, sheetReverse);
    throw error;
  }
}

function adjustNumberFormat(
  format: CellNumberFormat | undefined,
  delta: -1 | 1,
): CellNumberFormat | undefined {
  if (!format) {
    return delta > 0 ? { kind: "number", fractionDigits: 1 } : undefined;
  }
  if (
    format.kind !== "number" &&
    format.kind !== "percent" &&
    format.kind !== "currency" &&
    format.kind !== "accounting" &&
    format.kind !== "scientific"
  ) {
    return format;
  }
  const fractionDigits = Math.max(
    MIN_NUMBER_FORMAT_FRACTION_DIGITS,
    Math.min(MAX_NUMBER_FORMAT_FRACTION_DIGITS, format.fractionDigits + delta),
  );
  return fractionDigits === format.fractionDigits ? format : { ...format, fractionDigits };
}

export function applyAdjustCellNumberFormatDecimalsCommand(
  workbook: Workbook,
  command: AdjustCellNumberFormatDecimalsCommand,
): RestoreCellStylesCommand | null {
  const range = normalizeRange(command.range);
  assertCellRange(range);
  assertSupportedRange(range);
  if (command.delta !== -1 && command.delta !== 1) {
    throw invalidCommandPayload(
      "delta",
      command.delta,
      "Number format decimal delta must be -1 or 1.",
    );
  }
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const rangeKind = classifyStyleRange(range);
  if (rangeKind !== "cells") {
    const tracker = createAxisStyleSnapshotter(sheet);
    const adjustStyle = (style: Readonly<CellStyle> | undefined) => {
      const current = style?.numberFormat;
      const adjusted = adjustNumberFormat(current, command.delta);
      return adjusted !== current ? ({ numberFormat: adjusted ?? null } as CellStylePatch) : null;
    };
    const affectedCells: Array<{
      address: CellAddress;
      snapshot: ReturnType<typeof tracker.captureCellBeforeAxisMutation>;
      patch: CellStylePatch;
    }> = [];
    for (const key of sheet.cells.keys()) {
      const address = parseCellKeyLocal(key);
      if (
        rangeKind === "sheet" ||
        (rangeKind === "rows" && address.row >= range.start.row && address.row <= range.end.row) ||
        (rangeKind === "columns" &&
          address.column >= range.start.column &&
          address.column <= range.end.column)
      ) {
        const snapshot = tracker.captureCellBeforeAxisMutation(address);
        const patch = adjustStyle(snapshot.effectiveBefore);
        if (patch) affectedCells.push({ address, snapshot, patch });
      }
    }
    if (rangeKind === "sheet") {
      const defPatch = adjustStyle(sheet.defaultStyle);
      if (defPatch) tracker.patchDefault(defPatch);
      for (const [row, style] of sheet.rowStyles ?? []) {
        const patch = adjustStyle(style);
        if (patch) tracker.patchRow(row, patch);
      }
      for (const [col, style] of sheet.columnStyles ?? []) {
        const patch = adjustStyle(style);
        if (patch) tracker.patchColumn(col, patch);
      }
    } else if (rangeKind === "rows") {
      for (let row = range.start.row; row <= range.end.row; row += 1) {
        const patch = adjustStyle(sheet.rowStyles?.get(row) ?? sheet.defaultStyle);
        if (patch) tracker.patchRow(row, patch);
      }
    } else {
      for (let col = range.start.column; col <= range.end.column; col += 1) {
        const patch = adjustStyle(sheet.columnStyles?.get(col) ?? sheet.defaultStyle);
        if (patch) tracker.patchColumn(col, patch);
      }
    }
    for (const entry of affectedCells) {
      tracker.applyCapturedCellPatch(entry.address, entry.snapshot, entry.patch);
    }
    return tracker.buildInverse(command.sheetId);
  }
  const mergeResolver = new MergedCellRangeResolver(sheet.mergedCells);
  const patches = new Map<string, { address: CellAddress; patch: CellStylePatch }>();
  for (let row = range.start.row; row <= range.end.row; row += 1) {
    for (let column = range.start.column; column <= range.end.column; column += 1) {
      const address = getMergeAwareAddress(mergeResolver, { row, column });
      const current = getEffectiveCellStyle(sheet, address)?.numberFormat;
      const adjusted = adjustNumberFormat(current, command.delta);
      if (adjusted !== current) {
        addPatch(patches, address, { numberFormat: adjusted ?? null });
      }
    }
  }
  return applyStylePatches(workbook, command.sheetId, patches);
}

export function applyAdjustCellIndentCommand(
  workbook: Workbook,
  command: AdjustCellIndentCommand,
): RestoreCellStylesCommand | null {
  const range = normalizeRange(command.range);
  assertCellRange(range);
  assertSupportedRange(range);
  if (command.delta !== -1 && command.delta !== 1) {
    throw invalidCommandPayload("delta", command.delta, "Cell indent delta must be -1 or 1.");
  }
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const rangeKind = classifyStyleRange(range);
  if (rangeKind !== "cells") {
    const tracker = createAxisStyleSnapshotter(sheet);
    const adjustStyle = (style: Readonly<CellStyle> | undefined) => {
      const current = style?.indent ?? MIN_CELL_INDENT;
      const adjusted = Math.max(
        MIN_CELL_INDENT,
        Math.min(MAX_CELL_INDENT, current + command.delta),
      );
      return adjusted !== current ? ({ indent: adjusted || null } as CellStylePatch) : null;
    };
    const affectedCells: Array<{
      address: CellAddress;
      snapshot: ReturnType<typeof tracker.captureCellBeforeAxisMutation>;
      patch: CellStylePatch;
    }> = [];
    for (const key of sheet.cells.keys()) {
      const address = parseCellKeyLocal(key);
      if (
        rangeKind === "sheet" ||
        (rangeKind === "rows" && address.row >= range.start.row && address.row <= range.end.row) ||
        (rangeKind === "columns" &&
          address.column >= range.start.column &&
          address.column <= range.end.column)
      ) {
        const snapshot = tracker.captureCellBeforeAxisMutation(address);
        const patch = adjustStyle(snapshot.effectiveBefore);
        if (patch) affectedCells.push({ address, snapshot, patch });
      }
    }
    if (rangeKind === "sheet") {
      const defPatch = adjustStyle(sheet.defaultStyle);
      if (defPatch) tracker.patchDefault(defPatch);
      for (const [row, style] of sheet.rowStyles ?? []) {
        const patch = adjustStyle(style);
        if (patch) tracker.patchRow(row, patch);
      }
      for (const [col, style] of sheet.columnStyles ?? []) {
        const patch = adjustStyle(style);
        if (patch) tracker.patchColumn(col, patch);
      }
    } else if (rangeKind === "rows") {
      for (let row = range.start.row; row <= range.end.row; row += 1) {
        const patch = adjustStyle(sheet.rowStyles?.get(row) ?? sheet.defaultStyle);
        if (patch) tracker.patchRow(row, patch);
      }
    } else {
      for (let col = range.start.column; col <= range.end.column; col += 1) {
        const patch = adjustStyle(sheet.columnStyles?.get(col) ?? sheet.defaultStyle);
        if (patch) tracker.patchColumn(col, patch);
      }
    }
    for (const entry of affectedCells) {
      tracker.applyCapturedCellPatch(entry.address, entry.snapshot, entry.patch);
    }
    return tracker.buildInverse(command.sheetId);
  }
  const mergeResolver = new MergedCellRangeResolver(sheet.mergedCells);
  const patches = new Map<string, { address: CellAddress; patch: CellStylePatch }>();
  for (let row = range.start.row; row <= range.end.row; row += 1) {
    for (let column = range.start.column; column <= range.end.column; column += 1) {
      const address = getMergeAwareAddress(mergeResolver, { row, column });
      const current = getEffectiveCellStyle(sheet, address)?.indent ?? MIN_CELL_INDENT;
      const adjusted = Math.max(
        MIN_CELL_INDENT,
        Math.min(MAX_CELL_INDENT, current + command.delta),
      );
      if (adjusted !== current) addPatch(patches, address, { indent: adjusted || null });
    }
  }
  return applyStylePatches(workbook, command.sheetId, patches);
}

function getCellBorderPatch(
  range: CellRange,
  action: CellBorderAction,
  row: number,
  column: number,
): CellStylePatch {
  if (action.preset === "none") {
    return {
      borderTop: null,
      borderRight: null,
      borderBottom: null,
      borderLeft: null,
      borderDiagonalUp: null,
      borderDiagonalDown: null,
    };
  }
  // Actions are normalized before reaching this helper. The only absent border
  // belongs to the `none` preset handled above; null intentionally clears sides.
  const border = action.border ?? null;
  const isTop = row === range.start.row;
  const isRight = column === range.end.column;
  const isBottom = row === range.end.row;
  const isLeft = column === range.start.column;
  const patch: CellStylePatch = {};
  const apply = (side: CellBorderSide) => Object.assign(patch, { [side]: border });

  if (action.preset === "all") {
    apply("borderTop");
    apply("borderRight");
    apply("borderBottom");
    apply("borderLeft");
  } else if (action.preset === "outer") {
    if (isTop) apply("borderTop");
    if (isRight) apply("borderRight");
    if (isBottom) apply("borderBottom");
    if (isLeft) apply("borderLeft");
  } else if (action.preset === "inner") {
    if (!isRight) apply("borderRight");
    if (!isBottom) apply("borderBottom");
  } else if (action.preset === "top" && isTop) apply("borderTop");
  else if (action.preset === "right" && isRight) apply("borderRight");
  else if (action.preset === "bottom" && isBottom) apply("borderBottom");
  else if (action.preset === "left" && isLeft) apply("borderLeft");
  else if (action.preset === "innerHorizontal" && !isBottom) apply("borderBottom");
  else if (action.preset === "innerVertical" && !isRight) apply("borderRight");
  else if (action.preset === "diagonalUp") patch.borderDiagonalUp = border;
  else if (action.preset === "diagonalDown") patch.borderDiagonalDown = border;
  return patch;
}

type StylePatchMap = Map<string, { address: CellAddress; patch: CellStylePatch }>;
type BorderPatchMap = Map<string, { address: CellAddress; patch: CellBorderPatch }>;

function addTargetBorderPatch(
  targets: BorderPatchMap,
  address: CellAddress,
  patch: CellBorderPatch,
): void {
  const key = getCellBorderTargetKey(address);
  const current = targets.get(key);
  if (current) Object.assign(current.patch, patch);
  else targets.set(key, { address: { ...address }, patch: { ...patch } });
}

function addBorderActionPatches(
  range: CellRange,
  action: CellBorderAction,
  resolver: MergedCellRangeResolver,
  patches: StylePatchMap,
  targets: BorderPatchMap,
): void {
  for (let row = range.start.row; row <= range.end.row; row += 1) {
    for (let column = range.start.column; column <= range.end.column; column += 1) {
      const patch = getCellBorderPatch(range, action, row, column);
      const physicalAddress = { row, column };
      const visiblePatch = excludeInternalMergedBorderSides(patch, resolver, physicalAddress);
      if (Object.keys(visiblePatch).length === 0) continue;
      const address = getMergeAwareAddress(resolver, physicalAddress);
      addPatch(patches, address, visiblePatch);
      const sharedPatch = getExplicitCellBorderPatch(visiblePatch);
      // Keep the physical coordinate for ownership reconciliation. The style
      // itself is stored at a merged range's anchor, but its perimeter may
      // meet a different neighboring cell at every row or column.
      if (Object.keys(sharedPatch).length > 0)
        addTargetBorderPatch(targets, physicalAddress, sharedPatch);
    }
  }
}

function updateBorder(border: CellBorder, format: CellBorderFormatPatch): CellBorder {
  return {
    style: format.style ?? border.style,
    color: format.color ?? border.color,
  };
}

function addExistingVisibleBorderPatches(
  sheet: Sheet,
  range: CellRange,
  format: CellBorderFormatPatch,
  resolver: MergedCellRangeResolver,
  patches: StylePatchMap,
  targets: BorderPatchMap,
): void {
  const getBorder = (
    address: CellAddress,
    side: keyof Pick<
      CellStyle,
      | "borderTop"
      | "borderRight"
      | "borderBottom"
      | "borderLeft"
      | "borderDiagonalUp"
      | "borderDiagonalDown"
    >,
  ): CellBorder | undefined => {
    if (
      (side === "borderTop" ||
        side === "borderRight" ||
        side === "borderBottom" ||
        side === "borderLeft") &&
      isInternalMergedBorderSide(resolver, address, side)
    ) {
      return undefined;
    }
    const mergeAwareAddress = getMergeAwareAddress(resolver, address);
    const patched = patches.get(getCellBorderTargetKey(mergeAwareAddress))?.patch[side];
    if (patched === null || patched === false) return undefined;
    if (patched && typeof patched === "object") return patched as CellBorder;
    return getCellStyle(sheet, mergeAwareAddress)?.[side] as CellBorder | undefined;
  };
  const getPatchedBorder = (
    address: CellAddress,
    side: keyof Pick<
      CellStyle,
      | "borderTop"
      | "borderRight"
      | "borderBottom"
      | "borderLeft"
      | "borderDiagonalUp"
      | "borderDiagonalDown"
    >,
  ): { present: boolean; border: CellBorder | undefined } => {
    if (
      (side === "borderTop" ||
        side === "borderRight" ||
        side === "borderBottom" ||
        side === "borderLeft") &&
      isInternalMergedBorderSide(resolver, address, side)
    ) {
      return { present: false, border: undefined };
    }
    const patch = patches.get(
      getCellBorderTargetKey(getMergeAwareAddress(resolver, address)),
    )?.patch;
    if (!patch || !(side in patch)) return { present: false, border: undefined };
    const value = patch[side];
    return {
      present: true,
      border: value && typeof value === "object" ? (value as CellBorder) : undefined,
    };
  };
  const applyShared = (
    primary: CellAddress | undefined,
    primarySide: CellBorderSide,
    fallback: CellAddress | undefined,
    fallbackSide: CellBorderSide,
  ) => {
    const primaryAddress = primary;
    const fallbackAddress = fallback;
    const primaryPatched = primaryAddress
      ? getPatchedBorder(primaryAddress, primarySide)
      : { present: false, border: undefined };
    const fallbackPatched = fallbackAddress
      ? getPatchedBorder(fallbackAddress, fallbackSide)
      : { present: false, border: undefined };
    const primaryBorder = primaryAddress ? getBorder(primaryAddress, primarySide) : undefined;
    const fallbackBorder = fallbackAddress ? getBorder(fallbackAddress, fallbackSide) : undefined;
    const usePatchedBorder = primaryPatched.present || fallbackPatched.present;
    const address = usePatchedBorder
      ? primaryPatched.border
        ? primaryAddress
        : fallbackPatched.border
          ? fallbackAddress
          : undefined
      : primaryBorder
        ? primaryAddress
        : fallbackBorder
          ? fallbackAddress
          : undefined;
    const side = usePatchedBorder
      ? primaryPatched.border
        ? primarySide
        : fallbackPatched.border
          ? fallbackSide
          : undefined
      : primaryBorder
        ? primarySide
        : fallbackBorder
          ? fallbackSide
          : undefined;
    const border = usePatchedBorder
      ? (primaryPatched.border ?? fallbackPatched.border)
      : (primaryBorder ?? fallbackBorder);
    if (!address || !side || !border) return;
    const patch = { [side]: updateBorder(border, format) } as CellBorderPatch;
    addPatch(patches, getMergeAwareAddress(resolver, address), patch);
    addTargetBorderPatch(targets, address, patch);
  };

  for (let row = range.start.row; row <= range.end.row + 1; row += 1) {
    for (let column = range.start.column; column <= range.end.column; column += 1) {
      applyShared(
        row > 0 ? { row: row - 1, column } : undefined,
        "borderBottom",
        row <= range.end.row + 1 ? { row, column } : undefined,
        "borderTop",
      );
    }
  }
  for (let row = range.start.row; row <= range.end.row; row += 1) {
    for (let column = range.start.column; column <= range.end.column + 1; column += 1) {
      applyShared(
        column > 0 ? { row, column: column - 1 } : undefined,
        "borderRight",
        column <= range.end.column + 1 ? { row, column } : undefined,
        "borderLeft",
      );
    }
  }
  for (let row = range.start.row; row <= range.end.row; row += 1) {
    for (let column = range.start.column; column <= range.end.column; column += 1) {
      const address = getMergeAwareAddress(resolver, { row, column });
      for (const side of ["borderDiagonalUp", "borderDiagonalDown"] as const) {
        const border = getBorder(address, side);
        if (!border) continue;
        addPatch(patches, address, { [side]: updateBorder(border, format) });
      }
    }
  }
}

function reconcileAndApply(
  workbook: Workbook,
  sheetId: string,
  resolver: MergedCellRangeResolver,
  patches: StylePatchMap,
  targets: BorderPatchMap,
): RestoreCellStylesCommand | null {
  reconcileCellBorderTargets(targets, (address, patch) => {
    const visiblePatch = excludeInternalMergedBorderSides(patch, resolver, address);
    if (Object.keys(visiblePatch).length === 0) return;
    const mergeAwareAddress = getMergeAwareAddress(resolver, address);
    addPatch(patches, mergeAwareAddress, visiblePatch);
  });
  return applyStylePatches(workbook, sheetId, patches);
}

export function applyCellFormatCommand(
  workbook: Workbook,
  command: ApplyCellFormatCommand,
): RestoreCellStylesCommand | RestoreMergedCellsCommand | null {
  const range = normalizeRange(command.range);
  assertCellRange(range);
  assertSupportedRange(range);
  const change = validateCommandPayload("change", command.change, () =>
    normalizeCellFormatChange(command.change),
  );
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const rangeKind = classifyStyleRange(range);
  if (rangeKind !== "cells" && change.merge === undefined) {
    const tracker = createAxisStyleSnapshotter(sheet);
    if (change.style) {
      applyAxisStylePatch(sheet, range, rangeKind, change.style, tracker);
    }
    for (const action of change.borders ?? []) {
      applyAxisBorderAction(sheet, range, rangeKind, action, tracker);
    }
    if (change.borderFormat) {
      const format = change.borderFormat;
      const updateExistingBorders = (style: Readonly<CellStyle> | undefined) => {
        if (!style) return null;
        const patch: CellStylePatch = {};
        for (const side of [
          "borderTop",
          "borderRight",
          "borderBottom",
          "borderLeft",
          "borderDiagonalUp",
          "borderDiagonalDown",
        ] as const) {
          const border = style[side];
          if (border) patch[side] = updateBorder(border, format);
        }
        return Object.keys(patch).length ? patch : null;
      };
      if (rangeKind === "sheet") {
        const defPatch = updateExistingBorders(sheet.defaultStyle);
        if (defPatch) tracker.patchDefault(defPatch);
        for (const [row, style] of sheet.rowStyles ?? []) {
          const p = updateExistingBorders(style);
          if (p) tracker.patchRow(row, p);
        }
        for (const [col, style] of sheet.columnStyles ?? []) {
          const p = updateExistingBorders(style);
          if (p) tracker.patchColumn(col, p);
        }
      } else if (rangeKind === "rows") {
        for (const [row, style] of sheet.rowStyles ?? []) {
          if (row < range.start.row || row > range.end.row) continue;
          const p = updateExistingBorders(style);
          if (p) tracker.patchRow(row, p);
        }
      } else {
        for (const [col, style] of sheet.columnStyles ?? []) {
          if (col < range.start.column || col > range.end.column) continue;
          const p = updateExistingBorders(style);
          if (p) tracker.patchColumn(col, p);
        }
      }
      for (const key of sheet.cells.keys()) {
        const address = parseCellKeyLocal(key);
        if (
          rangeKind === "sheet" ||
          (rangeKind === "rows" && address.row >= range.start.row && address.row <= range.end.row) ||
          (rangeKind === "columns" &&
            address.column >= range.start.column &&
            address.column <= range.end.column)
        ) {
          const snapshot = tracker.captureCellBeforeAxisMutation(address);
          const p = updateExistingBorders(snapshot.previousStyle);
          if (p) tracker.applyCapturedCellPatch(address, snapshot, p);
        }
      }
    }
    return tracker.buildInverse(command.sheetId);
  }
  if (rangeKind !== "cells") {
    assertBoundedCellRange(range);
  }
  const mergeInverse =
    change.merge === undefined
      ? null
      : change.merge
        ? applyMergeCellsCommand(workbook, {
            type: "mergeCells",
            sheetId: command.sheetId,
            range,
          })
        : applyUnmergeCellsCommand(workbook, {
            type: "unmergeCells",
            sheetId: command.sheetId,
            range,
          });
  let styleInverse: RestoreCellStylesCommand | null = null;
  try {
    const resolver = new MergedCellRangeResolver(sheet.mergedCells);
    const patches: StylePatchMap = new Map();
    const targets: BorderPatchMap = new Map();

    if (change.style) {
      for (let row = range.start.row; row <= range.end.row; row += 1) {
        for (let column = range.start.column; column <= range.end.column; column += 1) {
          const physicalAddress = { row, column };
          const address = getMergeAwareAddress(resolver, physicalAddress);
          const visiblePatch = excludeInternalMergedBorderSides(
            change.style,
            resolver,
            physicalAddress,
          );
          addPatch(patches, address, visiblePatch);
          const visibleBorderPatch = getExplicitCellBorderPatch(visiblePatch);
          if (Object.keys(visibleBorderPatch).length > 0)
            addTargetBorderPatch(targets, physicalAddress, visibleBorderPatch);
        }
      }
    }
    for (const action of change.borders ?? []) {
      addBorderActionPatches(range, action, resolver, patches, targets);
    }
    if (change.borderFormat) {
      addExistingVisibleBorderPatches(
        sheet,
        range,
        change.borderFormat,
        resolver,
        patches,
        targets,
      );
    }
    styleInverse = reconcileAndApply(workbook, command.sheetId, resolver, patches, targets);
    if (!mergeInverse) return styleInverse;
    if (!styleInverse) return mergeInverse;

    const cellsByKey = new Map<string, MoveCellRangeDeltaCell>();
    for (const cell of mergeInverse.cells ?? []) {
      cellsByKey.set(createCellKey(cell.address), cell);
    }
    for (const styleChange of styleInverse.changes) {
      const key = createCellKey(styleChange.address);
      if (cellsByKey.has(key)) continue;
      const current = sheet.cells.get(key);
      cellsByKey.set(key, {
        address: { ...styleChange.address },
        content:
          "content" in styleChange
            ? styleChange.content
              ? cloneCellContent(styleChange.content)
              : null
            : current?.content
              ? cloneCellContent(current.content)
              : null,
        style: cloneCellStyle(styleChange.style ?? undefined) ?? null,
        namedStyle: cloneCellNamedStyleBinding(styleChange.namedStyle ?? undefined) ?? null,
        hyperlink: cloneCellHyperlink(current?.hyperlink) ?? null,
        note: cloneCellNote(current?.note) ?? null,
        threadedComments: cloneCellThreadedComments(current?.threadedComments) ?? null,
        sparkline: cloneCellSparkline(current?.sparkline) ?? null,
      });
    }
    return {
      type: "restoreMergedCells",
      sheetId: command.sheetId,
      mergedCells: mergeInverse.mergedCells,
      ...(cellsByKey.size ? { cells: [...cellsByKey.values()] } : {}),
    };
  } catch (error) {
    if (styleInverse) {
      applyRestoreCellStylesCommand(workbook, styleInverse, true);
    }
    if (mergeInverse) {
      applyRestoreMergedCellsCommand(workbook, mergeInverse);
    }
    throw error;
  }
}

export function applyCellBordersCommand(
  workbook: Workbook,
  command: ApplyCellBordersCommand,
): RestoreCellStylesCommand | null {
  const range = normalizeRange(command.range);
  assertCellRange(range);
  assertSupportedRange(range);
  const action = validateCommandPayload("action", command.action, () =>
    normalizeCellBorderAction(command.action),
  );
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const rangeKind = classifyStyleRange(range);
  if (rangeKind !== "cells") {
    const tracker = createAxisStyleSnapshotter(sheet);
    applyAxisBorderAction(sheet, range, rangeKind, action, tracker);
    return tracker.buildInverse(command.sheetId);
  }
  const resolver = new MergedCellRangeResolver(sheet.mergedCells);
  const patches: StylePatchMap = new Map();
  const targets: BorderPatchMap = new Map();
  addBorderActionPatches(range, action, resolver, patches, targets);
  return reconcileAndApply(workbook, command.sheetId, resolver, patches, targets);
}

function hasSameContentExceptFontRuns(
  previous: CellContent | null,
  restored: CellContent | null,
): boolean {
  if (!previous || !restored) return previous === restored;
  if (previous.kind !== restored.kind) return false;
  if (previous.kind === "literal" && restored.kind === "literal")
    return Object.is(previous.value, restored.value);
  if (previous.kind === "formula" && restored.kind === "formula")
    return previous.formula.source === restored.formula.source;
  if (previous.kind === "error" && restored.kind === "error")
    return previous.error.code === restored.error.code;
  return (
    previous.kind === "image" &&
    restored.kind === "image" &&
    areCellImagesEqual(previous.image, restored.image)
  );
}

export function applyRestoreCellStylesCommand(
  workbook: Workbook,
  command: RestoreCellStylesCommand,
  fromHistory = false,
): RestoreCellStylesCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const mergeResolver = new MergedCellRangeResolver(sheet.mergedCells);
  const addresses = new Set<string>();
  const normalizedChanges: RestoreCellStylesCommand["changes"] = validateCommandPayload(
    "changes",
    command.changes,
    () =>
      command.changes.map((change) => {
        assertCellAddress(change.address);
        const address = getMergeAwareAddress(mergeResolver, change.address);
        const key = getCellBorderTargetKey(address);
        if (addresses.has(key)) {
          throw invalidCommandPayload(
            "changes",
            key,
            `Cell style restore contains duplicate cell ${key}.`,
          );
        }
        addresses.add(key);
        const content =
          "content" in change
            ? normalizeCommandCellContent(change.content ?? null, "changes.content")
            : undefined;
        if (
          !fromHistory &&
          content !== undefined &&
          !hasSameContentExceptFontRuns(getCellContent(sheet, address), content)
        ) {
          throw invalidCommandPayload(
            "changes.content",
            change.content,
            "Cell style restoration may change only text font metadata, not cell content.",
          );
        }
        return {
          address,
          ...(content !== undefined ? { content } : {}),
          style:
            validateCommandPayload("changes.style", change.style, () =>
              normalizeCellStyle(change.style),
            ) ?? null,
          ...(change.styleReset ? { styleReset: true } : {}),
          ...("namedStyle" in change
            ? {
                namedStyle:
                  validateCommandPayload("changes.namedStyle", change.namedStyle, () =>
                    cloneCellNamedStyleBinding(change.namedStyle),
                  ) ?? null,
              }
            : {}),
        };
      }),
  );
  if (command.reconcileBorders) {
    const targets: BorderPatchMap = new Map();
    for (const change of normalizedChanges) {
      const patch = getExactCellBorderPatch(change.style ?? undefined);
      const range = mergeResolver.getRangeAtAddress(change.address);
      if (!range) {
        addTargetBorderPatch(targets, change.address, patch);
        continue;
      }
      // The anchor owns the style, but every physical perimeter edge owns a
      // different neighbor. Never reconcile a merged range's internal edges.
      for (let row = range.start.row; row <= range.end.row; row++) {
        addTargetBorderPatch(
          targets,
          { row, column: range.start.column },
          {
            borderLeft: patch.borderLeft,
          },
        );
        addTargetBorderPatch(
          targets,
          { row, column: range.end.column },
          {
            borderRight: patch.borderRight,
          },
        );
      }
      for (let column = range.start.column; column <= range.end.column; column++) {
        addTargetBorderPatch(
          targets,
          { row: range.start.row, column },
          {
            borderTop: patch.borderTop,
          },
        );
        addTargetBorderPatch(
          targets,
          { row: range.end.row, column },
          {
            borderBottom: patch.borderBottom,
          },
        );
      }
    }
    const changesByAddress = new Map(
      normalizedChanges.map((change) => [getCellBorderTargetKey(change.address), change]),
    );
    reconcileCellBorderTargets(targets, (physicalAddress, patch) => {
      const visiblePatch = excludeInternalMergedBorderSides(patch, mergeResolver, physicalAddress);
      if (!Object.keys(visiblePatch).length) return;
      const address = getMergeAwareAddress(mergeResolver, physicalAddress);
      const key = getCellBorderTargetKey(address);
      const existing = changesByAddress.get(key);
      if (existing)
        existing.style = mergeCellStyle(existing.style ?? undefined, visiblePatch) ?? null;
      else {
        const change = {
          address,
          style: mergeCellStyle(getCellStyle(sheet, address), visiblePatch) ?? null,
        };
        changesByAddress.set(key, change);
        normalizedChanges.push(change);
      }
    });
  }
  const reverseRowStyles: Array<{ index: number; style: CellStyle | null }> = [];
  for (const entry of command.rowStyles ?? []) {
    const prev = cloneCellStyle(sheet.rowStyles?.get(entry.index)) ?? null;
    if (setRowStyle(sheet, entry.index, entry.style)) {
      reverseRowStyles.push({ index: entry.index, style: prev });
    }
  }
  const reverseColumnStyles: Array<{ index: number; style: CellStyle | null }> = [];
  for (const entry of command.columnStyles ?? []) {
    const prev = cloneCellStyle(sheet.columnStyles?.get(entry.index)) ?? null;
    if (setColumnStyle(sheet, entry.index, entry.style)) {
      reverseColumnStyles.push({ index: entry.index, style: prev });
    }
  }
  let hasReverseDefault = false;
  let reverseDefaultStyle: CellStyle | null = null;
  if ("defaultStyle" in command) {
    const prev = cloneCellStyle(sheet.defaultStyle) ?? null;
    if (setDefaultSheetStyle(sheet, command.defaultStyle)) {
      hasReverseDefault = true;
      reverseDefaultStyle = prev;
    }
  }
  const reverseChanges: RestoreCellStylesCommand["changes"] = [];
  for (const change of normalizedChanges) {
    const previousStyle = cloneCellStyle(
      getCellStyle(sheet, change.address) as CellStyle | undefined,
    );
    const previousReset = getCellStyleReset(sheet, change.address);
    const previousNamedStyle = cloneCellNamedStyleBinding(getCellNamedStyle(sheet, change.address));
    const restoredNamedStyle: import("../workbook.js").CellNamedStyleBinding | null | undefined =
      "namedStyle" in change
        ? ((change as RestoreCellStylesCommand["changes"][number]).namedStyle ?? null)
        : getCellNamedStyle(sheet, change.address);
    const previousContent = getCellContent(sheet, change.address);
    const styleChanged = setCellNamedStyle(
      sheet,
      change.address,
      change.style,
      restoredNamedStyle,
      change.styleReset,
    );
    const contentChanged =
      "content" in change ? setCellContent(sheet, change.address, change.content ?? null) : false;
    if (styleChanged || contentChanged) {
      reverseChanges.push({
        address: { ...change.address },
        ...("content" in change ? { content: previousContent } : {}),
        style: previousStyle ?? null,
        ...(previousReset ? { styleReset: true } : {}),
        namedStyle: previousNamedStyle ?? null,
      });
    }
  }
  return reverseChanges.length > 0 ||
    reverseRowStyles.length > 0 ||
    reverseColumnStyles.length > 0 ||
    hasReverseDefault
    ? createRestoreCellStylesCommand(command.sheetId, reverseChanges, {
        ...(reverseRowStyles.length ? { rowStyles: reverseRowStyles } : {}),
        ...(reverseColumnStyles.length ? { columnStyles: reverseColumnStyles } : {}),
        ...(hasReverseDefault
          ? { hasDefaultStyle: true, defaultStyle: reverseDefaultStyle }
          : {}),
      })
    : null;
}
