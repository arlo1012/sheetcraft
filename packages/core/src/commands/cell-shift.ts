import { cloneCellSparkline, mapSparklineRanges } from "../sparklines.js";
import {
  prepareExternalDrawingCollections,
  readExternalDrawingCollections,
  planExternalTextReferenceChanges,
  commitExternalDrawingCollections,
  mapLocalTextReferences,
  preflightTextReferenceSparseState,
} from "./text-references.js";
import { isPictureGroup } from "../picture-group.js";
import { isLegacyPictureObject } from "../picture-object.js";
import { isFramedPictureObject } from "../picture-object.js";
import {
  capturePivotTables,
  normalizePivotTables,
  restorePivotTables,
  transformPivotReferences,
} from "../pivot-tables.js";
import { cloneSheetTable } from "../sheet-metadata.js";
import {
  hasShapeObjectFrame,
  mapDrawingSource,
  normalizeSheetDrawings,
  type SheetDrawing,
} from "../sheet-drawings.js";
import { transformFormulaReferences, collectFormulaRanges } from "../formula/references.js";
import { conditionalFormatFormulaSources } from "../conditional-formatting.js";
import {
  getConditionalFormatFormulaSources,
  restoreConditionalFormatFormulaSources,
  restoreFormulaSources,
  rewriteQualifiedFormulaSource,
} from "../formula/workbook-references.js";
import {
  getTableCalculatedColumnFormulaSources,
  restoreTableCalculatedColumnFormulaSources,
  rewriteTableCalculatedColumnSheetReferences,
  assertExternalCalculatedColumnReferencesCanTransform,
  transformTableCalculatedColumnFormulas,
} from "../table-calculated-column-references.js";
import { cloneCellStyle } from "../style.js";
import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  cloneCellContent,
  cloneCellHyperlink,
  cloneCellNamedStyleBinding,
  cloneCellNote,
  cloneCellThreadedComments,
  cloneFloatingImage,
  createCellKey,
  getTableDataRows,
  isCellAddressInBounds,
  replaceSheetSparseState,
  setCellContent,
  setCellSparkline,
  type Cell,
  type DefinedName,
  type FloatingImage,
  type LegacyFloatingImage,
  type SheetSparseCell,
  type SheetTable,
  type Workbook,
} from "../workbook.js";
import { assertShapeObjectsWithConnectorsForSheet } from "../shape-connector-layout.js";
import type {
  DeleteCellsCommand,
  FormulaSourceRestore,
  InsertCellsCommand,
  RestoreCellShiftCommand,
  RestoreCellShiftDeltaCommand,
} from "./contracts.js";
import {
  assertCellRange,
  getSheetOrThrow,
  invalidCommandPayload,
  parseCellKey,
  validateCommandPayload,
} from "./helpers.js";
import { assertPivotResultsAreWritable } from "./pivot-result-guard.js";

type CellShiftCommand = InsertCellsCommand | DeleteCellsCommand;
type Range = { start: { row: number; column: number }; end: { row: number; column: number } };

export function createInsertCellsCommand(
  sheetId: string,
  range: Range,
  direction: InsertCellsCommand["direction"],
): InsertCellsCommand {
  return { type: "insertCells", sheetId, range, direction };
}

export function createDeleteCellsCommand(
  sheetId: string,
  range: Range,
  direction: DeleteCellsCommand["direction"],
): DeleteCellsCommand {
  return { type: "deleteCells", sheetId, range, direction };
}

function intersects(left: Range, right: Range): boolean {
  return !(
    left.end.row < right.start.row ||
    right.end.row < left.start.row ||
    left.end.column < right.start.column ||
    right.end.column < left.start.column
  );
}

function validate(command: CellShiftCommand): Range {
  assertCellRange(command.range);
  if (
    command.type === "insertCells"
      ? command.direction !== "right" && command.direction !== "down"
      : command.direction !== "left" && command.direction !== "up"
  )
    throw invalidCommandPayload("direction", command.direction);
  return {
    start: {
      row: Math.min(command.range.start.row, command.range.end.row),
      column: Math.min(command.range.start.column, command.range.end.column),
    },
    end: {
      row: Math.max(command.range.start.row, command.range.end.row),
      column: Math.max(command.range.start.column, command.range.end.column),
    },
  };
}

function createMap(range: Range, direction: CellShiftCommand["direction"]) {
  const width = range.end.column - range.start.column + 1;
  const height = range.end.row - range.start.row + 1;
  return (address: { row: number; column: number }): { row: number; column: number } | null => {
    if (direction === "right") {
      if (
        address.row < range.start.row ||
        address.row > range.end.row ||
        address.column < range.start.column
      )
        return { ...address };
      return address.column + width < MAX_SHEET_COLUMNS
        ? { row: address.row, column: address.column + width }
        : null;
    }
    if (direction === "down") {
      if (
        address.column < range.start.column ||
        address.column > range.end.column ||
        address.row < range.start.row
      )
        return { ...address };
      return address.row + height < MAX_SHEET_ROWS
        ? { row: address.row + height, column: address.column }
        : null;
    }
    if (direction === "left") {
      if (address.row < range.start.row || address.row > range.end.row) return { ...address };
      if (address.column >= range.start.column && address.column <= range.end.column) return null;
      return address.column > range.end.column
        ? { row: address.row, column: address.column - width }
        : { ...address };
    }
    if (address.column < range.start.column || address.column > range.end.column)
      return { ...address };
    if (address.row >= range.start.row && address.row <= range.end.row) return null;
    return address.row > range.end.row
      ? { row: address.row - height, column: address.column }
      : { ...address };
  };
}

function cloneDefinedNames(workbook: Workbook) {
  return [...workbook.definedNames.values()].map((definition) => ({
    ...definition,
    reference: {
      sheetId: definition.reference.sheetId,
      start: { ...definition.reference.start },
      end: { ...definition.reference.end },
    },
  }));
}

function getCellShiftMovement(selected: Range, direction: CellShiftCommand["direction"]): Range {
  return direction === "right" || direction === "left"
    ? {
        start: { row: selected.start.row, column: selected.start.column },
        end: { row: selected.end.row, column: MAX_SHEET_COLUMNS - 1 },
      }
    : {
        start: { row: selected.start.row, column: selected.start.column },
        end: { row: MAX_SHEET_ROWS - 1, column: selected.end.column },
      };
}

function transformDefinedNameRange(
  range: Range,
  map: ReturnType<typeof createMap>,
  selected: Range,
  direction: CellShiftCommand["direction"],
): Range | null {
  const horizontal = direction === "left" || direction === "right";
  const selectedStart = horizontal ? selected.start.row : selected.start.column;
  const selectedEnd = horizontal ? selected.end.row : selected.end.column;
  const rangeStart = horizontal ? range.start.row : range.start.column;
  const rangeEnd = horizontal ? range.end.row : range.end.column;
  const intersectsStripe = rangeStart <= selectedEnd && selectedStart <= rangeEnd;
  const movement = getCellShiftMovement(selected, direction);
  if (!intersects(range, movement)) return { start: { ...range.start }, end: { ...range.end } };
  if (
    intersectsStripe &&
    intersects(range, movement) &&
    (rangeStart < selectedStart || rangeEnd > selectedEnd)
  )
    throw invalidCommandPayload(
      "range",
      selected,
      "Cell shifts cannot split a defined name range.",
    );
  if (direction === "left" || direction === "up") {
    if (intersectsStripe) {
      const deletedStart = horizontal ? selected.start.column : selected.start.row;
      const deletedEnd = horizontal ? selected.end.column : selected.end.row;
      const start = horizontal ? range.start.column : range.start.row;
      const end = horizontal ? range.end.column : range.end.row;
      const count = deletedEnd - deletedStart + 1;
      if (end >= deletedStart && start <= deletedEnd) {
        const nextStart = start < deletedStart ? start : deletedStart;
        const nextEnd = end > deletedEnd ? end - count : deletedStart - 1;
        if (nextEnd < nextStart) return null;
        return horizontal
          ? {
              start: { row: range.start.row, column: nextStart },
              end: { row: range.end.row, column: nextEnd },
            }
          : {
              start: { row: nextStart, column: range.start.column },
              end: { row: nextEnd, column: range.end.column },
            };
      }
    }
  }
  const start = map(range.start);
  const end = map(range.end);
  return start && end ? { start, end } : null;
}

function transformFormulaRange(
  range: Range,
  map: ReturnType<typeof createMap>,
  selected: Range,
  direction: CellShiftCommand["direction"],
): Range | null {
  if (!intersects(range, getCellShiftMovement(selected, direction)))
    return { start: { ...range.start }, end: { ...range.end } };
  if (direction !== "left" && direction !== "up") {
    const horizontal = direction === "right";
    const selectedStart = horizontal ? selected.start.row : selected.start.column;
    const selectedEnd = horizontal ? selected.end.row : selected.end.column;
    const rangeStart = horizontal ? range.start.row : range.start.column;
    const rangeEnd = horizontal ? range.end.row : range.end.column;
    if (rangeStart < selectedStart || rangeEnd > selectedEnd) return null;
    const start = map(range.start),
      end = map(range.end);
    return start && end ? { start, end } : null;
  }
  const horizontal = direction === "left";
  const selectedStart = horizontal ? selected.start.row : selected.start.column;
  const selectedEnd = horizontal ? selected.end.row : selected.end.column;
  const rangeStart = horizontal ? range.start.row : range.start.column;
  const rangeEnd = horizontal ? range.end.row : range.end.column;
  if (rangeStart <= selectedEnd && selectedStart <= rangeEnd) {
    // A reference spanning only part of the shifted band becomes non-rectangular.
    if (rangeStart < selectedStart || rangeEnd > selectedEnd) return null;
    const deletedStart = horizontal ? selected.start.column : selected.start.row;
    const deletedEnd = horizontal ? selected.end.column : selected.end.row;
    const start = horizontal ? range.start.column : range.start.row;
    const end = horizontal ? range.end.column : range.end.row;
    if (end >= deletedStart && start <= deletedEnd) {
      const count = deletedEnd - deletedStart + 1;
      const nextStart = start < deletedStart ? start : deletedStart;
      const nextEnd = end > deletedEnd ? end - count : deletedStart - 1;
      if (nextEnd < nextStart) return null;
      return horizontal
        ? {
            start: { row: range.start.row, column: nextStart },
            end: { row: range.end.row, column: nextEnd },
          }
        : {
            start: { row: nextStart, column: range.start.column },
            end: { row: nextEnd, column: range.end.column },
          };
    }
  }
  const start = map(range.start),
    end = map(range.end);
  return start && end ? { start, end } : null;
}

function assertFormulaRangesAreSafe(
  workbook: Workbook,
  sheetId: string,
  range: Range,
  movement: Range,
  direction: CellShiftCommand["direction"],
): void {
  const targetName = workbook.sheets.get(sheetId)?.name.toLowerCase();
  const horizontal = direction === "right" || direction === "left";
  for (const sourceSheet of workbook.sheets.values()) {
    const sources = [
      ...[...sourceSheet.cells.values()].flatMap((cell) =>
        cell.content?.kind === "formula" ? [cell.content.formula.source] : [],
      ),
      ...(sourceSheet.tables ?? []).flatMap((table) =>
        table.columns.flatMap((column) =>
          column.calculatedColumnFormula === undefined ? [] : [column.calculatedColumnFormula],
        ),
      ),
    ];
    for (const source of sources) {
      for (const formulaRange of collectFormulaRanges(source)) {
        const qualified = formulaRange.start.sheetName;
        const targetsSheet = qualified
          ? qualified.toLowerCase() === targetName
          : sourceSheet.id === sheetId;
        if (!targetsSheet) continue;
        const reference = { start: formulaRange.start, end: formulaRange.end };
        if (!intersects(reference, movement)) continue;
        const stripeStart = horizontal ? reference.start.row : reference.start.column;
        const stripeEnd = horizontal ? reference.end.row : reference.end.column;
        const selectedStart = horizontal ? range.start.row : range.start.column;
        const selectedEnd = horizontal ? range.end.row : range.end.column;
        if (stripeStart < selectedStart || stripeEnd > selectedEnd)
          throw invalidCommandPayload("range", range, "Cell shifts cannot split a formula range.");
        if (qualified)
          throw invalidCommandPayload(
            "range",
            range,
            "Cell shifts cannot safely rewrite a qualified formula range.",
          );
      }
    }
    for (const rule of sourceSheet.conditionalFormats ?? []) {
      for (const formula of conditionalFormatFormulaSources(rule))
        for (const formulaRange of collectFormulaRanges(formula)) {
          const qualified = formulaRange.start.sheetName;
          const targetsSheet = qualified
            ? qualified.toLowerCase() === targetName
            : sourceSheet.id === sheetId;
          if (!targetsSheet) continue;
          const reference = { start: formulaRange.start, end: formulaRange.end };
          if (!intersects(reference, movement)) continue;
          throw invalidCommandPayload(
            "range",
            range,
            "Cell shifts intersecting a conditional-format formula reference are not supported.",
          );
        }
    }
  }
}

function clone<Value>(value: Value): Value {
  return JSON.parse(JSON.stringify(value)) as Value;
}

function createSparseCellFromRecord(
  address: { row: number; column: number },
  cell: Cell,
): SheetSparseCell {
  return {
    address: { row: address.row, column: address.column },
    ...(cell.content === undefined ? {} : { content: cloneCellContent(cell.content) }),
    ...(cell.style ? { style: cloneCellStyle(cell.style) } : {}),
    ...(cell.namedStyle ? { namedStyle: cloneCellNamedStyleBinding(cell.namedStyle) } : {}),
    ...(cell.hyperlink ? { hyperlink: cloneCellHyperlink(cell.hyperlink) } : {}),
    ...(cell.note ? { note: cloneCellNote(cell.note) } : {}),
    ...(cell.threadedComments
      ? { threadedComments: cloneCellThreadedComments(cell.threadedComments) }
      : {}),
    ...(cell.sparkline ? { sparkline: cloneCellSparkline(cell.sparkline) } : {}),
  };
}

function createRecordFromSparseCell(sparse: SheetSparseCell): Cell {
  return {
    ...(sparse.content === undefined ? {} : { content: cloneCellContent(sparse.content) }),
    ...(sparse.style ? { style: cloneCellStyle(sparse.style) } : {}),
    ...(sparse.namedStyle ? { namedStyle: cloneCellNamedStyleBinding(sparse.namedStyle) } : {}),
    ...(sparse.hyperlink ? { hyperlink: cloneCellHyperlink(sparse.hyperlink) } : {}),
    ...(sparse.note ? { note: cloneCellNote(sparse.note) } : {}),
    ...(sparse.threadedComments
      ? { threadedComments: cloneCellThreadedComments(sparse.threadedComments) }
      : {}),
    ...(sparse.sparkline ? { sparkline: cloneCellSparkline(sparse.sparkline) } : {}),
  };
}

function applyCellShiftMap(
  sheet: ReturnType<typeof getSheetOrThrow>,
  range: Range,
  movement: Range,
  direction: CellShiftCommand["direction"],
  map: ReturnType<typeof createMap>,
): {
  deletedCells: SheetSparseCell[];
  movedCount: number;
  formulaSources: Array<{ address: { row: number; column: number }; source: string }>;
  sparklineSources: Array<{
    address: { row: number; column: number };
    sparkline: NonNullable<Cell["sparkline"]>;
  }>;
} {
  const deletedKeys: string[] = [];
  const deletedCells: SheetSparseCell[] = [];
  const movedEntries: Array<{ oldKey: string; nextKey: string; record: Cell }> = [];
  const inPlaceUpdates: Array<{ key: string; record: Cell }> = [];
  const formulaSources: Array<{ address: { row: number; column: number }; source: string }> = [];
  const sparklineSources: Array<{
    address: { row: number; column: number };
    sparkline: NonNullable<Cell["sparkline"]>;
  }> = [];

  for (const [key, cell] of sheet.cells) {
    const address = parseCellKey(key);
    const inMovement =
      address.row >= movement.start.row &&
      address.row <= movement.end.row &&
      address.column >= movement.start.column &&
      address.column <= movement.end.column;
    const nextAddress = inMovement ? map(address) : address;
    if (!nextAddress) {
      deletedKeys.push(key);
      deletedCells.push(createSparseCellFromRecord(address, cell));
      continue;
    }
    const moved =
      inMovement && (nextAddress.row !== address.row || nextAddress.column !== address.column);
    let nextContent = cell.content;
    if (cell.content?.kind === "formula") {
      const nextSource = rewriteQualifiedFormulaSource(
        transformFormulaReferences(cell.content.formula.source, map, (formulaRange) =>
          transformFormulaRange(formulaRange, map, range, direction),
        ),
        sheet.name,
        map,
      );
      if (nextSource !== cell.content.formula.source) {
        formulaSources.push({
          address: { row: address.row, column: address.column },
          source: cell.content.formula.source,
        });
        nextContent = { kind: "formula", formula: { source: nextSource } };
      }
    }
    let nextSparkline = cell.sparkline;
    if (cell.sparkline) {
      const mapped = mapSparklineRanges(
        cell.sparkline,
        (reference) => transformFormulaRange(reference, map, range, direction),
        sheet.id,
      );
      if (JSON.stringify(mapped) !== JSON.stringify(cell.sparkline)) {
        sparklineSources.push({
          address: { row: address.row, column: address.column },
          sparkline: cloneCellSparkline(cell.sparkline)!,
        });
        nextSparkline = mapped;
      }
    }
    if (moved) {
      const nextRecord: Cell =
        nextContent !== cell.content || nextSparkline !== cell.sparkline
          ? {
              ...cell,
              ...(nextContent === undefined ? {} : { content: nextContent }),
              ...(nextSparkline === undefined ? {} : { sparkline: nextSparkline }),
            }
          : cell;
      movedEntries.push({
        oldKey: key,
        nextKey: createCellKey(nextAddress),
        record: nextRecord,
      });
    } else if (nextContent !== cell.content || nextSparkline !== cell.sparkline) {
      inPlaceUpdates.push({
        key,
        record: {
          ...cell,
          ...(nextContent === undefined ? {} : { content: nextContent }),
          ...(nextSparkline === undefined ? {} : { sparkline: nextSparkline }),
        },
      });
    }
  }

  for (const key of deletedKeys) sheet.cells.delete(key);
  for (const entry of movedEntries) sheet.cells.delete(entry.oldKey);
  for (const entry of movedEntries) sheet.cells.set(entry.nextKey, entry.record);
  for (const entry of inPlaceUpdates) sheet.cells.set(entry.key, entry.record);
  return {
    deletedCells,
    movedCount: movedEntries.length,
    formulaSources,
    sparklineSources,
  };
}

export function applyCellShiftCommand(
  workbook: Workbook,
  command: CellShiftCommand,
  options: { tableHeaderAdjustmentId?: string } = {},
): RestoreCellShiftDeltaCommand | null {
  const range = validate(command);
  assertPivotResultsAreWritable(workbook, command);
  if (
    [...workbook.sheets.values()].some(
      (entry) =>
        entry.filter?.advanced?.criteria?.sheetId === command.sheetId ||
        (entry.tables ?? []).some(
          (table) => table.filter?.advanced?.criteria?.sheetId === command.sheetId,
        ),
    )
  )
    throw invalidCommandPayload(
      "sheetId",
      command.sheetId,
      "Cell shifts on a sheet used by active advanced filter criteria are not supported.",
    );
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const movement: Range =
    command.direction === "right" || command.direction === "left"
      ? {
          start: { row: range.start.row, column: range.start.column },
          end: { row: range.end.row, column: MAX_SHEET_COLUMNS - 1 },
        }
      : {
          start: { row: range.start.row, column: range.start.column },
          end: { row: MAX_SHEET_ROWS - 1, column: range.end.column },
        };
  if (sheet.mergedCells.some((merged) => intersects(merged, movement)))
    throw invalidCommandPayload(
      "range",
      range,
      "Cell shifts cannot split or overwrite merged cells.",
    );
  if (sheet.filter && intersects(sheet.filter.range, movement))
    throw invalidCommandPayload(
      "range",
      range,
      "Cell shifts inside an active filter are not supported.",
    );
  if (
    (sheet.protection?.editableRanges ?? []).some((entry) => intersects(entry.range, movement)) ||
    (sheet.dataValidations ?? []).some((rule) => intersects(rule.range, movement)) ||
    (sheet.subtotalMetadata ?? []).some((entry) => intersects(entry.range, movement)) ||
    (sheet.duplicateRules ?? []).some((rule) => intersects(rule.range, movement)) ||
    (sheet.conditionalFormats ?? []).some((rule) =>
      rule.ranges.some((appliesTo) => intersects(appliesTo, movement)),
    )
  )
    throw invalidCommandPayload(
      "range",
      range,
      "Cell shifts intersecting data validation, conditional-format, duplicate, or subtotal ranges are not supported.",
    );
  const outlineAxis =
    command.direction === "left" || command.direction === "right" ? "column" : "row";
  const outlineStart = outlineAxis === "row" ? movement.start.row : movement.start.column;
  const outlineEnd = outlineAxis === "row" ? movement.end.row : movement.end.column;
  if (
    (sheet.outlineGroups ?? []).some(
      (group) =>
        group.axis === outlineAxis && group.start <= outlineEnd && outlineStart <= group.end,
    )
  )
    throw invalidCommandPayload(
      "range",
      range,
      "Cell shifts intersecting outline groups are not supported.",
    );
  assertFormulaRangesAreSafe(workbook, sheet.id, range, movement, command.direction);
  assertExternalCalculatedColumnReferencesCanTransform(workbook, sheet.id, outlineAxis);
  for (const table of sheet.tables ?? []) {
    if (
      !table.columns.some((column) => column.calculatedColumnFormula !== undefined) ||
      table.id === options.tableHeaderAdjustmentId
    )
      continue;
    const rows = getTableDataRows(table);
    if (
      intersects(
        {
          start: { row: rows.start, column: table.range.start.column },
          end: { row: rows.end, column: table.range.end.column },
        },
        movement,
      )
    )
      throw invalidCommandPayload(
        "calculatedColumnFormula",
        table.id,
        "Cell shifts through calculated table data require a table or whole-axis operation.",
      );
  }

  if (
    sheet.floatingImages.some(
      (image) =>
        (isFramedPictureObject(image) || isPictureGroup(image)) &&
        image.frame.anchor.mode !== "fixed",
    )
  )
    throw invalidCommandPayload(
      "floatingImages",
      sheet.floatingImages,
      "Partial cell shifts with moving framed pictures are not yet supported.",
    );
  if (
    (sheet.drawings ?? []).some(
      (drawing) => hasShapeObjectFrame(drawing) && drawing.shapeFrame.anchor.mode !== "fixed",
    )
  )
    throw invalidCommandPayload(
      "drawings",
      sheet.drawings,
      "Partial cell shifts with moving framed shapes are not yet supported.",
    );
  const map = createMap(range, command.direction);
  if (command.type === "insertCells") {
    let overflow = false;
    for (const [key] of sheet.cells) {
      const address = parseCellKey(key);
      if (
        address.row >= movement.start.row &&
        address.row <= movement.end.row &&
        address.column >= movement.start.column &&
        address.column <= movement.end.column &&
        !map(address)
      ) {
        overflow = true;
        break;
      }
    }
    overflow ||=
      sheet.floatingImages.some((image) => isLegacyPictureObject(image) && !map(image.anchor)) ||
      (sheet.drawings ?? []).some(
        (drawing) => !hasShapeObjectFrame(drawing) && !map(drawing.anchor),
      );
    if (overflow)
      throw invalidCommandPayload(
        "range",
        range,
        "Cell insertion would discard content at the sheet boundary.",
      );
  }

  const previousTables = (sheet.tables ?? []).map(cloneSheetTable);
  const nextTables: SheetTable[] = previousTables.map((table) => {
    const adjusted =
      table.id === options.tableHeaderAdjustmentId
        ? {
            ...table,
            headerRow: command.type === "insertCells",
            range: {
              start: { ...table.range.start },
              end: {
                ...table.range.end,
                row: table.range.end.row + (command.type === "insertCells" ? 1 : -1),
              },
            },
          }
        : table;
    return {
      ...table,
      columns: transformTableCalculatedColumnFormulas(table, adjusted, map, (source) =>
        rewriteQualifiedFormulaSource(
          transformFormulaReferences(source, map, (formulaRange) =>
            transformFormulaRange(formulaRange, map, range, command.direction),
          ),
          sheet.name,
          map,
        ),
      ),
    };
  });
  const tablesChanged = JSON.stringify(nextTables) !== JSON.stringify(previousTables);

  const mapReferenceRange = (source: Range) =>
    transformFormulaRange(source, map, range, command.direction);
  const previousDrawings = sheet.drawings ?? [];
  const deletedDrawings: Array<{ drawing: SheetDrawing; index: number }> = [];
  const changedDrawings: SheetDrawing[] = [];
  const survivingTransformed: SheetDrawing[] = [];
  let drawingsChanged = false;
  for (const [index, drawing] of previousDrawings.entries()) {
    if (!hasShapeObjectFrame(drawing) && !map(drawing.anchor)) {
      deletedDrawings.push({ drawing: clone(drawing), index });
      drawingsChanged = true;
      continue;
    }
    let mappedAnchor = false;
    let withAnchor: SheetDrawing = clone(drawing);
    if (!hasShapeObjectFrame(drawing)) {
      const anchor = map(drawing.anchor)!;
      mappedAnchor = anchor.row !== drawing.anchor.row || anchor.column !== drawing.anchor.column;
      if (mappedAnchor) {
        withAnchor = { ...clone(drawing), anchor };
      }
    }
    const mappedData = mapDrawingSource(withAnchor, (source) =>
      transformFormulaRange(source, map, range, command.direction),
    );
    const [mappedFull] = mapLocalTextReferences([mappedData], sheet.id, map, mapReferenceRange);
    const resolved = mappedFull ?? mappedData;
    if (JSON.stringify(resolved) !== JSON.stringify(withAnchor)) {
      changedDrawings.push(clone(drawing));
      drawingsChanged = true;
    } else if (mappedAnchor) {
      drawingsChanged = true;
    }
    survivingTransformed.push(resolved);
  }
  const nextDrawings = drawingsChanged
    ? normalizeSheetDrawings(survivingTransformed)
    : previousDrawings;
  if (drawingsChanged) {
    assertShapeObjectsWithConnectorsForSheet(nextDrawings, sheet);
  }

  const deletedFloatingImages: Array<{ image: LegacyFloatingImage; index: number }> = [];
  const nextFloatingImages: FloatingImage[] = [];
  let imagesChanged = false;
  for (const [index, image] of sheet.floatingImages.entries()) {
    if (isFramedPictureObject(image) || isPictureGroup(image)) {
      nextFloatingImages.push(image);
      continue;
    }
    const anchor = map(image.anchor);
    if (!anchor) {
      deletedFloatingImages.push({ image: cloneFloatingImage(image), index });
      imagesChanged = true;
      continue;
    }
    if (anchor.row !== image.anchor.row || anchor.column !== image.anchor.column) {
      imagesChanged = true;
      nextFloatingImages.push({ ...cloneFloatingImage(image), anchor });
    } else {
      nextFloatingImages.push(image);
    }
  }

  const externalDrawings = planExternalTextReferenceChanges(
    workbook,
    sheet.id,
    map,
    mapReferenceRange,
  );

  // Capture lightweight cross-sheet / calculated column / defined name / pivot diffs.
  const crossSheetInitialFormulas = new Map<string, FormulaSourceRestore>();
  for (const sourceSheet of workbook.sheets.values()) {
    if (sourceSheet.id === sheet.id) continue;
    for (const [key, cell] of sourceSheet.cells) {
      if (cell.content?.kind !== "formula") continue;
      crossSheetInitialFormulas.set(`${sourceSheet.id}\0${key}`, {
        sheetId: sourceSheet.id,
        address: parseCellKey(key),
        source: cell.content.formula.source,
      });
    }
  }
  const initialCalcSources = getTableCalculatedColumnFormulaSources(workbook, sheet.id);

  const definedNames = cloneDefinedNames(workbook);
  const definedNameRestores: Array<{ definition: DefinedName; position: number }> = [];
  const transformedNames = definedNames.flatMap((definition, position) => {
    if (definition.reference.sheetId !== sheet.id) return [definition];
    const reference = transformDefinedNameRange(
      definition.reference,
      map,
      range,
      command.direction,
    );
    if (!reference) {
      definedNameRestores.push({ definition, position });
      return [];
    }
    const updated = { ...definition, reference: { sheetId: sheet.id, ...reference } };
    if (JSON.stringify(updated) !== JSON.stringify(definition)) {
      definedNameRestores.push({ definition, position });
    }
    return [updated];
  });

  const pivotTables = capturePivotTables(workbook);
  const nextPivots = transformPivotReferences(pivotTables, sheet.id, map, (source) =>
    transformFormulaRange(source, map, range, command.direction),
  );
  const changedPivotSheets = pivotTables.filter((entry, index) => {
    const nextEntry = nextPivots[index];
    return !nextEntry || JSON.stringify(entry.tables) !== JSON.stringify(nextEntry.tables);
  });

  // Preflight validated all targets; commit mutations.
  const cellResult = applyCellShiftMap(sheet, range, movement, command.direction, map);
  if (tablesChanged) sheet.tables = nextTables;
  if (drawingsChanged) sheet.drawings = nextDrawings;
  if (imagesChanged) sheet.floatingImages = nextFloatingImages;

  for (const targetSheet of workbook.sheets.values()) {
    if (targetSheet.id === sheet.id) continue;
    for (const [key, cell] of targetSheet.cells) {
      if (cell.content?.kind !== "formula") continue;
      const next = rewriteQualifiedFormulaSource(cell.content.formula.source, sheet.name, map);
      if (next !== cell.content.formula.source) {
        targetSheet.cells.set(key, {
          ...cell,
          content: { kind: "formula", formula: { source: next } },
        });
      }
    }
  }
  const workbookFormulaSources: FormulaSourceRestore[] = [];
  for (const [compoundKey, entry] of crossSheetInitialFormulas) {
    const separator = compoundKey.indexOf("\0");
    const sourceSheet = workbook.sheets.get(entry.sheetId);
    const current = sourceSheet?.cells.get(compoundKey.slice(separator + 1))?.content;
    if (current?.kind === "formula" && current.formula.source !== entry.source) {
      workbookFormulaSources.push(entry);
    }
  }

  const templatesChanged = rewriteTableCalculatedColumnSheetReferences(
    workbook,
    sheet.id,
    map,
    sheet.id,
  );
  const changedCalcSources = templatesChanged
    ? (() => {
        const afterByKey = new Map(
          getTableCalculatedColumnFormulaSources(workbook, sheet.id).map((entry) => [
            `${entry.sheetId}\0${entry.tableId}\0${entry.columnId}`,
            entry.source,
          ]),
        );
        return initialCalcSources.filter(
          (entry) =>
            afterByKey.get(`${entry.sheetId}\0${entry.tableId}\0${entry.columnId}`) !==
            entry.source,
        );
      })()
    : [];

  if (definedNameRestores.length > 0) {
    workbook.definedNames.clear();
    for (const definition of transformedNames) workbook.definedNames.set(definition.id, definition);
  }
  const pivotsChanged = changedPivotSheets.length > 0 && restorePivotTables(workbook, nextPivots);
  const drawingReferencesChanged = commitExternalDrawingCollections(workbook, externalDrawings);

  const changed =
    cellResult.deletedCells.length > 0 ||
    cellResult.movedCount > 0 ||
    cellResult.formulaSources.length > 0 ||
    cellResult.sparklineSources.length > 0 ||
    tablesChanged ||
    drawingsChanged ||
    imagesChanged ||
    workbookFormulaSources.length > 0 ||
    changedCalcSources.length > 0 ||
    definedNameRestores.length > 0 ||
    pivotsChanged ||
    drawingReferencesChanged;

  if (!changed) return null;

  return {
    type: "restoreCellShiftDelta",
    ...(externalDrawings.previous.length
      ? { externalDrawingCollections: externalDrawings.previous }
      : {}),
    ...(changedPivotSheets.length ? { pivotTables: changedPivotSheets } : {}),
    sheetId: sheet.id,
    direction: command.direction,
    range,
    operation: command.type === "insertCells" ? "insert" : "delete",
    ...(cellResult.deletedCells.length ? { deletedCells: cellResult.deletedCells } : {}),
    ...(deletedFloatingImages.length ? { deletedFloatingImages } : {}),
    ...(deletedDrawings.length ? { deletedDrawings } : {}),
    ...(changedDrawings.length ? { changedDrawings } : {}),
    ...(cellResult.formulaSources.length ? { formulaSources: cellResult.formulaSources } : {}),
    ...(cellResult.sparklineSources.length
      ? { sparklineSources: cellResult.sparklineSources }
      : {}),
    ...(tablesChanged ? { tables: previousTables } : {}),
    ...(workbookFormulaSources.length ? { workbookFormulaSources } : {}),
    ...(changedCalcSources.length
      ? { tableCalculatedColumnFormulaSources: changedCalcSources }
      : {}),
    ...(definedNameRestores.length ? { definedNameRestores } : {}),
  };
}

export function applyRestoreCellShiftDeltaCommand(
  workbook: Workbook,
  command: RestoreCellShiftDeltaCommand,
): CellShiftCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const externalCollectionInput = readExternalDrawingCollections(command);
  const original =
    command.operation === "insert"
      ? createInsertCellsCommand(
          command.sheetId,
          command.range,
          command.direction as InsertCellsCommand["direction"],
        )
      : createDeleteCellsCommand(
          command.sheetId,
          command.range,
          command.direction as DeleteCellsCommand["direction"],
        );
  const range = validate(original);
  const forwardMap = createMap(range, original.direction);
  const externalDrawings = prepareExternalDrawingCollections(
    workbook,
    sheet.id,
    externalCollectionInput,
    {
      direction: "restore",
      mapCell: forwardMap,
      mapRange: (source) => transformFormulaRange(source, forwardMap, range, original.direction),
    },
  );

  const inverseDirection: CellShiftCommand["direction"] =
    command.operation === "insert"
      ? command.direction === "down"
        ? "up"
        : "left"
      : command.direction === "up"
        ? "down"
        : "right";
  const restoreMap = createMap(range, inverseDirection);
  const movement = getCellShiftMovement(range, inverseDirection);

  if (command.deletedCells !== undefined) {
    if (!Array.isArray(command.deletedCells)) {
      throw invalidCommandPayload("deletedCells", command.deletedCells);
    }
    const seenKeys = new Set<string>();
    for (const sparse of command.deletedCells) {
      if (!sparse || !sparse.address || !isCellAddressInBounds(sparse.address)) {
        throw invalidCommandPayload("deletedCells", sparse);
      }
      const key = createCellKey(sparse.address);
      if (seenKeys.has(key)) throw invalidCommandPayload("deletedCells", sparse);
      seenKeys.add(key);
    }
  }
  if (command.formulaSources !== undefined) {
    if (!Array.isArray(command.formulaSources)) {
      throw invalidCommandPayload("formulaSources", command.formulaSources);
    }
    for (const entry of command.formulaSources) {
      if (
        !entry ||
        !entry.address ||
        !isCellAddressInBounds(entry.address) ||
        typeof entry.source !== "string"
      ) {
        throw invalidCommandPayload("formulaSources", entry);
      }
    }
  }
  if (command.sparklineSources !== undefined) {
    if (!Array.isArray(command.sparklineSources)) {
      throw invalidCommandPayload("sparklineSources", command.sparklineSources);
    }
    for (const entry of command.sparklineSources) {
      if (!entry || !entry.address || !isCellAddressInBounds(entry.address)) {
        throw invalidCommandPayload("sparklineSources", entry);
      }
    }
  }
  if (command.workbookFormulaSources !== undefined) {
    if (!Array.isArray(command.workbookFormulaSources)) {
      throw invalidCommandPayload("workbookFormulaSources", command.workbookFormulaSources);
    }
    for (const entry of command.workbookFormulaSources) {
      if (
        !entry ||
        !entry.address ||
        !isCellAddressInBounds(entry.address) ||
        typeof entry.source !== "string"
      ) {
        throw invalidCommandPayload("workbookFormulaSources", entry);
      }
      getSheetOrThrow(workbook, entry.sheetId);
    }
  }
  if (command.tableCalculatedColumnFormulaSources !== undefined) {
    if (
      !Array.isArray(command.tableCalculatedColumnFormulaSources) ||
      command.tableCalculatedColumnFormulaSources.some(
        (entry) =>
          !entry ||
          typeof entry.sheetId !== "string" ||
          typeof entry.tableId !== "string" ||
          typeof entry.columnId !== "string" ||
          typeof entry.source !== "string",
      )
    ) {
      throw invalidCommandPayload(
        "tableCalculatedColumnFormulaSources",
        command.tableCalculatedColumnFormulaSources,
      );
    }
  }
  if (command.pivotTables !== undefined) {
    if (!Array.isArray(command.pivotTables)) {
      throw invalidCommandPayload("pivotTables", command.pivotTables);
    }
    for (const entry of command.pivotTables) normalizePivotTables(entry.tables);
  }
  if (command.definedNames !== undefined && !Array.isArray(command.definedNames)) {
    throw invalidCommandPayload("definedNames", command.definedNames);
  }
  if (command.definedNameRestores !== undefined && !Array.isArray(command.definedNameRestores)) {
    throw invalidCommandPayload("definedNameRestores", command.definedNameRestores);
  }

  // Overflow check when pushing cells back out on delete-undo.
  if (command.operation === "delete") {
    for (const [key] of sheet.cells) {
      const addr = parseCellKey(key);
      if (
        addr.row >= movement.start.row &&
        addr.row <= movement.end.row &&
        addr.column >= movement.start.column &&
        addr.column <= movement.end.column &&
        !restoreMap(addr)
      ) {
        throw invalidCommandPayload(
          "range",
          range,
          "Restoring cell shift would overflow sheet bounds.",
        );
      }
    }
  }

  // Compute and validate drawings before mutating.
  const changedDrawingById = new Map((command.changedDrawings ?? []).map((d) => [d.id, d]));
  const deletedDrawingsSorted = [...(command.deletedDrawings ?? [])].sort(
    (a, b) => a.index - b.index,
  );
  let nextDrawings: SheetDrawing[] | undefined;
  if (
    deletedDrawingsSorted.length > 0 ||
    changedDrawingById.size > 0 ||
    (sheet.drawings ?? []).some((drawing) => !hasShapeObjectFrame(drawing))
  ) {
    const updatedSurviving: SheetDrawing[] = [];
    for (const drawing of sheet.drawings ?? []) {
      const override = changedDrawingById.get(drawing.id);
      if (override) {
        updatedSurviving.push(clone(override));
        continue;
      }
      if (!hasShapeObjectFrame(drawing)) {
        const anchor = restoreMap(drawing.anchor);
        if (!anchor) {
          throw invalidCommandPayload(
            "range",
            range,
            "Restoring drawing anchor would overflow sheet bounds.",
          );
        }
        updatedSurviving.push(
          anchor.row !== drawing.anchor.row || anchor.column !== drawing.anchor.column
            ? ({ ...clone(drawing), anchor } as SheetDrawing)
            : drawing,
        );
      } else {
        updatedSurviving.push(drawing);
      }
    }
    for (const entry of deletedDrawingsSorted) {
      updatedSurviving.splice(entry.index, 0, clone(entry.drawing));
    }
    nextDrawings = normalizeSheetDrawings(updatedSurviving);
    assertShapeObjectsWithConnectorsForSheet(nextDrawings, sheet);
  }

  const deletedImagesSorted = [...(command.deletedFloatingImages ?? [])].sort(
    (a, b) => a.index - b.index,
  );
  let nextFloatingImages: FloatingImage[] | undefined;
  let imagesChanged = false;
  if (command.floatingImageState !== undefined) {
    nextFloatingImages = command.floatingImageState.map(cloneFloatingImage);
    imagesChanged = JSON.stringify(nextFloatingImages) !== JSON.stringify(sheet.floatingImages);
  } else if (
    deletedImagesSorted.length > 0 ||
    sheet.floatingImages.some((image) => isLegacyPictureObject(image))
  ) {
    const updatedImages: FloatingImage[] = [];
    for (const image of sheet.floatingImages) {
      if (!isLegacyPictureObject(image)) {
        updatedImages.push(image);
        continue;
      }
      const anchor = restoreMap(image.anchor);
      if (!anchor) {
        throw invalidCommandPayload(
          "range",
          range,
          "Restoring floating image anchor would overflow sheet bounds.",
        );
      }
      if (anchor.row !== image.anchor.row || anchor.column !== image.anchor.column) {
        imagesChanged = true;
        updatedImages.push({ ...cloneFloatingImage(image), anchor });
      } else {
        updatedImages.push(image);
      }
    }
    if (deletedImagesSorted.length > 0) {
      imagesChanged = true;
      for (const entry of deletedImagesSorted) {
        updatedImages.splice(entry.index, 0, cloneFloatingImage(entry.image));
      }
    }
    nextFloatingImages = updatedImages;
  }

  let changed = false;

  // Step 1: Reverse cell movement inside `movement` band in-place.
  const removedKeys: string[] = [];
  const movedRecords: Array<{ oldKey: string; nextKey: string; record: Cell }> = [];
  for (const [key, cell] of sheet.cells) {
    const addr = parseCellKey(key);
    if (
      addr.row < movement.start.row ||
      addr.row > movement.end.row ||
      addr.column < movement.start.column ||
      addr.column > movement.end.column
    ) {
      continue;
    }
    const nextAddr = restoreMap(addr);
    if (!nextAddr) {
      removedKeys.push(key);
      continue;
    }
    if (nextAddr.row !== addr.row || nextAddr.column !== addr.column) {
      movedRecords.push({
        oldKey: key,
        nextKey: createCellKey(nextAddr),
        record: cell,
      });
    }
  }
  if (removedKeys.length > 0 || movedRecords.length > 0) changed = true;
  for (const key of removedKeys) sheet.cells.delete(key);
  for (const entry of movedRecords) sheet.cells.delete(entry.oldKey);
  for (const entry of movedRecords) sheet.cells.set(entry.nextKey, entry.record);

  // Step 2: Re-insert deleted sparse cells.
  if (command.deletedCells?.length) {
    changed = true;
    for (const sparse of command.deletedCells) {
      sheet.cells.set(createCellKey(sparse.address), createRecordFromSparseCell(sparse));
    }
  }

  // Step 3: Restore local formula & sparkline sources at pre-shift addresses.
  if (command.formulaSources) {
    for (const entry of command.formulaSources) {
      if (
        setCellContent(sheet, entry.address, { kind: "formula", formula: { source: entry.source } })
      ) {
        changed = true;
      }
    }
  }
  if (command.sparklineSources) {
    for (const entry of command.sparklineSources) {
      if (setCellSparkline(sheet, entry.address, entry.sparkline)) {
        changed = true;
      }
    }
  }

  // Step 4: Restore tables, drawings, floatingImages.
  if (command.tables !== undefined) {
    const nextTables = command.tables.map(cloneSheetTable);
    if (JSON.stringify(sheet.tables ?? []) !== JSON.stringify(nextTables)) {
      sheet.tables = nextTables;
      changed = true;
    }
  }
  if (nextDrawings && JSON.stringify(sheet.drawings ?? []) !== JSON.stringify(nextDrawings)) {
    sheet.drawings = nextDrawings;
    changed = true;
  }
  if (imagesChanged && nextFloatingImages) {
    sheet.floatingImages = nextFloatingImages;
    changed = true;
  }

  // Step 5: Restore cross-sheet formula sources, calc columns, defined names, pivots, external drawings.
  if (command.workbookFormulaSources?.length) {
    const before = command.workbookFormulaSources.some((entry) => {
      const current = workbook.sheets
        .get(entry.sheetId)
        ?.cells.get(createCellKey(entry.address))?.content;
      return current?.kind === "formula" && current.formula.source !== entry.source;
    });
    if (before) {
      restoreFormulaSources(workbook, command.workbookFormulaSources);
      changed = true;
    }
  }
  if (command.conditionalFormatFormulaSources?.length) {
    const beforeCf = getConditionalFormatFormulaSources(workbook);
    restoreConditionalFormatFormulaSources(workbook, command.conditionalFormatFormulaSources);
    if (JSON.stringify(beforeCf) !== JSON.stringify(getConditionalFormatFormulaSources(workbook))) {
      changed = true;
    }
  }
  if (command.tableCalculatedColumnFormulaSources?.length) {
    if (
      restoreTableCalculatedColumnFormulaSources(
        workbook,
        command.tableCalculatedColumnFormulaSources,
      )
    ) {
      changed = true;
    }
  }
  if (command.definedNames !== undefined) {
    if (JSON.stringify(cloneDefinedNames(workbook)) !== JSON.stringify(command.definedNames)) {
      workbook.definedNames.clear();
      for (const definition of command.definedNames) {
        workbook.definedNames.set(definition.id, clone(definition));
      }
      changed = true;
    }
  } else if (command.definedNameRestores?.length) {
    const sorted = [...command.definedNameRestores].sort((a, b) => a.position - b.position);
    const restoreIds = new Set(sorted.map((entry) => entry.definition.id));
    const remaining = cloneDefinedNames(workbook).filter((entry) => !restoreIds.has(entry.id));
    const rebuilt: DefinedName[] = [];
    let remIdx = 0;
    let restoreIdx = 0;
    while (remIdx < remaining.length || restoreIdx < sorted.length) {
      const nextRestore = sorted[restoreIdx];
      if (nextRestore && rebuilt.length >= nextRestore.position) {
        rebuilt.push(clone(nextRestore.definition));
        restoreIdx++;
      } else if (remIdx < remaining.length) {
        rebuilt.push(remaining[remIdx++]!);
      } else if (nextRestore) {
        rebuilt.push(clone(nextRestore.definition));
        restoreIdx++;
      }
    }
    if (JSON.stringify(cloneDefinedNames(workbook)) !== JSON.stringify(rebuilt)) {
      workbook.definedNames.clear();
      for (const definition of rebuilt) workbook.definedNames.set(definition.id, definition);
      changed = true;
    }
  }
  if (command.pivotTables?.length) {
    if (restorePivotTables(workbook, command.pivotTables)) changed = true;
  }
  if (commitExternalDrawingCollections(workbook, externalDrawings)) {
    changed = true;
  }

  return changed ? original : null;
}

export function applyRestoreCellShiftCommand(
  workbook: Workbook,
  command: RestoreCellShiftCommand,
): CellShiftCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const original =
    command.operation === "insert"
      ? createInsertCellsCommand(
          command.sheetId,
          command.range,
          command.direction as InsertCellsCommand["direction"],
        )
      : createDeleteCellsCommand(
          command.sheetId,
          command.range,
          command.direction as DeleteCellsCommand["direction"],
        );
  validate(original);
  const formulaChanged = command.workbookFormulaSources.some((formula) => {
    const current = workbook.sheets
      .get(formula.sheetId)
      ?.cells.get(createCellKey(formula.address))?.content;
    return current?.kind === "formula" && current.formula.source !== formula.source;
  });
  const namesChanged =
    JSON.stringify(cloneDefinedNames(workbook)) !== JSON.stringify(command.definedNames);
  const externalDrawings = prepareExternalDrawingCollections(
    workbook,
    sheet.id,
    readExternalDrawingCollections(command),
    {
      direction: "restore",
      mapCell: createMap(validate(original), original.direction),
      mapRange: (source) =>
        transformFormulaRange(
          source,
          createMap(validate(original), original.direction),
          validate(original),
          original.direction,
        ),
    },
  );
  preflightTextReferenceSparseState(sheet, command.state);
  const changed = validateCommandPayload("state", command.state, () =>
    replaceSheetSparseState(sheet, command.state),
  );
  for (const formula of command.workbookFormulaSources) {
    const target = workbook.sheets.get(formula.sheetId);
    const cell = target?.cells.get(createCellKey(formula.address));
    if (target && cell?.content?.kind === "formula")
      target.cells.set(createCellKey(formula.address), {
        ...cell,
        content: { kind: "formula", formula: { source: formula.source } },
      });
  }
  workbook.definedNames.clear();
  for (const definition of command.definedNames)
    workbook.definedNames.set(definition.id, definition);
  const pivotsChanged = restorePivotTables(workbook, command.pivotTables);
  const templatesChanged = restoreTableCalculatedColumnFormulaSources(
    workbook,
    command.tableCalculatedColumnFormulaSources ?? [],
  );
  const externalChanged = commitExternalDrawingCollections(workbook, externalDrawings);
  return changed ||
    formulaChanged ||
    namesChanged ||
    pivotsChanged ||
    templatesChanged ||
    externalChanged
    ? original
    : null;
}
