import { mapDrawingSource, normalizeSheetDrawings } from "../sheet-drawings.js";
import { mapChartSourceVectorCells } from "../chart-source-references.js";
import {
  planExternalTextReferenceChanges,
  prepareExternalDrawingCollections,
  commitExternalDrawingCollections,
  mapLocalTextReferences,
  readExternalDrawingCollections,
  readTextReferenceTransform,
} from "./text-references.js";
import { assertShapeObjectsWithConnectorsForSheet } from "../shape-connector-layout.js";
import { normalizeCellTextCaption } from "../text-font-runs.js";
import {
  capturePivotTables,
  restorePivotTables,
  transformPivotReferences,
} from "../pivot-tables.js";
import { cloneCellSparkline, mapSparklineRanges, type CellSparkline } from "../sparklines.js";
import { getCellSparkline, setCellSparkline } from "../workbook.js";
import { getCellMatrixSize } from "../clipboard.js";
import {
  cloneConditionalFormatRule,
  normalizeConditionalFormatRules,
} from "../conditional-formatting.js";
import {
  assertConditionalFormatCrossSheetMoveSupported,
  createConditionalFormatMoveReferenceTransform,
  moveConditionalFormatRules,
} from "../conditional-formatting-move.js";
import {
  getConditionalFormatFormulaSources,
  restoreConditionalFormatFormulaSources,
  rewriteConditionalFormatQualifiedReferencesForSheet,
} from "../formula/workbook-references.js";
import {
  cloneCellStyle,
  mergeCellStyle,
  normalizeCellStyle,
  type CellStyle,
  type CellStylePatch,
} from "../style.js";
import {
  areCellContentsEqual,
  areCellThreadedCommentsEqual,
  getCellStyle,
  getCellHyperlink,
  getCellNote,
  getCellNamedStyle,
  getCellThreadedComments,
  cloneCellHyperlink,
  cloneCellNote,
  cloneCellNamedStyleBinding,
  cloneCellThreadedComments,
  setCellHyperlink,
  setCellNote,
  setCellNamedStyle,
  setCellThreadedComments,
  getCellContent,
  normalizeCellContent,
  setCellStyle,
  setCellContent,
  type CellAddress,
  type CellRange,
  type Sheet,
  type SheetTable,
  type Workbook,
} from "../workbook.js";
import { cloneCellContent } from "../workbook.js";
import type { CellContent } from "../formula/types.js";
import { transformFormulaForMove } from "../formula/references.js";
import { renameTableColumnReferences } from "../formula/references.js";
import { mapTableCalculatedColumnFormulas } from "../table-calculated-column-references.js";
import {
  doMergedCellRangesIntersect,
  expandSelectionToMergedCellRanges,
  MergedCellRangeResolver,
} from "../merged-cells.js";
import {
  getExactCellBorderPatch,
  getCellBorderTargetKey,
  reconcileCellBorderTargets,
  type CellBorderPatch,
} from "./borders.js";
import type {
  CellContentChange,
  ClearCellRangeCommand,
  MoveCellRangeCommand,
  MoveCellRangeDeltaCell,
  RestoreMoveCellRangeCommand,
  SetCellContentsCommand,
  WorkbookCommand,
} from "./contracts.js";
import {
  FULL_WORKBOOK_MUTATION,
  isSingleLineLiteralContent,
  type CellCoordinateRef,
  type WorkbookCommandMutation,
} from "./mutation.js";
import {
  assertCellAddress,
  assertCellRange,
  getSheetOrThrow,
  invalidCommandPayload,
  normalizeRange,
  parseCellKey,
  validateCommandPayload,
} from "./helpers.js";

export function normalizeCommandCellContent(value: unknown, field: string): CellContent | null {
  if (value === null || value === undefined) return null;
  try {
    return normalizeCellContent(value as CellContent) ?? null;
  } catch {
    throw invalidCommandPayload(field, value);
  }
}

export function createSetCellContentCommand(
  sheetId: string,
  address: CellAddress,
  content: CellContent | null,
  options: { inputIntent?: "manual"; inputValidationWarningSignature?: string } = {},
): SetCellContentsCommand {
  return {
    type: "setCellContents",
    changes: [
      {
        sheetId,
        address: { ...address },
        content: normalizeCommandCellContent(content, "content"),
      },
    ],
    ...(options.inputIntent ? { inputIntent: options.inputIntent } : {}),
    ...(options.inputIntent === "manual" && options.inputValidationWarningSignature
      ? {
          inputValidationWarning: {
            sheetId,
            address: { ...address },
            ruleSignature: options.inputValidationWarningSignature,
          },
        }
      : {}),
  };
}

export function createBatchSetCellContentsCommand(
  changes: readonly CellContentChange[],
  options?: { reconcileBorders?: boolean },
): SetCellContentsCommand {
  return {
    type: "setCellContents",
    changes: changes.map((change, index) => ({
      sheetId: change.sheetId,
      address: { ...change.address },
      content: normalizeCommandCellContent(change.content, `changes.${index}.content`),
      ...("style" in change
        ? {
            style:
              validateCommandPayload(`changes.${index}.style`, change.style, () =>
                cloneCellStyle(change.style ?? undefined),
              ) ?? null,
          }
        : {}),
      ...("namedStyle" in change
        ? { namedStyle: cloneCellNamedStyleBinding(change.namedStyle ?? undefined) ?? null }
        : {}),
      ...("hyperlink" in change
        ? { hyperlink: cloneCellHyperlink(change.hyperlink ?? undefined) ?? null }
        : {}),
      ...("sparkline" in change ? { sparkline: cloneCellSparkline(change.sparkline) ?? null } : {}),
      ...("note" in change ? { note: cloneCellNote(change.note ?? undefined) ?? null } : {}),
      ...("threadedComments" in change
        ? {
            threadedComments:
              cloneCellThreadedComments(change.threadedComments ?? undefined) ?? null,
          }
        : {}),
    })),
    ...(options?.reconcileBorders ? { reconcileBorders: true } : {}),
  };
}

export function createClearCellRangeCommand(
  sheetId: string,
  range: CellRange,
): ClearCellRangeCommand {
  const normalizedRange = normalizeRange(range);
  assertCellRange(normalizedRange);
  return { type: "clearCellRange", sheetId, range: normalizedRange };
}

export function createMoveCellRangeCommand(
  sheetId: string,
  source: CellRange,
  destination: CellAddress,
): MoveCellRangeCommand {
  const range = normalizeRange(source);
  assertCellRange(range);
  const end = {
    row: destination.row + range.end.row - range.start.row,
    column: destination.column + range.end.column - range.start.column,
  };
  assertCellAddress(destination);
  assertCellAddress(end);
  return {
    type: "moveCellRange",
    sheetId,
    source: range,
    destination: { ...destination },
  };
}

export function createPasteCellContentsCommand(
  sheetId: string,
  anchor: CellAddress,
  contents: readonly (readonly (CellContent | null)[])[],
  options?: {
    clearRange?: CellRange;
    styles?: readonly (readonly (CellStyle | null)[])[];
    namedStyles?: readonly (readonly (import("../workbook.js").CellNamedStyleBinding | null)[])[];
    hyperlinks?: readonly (readonly (import("../workbook.js").CellHyperlink | null)[])[];
    notes?: readonly (readonly (import("../workbook.js").CellNote | null)[])[];
    threadedComments?: readonly (readonly (
      | import("../workbook.js").CellThreadedComment[]
      | null
    )[])[];
    sparklines?: readonly (readonly (CellSparkline | null)[])[];
  },
): SetCellContentsCommand {
  const size = validateCommandPayload("contents", contents, () => getCellMatrixSize(contents));
  const end = {
    row: anchor.row + size.rowCount - 1,
    column: anchor.column + size.columnCount - 1,
  };
  assertCellAddress(anchor);
  assertCellAddress(end);
  if (
    options?.styles &&
    (options.styles.length !== size.rowCount ||
      options.styles.some((row) => row.length !== size.columnCount))
  ) {
    throw invalidCommandPayload(
      "styles",
      options.styles,
      "Pasted cell styles must match the pasted value matrix.",
    );
  }
  for (const [label, matrix] of [
    ["namedStyles", options?.namedStyles],
    ["hyperlinks", options?.hyperlinks],
    ["notes", options?.notes],
    ["threadedComments", options?.threadedComments],
    ["sparklines", options?.sparklines],
  ] as const) {
    if (
      matrix &&
      (matrix.length !== size.rowCount || matrix.some((row) => row.length !== size.columnCount))
    ) {
      throw invalidCommandPayload(
        label,
        matrix,
        `Pasted ${label} must match the pasted value matrix.`,
      );
    }
  }

  const changes = new Map<string, CellContentChange>();
  const setChange = (
    address: CellAddress,
    content: CellContent | null,
    style?: CellStyle | null,
    namedStyle?: import("../workbook.js").CellNamedStyleBinding | null,
    hyperlink?: import("../workbook.js").CellHyperlink | null,
    note?: import("../workbook.js").CellNote | null,
    sparkline?: CellSparkline | null,
    threadedComments?: import("../workbook.js").CellThreadedComment[] | null,
  ) => {
    changes.set(`${address.row}:${address.column}`, {
      sheetId,
      address: { ...address },
      content,
      ...(style === undefined ? {} : { style: style ? cloneCellStyle(style) : null }),
      ...(namedStyle === undefined
        ? {}
        : { namedStyle: cloneCellNamedStyleBinding(namedStyle) ?? null }),
      ...(hyperlink === undefined ? {} : { hyperlink: cloneCellHyperlink(hyperlink) ?? null }),
      ...(sparkline === undefined ? {} : { sparkline: cloneCellSparkline(sparkline) ?? null }),
      ...(note === undefined ? {} : { note: cloneCellNote(note) ?? null }),
      ...(threadedComments === undefined
        ? {}
        : { threadedComments: cloneCellThreadedComments(threadedComments) ?? null }),
    });
  };

  const clearRange = options?.clearRange ? normalizeRange(options.clearRange) : undefined;
  if (clearRange) assertCellRange(clearRange);
  for (let row = 0; row < size.rowCount; row += 1) {
    for (let column = 0; column < size.columnCount; column += 1) {
      const address = { row: anchor.row + row, column: anchor.column + column };
      const content = contents[row]?.[column] ?? null;
      setChange(
        address,
        content,
        options?.styles ? (options.styles[row]?.[column] ?? null) : undefined,
        options?.namedStyles ? (options.namedStyles[row]?.[column] ?? null) : undefined,
        options?.hyperlinks ? (options.hyperlinks[row]?.[column] ?? null) : undefined,
        options?.notes ? (options.notes[row]?.[column] ?? null) : undefined,
        options?.sparklines ? (options.sparklines[row]?.[column] ?? null) : undefined,
        options?.threadedComments ? (options.threadedComments[row]?.[column] ?? null) : undefined,
      );
    }
  }
  return {
    ...createBatchSetCellContentsCommand([...changes.values()], {
      reconcileBorders: Boolean(options?.styles),
    }),
    ...(clearRange ? { clearRange: { sheetId, range: clearRange } } : {}),
  };
}

type TableMetadataEdit =
  | { kind: "rename"; tableId: string; columnIndex: number; caption: string }
  | { kind: "appendRow"; tableId: string }
  | { kind: "appendColumn"; tableId: string; caption: string };

function rangesIntersect(left: CellRange, right: CellRange): boolean {
  return (
    left.start.row <= right.end.row &&
    left.end.row >= right.start.row &&
    left.start.column <= right.end.column &&
    left.end.column >= right.start.column
  );
}

function canExpandTable(sheet: Sheet, table: SheetTable, range: CellRange): boolean {
  return (
    !(sheet.tables ?? []).some(
      (entry) => entry.id !== table.id && rangesIntersect(entry.range, range),
    ) && !sheet.mergedCells.some((merged) => doMergedCellRangesIntersect(merged, range))
  );
}

/** Header normalization consists only of trimming and an inherited uniqueness suffix. */
function normalizeHeaderContent(content: CellContent | null, caption: string): CellContent {
  if (content?.kind !== "literal" || typeof content.value !== "string" || !content.fontRuns?.length)
    return { kind: "literal", value: caption };
  const textDocument = normalizeCellTextCaption(
    { text: content.value, fontRuns: content.fontRuns },
    caption,
  );
  return {
    kind: "literal",
    value: textDocument.text,
    ...(textDocument.fontRuns ? { fontRuns: textDocument.fontRuns } : {}),
  };
}

function getUniqueTableCaption(table: SheetTable, columnIndex: number, source: string): string {
  const base = source || `Column${columnIndex + 1}`;
  const used = new Set(
    table.columns
      .filter((_, index) => index !== columnIndex)
      .map((entry) => entry.name.trim().toLowerCase()),
  );
  let caption = base;
  let suffix = 2;
  while (used.has(caption.toLowerCase())) caption = `${base}${suffix++}`;
  return caption;
}

export function getTableMetadataEdit(
  sheet: Sheet,
  change: CellContentChange,
): TableMetadataEdit | undefined {
  const { row, column } = change.address;
  for (const table of sheet.tables ?? []) {
    if (
      table.headerRow &&
      row === table.range.start.row &&
      column >= table.range.start.column &&
      column <= table.range.end.column
    ) {
      // Formula headers keep their formula. Literal headers are always normalized
      // into a usable, unique table caption and displayed with that same text.
      if (change.content?.kind !== "literal" && change.content !== null) return undefined;
      const columnIndex = column - table.range.start.column;
      const source =
        change.content?.kind === "literal" ? String(change.content.value ?? "").trim() : "";
      return {
        kind: "rename",
        tableId: table.id,
        columnIndex,
        caption: getUniqueTableCaption(table, columnIndex, source),
      };
    }
    if (change.content === null) continue;
    if (
      !table.totalRow &&
      column >= table.range.start.column &&
      column <= table.range.end.column &&
      row === table.range.end.row + 1
    ) {
      const range = { start: { ...table.range.start }, end: { ...table.range.end, row } };
      if (canExpandTable(sheet, table, range)) return { kind: "appendRow", tableId: table.id };
      continue;
    }
    if (
      !table.totalRow &&
      row >= table.range.start.row &&
      row <= table.range.end.row &&
      column === table.range.end.column + 1
    ) {
      const range = { start: { ...table.range.start }, end: { ...table.range.end, column } };
      if (canExpandTable(sheet, table, range)) {
        const source =
          table.headerRow && row === table.range.start.row && change.content?.kind === "literal"
            ? String(change.content.value ?? "").trim()
            : "";
        return {
          kind: "appendColumn",
          tableId: table.id,
          caption: getUniqueTableCaption(table, table.columns.length, source),
        };
      }
    }
  }
  return undefined;
}

import { beginTableEditTransaction } from "./table-transaction.js";

function applySetCellContentsCommandInner(
  workbook: Workbook,
  command: SetCellContentsCommand,
  calculatedColumnUpdate?: import("../table-calculated-columns.js").CalculatedColumnUpdate,
  onMutation?: (mutation: WorkbookCommandMutation) => void,
): WorkbookCommand | null {
  if (!Array.isArray(command.changes)) {
    throw invalidCommandPayload("changes", command.changes);
  }
  if (command.conditionalFormats !== undefined && !Array.isArray(command.conditionalFormats))
    throw invalidCommandPayload("conditionalFormats", command.conditionalFormats);
  const ruleSheetIds = new Set<string>();
  const conditionalFormats = (command.conditionalFormats ?? []).map((entry) => {
    if (!entry || ruleSheetIds.has(entry.sheetId))
      throw invalidCommandPayload("conditionalFormats", entry);
    const sheet = getSheetOrThrow(workbook, entry.sheetId);
    ruleSheetIds.add(entry.sheetId);
    return { sheet, rules: normalizeConditionalFormatRules(entry.rules) };
  });
  const resolvers = new Map<string, MergedCellRangeResolver>();
  const getResolver = (sheetId: string) => {
    const cached = resolvers.get(sheetId);
    if (cached) return cached;
    const resolver = new MergedCellRangeResolver(getSheetOrThrow(workbook, sheetId).mergedCells);
    resolvers.set(sheetId, resolver);
    return resolver;
  };
  const addresses = new Set<string>();
  const normalizedChanges = command.changes.map((change, index) => {
    if (!change || typeof change !== "object") {
      throw invalidCommandPayload(`changes.${index}`, change);
    }
    if (!change.address || typeof change.address !== "object") {
      throw invalidCommandPayload(`changes.${index}.address`, change.address);
    }
    assertCellAddress(change.address);
    getSheetOrThrow(workbook, change.sheetId);
    const key = `${change.sheetId}:${change.address.row}:${change.address.column}`;
    if (addresses.has(key)) {
      throw invalidCommandPayload(
        `changes.${index}.address`,
        change.address,
        "Duplicate cell change.",
      );
    }
    addresses.add(key);
    const anchor = getResolver(change.sheetId).getAnchor(change.address);
    if (
      command.changes.length > 1 &&
      anchor &&
      (anchor.row !== change.address.row || anchor.column !== change.address.column)
    ) {
      throw invalidCommandPayload(
        `changes.${index}.address`,
        change.address,
        "Batch cell updates cannot target a merged cell tail.",
      );
    }
    return {
      sheetId: change.sheetId,
      // A direct edit of a displayed merge tail belongs to its sole anchor.
      address: anchor ?? { ...change.address },
      content: normalizeCommandCellContent(change.content, `changes.${index}.content`),
      ...(Object.hasOwn(change, "style")
        ? {
            style:
              validateCommandPayload(`changes.${index}.style`, change.style, () =>
                normalizeCellStyle(change.style),
              ) ?? null,
          }
        : {}),
      ...(Object.hasOwn(change, "namedStyle")
        ? {
            namedStyle:
              validateCommandPayload(`changes.${index}.namedStyle`, change.namedStyle, () =>
                cloneCellNamedStyleBinding(change.namedStyle ?? undefined),
              ) ?? null,
          }
        : {}),
      ...(Object.hasOwn(change, "hyperlink")
        ? {
            hyperlink:
              validateCommandPayload(`changes.${index}.hyperlink`, change.hyperlink, () =>
                cloneCellHyperlink(change.hyperlink ?? undefined),
              ) ?? null,
          }
        : {}),
      ...(Object.hasOwn(change, "sparkline")
        ? {
            sparkline:
              validateCommandPayload("sparkline", change.sparkline, () =>
                cloneCellSparkline(change.sparkline),
              ) ?? null,
          }
        : {}),
      ...(Object.hasOwn(change, "note")
        ? {
            note:
              validateCommandPayload(`changes.${index}.note`, change.note, () =>
                cloneCellNote(change.note ?? undefined),
              ) ?? null,
          }
        : {}),
      ...(Object.hasOwn(change, "threadedComments")
        ? {
            threadedComments:
              validateCommandPayload(
                `changes.${index}.threadedComments`,
                change.threadedComments,
                () => cloneCellThreadedComments(change.threadedComments ?? undefined),
              ) ?? null,
          }
        : {}),
    } satisfies CellContentChange;
  });
  const tableMetadataEdit =
    !command.clearRange && (normalizedChanges.length === 1 || command.inputIntent === "manual")
      ? getTableMetadataEdit(
          getSheetOrThrow(workbook, normalizedChanges[0]!.sheetId),
          normalizedChanges[0]!,
        )
      : undefined;
  if (
    tableMetadataEdit?.kind === "rename" ||
    (tableMetadataEdit?.kind === "appendColumn" &&
      normalizedChanges[0]!.address.row ===
        getSheetOrThrow(workbook, normalizedChanges[0]!.sheetId).tables?.find(
          (table) => table.id === tableMetadataEdit.tableId,
        )?.range.start.row)
  )
    normalizedChanges[0]!.content = normalizeHeaderContent(
      normalizedChanges[0]!.content,
      tableMetadataEdit.caption,
    );
  const tableEditTx =
    tableMetadataEdit || calculatedColumnUpdate ? beginTableEditTransaction(workbook) : undefined;
  if (tableEditTx) {
    if (tableMetadataEdit && normalizedChanges.length > 0) {
      tableEditTx.captureSheetTables(normalizedChanges[0]!.sheetId);
    }
    if (calculatedColumnUpdate) {
      tableEditTx.captureSheetTables(calculatedColumnUpdate.sheetId);
    }
  }

  const getChangeKey = (sheetId: string, address: CellAddress) =>
    `${sheetId}:${address.row}:${address.column}`;
  const explicitTargetKeys = new Set(
    normalizedChanges.map((change) => getChangeKey(change.sheetId, change.address)),
  );
  const clearChanges: CellContentChange[] = [];
  if (command.clearRange) {
    const clearRange = validateCommandPayload("clearRange.range", command.clearRange.range, () => {
      const normalized = normalizeRange(command.clearRange!.range);
      assertCellRange(normalized);
      return normalized;
    });
    const clearSheet = getSheetOrThrow(workbook, command.clearRange.sheetId);
    const clearResolver = getResolver(clearSheet.id);
    const queuedClearKeys = new Set<string>();
    const enqueueClear = (address: CellAddress) => {
      const anchor = clearResolver.getAnchor(address) ?? address;
      const key = getChangeKey(clearSheet.id, anchor);
      if (explicitTargetKeys.has(key) || queuedClearKeys.has(key)) return;
      queuedClearKeys.add(key);
      clearChanges.push({
        sheetId: clearSheet.id,
        address: { ...anchor },
        content: null,
        style: null,
      });
    };
    for (const [key] of clearSheet.cells) {
      const address = parseCellKey(key);
      if (
        address.row < clearRange.start.row ||
        address.row > clearRange.end.row ||
        address.column < clearRange.start.column ||
        address.column > clearRange.end.column
      ) {
        continue;
      }
      enqueueClear(address);
    }
    for (const merged of clearSheet.mergedCells) {
      if (
        rangesIntersect(merged, clearRange) &&
        clearSheet.cells.has(`${merged.start.row}:${merged.start.column}`)
      ) {
        enqueueClear(merged.start);
      }
    }
  }
  const effectiveChanges = clearChanges.length
    ? [...clearChanges, ...normalizedChanges]
    : normalizedChanges;

  const reverseChanges: CellContentChange[] = [];
  const reverseChangesByAddress = new Map<string, CellContentChange>();
  const initialStates = new Map<
    string,
    {
      sheetId: string;
      address: CellAddress;
      content: CellContent | null;
      style: CellStyle | undefined;
      namedStyle: import("../workbook.js").CellNamedStyleBinding | undefined;
      hyperlink: import("../workbook.js").CellHyperlink | undefined;
      note: import("../workbook.js").CellNote | undefined;
      threadedComments: import("../workbook.js").CellThreadedComment[] | undefined;
      sparkline: CellSparkline | undefined;
    }
  >();
  const normalizedChangesByAddress = new Map(
    effectiveChanges.map((change) => [getChangeKey(change.sheetId, change.address), change]),
  );

  for (const change of effectiveChanges) {
    const sheet = getSheetOrThrow(workbook, change.sheetId);
    const key = getChangeKey(change.sheetId, change.address);
    if (initialStates.has(key)) continue;
    initialStates.set(key, {
      sheetId: change.sheetId,
      address: { ...change.address },
      content: getCellContent(sheet, change.address),
      style: cloneCellStyle(getCellStyle(sheet, change.address) as CellStyle | undefined),
      namedStyle: cloneCellNamedStyleBinding(getCellNamedStyle(sheet, change.address)),
      hyperlink: cloneCellHyperlink(getCellHyperlink(sheet, change.address)),
      note: cloneCellNote(getCellNote(sheet, change.address)),
      threadedComments: cloneCellThreadedComments(getCellThreadedComments(sheet, change.address)),
      sparkline: cloneCellSparkline(getCellSparkline(sheet, change.address)),
    });
  }

  const recordReverseChange = (
    sheetId: string,
    address: CellAddress,
    includeStyle: boolean,
    fallback?: {
      content: CellContent | null;
      style: CellStyle | undefined;
      namedStyle: import("../workbook.js").CellNamedStyleBinding | undefined;
      hyperlink: import("../workbook.js").CellHyperlink | undefined;
      note: import("../workbook.js").CellNote | undefined;
      threadedComments: import("../workbook.js").CellThreadedComment[] | undefined;
      sparkline: CellSparkline | undefined;
    },
  ) => {
    const key = getChangeKey(sheetId, address);
    const previous =
      initialStates.get(key) ??
      (fallback ? { sheetId, address: { ...address }, ...fallback } : undefined);
    if (!previous)
      throw new Error(`Missing previous state for cell ${address.row}:${address.column}.`);
    const originalChange = normalizedChangesByAddress.get(key);
    const existing = reverseChangesByAddress.get(key);
    if (existing) {
      if (includeStyle && !("style" in existing))
        Object.assign(existing, { style: previous.style ?? null });
      return;
    }
    const reverseChange: CellContentChange = {
      sheetId,
      address: { ...address },
      content: previous.content,
      ...(includeStyle ? { style: previous.style ?? null } : {}),
      ...(originalChange && "namedStyle" in originalChange
        ? { namedStyle: previous.namedStyle ?? null }
        : {}),
      ...(originalChange && "hyperlink" in originalChange
        ? { hyperlink: previous.hyperlink ?? null }
        : {}),
      ...(originalChange && "sparkline" in originalChange
        ? { sparkline: previous.sparkline ?? null }
        : {}),
      ...(originalChange && "note" in originalChange ? { note: previous.note ?? null } : {}),
      ...(originalChange && "threadedComments" in originalChange
        ? { threadedComments: previous.threadedComments ?? null }
        : {}),
    };
    reverseChanges.push(reverseChange);
    reverseChangesByAddress.set(key, reverseChange);
  };

  const changedContentCells: CellCoordinateRef[] = [];
  const changedContentCellKeys = new Set<string>();
  let layoutStable = true;

  for (const change of effectiveChanges) {
    const sheet = getSheetOrThrow(workbook, change.sheetId);
    const key = getChangeKey(change.sheetId, change.address);
    const previous = initialStates.get(key)!;
    const valueChanged = setCellContent(sheet, change.address, change.content);
    const styleChanged =
      "style" in change ? setCellStyle(sheet, change.address, change.style) : false;
    const namedStyleChanged =
      "namedStyle" in change
        ? setCellNamedStyle(
            sheet,
            change.address,
            getCellStyle(sheet, change.address),
            (change as CellContentChange).namedStyle,
          )
        : false;
    const hyperlinkChanged =
      "hyperlink" in change
        ? setCellHyperlink(sheet, change.address, (change as CellContentChange).hyperlink)
        : false;
    const noteChanged =
      "note" in change
        ? setCellNote(sheet, change.address, (change as CellContentChange).note)
        : false;
    const threadedCommentsChanged =
      "threadedComments" in change
        ? setCellThreadedComments(
            sheet,
            change.address,
            (change as CellContentChange).threadedComments,
          )
        : false;
    const sparklineChanged =
      "sparkline" in change ? setCellSparkline(sheet, change.address, change.sparkline) : false;
    if (valueChanged) {
      if (!changedContentCellKeys.has(key)) {
        changedContentCellKeys.add(key);
        changedContentCells.push({
          sheetId: change.sheetId,
          address: { ...change.address },
        });
      }
      if (
        !isSingleLineLiteralContent(previous.content) ||
        !isSingleLineLiteralContent(change.content) ||
        Boolean(previous.style || previous.namedStyle)
      ) {
        layoutStable = false;
      }
    }
    if (
      styleChanged ||
      namedStyleChanged ||
      hyperlinkChanged ||
      noteChanged ||
      threadedCommentsChanged ||
      sparklineChanged
    ) {
      layoutStable = false;
    }
    if (
      valueChanged ||
      styleChanged ||
      namedStyleChanged ||
      hyperlinkChanged ||
      noteChanged ||
      threadedCommentsChanged ||
      sparklineChanged
    ) {
      recordReverseChange(change.sheetId, change.address, "style" in change);
    }
  }

  if (command.reconcileBorders) {
    const targetsBySheet = new Map<
      string,
      Map<string, { address: CellAddress; patch: CellBorderPatch }>
    >();
    for (const change of effectiveChanges) {
      if (!("style" in change)) continue;
      const targets = targetsBySheet.get(change.sheetId) ?? new Map();
      targets.set(getCellBorderTargetKey(change.address), {
        address: { ...change.address },
        patch: getExactCellBorderPatch(normalizeCellStyle(change.style)),
      });
      targetsBySheet.set(change.sheetId, targets);
    }
    for (const [sheetId, targets] of targetsBySheet) {
      const cleanupPatches = new Map<string, { address: CellAddress; patch: CellStylePatch }>();
      reconcileCellBorderTargets(targets, (address, patch) => {
        const mergeAwareAddress = getResolver(sheetId).getAnchor(address) ?? address;
        const key = getCellBorderTargetKey(mergeAwareAddress);
        const existing = cleanupPatches.get(key);
        if (existing) Object.assign(existing.patch, patch);
        else
          cleanupPatches.set(key, {
            address: { ...mergeAwareAddress },
            patch: { ...patch },
          });
      });
      const sheet = getSheetOrThrow(workbook, sheetId);
      for (const { address, patch } of cleanupPatches.values()) {
        const previousContent = getCellContent(sheet, address);
        const previousStyle = cloneCellStyle(getCellStyle(sheet, address) as CellStyle | undefined);
        if (setCellStyle(sheet, address, mergeCellStyle(previousStyle, patch))) {
          layoutStable = false;
          const prevHyperlink = cloneCellHyperlink(getCellHyperlink(sheet, address));
          const prevNote = cloneCellNote(getCellNote(sheet, address));
          const prevThreadedComments = cloneCellThreadedComments(
            getCellThreadedComments(sheet, address),
          );
          const prevSparkline = cloneCellSparkline(getCellSparkline(sheet, address));
          const prevNamedStyle = cloneCellNamedStyleBinding(getCellNamedStyle(sheet, address));
          if (tableEditTx) {
            tableEditTx.recordCellDelta({
              sheetId,
              address: { row: address.row, column: address.column },
              content: previousContent ? cloneCellContent(previousContent) : null,
              style: previousStyle ?? null,
              namedStyle: prevNamedStyle ?? null,
              hyperlink: prevHyperlink ?? null,
              note: prevNote ?? null,
              threadedComments: prevThreadedComments ?? null,
              sparkline: prevSparkline ?? null,
            });
          }
          recordReverseChange(sheetId, address, true, {
            content: previousContent,
            style: previousStyle,
            namedStyle: prevNamedStyle,
            hyperlink: prevHyperlink,
            note: prevNote,
            threadedComments: prevThreadedComments,
            sparkline: prevSparkline,
          });
        }
      }
    }
  }
  const previousRules: NonNullable<SetCellContentsCommand["conditionalFormats"]> = [];
  for (const { sheet, rules } of conditionalFormats) {
    if (JSON.stringify(sheet.conditionalFormats ?? []) === JSON.stringify(rules)) continue;
    previousRules.push({
      sheetId: sheet.id,
      rules: (sheet.conditionalFormats ?? []).map(cloneConditionalFormatRule),
    });
    sheet.conditionalFormats = rules;
  }
  if (previousRules.length > 0) layoutStable = false;
  // A single interactive edit owns one history entry. Keep table membership and
  // column captions in the document rather than asking the UI to infer them.
  if (tableMetadataEdit) {
    const change = normalizedChanges[0]!;
    const sheet = getSheetOrThrow(workbook, change.sheetId);
    const table = (sheet.tables ?? []).find((entry) => entry.id === tableMetadataEdit.tableId)!;
    const columnRenames: Array<{ tableName: string; previousName: string; nextName: string }> = [];
    let next = table;
    if (tableMetadataEdit.kind === "rename") {
      const previousName = table.columns[tableMetadataEdit.columnIndex]!.name;
      const columns = table.columns.map((entry, index) =>
        index === tableMetadataEdit.columnIndex
          ? { ...entry, name: tableMetadataEdit.caption }
          : entry,
      );
      next = { ...table, columns };
      if (previousName !== tableMetadataEdit.caption)
        columnRenames.push({
          tableName: table.name,
          previousName,
          nextName: tableMetadataEdit.caption,
        });
    } else if (tableMetadataEdit.kind === "appendRow") {
      const row = change.address.row;
      next = {
        ...table,
        range: { start: { ...table.range.start }, end: { ...table.range.end, row } },
        filter: table.filter
          ? {
              ...table.filter,
              range: {
                start: { ...table.filter.range.start },
                end: { ...table.filter.range.end, row },
              },
            }
          : null,
      };
    } else {
      const column = change.address.column;
      const name = tableMetadataEdit.caption;
      next = {
        ...table,
        columns: [...table.columns, { id: `column-${table.columns.length + 1}`, name }],
        range: { start: { ...table.range.start }, end: { ...table.range.end, column } },
        filter: table.filter
          ? {
              ...table.filter,
              range: {
                start: { ...table.filter.range.start },
                end: { ...table.filter.range.end, column },
              },
            }
          : null,
      };
    }
    sheet.tables = (sheet.tables ?? []).map((entry) => (entry.id === next.id ? next : entry));
    if (
      tableMetadataEdit.kind === "appendColumn" &&
      table.headerRow &&
      change.address.row !== table.range.start.row
    ) {
      const headerAddress = { row: table.range.start.row, column: change.address.column };
      tableEditTx?.captureCell(sheet, headerAddress);
      setCellContent(sheet, headerAddress, {
        kind: "literal",
        value: tableMetadataEdit.caption,
      });
    }
    for (const rename of columnRenames) {
      for (const formulaSheet of workbook.sheets.values())
        for (const [key, cell] of formulaSheet.cells) {
          if (cell.content?.kind !== "formula") continue;
          const address = parseCellKey(key);
          const owningTable = (formulaSheet.tables ?? []).find(
            (entry) =>
              address.row >= entry.range.start.row &&
              address.row <= entry.range.end.row &&
              address.column >= entry.range.start.column &&
              address.column <= entry.range.end.column,
          );
          const source = renameTableColumnReferences(
            cell.content.formula.source,
            rename.tableName,
            rename.previousName,
            rename.nextName,
            owningTable?.name,
          );
          if (source === cell.content.formula.source) continue;
          tableEditTx?.recordFormulaEdit(formulaSheet.id, address, cell.content.formula.source);
          setCellContent(formulaSheet, address, { kind: "formula", formula: { source } });
        }
      tableEditTx?.trackCalculatedColumnFormulas();
      mapTableCalculatedColumnFormulas(workbook, (source, _sheet, table) =>
        renameTableColumnReferences(
          source,
          rename.tableName,
          rename.previousName,
          rename.nextName,
          table.name,
        ),
      );
    }
    for (const rev of reverseChanges) {
      const state = initialStates.get(getChangeKey(rev.sheetId, rev.address));
      if (!state) continue;
      tableEditTx!.recordCellDelta({
        sheetId: state.sheetId,
        address: { row: state.address.row, column: state.address.column },
        content: state.content ? cloneCellContent(state.content) : null,
        style: state.style ?? null,
        namedStyle: state.namedStyle ?? null,
        hyperlink: state.hyperlink ?? null,
        note: state.note ?? null,
        threadedComments: state.threadedComments ?? null,
        sparkline: state.sparkline ?? null,
      });
    }
    return tableEditTx!.finish();
  }

  if (calculatedColumnUpdate) {
    const sheet = getSheetOrThrow(workbook, calculatedColumnUpdate.sheetId);
    sheet.tables = sheet.tables!.map((table) =>
      table.id !== calculatedColumnUpdate.tableId
        ? table
        : {
            ...table,
            columns: table.columns.map((column) =>
              column.id !== calculatedColumnUpdate.columnId
                ? column
                : {
                    ...column,
                    calculatedColumnFormula: calculatedColumnUpdate.source,
                  },
            ),
          },
    );
    for (const rev of reverseChanges) {
      const state = initialStates.get(getChangeKey(rev.sheetId, rev.address));
      if (!state) continue;
      tableEditTx!.recordCellDelta({
        sheetId: state.sheetId,
        address: { row: state.address.row, column: state.address.column },
        content: state.content ? cloneCellContent(state.content) : null,
        style: state.style ?? null,
        namedStyle: state.namedStyle ?? null,
        hyperlink: state.hyperlink ?? null,
        note: state.note ?? null,
        threadedComments: state.threadedComments ?? null,
        sparkline: state.sparkline ?? null,
      });
    }
    return tableEditTx!.finish();
  }
  if (!reverseChanges.length && !previousRules.length) return null;
  onMutation?.({
    calculationInvalidation: changedContentCells.length > 0 ? "cells" : "none",
    ...(changedContentCells.length > 0 ? { changedContentCells } : {}),
    layoutStable,
  });
  reverseChanges.reverse();
  return {
    ...createBatchSetCellContentsCommand(reverseChanges),
    ...(previousRules.length ? { conditionalFormats: previousRules } : {}),
  };
}

export function applySetCellContentsCommandDetailed(
  workbook: Workbook,
  command: SetCellContentsCommand,
  calculatedColumnUpdate?: import("../table-calculated-columns.js").CalculatedColumnUpdate,
): { inverse: WorkbookCommand; mutation: WorkbookCommandMutation } | null {
  let mutation: WorkbookCommandMutation | undefined;
  const inverse = applySetCellContentsCommandInner(
    workbook,
    command,
    calculatedColumnUpdate,
    (recorded) => {
      mutation = recorded;
    },
  );
  if (!inverse) return null;
  return {
    inverse,
    mutation:
      inverse.type === "restoreTableTransaction" || inverse.type === "restoreTableEdit"
        ? FULL_WORKBOOK_MUTATION
        : (mutation ?? FULL_WORKBOOK_MUTATION),
  };
}

export function applySetCellContentsCommand(
  workbook: Workbook,
  command: SetCellContentsCommand,
  calculatedColumnUpdate?: import("../table-calculated-columns.js").CalculatedColumnUpdate,
): WorkbookCommand | null {
  return (
    applySetCellContentsCommandDetailed(workbook, command, calculatedColumnUpdate)?.inverse ?? null
  );
}

export function applyClearCellRangeCommandDetailed(
  workbook: Workbook,
  command: ClearCellRangeCommand,
): { inverse: SetCellContentsCommand; mutation: WorkbookCommandMutation } | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const range = expandSelectionToMergedCellRanges(normalizeRange(command.range), sheet.mergedCells);
  assertCellRange(range);
  const reverseChanges: CellContentChange[] = [];
  for (const [key, cell] of sheet.cells) {
    const address = parseCellKey(key);
    if (
      address.row < range.start.row ||
      address.row > range.end.row ||
      address.column < range.start.column ||
      address.column > range.end.column ||
      cell.content === undefined
    ) {
      continue;
    }
    reverseChanges.push({
      sheetId: command.sheetId,
      address,
      content: cloneCellContent(cell.content),
    });
    setCellContent(sheet, address, null);
  }
  if (reverseChanges.length === 0) return null;
  return {
    inverse: createBatchSetCellContentsCommand(reverseChanges),
    mutation: {
      calculationInvalidation: "cells",
      changedContentCells: reverseChanges.map(({ sheetId, address }) => ({
        sheetId,
        address: { ...address },
      })),
      layoutStable: false,
    },
  };
}

export function applyClearCellRangeCommand(
  workbook: Workbook,
  command: ClearCellRangeCommand,
): SetCellContentsCommand | null {
  return applyClearCellRangeCommandDetailed(workbook, command)?.inverse ?? null;
}

function captureMoveDeltaCell(sheet: Sheet, address: CellAddress): MoveCellRangeDeltaCell {
  return {
    address: { ...address },
    content: getCellContent(sheet, address),
    style: cloneCellStyle(getCellStyle(sheet, address) as CellStyle | undefined) ?? null,
    namedStyle: cloneCellNamedStyleBinding(getCellNamedStyle(sheet, address)) ?? null,
    hyperlink: cloneCellHyperlink(getCellHyperlink(sheet, address)) ?? null,
    note: cloneCellNote(getCellNote(sheet, address)) ?? null,
    threadedComments: cloneCellThreadedComments(getCellThreadedComments(sheet, address)) ?? null,
    sparkline: cloneCellSparkline(getCellSparkline(sheet, address)) ?? null,
  };
}

function isMoveDeltaCellMatchingSheet(sheet: Sheet, entry: MoveCellRangeDeltaCell): boolean {
  const cell = sheet.cells.get(`${entry.address.row}:${entry.address.column}`);
  return (
    areCellContentsEqual(cell?.content, entry.content ?? undefined) &&
    JSON.stringify(cell?.style ?? null) === JSON.stringify(entry.style) &&
    JSON.stringify(cell?.namedStyle ?? null) === JSON.stringify(entry.namedStyle) &&
    JSON.stringify(cell?.hyperlink ?? null) === JSON.stringify(entry.hyperlink) &&
    JSON.stringify(cell?.note ?? null) === JSON.stringify(entry.note) &&
    (entry.threadedComments === undefined ||
      areCellThreadedCommentsEqual(cell?.threadedComments, entry.threadedComments)) &&
    JSON.stringify(cell?.sparkline ?? null) === JSON.stringify(entry.sparkline)
  );
}

function applyMoveDeltaCell(sheet: Sheet, entry: MoveCellRangeDeltaCell): boolean {
  let changed = false;
  if (setCellContent(sheet, entry.address, entry.content)) changed = true;
  if (setCellNamedStyle(sheet, entry.address, entry.style, entry.namedStyle)) changed = true;
  if (setCellHyperlink(sheet, entry.address, entry.hyperlink)) changed = true;
  if (setCellNote(sheet, entry.address, entry.note)) changed = true;
  if (
    "threadedComments" in entry &&
    setCellThreadedComments(sheet, entry.address, entry.threadedComments)
  ) {
    changed = true;
  }
  if (setCellSparkline(sheet, entry.address, entry.sparkline ?? undefined)) changed = true;
  return changed;
}

export function applyMoveCellRangeCommand(
  workbook: Workbook,
  command: MoveCellRangeCommand,
): RestoreMoveCellRangeCommand | null {
  const source = normalizeRange(command.source);
  assertCellRange(source);
  assertCellAddress(command.destination);
  const end = {
    row: command.destination.row + source.end.row - source.start.row,
    column: command.destination.column + source.end.column - source.start.column,
  };
  assertCellAddress(end);
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const destination = { start: { ...command.destination }, end };
  if (
    sheet.mergedCells.some(
      (merged) =>
        doMergedCellRangesIntersect(merged, source) ||
        doMergedCellRangesIntersect(merged, destination),
    )
  ) {
    throw invalidCommandPayload(
      "source",
      command.source,
      "Moving merged cells is not supported until merged move semantics are defined.",
    );
  }
  if (
    source.start.row === command.destination.row &&
    source.start.column === command.destination.column
  )
    return null;
  const pivotTables = capturePivotTables(workbook);
  const contains = (range: CellRange, address: CellAddress) =>
    address.row >= range.start.row &&
    address.row <= range.end.row &&
    address.column >= range.start.column &&
    address.column <= range.end.column;
  const moveAddress = (address: CellAddress): CellAddress =>
    contains(source, address)
      ? {
          row: address.row + destination.start.row - source.start.row,
          column: address.column + destination.start.column - source.start.column,
        }
      : { ...address };
  const nextPivots = transformPivotReferences(pivotTables, sheet.id, moveAddress, (range) => {
    if (contains(source, range.start) && contains(source, range.end))
      return { start: moveAddress(range.start), end: moveAddress(range.end) };
    return doMergedCellRangesIntersect(range, source) ? null : range;
  });
  assertConditionalFormatCrossSheetMoveSupported(workbook, sheet.id);
  const conditionalFormatFormulaSources = getConditionalFormatFormulaSources(workbook, sheet.id);
  const previousConditionalFormats = (sheet.conditionalFormats ?? []).map(
    cloneConditionalFormatRule,
  );
  const conditionalFormats = moveConditionalFormatRules(
    sheet.conditionalFormats ?? [],
    source,
    command.destination,
  );
  const conditionalFormatsChanged =
    JSON.stringify(conditionalFormats) !== JSON.stringify(previousConditionalFormats);
  const captured = [...sheet.cells].flatMap(([key, cell]) => {
    const address = parseCellKey(key);
    return address.row >= source.start.row &&
      address.row <= source.end.row &&
      address.column >= source.start.column &&
      address.column <= source.end.column
      ? [
          {
            address,
            content: cell.content ? cloneCellContent(cell.content) : undefined,
            style: cloneCellStyle(cell.style),
            namedStyle: cloneCellNamedStyleBinding(cell.namedStyle),
            hyperlink: cloneCellHyperlink(cell.hyperlink),
            note: cloneCellNote(cell.note),
            threadedComments: cloneCellThreadedComments(cell.threadedComments),
            sparkline: cloneCellSparkline(cell.sparkline),
          },
        ]
      : [];
  });
  const isIn = (address: CellAddress, range: CellRange) =>
    address.row >= range.start.row &&
    address.row <= range.end.row &&
    address.column >= range.start.column &&
    address.column <= range.end.column;
  const affected = new Map<string, CellAddress>();
  for (const [key] of sheet.cells) {
    const address = parseCellKey(key);
    if (isIn(address, source) || isIn(address, destination)) affected.set(key, address);
  }
  // Rectangular sources keep their established cut-move coordinates. Identity
  // maintenance follows complete physical bands only, retiring overwritten cells.
  const moveIdentityCell = (address: CellAddress): CellAddress | null =>
    contains(source, address)
      ? moveAddress(address)
      : contains(destination, address)
        ? null
        : { ...address };
  const previousDrawings = normalizeSheetDrawings(sheet.drawings ?? []);
  const nextDrawings = mapLocalTextReferences(previousDrawings, sheet.id, moveAddress).map(
    (drawing) =>
      drawing.kind === "chart" && drawing.chart.rectangleSeries !== undefined
        ? mapDrawingSource(
            drawing,
            (range) => range,
            (band) => mapChartSourceVectorCells(band, moveIdentityCell),
          )
        : drawing,
  );
  const localDrawingReferencesChanged =
    JSON.stringify(nextDrawings) !== JSON.stringify(previousDrawings);
  assertShapeObjectsWithConnectorsForSheet(nextDrawings, sheet);
  const externalDrawings = planExternalTextReferenceChanges(workbook, sheet.id, moveAddress);

  const deltaCells = new Map<string, MoveCellRangeDeltaCell>();
  for (const [key, address] of affected) {
    deltaCells.set(key, captureMoveDeltaCell(sheet, address));
  }
  for (const cell of captured) {
    const address = {
      row: command.destination.row + cell.address.row - source.start.row,
      column: command.destination.column + cell.address.column - source.start.column,
    };
    const key = `${address.row}:${address.column}`;
    affected.set(key, address);
    if (!deltaCells.has(key)) {
      deltaCells.set(key, captureMoveDeltaCell(sheet, address));
    }
  }

  // Sparse clear gives blank source cells overwrite semantics without iterating the rectangle.
  for (const address of affected.values()) {
    setCellContent(sheet, address, null);
    setCellStyle(sheet, address, null);
    setCellNamedStyle(sheet, address, null, null);
    setCellHyperlink(sheet, address, null);
    setCellNote(sheet, address, null);
    setCellThreadedComments(sheet, address, null);
    setCellSparkline(sheet, address, null);
  }
  for (const cell of captured) {
    const address = {
      row: command.destination.row + cell.address.row - source.start.row,
      column: command.destination.column + cell.address.column - source.start.column,
    };
    setCellContent(sheet, address, cell.content ?? null);
    setCellNamedStyle(sheet, address, cell.style ?? null, cell.namedStyle ?? null);
    setCellHyperlink(sheet, address, cell.hyperlink ?? null);
    setCellNote(sheet, address, cell.note ?? null);
    setCellThreadedComments(sheet, address, cell.threadedComments ?? null);
    setCellSparkline(sheet, address, cell.sparkline);
  }
  const formulaSources: Array<{ address: CellAddress; source: string }> = [];
  const sparklineSources: Array<{ address: CellAddress; sparkline: CellSparkline }> = [];
  for (const [key, cell] of sheet.cells) {
    let nextCell = cell;
    if (cell.sparkline) {
      const sparkline = mapSparklineRanges(
        cell.sparkline,
        (range) => mapChartSourceVectorCells(range, moveAddress),
        sheet.id,
      );
      if (JSON.stringify(sparkline) !== JSON.stringify(cell.sparkline)) {
        if (!deltaCells.has(key)) {
          sparklineSources.push({
            address: parseCellKey(key),
            sparkline: cloneCellSparkline(cell.sparkline)!,
          });
        }
        nextCell = { ...nextCell, sparkline };
        sheet.cells.set(key, nextCell);
      }
    }
    if (nextCell.content?.kind === "formula") {
      const next = transformFormulaForMove(
        nextCell.content.formula.source,
        source,
        command.destination,
      );
      if (next !== nextCell.content.formula.source) {
        if (!deltaCells.has(key)) {
          formulaSources.push({
            address: parseCellKey(key),
            source: nextCell.content.formula.source,
          });
        }
        sheet.cells.set(key, {
          ...nextCell,
          content: { kind: "formula", formula: { source: next } },
        });
      }
    }
  }
  const targets = new Map<string, { address: CellAddress; patch: CellBorderPatch }>();
  for (const address of affected.values())
    targets.set(getCellBorderTargetKey(address), {
      address,
      patch: getExactCellBorderPatch(getCellStyle(sheet, address)),
    });
  reconcileCellBorderTargets(targets, (address, patch) => {
    const key = `${address.row}:${address.column}`;
    if (!deltaCells.has(key)) {
      deltaCells.set(key, captureMoveDeltaCell(sheet, address));
    }
    return setCellNamedStyle(
      sheet,
      address,
      mergeCellStyle(getCellStyle(sheet, address), patch),
      getCellNamedStyle(sheet, address),
    );
  });
  if (localDrawingReferencesChanged) sheet.drawings = nextDrawings;
  const drawingReferencesChanged = commitExternalDrawingCollections(workbook, externalDrawings);
  sheet.conditionalFormats = conditionalFormats;
  rewriteConditionalFormatQualifiedReferencesForSheet(
    workbook,
    sheet.id,
    createConditionalFormatMoveReferenceTransform(source, command.destination),
  );
  const pivotsChanged = restorePivotTables(workbook, nextPivots);
  const cfFormulaSourcesChanged =
    JSON.stringify(getConditionalFormatFormulaSources(workbook, sheet.id)) !==
    JSON.stringify(conditionalFormatFormulaSources);
  const cellsChanged = [...deltaCells.values()].some(
    (entry) => !isMoveDeltaCellMatchingSheet(sheet, entry),
  );
  if (
    !cellsChanged &&
    formulaSources.length === 0 &&
    sparklineSources.length === 0 &&
    !localDrawingReferencesChanged &&
    !conditionalFormatsChanged &&
    !cfFormulaSourcesChanged &&
    !drawingReferencesChanged &&
    !pivotsChanged
  )
    return null;
  return {
    type: "restoreMoveCellRange",
    sheetId: command.sheetId,
    cells: [...deltaCells.values()],
    ...(formulaSources.length ? { formulaSources } : {}),
    ...(sparklineSources.length ? { sparklineSources } : {}),
    ...(localDrawingReferencesChanged ? { drawings: previousDrawings } : {}),
    ...(conditionalFormatsChanged ? { conditionalFormats: previousConditionalFormats } : {}),
    ...(cfFormulaSourcesChanged && conditionalFormatFormulaSources.length
      ? { conditionalFormatFormulaSources }
      : {}),
    ...(externalDrawings.previous.length
      ? {
          textReferenceTransform: {
            sheetId: sheet.id,
            direction: "restore" as const,
            operation: {
              type: "moveCellRange" as const,
              source: { start: { ...source.start }, end: { ...source.end } },
              destination: { ...command.destination },
            },
          },
        }
      : {}),
    ...(externalDrawings.previous.length
      ? { externalDrawingCollections: externalDrawings.previous }
      : {}),
    ...(pivotsChanged ? { pivotTables } : {}),
  };
}

export function applyRestoreMoveCellRangeCommand(
  workbook: Workbook,
  command: RestoreMoveCellRangeCommand,
): RestoreMoveCellRangeCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  if (!Array.isArray(command.cells)) throw invalidCommandPayload("cells", command.cells);
  for (const [index, entry] of command.cells.entries()) {
    if (!entry || typeof entry !== "object" || !entry.address)
      throw invalidCommandPayload(`cells.${index}`, entry);
    assertCellAddress(entry.address);
  }
  const referenceTransform = readTextReferenceTransform(command, sheet.id);
  const externalDrawings = prepareExternalDrawingCollections(
    workbook,
    sheet.id,
    readExternalDrawingCollections(command),
    referenceTransform
      ? {
          mapCell: referenceTransform.mapCell,
          direction: referenceTransform.transform.direction,
        }
      : undefined,
  );
  if (!referenceTransform && externalDrawings.next.length)
    throw invalidCommandPayload(
      "textReferenceTransform",
      undefined,
      "Changed external references require an associated movement inverse.",
    );
  if (command.drawings !== undefined) {
    validateCommandPayload("drawings", command.drawings, () => {
      const normalized = normalizeSheetDrawings(command.drawings!);
      assertShapeObjectsWithConnectorsForSheet(normalized, sheet);
      return normalized;
    });
  }
  const redoCells = command.cells.map((entry) => captureMoveDeltaCell(sheet, entry.address));
  const redoFormulaSources: Array<{ address: CellAddress; source: string }> = [];
  for (const formula of command.formulaSources ?? []) {
    assertCellAddress(formula.address);
    const cell = sheet.cells.get(`${formula.address.row}:${formula.address.column}`);
    if (cell?.content?.kind === "formula") {
      redoFormulaSources.push({
        address: { ...formula.address },
        source: cell.content.formula.source,
      });
    }
  }
  const redoSparklineSources: Array<{ address: CellAddress; sparkline: CellSparkline }> = [];
  for (const spark of command.sparklineSources ?? []) {
    assertCellAddress(spark.address);
    const current = getCellSparkline(sheet, spark.address);
    if (current) {
      redoSparklineSources.push({
        address: { ...spark.address },
        sparkline: cloneCellSparkline(current)!,
      });
    }
  }
  const redoDrawings =
    command.drawings !== undefined ? normalizeSheetDrawings(sheet.drawings ?? []) : undefined;
  const redoConditionalFormats =
    command.conditionalFormats !== undefined
      ? (sheet.conditionalFormats ?? []).map(cloneConditionalFormatRule)
      : undefined;
  const redoCfFormulaSources = command.conditionalFormatFormulaSources
    ? getConditionalFormatFormulaSources(workbook, sheet.id)
    : undefined;
  const redoPivotTables = command.pivotTables ? capturePivotTables(workbook) : undefined;

  let changed = false;
  for (const entry of command.cells) {
    if (applyMoveDeltaCell(sheet, entry)) changed = true;
  }
  for (const formula of command.formulaSources ?? []) {
    const key = `${formula.address.row}:${formula.address.column}`;
    const cell = sheet.cells.get(key);
    if (cell?.content?.kind === "formula" && cell.content.formula.source !== formula.source) {
      sheet.cells.set(key, {
        ...cell,
        content: { kind: "formula", formula: { source: formula.source } },
      });
      changed = true;
    }
  }
  for (const spark of command.sparklineSources ?? []) {
    if (setCellSparkline(sheet, spark.address, spark.sparkline)) changed = true;
  }
  if (command.drawings !== undefined) {
    const nextDrawings = normalizeSheetDrawings(command.drawings);
    if (JSON.stringify(sheet.drawings ?? []) !== JSON.stringify(nextDrawings)) {
      sheet.drawings = nextDrawings;
      changed = true;
    }
  }
  if (command.conditionalFormats !== undefined) {
    const nextRules = normalizeConditionalFormatRules(command.conditionalFormats);
    if (JSON.stringify(sheet.conditionalFormats ?? []) !== JSON.stringify(nextRules)) {
      sheet.conditionalFormats = nextRules;
      changed = true;
    }
  }
  if (command.conditionalFormatFormulaSources) {
    restoreConditionalFormatFormulaSources(workbook, command.conditionalFormatFormulaSources);
    changed = true;
  }
  const pivotsChanged = command.pivotTables
    ? restorePivotTables(workbook, command.pivotTables)
    : false;
  const externalChanged = commitExternalDrawingCollections(workbook, externalDrawings);
  if (!changed && !pivotsChanged && !externalChanged) return null;
  return {
    type: "restoreMoveCellRange",
    sheetId: command.sheetId,
    cells: redoCells,
    ...(redoFormulaSources.length ? { formulaSources: redoFormulaSources } : {}),
    ...(redoSparklineSources.length ? { sparklineSources: redoSparklineSources } : {}),
    ...(redoDrawings !== undefined ? { drawings: redoDrawings } : {}),
    ...(redoConditionalFormats !== undefined ? { conditionalFormats: redoConditionalFormats } : {}),
    ...(redoCfFormulaSources?.length
      ? { conditionalFormatFormulaSources: redoCfFormulaSources }
      : {}),
    ...(referenceTransform
      ? {
          textReferenceTransform: {
            ...referenceTransform.transform,
            direction:
              referenceTransform.transform.direction === "restore"
                ? ("reapply" as const)
                : ("restore" as const),
          },
        }
      : {}),
    ...(externalDrawings.previous.length
      ? { externalDrawingCollections: externalDrawings.previous }
      : {}),
    ...(redoPivotTables ? { pivotTables: redoPivotTables } : {}),
  };
}
