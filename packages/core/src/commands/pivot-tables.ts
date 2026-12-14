import { isFormulaError, type CellContent, type FormulaValue } from "../formula/types.js";
import {
  buildPivotResult,
  getPivotDetails,
  getPivotTableRange,
  getPivotSourceRanges,
  resolvePivotTableSource,
  getPivotPresentation,
  normalizePivotTable,
  normalizePivotTables,
  addressInRange,
  rangesIntersect,
  type SheetPivotTable,
  type PivotFieldGroup,
} from "../pivot-tables.js";
import {
  areCellContentsEqual,
  cloneCellContent,
  cloneCellHyperlink,
  cloneCellNamedStyleBinding,
  cloneCellNote,
  createCellKey,
  createWorkbookEvaluator,
  getCellContent,
  getCellHyperlink,
  getCellNamedStyle,
  getCellNote,
  getCellSparkline,
  getCellStyle,
  isCellAddressInBounds,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  normalizeCellContent,
  setCellContent,
  setCellHyperlink,
  setCellNamedStyle,
  setCellNote,
  setCellSparkline,
  setCellStyle,
  type CellAddress,
  type Sheet,
  type SheetTable,
  type Workbook,
} from "../workbook.js";
import { cloneCellSparkline } from "../sparklines.js";
import { resolveTableCellStyle } from "../table-styles.js";
import { resolvePivotTableStyle } from "../pivot-table-styles.js";
import { areCellStylesEqual, cloneCellStyle, mergeCellStyle, type CellStyle } from "../style.js";
import { deserializeSheet, serializeSheet } from "../serialization.js";
import { assertShapeObjectsWithConnectorsForSheet } from "../shape-connector-layout.js";
import {
  normalizeSheetDrawings,
  type SheetChartDrawing,
  type SheetDrawing,
} from "../sheet-drawings.js";
import { getSheetChartData } from "../sheet-charts.js";
import { createAddSheetCommand } from "./sheets.js";
import {
  getSheetOrThrow,
  invalidCommandPayload,
  parseCellKey,
  validateCommandPayload,
} from "./helpers.js";
import type {
  AddSheetCommand,
  MoveCellRangeDeltaCell,
  RemovePivotTableCommand,
  RestorePivotTableStateCommand,
  SetPivotTableCommand,
} from "./contracts.js";

function literal(value: FormulaValue): CellContent | undefined {
  return value === null
    ? undefined
    : isFormulaError(value)
      ? { kind: "error", error: value }
      : { kind: "literal", value };
}

function clone<Value>(value: Value): Value {
  return JSON.parse(JSON.stringify(value)) as Value;
}

function captureDeltaCell(sheet: Sheet, address: CellAddress): MoveCellRangeDeltaCell {
  const content = getCellContent(sheet, address);
  return {
    address: { row: address.row, column: address.column },
    content: content ? cloneCellContent(content) : null,
    style: cloneCellStyle(getCellStyle(sheet, address) as CellStyle | undefined) ?? null,
    namedStyle: cloneCellNamedStyleBinding(getCellNamedStyle(sheet, address)) ?? null,
    hyperlink: cloneCellHyperlink(getCellHyperlink(sheet, address)) ?? null,
    note: cloneCellNote(getCellNote(sheet, address)) ?? null,
    sparkline: cloneCellSparkline(getCellSparkline(sheet, address)) ?? null,
  };
}

function areDeltaCellsEqual(left: MoveCellRangeDeltaCell, right: MoveCellRangeDeltaCell): boolean {
  return (
    areCellContentsEqual(left.content ?? undefined, right.content ?? undefined) &&
    areCellStylesEqual(left.style ?? undefined, right.style ?? undefined) &&
    JSON.stringify(left.namedStyle) === JSON.stringify(right.namedStyle) &&
    JSON.stringify(left.hyperlink) === JSON.stringify(right.hyperlink) &&
    JSON.stringify(left.note) === JSON.stringify(right.note) &&
    JSON.stringify(left.sparkline) === JSON.stringify(right.sparkline)
  );
}

function applyDeltaCell(sheet: Sheet, delta: MoveCellRangeDeltaCell): boolean {
  let changed = false;
  changed = setCellContent(sheet, delta.address, delta.content) || changed;
  changed =
    setCellNamedStyle(
      sheet,
      delta.address,
      delta.style ?? undefined,
      delta.namedStyle ?? undefined,
    ) || changed;
  changed = setCellHyperlink(sheet, delta.address, delta.hyperlink) || changed;
  changed = setCellNote(sheet, delta.address, delta.note) || changed;
  changed = setCellSparkline(sheet, delta.address, delta.sparkline) || changed;
  return changed;
}

export function createSetPivotTableCommand(
  sheetId: string,
  table: SheetPivotTable,
  options: { overwrite?: boolean; chartId?: string; repairSource?: boolean } = {},
): SetPivotTableCommand {
  return {
    type: "setPivotTable",
    sheetId,
    table: validateCommandPayload("pivot", table, () =>
      normalizePivotTable({
        ...table,
        dataCache:
          table.sourceTableId === undefined || options.repairSource ? undefined : table.dataCache,
      }),
    ),
    overwrite: options.overwrite ?? false,
    ...(options.chartId ? { chartId: options.chartId } : {}),
    ...(options.repairSource !== undefined ? { repairSource: options.repairSource } : {}),
  };
}

function planAndApplySetPivot(
  workbook: Workbook,
  sheet: Sheet,
  command: SetPivotTableCommand,
): RestorePivotTableStateCommand | null {
  const table = normalizePivotTable(command.table);
  const existing = sheet.pivotTables?.find((item) => item.id === table.id);
  if (command.repairSource) delete table.dataCache;
  else if (
    table.sourceTableId !== undefined &&
    table.sourceTableId === existing?.sourceTableId &&
    table.sourceSheetId === existing.sourceSheetId
  ) {
    table.source = existing.source;
    table.dataCache = existing.dataCache;
  }
  if (
    typeof command.overwrite !== "boolean" ||
    (command.repairSource !== undefined && typeof command.repairSource !== "boolean") ||
    (command.chartId !== undefined && (!command.chartId || typeof command.chartId !== "string"))
  )
    throw invalidCommandPayload("pivot", command);
  if (sheet.properties.protected && (!existing || !sheet.protection?.pivotTables))
    throw invalidCommandPayload("protected", sheet.id);
  const source = table.consolidation ? undefined : resolvePivotTableSource(workbook, table);
  const result = buildPivotResult(workbook, table);
  const range = result.matrix.length
    ? {
        start: { ...table.anchor },
        end: {
          row: table.anchor.row + result.matrix.length - 1,
          column: table.anchor.column + result.matrix[0]!.length - 1,
        },
      }
    : getPivotTableRange({ ...table, outputRange: null });
  if (range.end.row >= MAX_SHEET_ROWS || range.end.column >= MAX_SHEET_COLUMNS)
    throw invalidCommandPayload("destination", range);
  if (
    (source
      ? [{ sheetId: source.sheet.id, range: source.range }]
      : getPivotSourceRanges(table)
    ).some((area) => area.sheetId === sheet.id && area.range && rangesIntersect(range, area.range))
  )
    throw invalidCommandPayload("sourceOverlap", range);
  if (sheet.mergedCells.some((merge) => rangesIntersect(merge, range)))
    throw invalidCommandPayload("merged", range);
  if (
    sheet.tables?.some((item) => rangesIntersect(item.range, range)) ||
    sheet.pivotTables?.some(
      (item) => item.id !== table.id && rangesIntersect(getPivotTableRange(item), range),
    )
  )
    throw invalidCommandPayload("tableOverlap", range);
  const evaluator = createWorkbookEvaluator(workbook, sheet.id);
  for (const [key, cell] of sheet.cells)
    if (cell.content?.kind === "formula") {
      const address = parseCellKey(key);
      evaluator.getComputedValue(address);
    }
  for (const spill of evaluator.getSpillProjections?.() ?? [])
    if (addressInRange(spill.address, range)) throw invalidCommandPayload("spill", spill.address);

  // Preflight overwrite checks without copying unrelated cells on the sheet.
  if (!result.matrix.length && !command.overwrite) {
    for (const [key, cell] of sheet.cells) {
      const address = parseCellKey(key);
      if (
        addressInRange(address, range) &&
        !(existing?.outputRange && addressInRange(address, existing.outputRange)) &&
        (cell.content || cell.note || cell.hyperlink || cell.sparkline)
      ) {
        throw invalidCommandPayload("overwrite", address);
      }
    }
  }
  if (result.matrix.length && !command.overwrite) {
    for (let rowIndex = 0; rowIndex < result.matrix.length; rowIndex += 1) {
      for (let columnIndex = 0; columnIndex < result.matrix[rowIndex]!.length; columnIndex += 1) {
        const address = {
          row: range.start.row + rowIndex,
          column: range.start.column + columnIndex,
        };
        if (existing?.outputRange && addressInRange(address, existing.outputRange)) continue;
        const previous = sheet.cells.get(createCellKey(address));
        if (previous?.content || previous?.sparkline || previous?.note || previous?.hyperlink) {
          throw invalidCommandPayload("overwrite", address);
        }
      }
    }
  }

  // Validate chart drawing changes before any live mutation.
  const previousDrawings = normalizeSheetDrawings(sheet.drawings);
  const nextDrawingsRaw = previousDrawings.map((drawing) =>
    drawing.kind === "chart" && drawing.chart.pivotTableId === table.id
      ? {
          ...drawing,
          chart: { ...drawing.chart, range: result.matrix.length ? range : null },
        }
      : drawing,
  );
  if (
    command.chartId &&
    !nextDrawingsRaw.some(
      (drawing) => drawing.kind === "chart" && drawing.chart.pivotTableId === table.id,
    )
  ) {
    if (nextDrawingsRaw.some((drawing) => drawing.id === command.chartId))
      throw invalidCommandPayload("chartId", command.chartId);
    const chart: SheetChartDrawing = {
      id: command.chartId,
      kind: "chart",
      name: table.name,
      anchor: {
        row: range.start.row,
        column: Math.min(MAX_SHEET_COLUMNS - 1, range.end.column + 2),
      },
      offsetX: 8,
      offsetY: 8,
      width: 480,
      height: 300,
      text: "",
      shape: "rectangle",
      fill: "#ffffff",
      stroke: "#d1d5db",
      strokeWidth: 1,
      color: "#111827",
      fontSize: 14,
      bold: false,
      italic: false,
      rotation: 0,
      chart: {
        pivotTableId: table.id,
        type: "column",
        range: result.matrix.length ? range : null,
        title: table.name,
        headerRow: true,
        headerColumn: true,
        seriesBy: "columns",
        legend: true,
        labels: false,
        stacked: false,
        showHidden: true,
      },
    };
    nextDrawingsRaw.push(chart);
  }
  const nextDrawings = normalizeSheetDrawings(nextDrawingsRaw);
  const drawingsChanged = JSON.stringify(previousDrawings) !== JSON.stringify(nextDrawings);
  if (drawingsChanged) {
    assertShapeObjectsWithConnectorsForSheet(nextDrawings, sheet);
  }

  // Stage exact cell deltas for existing?.outputRange union range ONLY.
  const stagedCells = new Map<string, MoveCellRangeDeltaCell>();
  const initialCells = new Map<string, MoveCellRangeDeltaCell>();
  const ensureCell = (address: CellAddress): MoveCellRangeDeltaCell => {
    const key = createCellKey(address);
    let current = stagedCells.get(key);
    if (!current) {
      const captured = captureDeltaCell(sheet, address);
      initialCells.set(key, captured);
      current = clone(captured);
      stagedCells.set(key, current);
    }
    return current;
  };

  if (existing?.outputRange) {
    for (const [key] of sheet.cells) {
      const address = parseCellKey(key);
      if (addressInRange(address, existing.outputRange)) {
        const entry = ensureCell(address);
        entry.content = null;
        entry.style = null;
        entry.namedStyle = null;
      }
    }
  }
  if (!result.matrix.length && command.overwrite) {
    for (const [key] of sheet.cells) {
      const address = parseCellKey(key);
      if (addressInRange(address, range)) {
        const entry = ensureCell(address);
        entry.content = null;
        entry.note = null;
        entry.hyperlink = null;
        entry.sparkline = null;
      }
    }
  }

  const useDataOnRows = table.dataOnRows === true && table.values.length > 0;
  const calcBase = Math.max(
    result.dataCache.headers.length,
    ...(table.groups?.map((group) => group.field + 1) ?? [0]),
  );
  const resolveMeasureFormat = (measure: SheetPivotTable["values"][number] | undefined) => {
    if (!measure) return undefined;
    if (measure.numberFormat) return measure.numberFormat;
    const calcField =
      measure.calculatedField !== undefined
        ? table.calculatedFields?.find(
            (entry) =>
              entry.name.trim().toLowerCase() === measure.calculatedField!.trim().toLowerCase(),
          )
        : measure.field >= calcBase
          ? table.calculatedFields?.[measure.field - calcBase]
          : undefined;
    if (calcField?.numberFormat) return calcField.numberFormat;
    const type = measure.display?.type;
    return type && (type.startsWith("percent") || type === "percentDiff")
      ? { kind: "custom" as const, code: "0.00%" }
      : undefined;
  };
  const presentation = getPivotPresentation(table);
  const reportStyle = resolvePivotTableStyle(workbook, table);
  const styledTable: SheetTable = {
    id: table.id,
    name: table.name,
    range: { ...range, start: { ...range.start, row: range.start.row + result.headerStart } },
    columns: [],
    style: reportStyle,
    headerRow: presentation.columnHeaders,
    totalRow: result.totalRow !== null,
    firstColumn: presentation.rowHeaders,
    lastColumn: result.totalColumnStart !== null,
    bandedRows: presentation.bandedRows,
    bandedColumns: presentation.bandedColumns,
    filterButton: false,
    filter: null,
  };
  result.matrix.forEach((row, rowIndex) =>
    row.forEach((value, columnIndex) => {
      const address = { row: range.start.row + rowIndex, column: range.start.column + columnIndex };
      const cell = ensureCell(address);
      const originalStyle = initialCells.get(createCellKey(address))?.style ?? undefined;
      const baseStyle =
        existing?.outputRange && addressInRange(address, existing.outputRange)
          ? undefined
          : originalStyle;
      const styledRow =
        rowIndex < result.headerRows
          ? styledTable.range.start.row
          : result.totalRow !== null && rowIndex >= result.totalRow
            ? styledTable.range.end.row
            : address.row;
      let style = mergeCellStyle(
        baseStyle,
        rowIndex < result.headerStart
          ? columnIndex < 2 && rowIndex < table.filters.length
            ? (reportStyle.elements[columnIndex === 0 ? "pageFieldLabels" : "pageFieldValues"]
                ?.style ?? (columnIndex === 0 ? { bold: true } : {}))
            : {}
          : (resolveTableCellStyle(styledTable, { ...address, row: styledRow }) ?? {}),
      );
      if (
        style &&
        result.totalRow !== null &&
        rowIndex > result.totalRow &&
        style.borderTop &&
        !baseStyle?.borderTop &&
        !reportStyle.elements.wholeTable?.innerHorizontal
      ) {
        delete style.borderTop;
      }
      if (columnIndex === 0 && result.rowIndents[rowIndex])
        style = mergeCellStyle(style, { indent: result.rowIndents[rowIndex] });
      if (result.subtotalRows.includes(rowIndex)) style = mergeCellStyle(style, { bold: true });
      if (
        rowIndex >= result.headerRows &&
        columnIndex >= result.rowLabelColumns &&
        table.values.length
      ) {
        const measureIndex = useDataOnRows
          ? result.rowMeasureIndices?.[rowIndex]
          : (columnIndex - result.rowLabelColumns) % table.values.length;
        const measure =
          measureIndex !== undefined && measureIndex !== null
            ? table.values[measureIndex]
            : undefined;
        const numberFormat = resolveMeasureFormat(measure);
        if (numberFormat) style = mergeCellStyle(style, { numberFormat });
      }
      cell.style = style && Object.keys(style).length ? style : null;
      cell.namedStyle = null;
      cell.content = literal(value) ?? null;
    }),
  );

  const nextTable: SheetPivotTable = {
    ...table,
    ...(source ? { source: source.range } : {}),
    outputRange: result.matrix.length ? range : null,
    dataCache: result.dataCache,
    groups: result.groups,
    resultLayout: {
      labelColumns: result.rowLabelColumns,
      dataRows: result.dataRows,
      valueRows: result.rowMembers.flatMap((members, row) => (members === null ? [] : [row])),
      rowLabels: result.rowLabels,
      rowFieldIndices: result.rowFieldIndices,
      ...(result.rowMeasureIndices ? { rowMeasureIndices: result.rowMeasureIndices } : {}),
      ...((table.reportLayout || useDataOnRows) && result.headerRows > 0
        ? { headerRows: result.headerRows, seriesLabels: result.seriesLabels }
        : {}),
    },
  };
  const previousPivotTables = normalizePivotTables(sheet.pivotTables);
  const nextPivotTables = existing
    ? previousPivotTables.map((item) => (item.id === table.id ? nextTable : item))
    : [...previousPivotTables, nextTable];
  const pivotsChanged =
    JSON.stringify(previousPivotTables) !== JSON.stringify(normalizePivotTables(nextPivotTables));

  const previousCells: MoveCellRangeDeltaCell[] = [];
  let cellsChanged = false;
  for (const [key, nextCell] of stagedCells) {
    const prevCell = initialCells.get(key)!;
    if (applyDeltaCell(sheet, nextCell)) {
      cellsChanged = true;
      previousCells.push(prevCell);
    } else if (!areDeltaCellsEqual(prevCell, nextCell)) {
      cellsChanged = true;
      previousCells.push(prevCell);
    }
  }
  if (pivotsChanged) {
    sheet.pivotTables = normalizePivotTables(nextPivotTables);
  }
  if (drawingsChanged) {
    sheet.drawings = nextDrawings;
  }

  if (!cellsChanged && !pivotsChanged && !drawingsChanged) return null;

  return {
    type: "restorePivotTableState",
    sheetId: sheet.id,
    pivotTables: previousPivotTables,
    ...(previousCells.length ? { cells: previousCells } : {}),
    ...(drawingsChanged ? { drawings: previousDrawings } : {}),
  };
}

export function analyzePivotTable(workbook: Workbook, table: SheetPivotTable) {
  return buildPivotResult(workbook, table);
}

export function applySetPivotTableCommand(
  workbook: Workbook,
  command: SetPivotTableCommand,
): RestorePivotTableStateCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  return validateCommandPayload("pivot", command.table, () =>
    planAndApplySetPivot(workbook, sheet, command),
  );
}

export function createPivotSheetCommand(
  workbook: Workbook,
  table: SheetPivotTable,
  options: { id: string; name?: string; chartId?: string },
): AddSheetCommand {
  const command = createAddSheetCommand(workbook, options);
  const sheet = deserializeSheet(command.sheet);
  const shadow: Workbook = {
    ...workbook,
    sheets: new Map([...workbook.sheets, [sheet.id, sheet]]),
  };
  applySetPivotTableCommand(
    shadow,
    createSetPivotTableCommand(sheet.id, table, { chartId: options.chartId }),
  );
  command.sheet = serializeSheet(sheet);
  return command;
}

export function createRemovePivotTableCommand(
  sheetId: string,
  tableId: string,
  clearOutput = false,
): RemovePivotTableCommand {
  return { type: "removePivotTable", sheetId, tableId, clearOutput };
}

export function applyRemovePivotTableCommand(
  workbook: Workbook,
  command: RemovePivotTableCommand,
): RestorePivotTableStateCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const table = sheet.pivotTables?.find((item) => item.id === command.tableId);
  if (!table) return null;
  if (typeof command.clearOutput !== "boolean")
    throw invalidCommandPayload("clearOutput", command.clearOutput);

  const previousPivotTables = normalizePivotTables(sheet.pivotTables);
  const nextPivotTables = previousPivotTables.filter((item) => item.id !== table.id);

  // Compute updated chart caches while original pivot cells are still present.
  const evaluator = createWorkbookEvaluator(workbook, sheet.id);
  const previousDrawings = normalizeSheetDrawings(sheet.drawings);
  const nextDrawings = normalizeSheetDrawings(
    previousDrawings
      .filter(
        (drawing) =>
          !(
            drawing.kind === "slicer" &&
            "pivotTableId" in drawing.slicer &&
            drawing.slicer.pivotTableId === table.id &&
            (!drawing.slicer.sourceSheetId || drawing.slicer.sourceSheetId === sheet.id)
          ),
      )
      .map((drawing) => {
        if (drawing.kind !== "chart" || drawing.chart.pivotTableId !== table.id) return drawing;
        const { pivotTableId: _pivotId, ...chart } = drawing.chart;
        return {
          ...drawing,
          chart: { ...chart, dataCache: getSheetChartData(sheet, drawing.chart, evaluator) },
        };
      }),
  );
  const drawingsChanged = JSON.stringify(previousDrawings) !== JSON.stringify(nextDrawings);

  const previousCells: MoveCellRangeDeltaCell[] = [];
  if (command.clearOutput && table.outputRange) {
    const targetAddresses: CellAddress[] = [];
    for (const [key] of sheet.cells) {
      const address = parseCellKey(key);
      if (addressInRange(address, table.outputRange)) {
        targetAddresses.push(address);
      }
    }
    for (const address of targetAddresses) {
      const prev = captureDeltaCell(sheet, address);
      if (prev.content !== null || prev.style !== null || prev.namedStyle !== null) {
        setCellContent(sheet, address, null);
        setCellNamedStyle(sheet, address, undefined, null);
        previousCells.push(prev);
      }
    }
  }

  sheet.pivotTables = nextPivotTables;
  if (drawingsChanged) {
    sheet.drawings = nextDrawings;
  }

  return {
    type: "restorePivotTableState",
    sheetId: sheet.id,
    pivotTables: previousPivotTables,
    ...(previousCells.length ? { cells: previousCells } : {}),
    ...(drawingsChanged ? { drawings: previousDrawings } : {}),
  };
}

export function applyRestorePivotTableStateCommand(
  workbook: Workbook,
  command: RestorePivotTableStateCommand,
): RestorePivotTableStateCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const nextPivotTables = normalizePivotTables(command.pivotTables);

  let nextDrawings: SheetDrawing[] | undefined;
  if (command.drawings !== undefined) {
    if (!Array.isArray(command.drawings)) {
      throw invalidCommandPayload("drawings", command.drawings);
    }
    nextDrawings = normalizeSheetDrawings(command.drawings);
    assertShapeObjectsWithConnectorsForSheet(nextDrawings, sheet);
  }

  const normalizedCells: MoveCellRangeDeltaCell[] = [];
  if (command.cells !== undefined) {
    if (!Array.isArray(command.cells)) {
      throw invalidCommandPayload("cells", command.cells);
    }
    const seenKeys = new Set<string>();
    for (const entry of command.cells) {
      if (
        !entry ||
        typeof entry !== "object" ||
        !entry.address ||
        !isCellAddressInBounds(entry.address)
      ) {
        throw invalidCommandPayload("cells", entry);
      }
      const key = createCellKey(entry.address);
      if (seenKeys.has(key)) {
        throw invalidCommandPayload("cells", entry);
      }
      seenKeys.add(key);
      const content = entry.content === null ? null : (normalizeCellContent(entry.content) ?? null);
      normalizedCells.push({
        address: { row: entry.address.row, column: entry.address.column },
        content,
        style: entry.style ? clone(entry.style) : null,
        namedStyle: entry.namedStyle ? clone(entry.namedStyle) : null,
        hyperlink: entry.hyperlink ? clone(entry.hyperlink) : null,
        note: entry.note ? clone(entry.note) : null,
        sparkline: entry.sparkline ? clone(entry.sparkline) : null,
      });
    }
  }

  const previousPivotTables = normalizePivotTables(sheet.pivotTables);
  const previousDrawings =
    nextDrawings !== undefined ? normalizeSheetDrawings(sheet.drawings) : undefined;
  const previousCells = normalizedCells.map((entry) => captureDeltaCell(sheet, entry.address));

  let changed = false;
  const inverseCells: MoveCellRangeDeltaCell[] = [];
  for (let index = 0; index < normalizedCells.length; index += 1) {
    const nextCell = normalizedCells[index]!;
    const prevCell = previousCells[index]!;
    if (applyDeltaCell(sheet, nextCell)) {
      changed = true;
      inverseCells.push(prevCell);
    }
  }
  if (JSON.stringify(previousPivotTables) !== JSON.stringify(nextPivotTables)) {
    sheet.pivotTables = nextPivotTables;
    changed = true;
  }
  if (
    nextDrawings !== undefined &&
    JSON.stringify(previousDrawings) !== JSON.stringify(nextDrawings)
  ) {
    sheet.drawings = nextDrawings;
    changed = true;
  }

  if (!changed) return null;

  return {
    type: "restorePivotTableState",
    sheetId: sheet.id,
    pivotTables: previousPivotTables,
    ...(inverseCells.length ? { cells: inverseCells } : {}),
    ...(nextDrawings !== undefined && previousDrawings ? { drawings: previousDrawings } : {}),
  };
}

/** A single add-sheet command preserves one-step undo/redo for Show Details. */
export function createPivotDetailsSheetCommand(
  workbook: Workbook,
  sheetId: string,
  tableId: string,
  address: CellAddress,
  options?: Parameters<typeof createAddSheetCommand>[1],
): AddSheetCommand {
  const table = getSheetOrThrow(workbook, sheetId).pivotTables?.find((item) => item.id === tableId);
  if (!table) throw new RangeError("Missing pivot table.");
  const details = getPivotDetails(workbook, table, address);
  if (details.records.length + 1 > MAX_SHEET_ROWS || details.headers.length > MAX_SHEET_COLUMNS)
    throw new RangeError("Pivot details exceed sheet bounds.");
  const command = createAddSheetCommand(workbook, options);
  const sheet = deserializeSheet(command.sheet);
  details.headers.forEach((header, column) =>
    setCellContent(sheet, { row: 0, column }, { kind: "literal", value: header }),
  );
  // Cached rows remain usable after invalidation, but live formatting must not sample stale columns.
  let ordinarySource: ReturnType<typeof resolvePivotTableSource> | undefined;
  if (!table.consolidation) {
    try {
      ordinarySource = resolvePivotTableSource(workbook, table);
    } catch {
      ordinarySource = undefined;
    }
  }
  const formats = details.headers.map((_, field) => {
    const area = table.consolidation?.ranges[0];
    const sourceSheet = area ? workbook.sheets.get(area.sheetId) : ordinarySource?.sheet;
    const range = area ? area.range : ordinarySource?.range;
    if (!sourceSheet || !range || (table.consolidation && field > 2)) return undefined;
    const address = table.consolidation
      ? {
          row: range.start.row + (field === 1 ? 0 : 1),
          column: range.start.column + (field === 0 ? 0 : 1),
        }
      : { row: range.start.row + 1, column: range.start.column + field };
    return getCellStyle(sourceSheet, address)?.numberFormat;
  });
  details.records.forEach((record, row) =>
    record.forEach((value, column) => {
      const address = { row: row + 1, column };
      setCellContent(sheet, address, literal(value));
      const numberFormat = formats[column];
      if (typeof value === "number" && numberFormat) setCellStyle(sheet, address, { numberFormat });
    }),
  );
  return { ...command, sheet: serializeSheet(sheet) };
}

/** Grouping changes only axis membership; source cells and measure values remain intact. */
export function createGroupPivotFieldCommand(
  sheetId: string,
  table: SheetPivotTable,
  group: PivotFieldGroup,
): SetPivotTableCommand {
  const targetField = group.baseField ?? group.field;
  if (
    ![
      ...table.rowFields,
      ...table.columnFields,
      ...table.filters.map((filter) => filter.field),
    ].includes(targetField)
  )
    throw new RangeError("Select a pivot dimension field to group.");
  const next = {
    ...table,
    groups: [
      ...(table.groups ?? []).filter(
        (item) =>
          item.field !== group.field ||
          (group.baseField !== undefined &&
            item.baseField !== undefined &&
            item.kind === "date" &&
            group.kind === "date" &&
            item.unit !== group.unit),
      ),
      group,
    ],
    axisFilters: table.axisFilters?.filter((filter) => filter.field !== group.field),
    filters: table.filters.map((filter) =>
      filter.field === group.field ? { ...filter, all: true, values: [] } : filter,
    ),
  };
  return createSetPivotTableCommand(sheetId, next);
}

export function createUngroupPivotFieldCommand(
  sheetId: string,
  table: SheetPivotTable,
  field: number,
): SetPivotTableCommand {
  const removed = (table.groups ?? []).filter(
    (group) => group.field === field || group.baseField === field,
  );
  if (!removed.length) throw new RangeError("This pivot field is not grouped.");
  const removedVirtualFields = new Set(
    removed
      .filter((group) => group.baseField !== undefined && group.field !== group.baseField)
      .map((group) => group.field),
  );
  const clearedFields = new Set([field, ...removedVirtualFields]);
  return createSetPivotTableCommand(sheetId, {
    ...table,
    groups: table.groups!.filter((group) => group.field !== field && group.baseField !== field),
    rowFields: table.rowFields.filter((f) => !removedVirtualFields.has(f)),
    columnFields: table.columnFields.filter((f) => !removedVirtualFields.has(f)),
    sortFields: table.sortFields?.filter((rule) => !removedVirtualFields.has(rule.field)),
    axisFilters: table.axisFilters?.filter((filter) => !clearedFields.has(filter.field)),
    filters: table.filters
      .filter((filter) => !removedVirtualFields.has(filter.field))
      .map((filter) => (filter.field === field ? { ...filter, all: true, values: [] } : filter)),
  });
}
