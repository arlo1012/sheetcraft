import { collectFormulaRanges, transformFormulaForAxisMove } from "../formula/references.js";
import {
  getConditionalFormatFormulaSources,
  rewriteConditionalFormatQualifiedReferencesForSheet,
  rewriteQualifiedFormulaSource,
} from "../formula/workbook-references.js";
import { clonePictureFrame } from "../picture-frame.js";
import { isPictureGroup, clonePictureGroup } from "../picture-group.js";
import { isFramedPictureObject } from "../picture-object.js";
import {
  capturePivotTables,
  restorePivotTables,
  transformPivotReferences,
} from "../pivot-tables.js";
import { mapSparklineRanges } from "../sparklines.js";
import { assertExternalCalculatedColumnReferencesCanMove } from "../table-calculated-column-references.js";
import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  createSheetSparseState,
  getSheetMetadata,
  replaceSheetSparseState,
  type Sheet,
  type SheetDimensionAxis,
  type SheetSparseCell,
  type SheetSparseState,
  type Workbook,
} from "../workbook.js";
import { createRestoreSheetStateCommand } from "./axis-insert-delete.js";
import type { MoveSheetAxisCommand, RestoreFullSheetStateCommand } from "./contracts.js";
import { getSheetOrThrow, invalidCommandPayload } from "./helpers.js";
import {
  assertConditionalFormatReferencesCanTransform,
  assertNoAdvancedCriteriaReferencesSheet,
  assertSheetAxisRange,
  transformAxisIndexForMove,
  transformRangeForAxisMove,
  transformSheetMetadataForAxisMove,
} from "./metadata-transforms.js";
import {
  commitExternalDrawingCollections,
  mapLocalTextReferences,
  planExternalTextReferenceChanges,
  preflightTextReferenceSparseState,
} from "./text-references.js";

export function createMoveSheetAxisCommand(
  sheetId: string,
  axis: SheetDimensionAxis,
  index: number,
  count: number,
  toIndex: number,
  mode: MoveSheetAxisCommand["mode"] = "insert",
): MoveSheetAxisCommand {
  return { type: "moveSheetAxis", sheetId, axis, index, count, toIndex, mode };
}

function assertSheetAxisMove(command: MoveSheetAxisCommand): number {
  const maximum = assertSheetAxisRange(command.axis, command.index, command.count);
  if (
    !Number.isInteger(command.toIndex) ||
    command.toIndex < 0 ||
    command.toIndex > maximum - command.count
  ) {
    throw invalidCommandPayload(
      "toIndex",
      command.toIndex,
      `Moved ${command.axis}s must remain inside the sheet.`,
    );
  }
  if (command.mode !== undefined && command.mode !== "insert" && command.mode !== "overwrite") {
    throw invalidCommandPayload("mode", command.mode);
  }
  if (command.mode === "overwrite") {
    throw invalidCommandPayload(
      "mode",
      command.mode,
      "Overwriting rows or columns during a move is not supported yet.",
    );
  }
  return maximum;
}

function assertFormulaRangesCanMove(
  sheet: Sheet,
  axis: SheetDimensionAxis,
  index: number,
  count: number,
  toIndex: number,
): void {
  for (const cell of sheet.cells.values()) {
    if (cell.content?.kind !== "formula") continue;
    for (const range of collectFormulaRanges(cell.content.formula.source)) {
      if (
        !transformRangeForAxisMove(
          { start: range.start, end: range.end },
          axis,
          index,
          count,
          toIndex,
        )
      ) {
        throw invalidCommandPayload(
          "axis",
          axis,
          "Moving this row or column band would split a formula range.",
        );
      }
    }
  }
}

/** Reorders whole rows or columns while retaining every sparse sheet resource. */
export function applyMoveSheetAxisCommand(
  workbook: Workbook,
  command: MoveSheetAxisCommand,
): RestoreFullSheetStateCommand | null {
  assertSheetAxisMove(command);
  assertNoAdvancedCriteriaReferencesSheet(workbook, command.sheetId);
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  assertConditionalFormatReferencesCanTransform(workbook, command.sheetId, command.axis);
  assertExternalCalculatedColumnReferencesCanMove(workbook, command.sheetId);
  if (command.index === command.toIndex) return null;

  // Validate every non-cell resource before changing the sheet, so an unsupported
  // merge, filter, or formula range leaves the workbook untouched.
  const metadata = transformSheetMetadataForAxisMove(
    getSheetMetadata(sheet),
    command.axis,
    command.index,
    command.count,
    command.toIndex,
    sheet.name,
  );
  assertFormulaRangesCanMove(sheet, command.axis, command.index, command.count, command.toIndex);
  const previousState = createSheetSparseState(sheet);
  const pivotTables = capturePivotTables(workbook);
  const conditionalFormatFormulaSources = getConditionalFormatFormulaSources(
    workbook,
    command.sheetId,
  );
  const maximum = command.axis === "row" ? MAX_SHEET_ROWS : MAX_SHEET_COLUMNS;
  const mapIndex = (value: number) =>
    transformAxisIndexForMove(value, command.index, command.count, command.toIndex);
  const mapAddress = (address: SheetSparseCell["address"]): SheetSparseCell["address"] =>
    command.axis === "row"
      ? { row: mapIndex(address.row), column: address.column }
      : { row: address.row, column: mapIndex(address.column) };
  const nextPivots = transformPivotReferences(pivotTables, sheet.id, mapAddress, (range) =>
    transformRangeForAxisMove(range, command.axis, command.index, command.count, command.toIndex),
  );
  const state: SheetSparseState = {
    cells: previousState.cells.map((cell) => {
      const content = cell.content;
      return {
        ...cell,
        address: mapAddress(cell.address),
        ...(cell.sparkline
          ? {
              sparkline: mapSparklineRanges(
                cell.sparkline,
                (range) =>
                  transformRangeForAxisMove(
                    range,
                    command.axis,
                    command.index,
                    command.count,
                    command.toIndex,
                  ),
                sheet.id,
              ),
            }
          : {}),
        ...(content?.kind === "formula"
          ? {
              content: {
                kind: "formula" as const,
                formula: {
                  source: rewriteQualifiedFormulaSource(
                    transformFormulaForAxisMove(content.formula.source, {
                      axis: command.axis,
                      index: command.index,
                      count: command.count,
                      toIndex: command.toIndex,
                    }),
                    sheet.name,
                    mapAddress,
                  ),
                },
              },
            }
          : {}),
      };
    }),
    rowHeights: previousState.rowHeights.map((dimension) => ({
      ...dimension,
      ...(command.axis === "row" ? { index: mapIndex(dimension.index) } : {}),
    })),
    columnWidths: previousState.columnWidths.map((dimension) => ({
      ...dimension,
      ...(command.axis === "column" ? { index: mapIndex(dimension.index) } : {}),
    })),
    hiddenRows: previousState.hiddenRows?.map((index) =>
      command.axis === "row" ? mapIndex(index) : index,
    ),
    hiddenColumns: previousState.hiddenColumns?.map((index) =>
      command.axis === "column" ? mapIndex(index) : index,
    ),
    defaultRowHeight: previousState.defaultRowHeight,
    defaultColumnWidth: previousState.defaultColumnWidth,
    freezePanes: metadata.freezePanes,
    filter: metadata.filter,
    mergedCells: metadata.mergedCells,
    dataValidations: metadata.dataValidations,
    outlineGroups: metadata.outlineGroups,
    subtotalMetadata: metadata.subtotalMetadata,
    duplicateRules: metadata.duplicateRules,
    conditionalFormats: metadata.conditionalFormats,
    tables: metadata.tables,
    pageSetup: metadata.pageSetup,
    pageDecoration: metadata.pageDecoration,
    drawings: metadata.drawings,
    pivotTables: metadata.pivotTables,
    protection: metadata.protection,
    floatingImages: previousState.floatingImages.map((image) => {
      if (isPictureGroup(image)) {
        const group = clonePictureGroup(image);
        const anchor = group.frame.anchor;
        if (anchor.mode === "fixed") return group;
        if (anchor.mode === "move-and-size")
          throw invalidCommandPayload(
            "image.frame.anchor",
            anchor,
            "Axis reordering of stretch-anchored groups is not yet supported.",
          );
        const point = anchor.origin[command.axis];
        if (point.index < maximum && !(point.index === 0 && point.offset < 0))
          point.index = mapIndex(point.index);
        return group;
      }
      if (isFramedPictureObject(image)) {
        const frame = clonePictureFrame(image.frame);
        if (frame.anchor.mode === "fixed") return { ...image, frame };
        if (frame.anchor.mode === "move-and-size")
          throw invalidCommandPayload(
            "image.frame.anchor",
            frame.anchor,
            "Axis reordering of stretch-anchored pictures is not yet supported.",
          );
        const point = frame.anchor.origin[command.axis];
        if (point.index < maximum && !(point.index === 0 && point.offset < 0))
          point.index = mapIndex(point.index);
        return { ...image, frame };
      }
      return { ...image, anchor: mapAddress(image.anchor) };
    }),
  };
  state.drawings = mapLocalTextReferences(state.drawings, sheet.id, mapAddress);
  const externalDrawings = planExternalTextReferenceChanges(
    workbook,
    sheet.id,
    mapAddress,
    undefined,
    (range) =>
      transformRangeForAxisMove(range, command.axis, command.index, command.count, command.toIndex),
  );
  preflightTextReferenceSparseState(sheet, state);
  const stateChanged = replaceSheetSparseState(sheet, state);
  const externalChanged = commitExternalDrawingCollections(workbook, externalDrawings);
  const pivotsChanged = restorePivotTables(workbook, nextPivots);
  if (!stateChanged && !pivotsChanged && !externalChanged) return null;
  rewriteConditionalFormatQualifiedReferencesForSheet(workbook, command.sheetId, (address) =>
    command.axis === "row"
      ? { row: mapIndex(address.row), column: address.column }
      : { row: address.row, column: mapIndex(address.column) },
  );
  return {
    ...createRestoreSheetStateCommand(command.sheetId, previousState),
    ...(externalDrawings.previous.length
      ? {
          textReferenceTransform: {
            sheetId: sheet.id,
            direction: "restore" as const,
            operation: {
              type: "moveSheetAxis" as const,
              axis: command.axis,
              index: command.index,
              count: command.count,
              toIndex: command.toIndex,
            },
          },
        }
      : {}),
    ...(externalDrawings.previous.length
      ? { externalDrawingCollections: externalDrawings.previous }
      : {}),
    pivotTables,
    ...(conditionalFormatFormulaSources.length ? { conditionalFormatFormulaSources } : {}),
  };
}
