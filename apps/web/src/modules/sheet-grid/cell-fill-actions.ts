import {
  captureCellFill,
  CellFillError,
  createCellFillCommand,
  type CellFillMode,
  type CellFillPlan,
} from "@sheetcraft/core/cell-autofill";
import {
  assertFillDataValidation,
  createFillSeriesCommand,
  createFlashFillCommand,
  DataFillError,
  type WorkbookCommand,
} from "@sheetcraft/core/commands";
import { WorkbookDomainError } from "@sheetcraft/core/errors";
import type { ReplaceableWorkbookCommandToken } from "@sheetcraft/core/history";
import {
  getCellContent,
  setCellContent,
  type CellAddress,
  type CellRange,
  type Sheet,
  type Workbook,
} from "@sheetcraft/core/workbook";
import type {
  GridFillFeedback,
  GridFillRequest,
  GridFillResult,
  GridFillSession,
} from "./auto-fill-contracts";

type ActiveFill = {
  workbook: Workbook;
  plan: CellFillPlan;
  token?: ReplaceableWorkbookCommandToken;
  state: GridFillSession;
};

function containsAddress(range: CellRange, address: CellAddress): boolean {
  return (
    address.row >= range.start.row &&
    address.row <= range.end.row &&
    address.column >= range.start.column &&
    address.column <= range.end.column
  );
}

function resolveTrendWorkbook(workbook: Workbook, plan: CellFillPlan): Workbook {
  const sheet = workbook.sheets.get(plan.sheetId);
  if (!sheet) return workbook;
  let probeSheet: Sheet | null = null;
  for (let row = plan.resultRange.start.row; row <= plan.resultRange.end.row; row++) {
    for (
      let column = plan.resultRange.start.column;
      column <= plan.resultRange.end.column;
      column++
    ) {
      const address = { row, column };
      if (containsAddress(plan.sourceRange, address)) continue;
      if (getCellContent(sheet, address) === null) continue;
      if (!probeSheet) {
        probeSheet = { ...sheet, cells: new Map(sheet.cells) };
      }
      setCellContent(probeSheet, address, null);
    }
  }
  if (!probeSheet) return workbook;
  const sheets = new Map(workbook.sheets);
  sheets.set(plan.sheetId, probeSheet);
  return { ...workbook, sheets };
}

export function createTrendCommandForFillPlan(
  workbook: Workbook,
  plan: CellFillPlan,
  trendType: "linear" | "growth",
) {
  // Right-drag trend fits the source seeds rather than stale destination values being replaced.
  const trendWorkbook = resolveTrendWorkbook(workbook, plan);
  return createFillSeriesCommand(trendWorkbook, plan.sheetId, plan.resultRange, {
    axis: plan.axis === "row" ? "columns" : "rows",
    type: trendType,
    step: 1,
    dateUnit: "day",
    trend: true,
  });
}

/** Keeps the original fill snapshot only while its post-fill options are usable. */
export function createCellFillActions(options: {
  getWorkbook: () => Workbook;
  getSheetId: () => string;
  getRevision: () => number;
  getLocale?: () => string;
  execute: (
    command: WorkbookCommand,
    token?: ReplaceableWorkbookCommandToken,
  ) => { changed: boolean; accepted: boolean; token?: ReplaceableWorkbookCommandToken };
}) {
  let active: ActiveFill | undefined;
  let nextId = 0;

  function clear(): void {
    active = undefined;
  }

  function createSessionState(
    sheetId: string,
    plan: CellFillPlan,
    mode: CellFillMode,
    availableModes: readonly CellFillMode[],
  ): GridFillSession {
    return {
      id: ++nextId,
      sheetId,
      range: plan.resultRange,
      mode,
      availableModes,
      revision: options.getRevision(),
    };
  }

  function fillMode(plan: CellFillPlan, mode: CellFillMode): GridFillResult {
    const workbook = options.getWorkbook();
    const sheetId = options.getSheetId();
    const sheet = workbook.sheets.get(sheetId);
    if (!sheet || plan.sheetId !== sheetId) {
      clear();
      return { ok: false, reason: !sheet ? "readOnly" : "documentChanged" };
    }
    try {
      clear();
      const result = options.execute(createCellFillCommand(workbook, plan, mode));
      if (!result.accepted) return { ok: false, reason: "documentChanged" };
      const state = createSessionState(
        sheetId,
        plan,
        mode,
        result.token ? plan.availableModes : [],
      );
      active = { workbook, plan, token: result.token, state };
      return { ok: true, session: state };
    } catch (error) {
      clear();
      return { ok: false, reason: mapCellFillFailure(error) };
    }
  }

  function fillTrend(plan: CellFillPlan, trendType: "linear" | "growth"): GridFillResult {
    const workbook = options.getWorkbook();
    const sheetId = options.getSheetId();
    const sheet = workbook.sheets.get(sheetId);
    if (!sheet || plan.sheetId !== sheetId) {
      clear();
      return { ok: false, reason: !sheet ? "readOnly" : "documentChanged" };
    }
    if (plan.direction !== 1) {
      clear();
      return { ok: false, reason: "unsupportedContent" };
    }
    try {
      clear();
      const command = createTrendCommandForFillPlan(workbook, plan, trendType);
      if (!command.changes.length) return { ok: false, reason: "unsupportedContent" };
      assertFillDataValidation(workbook, command);
      const result = options.execute(command);
      if (!result.accepted) return { ok: false, reason: "documentChanged" };
      return {
        ok: true,
        session: createSessionState(sheetId, plan, "series", []),
      };
    } catch (error) {
      clear();
      return { ok: false, reason: mapCellFillFailure(error) };
    }
  }

  function flashFill(plan: CellFillPlan): GridFillResult {
    const workbook = options.getWorkbook();
    const sheetId = options.getSheetId();
    const sheet = workbook.sheets.get(sheetId);
    if (!sheet || plan.sheetId !== sheetId) {
      clear();
      return { ok: false, reason: !sheet ? "readOnly" : "documentChanged" };
    }
    try {
      clear();
      const locale = options.getLocale?.();
      const command = createFlashFillCommand(workbook, sheetId, plan.resultRange, {
        ...(locale ? { locale } : {}),
        anchor: plan.sourceRange.start,
      });
      if (!command.changes.length) return { ok: false, reason: "noAdjacentData" };
      assertFillDataValidation(workbook, command);
      const result = options.execute(command);
      if (!result.accepted) return { ok: false, reason: "documentChanged" };
      return {
        ok: true,
        session: createSessionState(sheetId, plan, "copy", []),
      };
    } catch (error) {
      clear();
      return { ok: false, reason: mapCellFillFailure(error) };
    }
  }

  function cancelContextFill(): void {
    clear();
  }

  function apply(request: GridFillRequest): GridFillResult {
    const workbook = options.getWorkbook();
    const sheetId = options.getSheetId();
    const sheet = workbook.sheets.get(sheetId);
    if (!sheet) {
      clear();
      return { ok: false, reason: "readOnly" };
    }
    try {
      if (request.type === "fill") {
        clear();
        if (request.sheetId !== sheetId || request.revision !== options.getRevision())
          return { ok: false, reason: "documentChanged" };
        const plan = captureCellFill(workbook, sheetId, request.source, request.range);
        const mode = request.copy ? "copy" : plan.defaultMode;
        const result = options.execute(createCellFillCommand(workbook, plan, mode));
        if (!result.accepted) return { ok: false, reason: "documentChanged" };
        const state: GridFillSession = {
          id: ++nextId,
          sheetId,
          range: request.range,
          mode,
          availableModes: result.token ? plan.availableModes : [],
          revision: options.getRevision(),
        };
        active = { workbook, plan, token: result.token, state };
        return { ok: true, session: state };
      }
      if (
        !active ||
        active.state.id !== request.sessionId ||
        active.workbook !== workbook ||
        active.state.sheetId !== sheetId ||
        active.state.revision !== options.getRevision()
      ) {
        clear();
        return { ok: false, reason: "documentChanged" };
      }
      if (request.mode === active.state.mode) return { ok: true, session: active.state };
      const result = options.execute(
        createCellFillCommand(workbook, active.plan, request.mode),
        active.token,
      );
      if (!result.accepted) {
        clear();
        return { ok: false, reason: "documentChanged" };
      }
      active.token = result.token;
      active.state = {
        ...active.state,
        mode: request.mode,
        revision: options.getRevision(),
      };
      return { ok: true, session: active.state };
    } catch (error) {
      clear();
      return { ok: false, reason: mapCellFillFailure(error) };
    }
  }

  return { apply, clear, fillMode, fillTrend, flashFill, cancelContextFill };
}

export function mapCellFillFailure(error: unknown): GridFillFeedback {
  if (error instanceof WorkbookDomainError && error.data.details?.field === "duplicate")
    return "duplicate";
  if (error instanceof WorkbookDomainError && error.data.code === "pivot_result_protected")
    return "pivotResultProtected";
  if (error instanceof WorkbookDomainError && error.data.code === "sheet_protected")
    return "readOnly";
  if (error instanceof DataFillError) {
    switch (error.reason) {
      case "tooLarge":
        return "rangeTooLarge";
      case "protected":
        return "readOnly";
      case "mergedCells":
        return "mergedCells";
      case "hiddenCells":
        return "hiddenCells";
      case "invalidRange":
        return "outOfBounds";
      default:
        return "unsupportedContent";
    }
  }
  if (error instanceof CellFillError) {
    switch (error.reason) {
      case "targetTooLarge":
        return "rangeTooLarge";
      case "mergedCells":
        return "mergedCells";
      case "hiddenAxis":
      case "filterRange":
        return "hiddenCells";
      case "sheetNotFound":
        return "documentChanged";
      case "invalidRange":
      case "resultDoesNotContainSource":
      case "notOneAxis":
        return "outOfBounds";
    }
  }
  return "failed";
}
