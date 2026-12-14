import {
  capturePivotTables,
  restorePivotTables,
  type PivotTablesSnapshot,
} from "../pivot-tables.js";
import { cloneCellSparkline } from "../sparklines.js";
import { cloneCellStyle } from "../style.js";
import {
  cloneCellContent,
  cloneCellHyperlink,
  cloneCellNamedStyleBinding,
  cloneCellNote,
  cloneCellThreadedComments,
  cloneFloatingImage,
  createCellKey,
  createWorkbookEvaluator,
  getCellContent,
  getCellStyle,
  getSheetMetadata,
  MAX_SHEET_COLUMNS,
  setCellContent,
  setSheetMetadata,
  type CellAddress,
  type CellRange,
  type DefinedName,
  type FloatingImage,
  type SheetDimensionAxis,
  type SheetEvaluator,
  type SheetMetadata,
  type SheetSparseCell,
  type SheetSubtotalMetadata,
  type Workbook,
} from "../workbook.js";
import { applyWorkbookCommand, applyWorkbookCommandDetailed } from "./apply.js";
import { createBatchDeleteSheetAxesCommand } from "./batch.js";
import type {
  ApplySubtotalsCommand,
  CellContentAndStyleRestore,
  RemoveSubtotalsCommand,
  RestoreSubtotalStep,
  RestoreSubtotalTransactionCommand,
  WorkbookCommand,
} from "./contracts.js";
import {
  assertCellRange,
  getSheetOrThrow,
  invalidCommandPayload,
  normalizeRange,
  parseCellKey,
} from "./helpers.js";
import { cloneSheetMetadata, cloneSubtotalMetadata } from "./metadata-transforms.js";
import {
  applyBatchInsertSheetRows,
  applySheetAxisCommand,
  createDeleteSheetAxisCommand,
} from "./structure.js";

type SheetWithSubtotals = ReturnType<typeof getSheetOrThrow>;

function clone<Value>(value: Value): Value {
  return JSON.parse(JSON.stringify(value)) as Value;
}

function columnName(column: number): string {
  let result = "";
  for (let value = column + 1; value > 0; value = Math.floor((value - 1) / 26))
    result = String.fromCharCode(65 + ((value - 1) % 26)) + result;
  return result;
}

function functionCode(operation: ApplySubtotalsCommand["operation"]): number {
  switch (operation) {
    case "average":
      return 1;
    case "count":
      return 2;
    case "max":
      return 4;
    case "min":
      return 5;
    case "product":
      return 6;
    case "sum":
      return 9;
  }
}

function keyForRow(evaluator: SheetEvaluator, command: ApplySubtotalsCommand, row: number): string {
  return JSON.stringify(
    command.groupByColumns.map((column) => evaluator.getComputedValue({ row, column })),
  );
}

type AxisSliceBackup = {
  axis: SheetDimensionAxis;
  index: number;
  cells: SheetSparseCell[];
  dimensionSize: number | undefined;
  wasHidden: boolean;
  metadata: SheetMetadata;
  floatingImages: FloatingImage[];
  formulaSources: Array<{ sheetId: string; key: string; source: string }>;
  definedNames: DefinedName[];
  pivotTables: PivotTablesSnapshot;
  cellCount: number;
  subtotalCount: number;
};

function captureAxisBackup(
  workbook: Workbook,
  sheet: SheetWithSubtotals,
  axis: SheetDimensionAxis,
  index: number,
): AxisSliceBackup {
  const cells: SheetSparseCell[] = [];
  const formulaSources: Array<{ sheetId: string; key: string; source: string }> = [];
  for (const [key, cell] of sheet.cells) {
    const address = parseCellKey(key);
    if (address[axis] === index) {
      cells.push({
        address,
        ...(cell.content === undefined ? {} : { content: cloneCellContent(cell.content) }),
        ...(cell.style ? { style: cloneCellStyle(cell.style) } : {}),
        ...(cell.namedStyle ? { namedStyle: cloneCellNamedStyleBinding(cell.namedStyle) } : {}),
        ...(cell.hyperlink ? { hyperlink: cloneCellHyperlink(cell.hyperlink) } : {}),
        ...(cell.note ? { note: cloneCellNote(cell.note) } : {}),
        ...(cell.threadedComments
          ? { threadedComments: cloneCellThreadedComments(cell.threadedComments) }
          : {}),
        ...(cell.sparkline ? { sparkline: cloneCellSparkline(cell.sparkline) } : {}),
      });
    } else if (cell.content?.kind === "formula") {
      formulaSources.push({ sheetId: sheet.id, key, source: cell.content.formula.source });
    }
  }
  for (const sourceSheet of workbook.sheets.values()) {
    if (sourceSheet.id === sheet.id) continue;
    for (const [key, cell] of sourceSheet.cells) {
      if (cell.content?.kind === "formula") {
        formulaSources.push({ sheetId: sourceSheet.id, key, source: cell.content.formula.source });
      }
    }
  }
  const dimMap = axis === "row" ? sheet.rowHeights : sheet.columnWidths;
  const hiddenSet = axis === "row" ? sheet.hiddenRows : sheet.hiddenColumns;
  return {
    axis,
    index,
    cells,
    dimensionSize: dimMap.get(index),
    wasHidden: hiddenSet?.has(index) ?? false,
    metadata: cloneSheetMetadata(getSheetMetadata(sheet)),
    floatingImages: sheet.floatingImages.map(cloneFloatingImage),
    formulaSources,
    definedNames: [...workbook.definedNames.values()].map((definition) => ({
      ...definition,
      reference: {
        sheetId: definition.reference.sheetId,
        start: { ...definition.reference.start },
        end: { ...definition.reference.end },
      },
    })),
    pivotTables: capturePivotTables(workbook),
    cellCount: sheet.cells.size,
    subtotalCount: (sheet.subtotalMetadata ?? []).length,
  };
}

function recoverDeleteAxisFailure(
  workbook: Workbook,
  sheet: SheetWithSubtotals,
  backup: AxisSliceBackup,
): void {
  const mutated =
    sheet.cells.size !== backup.cellCount ||
    (sheet.subtotalMetadata ?? []).length !== backup.subtotalCount ||
    JSON.stringify(getSheetMetadata(sheet)) !== JSON.stringify(backup.metadata);
  if (!mutated) return;
  applyWorkbookCommand(
    workbook,
    {
      type: "insertSheetAxis",
      sheetId: sheet.id,
      axis: backup.axis,
      index: backup.index,
      count: 1,
    },
    { fromHistory: true },
  );
  for (const sparse of backup.cells) {
    sheet.cells.set(createCellKey(sparse.address), {
      ...(sparse.content === undefined ? {} : { content: cloneCellContent(sparse.content) }),
      ...(sparse.style ? { style: cloneCellStyle(sparse.style) } : {}),
      ...(sparse.namedStyle ? { namedStyle: cloneCellNamedStyleBinding(sparse.namedStyle) } : {}),
      ...(sparse.hyperlink ? { hyperlink: cloneCellHyperlink(sparse.hyperlink) } : {}),
      ...(sparse.note ? { note: cloneCellNote(sparse.note) } : {}),
      ...(sparse.threadedComments
        ? { threadedComments: cloneCellThreadedComments(sparse.threadedComments) }
        : {}),
      ...(sparse.sparkline ? { sparkline: cloneCellSparkline(sparse.sparkline) } : {}),
    });
  }
  const dimMap = backup.axis === "row" ? sheet.rowHeights : sheet.columnWidths;
  if (backup.dimensionSize === undefined) dimMap.delete(backup.index);
  else dimMap.set(backup.index, backup.dimensionSize);
  const hiddenSet = backup.axis === "row" ? sheet.hiddenRows : sheet.hiddenColumns;
  if (hiddenSet) {
    if (backup.wasHidden) hiddenSet.add(backup.index);
    else hiddenSet.delete(backup.index);
  }
  setSheetMetadata(sheet, backup.metadata);
  sheet.floatingImages = backup.floatingImages;
  for (const formula of backup.formulaSources) {
    const targetSheet = workbook.sheets.get(formula.sheetId);
    const cell = targetSheet?.cells.get(formula.key);
    if (targetSheet && cell?.content?.kind === "formula") {
      targetSheet.cells.set(formula.key, {
        ...cell,
        content: { kind: "formula", formula: { source: formula.source } },
      });
    }
  }
  workbook.definedNames.clear();
  for (const definition of backup.definedNames) {
    workbook.definedNames.set(definition.id, definition);
  }
  restorePivotTables(workbook, backup.pivotTables);
}

function runTrackedDeleteAxis(
  workbook: Workbook,
  sheet: SheetWithSubtotals,
  axis: SheetDimensionAxis,
  index: number,
  rollbackSteps: WorkbookCommand[],
): void {
  const backup = captureAxisBackup(workbook, sheet, axis, index);
  let inverse: WorkbookCommand | null;
  try {
    inverse = applySheetAxisCommand(workbook, {
      type: "deleteSheetAxis",
      sheetId: sheet.id,
      axis,
      index,
      count: 1,
    });
  } catch (error) {
    recoverDeleteAxisFailure(workbook, sheet, backup);
    throw error;
  }
  if (inverse) rollbackSteps.push(inverse);
}

type SubtotalLabelPlacement = { source: number; target: number };

function prepareSubtotalLabelColumn(
  workbook: Workbook,
  sheet: SheetWithSubtotals,
  command: ApplySubtotalsCommand,
  range: CellRange,
  rollbackSteps: WorkbookCommand[],
): {
  command: ApplySubtotalsCommand;
  range: CellRange;
  placement: SubtotalLabelPlacement | null;
  generatedColumns: number[];
} {
  if (!command.labels) return { command, range, placement: null, generatedColumns: [] };
  const source = command.groupByColumns.find((column) => !command.summaryColumns.includes(column));
  if (source !== undefined)
    return { command, range, placement: { source, target: source }, generatedColumns: [] };
  const column = command.groupByColumns[0]!;
  if (
    range.end.column >= MAX_SHEET_COLUMNS - 1 ||
    [...sheet.cells.keys()].some((key) => parseCellKey(key).column === MAX_SHEET_COLUMNS - 1)
  )
    throw invalidCommandPayload(
      "summaryColumns",
      command.summaryColumns,
      "There is no room to insert a subtotal label column.",
    );
  const inverse = applySheetAxisCommand(workbook, {
    type: "insertSheetAxis",
    sheetId: sheet.id,
    axis: "column",
    index: column,
    count: 1,
  });
  if (inverse) rollbackSteps.push(inverse);
  const shift = (value: number) => (value >= column ? value + 1 : value);
  return {
    command: {
      ...command,
      groupByColumns: command.groupByColumns.map(shift),
      summaryColumns: command.summaryColumns.map(shift),
    },
    range: { start: { ...range.start }, end: { ...range.end, column: range.end.column + 1 } },
    placement: { source: column + 1, target: column },
    generatedColumns: [column],
  };
}

function removeEmptyGeneratedColumns(
  workbook: Workbook,
  sheet: SheetWithSubtotals,
  entries: readonly SheetSubtotalMetadata[],
  rollbackSteps: WorkbookCommand[],
  protectedColumns: readonly number[] = [],
): number[] {
  const removed: number[] = [];
  const columns = [...new Set(entries.flatMap((entry) => entry.generatedColumns ?? []))].sort(
    (a, b) => b - a,
  );
  for (const column of columns) {
    // Generated rows have already been removed. Retain a column if it now contains user edits.
    if (
      protectedColumns.includes(column) ||
      [...sheet.cells.keys()].some((key) => parseCellKey(key).column === column)
    )
      continue;
    runTrackedDeleteAxis(workbook, sheet, "column", column, rollbackSteps);
    removed.push(column);
  }
  return removed;
}

function pushMetadataCheckpoint(sheet: SheetWithSubtotals, rollbackSteps: WorkbookCommand[]): void {
  rollbackSteps.push({
    type: "restoreSubtotalTransaction",
    sheetId: sheet.id,
    steps: [],
    subtotalMetadata: (sheet.subtotalMetadata ?? []).map(cloneSubtotalMetadata),
    outlineGroups: (sheet.outlineGroups ?? []).map((group) => ({ ...group })),
  });
}

function rollbackIncremental(workbook: Workbook, rollbackSteps: readonly WorkbookCommand[]): void {
  for (const step of [...rollbackSteps].reverse()) {
    applyWorkbookCommand(workbook, step, { fromHistory: true });
  }
}

function recordWrittenCell(
  sheet: SheetWithSubtotals,
  address: CellAddress,
  changes: CellContentAndStyleRestore[],
  content: Parameters<typeof setCellContent>[2],
): void {
  const previousContent = getCellContent(sheet, address);
  changes.push({
    address: { row: address.row, column: address.column },
    content: previousContent ? cloneCellContent(previousContent) : null,
    style: cloneCellStyle(getCellStyle(sheet, address)) ?? null,
  });
  setCellContent(sheet, address, content);
}

export function createApplySubtotalsCommand(
  sheetId: string,
  range: CellRange,
  groupByColumns: readonly number[],
  summaryColumns: readonly number[],
  operation: ApplySubtotalsCommand["operation"],
  options?: {
    hasHeader?: boolean;
    subtotalId?: string;
    labels?: { subtotal: string; grandTotal: string };
    replaceExisting?: boolean;
    pageBreaks?: boolean;
    summaryBelow?: boolean;
  },
): ApplySubtotalsCommand {
  return {
    type: "applySubtotals",
    sheetId,
    range: { start: { ...range.start }, end: { ...range.end } },
    groupByColumns: [...groupByColumns],
    summaryColumns: [...summaryColumns],
    operation,
    ...(options?.hasHeader ? { hasHeader: true } : {}),
    ...(options?.subtotalId ? { subtotalId: options.subtotalId } : {}),
    ...(options?.labels ? { labels: { ...options.labels } } : {}),
    ...(options?.replaceExisting ? { replaceExisting: true } : {}),
    ...(options?.pageBreaks ? { pageBreaks: true } : {}),
    ...(options?.summaryBelow === false ? { summaryBelow: false } : {}),
  };
}

export function applyApplySubtotalsCommand(
  workbook: Workbook,
  command: ApplySubtotalsCommand,
): RestoreSubtotalTransactionCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  let range = normalizeRange(command.range);
  assertCellRange(range);
  if (!command.groupByColumns.length || !command.summaryColumns.length)
    throw invalidCommandPayload("groupByColumns", command.groupByColumns);
  const columns = [...command.groupByColumns, ...command.summaryColumns];
  if (
    columns.some(
      (column) =>
        !Number.isInteger(column) || column < range.start.column || column > range.end.column,
    )
  )
    throw invalidCommandPayload("columns", columns);
  const existingIds = new Set((sheet.subtotalMetadata ?? []).map((entry) => entry.id));
  let sequence = existingIds.size;
  let subtotalId = command.subtotalId ?? `subtotal-${range.start.row}-${range.end.row}-${sequence}`;
  while (!command.subtotalId && existingIds.has(subtotalId))
    subtotalId = `subtotal-${range.start.row}-${range.end.row}-${++sequence}`;
  if (existingIds.has(subtotalId))
    throw invalidCommandPayload("subtotalId", command.subtotalId, "Subtotal ID already exists.");

  const rollbackSteps: WorkbookCommand[] = [];

  try {
    if (command.replaceExisting) {
      const existing = (sheet.subtotalMetadata ?? []).filter(
        (entry) =>
          entry.range.start.row <= range.end.row &&
          entry.range.end.row >= range.start.row &&
          entry.range.start.column <= range.end.column &&
          entry.range.end.column >= range.start.column,
      );
      const rows = [...new Set(existing.flatMap((entry) => entry.generatedRows))].sort(
        (a, b) => b - a,
      );
      if (existing.length) {
        range = {
          start: {
            row: Math.min(range.start.row, ...existing.map((entry) => entry.range.start.row)),
            column: Math.min(
              range.start.column,
              ...existing.map((entry) => entry.range.start.column),
            ),
          },
          end: {
            row: Math.max(range.end.row, ...existing.map((entry) => entry.range.end.row)),
            column: Math.max(range.end.column, ...existing.map((entry) => entry.range.end.column)),
          },
        };
      }
      for (const row of rows) {
        runTrackedDeleteAxis(workbook, sheet, "row", row, rollbackSteps);
        range = {
          ...range,
          start: {
            ...range.start,
            row: row < range.start.row ? range.start.row - 1 : range.start.row,
          },
          end: { ...range.end, row: row <= range.end.row ? range.end.row - 1 : range.end.row },
        };
      }
      pushMetadataCheckpoint(sheet, rollbackSteps);
      const ids = new Set(existing.map((entry) => entry.id));
      sheet.subtotalMetadata = (sheet.subtotalMetadata ?? []).filter((entry) => !ids.has(entry.id));
      sheet.outlineGroups = (sheet.outlineGroups ?? []).filter(
        (group) => !existing.some((entry) => group.id.startsWith(`${entry.id}-group-`)),
      );
      const removedColumns = removeEmptyGeneratedColumns(workbook, sheet, existing, rollbackSteps, [
        ...command.groupByColumns,
        ...command.summaryColumns,
      ]);
      for (const column of removedColumns) {
        const shift = (value: number) => (value > column ? value - 1 : value);
        command = {
          ...command,
          groupByColumns: command.groupByColumns.map(shift),
          summaryColumns: command.summaryColumns.map(shift),
        };
        range = {
          start: { ...range.start, column: shift(range.start.column) },
          end: {
            ...range.end,
            column: column <= range.end.column ? range.end.column - 1 : range.end.column,
          },
        };
      }
    }
    const ignoredGeneratedRows = new Set(
      (sheet.subtotalMetadata ?? []).flatMap((entry) => entry.generatedRows),
    );
    const candidateRows = Array.from(
      { length: range.end.row - range.start.row + 1 },
      (_, offset) => range.start.row + offset,
    ).filter(
      (row) =>
        row >= range.start.row + Number(command.hasHeader ?? false) &&
        !ignoredGeneratedRows.has(row),
    );
    const firstDataRow = candidateRows[0];
    if (firstDataRow === undefined) {
      rollbackIncremental(workbook, rollbackSteps);
      return null;
    }
    const prepared = prepareSubtotalLabelColumn(workbook, sheet, command, range, rollbackSteps);
    command = prepared.command;
    range = prepared.range;
    const labelPlacement = prepared.placement;
    const generatedColumns = prepared.generatedColumns;
    const evaluator = createWorkbookEvaluator(workbook, command.sheetId);
    const breaks: number[] = [];
    const groupStarts: number[] = [firstDataRow];
    let previousKey = keyForRow(evaluator, command, firstDataRow);
    let previousRow = firstDataRow;
    for (const row of candidateRows.slice(1)) {
      const key = keyForRow(evaluator, command, row);
      if (key !== previousKey) {
        breaks.push(previousRow);
        groupStarts.push(row);
      }
      previousKey = key;
      previousRow = row;
    }
    breaks.push(candidateRows.at(-1)!);
    const groupLabels =
      command.labels && labelPlacement
        ? groupStarts.map((start) =>
            evaluator.getComputedValue({ row: start, column: labelPlacement.source }),
          )
        : undefined;
    if (command.summaryBelow === false)
      return applyAboveSubtotals(
        workbook,
        command,
        sheet,
        range,
        breaks,
        groupStarts,
        firstDataRow,
        subtotalId,
        labelPlacement,
        groupLabels,
        generatedColumns,
        rollbackSteps,
      );
    applyBatchInsertSheetRows(workbook, command.sheetId, [
      ...breaks.map((end) => end + 1),
      range.end.row + 1,
    ]);
    const insertedBelow = breaks.length + 1;
    const grandTotalRow = range.end.row + insertedBelow;
    const generatedRows = [...breaks.map((end, index) => end + index + 1), grandTotalRow];
    rollbackSteps.push(
      createBatchDeleteSheetAxesCommand(
        [...new Set(generatedRows)]
          .sort((a, b) => b - a)
          .map((row) => createDeleteSheetAxisCommand(sheet.id, "row", row, 1)),
      ),
    );
    const writtenCells: CellContentAndStyleRestore[] = [];
    for (let groupIndex = 0; groupIndex < breaks.length; groupIndex += 1) {
      const subtotalRow = breaks[groupIndex]! + groupIndex + 1;
      const startRow = groupStarts[groupIndex]! + groupIndex;
      const endRow = breaks[groupIndex]! + groupIndex;
      for (const column of command.summaryColumns) {
        recordWrittenCell(sheet, { row: subtotalRow, column }, writtenCells, {
          kind: "formula",
          formula: {
            source: `=SUBTOTAL(${functionCode(command.operation)},${columnName(column)}${startRow + 1}:${columnName(column)}${endRow + 1})`,
          },
        });
      }
      if (command.labels && labelPlacement && groupLabels) {
        const value = groupLabels[groupIndex];
        recordWrittenCell(
          sheet,
          { row: subtotalRow, column: labelPlacement.target },
          writtenCells,
          {
            kind: "literal",
            value:
              `${value === null || value === undefined ? "" : String(value)} ${command.labels.subtotal}`.trim(),
          },
        );
      }
    }
    for (const column of command.summaryColumns) {
      recordWrittenCell(sheet, { row: grandTotalRow, column }, writtenCells, {
        kind: "formula",
        formula: {
          source: `=SUBTOTAL(${functionCode(command.operation)},${columnName(column)}${firstDataRow + 1}:${columnName(column)}${grandTotalRow})`,
        },
      });
    }
    if (command.labels && labelPlacement)
      recordWrittenCell(
        sheet,
        { row: grandTotalRow, column: labelPlacement.target },
        writtenCells,
        {
          kind: "literal",
          value: command.labels.grandTotal,
        },
      );
    if (writtenCells.length > 0) {
      rollbackSteps.push({
        type: "restoreCellContentAndStyle",
        sheetId: sheet.id,
        changes: writtenCells,
      });
    }
    // Insertions were made bottom-up; stored row coordinates are already final.
    const metadata: SheetSubtotalMetadata = {
      id: subtotalId,
      range: {
        start: { ...range.start },
        end: { row: range.end.row + insertedBelow, column: range.end.column },
      },
      // Earlier inserts shift all lower summary rows; persist their final rows.
      generatedRows,
      summaryBelow: true,
      ...(generatedColumns.length ? { generatedColumns } : {}),
      ...(command.pageBreaks
        ? { pageBreakRows: groupStarts.slice(1).map((start, index) => start + index + 1) }
        : {}),
    };
    pushMetadataCheckpoint(sheet, rollbackSteps);
    sheet.subtotalMetadata = [...(sheet.subtotalMetadata ?? []), metadata];
    sheet.outlineGroups = [
      ...(sheet.outlineGroups ?? []),
      {
        id: `${metadata.id}-group-total`,
        axis: "row",
        start: firstDataRow,
        end: grandTotalRow - 1,
        collapsed: false,
      },
      ...breaks.map((end, index) => ({
        id: `${metadata.id}-group-${index}`,
        axis: "row" as const,
        start: groupStarts[index]! + index,
        end: end + index,
        collapsed: false,
      })),
    ];
    return {
      type: "restoreSubtotalTransaction",
      sheetId: command.sheetId,
      steps: [...rollbackSteps].reverse().map((step) => ({ kind: "command", command: step })),
    };
  } catch (cause) {
    rollbackIncremental(workbook, rollbackSteps);
    throw cause;
  }
}

function applyAboveSubtotals(
  workbook: Workbook,
  command: ApplySubtotalsCommand,
  sheet: SheetWithSubtotals,
  range: CellRange,
  breaks: number[],
  groupStarts: number[],
  firstDataRow: number,
  subtotalId: string,
  labelPlacement: SubtotalLabelPlacement | null,
  groupLabels: ReturnType<SheetEvaluator["getComputedValue"]>[] | undefined,
  generatedColumns: number[],
  rollbackSteps: WorkbookCommand[],
): RestoreSubtotalTransactionCommand {
  applyBatchInsertSheetRows(workbook, command.sheetId, [firstDataRow, ...groupStarts]);
  const grandRow = firstDataRow;
  const generatedRows = [grandRow, ...groupStarts.map((start, index) => start + index + 1)];
  rollbackSteps.push(
    createBatchDeleteSheetAxesCommand(
      [...new Set(generatedRows)]
        .sort((a, b) => b - a)
        .map((row) => createDeleteSheetAxisCommand(sheet.id, "row", row, 1)),
    ),
  );
  const writtenCells: CellContentAndStyleRestore[] = [];
  for (let index = 0; index < groupStarts.length; index += 1) {
    const row = groupStarts[index]! + index + 1;
    for (const column of command.summaryColumns)
      recordWrittenCell(sheet, { row, column }, writtenCells, {
        kind: "formula",
        formula: {
          source: `=SUBTOTAL(${functionCode(command.operation)},${columnName(column)}${row + 2}:${columnName(column)}${breaks[index]! + index + 3})`,
        },
      });
    if (command.labels && labelPlacement && groupLabels) {
      const value = groupLabels[index];
      recordWrittenCell(sheet, { row, column: labelPlacement.target }, writtenCells, {
        kind: "literal",
        value:
          `${value === null || value === undefined ? "" : String(value)} ${command.labels.subtotal}`.trim(),
      });
    }
  }
  const totalEnd = range.end.row + groupStarts.length + 1;
  for (const column of command.summaryColumns)
    recordWrittenCell(sheet, { row: grandRow, column }, writtenCells, {
      kind: "formula",
      formula: {
        source: `=SUBTOTAL(${functionCode(command.operation)},${columnName(column)}${grandRow + 2}:${columnName(column)}${totalEnd + 1})`,
      },
    });
  if (command.labels && labelPlacement)
    recordWrittenCell(sheet, { row: grandRow, column: labelPlacement.target }, writtenCells, {
      kind: "literal",
      value: command.labels.grandTotal,
    });
  if (writtenCells.length > 0) {
    rollbackSteps.push({
      type: "restoreCellContentAndStyle",
      sheetId: sheet.id,
      changes: writtenCells,
    });
  }
  const metadata: SheetSubtotalMetadata = {
    id: subtotalId,
    range: {
      start: { ...range.start },
      end: { row: range.end.row + groupStarts.length + 1, column: range.end.column },
    },
    generatedRows,
    summaryBelow: false,
    ...(generatedColumns.length ? { generatedColumns } : {}),
    ...(command.pageBreaks
      ? { pageBreakRows: groupStarts.slice(1).map((start, index) => start + index + 2) }
      : {}),
  };
  pushMetadataCheckpoint(sheet, rollbackSteps);
  sheet.subtotalMetadata = [...(sheet.subtotalMetadata ?? []), metadata];
  sheet.outlineGroups = [
    ...(sheet.outlineGroups ?? []),
    {
      id: `${metadata.id}-group-total`,
      axis: "row",
      start: grandRow + 1,
      end: totalEnd,
      collapsed: false,
    },
    ...breaks.map((end, index) => ({
      id: `${metadata.id}-group-${index}`,
      axis: "row" as const,
      start: groupStarts[index]! + index + 2,
      end: end + index + 2,
      collapsed: false,
    })),
  ];
  return {
    type: "restoreSubtotalTransaction",
    sheetId: command.sheetId,
    steps: [...rollbackSteps].reverse().map((step) => ({ kind: "command", command: step })),
  };
}

export function createRemoveSubtotalsCommand(
  sheetId: string,
  subtotalId?: string,
): RemoveSubtotalsCommand {
  return { type: "removeSubtotals", sheetId, ...(subtotalId ? { subtotalId } : {}) };
}

export function applyRemoveSubtotalsCommand(
  workbook: Workbook,
  command: RemoveSubtotalsCommand,
): RestoreSubtotalTransactionCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const entries = (sheet.subtotalMetadata ?? []).filter(
    (entry) => !command.subtotalId || entry.id === command.subtotalId,
  );
  if (!entries.length) return null;

  const rollbackSteps: WorkbookCommand[] = [];

  try {
    for (const row of [...new Set(entries.flatMap((entry) => entry.generatedRows))].sort(
      (a, b) => b - a,
    )) {
      runTrackedDeleteAxis(workbook, sheet, "row", row, rollbackSteps);
    }
    pushMetadataCheckpoint(sheet, rollbackSteps);
    const removeIds = new Set(entries.map((entry) => entry.id));
    sheet.subtotalMetadata = (sheet.subtotalMetadata ?? []).filter(
      (entry) => !removeIds.has(entry.id),
    );
    sheet.outlineGroups = (sheet.outlineGroups ?? []).filter(
      (group) => !entries.some((entry) => group.id.startsWith(`${entry.id}-group-`)),
    );
    removeEmptyGeneratedColumns(workbook, sheet, entries, rollbackSteps);
    return {
      type: "restoreSubtotalTransaction",
      sheetId: command.sheetId,
      steps: [...rollbackSteps].reverse().map((step) => ({ kind: "command", command: step })),
    };
  } catch (cause) {
    rollbackIncremental(workbook, rollbackSteps);
    throw cause;
  }
}

export function applyRestoreSubtotalTransactionCommand(
  workbook: Workbook,
  command: RestoreSubtotalTransactionCommand,
): RestoreSubtotalTransactionCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  if (!Array.isArray(command.steps)) {
    throw invalidCommandPayload("steps", command.steps);
  }
  for (const step of command.steps) {
    if (!step || typeof step !== "object" || step.kind !== "command" || !step.command) {
      throw invalidCommandPayload("steps", step);
    }
  }
  if (
    command.subtotalMetadata !== undefined &&
    command.subtotalMetadata !== null &&
    !Array.isArray(command.subtotalMetadata)
  ) {
    throw invalidCommandPayload("subtotalMetadata", command.subtotalMetadata);
  }
  if (command.outlineGroups !== undefined && !Array.isArray(command.outlineGroups)) {
    throw invalidCommandPayload("outlineGroups", command.outlineGroups);
  }

  const previousSubtotalMetadata = (sheet.subtotalMetadata ?? []).map(cloneSubtotalMetadata);
  const previousOutlineGroups = (sheet.outlineGroups ?? []).map((group) => ({ ...group }));
  const redoSteps: RestoreSubtotalStep[] = [];
  let changed = false;

  try {
    for (const step of command.steps) {
      if (step.kind !== "command") continue;
      const applied = applyWorkbookCommandDetailed(workbook, step.command, { fromHistory: true });
      if (applied) {
        changed = true;
        redoSteps.push({ kind: "command", command: applied.inverse });
      }
    }
  } catch (error) {
    for (const redoStep of [...redoSteps].reverse()) {
      if (redoStep.kind === "command") {
        applyWorkbookCommand(workbook, redoStep.command, { fromHistory: true });
      }
    }
    sheet.subtotalMetadata = previousSubtotalMetadata;
    sheet.outlineGroups = previousOutlineGroups;
    throw error;
  }

  if (command.subtotalMetadata !== undefined) {
    const nextMeta =
      command.subtotalMetadata === null ? [] : command.subtotalMetadata.map(cloneSubtotalMetadata);
    if (JSON.stringify(sheet.subtotalMetadata ?? []) !== JSON.stringify(nextMeta)) {
      sheet.subtotalMetadata = nextMeta;
      changed = true;
    }
  }
  if (command.outlineGroups !== undefined) {
    const nextGroups = clone(command.outlineGroups);
    if (JSON.stringify(sheet.outlineGroups ?? []) !== JSON.stringify(nextGroups)) {
      sheet.outlineGroups = nextGroups;
      changed = true;
    }
  }

  if (!changed) return null;

  return {
    type: "restoreSubtotalTransaction",
    sheetId: sheet.id,
    steps: redoSteps.reverse(),
    ...(command.subtotalMetadata !== undefined
      ? { subtotalMetadata: previousSubtotalMetadata }
      : {}),
    ...(command.outlineGroups !== undefined ? { outlineGroups: previousOutlineGroups } : {}),
  };
}
