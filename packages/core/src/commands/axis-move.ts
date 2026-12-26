import { collectFormulaRanges, transformFormulaForAxisMove } from "../formula/references.js";
import {
  getConditionalFormatFormulaSources,
  restoreConditionalFormatFormulaSources,
  rewriteConditionalFormatQualifiedReferencesForSheet,
  rewriteQualifiedFormulaSource,
} from "../formula/workbook-references.js";
import { clonePictureFrame } from "../picture-frame.js";
import { isPictureGroup, clonePictureGroup } from "../picture-group.js";
import { isFramedPictureObject } from "../picture-object.js";
import {
  capturePivotTables,
  normalizePivotTables,
  restorePivotTables,
  transformPivotReferences,
} from "../pivot-tables.js";
import { assertShapeObjectsWithConnectorsForSheet } from "../shape-connector-layout.js";
import { normalizeSheetDrawings } from "../sheet-drawings.js";
import { cloneSheetTable } from "../sheet-metadata.js";
import { cloneCellSparkline, mapSparklineRanges, type CellSparkline } from "../sparklines.js";
import { assertExternalCalculatedColumnReferencesCanMove } from "../table-calculated-column-references.js";
import {
  cloneFloatingImage,
  createCellKey,
  getSheetMetadata,
  isCellAddressInBounds,
  setCellContent,
  setCellSparkline,
  setSheetMetadata,
  type Cell,
  type CellAddress,
  type FloatingImage,
  type Sheet,
  type SheetDimensionAxis,
  type SheetMetadata,
  type Workbook,
} from "../workbook.js";
import type { MoveSheetAxisCommand, RestoreMoveSheetAxisCommand } from "./contracts.js";
import type { TextReferenceTransform } from "./text-references.js";
import { getSheetOrThrow, invalidCommandPayload, parseCellKey } from "./helpers.js";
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
  prepareExternalDrawingCollections,
  readExternalDrawingCollections,
  readTextReferenceTransform,
} from "./text-references.js";

function clone<Value>(value: Value): Value {
  return JSON.parse(JSON.stringify(value)) as Value;
}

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

function permuteDimensionMapInBand<T>(
  map: Map<number, T>,
  bandStart: number,
  bandEnd: number,
  mapIndex: (value: number) => number,
): boolean {
  const moved: Array<{ oldIndex: number; nextIndex: number; size: T }> = [];
  for (const [index, size] of map) {
    if (index < bandStart || index > bandEnd) continue;
    const nextIndex = mapIndex(index);
    if (nextIndex !== index) {
      moved.push({ oldIndex: index, nextIndex, size });
    }
  }
  if (moved.length === 0) return false;
  for (const entry of moved) map.delete(entry.oldIndex);
  for (const entry of moved) map.set(entry.nextIndex, entry.size);
  return true;
}

function permuteHiddenSetInBand(
  hidden: Set<number> | undefined,
  bandStart: number,
  bandEnd: number,
  mapIndex: (value: number) => number,
): boolean {
  if (!hidden || hidden.size === 0) return false;
  const moved: Array<{ oldIndex: number; nextIndex: number }> = [];
  for (const index of hidden) {
    if (index < bandStart || index > bandEnd) continue;
    const nextIndex = mapIndex(index);
    if (nextIndex !== index) moved.push({ oldIndex: index, nextIndex });
  }
  if (moved.length === 0) return false;
  for (const entry of moved) hidden.delete(entry.oldIndex);
  for (const entry of moved) hidden.add(entry.nextIndex);
  return true;
}

const METADATA_KEYS = [
  "freezePanes",
  "filter",
  "mergedCells",
  "dataValidations",
  "outlineGroups",
  "subtotalMetadata",
  "duplicateRules",
  "conditionalFormats",
  "pageSetup",
  "pageDecoration",
  "protection",
] as const;

/** Reorders whole rows or columns in-place while retaining every sparse sheet resource. */
export function applyMoveSheetAxisCommand(
  workbook: Workbook,
  command: MoveSheetAxisCommand,
): RestoreMoveSheetAxisCommand | null {
  const maximum = assertSheetAxisMove(command);
  assertNoAdvancedCriteriaReferencesSheet(workbook, command.sheetId);
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  assertConditionalFormatReferencesCanTransform(workbook, command.sheetId, command.axis);
  assertExternalCalculatedColumnReferencesCanMove(workbook, command.sheetId);
  if (command.index === command.toIndex) return null;

  const previousMetadata = getSheetMetadata(sheet);
  const nextMetadata = transformSheetMetadataForAxisMove(
    previousMetadata,
    command.axis,
    command.index,
    command.count,
    command.toIndex,
    sheet.name,
  );
  assertFormulaRangesCanMove(sheet, command.axis, command.index, command.count, command.toIndex);

  const mapIndex = (value: number) =>
    transformAxisIndexForMove(value, command.index, command.count, command.toIndex);
  const bandStart = Math.min(command.index, command.toIndex);
  const bandEnd = Math.max(command.index, command.toIndex) + command.count - 1;
  const mapAddress = (address: CellAddress): CellAddress =>
    command.axis === "row"
      ? { row: mapIndex(address.row), column: address.column }
      : { row: address.row, column: mapIndex(address.column) };

  const previousDrawings = normalizeSheetDrawings(sheet.drawings);
  const nextDrawings = mapLocalTextReferences(nextMetadata.drawings, sheet.id, mapAddress);

  const previousFloatingImages = sheet.floatingImages;
  let floatingImagesChanged = false;
  const nextFloatingImages: FloatingImage[] = previousFloatingImages.map((image) => {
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
      if (point.index < maximum && !(point.index === 0 && point.offset < 0)) {
        const mapped = mapIndex(point.index);
        if (mapped !== point.index) {
          point.index = mapped;
          floatingImagesChanged = true;
        }
      }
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
      if (point.index < maximum && !(point.index === 0 && point.offset < 0)) {
        const mapped = mapIndex(point.index);
        if (mapped !== point.index) {
          point.index = mapped;
          floatingImagesChanged = true;
        }
      }
      return { ...image, frame };
    }
    const anchor = mapAddress(image.anchor);
    if (anchor.row !== image.anchor.row || anchor.column !== image.anchor.column) {
      floatingImagesChanged = true;
      return { ...cloneFloatingImage(image), anchor };
    }
    return cloneFloatingImage(image);
  });

  const externalDrawings = planExternalTextReferenceChanges(
    workbook,
    sheet.id,
    mapAddress,
    undefined,
    (range) =>
      transformRangeForAxisMove(range, command.axis, command.index, command.count, command.toIndex),
  );

  // Build next dimension maps in memory ONLY if drawings need connector preflight against them.
  const preflightRowHeights = new Map(sheet.rowHeights);
  const preflightColumnWidths = new Map(sheet.columnWidths);
  const preflightRowStyles = sheet.rowStyles ? new Map(sheet.rowStyles) : undefined;
  const preflightColumnStyles = sheet.columnStyles ? new Map(sheet.columnStyles) : undefined;
  const preflightHiddenRows = new Set(sheet.hiddenRows ?? []);
  const preflightHiddenColumns = new Set(sheet.hiddenColumns ?? []);
  const heightsChanged =
    command.axis === "row"
      ? permuteDimensionMapInBand(preflightRowHeights, bandStart, bandEnd, mapIndex)
      : permuteDimensionMapInBand(preflightColumnWidths, bandStart, bandEnd, mapIndex);
  const stylesChanged =
    command.axis === "row"
      ? preflightRowStyles
        ? permuteDimensionMapInBand(preflightRowStyles, bandStart, bandEnd, mapIndex)
        : false
      : preflightColumnStyles
        ? permuteDimensionMapInBand(preflightColumnStyles, bandStart, bandEnd, mapIndex)
        : false;
  const hiddenChanged =
    command.axis === "row"
      ? permuteHiddenSetInBand(preflightHiddenRows, bandStart, bandEnd, mapIndex)
      : permuteHiddenSetInBand(preflightHiddenColumns, bandStart, bandEnd, mapIndex);
  assertShapeObjectsWithConnectorsForSheet(nextDrawings, {
    ...sheet,
    rowHeights: preflightRowHeights,
    columnWidths: preflightColumnWidths,
    hiddenRows: preflightHiddenRows,
    hiddenColumns: preflightHiddenColumns,
  });

  const pivotTables = capturePivotTables(workbook);
  const nextPivots = transformPivotReferences(pivotTables, sheet.id, mapAddress, (range) =>
    transformRangeForAxisMove(range, command.axis, command.index, command.count, command.toIndex),
  );
  const changedPivotSheets = pivotTables.filter((entry, index) => {
    const nextEntry = nextPivots[index];
    return !nextEntry || JSON.stringify(entry.tables) !== JSON.stringify(nextEntry.tables);
  });
  const initialCfSources = getConditionalFormatFormulaSources(workbook, command.sheetId);

  // Inspect cells sparsely: move ONLY cells in [bandStart..bandEnd], transform changed formulas/sparklines.
  const formulaSources: Array<{ address: CellAddress; source: string }> = [];
  const sparklineSources: Array<{ address: CellAddress; sparkline: CellSparkline }> = [];
  const movedCells: Array<{ oldKey: string; nextKey: string; record: Cell }> = [];
  const inPlaceCellUpdates: Array<{ key: string; record: Cell }> = [];

  for (const [key, cell] of sheet.cells) {
    const addr = parseCellKey(key);
    const axisVal = addr[command.axis];
    const inBand = axisVal >= bandStart && axisVal <= bandEnd;
    const nextAddr = inBand ? mapAddress(addr) : addr;
    const moved = inBand && (nextAddr.row !== addr.row || nextAddr.column !== addr.column);

    let nextContent = cell.content;
    if (cell.content?.kind === "formula") {
      const nextSource = rewriteQualifiedFormulaSource(
        transformFormulaForAxisMove(cell.content.formula.source, {
          axis: command.axis,
          index: command.index,
          count: command.count,
          toIndex: command.toIndex,
        }),
        sheet.name,
        mapAddress,
      );
      if (nextSource !== cell.content.formula.source) {
        formulaSources.push({
          address: { row: addr.row, column: addr.column },
          source: cell.content.formula.source,
        });
        nextContent = { kind: "formula", formula: { source: nextSource } };
      }
    }
    let nextSparkline = cell.sparkline;
    if (cell.sparkline) {
      const mapped = mapSparklineRanges(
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
      );
      if (JSON.stringify(mapped) !== JSON.stringify(cell.sparkline)) {
        sparklineSources.push({
          address: { row: addr.row, column: addr.column },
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
      movedCells.push({ oldKey: key, nextKey: createCellKey(nextAddr), record: nextRecord });
    } else if (nextContent !== cell.content || nextSparkline !== cell.sparkline) {
      inPlaceCellUpdates.push({
        key,
        record: {
          ...cell,
          ...(nextContent === undefined ? {} : { content: nextContent }),
          ...(nextSparkline === undefined ? {} : { sparkline: nextSparkline }),
        },
      });
    }
  }

  // Diff metadata fields to emit ONLY changed metadata sections.
  const metadataDiff: Partial<SheetMetadata> = {};
  let metadataChanged = false;
  for (const key of METADATA_KEYS) {
    if (JSON.stringify(previousMetadata[key]) !== JSON.stringify(nextMetadata[key])) {
      (metadataDiff as Record<string, unknown>)[key] = clone(previousMetadata[key]);
      metadataChanged = true;
    }
  }
  const previousTables = (sheet.tables ?? []).map(cloneSheetTable);
  const tablesChanged =
    JSON.stringify(previousTables) !== JSON.stringify(nextMetadata.tables ?? []);
  const drawingsChanged = JSON.stringify(previousDrawings) !== JSON.stringify(nextDrawings);

  const dimsChanged = heightsChanged || stylesChanged || hiddenChanged;

  const anySheetChange =
    movedCells.length > 0 ||
    inPlaceCellUpdates.length > 0 ||
    dimsChanged ||
    metadataChanged ||
    tablesChanged ||
    drawingsChanged ||
    floatingImagesChanged;

  const pivotsWillChange = changedPivotSheets.length > 0;
  const externalWillChange = externalDrawings.next.length > 0;
  if (!anySheetChange && !pivotsWillChange && !externalWillChange) return null;

  // Commit in-place mutations on `sheet`.
  for (const entry of movedCells) sheet.cells.delete(entry.oldKey);
  for (const entry of movedCells) sheet.cells.set(entry.nextKey, entry.record);
  for (const entry of inPlaceCellUpdates) sheet.cells.set(entry.key, entry.record);

  if (command.axis === "row") {
    sheet.rowHeights = preflightRowHeights;
    sheet.hiddenRows = preflightHiddenRows;
    if (preflightRowStyles) sheet.rowStyles = preflightRowStyles;
  } else {
    sheet.columnWidths = preflightColumnWidths;
    sheet.hiddenColumns = preflightHiddenColumns;
    if (preflightColumnStyles) sheet.columnStyles = preflightColumnStyles;
  }

  if (metadataChanged || tablesChanged || drawingsChanged) {
    setSheetMetadata(sheet, { ...nextMetadata, drawings: nextDrawings });
  }
  if (floatingImagesChanged) {
    sheet.floatingImages = nextFloatingImages;
  }

  const externalChanged = commitExternalDrawingCollections(workbook, externalDrawings);
  const pivotsChanged = pivotsWillChange && restorePivotTables(workbook, nextPivots);

  rewriteConditionalFormatQualifiedReferencesForSheet(workbook, command.sheetId, (address) =>
    command.axis === "row"
      ? { row: mapIndex(address.row), column: address.column }
      : { row: address.row, column: mapIndex(address.column) },
  );
  const afterCfByKey = new Map(
    getConditionalFormatFormulaSources(workbook, command.sheetId).map((entry) => [
      `${entry.sheetId}\0${entry.ruleId}\0${entry.formulaIndex ?? 0}`,
      entry.source,
    ]),
  );
  const conditionalFormatFormulaSources = initialCfSources.filter(
    (entry) =>
      afterCfByKey.get(`${entry.sheetId}\0${entry.ruleId}\0${entry.formulaIndex ?? 0}`) !==
      entry.source,
  );

  void pivotsChanged;
  void externalChanged;

  const previousImagesForRestore = floatingImagesChanged
    ? previousFloatingImages.map(cloneFloatingImage)
    : undefined;

  return {
    type: "restoreMoveSheetAxis",
    sheetId: sheet.id,
    axis: command.axis,
    index: command.toIndex,
    count: command.count,
    toIndex: command.index,
    ...(formulaSources.length ? { formulaSources } : {}),
    ...(sparklineSources.length ? { sparklineSources } : {}),
    ...(metadataChanged ? { metadata: metadataDiff } : {}),
    ...(tablesChanged ? { tables: previousTables } : {}),
    ...(drawingsChanged ? { drawings: previousDrawings } : {}),
    ...(previousImagesForRestore ? { floatingImages: previousImagesForRestore } : {}),
    ...(changedPivotSheets.length ? { pivotTables: changedPivotSheets } : {}),
    ...(conditionalFormatFormulaSources.length ? { conditionalFormatFormulaSources } : {}),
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
          externalDrawingCollections: externalDrawings.previous,
        }
      : {}),
  };
}

export function applyRestoreMoveSheetAxisCommand(
  workbook: Workbook,
  command: RestoreMoveSheetAxisCommand,
): RestoreMoveSheetAxisCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  assertSheetAxisMove({
    type: "moveSheetAxis",
    sheetId: command.sheetId,
    axis: command.axis,
    index: command.index,
    count: command.count,
    toIndex: command.toIndex,
  });

  const externalCollectionInput = readExternalDrawingCollections(command);
  const referenceTransform = readTextReferenceTransform(command, sheet.id);
  const movement = referenceTransform?.transform.operation;
  const sparklineMap =
    movement?.type === "moveSheetAxis"
      ? (range: import("../workbook.js").CellRange) =>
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
    externalCollectionInput,
    referenceTransform
      ? {
          mapCell: referenceTransform.mapCell,
          sparklineMap,
          direction: referenceTransform.transform.direction,
        }
      : undefined,
  );
  if (!referenceTransform && externalDrawings.next.length) {
    throw invalidCommandPayload(
      "textReferenceTransform",
      undefined,
      "Changed external references require an associated movement inverse.",
    );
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
  if (command.pivotTables !== undefined) {
    if (!Array.isArray(command.pivotTables)) {
      throw invalidCommandPayload("pivotTables", command.pivotTables);
    }
    for (const entry of command.pivotTables) normalizePivotTables(entry.tables);
  }
  if (command.floatingImages !== undefined && !Array.isArray(command.floatingImages)) {
    throw invalidCommandPayload("floatingImages", command.floatingImages);
  }
  if (command.conditionalFormatFormulaSources !== undefined) {
    if (!Array.isArray(command.conditionalFormatFormulaSources)) {
      throw invalidCommandPayload(
        "conditionalFormatFormulaSources",
        command.conditionalFormatFormulaSources,
      );
    }
    for (const entry of command.conditionalFormatFormulaSources) {
      if (!entry || typeof entry.ruleId !== "string" || typeof entry.source !== "string") {
        throw invalidCommandPayload("conditionalFormatFormulaSources", entry);
      }
      getSheetOrThrow(workbook, entry.sheetId);
    }
  }

  const bandStart = Math.min(command.index, command.toIndex);
  const bandEnd = Math.max(command.index, command.toIndex) + command.count - 1;
  const mapIndex = (value: number) =>
    transformAxisIndexForMove(value, command.index, command.count, command.toIndex);
  const mapAddress = (address: CellAddress): CellAddress =>
    command.axis === "row"
      ? { row: mapIndex(address.row), column: address.column }
      : { row: address.row, column: mapIndex(address.column) };
  // Maps target-space coordinate back to pre-restore coordinate to capture redo sources cleanly.
  const preRestoreIndex = (value: number) =>
    transformAxisIndexForMove(value, command.toIndex, command.count, command.index);
  const preRestoreAddress = (address: CellAddress): CellAddress =>
    command.axis === "row"
      ? { row: preRestoreIndex(address.row), column: address.column }
      : { row: address.row, column: preRestoreIndex(address.column) };

  const nextRowHeights = new Map(sheet.rowHeights);
  const nextColumnWidths = new Map(sheet.columnWidths);
  const nextRowStyles = sheet.rowStyles ? new Map(sheet.rowStyles) : undefined;
  const nextColumnStyles = sheet.columnStyles ? new Map(sheet.columnStyles) : undefined;
  const nextHiddenRows = new Set(sheet.hiddenRows ?? []);
  const nextHiddenColumns = new Set(sheet.hiddenColumns ?? []);
  const heightsChanged =
    command.axis === "row"
      ? permuteDimensionMapInBand(nextRowHeights, bandStart, bandEnd, mapIndex)
      : permuteDimensionMapInBand(nextColumnWidths, bandStart, bandEnd, mapIndex);
  const stylesChanged =
    command.axis === "row"
      ? nextRowStyles
        ? permuteDimensionMapInBand(nextRowStyles, bandStart, bandEnd, mapIndex)
        : false
      : nextColumnStyles
        ? permuteDimensionMapInBand(nextColumnStyles, bandStart, bandEnd, mapIndex)
        : false;
  const hiddenChanged =
    command.axis === "row"
      ? permuteHiddenSetInBand(nextHiddenRows, bandStart, bandEnd, mapIndex)
      : permuteHiddenSetInBand(nextHiddenColumns, bandStart, bandEnd, mapIndex);
  const dimsChanged = heightsChanged || stylesChanged || hiddenChanged;

  const normalizedDrawings =
    command.drawings !== undefined ? normalizeSheetDrawings(command.drawings) : undefined;
  if (normalizedDrawings !== undefined) {
    assertShapeObjectsWithConnectorsForSheet(normalizedDrawings, {
      ...sheet,
      rowHeights: nextRowHeights,
      columnWidths: nextColumnWidths,
      hiddenRows: nextHiddenRows,
      hiddenColumns: nextHiddenColumns,
    });
  }

  // Capture inverse diffs BEFORE mutating.
  const redoFormulaSources: Array<{ address: CellAddress; source: string }> = [];
  for (const entry of command.formulaSources ?? []) {
    const sourceAddr = preRestoreAddress(entry.address);
    const cell = sheet.cells.get(createCellKey(sourceAddr));
    if (cell?.content?.kind === "formula") {
      redoFormulaSources.push({
        address: { row: sourceAddr.row, column: sourceAddr.column },
        source: cell.content.formula.source,
      });
    }
  }
  const redoSparklineSources: Array<{ address: CellAddress; sparkline: CellSparkline }> = [];
  for (const entry of command.sparklineSources ?? []) {
    const sourceAddr = preRestoreAddress(entry.address);
    const cell = sheet.cells.get(createCellKey(sourceAddr));
    if (cell?.sparkline) {
      redoSparklineSources.push({
        address: { row: sourceAddr.row, column: sourceAddr.column },
        sparkline: cloneCellSparkline(cell.sparkline)!,
      });
    }
  }

  const previousMetadata = getSheetMetadata(sheet);
  const redoMetadata: Partial<SheetMetadata> = {};
  let metadataChanged = false;
  if (command.metadata) {
    for (const key of Object.keys(command.metadata) as Array<keyof SheetMetadata>) {
      if (
        key in command.metadata &&
        JSON.stringify(previousMetadata[key]) !== JSON.stringify(command.metadata[key])
      ) {
        (redoMetadata as Record<string, unknown>)[key] = clone(previousMetadata[key]);
        metadataChanged = true;
      }
    }
  }
  const previousTables = (sheet.tables ?? []).map(cloneSheetTable);
  const tablesChanged =
    command.tables !== undefined &&
    JSON.stringify(previousTables) !== JSON.stringify(command.tables);
  const previousDrawings = normalizeSheetDrawings(sheet.drawings);
  const drawingsChanged =
    normalizedDrawings !== undefined &&
    JSON.stringify(previousDrawings) !== JSON.stringify(normalizedDrawings);
  const previousFloatingImages =
    command.floatingImages !== undefined ? sheet.floatingImages.map(cloneFloatingImage) : undefined;
  const floatingImagesChanged =
    command.floatingImages !== undefined &&
    JSON.stringify(previousFloatingImages) !== JSON.stringify(command.floatingImages);
  const redoPivotTables = command.pivotTables
    ? capturePivotTables(workbook).filter((entry) =>
        command.pivotTables!.some((target) => target.sheetId === entry.sheetId),
      )
    : undefined;

  let redoCfSources: typeof command.conditionalFormatFormulaSources;
  if (command.conditionalFormatFormulaSources?.length) {
    const targetKeys = new Set(
      command.conditionalFormatFormulaSources.map(
        (entry) => `${entry.sheetId}\0${entry.ruleId}\0${entry.formulaIndex ?? 0}`,
      ),
    );
    redoCfSources = getConditionalFormatFormulaSources(workbook, command.sheetId).filter((entry) =>
      targetKeys.has(`${entry.sheetId}\0${entry.ruleId}\0${entry.formulaIndex ?? 0}`),
    );
  }

  // Commit in-place band permutation on `sheet.cells`.
  const movedCells: Array<{ oldKey: string; nextKey: string; record: Cell }> = [];
  for (const [key, cell] of sheet.cells) {
    const addr = parseCellKey(key);
    const axisVal = addr[command.axis];
    if (axisVal < bandStart || axisVal > bandEnd) continue;
    const nextAddr = mapAddress(addr);
    if (nextAddr.row !== addr.row || nextAddr.column !== addr.column) {
      movedCells.push({
        oldKey: key,
        nextKey: createCellKey(nextAddr),
        record: cell,
      });
    }
  }
  for (const entry of movedCells) sheet.cells.delete(entry.oldKey);
  for (const entry of movedCells) sheet.cells.set(entry.nextKey, entry.record);

  let changed = movedCells.length > 0 || dimsChanged;

  for (const entry of command.formulaSources ?? []) {
    if (
      setCellContent(sheet, entry.address, {
        kind: "formula",
        formula: { source: entry.source },
      })
    ) {
      changed = true;
    }
  }
  for (const entry of command.sparklineSources ?? []) {
    if (setCellSparkline(sheet, entry.address, entry.sparkline)) {
      changed = true;
    }
  }

  if (command.axis === "row") {
    sheet.rowHeights = nextRowHeights;
    sheet.hiddenRows = nextHiddenRows;
    if (nextRowStyles) sheet.rowStyles = nextRowStyles;
  } else {
    sheet.columnWidths = nextColumnWidths;
    sheet.hiddenColumns = nextHiddenColumns;
    if (nextColumnStyles) sheet.columnStyles = nextColumnStyles;
  }

  if (metadataChanged || tablesChanged || drawingsChanged) {
    const mergedMetadata: SheetMetadata = {
      ...previousMetadata,
      ...(command.metadata ? clone(command.metadata) : {}),
      ...(command.tables !== undefined ? { tables: command.tables.map(cloneSheetTable) } : {}),
      ...(normalizedDrawings !== undefined ? { drawings: normalizedDrawings } : {}),
    };
    setSheetMetadata(sheet, mergedMetadata);
    changed = true;
  }
  if (floatingImagesChanged && command.floatingImages !== undefined) {
    sheet.floatingImages = command.floatingImages.map(cloneFloatingImage);
    changed = true;
  }
  if (command.conditionalFormatFormulaSources?.length) {
    const beforeCf = getConditionalFormatFormulaSources(workbook, command.sheetId);
    restoreConditionalFormatFormulaSources(workbook, command.conditionalFormatFormulaSources);
    if (
      JSON.stringify(beforeCf) !==
      JSON.stringify(getConditionalFormatFormulaSources(workbook, command.sheetId))
    ) {
      changed = true;
    }
  }
  if (command.pivotTables?.length) {
    if (restorePivotTables(workbook, command.pivotTables)) changed = true;
  }
  if (commitExternalDrawingCollections(workbook, externalDrawings)) {
    changed = true;
  }

  if (!changed) return null;

  const flippedTransform: TextReferenceTransform | undefined = referenceTransform
    ? {
        ...referenceTransform.transform,
        direction: referenceTransform.transform.direction === "restore" ? "reapply" : "restore",
      }
    : undefined;

  return {
    type: "restoreMoveSheetAxis",
    sheetId: sheet.id,
    axis: command.axis,
    index: command.toIndex,
    count: command.count,
    toIndex: command.index,
    ...(redoFormulaSources.length ? { formulaSources: redoFormulaSources } : {}),
    ...(redoSparklineSources.length ? { sparklineSources: redoSparklineSources } : {}),
    ...(metadataChanged ? { metadata: redoMetadata } : {}),
    ...(tablesChanged ? { tables: previousTables } : {}),
    ...(drawingsChanged ? { drawings: previousDrawings } : {}),
    ...(floatingImagesChanged && previousFloatingImages
      ? { floatingImages: previousFloatingImages }
      : {}),
    ...(redoPivotTables?.length ? { pivotTables: redoPivotTables } : {}),
    ...(redoCfSources?.length ? { conditionalFormatFormulaSources: redoCfSources } : {}),
    ...(flippedTransform && externalDrawings.previous.length
      ? {
          textReferenceTransform: flippedTransform,
          externalDrawingCollections: externalDrawings.previous,
        }
      : {}),
  };
}
