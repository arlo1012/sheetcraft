import { getMergedCellAnchor } from "@sheetcraft/core";
import { classifyStyleRange } from "@sheetcraft/core/style-state";
import type { WorkbookCommand, WorkbookCommandMutation } from "@sheetcraft/core/commands";
import type {
  CellAddress,
  CellRange,
  FloatingImage,
  Sheet,
  Workbook,
} from "@sheetcraft/core/workbook";
import type { SheetMutationDelta } from "../../modules/sheet-rendering/canvas/sheet-display-snapshot";

export const MAX_SHEET_MUTATION_DELTAS = 32;
export const MAX_INCREMENTAL_DELTA_CELLS = 512;

export type DimensionBaseline = {
  columnWidths: Map<number, number>;
  rowHeights: Map<number, number>;
  hiddenColumns: Set<number>;
  hiddenRows: Set<number>;
  defaultColumnWidth: number | undefined;
  defaultRowHeight: number | undefined;
  floatingImages: FloatingImage[];
};

type MutableSheetDelta = {
  full: boolean;
  nonCellChanged: boolean;
  cells: Map<string, CellAddress>;
  widthColumns: Set<number>;
  heightRows: Set<number>;
};

const EMPTY_NUMBER_SET: ReadonlySet<number> = new Set();

function addressKey(address: CellAddress): string {
  return `${address.row}:${address.column}`;
}

function getOrCreateDelta(
  deltas: Map<string, MutableSheetDelta>,
  sheetId: string,
): MutableSheetDelta {
  let entry = deltas.get(sheetId);
  if (!entry) {
    entry = {
      full: false,
      nonCellChanged: false,
      cells: new Map(),
      widthColumns: new Set(),
      heightRows: new Set(),
    };
    deltas.set(sheetId, entry);
  }
  return entry;
}

function addCell(delta: MutableSheetDelta, address: CellAddress, sheet?: Sheet): void {
  if (delta.full) return;
  delta.cells.set(addressKey(address), { row: address.row, column: address.column });
  if (sheet) {
    const anchor = getMergedCellAnchor(sheet.mergedCells, address);
    if (anchor) {
      delta.cells.set(addressKey(anchor), { row: anchor.row, column: anchor.column });
    }
  }
  if (delta.cells.size > MAX_INCREMENTAL_DELTA_CELLS) {
    delta.full = true;
  }
}

function addOrthogonalNeighbors(
  delta: MutableSheetDelta,
  address: CellAddress,
  sheet?: Sheet,
): void {
  const candidates: CellAddress[] = [
    { row: address.row + 1, column: address.column },
    { row: address.row, column: address.column + 1 },
  ];
  if (address.row > 0) candidates.push({ row: address.row - 1, column: address.column });
  if (address.column > 0) candidates.push({ row: address.row, column: address.column - 1 });
  for (const candidate of candidates) {
    addCell(delta, candidate, sheet);
    if (delta.full) return;
  }
}

function normalizeRange(range: CellRange): {
  minRow: number;
  maxRow: number;
  minColumn: number;
  maxColumn: number;
} {
  return {
    minRow: Math.min(range.start.row, range.end.row),
    maxRow: Math.max(range.start.row, range.end.row),
    minColumn: Math.min(range.start.column, range.end.column),
    maxColumn: Math.max(range.start.column, range.end.column),
  };
}

function getRangeSize(range: CellRange): number {
  const { minRow, maxRow, minColumn, maxColumn } = normalizeRange(range);
  return (maxRow - minRow + 1) * (maxColumn - minColumn + 1);
}

function addRangeCells(
  delta: MutableSheetDelta,
  range: CellRange,
  includeBorderNeighbors: boolean,
  sheet?: Sheet,
): void {
  if (delta.full) return;
  const { minRow, maxRow, minColumn, maxColumn } = normalizeRange(range);
  const count = (maxRow - minRow + 1) * (maxColumn - minColumn + 1);
  if (count > MAX_INCREMENTAL_DELTA_CELLS) {
    delta.full = true;
    return;
  }
  for (let row = minRow; row <= maxRow; row++) {
    for (let column = minColumn; column <= maxColumn; column++) {
      addCell(delta, { row, column }, sheet);
      if (delta.full) return;
    }
  }
  if (!includeBorderNeighbors) return;
  for (let column = minColumn; column <= maxColumn; column++) {
    if (minRow > 0) addCell(delta, { row: minRow - 1, column }, sheet);
    addCell(delta, { row: maxRow + 1, column }, sheet);
    if (delta.full) return;
  }
  for (let row = minRow; row <= maxRow; row++) {
    if (minColumn > 0) addCell(delta, { row, column: minColumn - 1 }, sheet);
    addCell(delta, { row, column: maxColumn + 1 }, sheet);
    if (delta.full) return;
  }
}

function markSheetFull(deltas: Map<string, MutableSheetDelta>, sheetId: string): void {
  const delta = getOrCreateDelta(deltas, sheetId);
  delta.full = true;
  delta.nonCellChanged = true;
}

export function collectCommandSheetIds(command: WorkbookCommand, sheetIds: Set<string>): void {
  if (command.type === "setCellContents") {
    for (const change of command.changes) {
      sheetIds.add(change.sheetId);
    }
    if (command.clearRange) sheetIds.add(command.clearRange.sheetId);
    if (command.tableColumnFill) sheetIds.add(command.tableColumnFill.sheetId);
    for (const item of command.conditionalFormats ?? []) sheetIds.add(item.sheetId);
  } else if (command.type === "addSheet") {
    sheetIds.add(command.sheet.id);
  } else if (command.type === "setSheetsWatermark" || command.type === "batchDeleteSheets") {
    for (const sheetId of command.sheetIds) sheetIds.add(sheetId);
  } else if (command.type === "batchSetSheetProperties") {
    for (const update of command.updates) sheetIds.add(update.sheetId);
  } else if (command.type === "restoreTableTransaction") {
    for (const state of command.states) sheetIds.add(state.sheetId);
  } else if (command.type === "restoreTableEdit") {
    for (const item of command.sheetTables ?? []) sheetIds.add(item.sheetId);
    for (const item of command.cellDeltas ?? []) sheetIds.add(item.sheetId);
    for (const step of command.steps ?? []) {
      if (step.kind === "cells") {
        for (const cell of step.cells) sheetIds.add(cell.sheetId);
      } else if (step.kind === "shift") {
        collectCommandSheetIds(step.command, sheetIds);
      }
    }
    for (const item of command.workbookFormulaSources ?? []) sheetIds.add(item.sheetId);
    for (const item of command.tableCalculatedColumnFormulaSources ?? [])
      sheetIds.add(item.sheetId);
    for (const item of command.conditionalFormatFormulaSources ?? []) sheetIds.add(item.sheetId);
    for (const item of command.drawings ?? []) sheetIds.add(item.sheetId);
    for (const item of command.pivotTables ?? []) sheetIds.add(item.sheetId);
  } else if (command.type === "restoreSubtotalTransaction") {
    sheetIds.add(command.sheetId);
    for (const step of command.steps) {
      if (step.kind === "command") {
        collectCommandSheetIds(step.command, sheetIds);
      } else if (step.kind === "deleteInsertedRows" && step.diff?.workbookFormulaSources) {
        for (const source of step.diff.workbookFormulaSources) sheetIds.add(source.sheetId);
      }
    }
  } else if (command.type === "replaceSheetDrawingCollections") {
    for (const collection of command.collections) sheetIds.add(collection.sheetId);
  } else if (command.type === "batchCommands" || command.type === "restorePictureBatch") {
    if ("sheetId" in command && command.sheetId) sheetIds.add(command.sheetId);
    for (const subcommand of command.commands) {
      collectCommandSheetIds(subcommand, sheetIds);
    }
  } else if (command.type === "advancedFilter") {
    sheetIds.add(command.sheetId);
    if (command.criteria) sheetIds.add(command.criteria.sheetId);
    if (command.destination) sheetIds.add(command.destination.sheetId);
  } else if (command.type === "setWorkbookCellStyles") {
    for (const item of command.namedStyleCells ?? []) sheetIds.add(item.sheetId);
  } else if ("sheetId" in command) {
    sheetIds.add(command.sheetId);
  }
}

export function captureCommandDimensionBaselines(
  workbook: Workbook,
  command: WorkbookCommand,
  baselines = new Map<string, DimensionBaseline>(),
): Map<string, DimensionBaseline> | undefined {
  if (command.type === "restoreSheetDimensionState") {
    if (!baselines.has(command.sheetId)) {
      const sheet = workbook.sheets.get(command.sheetId);
      if (sheet) {
        baselines.set(command.sheetId, {
          columnWidths: new Map(sheet.columnWidths),
          rowHeights: new Map(sheet.rowHeights),
          hiddenColumns: new Set(sheet.hiddenColumns),
          hiddenRows: new Set(sheet.hiddenRows),
          defaultColumnWidth: sheet.defaultColumnWidth,
          defaultRowHeight: sheet.defaultRowHeight,
          floatingImages: [...sheet.floatingImages],
        });
      }
    }
  } else if (command.type === "batchCommands") {
    for (const subcommand of command.commands) {
      captureCommandDimensionBaselines(workbook, subcommand, baselines);
    }
  }
  return baselines.size > 0 ? baselines : undefined;
}

function sameNumberSet(left: ReadonlySet<number>, right: ReadonlySet<number>): boolean {
  if (left.size !== right.size) return false;
  for (const item of left) {
    if (!right.has(item)) return false;
  }
  return true;
}

function sameImageRefs(left: readonly FloatingImage[], right: readonly FloatingImage[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (!Object.is(left[index], right[index])) return false;
  }
  return true;
}

function diffDimensionSizes(
  before: ReadonlyMap<number, number>,
  after: ReadonlyMap<number, number>,
): number[] {
  const changed: number[] = [];
  const seen = new Set<number>();
  for (const [index, value] of before) {
    seen.add(index);
    if (after.get(index) !== value) changed.push(index);
  }
  for (const [index, value] of after) {
    if (seen.has(index)) continue;
    if (before.get(index) !== value) changed.push(index);
  }
  return changed;
}

function collectCommandDeltas(
  workbook: Workbook,
  command: WorkbookCommand,
  mutation: WorkbookCommandMutation,
  baselines: Map<string, DimensionBaseline> | undefined,
  deltas: Map<string, MutableSheetDelta>,
): void {
  switch (command.type) {
    case "setCellContents": {
      const targetSheets = new Set<string>();
      for (const change of command.changes) targetSheets.add(change.sheetId);
      if (command.clearRange) targetSheets.add(command.clearRange.sheetId);
      if (command.tableColumnFill) targetSheets.add(command.tableColumnFill.sheetId);
      for (const item of command.conditionalFormats ?? []) targetSheets.add(item.sheetId);

      if (
        mutation.calculationInvalidation === "full" ||
        Boolean(command.tableColumnFill) ||
        Boolean(command.conditionalFormats?.length)
      ) {
        for (const sheetId of targetSheets) markSheetFull(deltas, sheetId);
        return;
      }

      if (command.clearRange) {
        const delta = getOrCreateDelta(deltas, command.clearRange.sheetId);
        const sheet = workbook.sheets.get(command.clearRange.sheetId);
        addRangeCells(delta, command.clearRange.range, false, sheet);
      }

      for (const change of command.changes) {
        const delta = getOrCreateDelta(deltas, change.sheetId);
        if (delta.full) continue;
        const sheet = workbook.sheets.get(change.sheetId);
        addCell(delta, change.address, sheet);
        if (command.reconcileBorders) addOrthogonalNeighbors(delta, change.address, sheet);
      }

      for (const cell of mutation.changedContentCells ?? []) {
        const delta = getOrCreateDelta(deltas, cell.sheetId);
        if (delta.full) continue;
        const sheet = workbook.sheets.get(cell.sheetId);
        addCell(delta, cell.address, sheet);
      }
      return;
    }

    case "clearCellRange": {
      const delta = getOrCreateDelta(deltas, command.sheetId);
      const sheet = workbook.sheets.get(command.sheetId);
      if (getRangeSize(command.range) > MAX_INCREMENTAL_DELTA_CELLS) {
        markSheetFull(deltas, command.sheetId);
        return;
      }
      addRangeCells(delta, command.range, false, sheet);
      for (const cell of mutation.changedContentCells ?? []) {
        if (cell.sheetId === command.sheetId) addCell(delta, cell.address, sheet);
      }
      return;
    }

    case "applyCellStyle": {
      if (classifyStyleRange(command.range) !== "cells") {
        markSheetFull(deltas, command.sheetId);
        return;
      }
      const delta = getOrCreateDelta(deltas, command.sheetId);
      const sheet = workbook.sheets.get(command.sheetId);
      const touchesBorders =
        "borderTop" in command.patch ||
        "borderRight" in command.patch ||
        "borderBottom" in command.patch ||
        "borderLeft" in command.patch;
      addRangeCells(delta, command.range, touchesBorders, sheet);
      return;
    }

    case "applyCellBorders": {
      if (classifyStyleRange(command.range) !== "cells") {
        markSheetFull(deltas, command.sheetId);
        return;
      }
      const delta = getOrCreateDelta(deltas, command.sheetId);
      const sheet = workbook.sheets.get(command.sheetId);
      addRangeCells(delta, command.range, true, sheet);
      return;
    }

    case "adjustCellNumberFormatDecimals":
    case "adjustCellIndent": {
      if (classifyStyleRange(command.range) !== "cells") {
        markSheetFull(deltas, command.sheetId);
        return;
      }
      const delta = getOrCreateDelta(deltas, command.sheetId);
      const sheet = workbook.sheets.get(command.sheetId);
      addRangeCells(delta, command.range, false, sheet);
      return;
    }

    case "applyCellFormat": {
      if (command.change.merge !== undefined || classifyStyleRange(command.range) !== "cells") {
        markSheetFull(deltas, command.sheetId);
        return;
      }
      const delta = getOrCreateDelta(deltas, command.sheetId);
      const sheet = workbook.sheets.get(command.sheetId);
      const touchesBorders = Boolean(command.change.borders?.length || command.change.borderFormat);
      addRangeCells(delta, command.range, touchesBorders, sheet);
      return;
    }

    case "setCellNotes": {
      const delta = getOrCreateDelta(deltas, command.sheetId);
      const sheet = workbook.sheets.get(command.sheetId);
      for (const change of command.changes) {
        addCell(delta, change.address, sheet);
        if (delta.full) return;
      }
      return;
    }

    case "setCellHyperlink": {
      const delta = getOrCreateDelta(deltas, command.sheetId);
      const sheet = workbook.sheets.get(command.sheetId);
      addCell(delta, command.address, sheet);
      return;
    }

    case "restoreCellStyles": {
      if (
        command.rowStyles?.length ||
        command.columnStyles?.length ||
        "defaultStyle" in command
      ) {
        markSheetFull(deltas, command.sheetId);
        return;
      }
      const delta = getOrCreateDelta(deltas, command.sheetId);
      const sheet = workbook.sheets.get(command.sheetId);
      for (const change of command.changes) {
        addCell(delta, change.address, sheet);
        if (command.reconcileBorders) addOrthogonalNeighbors(delta, change.address, sheet);
        if (delta.full) return;
      }
      return;
    }

    case "restoreCellContentAndStyle": {
      const delta = getOrCreateDelta(deltas, command.sheetId);
      const sheet = workbook.sheets.get(command.sheetId);
      for (const change of command.changes) {
        addCell(delta, change.address, sheet);
        if (delta.full) return;
      }
      return;
    }

    case "resizeSheetDimension": {
      const delta = getOrCreateDelta(deltas, command.sheetId);
      delta.nonCellChanged = true;
      if (command.axis === "column") delta.widthColumns.add(command.index);
      else delta.heightRows.add(command.index);
      return;
    }

    case "resizeSheetDimensions": {
      const delta = getOrCreateDelta(deltas, command.sheetId);
      if (command.indexes.length > MAX_INCREMENTAL_DELTA_CELLS) {
        markSheetFull(deltas, command.sheetId);
        return;
      }
      delta.nonCellChanged = true;
      const target = command.axis === "column" ? delta.widthColumns : delta.heightRows;
      for (const index of command.indexes) target.add(index);
      return;
    }

    case "setSheetDimensionSizes": {
      const delta = getOrCreateDelta(deltas, command.sheetId);
      if (command.changes.length > MAX_INCREMENTAL_DELTA_CELLS) {
        markSheetFull(deltas, command.sheetId);
        return;
      }
      delta.nonCellChanged = true;
      const target = command.axis === "column" ? delta.widthColumns : delta.heightRows;
      for (const change of command.changes) target.add(change.index);
      return;
    }

    case "restoreSheetDimensionState": {
      const baseline = baselines?.get(command.sheetId);
      const sheet = workbook.sheets.get(command.sheetId);
      if (
        !baseline ||
        !sheet ||
        !sameNumberSet(baseline.hiddenRows, sheet.hiddenRows ?? EMPTY_NUMBER_SET) ||
        !sameNumberSet(baseline.hiddenColumns, sheet.hiddenColumns ?? EMPTY_NUMBER_SET) ||
        baseline.defaultColumnWidth !== sheet.defaultColumnWidth ||
        baseline.defaultRowHeight !== sheet.defaultRowHeight ||
        !sameImageRefs(baseline.floatingImages, sheet.floatingImages)
      ) {
        markSheetFull(deltas, command.sheetId);
        return;
      }
      const delta = getOrCreateDelta(deltas, command.sheetId);
      delta.nonCellChanged = true;
      if (command.axis === "column") {
        for (const col of diffDimensionSizes(baseline.columnWidths, sheet.columnWidths)) {
          delta.widthColumns.add(col);
        }
        if (delta.widthColumns.size > MAX_INCREMENTAL_DELTA_CELLS)
          markSheetFull(deltas, command.sheetId);
      } else {
        for (const row of diffDimensionSizes(baseline.rowHeights, sheet.rowHeights)) {
          delta.heightRows.add(row);
        }
        if (delta.heightRows.size > MAX_INCREMENTAL_DELTA_CELLS)
          markSheetFull(deltas, command.sheetId);
      }
      return;
    }

    case "batchCommands": {
      for (const subcommand of command.commands) {
        collectCommandDeltas(workbook, subcommand, mutation, baselines, deltas);
      }
      return;
    }

    default: {
      const targets = new Set<string>();
      collectCommandSheetIds(command, targets);
      if (targets.size === 0) {
        for (const sheetId of workbook.sheets.keys()) markSheetFull(deltas, sheetId);
      } else {
        for (const sheetId of targets) markSheetFull(deltas, sheetId);
      }
    }
  }
}

function finalizeSheetDelta(
  fromRevision: number,
  toRevision: number,
  raw: MutableSheetDelta,
): SheetMutationDelta {
  if (raw.full) {
    return {
      fromRevision,
      toRevision,
      full: true,
      nonCellChanged: true,
      changedCells: [],
      changedWidthColumns: [],
      changedHeightRows: [],
    };
  }
  return {
    fromRevision,
    toRevision,
    full: false,
    nonCellChanged: raw.nonCellChanged,
    changedCells: Array.from(raw.cells.values()),
    changedWidthColumns: Array.from(raw.widthColumns),
    changedHeightRows: Array.from(raw.heightRows),
  };
}

export class SheetMutationDeltaBuffer {
  private readonly deltasBySheet = new Map<string, SheetMutationDelta[]>();

  clear(): void {
    this.deltasBySheet.clear();
  }

  record(options: {
    workbook: Workbook;
    fromRevision: number;
    toRevision: number;
    command: WorkbookCommand;
    mutation: WorkbookCommandMutation;
    changedFormulaCells?: readonly { sheetId: string; address: CellAddress }[];
    replaced?: WorkbookCommand;
    dimensionBaselines?: Map<string, DimensionBaseline>;
  }): void {
    const perSheet = new Map<string, MutableSheetDelta>();
    if (options.replaced) {
      collectCommandDeltas(
        options.workbook,
        options.replaced,
        options.mutation,
        options.dimensionBaselines,
        perSheet,
      );
    }
    if (
      options.command.type === "setSheetFilter" &&
      !options.replaced &&
      options.changedFormulaCells
    ) {
      // Filters can extend the used range. Preserve the structural refresh while
      // passing the complete calculation report to cell diagnostics.
      getOrCreateDelta(perSheet, options.command.sheetId).nonCellChanged = true;
    } else {
      collectCommandDeltas(
        options.workbook,
        options.command,
        options.mutation,
        options.dimensionBaselines,
        perSheet,
      );
    }

    if (perSheet.size === 0) {
      for (const sheetId of options.workbook.sheets.keys()) {
        markSheetFull(perSheet, sheetId);
      }
    }

    const formulas = new Map<string, CellAddress[]>();
    for (const { sheetId, address } of options.changedFormulaCells ?? []) {
      getOrCreateDelta(perSheet, sheetId);
      const addresses = formulas.get(sheetId);
      if (addresses) addresses.push(address);
      else formulas.set(sheetId, [address]);
    }
    for (const [sheetId, raw] of perSheet) {
      const entry = finalizeSheetDelta(options.fromRevision, options.toRevision, raw);
      if (options.changedFormulaCells && !raw.full)
        entry.changedFormulaCells = formulas.get(sheetId) ?? [];
      let list = this.deltasBySheet.get(sheetId);
      if (!list) {
        list = [];
        this.deltasBySheet.set(sheetId, list);
      }
      list.push(entry);
      if (list.length > MAX_SHEET_MUTATION_DELTAS) {
        list.splice(0, list.length - MAX_SHEET_MUTATION_DELTAS);
      }
    }
  }

  getDelta(
    sheetId: string,
    fromRevision: number,
    toRevision: number,
  ): SheetMutationDelta | undefined {
    if (toRevision <= fromRevision) return undefined;
    const list = this.deltasBySheet.get(sheetId);
    if (!list?.length) return undefined;

    let cursor = fromRevision;
    let started = false;
    let full = false;
    let nonCellChanged = false;
    const cells = new Map<string, CellAddress>();
    let formulas: Map<string, CellAddress> | undefined = new Map();
    const widthColumns = new Set<number>();
    const heightRows = new Set<number>();

    for (const entry of list) {
      if (entry.toRevision <= fromRevision) continue;
      if (!started) {
        if (entry.fromRevision !== fromRevision) return undefined;
        started = true;
      } else if (entry.fromRevision !== cursor) {
        return undefined;
      }

      cursor = entry.toRevision;
      if (entry.full) {
        full = true;
        nonCellChanged = true;
      } else if (!full) {
        if (entry.nonCellChanged) nonCellChanged = true;
        if (!entry.changedFormulaCells) formulas = undefined;
        else if (formulas) {
          for (const cell of entry.changedFormulaCells) formulas.set(addressKey(cell), cell);
          if (formulas.size > MAX_INCREMENTAL_DELTA_CELLS) formulas = undefined;
        }
        for (const cell of entry.changedCells) {
          cells.set(addressKey(cell), cell);
          if (cells.size > MAX_INCREMENTAL_DELTA_CELLS) {
            full = true;
            nonCellChanged = true;
            break;
          }
        }
        if (!full) {
          for (const col of entry.changedWidthColumns) widthColumns.add(col);
          for (const row of entry.changedHeightRows) heightRows.add(row);
        }
      }

      if (cursor === toRevision) {
        return full
          ? {
              fromRevision,
              toRevision,
              full: true,
              nonCellChanged: true,
              changedCells: [],
              changedWidthColumns: [],
              changedHeightRows: [],
            }
          : {
              fromRevision,
              toRevision,
              full: false,
              nonCellChanged,
              changedCells: Array.from(cells.values()),
              ...(formulas && { changedFormulaCells: Array.from(formulas.values()) }),
              changedWidthColumns: Array.from(widthColumns),
              changedHeightRows: Array.from(heightRows),
            };
      }
      if (cursor > toRevision) return undefined;
    }

    return undefined;
  }
}
