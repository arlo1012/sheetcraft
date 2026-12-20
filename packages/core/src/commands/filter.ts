import { createFormulaError } from "../formula/types.js";
import {
  getSheetFilterValue,
  getSheetFilterValueKey,
  getSheetFilterCellValue,
  getSheetFilterMergedRange,
  createSheetFilterMergedRows,
  getSheetFilterMergedRowBlocks,
  hasSheetFilterMergedCells,
  createSheetFilterColumnMatcher,
  doesSheetFilterColumnMatch,
} from "../filter-values.js";
export {
  getSheetFilterValue,
  getSheetFilterValueKey,
  getSheetFilterCellValue,
  getSheetFilterMergedRange,
  createSheetFilterMergedRows,
  getSheetFilterMergedRowBlocks,
  hasSheetFilterMergedCells,
  createSheetFilterColumnMatcher,
  doesSheetFilterColumnMatch,
} from "../filter-values.js";
import {
  createSheetEvaluator,
  type CellAddress,
  type CellRange,
  type Sheet,
  type SheetEvaluator,
  type SheetFilter,
  type SheetFilterValue,
  type Workbook,
} from "../workbook.js";
import { cloneSheetFilter, normalizeSheetFilterForSheet } from "../sheet-metadata.js";
import type { SetSheetFilterCommand } from "./contracts.js";
import {
  assertCellAddress,
  assertCellRange,
  getSheetOrThrow,
  normalizeRange,
  validateCommandPayload,
  invalidCommandPayload,
} from "./helpers.js";

export type HiddenRowInterval = { start: number; end: number };

/** Includes the worksheet filter and every table-owned filter. */
export function getSheetFilters(sheet: Sheet): SheetFilter[] {
  return [
    ...(sheet.filter ? [sheet.filter] : []),
    ...(sheet.tables ?? []).flatMap((table) => (table.filter ? [table.filter] : [])),
  ];
}

function cloneFilter(filter: SheetFilter): SheetFilter {
  return {
    range: { start: { ...filter.range.start }, end: { ...filter.range.end } },
    columns: filter.columns.map((column) => ({
      column: column.column,
      allowedValues: column.allowedValues.map((value) => ({ ...value })),
      ...(column.condition ? { condition: cloneFilterCondition(column.condition) } : {}),
    })),
    ...(filter.allowMergedCells === undefined ? {} : { allowMergedCells: filter.allowMergedCells }),
    ...(filter.advanced
      ? {
          advanced: {
            ...(filter.advanced.criteria
              ? {
                  criteria: {
                    sheetId: filter.advanced.criteria.sheetId,
                    range: {
                      start: { ...filter.advanced.criteria.range.start },
                      end: { ...filter.advanced.criteria.range.end },
                    },
                  },
                }
              : {}),
            uniqueOnly: filter.advanced.uniqueOnly,
            hiddenRows: filter.advanced.hiddenRows.map((interval) => ({ ...interval })),
          },
        }
      : {}),
  };
}

function cloneFilterCondition(
  condition: NonNullable<SheetFilter["columns"][number]["condition"]>,
): NonNullable<SheetFilter["columns"][number]["condition"]> {
  return condition.kind === "compound"
    ? { ...condition, conditions: [{ ...condition.conditions[0] }, { ...condition.conditions[1] }] }
    : condition.kind === "color-set"
      ? { ...condition, colors: [...condition.colors] }
      : { ...condition };
}

function parseCellKey(key: string): CellAddress {
  const separator = key.indexOf(":");
  return {
    row: Number(key.slice(0, separator)),
    column: Number(key.slice(separator + 1)),
  };
}

function compareFilterValues(left: SheetFilterValue, right: SheetFilterValue): number {
  const leftKey = getSheetFilterValueKey(left);
  const rightKey = getSheetFilterValueKey(right);
  return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
}
function compareCountValues(left: SheetFilterValue, right: SheetFilterValue): number {
  const rank = (value: SheetFilterValue) =>
    value.kind === "number"
      ? 0
      : value.kind === "string"
        ? 1
        : value.kind === "boolean"
          ? 2
          : value.kind === "error"
            ? 3
            : 4;
  const rankDifference = rank(left) - rank(right);
  if (rankDifference !== 0) return rankDifference;
  if (left.kind === "number" && right.kind === "number") return left.value - right.value;
  return compareFilterValues(left, right);
}

// Preserve insertion order for menu labels. Equal values can have different formats.
function occupiedFilterRows(sheet: Sheet, range: CellRange, columns: ReadonlySet<number>) {
  const rows = new Set<number>();
  const suffix = columns.size === 1 ? `:${columns.values().next().value}` : undefined;
  for (const key of sheet.cells.keys()) {
    if (suffix && !key.endsWith(suffix)) continue;
    const { row, column } = parseCellKey(key);
    if (row > range.start.row && row <= range.end.row && columns.has(column)) rows.add(row);
  }
  return rows;
}

function createRowMatcher(
  sheet: Sheet,
  filter: SheetFilter,
  evaluator: SheetEvaluator,
  columns = filter.columns,
) {
  const matchers = columns.map((column) =>
    createSheetFilterColumnMatcher(sheet, filter, column, evaluator.getComputedValue),
  );
  return (row: number, mergedRows?: ReadonlyMap<number, readonly CellRange[]>) =>
    matchers.every((matches) => matches(row, mergedRows));
}

/** Counts values visible to a column's filter menu, applying every other active criterion. */
export function getSheetFilterColumnValueCounts(
  sheet: Sheet,
  filterRange: SheetFilter["range"],
  column: number,
  evaluator: SheetEvaluator = createSheetEvaluator(sheet),
  options?: { allowMergedCells?: boolean },
): Array<{ value: SheetFilterValue; count: number; address?: CellAddress }> {
  const range = normalizeRange(filterRange);
  assertCellRange(range);
  if (!Number.isInteger(column) || column < range.start.column || column > range.end.column)
    throw new RangeError("Filter column is outside the filter range.");
  const active = getSheetFilters(sheet).find(
    (filter) =>
      filter.range.start.row === range.start.row &&
      filter.range.end.row === range.end.row &&
      filter.range.start.column === range.start.column &&
      filter.range.end.column === range.end.column,
  );
  const allowMergedCells = options?.allowMergedCells ?? active?.allowMergedCells ?? false;
  const otherColumns = active?.columns.filter((entry) => entry.column !== column) ?? [];
  const relevant = new Set([column, ...otherColumns.map((entry) => entry.column)]);
  const entries = new Map<
    string,
    { value: SheetFilterValue; count: number; address?: CellAddress }
  >();
  const add = (value: SheetFilterValue, count: number, address?: CellAddress) => {
    if (!count) return;
    const key = getSheetFilterValueKey(value);
    const current = entries.get(key);
    if (current) current.count += count;
    else entries.set(key, { value, count, ...(address ? { address } : {}) });
  };
  const matchesOther = createRowMatcher(
    sheet,
    active ?? { range, columns: otherColumns, allowMergedCells },
    evaluator,
    otherColumns,
  );
  if (allowMergedCells && hasSheetFilterMergedCells(sheet, range, relevant)) {
    const mergedRows = createSheetFilterMergedRows(sheet, range, relevant);
    const blocks = getSheetFilterMergedRowBlocks(sheet, range, relevant);
    const matchesOtherByRow = new Map<number, boolean>();
    for (const block of blocks) {
      let matches = true;
      for (let blockRow = block.start; blockRow <= block.end; blockRow += 1)
        if (!matchesOther(blockRow, mergedRows)) matches = false;
      for (let blockRow = block.start; blockRow <= block.end; blockRow += 1)
        matchesOtherByRow.set(blockRow, matches);
    }
    const handledMerges = new Set<CellRange>();
    for (let row = range.start.row + 1; row <= range.end.row; row += 1) {
      const address = { row, column };
      const merged = getSheetFilterMergedRange(sheet, address, true, mergedRows);
      if (merged) {
        if (handledMerges.has(merged)) continue;
        handledMerges.add(merged);
      }
      if (matchesOtherByRow.get(row) ?? matchesOther(row, mergedRows))
        add(
          getSheetFilterCellValue(sheet, address, evaluator.getComputedValue, true, mergedRows),
          1,
          merged ? { ...merged.start } : address,
        );
    }
    return [...entries.values()].sort((left, right) => compareCountValues(left.value, right.value));
  }
  const rows = occupiedFilterRows(sheet, range, relevant);
  for (const row of rows)
    if (matchesOther(row)) {
      const address = { row, column };
      add(getSheetFilterValue(evaluator.getComputedValue(address)), 1, address);
    }
  const implicitBlankRows = range.end.row - range.start.row - rows.size;
  if (
    implicitBlankRows &&
    otherColumns.every((entry) => doesSheetFilterColumnMatch(entry, { kind: "blank" }))
  )
    add({ kind: "blank" }, implicitBlankRows);
  return [...entries.values()].sort((left, right) => compareCountValues(left.value, right.value));
}

/** Returns computed, canonical distinct values for a data column, excluding its header row. */
export function getSheetFilterColumnDistinctValues(
  sheet: Sheet,
  filterRange: SheetFilter["range"],
  column: number,
  evaluator?: SheetEvaluator,
  options?: { allowMergedCells?: boolean },
): SheetFilterValue[] {
  const range = normalizeRange(filterRange);
  assertCellRange(range);
  if (!Number.isInteger(column)) {
    throw new RangeError("Filter column must be an integer.");
  }
  assertCellAddress({ row: range.start.row, column });
  if (column < range.start.column || column > range.end.column) {
    throw new RangeError("Filter column is outside the filter range.");
  }
  const active = getSheetFilters(sheet).find(
    (filter) =>
      filter.range.start.row === range.start.row &&
      filter.range.end.row === range.end.row &&
      filter.range.start.column === range.start.column &&
      filter.range.end.column === range.end.column,
  );
  const allowMergedCells = options?.allowMergedCells ?? active?.allowMergedCells ?? false;
  if (allowMergedCells && hasSheetFilterMergedCells(sheet, range, [column])) {
    const mergedRows = createSheetFilterMergedRows(sheet, range, [column]);
    const values = new Map<string, SheetFilterValue>();
    const handledMerges = new Set<CellRange>();
    for (let row = range.start.row + 1; row <= range.end.row; row += 1) {
      const address = { row, column };
      const merged = getSheetFilterMergedRange(sheet, address, true, mergedRows);
      if (merged) {
        if (handledMerges.has(merged)) continue;
        handledMerges.add(merged);
      }
      const value = getSheetFilterCellValue(
        sheet,
        address,
        (target) => (evaluator ??= createSheetEvaluator(sheet)).getComputedValue(target),
        true,
        mergedRows,
      );
      values.set(getSheetFilterValueKey(value), value);
    }
    return [...values.values()].sort(compareFilterValues);
  }
  const values = new Map<string, SheetFilterValue>();
  const suffix = `:${column}`;
  let occupiedRows = 0;
  let hasBlank = false;
  let formulaEvaluator = evaluator;
  for (const [key, cell] of sheet.cells) {
    if (!key.endsWith(suffix)) continue;
    const address = parseCellKey(key);
    if (address.row <= range.start.row || address.row > range.end.row) continue;
    if (cell.content) occupiedRows++;
    const content = cell.content;
    const value = getSheetFilterValue(
      content?.kind === "formula"
        ? (formulaEvaluator ??= createSheetEvaluator(sheet)).getComputedValue(address)
        : content?.kind === "literal"
          ? content.value
          : content?.kind === "error"
            ? content.error
            : content?.kind === "image"
              ? createFormulaError("VALUE")
              : null,
    );
    if (value.kind === "blank") hasBlank = true;
    else values.set(getSheetFilterValueKey(value), value);
  }
  if (occupiedRows < range.end.row - range.start.row) hasBlank = true;
  if (hasBlank) values.set("blank", { kind: "blank" });
  return [...values.values()].sort(compareFilterValues);
}

function addHiddenInterval(intervals: HiddenRowInterval[], start: number, end: number): void {
  if (start > end) return;
  const previous = intervals.at(-1);
  if (previous && start <= previous.end + 1) previous.end = Math.max(previous.end, end);
  else intervals.push({ start, end });
}

/**
 * Derives hidden row intervals without materializing the filter's rectangular
 * data range. Rows without sparse cells use a single shared blank-row result.
 */
export function createSheetFilterHiddenRowIntervals(
  sheet: Sheet,
  evaluator: SheetEvaluator = createSheetEvaluator(sheet),
): HiddenRowInterval[] {
  const filters = getSheetFilters(sheet);
  if (filters.length === 1 && !filters[0]!.advanced)
    return createFilterHiddenRowIntervals(sheet, filters[0]!, evaluator);
  const hidden = filters.flatMap((filter) =>
    createFilterHiddenRowIntervals(sheet, filter, evaluator),
  );
  const intervals: HiddenRowInterval[] = [];
  for (const { start, end } of hidden.sort((a, b) => a.start - b.start))
    addHiddenInterval(intervals, start, end);
  return intervals;
}

function createFilterHiddenRowIntervals(
  sheet: Sheet,
  filter: SheetFilter,
  evaluator: SheetEvaluator,
): HiddenRowInterval[] {
  if (filter.advanced) return filter.advanced.hiddenRows.map((interval) => ({ ...interval }));
  if (filter.columns.length === 0) return [];
  const dataStart = filter.range.start.row + 1;
  const dataEnd = filter.range.end.row;
  if (dataStart > dataEnd) return [];
  if (filter.columns.some((column) => column.allowedValues.length === 0 && !column.condition)) {
    return [{ start: dataStart, end: dataEnd }];
  }
  const columns = new Set(filter.columns.map((column) => column.column));
  const matchesRow = createRowMatcher(sheet, filter, evaluator);
  const hidden: HiddenRowInterval[] = [];
  if (filter.allowMergedCells && hasSheetFilterMergedCells(sheet, filter.range, columns)) {
    const mergedRows = createSheetFilterMergedRows(sheet, filter.range, columns);
    const blocks = getSheetFilterMergedRowBlocks(sheet, filter.range, columns);
    let blockIndex = 0;
    for (let row = dataStart; row <= dataEnd; row += 1) {
      const block = blocks[blockIndex];
      if (block && row === block.start) {
        let matches = true;
        for (let blockRow = block.start; blockRow <= block.end; blockRow += 1)
          matches = matchesRow(blockRow, mergedRows) && matches;
        if (!matches) addHiddenInterval(hidden, block.start, block.end);
        row = block.end;
        blockIndex += 1;
      } else if (!matchesRow(row, mergedRows)) addHiddenInterval(hidden, row, row);
    }
    return hidden;
  }
  const blankRowMatches = filter.columns.every((column) =>
    doesSheetFilterColumnMatch(column, { kind: "blank" }),
  );
  // On a populated sheet probe only the relevant columns. Rows with no stored
  // cell must keep the same blank semantics as the sparse scan, including color filters.
  if ((dataEnd - dataStart + 1) * columns.size <= sheet.cells.size) {
    for (let row = dataStart; row <= dataEnd; row++) {
      const occupied = filter.columns.some(({ column }) => sheet.cells.has(`${row}:${column}`));
      if (!(occupied ? matchesRow(row) : blankRowMatches)) addHiddenInterval(hidden, row, row);
    }
    return hidden;
  }
  const rows = occupiedFilterRows(sheet, filter.range, columns);
  let cursor = dataStart;
  for (const row of [...rows].sort((left, right) => left - right)) {
    if (!blankRowMatches) addHiddenInterval(hidden, cursor, row - 1);
    if (!matchesRow(row)) addHiddenInterval(hidden, row, row);
    cursor = row + 1;
  }
  if (!blankRowMatches) addHiddenInterval(hidden, cursor, dataEnd);
  return hidden;
}

export function createSetSheetFilterCommand(
  sheetId: string,
  filter: SheetFilter | null,
): SetSheetFilterCommand {
  return {
    type: "setSheetFilter",
    sheetId,
    filter: filter === null ? null : cloneFilter(filter),
  };
}

export function createSetSheetFilterCriteriaCommand(
  sheetId: string,
  range: SheetFilter["range"],
  columns: SheetFilter["columns"],
  options?: { allowMergedCells?: boolean },
): SetSheetFilterCommand {
  return createSetSheetFilterCommand(sheetId, {
    range,
    columns,
    ...(options?.allowMergedCells === undefined
      ? {}
      : { allowMergedCells: options.allowMergedCells }),
  });
}

export function createClearSheetFilterCommand(sheetId: string): SetSheetFilterCommand {
  return createSetSheetFilterCommand(sheetId, null);
}

export function applySetSheetFilterCommand(
  workbook: Workbook,
  command: SetSheetFilterCommand,
): SetSheetFilterCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const cloned = validateCommandPayload("filter", command.filter, () =>
    command.filter === null ? null : cloneFilter(command.filter),
  );
  if (
    cloned &&
    cloned.allowMergedCells === false &&
    cloned.columns.some((column) =>
      sheet.mergedCells.some(
        (merged) =>
          merged.end.row >= cloned.range.start.row + 1 &&
          merged.start.row <= cloned.range.end.row &&
          column.column >= merged.start.column &&
          column.column <= merged.end.column,
      ),
    )
  )
    throw invalidCommandPayload(
      "filter",
      command.filter,
      "Filtering a column containing merged cells requires allowMergedCells.",
    );
  const filter = validateCommandPayload("filter", command.filter, () =>
    normalizeSheetFilterForSheet(cloned, sheet.mergedCells),
  );
  const tableIndex = command.tableId
    ? (sheet.tables ?? []).findIndex((table) => table.id === command.tableId)
    : (sheet.tables ?? []).findIndex(
        (table) =>
          table.range.start.row === filter?.range.start.row &&
          table.range.end.row - (table.totalRow ? 1 : 0) === filter?.range.end.row &&
          table.range.start.column === filter?.range.start.column &&
          table.range.end.column === filter?.range.end.column,
      );
  if (tableIndex >= 0) {
    const table = sheet.tables![tableIndex]!;
    if (
      filter &&
      (filter.range.start.row < table.range.start.row ||
        filter.range.end.row > table.range.end.row ||
        filter.range.start.column < table.range.start.column ||
        filter.range.end.column > table.range.end.column)
    ) {
      throw invalidCommandPayload(
        "filter",
        command.filter,
        "A table filter must remain inside its table range.",
      );
    }
    const previous = table.filter ? cloneSheetFilter(table.filter) : null;
    const next = filter ? cloneSheetFilter(filter) : null;
    if (JSON.stringify(previous) === JSON.stringify(next)) return null;
    sheet.tables = sheet.tables!.map((entry, index) =>
      index === tableIndex ? { ...entry, filter: next } : entry,
    );
    return {
      type: "setSheetFilter",
      sheetId: command.sheetId,
      tableId: table.id,
      filter: previous,
    };
  }
  const previous = sheet.filter ? cloneSheetFilter(sheet.filter) : null;
  const next = filter ? cloneSheetFilter(filter) : null;
  if (JSON.stringify(previous) === JSON.stringify(next)) return null;
  sheet.filter = next;
  return {
    type: "setSheetFilter",
    sheetId: command.sheetId,
    filter: previous,
  };
}
