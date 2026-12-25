import { afterEach, describe, expect, test, vi } from "vitest";
import { emptyDashboard } from "@sheetcraft/core/dashboard";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createSheet, createWorkbook, insertSheet } from "@sheetcraft/core/workbook";
import * as dashboardSnapshot from "../../../modules/dashboards/dashboard-snapshot";
import { prepareDashboardXlsx } from "../../../modules/dashboards/dashboard-xlsx";

afterEach(() => {
  vi.restoreAllMocks();
});

const labels = { records: "Records", blank: "(blank)", noSource: "No data" };

describe("prepareDashboardXlsx", () => {
  test("reports omitted dashboard sheets when snapshot export is disabled", async () => {
    const workbook = createWorkbook({ id: "dash-xlsx-off", sheetId: "data" });
    const board = createSheet("SummaryBoard", "board-1");
    board.dashboard = { ...emptyDashboard(), snapshot: false };
    insertSheet(workbook, board);

    const snapshot = serializeWorkbook(workbook);
    const result = await prepareDashboardXlsx(snapshot, labels, new AbortController().signal);
    expect(result.images).toEqual([]);
    expect(result.omittedDashboards).toEqual(["SummaryBoard.dashboard"]);
    const exportedBoard = result.snapshot.sheets.find((sheet) => sheet.id === "board-1")!;
    expect(exportedBoard.dashboard).toBeUndefined();
    expect(exportedBoard.floatingImages).toEqual([]);
  });

  test("appends a floating PNG image and emits no omission when snapshot export is enabled", async () => {
    const pngSpy = vi.spyOn(dashboardSnapshot, "dashboardPng").mockResolvedValue({
      blob: new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
      width: 640,
      height: 360,
    });
    const workbook = createWorkbook({ id: "dash-xlsx-on", sheetId: "data" });
    const board = createSheet("LiveBoard", "board-1");
    board.dashboard = { ...emptyDashboard(), title: "Executive Overview", snapshot: true };
    insertSheet(workbook, board);

    const snapshot = serializeWorkbook(workbook);
    const result = await prepareDashboardXlsx(snapshot, labels, new AbortController().signal);
    expect(pngSpy).toHaveBeenCalledTimes(1);
    expect(result.omittedDashboards).toEqual([]);
    expect(result.images).toHaveLength(1);
    expect(result.images[0]).toMatchObject({ extension: "png", width: 640, height: 360 });
    const exportedBoard = result.snapshot.sheets.find((sheet) => sheet.id === "board-1")!;
    expect(exportedBoard.dashboard).toBeUndefined();
    expect(exportedBoard.floatingImages).toHaveLength(1);
    expect(exportedBoard.floatingImages[0]!.altText).toBe("Executive Overview");
  });
});
