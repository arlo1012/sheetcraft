import { getFormulaAst } from "../formula/parser.js";
import {
  getConditionalFormatFormulaSources,
  restoreConditionalFormatFormulaSources,
} from "../formula/workbook-references.js";
import { capturePivotTables, normalizePivotTables, restorePivotTables } from "../pivot-tables.js";
import { assertShapeObjectsWithConnectorsForSheet } from "../shape-connector-layout.js";
import { normalizeSheetDrawings, type SheetDrawing } from "../sheet-drawings.js";
import { cloneCellSparkline } from "../sparklines.js";
import { cloneCellStyle, type CellStyle } from "../style.js";
import {
  getTableCalculatedColumnFormulaSources,
  restoreTableCalculatedColumnFormulaSources,
  type TableCalculatedColumnFormulaSource,
} from "../table-calculated-column-references.js";
import {
  areCellContentsEqual,
  areCellThreadedCommentsEqual,
  cloneCellContent,
  cloneCellHyperlink,
  cloneCellNamedStyleBinding,
  cloneCellNote,
  cloneCellThreadedComments,
  createCellKey,
  createSheetSparseState,
  getCellContent,
  getCellHyperlink,
  getCellNamedStyle,
  getCellNote,
  getCellSparkline,
  getCellStyle,
  getCellThreadedComments,
  isCellAddressInBounds,
  setCellContent,
  setCellHyperlink,
  setCellNamedStyle,
  setCellNote,
  setCellSparkline,
  setCellThreadedComments,
  type CellAddress,
  type Sheet,
  type SheetTable,
  type Workbook,
} from "../workbook.js";
import {
  applyCellShiftCommand,
  applyRestoreCellShiftCommand,
  applyRestoreCellShiftDeltaCommand,
} from "./cell-shift.js";
import type {
  ConditionalFormatFormulaSourceRestore,
  DeleteCellsCommand,
  FormulaSourceRestore,
  InsertCellsCommand,
  RestoreCellShiftCommand,
  RestoreCellShiftDeltaCommand,
  RestoreTableEditCellDelta,
  RestoreTableEditCommand,
  RestoreTableEditStep,
  RestoreTableTransactionCommand,
} from "./contracts.js";
import {
  assertCellRange,
  getSheetOrThrow,
  invalidCommandPayload,
  normalizeRange,
} from "./helpers.js";

function clone<Value>(value: Value): Value {
  return JSON.parse(JSON.stringify(value)) as Value;
}

export function createRestoreTableTransactionCommand(
  workbook: Workbook,
): RestoreTableTransactionCommand {
  return {
    type: "restoreTableTransaction",
    states: [...workbook.sheets.values()].map((sheet) => ({
      sheetId: sheet.id,
      state: createSheetSparseState(sheet),
    })),
    tableStyles: clone(workbook.tableStyles ?? []),
    ...(workbook.defaultTableStyleId ? { defaultTableStyleId: workbook.defaultTableStyleId } : {}),
    pivotTableStyles: clone(workbook.pivotTableStyles ?? []),
    ...(workbook.defaultPivotTableStyleId
      ? { defaultPivotTableStyleId: workbook.defaultPivotTableStyleId }
      : {}),
    definedNames: clone([...workbook.definedNames.values()]),
  };
}

export function captureTableEditCellDelta(
  sheet: Sheet,
  address: CellAddress,
): RestoreTableEditCellDelta {
  const content = getCellContent(sheet, address);
  return {
    sheetId: sheet.id,
    address: { row: address.row, column: address.column },
    content: content ? cloneCellContent(content) : null,
    style: cloneCellStyle(getCellStyle(sheet, address) as CellStyle | undefined) ?? null,
    namedStyle: cloneCellNamedStyleBinding(getCellNamedStyle(sheet, address)) ?? null,
    hyperlink: cloneCellHyperlink(getCellHyperlink(sheet, address)) ?? null,
    note: cloneCellNote(getCellNote(sheet, address)) ?? null,
    threadedComments: cloneCellThreadedComments(getCellThreadedComments(sheet, address)) ?? null,
    sparkline: cloneCellSparkline(getCellSparkline(sheet, address)) ?? null,
  };
}

function areCellDeltasEqual(
  left: RestoreTableEditCellDelta,
  right: RestoreTableEditCellDelta,
): boolean {
  return (
    areCellContentsEqual(left.content ?? undefined, right.content ?? undefined) &&
    JSON.stringify(left.style) === JSON.stringify(right.style) &&
    JSON.stringify(left.namedStyle) === JSON.stringify(right.namedStyle) &&
    JSON.stringify(left.hyperlink) === JSON.stringify(right.hyperlink) &&
    JSON.stringify(left.note) === JSON.stringify(right.note) &&
    areCellThreadedCommentsEqual(left.threadedComments, right.threadedComments) &&
    JSON.stringify(left.sparkline) === JSON.stringify(right.sparkline)
  );
}

function applyRestoreTableEditCellDelta(sheet: Sheet, delta: RestoreTableEditCellDelta): boolean {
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
  if ("threadedComments" in delta) {
    changed = setCellThreadedComments(sheet, delta.address, delta.threadedComments) || changed;
  }
  changed = setCellSparkline(sheet, delta.address, delta.sparkline) || changed;
  return changed;
}

function deltaKey(sheetId: string, address: CellAddress): string {
  return `${sheetId}\0${address.row}:${address.column}`;
}

export type TableEditTransaction = {
  captureSheetTables(sheetId: string): void;
  captureCell(sheet: Sheet, address: CellAddress): void;
  recordCellDelta(delta: RestoreTableEditCellDelta): void;
  recordFormulaEdit(sheetId: string, address: CellAddress, previousSource: string): void;
  trackCalculatedColumnFormulas(): void;
  captureSheetDrawings(sheet: Sheet): void;
  captureTableStyles(): void;
  recordShift(
    command:
      | InsertCellsCommand
      | DeleteCellsCommand
      | RestoreCellShiftCommand
      | RestoreCellShiftDeltaCommand
      | null,
    tableHeaderAdjustmentId?: string,
  ): void;
  finish(): RestoreTableEditCommand | null;
};

export function beginTableEditTransaction(workbook: Workbook): TableEditTransaction {
  const initialTables = new Map<string, SheetTable[]>();
  const initialDrawings = new Map<string, SheetDrawing[]>();
  const initialFormulas = new Map<string, FormulaSourceRestore>();
  let initialCalcFormulas: TableCalculatedColumnFormulaSource[] | undefined;
  let initialTableStyles:
    | { styles: NonNullable<Workbook["tableStyles"]>; defaultId: string | undefined }
    | undefined;

  let currentCellMap = new Map<string, RestoreTableEditCellDelta>();
  const steps: RestoreTableEditStep[] = [];

  return {
    captureSheetTables(sheetId: string) {
      if (initialTables.has(sheetId)) return;
      const sheet = getSheetOrThrow(workbook, sheetId);
      initialTables.set(sheetId, clone(sheet.tables ?? []));
    },
    captureCell(sheet: Sheet, address: CellAddress) {
      const key = deltaKey(sheet.id, address);
      if (currentCellMap.has(key)) return;
      currentCellMap.set(key, captureTableEditCellDelta(sheet, address));
    },
    recordCellDelta(delta: RestoreTableEditCellDelta) {
      const key = deltaKey(delta.sheetId, delta.address);
      if (currentCellMap.has(key)) return;
      currentCellMap.set(key, clone(delta));
    },
    recordFormulaEdit(sheetId: string, address: CellAddress, previousSource: string) {
      const key = deltaKey(sheetId, address);
      if (initialFormulas.has(key)) return;
      initialFormulas.set(key, {
        sheetId,
        address: { row: address.row, column: address.column },
        source: previousSource,
      });
    },
    trackCalculatedColumnFormulas() {
      if (initialCalcFormulas === undefined) {
        initialCalcFormulas = getTableCalculatedColumnFormulaSources(workbook);
      }
    },
    captureSheetDrawings(sheet: Sheet) {
      if (initialDrawings.has(sheet.id)) return;
      initialDrawings.set(sheet.id, clone(sheet.drawings ?? []));
    },
    captureTableStyles() {
      if (initialTableStyles === undefined) {
        initialTableStyles = {
          styles: clone(workbook.tableStyles ?? []),
          defaultId: workbook.defaultTableStyleId,
        };
      }
    },
    recordShift(command, tableHeaderAdjustmentId) {
      if (!command) return;
      if (currentCellMap.size > 0) {
        steps.push({ kind: "cells", cells: [...currentCellMap.values()] });
        currentCellMap = new Map();
      }
      steps.push({
        kind: "shift",
        command,
        ...(tableHeaderAdjustmentId !== undefined ? { tableHeaderAdjustmentId } : {}),
      });
    },
    finish(): RestoreTableEditCommand | null {
      const hasShifts = steps.length > 0;
      let cellDeltas: RestoreTableEditCellDelta[] | undefined;
      let orderedSteps: RestoreTableEditStep[] | undefined;

      if (hasShifts) {
        if (currentCellMap.size > 0) {
          steps.push({ kind: "cells", cells: [...currentCellMap.values()] });
          currentCellMap = new Map();
        }
        orderedSteps = steps.reverse();
      } else if (currentCellMap.size > 0) {
        const changedCells: RestoreTableEditCellDelta[] = [];
        for (const delta of currentCellMap.values()) {
          const sheet = workbook.sheets.get(delta.sheetId);
          if (
            !sheet ||
            !areCellDeltasEqual(delta, captureTableEditCellDelta(sheet, delta.address))
          ) {
            changedCells.push(delta);
          }
        }
        if (changedCells.length > 0) cellDeltas = changedCells;
      }

      const sheetTables: Array<{ sheetId: string; tables: SheetTable[] }> = [];
      for (const [sheetId, previous] of initialTables) {
        const sheet = workbook.sheets.get(sheetId);
        if (!sheet) continue;
        if (hasShifts || JSON.stringify(sheet.tables ?? []) !== JSON.stringify(previous)) {
          sheetTables.push({ sheetId, tables: previous });
        }
      }

      const workbookFormulaSources: FormulaSourceRestore[] = [];
      for (const entry of initialFormulas.values()) {
        const sheet = workbook.sheets.get(entry.sheetId);
        const current = sheet ? getCellContent(sheet, entry.address) : null;
        if (current?.kind !== "formula" || current.formula.source !== entry.source) {
          workbookFormulaSources.push(entry);
        }
      }

      let tableCalculatedColumnFormulaSources: TableCalculatedColumnFormulaSource[] | undefined;
      if (initialCalcFormulas) {
        const currentByKey = new Map(
          getTableCalculatedColumnFormulaSources(workbook).map((entry) => [
            `${entry.sheetId}\0${entry.tableId}\0${entry.columnId}`,
            entry.source,
          ]),
        );
        const changedCalc = initialCalcFormulas.filter(
          (entry) =>
            currentByKey.get(`${entry.sheetId}\0${entry.tableId}\0${entry.columnId}`) !==
            entry.source,
        );
        if (changedCalc.length > 0) tableCalculatedColumnFormulaSources = changedCalc;
      }

      const drawings: Array<{ sheetId: string; drawings: SheetDrawing[] }> = [];
      for (const [sheetId, previous] of initialDrawings) {
        const sheet = workbook.sheets.get(sheetId);
        if (!sheet) continue;
        if (JSON.stringify(sheet.drawings ?? []) !== JSON.stringify(previous)) {
          drawings.push({ sheetId, drawings: previous });
        }
      }

      let tableStyles: NonNullable<Workbook["tableStyles"]> | undefined;
      let defaultTableStyleId: string | null | undefined;
      if (initialTableStyles) {
        if (
          JSON.stringify(workbook.tableStyles ?? []) !== JSON.stringify(initialTableStyles.styles)
        ) {
          tableStyles = initialTableStyles.styles;
        }
        if (workbook.defaultTableStyleId !== initialTableStyles.defaultId) {
          defaultTableStyleId = initialTableStyles.defaultId ?? null;
        }
      }

      if (
        !orderedSteps &&
        !cellDeltas &&
        sheetTables.length === 0 &&
        workbookFormulaSources.length === 0 &&
        !tableCalculatedColumnFormulaSources &&
        drawings.length === 0 &&
        tableStyles === undefined &&
        defaultTableStyleId === undefined
      ) {
        return null;
      }

      return {
        type: "restoreTableEdit",
        ...(sheetTables.length > 0 ? { sheetTables } : {}),
        ...(cellDeltas ? { cellDeltas } : {}),
        ...(orderedSteps ? { steps: orderedSteps } : {}),
        ...(workbookFormulaSources.length > 0 ? { workbookFormulaSources } : {}),
        ...(tableCalculatedColumnFormulaSources ? { tableCalculatedColumnFormulaSources } : {}),
        ...(drawings.length > 0 ? { drawings } : {}),
        ...(tableStyles !== undefined ? { tableStyles } : {}),
        ...(defaultTableStyleId !== undefined ? { defaultTableStyleId } : {}),
      };
    },
  };
}

function validateCellDeltas(
  workbook: Workbook,
  deltas: readonly RestoreTableEditCellDelta[],
  field: string,
): void {
  if (!Array.isArray(deltas)) throw invalidCommandPayload(field, deltas);
  for (const delta of deltas) {
    if (!delta || typeof delta !== "object") throw invalidCommandPayload(field, delta);
    getSheetOrThrow(workbook, delta.sheetId);
    if (!delta.address || !isCellAddressInBounds(delta.address)) {
      throw invalidCommandPayload(`${field}.address`, delta.address);
    }
  }
}

function captureWorkbookFormulaSourcesForTargets(
  workbook: Workbook,
  targets: readonly FormulaSourceRestore[],
): FormulaSourceRestore[] {
  const captured: FormulaSourceRestore[] = [];
  for (const entry of targets) {
    const sheet = getSheetOrThrow(workbook, entry.sheetId);
    const content = getCellContent(sheet, entry.address);
    if (content?.kind === "formula") {
      captured.push({
        sheetId: entry.sheetId,
        address: { row: entry.address.row, column: entry.address.column },
        source: content.formula.source,
      });
    }
  }
  return captured;
}

function applyWorkbookFormulaSources(
  workbook: Workbook,
  sources: readonly FormulaSourceRestore[],
): boolean {
  let changed = false;
  for (const entry of sources) {
    const sheet = getSheetOrThrow(workbook, entry.sheetId);
    const current = getCellContent(sheet, entry.address);
    if (current?.kind !== "formula" || current.formula.source === entry.source) continue;
    if (
      setCellContent(sheet, entry.address, { kind: "formula", formula: { source: entry.source } })
    ) {
      changed = true;
    }
  }
  return changed;
}

function applyShiftStep(
  workbook: Workbook,
  command:
    | InsertCellsCommand
    | DeleteCellsCommand
    | RestoreCellShiftCommand
    | RestoreCellShiftDeltaCommand,
  tableHeaderAdjustmentId?: string,
):
  | InsertCellsCommand
  | DeleteCellsCommand
  | RestoreCellShiftCommand
  | RestoreCellShiftDeltaCommand
  | null {
  switch (command.type) {
    case "insertCells":
    case "deleteCells":
      return applyCellShiftCommand(
        workbook,
        command,
        tableHeaderAdjustmentId !== undefined ? { tableHeaderAdjustmentId } : undefined,
      );
    case "restoreCellShift":
      return applyRestoreCellShiftCommand(workbook, command);
    case "restoreCellShiftDelta":
      return applyRestoreCellShiftDeltaCommand(workbook, command);
  }
}

export function applyRestoreTableEditCommand(
  workbook: Workbook,
  command: RestoreTableEditCommand,
): RestoreTableEditCommand | null {
  if (command.sheetTables !== undefined) {
    if (!Array.isArray(command.sheetTables)) {
      throw invalidCommandPayload("sheetTables", command.sheetTables);
    }
    for (const entry of command.sheetTables) {
      if (!entry || typeof entry !== "object" || !Array.isArray(entry.tables)) {
        throw invalidCommandPayload("sheetTables", entry);
      }
      getSheetOrThrow(workbook, entry.sheetId);
      for (const table of entry.tables) {
        if (!table || typeof table !== "object") throw invalidCommandPayload("sheetTables", table);
        assertCellRange(normalizeRange(table.range));
      }
    }
  }
  if (command.cellDeltas !== undefined) {
    validateCellDeltas(workbook, command.cellDeltas, "cellDeltas");
  }
  if (command.steps !== undefined) {
    if (!Array.isArray(command.steps)) throw invalidCommandPayload("steps", command.steps);
    for (const step of command.steps) {
      if (!step || typeof step !== "object") throw invalidCommandPayload("steps", step);
      if (step.kind === "cells") {
        validateCellDeltas(workbook, step.cells, "steps.cells");
      } else if (step.kind === "shift") {
        if (
          !step.command ||
          typeof step.command !== "object" ||
          (step.command.type !== "insertCells" &&
            step.command.type !== "deleteCells" &&
            step.command.type !== "restoreCellShift" &&
            step.command.type !== "restoreCellShiftDelta")
        ) {
          throw invalidCommandPayload("steps.shift", step.command);
        }
        getSheetOrThrow(workbook, step.command.sheetId);
      } else {
        throw invalidCommandPayload("steps", step);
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
        typeof entry.source !== "string" ||
        !entry.address ||
        !isCellAddressInBounds(entry.address) ||
        !getFormulaAst(entry.source)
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
          typeof entry.source !== "string" ||
          !getFormulaAst(entry.source),
      )
    ) {
      throw invalidCommandPayload(
        "tableCalculatedColumnFormulaSources",
        command.tableCalculatedColumnFormulaSources,
      );
    }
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
  const normalizedDrawings: Array<{ sheet: Sheet; drawings: SheetDrawing[] }> = [];
  if (command.drawings !== undefined) {
    if (!Array.isArray(command.drawings)) {
      throw invalidCommandPayload("drawings", command.drawings);
    }
    for (const entry of command.drawings) {
      if (!entry || typeof entry !== "object" || !Array.isArray(entry.drawings)) {
        throw invalidCommandPayload("drawings", entry);
      }
      const sheet = getSheetOrThrow(workbook, entry.sheetId);
      const drawings = normalizeSheetDrawings(entry.drawings);
      assertShapeObjectsWithConnectorsForSheet(drawings, sheet);
      normalizedDrawings.push({ sheet, drawings });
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

  let changed = false;
  const redoSheetTables = command.sheetTables?.map((entry) => ({
    sheetId: entry.sheetId,
    tables: clone(getSheetOrThrow(workbook, entry.sheetId).tables ?? []),
  }));
  const redoDrawings = normalizedDrawings.map(({ sheet }) => ({
    sheetId: sheet.id,
    drawings: clone(sheet.drawings ?? []),
  }));
  const redoPivotTables = command.pivotTables
    ? capturePivotTables(workbook).filter((entry) =>
        command.pivotTables!.some((target) => target.sheetId === entry.sheetId),
      )
    : undefined;
  const redoTableStyles =
    command.tableStyles !== undefined ? clone(workbook.tableStyles ?? []) : undefined;
  const redoDefaultTableStyleId =
    command.defaultTableStyleId !== undefined ? (workbook.defaultTableStyleId ?? null) : undefined;
  const redoPivotTableStyles =
    command.pivotTableStyles !== undefined ? clone(workbook.pivotTableStyles ?? []) : undefined;
  const redoDefaultPivotTableStyleId =
    command.defaultPivotTableStyleId !== undefined
      ? (workbook.defaultPivotTableStyleId ?? null)
      : undefined;
  const redoDefinedNames =
    command.definedNames !== undefined ? clone([...workbook.definedNames.values()]) : undefined;

  let redoCellDeltas: RestoreTableEditCellDelta[] | undefined;
  let redoWorkbookFormulaSources: FormulaSourceRestore[] | undefined;
  let redoCalcSources: TableCalculatedColumnFormulaSource[] | undefined;
  let redoCfSources: ConditionalFormatFormulaSourceRestore[] | undefined;
  const redoSteps: RestoreTableEditStep[] = [];

  const captureAndApplyFormulaSources = () => {
    if (command.workbookFormulaSources?.length) {
      redoWorkbookFormulaSources = captureWorkbookFormulaSourcesForTargets(
        workbook,
        command.workbookFormulaSources,
      );
      changed = applyWorkbookFormulaSources(workbook, command.workbookFormulaSources) || changed;
    }
    if (command.tableCalculatedColumnFormulaSources?.length) {
      const beforeCalc = getTableCalculatedColumnFormulaSources(workbook);
      const calcChanged = restoreTableCalculatedColumnFormulaSources(
        workbook,
        command.tableCalculatedColumnFormulaSources,
      );
      if (calcChanged) {
        changed = true;
        const targetKeys = new Set(
          command.tableCalculatedColumnFormulaSources.map(
            (entry) => `${entry.sheetId}\0${entry.tableId}\0${entry.columnId}`,
          ),
        );
        redoCalcSources = beforeCalc.filter((entry) =>
          targetKeys.has(`${entry.sheetId}\0${entry.tableId}\0${entry.columnId}`),
        );
      }
    }
    if (command.conditionalFormatFormulaSources?.length) {
      const beforeCf = getConditionalFormatFormulaSources(workbook);
      restoreConditionalFormatFormulaSources(workbook, command.conditionalFormatFormulaSources);
      const afterCf = getConditionalFormatFormulaSources(workbook);
      if (JSON.stringify(beforeCf) !== JSON.stringify(afterCf)) {
        changed = true;
        const targetKeys = new Set(
          command.conditionalFormatFormulaSources.map(
            (entry) => `${entry.sheetId}\0${entry.ruleId}\0${entry.formulaIndex ?? 0}`,
          ),
        );
        redoCfSources = beforeCf.filter((entry) =>
          targetKeys.has(`${entry.sheetId}\0${entry.ruleId}\0${entry.formulaIndex ?? 0}`),
        );
      }
    }
  };

  if (!command.steps?.length) {
    if (command.cellDeltas?.length) {
      const seen = new Set<string>();
      redoCellDeltas = [];
      for (const delta of command.cellDeltas) {
        const key = `${delta.sheetId}\0${createCellKey(delta.address)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        redoCellDeltas.push(
          captureTableEditCellDelta(getSheetOrThrow(workbook, delta.sheetId), delta.address),
        );
      }
    }
    if (command.workbookFormulaSources?.length) {
      redoWorkbookFormulaSources = captureWorkbookFormulaSourcesForTargets(
        workbook,
        command.workbookFormulaSources,
      );
    }
    if (command.cellDeltas?.length) {
      for (const delta of command.cellDeltas) {
        changed =
          applyRestoreTableEditCellDelta(getSheetOrThrow(workbook, delta.sheetId), delta) ||
          changed;
      }
    }
    if (command.sheetTables) {
      for (const entry of command.sheetTables) {
        const sheet = getSheetOrThrow(workbook, entry.sheetId);
        if (JSON.stringify(sheet.tables ?? []) !== JSON.stringify(entry.tables)) {
          sheet.tables = clone(entry.tables);
          changed = true;
        }
      }
    }
    // Apply formula restores after sheetTables so calculated column sources attach to restored tables.
    if (command.workbookFormulaSources?.length) {
      changed = applyWorkbookFormulaSources(workbook, command.workbookFormulaSources) || changed;
    }
    if (command.tableCalculatedColumnFormulaSources?.length) {
      const beforeCalc = getTableCalculatedColumnFormulaSources(workbook);
      if (
        restoreTableCalculatedColumnFormulaSources(
          workbook,
          command.tableCalculatedColumnFormulaSources,
        )
      ) {
        changed = true;
        const targetKeys = new Set(
          command.tableCalculatedColumnFormulaSources.map(
            (entry) => `${entry.sheetId}\0${entry.tableId}\0${entry.columnId}`,
          ),
        );
        redoCalcSources = beforeCalc.filter((entry) =>
          targetKeys.has(`${entry.sheetId}\0${entry.tableId}\0${entry.columnId}`),
        );
      }
    }
    if (command.conditionalFormatFormulaSources?.length) {
      const beforeCf = getConditionalFormatFormulaSources(workbook);
      restoreConditionalFormatFormulaSources(workbook, command.conditionalFormatFormulaSources);
      if (
        JSON.stringify(beforeCf) !== JSON.stringify(getConditionalFormatFormulaSources(workbook))
      ) {
        changed = true;
        const targetKeys = new Set(
          command.conditionalFormatFormulaSources.map(
            (entry) => `${entry.sheetId}\0${entry.ruleId}\0${entry.formulaIndex ?? 0}`,
          ),
        );
        redoCfSources = beforeCf.filter((entry) =>
          targetKeys.has(`${entry.sheetId}\0${entry.ruleId}\0${entry.formulaIndex ?? 0}`),
        );
      }
    }
  } else {
    if (!command.applyFormulasAfterSteps) {
      captureAndApplyFormulaSources();
    }
    try {
      for (const step of command.steps) {
        if (step.kind === "cells") {
          const reverseCells: RestoreTableEditCellDelta[] = [];
          for (const delta of step.cells) {
            const sheet = getSheetOrThrow(workbook, delta.sheetId);
            reverseCells.push(captureTableEditCellDelta(sheet, delta.address));
          }
          let stepChanged = false;
          for (const delta of step.cells) {
            const sheet = getSheetOrThrow(workbook, delta.sheetId);
            stepChanged = applyRestoreTableEditCellDelta(sheet, delta) || stepChanged;
          }
          if (stepChanged) changed = true;
          redoSteps.push({ kind: "cells", cells: reverseCells });
        } else {
          const shiftInverse = applyShiftStep(workbook, step.command, step.tableHeaderAdjustmentId);
          if (shiftInverse) {
            changed = true;
            redoSteps.push({
              kind: "shift",
              command: shiftInverse,
              ...(step.tableHeaderAdjustmentId !== undefined
                ? { tableHeaderAdjustmentId: step.tableHeaderAdjustmentId }
                : {}),
            });
          }
        }
      }
    } catch (error) {
      for (const redoStep of [...redoSteps].reverse()) {
        if (redoStep.kind === "cells") {
          for (const delta of redoStep.cells) {
            applyRestoreTableEditCellDelta(getSheetOrThrow(workbook, delta.sheetId), delta);
          }
        } else {
          applyShiftStep(workbook, redoStep.command, redoStep.tableHeaderAdjustmentId);
        }
      }
      if (!command.applyFormulasAfterSteps) {
        if (redoWorkbookFormulaSources)
          applyWorkbookFormulaSources(workbook, redoWorkbookFormulaSources);
        if (redoCalcSources) restoreTableCalculatedColumnFormulaSources(workbook, redoCalcSources);
        if (redoCfSources) restoreConditionalFormatFormulaSources(workbook, redoCfSources);
      }
      throw error;
    }

    if (command.sheetTables) {
      for (const entry of command.sheetTables) {
        const sheet = getSheetOrThrow(workbook, entry.sheetId);
        if (JSON.stringify(sheet.tables ?? []) !== JSON.stringify(entry.tables)) {
          sheet.tables = clone(entry.tables);
          changed = true;
        }
      }
    }
    if (command.applyFormulasAfterSteps) {
      captureAndApplyFormulaSources();
    }
  }

  for (const { sheet, drawings } of normalizedDrawings) {
    if (JSON.stringify(sheet.drawings ?? []) !== JSON.stringify(drawings)) {
      sheet.drawings = drawings;
      changed = true;
    }
  }
  if (command.pivotTables) {
    changed = restorePivotTables(workbook, command.pivotTables) || changed;
  }
  if (
    command.tableStyles !== undefined &&
    JSON.stringify(workbook.tableStyles ?? []) !== JSON.stringify(command.tableStyles)
  ) {
    workbook.tableStyles = clone(command.tableStyles);
    changed = true;
  }
  if (command.defaultTableStyleId !== undefined) {
    const nextDefault = command.defaultTableStyleId ?? undefined;
    if (workbook.defaultTableStyleId !== nextDefault) {
      workbook.defaultTableStyleId = nextDefault;
      changed = true;
    }
  }
  if (
    command.pivotTableStyles !== undefined &&
    JSON.stringify(workbook.pivotTableStyles ?? []) !== JSON.stringify(command.pivotTableStyles)
  ) {
    workbook.pivotTableStyles = clone(command.pivotTableStyles);
    changed = true;
  }
  if (command.defaultPivotTableStyleId !== undefined) {
    const nextDefault = command.defaultPivotTableStyleId ?? undefined;
    if (workbook.defaultPivotTableStyleId !== nextDefault) {
      workbook.defaultPivotTableStyleId = nextDefault;
      changed = true;
    }
  }
  if (
    command.definedNames !== undefined &&
    JSON.stringify([...workbook.definedNames.values()]) !== JSON.stringify(command.definedNames)
  ) {
    workbook.definedNames = new Map(clone(command.definedNames).map((name) => [name.id, name]));
    changed = true;
  }

  if (!changed) return null;

  const hasPostShiftFormulas =
    !command.applyFormulasAfterSteps &&
    Boolean(
      redoSteps.length &&
      (redoWorkbookFormulaSources?.length || redoCalcSources?.length || redoCfSources?.length),
    );

  return {
    type: "restoreTableEdit",
    ...(redoSheetTables?.length ? { sheetTables: redoSheetTables } : {}),
    ...(redoCellDeltas?.length ? { cellDeltas: redoCellDeltas } : {}),
    ...(redoSteps.length ? { steps: redoSteps.reverse() } : {}),
    ...(redoWorkbookFormulaSources?.length
      ? { workbookFormulaSources: redoWorkbookFormulaSources }
      : {}),
    ...(redoCalcSources?.length ? { tableCalculatedColumnFormulaSources: redoCalcSources } : {}),
    ...(redoCfSources?.length ? { conditionalFormatFormulaSources: redoCfSources } : {}),
    ...(redoDrawings.length ? { drawings: redoDrawings } : {}),
    ...(redoPivotTables?.length ? { pivotTables: redoPivotTables } : {}),
    ...(redoTableStyles !== undefined ? { tableStyles: redoTableStyles } : {}),
    ...(redoDefaultTableStyleId !== undefined
      ? { defaultTableStyleId: redoDefaultTableStyleId }
      : {}),
    ...(redoPivotTableStyles !== undefined ? { pivotTableStyles: redoPivotTableStyles } : {}),
    ...(redoDefaultPivotTableStyleId !== undefined
      ? { defaultPivotTableStyleId: redoDefaultPivotTableStyleId }
      : {}),
    ...(redoDefinedNames !== undefined ? { definedNames: redoDefinedNames } : {}),
    ...(hasPostShiftFormulas ? { applyFormulasAfterSteps: true } : {}),
  };
}
