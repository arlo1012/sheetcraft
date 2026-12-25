import {
  deserializeWorkbook,
  type SheetSnapshot,
  type WorkbookSnapshot,
} from "@sheetcraft/core/serialization";
import type { FloatingImage } from "@sheetcraft/core/workbook";
import { createBrowserIdFactory } from "../../shared/runtime/browser-id-factory";
import { dashboardPng } from "./dashboard-snapshot";

/** The worker receives a detached Excel-compatible workbook. Sheetcraft retains the live dashboard. */
export async function prepareDashboardXlsx(
  snapshot: WorkbookSnapshot,
  labels: Parameters<typeof dashboardPng>[2],
  signal: AbortSignal,
) {
  const needsWorkbook = snapshot.sheets.some((sheet) => sheet.dashboard?.snapshot);
  const workbook = needsWorkbook ? deserializeWorkbook(snapshot) : undefined;
  const images = [];
  const omittedDashboards: string[] = [];
  const makeId = createBrowserIdFactory();
  const nextSheets: SheetSnapshot[] = [];
  for (const sheetSnapshot of snapshot.sheets) {
    if (!sheetSnapshot.dashboard) {
      nextSheets.push(sheetSnapshot);
      continue;
    }
    const { dashboard, ...rest } = sheetSnapshot;
    if (dashboard.snapshot) {
      signal.throwIfAborted();
      const sheet = workbook!.sheets.get(sheetSnapshot.id)!;
      const { blob, width, height } = await dashboardPng(workbook!, sheet, labels);
      signal.throwIfAborted();
      const id = makeId("dashboard-snapshot");
      images.push({
        assetId: id,
        extension: "png" as const,
        width,
        height,
        bytes: await blob.arrayBuffer(),
      });
      const snapshotImage: FloatingImage = {
        id,
        assetId: id,
        altText: dashboard.title || sheetSnapshot.name,
        anchor: { row: 0, column: 0 },
        offsetX: 0,
        offsetY: 0,
        width,
        height,
      };
      nextSheets.push({
        ...rest,
        floatingImages: [...sheetSnapshot.floatingImages, snapshotImage],
      });
    } else {
      omittedDashboards.push(`${sheetSnapshot.name}.dashboard`);
      nextSheets.push(rest);
    }
  }
  return { snapshot: { ...snapshot, sheets: nextSheets }, images, omittedDashboards };
}
