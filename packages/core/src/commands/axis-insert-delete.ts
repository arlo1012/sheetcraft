import { conditionalFormatFormulaSources } from "../conditional-formatting.js";
import { transformFormulaForAxis, transformFormulaForRowMapper } from "../formula/references.js";
import {
  getConditionalFormatFormulaSources,
  restoreConditionalFormatFormulaSources,
  rewriteConditionalFormatQualifiedReferencesForSheet,
  rewriteQualifiedFormulaSource,
  rewriteQualifiedReferencesForSheet,
} from "../formula/workbook-references.js";
import { createPictureSheetMetrics } from "../picture-axis-metrics.js";
import {
  transformPictureFrameAxis,
  transformPictureAnchorAxis,
} from "../picture-frame-axis-edit.js";
import { isPictureGroup } from "../picture-group.js";
import { isFramedPictureObject } from "../picture-object.js";
import { assertPictureObjectsForSheet } from "../picture-object-sheet.js";
import {
  capturePivotTables,
  normalizePivotTables,
  restorePivotTables,
  transformPivotReferences,
} from "../pivot-tables.js";
import { assertShapeObjectsWithConnectorsForSheet } from "../shape-connector-layout.js";
import { normalizeSheetDrawings } from "../sheet-drawings.js";
import { cloneCellSparkline, mapSparklineRanges } from "../sparklines.js";
import { cloneCellStyle } from "../style.js";
import {
  assertExternalCalculatedColumnReferencesCanTransform,
  getTableCalculatedColumnFormulaSources,
  restoreTableCalculatedColumnFormulaSources,
  rewriteTableCalculatedColumnSheetReferences,
} from "../table-calculated-column-references.js";
import {
  assertCalculatedColumnChanges,
  createCalculatedColumnNewMemberChanges,
  createCalculatedColumnPlanningWorkbook,
} from "../table-calculated-columns.js";
import {
  areFloatingImageCollectionsEqual,
  cloneCellContent,
  cloneCellHyperlink,
  cloneCellNamedStyleBinding,
  cloneCellNote,
  cloneCellThreadedComments,
  cloneFloatingImage,
  createCellKey,
  createSheetCellsMap,
  createSheetSparseState,
  getCellSparkline,
  getSheetMetadata,
  getTableDataRows,
  MAX_SHEET_ROWS,
  replaceSheetSparseState,
  setCellContent,
  setCellSparkline,
  setSheetMetadata,
  type CellAddress,
  type CellRange,
  type FloatingImage,
  type Sheet,
  type SheetDimensionAxis,
  type SheetSparseCell,
  type SheetSparseState,
  type Workbook,
} from "../workbook.js";
import type {
  DeleteSheetAxisCommand,
  InsertSheetAxisCommand,
  RestoreFullSheetStateCommand,
  RestoreSheetAxisSliceCommand,
  RestoreSheetStateCommand,
  SheetAxisSparseSlice,
} from "./contracts.js";
import {
  assertCellAddress,
  cloneSparseState,
  getSheetOrThrow,
  invalidCommandPayload,
  parseCellKey,
  validateCommandPayload,
} from "./helpers.js";
import { createSetSheetFloatingImagesCommand } from "./images.js";
import {
  assertConditionalFormatReferencesCanTransform,
  assertNoAdvancedCriteriaReferencesSheet,
  assertSheetAxisRange,
  cloneSheetMetadata,
  collapseBatchRowInsertRuns,
  createBatchRowInsertMapper,
  transformAxisIndex,
  transformRangeForAxis,
  transformRangeForAxisMove,
  transformSheetMetadataForAxis,
  transformSheetMetadataForBatchRowInsert,
} from "./metadata-transforms.js";
import { assertPivotResultsAreWritable } from "./pivot-result-guard.js";
import {
  commitExternalDrawingCollections,
  mapLocalTextReferences,
  planExternalTextReferenceChanges,
  preflightTextReferenceSparseState,
  prepareExternalDrawingCollections,
  readExternalDrawingCollections,
  readTextReferenceTransform,
} from "./text-references.js";

export function createInsertSheetAxisCommand(
  sheetId: string,
  axis: SheetDimensionAxis,
  index: number,
  count = 1,
): InsertSheetAxisCommand {
  return { type: "insertSheetAxis", sheetId, axis, index, count };
}

export function createDeleteSheetAxisCommand(
  sheetId: string,
  axis: SheetDimensionAxis,
  index: number,
  count = 1,
): DeleteSheetAxisCommand {
  return { type: "deleteSheetAxis", sheetId, axis, index, count };
}

export function createRestoreSheetStateCommand(
  sheetId: string,
  state: SheetSparseState,
): RestoreFullSheetStateCommand {
  return { type: "restoreSheetState", sheetId, state: cloneSparseState(state) };
}

function getAxisIndex(address: SheetSparseCell["address"], axis: SheetDimensionAxis): number {
  return axis === "row" ? address.row : address.column;
}

function setAxisIndex(
  address: SheetSparseCell["address"],
  axis: SheetDimensionAxis,
  index: number,
): SheetSparseCell["address"] {
  return axis === "row"
    ? { row: index, column: address.column }
    : { row: address.row, column: index };
}

function cloneAxisSlice(slice: SheetAxisSparseSlice): SheetAxisSparseSlice {
  const externalDrawingCollections = readExternalDrawingCollections(slice);
  return {
    ...(externalDrawingCollections ? { externalDrawingCollections } : {}),
    ...(slice.tableCalculatedColumnFormulaSources
      ? {
          tableCalculatedColumnFormulaSources: slice.tableCalculatedColumnFormulaSources.map(
            (entry) => ({ ...entry }),
          ),
        }
      : {}),
    ...(slice.pivotTables
      ? {
          pivotTables: slice.pivotTables.map((entry) => ({
            sheetId: entry.sheetId,
            tables: normalizePivotTables(entry.tables),
          })),
        }
      : {}),
    cells: slice.cells.map((cell) => ({
      address: { ...cell.address },
      ...(cell.content === undefined ? {} : { content: cloneCellContent(cell.content) }),
      ...(cell.style ? { style: cloneCellStyle(cell.style) } : {}),
      ...(cell.namedStyle ? { namedStyle: cloneCellNamedStyleBinding(cell.namedStyle) } : {}),
      ...(cell.hyperlink ? { hyperlink: cloneCellHyperlink(cell.hyperlink) } : {}),
      ...(cell.note ? { note: cloneCellNote(cell.note) } : {}),
      ...(cell.threadedComments
        ? { threadedComments: cloneCellThreadedComments(cell.threadedComments) }
        : {}),
      ...(cell.sparkline ? { sparkline: cloneCellSparkline(cell.sparkline) } : {}),
    })),
    dimensions: slice.dimensions.map((dimension) => ({ ...dimension })),
    ...(slice.axisStyles?.length
      ? {
          axisStyles: slice.axisStyles.map((entry) => ({
            index: entry.index,
            style: cloneCellStyle(entry.style)!,
          })),
        }
      : {}),
    ...(slice.hiddenIndexes ? { hiddenIndexes: [...slice.hiddenIndexes] } : {}),
    floatingImages: slice.floatingImages.map(({ image, index }) => ({
      image: cloneFloatingImage(image),
      index,
    })),
    ...(slice.floatingImageState === undefined
      ? {}
      : { floatingImageState: slice.floatingImageState.map(cloneFloatingImage) }),
    ...(slice.sparklineSources
      ? {
          sparklineSources: slice.sparklineSources.map((entry) => ({
            address: { ...entry.address },
            sparkline: cloneCellSparkline(entry.sparkline)!,
          })),
        }
      : {}),
    ...(slice.formulaSources
      ? {
          formulaSources: slice.formulaSources.map((formula) => ({
            address: { ...formula.address },
            source: formula.source,
          })),
        }
      : {}),
    ...(slice.workbookFormulaSources
      ? {
          workbookFormulaSources: slice.workbookFormulaSources.map((formula) => ({
            sheetId: formula.sheetId,
            address: { ...formula.address },
            source: formula.source,
          })),
        }
      : {}),
    ...(slice.conditionalFormatFormulaSources
      ? {
          conditionalFormatFormulaSources: slice.conditionalFormatFormulaSources.map((formula) => ({
            sheetId: formula.sheetId,
            ruleId: formula.ruleId,
            ...(formula.formulaIndex === undefined ? {} : { formulaIndex: formula.formulaIndex }),
            source: formula.source,
          })),
        }
      : {}),
    ...(slice.definedNames
      ? {
          definedNames: slice.definedNames.map((definition) => ({
            ...definition,
            reference: {
              sheetId: definition.reference.sheetId,
              start: { ...definition.reference.start },
              end: { ...definition.reference.end },
            },
          })),
        }
      : {}),
    metadata: cloneSheetMetadata(slice.metadata),
  };
}

function createRestoreSheetAxisSliceCommand(
  sheetId: string,
  axis: SheetDimensionAxis,
  index: number,
  count: number,
  operation: RestoreSheetAxisSliceCommand["operation"],
  slice: SheetAxisSparseSlice,
): RestoreSheetAxisSliceCommand {
  return {
    type: "restoreSheetState",
    sheetId,
    axis,
    index,
    count,
    operation,
    slice: cloneAxisSlice(slice),
  };
}

function compareAxisEntries(
  left: { index: number },
  right: { index: number },
  operation: "insert" | "delete",
): number {
  return operation === "insert" ? right.index - left.index : left.index - right.index;
}

/** Plans only sparse worksheet metrics, without changing any live resource. */
function createAxisEditMetricSheet(
  sheet: Sheet,
  axis: SheetDimensionAxis,
  index: number,
  count: number,
  maximum: number,
  operation: "insert" | "delete",
  restoredSlice?: SheetAxisSparseSlice,
): Sheet {
  const dimensions = new Map(
    [...(axis === "row" ? sheet.rowHeights : sheet.columnWidths)].flatMap(([source, size]) => {
      const target = transformAxisIndex(source, index, count, maximum, operation);
      return target === null ? [] : [[target, size] as const];
    }),
  );
  const hidden = new Set(
    [...(axis === "row" ? (sheet.hiddenRows ?? []) : (sheet.hiddenColumns ?? []))].flatMap(
      (source) => {
        const target = transformAxisIndex(source, index, count, maximum, operation);
        return target === null ? [] : [target];
      },
    ),
  );
  for (const entry of restoredSlice?.dimensions ?? []) dimensions.set(entry.index, entry.size);
  for (const restoredIndex of restoredSlice?.hiddenIndexes ?? []) hidden.add(restoredIndex);
  return {
    ...sheet,
    ...(axis === "row"
      ? { rowHeights: dimensions, hiddenRows: hidden }
      : { columnWidths: dimensions, hiddenColumns: hidden }),
  };
}

function transformSheetAxis(
  sheet: Sheet,
  axis: SheetDimensionAxis,
  index: number,
  count: number,
  maximum: number,
  operation: "insert" | "delete",
  transformPictures = true,
): boolean {
  const nextPictureSheet = createAxisEditMetricSheet(sheet, axis, index, count, maximum, operation);
  const nextMetrics = createPictureSheetMetrics(nextPictureSheet);
  const plannedPictures: FloatingImage[] = transformPictures
    ? sheet.floatingImages.flatMap<FloatingImage>((image) => {
        if (isPictureGroup(image)) {
          const anchor = transformPictureAnchorAxis(
            image.frame.anchor,
            { axis, operation, index, count },
            nextMetrics,
          );
          return anchor ? [{ ...image, frame: { ...image.frame, anchor } }] : [];
        }
        if (isFramedPictureObject(image)) {
          const frame = transformPictureFrameAxis(
            image.frame,
            { axis, operation, index, count },
            nextMetrics,
          );
          return frame ? [{ ...image, frame }] : [];
        }
        const source = image.anchor[axis];
        const target = transformAxisIndex(source, index, count, maximum, operation);
        return target === null
          ? []
          : [target === source ? image : { ...image, anchor: { ...image.anchor, [axis]: target } }];
      })
    : sheet.floatingImages;
  if (transformPictures) assertPictureObjectsForSheet(plannedPictures, nextPictureSheet);
  const cells = [...sheet.cells].flatMap(([key, cell]) => {
    const address = parseCellKey(key);
    const sourceIndex = getAxisIndex(address, axis);
    return sourceIndex >= index ? [{ key, cell, address, index: sourceIndex }] : [];
  });
  const dimensions = axis === "row" ? sheet.rowHeights : sheet.columnWidths;
  const axisStyles = axis === "row" ? sheet.rowStyles : sheet.columnStyles;
  const hiddenIndexes = axis === "row" ? sheet.hiddenRows : sheet.hiddenColumns;
  const dimensionEntries = [...dimensions].flatMap(([dimensionIndex, size]) =>
    dimensionIndex >= index ? [{ index: dimensionIndex, size }] : [],
  );
  const styleEntries = [...(axisStyles ?? [])].flatMap(([styleIndex, style]) =>
    styleIndex >= index ? [{ index: styleIndex, style }] : [],
  );
  const hiddenEntries = [...(hiddenIndexes ?? [])].filter((hiddenIndex) => hiddenIndex >= index);

  let changed =
    transformPictures && !areFloatingImageCollectionsEqual(sheet.floatingImages, plannedPictures);

  if (operation === "delete") {
    for (const entry of cells) {
      if (entry.index < index + count) {
        sheet.cells.delete(entry.key);
        changed = true;
      }
    }
    for (const entry of dimensionEntries) {
      if (entry.index < index + count) {
        dimensions.delete(entry.index);
        changed = true;
      }
    }
    for (const entry of styleEntries) {
      if (entry.index < index + count) {
        axisStyles?.delete(entry.index);
        changed = true;
      }
    }
    for (const hiddenIndex of hiddenEntries) {
      if (hiddenIndex < index + count) {
        hiddenIndexes?.delete(hiddenIndex);
        changed = true;
      }
    }
  }

  cells.sort((left, right) => compareAxisEntries(left, right, operation));
  for (const entry of cells) {
    const targetIndex = transformAxisIndex(entry.index, index, count, maximum, operation);
    if (targetIndex === null) {
      sheet.cells.delete(entry.key);
      changed = true;
      continue;
    }
    const targetAddress = setAxisIndex(entry.address, axis, targetIndex);
    const targetKey = createCellKey(targetAddress);
    if (targetKey !== entry.key) {
      sheet.cells.set(targetKey, entry.cell);
      sheet.cells.delete(entry.key);
      changed = true;
    }
  }

  dimensionEntries.sort((left, right) => compareAxisEntries(left, right, operation));
  for (const entry of dimensionEntries) {
    const targetIndex = transformAxisIndex(entry.index, index, count, maximum, operation);
    if (targetIndex === null) {
      dimensions.delete(entry.index);
      changed = true;
      continue;
    }
    if (targetIndex !== entry.index) {
      dimensions.set(targetIndex, entry.size);
      dimensions.delete(entry.index);
      changed = true;
    }
  }
  styleEntries.sort((left, right) => compareAxisEntries(left, right, operation));
  for (const entry of styleEntries) {
    const targetIndex = transformAxisIndex(entry.index, index, count, maximum, operation);
    if (targetIndex === null) {
      axisStyles?.delete(entry.index);
      changed = true;
      continue;
    }
    if (targetIndex !== entry.index) {
      axisStyles?.set(targetIndex, entry.style);
      axisStyles?.delete(entry.index);
      changed = true;
    }
  }
  if (axisStyles && axisStyles.size === 0) {
    if (axis === "row") delete sheet.rowStyles;
    else delete sheet.columnStyles;
  }
  hiddenEntries.sort((left, right) => (operation === "insert" ? right - left : left - right));
  for (const hiddenIndex of hiddenEntries) {
    const targetIndex = transformAxisIndex(hiddenIndex, index, count, maximum, operation);
    if (targetIndex === null) {
      hiddenIndexes?.delete(hiddenIndex);
      changed = true;
      continue;
    }
    if (targetIndex !== hiddenIndex) {
      hiddenIndexes?.add(targetIndex);
      hiddenIndexes?.delete(hiddenIndex);
      changed = true;
    }
  }
  for (const [key, originalCell] of sheet.cells) {
    let cell = originalCell;
    if (cell.sparkline) {
      const sparkline = mapSparklineRanges(
        cell.sparkline,
        (range) => transformRangeForAxis(range, axis, index, count, maximum, operation),
        sheet.id,
      );
      if (JSON.stringify(sparkline) !== JSON.stringify(cell.sparkline)) {
        cell = { ...cell, sparkline };
        sheet.cells.set(key, cell);
        changed = true;
      }
    }
    if (cell.content?.kind !== "formula") continue;
    const source = transformFormulaForAxis(cell.content.formula.source, {
      axis,
      operation,
      index,
      count,
    });
    if (source === cell.content.formula.source) continue;
    sheet.cells.set(key, {
      ...cell,
      content: { kind: "formula", formula: { source } },
    });
    changed = true;
  }
  if (transformPictures) sheet.floatingImages = plannedPictures;
  return changed;
}

function captureSheetAxisSlice(
  sheet: Sheet,
  axis: SheetDimensionAxis,
  start: number,
  end: number,
): SheetAxisSparseSlice {
  const cells = [...sheet.cells].flatMap(([key, cell]) => {
    const address = parseCellKey(key);
    return getAxisIndex(address, axis) >= start && getAxisIndex(address, axis) < end
      ? [
          {
            address,
            ...(cell.content === undefined ? {} : { content: cloneCellContent(cell.content) }),
            ...(cell.style ? { style: cloneCellStyle(cell.style) } : {}),
            ...(cell.styleReset ? { styleReset: true as const } : {}),
            ...(cell.namedStyle ? { namedStyle: cloneCellNamedStyleBinding(cell.namedStyle) } : {}),
            ...(cell.hyperlink ? { hyperlink: cloneCellHyperlink(cell.hyperlink) } : {}),
            ...(cell.note ? { note: cloneCellNote(cell.note) } : {}),
            ...(cell.threadedComments
              ? { threadedComments: cloneCellThreadedComments(cell.threadedComments) }
              : {}),
            ...(cell.sparkline ? { sparkline: cloneCellSparkline(cell.sparkline) } : {}),
          },
        ]
      : [];
  });
  const dimensions = axis === "row" ? sheet.rowHeights : sheet.columnWidths;
  const axisStyles = axis === "row" ? sheet.rowStyles : sheet.columnStyles;
  const hiddenIndexes = axis === "row" ? sheet.hiddenRows : sheet.hiddenColumns;
  const capturedDimensions = [...dimensions].flatMap(([dimensionIndex, size]) =>
    dimensionIndex >= start && dimensionIndex < end ? [{ index: dimensionIndex, size }] : [],
  );
  const capturedAxisStyles = [...(axisStyles ?? [])].flatMap(([styleIndex, style]) =>
    styleIndex >= start && styleIndex < end
      ? [{ index: styleIndex, style: cloneCellStyle(style)! }]
      : [],
  );
  const capturedHiddenIndexes = [...(hiddenIndexes ?? [])].filter(
    (hiddenIndex) => hiddenIndex >= start && hiddenIndex < end,
  );
  cells.sort(
    (left, right) =>
      getAxisIndex(left.address, axis) - getAxisIndex(right.address, axis) ||
      (axis === "row"
        ? left.address.column - right.address.column
        : left.address.row - right.address.row),
  );
  capturedDimensions.sort((left, right) => left.index - right.index);
  capturedAxisStyles.sort((left, right) => left.index - right.index);
  const formulaSources = [...sheet.cells].flatMap(([key, cell]) => {
    if (cell.content?.kind !== "formula") return [];
    return [{ address: parseCellKey(key), source: cell.content.formula.source }];
  });
  const floatingImages = sheet.floatingImages.flatMap((image, imageIndex) => {
    if (isFramedPictureObject(image) || isPictureGroup(image)) return [];
    const axisIndex = axis === "row" ? image.anchor.row : image.anchor.column;
    return axisIndex >= start && axisIndex < end
      ? [{ image: cloneFloatingImage(image), index: imageIndex }]
      : [];
  });
  formulaSources.sort(
    (left, right) =>
      left.address.row - right.address.row || left.address.column - right.address.column,
  );
  return {
    cells,
    dimensions: capturedDimensions,
    ...(capturedAxisStyles.length ? { axisStyles: capturedAxisStyles } : {}),
    hiddenIndexes: capturedHiddenIndexes,
    floatingImages,
    floatingImageState: sheet.floatingImages.map(cloneFloatingImage),
    formulaSources,
    sparklineSources: [...sheet.cells].flatMap(([key, cell]) =>
      cell.sparkline
        ? [{ address: parseCellKey(key), sparkline: cloneCellSparkline(cell.sparkline)! }]
        : [],
    ),
    metadata: getSheetMetadata(sheet),
  };
}

function restoreSheetAxisSlice(
  sheet: Sheet,
  axis: SheetDimensionAxis,
  slice: SheetAxisSparseSlice,
): boolean {
  let changed = false;
  for (const cell of slice.cells) {
    const key = createCellKey(cell.address);
    const current = sheet.cells.get(key);
    if (
      JSON.stringify(current?.content) === JSON.stringify(cell.content) &&
      JSON.stringify(current?.style) === JSON.stringify(cell.style) &&
      Boolean(current?.styleReset) === Boolean(cell.styleReset) &&
      JSON.stringify(current?.namedStyle) === JSON.stringify(cell.namedStyle) &&
      JSON.stringify(current?.hyperlink) === JSON.stringify(cell.hyperlink) &&
      JSON.stringify(current?.note) === JSON.stringify(cell.note) &&
      JSON.stringify(current?.threadedComments) === JSON.stringify(cell.threadedComments) &&
      JSON.stringify(current?.sparkline) === JSON.stringify(cell.sparkline)
    ) {
      continue;
    }
    sheet.cells.set(key, {
      ...(cell.content === undefined ? {} : { content: cloneCellContent(cell.content) }),
      ...(cell.style ? { style: cloneCellStyle(cell.style) } : {}),
      ...(cell.styleReset ? { styleReset: true as const } : {}),
      ...(cell.namedStyle ? { namedStyle: cloneCellNamedStyleBinding(cell.namedStyle) } : {}),
      ...(cell.hyperlink ? { hyperlink: cloneCellHyperlink(cell.hyperlink) } : {}),
      ...(cell.note ? { note: cloneCellNote(cell.note) } : {}),
      ...(cell.threadedComments
        ? { threadedComments: cloneCellThreadedComments(cell.threadedComments) }
        : {}),
      ...(cell.sparkline ? { sparkline: cloneCellSparkline(cell.sparkline) } : {}),
    });
    changed = true;
  }
  const dimensions = axis === "row" ? sheet.rowHeights : sheet.columnWidths;
  const hiddenIndexes = axis === "row" ? sheet.hiddenRows : sheet.hiddenColumns;
  for (const dimension of slice.dimensions) {
    if (dimensions.get(dimension.index) === dimension.size) {
      continue;
    }
    dimensions.set(dimension.index, dimension.size);
    changed = true;
  }
  if (slice.axisStyles?.length) {
    const property = axis === "row" ? "rowStyles" : "columnStyles";
    const axisStyles = sheet[property] ?? (sheet[property] = new Map());
    for (const entry of slice.axisStyles) {
      if (JSON.stringify(axisStyles.get(entry.index)) === JSON.stringify(entry.style)) continue;
      axisStyles.set(entry.index, cloneCellStyle(entry.style)!);
      changed = true;
    }
  }
  for (const hiddenIndex of slice.hiddenIndexes ?? []) {
    if (hiddenIndexes?.has(hiddenIndex)) continue;
    hiddenIndexes?.add(hiddenIndex);
    changed = true;
  }
  if (slice.floatingImageState !== undefined) {
    const pictures = slice.floatingImageState.map(cloneFloatingImage);
    if (!areFloatingImageCollectionsEqual(sheet.floatingImages, pictures)) {
      sheet.floatingImages = pictures;
      changed = true;
    }
  } else {
    for (const { image, index } of slice.floatingImages) {
      if (sheet.floatingImages.some((current) => current.id === image.id)) continue;
      sheet.floatingImages.splice(
        Math.min(index, sheet.floatingImages.length),
        0,
        cloneFloatingImage(image),
      );
      changed = true;
    }
  }
  for (const entry of slice.sparklineSources ?? [])
    if (setCellSparkline(sheet, entry.address, entry.sparkline)) changed = true;
  for (const formula of slice.formulaSources ?? []) {
    const key = createCellKey(formula.address);
    const current = sheet.cells.get(key);
    if (
      !current ||
      current.content?.kind !== "formula" ||
      current.content.formula.source === formula.source
    )
      continue;
    sheet.cells.set(key, {
      ...current,
      content: { kind: "formula", formula: { source: formula.source } },
    });
    changed = true;
  }
  if (slice.metadata && setSheetMetadata(sheet, slice.metadata)) changed = true;
  return changed;
}

function isAxisSliceRestoreCommand(
  command: RestoreSheetStateCommand,
): command is RestoreSheetAxisSliceCommand {
  return "slice" in command;
}

function validateSheetAxisSlice(
  command: RestoreSheetAxisSliceCommand,
  maximum: number,
  sheet: Sheet,
): void {
  readExternalDrawingCollections(command.slice);
  if (!command.slice.metadata) {
    throw invalidCommandPayload("slice.metadata", command.slice.metadata);
  }
  if (command.operation !== "insert" && command.operation !== "delete") {
    throw invalidCommandPayload("operation", command.operation);
  }
  if (command.slice.floatingImageState !== undefined)
    createSetSheetFloatingImagesCommand(command.sheetId, command.slice.floatingImageState);
  const start = command.operation === "insert" ? maximum - command.count : command.index;
  const end = command.operation === "insert" ? maximum : command.index + command.count;
  for (const cell of command.slice.cells) {
    const axisIndex = getAxisIndex(cell.address, command.axis);
    if (axisIndex < start || axisIndex >= end) {
      throw invalidCommandPayload(
        "slice.cells",
        axisIndex,
        `Axis restore cell ${axisIndex} is outside the restored slice.`,
      );
    }
  }
  for (const dimension of command.slice.dimensions) {
    if (dimension.index < start || dimension.index >= end) {
      throw invalidCommandPayload(
        "slice.dimensions",
        dimension.index,
        `Axis restore dimension ${dimension.index} is outside the restored slice.`,
      );
    }
  }
  for (const hiddenIndex of command.slice.hiddenIndexes ?? []) {
    if (!Number.isInteger(hiddenIndex) || hiddenIndex < start || hiddenIndex >= end) {
      throw invalidCommandPayload("slice.hiddenIndexes", hiddenIndex);
    }
  }
  for (const entry of command.slice.floatingImages) {
    if (isFramedPictureObject(entry.image) || isPictureGroup(entry.image))
      throw invalidCommandPayload(
        "slice.floatingImages",
        entry,
        "Framed images must use the full inverse image state.",
      );
    if (!Number.isInteger(entry.index) || entry.index < 0) {
      throw invalidCommandPayload("slice.floatingImages", entry);
    }
    validateCommandPayload("slice.floatingImages", entry.image, () => {
      const validationSheet: Sheet = {
        id: "floating-image-validation",
        name: "Floating image validation",
        properties: { pinned: false, hidden: false, protected: false },
        cells: new Map(),
        rowHeights: new Map(),
        columnWidths: new Map(),
        freezePanes: { rows: 0, columns: 0 },
        filter: null,
        mergedCells: [],
        floatingImages: [entry.image],
      };
      createSheetSparseState(validationSheet);
    });
    const axisIndex = command.axis === "row" ? entry.image.anchor.row : entry.image.anchor.column;
    if (axisIndex < start || axisIndex >= end) {
      throw invalidCommandPayload("slice.floatingImages", entry);
    }
  }

  // Reuse the sparse-state validator without copying the target Sheet.
  const validationSheet: Sheet = {
    id: "axis-slice-validation",
    name: "Axis slice validation",
    properties: { pinned: false, hidden: false, protected: false },
    cells: new Map(),
    rowHeights: new Map(),
    columnWidths: new Map(),
    freezePanes: { rows: 0, columns: 0 },
    filter: null,
    mergedCells: [],
    floatingImages: [],
  };
  validateCommandPayload("slice", command.slice, () => {
    replaceSheetSparseState(validationSheet, {
      cells: command.slice.cells,
      defaultRowHeight: sheet.defaultRowHeight,
      defaultColumnWidth: sheet.defaultColumnWidth,
      rowHeights: command.axis === "row" ? command.slice.dimensions : [],
      columnWidths: command.axis === "column" ? command.slice.dimensions : [],
      freezePanes: command.slice.metadata.freezePanes,
      filter: command.slice.metadata.filter,
      mergedCells: command.slice.metadata.mergedCells,
      floatingImages: [],
    });
  });
  for (const formula of command.slice.formulaSources ?? []) {
    if (
      !formula ||
      !Number.isInteger(formula.address?.row) ||
      !Number.isInteger(formula.address?.column) ||
      typeof formula.source !== "string" ||
      !formula.source.startsWith("=")
    ) {
      throw invalidCommandPayload("slice.formulaSources", formula);
    }
    const expectedAddress = transformAxisIndex(
      getAxisIndex(formula.address, command.axis),
      command.index,
      command.count,
      maximum,
      command.operation,
    );
    if (expectedAddress === null) {
      const captured = command.slice.cells.find(
        (cell) =>
          cell.address.row === formula.address.row &&
          cell.address.column === formula.address.column &&
          cell.content?.kind === "formula" &&
          cell.content.formula.source === formula.source,
      );
      if (!captured) throw invalidCommandPayload("slice.formulaSources", formula);
      continue;
    }
    const currentAddress = setAxisIndex(formula.address, command.axis, expectedAddress);
    const current = sheet.cells.get(createCellKey(currentAddress))?.content;
    const expectedSource = rewriteQualifiedFormulaSource(
      transformFormulaForAxis(formula.source, {
        axis: command.axis,
        operation: command.operation,
        index: command.index,
        count: command.count,
      }),
      sheet.name,
      (address) => {
        const target = transformAxisIndex(
          address[command.axis],
          command.index,
          command.count,
          maximum,
          command.operation,
        );
        return target === null ? null : { ...address, [command.axis]: target };
      },
    );
    if (current?.kind !== "formula" || current.formula.source !== expectedSource) {
      throw invalidCommandPayload(
        "slice.formulaSources",
        formula,
        "Formula source restore is not associated with this structural inverse.",
      );
    }
  }
  for (const entry of command.slice.sparklineSources ?? []) {
    assertCellAddress(entry.address);
    const sparkline = cloneCellSparkline(entry.sparkline)!;
    const index = transformAxisIndex(
      getAxisIndex(entry.address, command.axis),
      command.index,
      command.count,
      maximum,
      command.operation,
    );
    if (index === null) continue;
    const current = getCellSparkline(sheet, setAxisIndex(entry.address, command.axis, index));
    const expected = mapSparklineRanges(
      sparkline,
      (range) =>
        transformRangeForAxis(
          range,
          command.axis,
          command.index,
          command.count,
          maximum,
          command.operation,
        ),
      sheet.id,
    );
    if (JSON.stringify(current) !== JSON.stringify(expected))
      throw invalidCommandPayload("slice.sparklineSources", entry);
  }
  const originalMetricSheet = createAxisEditMetricSheet(
    sheet,
    command.axis,
    command.index,
    command.count,
    maximum,
    command.operation === "insert" ? "delete" : "insert",
    command.slice,
  );
  const expectedMetadata = transformSheetMetadataForAxis(
    command.slice.metadata,
    command.axis,
    command.index,
    command.count,
    maximum,
    command.operation,
    sheet.name,
    createPictureSheetMetrics(originalMetricSheet),
    createPictureSheetMetrics(sheet),
  );
  expectedMetadata.drawings = mapLocalTextReferences(
    expectedMetadata.drawings,
    sheet.id,
    (address) => {
      const target = transformAxisIndex(
        address[command.axis],
        command.index,
        command.count,
        maximum,
        command.operation,
      );
      return target === null ? null : { ...address, [command.axis]: target };
    },
    (range) =>
      transformRangeForAxis(
        range,
        command.axis,
        command.index,
        command.count,
        maximum,
        command.operation,
      ),
  );
  if (command.slice.pivotTables)
    expectedMetadata.pivotTables =
      transformPivotReferences(
        command.slice.pivotTables,
        sheet.id,
        (address) => {
          const target = transformAxisIndex(
            address[command.axis],
            command.index,
            command.count,
            maximum,
            command.operation,
          );
          return target === null ? null : { ...address, [command.axis]: target };
        },
        (range) =>
          transformRangeForAxis(
            range,
            command.axis,
            command.index,
            command.count,
            maximum,
            command.operation,
          ),
      ).find((entry) => entry.sheetId === sheet.id)?.tables ?? [];
  if (
    JSON.stringify(getSheetMetadata({ ...sheet, ...expectedMetadata })) !==
    JSON.stringify(getSheetMetadata(sheet))
  ) {
    throw invalidCommandPayload(
      "slice.metadata",
      command.slice.metadata,
      "Metadata restore is not associated with this structural inverse.",
    );
  }
}

export function applyRestoreSheetStateCommand(
  workbook: Workbook,
  command: RestoreSheetStateCommand,
): RestoreSheetStateCommand | InsertSheetAxisCommand | DeleteSheetAxisCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  if (isAxisSliceRestoreCommand(command)) {
    const maximum = assertSheetAxisRange(command.axis, command.index, command.count);
    validateCommandPayload("slice", command.slice, () =>
      validateSheetAxisSlice(command, maximum, sheet),
    );
    if (
      command.slice.floatingImageState === undefined &&
      sheet.floatingImages.some((image) => isFramedPictureObject(image) || isPictureGroup(image))
    )
      throw invalidCommandPayload(
        "slice.floatingImageState",
        undefined,
        "A legacy structural inverse cannot restore frame-aware pictures.",
      );
    const inverseOperation = command.operation === "insert" ? "delete" : "insert";
    const restoredMetricSheet = createAxisEditMetricSheet(
      sheet,
      command.axis,
      command.index,
      command.count,
      maximum,
      inverseOperation,
      command.slice,
    );
    // The inverse owns the original logical frames. Resolve them only after the
    // captured dimensions and hidden indexes have been added to the shadow.
    assertShapeObjectsWithConnectorsForSheet(command.slice.metadata.drawings, restoredMetricSheet);
    if (command.slice.floatingImageState !== undefined)
      assertPictureObjectsForSheet(command.slice.floatingImageState, restoredMetricSheet);
    const externalDrawings = prepareExternalDrawingCollections(
      workbook,
      sheet.id,
      readExternalDrawingCollections(command.slice),
      {
        direction: "restore",
        mapCell: (address) => {
          const target = transformAxisIndex(
            address[command.axis],
            command.index,
            command.count,
            maximum,
            command.operation,
          );
          return target === null ? null : { ...address, [command.axis]: target };
        },
        mapRange: (range) =>
          transformRangeForAxis(
            range,
            command.axis,
            command.index,
            command.count,
            maximum,
            command.operation,
          ),
      },
    );
    const transformed = transformSheetAxis(
      sheet,
      command.axis,
      command.index,
      command.count,
      maximum,
      inverseOperation,
      command.slice.floatingImageState === undefined,
    );
    const restored = restoreSheetAxisSlice(sheet, command.axis, command.slice);
    for (const formula of command.slice.workbookFormulaSources ?? []) {
      const targetSheet = workbook.sheets.get(formula.sheetId);
      const cell = targetSheet?.cells.get(createCellKey(formula.address));
      if (targetSheet && cell?.content?.kind === "formula")
        targetSheet.cells.set(createCellKey(formula.address), {
          ...cell,
          content: { kind: "formula", formula: { source: formula.source } },
        });
    }
    restoreConditionalFormatFormulaSources(
      workbook,
      command.slice.conditionalFormatFormulaSources ?? [],
    );
    const templatesRestored = restoreTableCalculatedColumnFormulaSources(
      workbook,
      command.slice.tableCalculatedColumnFormulaSources ?? [],
    );
    if (command.slice.definedNames) {
      workbook.definedNames.clear();
      for (const definition of command.slice.definedNames)
        workbook.definedNames.set(definition.id, {
          ...definition,
          reference: {
            sheetId: definition.reference.sheetId,
            start: { ...definition.reference.start },
            end: { ...definition.reference.end },
          },
        });
    }
    const pivotsRestored = restorePivotTables(workbook, command.slice.pivotTables);
    const externalChanged = commitExternalDrawingCollections(workbook, externalDrawings);
    if (!transformed && !restored && !pivotsRestored && !templatesRestored && !externalChanged)
      return null;
    return command.operation === "insert"
      ? createInsertSheetAxisCommand(command.sheetId, command.axis, command.index, command.count)
      : createDeleteSheetAxisCommand(command.sheetId, command.axis, command.index, command.count);
  }

  const previousState = createSheetSparseState(sheet);
  const pivotTables = command.pivotTables ? capturePivotTables(workbook) : undefined;
  const workbookFormulaSources = command.workbookFormulaSources
    ? [...workbook.sheets.values()].flatMap((sourceSheet) =>
        [...sourceSheet.cells.entries()].flatMap(([key, cell]) =>
          sourceSheet.id === command.sheetId || cell.content?.kind !== "formula"
            ? []
            : [
                {
                  sheetId: sourceSheet.id,
                  address: parseCellKey(key),
                  source: cell.content.formula.source,
                },
              ],
        ),
      )
    : undefined;
  const conditionalFormatFormulaSources = command.conditionalFormatFormulaSources
    ? getConditionalFormatFormulaSources(workbook, command.sheetId)
    : undefined;
  const tableCalculatedColumnFormulaSources = command.tableCalculatedColumnFormulaSources
    ? getTableCalculatedColumnFormulaSources(workbook, command.sheetId)
    : undefined;
  const definedNames = command.definedNames
    ? [...workbook.definedNames.values()].map((definition) => ({
        ...definition,
        reference: {
          sheetId: definition.reference.sheetId,
          start: { ...definition.reference.start },
          end: { ...definition.reference.end },
        },
      }))
    : undefined;
  const referenceTransform = readTextReferenceTransform(command, sheet.id);
  const movement = referenceTransform?.transform.operation;
  const sparklineMap =
    movement?.type === "moveSheetAxis"
      ? (range: CellRange) =>
          transformRangeForAxisMove(
            range,
            movement.axis,
            movement.index,
            movement.count,
            movement.toIndex,
          )
      : undefined;
  const externalDrawings = prepareExternalDrawingCollections(
    workbook,
    sheet.id,
    readExternalDrawingCollections(command),
    referenceTransform
      ? {
          mapCell: referenceTransform.mapCell,
          sparklineMap,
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
  preflightTextReferenceSparseState(sheet, command.state);
  const changed = validateCommandPayload("state", command.state, () =>
    replaceSheetSparseState(sheet, command.state),
  );
  if (
    !changed &&
    !command.workbookFormulaSources &&
    !command.conditionalFormatFormulaSources &&
    !command.tableCalculatedColumnFormulaSources &&
    !command.definedNames &&
    !command.pivotTables &&
    externalDrawings.next.length === 0
  )
    return null;
  for (const formula of command.workbookFormulaSources ?? []) {
    const targetSheet = workbook.sheets.get(formula.sheetId);
    const cell = targetSheet?.cells.get(createCellKey(formula.address));
    if (targetSheet && cell?.content?.kind === "formula")
      targetSheet.cells.set(createCellKey(formula.address), {
        ...cell,
        content: { kind: "formula", formula: { source: formula.source } },
      });
  }
  restoreConditionalFormatFormulaSources(workbook, command.conditionalFormatFormulaSources ?? []);
  restoreTableCalculatedColumnFormulaSources(
    workbook,
    command.tableCalculatedColumnFormulaSources ?? [],
  );
  if (command.definedNames) {
    workbook.definedNames.clear();
    for (const definition of command.definedNames)
      workbook.definedNames.set(definition.id, {
        ...definition,
        reference: {
          sheetId: definition.reference.sheetId,
          start: { ...definition.reference.start },
          end: { ...definition.reference.end },
        },
      });
  }
  restorePivotTables(workbook, command.pivotTables);
  commitExternalDrawingCollections(workbook, externalDrawings);
  return {
    type: "restoreSheetState",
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
    ...(pivotTables ? { pivotTables } : {}),
    sheetId: command.sheetId,
    state: previousState,
    ...(workbookFormulaSources ? { workbookFormulaSources } : {}),
    ...(conditionalFormatFormulaSources ? { conditionalFormatFormulaSources } : {}),
    ...(tableCalculatedColumnFormulaSources ? { tableCalculatedColumnFormulaSources } : {}),
    ...(definedNames ? { definedNames } : {}),
  };
}

export function applySheetAxisCommand(
  workbook: Workbook,
  command: InsertSheetAxisCommand | DeleteSheetAxisCommand,
): RestoreSheetAxisSliceCommand | null {
  assertNoAdvancedCriteriaReferencesSheet(workbook, command.sheetId);
  const maximum = assertSheetAxisRange(command.axis, command.index, command.count);
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  assertConditionalFormatReferencesCanTransform(workbook, command.sheetId, command.axis);
  assertExternalCalculatedColumnReferencesCanTransform(workbook, command.sheetId, command.axis);
  const operation = command.type === "insertSheetAxis" ? "insert" : "delete";
  const slice = captureSheetAxisSlice(
    sheet,
    command.axis,
    operation === "insert" ? maximum - command.count : command.index,
    operation === "insert" ? maximum : command.index + command.count,
  );
  slice.workbookFormulaSources = [...workbook.sheets.values()].flatMap((sourceSheet) =>
    [...sourceSheet.cells.entries()].flatMap(([key, cell]) =>
      sourceSheet.id === command.sheetId || cell.content?.kind !== "formula"
        ? []
        : [
            {
              sheetId: sourceSheet.id,
              address: parseCellKey(key),
              source: cell.content.formula.source,
            },
          ],
    ),
  );
  slice.conditionalFormatFormulaSources = getConditionalFormatFormulaSources(
    workbook,
    command.sheetId,
  );
  slice.tableCalculatedColumnFormulaSources = getTableCalculatedColumnFormulaSources(
    workbook,
    command.sheetId,
  );
  slice.definedNames = [...workbook.definedNames.values()].map((definition) => ({
    ...definition,
    reference: {
      sheetId: definition.reference.sheetId,
      start: { ...definition.reference.start },
      end: { ...definition.reference.end },
    },
  }));
  slice.pivotTables = capturePivotTables(workbook);
  const nextPivots = transformPivotReferences(
    slice.pivotTables,
    sheet.id,
    (address) => {
      const target = transformAxisIndex(
        address[command.axis],
        command.index,
        command.count,
        maximum,
        operation,
      );
      return target === null ? null : { ...address, [command.axis]: target };
    },
    (range) =>
      transformRangeForAxis(range, command.axis, command.index, command.count, maximum, operation),
  );
  const nextMetricSheet = createAxisEditMetricSheet(
    sheet,
    command.axis,
    command.index,
    command.count,
    maximum,
    operation,
  );
  const nextMetadata = transformSheetMetadataForAxis(
    getSheetMetadata(sheet),
    command.axis,
    command.index,
    command.count,
    maximum,
    operation,
    sheet.name,
    createPictureSheetMetrics(sheet),
    createPictureSheetMetrics(nextMetricSheet),
    sheet,
  );
  const mapReferenceCell = (address: CellAddress): CellAddress | null => {
    const target = transformAxisIndex(
      address[command.axis],
      command.index,
      command.count,
      maximum,
      operation,
    );
    return target === null ? null : { ...address, [command.axis]: target };
  };
  const mapReferenceRange = (range: CellRange) =>
    transformRangeForAxis(range, command.axis, command.index, command.count, maximum, operation);
  nextMetadata.drawings = mapLocalTextReferences(
    nextMetadata.drawings,
    sheet.id,
    mapReferenceCell,
    mapReferenceRange,
  );
  const externalDrawings = planExternalTextReferenceChanges(
    workbook,
    sheet.id,
    mapReferenceCell,
    mapReferenceRange,
  );
  if (externalDrawings.previous.length)
    slice.externalDrawingCollections = externalDrawings.previous;
  // Validate the complete detached/transformed forest before cells or dimensions
  // are moved, including route budgets under the next worksheet metrics.
  nextMetadata.drawings = normalizeSheetDrawings(nextMetadata.drawings);
  assertShapeObjectsWithConnectorsForSheet(nextMetadata.drawings, nextMetricSheet);
  let inherited: import("./contracts.js").CellContentChange[] = [];
  if (
    operation === "insert" &&
    command.axis === "row" &&
    nextMetadata.tables?.some((table) => {
      const rows = getTableDataRows(table);
      return (
        rows.start <= command.index + command.count - 1 &&
        rows.end >= command.index &&
        table.columns.some((column) => column.calculatedColumnFormula !== undefined)
      );
    })
  ) {
    const shadow = createCalculatedColumnPlanningWorkbook(workbook);
    const target = shadow.sheets.get(sheet.id)!;
    transformSheetAxis(target, command.axis, command.index, command.count, maximum, operation);
    setSheetMetadata(target, nextMetadata);
    rewriteQualifiedReferencesForSheet(shadow, sheet.id, (address) => {
      const value = transformAxisIndex(
        address.row,
        command.index,
        command.count,
        maximum,
        operation,
      );
      return value === null ? null : { ...address, row: value };
    });
    restorePivotTables(shadow, nextPivots);
    for (const table of target.tables ?? []) {
      const previous = sheet.tables?.find((entry) => entry.id === table.id);
      if (previous)
        inherited.push(
          ...createCalculatedColumnNewMemberChanges(shadow, sheet.id, previous, table, undefined, {
            start: command.index,
            end: command.index + command.count - 1,
          }),
        );
    }
    const changes = { type: "setCellContents" as const, changes: inherited };
    assertCalculatedColumnChanges(shadow, changes);
    assertPivotResultsAreWritable(shadow, changes);
  }
  const changed = transformSheetAxis(
    sheet,
    command.axis,
    command.index,
    command.count,
    maximum,
    operation,
  );
  const metadataChanged = setSheetMetadata(sheet, nextMetadata);
  rewriteQualifiedReferencesForSheet(workbook, command.sheetId, (address) => {
    const value = command.axis === "row" ? address.row : address.column;
    let next = value;
    if (operation === "insert") next = value >= command.index ? value + command.count : value;
    else if (value >= command.index && value < command.index + command.count) return null;
    else if (value >= command.index + command.count) next = value - command.count;
    return command.axis === "row"
      ? { row: next, column: address.column }
      : { row: address.row, column: next };
  });
  rewriteConditionalFormatQualifiedReferencesForSheet(workbook, command.sheetId, (address) => {
    const value = command.axis === "row" ? address.row : address.column;
    let next = value;
    if (operation === "insert") next = value >= command.index ? value + command.count : value;
    else if (value >= command.index && value < command.index + command.count) return null;
    else if (value >= command.index + command.count) next = value - command.count;
    return command.axis === "row"
      ? { row: next, column: address.column }
      : { row: address.row, column: next };
  });
  const templatesChanged = rewriteTableCalculatedColumnSheetReferences(
    workbook,
    command.sheetId,
    (address) => {
      const target = transformAxisIndex(
        address[command.axis],
        command.index,
        command.count,
        maximum,
        operation,
      );
      return target === null ? null : { ...address, [command.axis]: target };
    },
    command.sheetId,
  );
  for (const [id, definition] of workbook.definedNames) {
    if (definition.reference.sheetId !== command.sheetId) continue;
    const reference = transformRangeForAxis(
      definition.reference,
      command.axis,
      command.index,
      command.count,
      maximum,
      operation,
    );
    if (!reference) {
      workbook.definedNames.delete(id);
      continue;
    }
    workbook.definedNames.set(id, {
      ...definition,
      reference: { ...reference, sheetId: command.sheetId },
    });
  }
  const pivotsChanged = restorePivotTables(workbook, nextPivots);
  for (const change of inherited) setCellContent(sheet, change.address, change.content);
  const drawingReferencesChanged = commitExternalDrawingCollections(workbook, externalDrawings);
  const externalChanged =
    drawingReferencesChanged ||
    templatesChanged ||
    (slice.workbookFormulaSources ?? []).some((formula) => {
      const current = workbook.sheets
        .get(formula.sheetId)
        ?.cells.get(createCellKey(formula.address))?.content;
      return current?.kind === "formula" && current.formula.source !== formula.source;
    }) ||
    (slice.conditionalFormatFormulaSources ?? []).some((formula) => {
      const current = workbook.sheets
        .get(formula.sheetId)
        ?.conditionalFormats?.find((rule) => rule.id === formula.ruleId);
      return (
        current &&
        conditionalFormatFormulaSources(current)[formula.formulaIndex ?? 0] !== formula.source
      );
    }) ||
    JSON.stringify(slice.definedNames) !== JSON.stringify([...workbook.definedNames.values()]);
  return changed || metadataChanged || externalChanged || pivotsChanged
    ? createRestoreSheetAxisSliceCommand(
        command.sheetId,
        command.axis,
        command.index,
        command.count,
        operation,
        slice,
      )
    : null;
}

/**
 * Inserts multiple rows at sorted non-decreasing pre-shift row indices in one pass
 * over the sheet and workbook formulas (used by subtotal batch generation).
 */
export function applyBatchInsertSheetRows(
  workbook: Workbook,
  sheetId: string,
  insertRows: readonly number[],
): boolean {
  if (!insertRows.length) return false;
  const sortedRows = [...insertRows].sort((left, right) => left - right);
  for (const row of sortedRows) {
    if (!Number.isInteger(row) || row < 0 || row >= MAX_SHEET_ROWS) {
      throw invalidCommandPayload("insertRows", insertRows);
    }
  }
  assertNoAdvancedCriteriaReferencesSheet(workbook, sheetId);
  const sheet = getSheetOrThrow(workbook, sheetId);
  assertConditionalFormatReferencesCanTransform(workbook, sheetId, "row");
  assertExternalCalculatedColumnReferencesCanTransform(workbook, sheetId, "row");

  const { mapRow, mapRange } = createBatchRowInsertMapper(sortedRows);
  const runsDescending = collapseBatchRowInsertRuns(sortedRows).reverse();

  const nextRowHeights = new Map<number, number>();
  for (const [row, size] of sheet.rowHeights) {
    const nextRow = mapRow(row);
    if (nextRow !== null) nextRowHeights.set(nextRow, size);
  }
  const nextHiddenRows = sheet.hiddenRows ? new Set<number>() : undefined;
  if (sheet.hiddenRows && nextHiddenRows) {
    for (const row of sheet.hiddenRows) {
      const nextRow = mapRow(row);
      if (nextRow !== null) nextHiddenRows.add(nextRow);
    }
  }
  const nextMetricSheet: Sheet = {
    ...sheet,
    rowHeights: nextRowHeights,
    ...(nextHiddenRows ? { hiddenRows: nextHiddenRows } : {}),
  };
  const nextMetrics = createPictureSheetMetrics(nextMetricSheet);

  const mapAddress = (address: CellAddress): CellAddress | null => {
    const row = mapRow(address.row);
    return row === null ? null : { row, column: address.column };
  };
  const nextPivots = transformPivotReferences(
    capturePivotTables(workbook),
    sheet.id,
    mapAddress,
    (range) => mapRange(range),
  );
  const nextMetadata = transformSheetMetadataForBatchRowInsert(
    getSheetMetadata(sheet),
    sortedRows,
    sheet.name,
    nextMetrics,
  );
  nextMetadata.drawings = mapLocalTextReferences(
    nextMetadata.drawings,
    sheet.id,
    mapAddress,
    (range) => mapRange(range),
  );
  nextMetadata.drawings = normalizeSheetDrawings(nextMetadata.drawings);
  assertShapeObjectsWithConnectorsForSheet(nextMetadata.drawings, nextMetricSheet);

  const externalDrawings = planExternalTextReferenceChanges(
    workbook,
    sheet.id,
    mapAddress,
    (range) => mapRange(range),
  );

  const plannedPictures: FloatingImage[] = sheet.floatingImages.flatMap<FloatingImage>((image) => {
    if (isPictureGroup(image)) {
      let anchor: typeof image.frame.anchor | null = image.frame.anchor;
      for (const run of runsDescending) {
        if (!anchor) break;
        anchor = transformPictureAnchorAxis(
          anchor,
          { axis: "row", operation: "insert", index: run.index, count: run.count },
          nextMetrics,
        );
      }
      return anchor ? [{ ...image, frame: { ...image.frame, anchor } }] : [];
    }
    if (isFramedPictureObject(image)) {
      let frame: typeof image.frame | null = image.frame;
      for (const run of runsDescending) {
        if (!frame) break;
        frame = transformPictureFrameAxis(
          frame,
          { axis: "row", operation: "insert", index: run.index, count: run.count },
          nextMetrics,
        );
      }
      return frame ? [{ ...image, frame }] : [];
    }
    const targetRow = mapRow(image.anchor.row);
    return targetRow === null
      ? []
      : [
          targetRow === image.anchor.row
            ? image
            : { ...image, anchor: { ...image.anchor, row: targetRow } },
        ];
  });
  assertPictureObjectsForSheet(plannedPictures, nextMetricSheet);

  const nextCells = createSheetCellsMap();
  for (const [key, cell] of sheet.cells) {
    const address = parseCellKey(key);
    const nextRow = mapRow(address.row);
    if (nextRow === null) continue;
    const targetKey = createCellKey({ row: nextRow, column: address.column });
    let nextCell = cell;
    if (nextCell.sparkline) {
      const sparkline = mapSparklineRanges(
        nextCell.sparkline,
        (range) => mapRange(range),
        sheet.id,
      );
      if (sparkline !== nextCell.sparkline) nextCell = { ...nextCell, sparkline };
    }
    if (nextCell.content?.kind === "formula") {
      const source = transformFormulaForRowMapper(nextCell.content.formula.source, mapRow);
      if (source !== nextCell.content.formula.source) {
        nextCell = { ...nextCell, content: { kind: "formula", formula: { source } } };
      }
    }
    nextCells.set(targetKey, nextCell);
  }

  sheet.cells = nextCells;
  sheet.rowHeights = nextRowHeights;
  if (sheet.hiddenRows && nextHiddenRows) sheet.hiddenRows = nextHiddenRows;
  sheet.floatingImages = plannedPictures;
  setSheetMetadata(sheet, nextMetadata);

  rewriteQualifiedReferencesForSheet(workbook, sheet.id, mapAddress);
  rewriteConditionalFormatQualifiedReferencesForSheet(workbook, sheet.id, mapAddress);
  rewriteTableCalculatedColumnSheetReferences(workbook, sheet.id, mapAddress, sheet.id);
  for (const [id, definition] of workbook.definedNames) {
    if (definition.reference.sheetId !== sheet.id) continue;
    const reference = mapRange(definition.reference);
    if (!reference) {
      workbook.definedNames.delete(id);
      continue;
    }
    workbook.definedNames.set(id, {
      ...definition,
      reference: { ...reference, sheetId: sheet.id },
    });
  }
  restorePivotTables(workbook, nextPivots);
  commitExternalDrawingCollections(workbook, externalDrawings);
  return true;
}
