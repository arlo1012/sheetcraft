import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createWorkbookSession, executeWorkbookCommand } from "@sheetcraft/core/history";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { emptyDashboard, newDashboardWidget } from "@sheetcraft/core/dashboard";
import {
  createSheet,
  createWorkbook,
  getActiveSheet,
  insertSheet,
} from "@sheetcraft/core/workbook";
import { useDashboardActions } from "../../../modules/dashboards/useDashboardActions";
import {
  readDashboardPreferences,
  writeDashboardPreferences,
} from "../../../modules/dashboards/dashboard-preferences";

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, String(value));
    },
  };
}

let memoryStorage: Storage;

beforeEach(() => {
  memoryStorage = createMemoryStorage();
  vi.stubGlobal("localStorage", memoryStorage);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function createFixture() {
  const workbook = createWorkbook({ id: "dash-actions", sheetId: "sheet-1" });
  const dataSheet = getActiveSheet(workbook);
  let activeSheet = dataSheet;
  const session = createWorkbookSession({ workbook, idFactory: createSequentialIdFactory() });
  const actions = useDashboardActions({
    workbook: () => workbook,
    sheet: () => activeSheet,
    range: () => ({ start: { row: 0, column: 0 }, end: { row: 2, column: 1 } }),
    selectSheet: (id) => {
      const target = workbook.sheets.get(id);
      if (target) activeSheet = target;
    },
    busy: () => false,
    flush: () => true,
    execute: (command) => {
      const ok = executeWorkbookCommand(session, command);
      activeSheet = workbook.sheets.get(workbook.activeSheetId) ?? activeSheet;
      return ok;
    },
    title: () => "Dashboard",
    widgetTitle: (kind) => kind,
  });
  return {
    workbook,
    dataSheet,
    getActive: () => activeSheet,
    setActive: (sheet: typeof dataSheet) => {
      activeSheet = sheet;
    },
    actions,
  };
}

describe("useDashboardActions", () => {
  test("creates a dashboard sheet, persists preferences, and honors skipCreate", () => {
    const f = createFixture();
    f.actions.openCreate();
    expect(f.actions.creating.value).toBeDefined();
    f.actions.create(false, true);
    expect(f.actions.creating.value).toBeUndefined();
    expect(f.actions.error.value).toBe(false);
    expect(f.getActive().dashboard?.snapshot).toBe(false);
    expect(readDashboardPreferences()).toEqual({ skipCreate: true, defaultSnapshot: false });

    const countBefore = f.workbook.sheets.size;
    f.actions.openCreate();
    expect(f.actions.creating.value).toBeUndefined();
    expect(f.workbook.sheets.size).toBe(countBefore + 1);
    expect(f.getActive().dashboard?.snapshot).toBe(false);
  });

  test("does not set error when localStorage.setItem throws after creating the sheet", () => {
    const f = createFixture();
    vi.spyOn(memoryStorage, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    f.actions.openCreate();
    f.actions.create(true, true);
    expect(f.actions.error.value).toBe(false);
    expect(f.actions.creating.value).toBeUndefined();
    expect(f.getActive().dashboard).toBeDefined();
    expect(writeDashboardPreferences({ skipCreate: false })).toBe(false);
  });

  test("saves widgets and blocks updates when the dashboard sheet is protected", () => {
    const f = createFixture();
    const boardSheet = createSheet("Board", "board-1");
    boardSheet.dashboard = emptyDashboard();
    insertSheet(f.workbook, boardSheet);
    f.setActive(boardSheet);

    f.actions.edit("number");
    expect(f.actions.editing.value).toBeDefined();
    const draft = f.actions.editing.value!.initial;
    f.actions.save({ ...draft, title: "KPI" });
    expect(f.actions.editing.value).toBeUndefined();
    expect(boardSheet.dashboard.widgets).toHaveLength(1);
    expect(boardSheet.dashboard.widgets[0]!.title).toBe("KPI");

    boardSheet.properties.protected = true;
    const blockedWidget = newDashboardWidget("w-blocked", "text", "Blocked");
    expect(
      f.actions.update({
        ...boardSheet.dashboard,
        widgets: [...boardSheet.dashboard.widgets, blockedWidget],
      }),
    ).toBe(false);
    expect(boardSheet.dashboard.widgets).toHaveLength(1);
  });
});
