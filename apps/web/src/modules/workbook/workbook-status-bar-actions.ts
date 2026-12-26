import type { SheetProperties } from "@sheetcraft/core/workbook";

export type SheetTabActions = {
  select(sheetId: string): void;
  add(): void;
  duplicate(sheetId: string, index?: number): void;
  rename(payload: { sheetId: string; name: string }): void;
  move(payload: { sheetId: string; toIndex: number }): void;
  delete(sheetId: string): void;
  updateProperties(payload: { sheetId: string; patch: Partial<SheetProperties> }): void;
  restore(sheetId: string): void;
};

export type WorkbookViewMode = "normal" | "page-break-preview" | "page-layout";

export type WorkbookViewActions = {
  setZoom(value: number): void;
  setViewMode(value: WorkbookViewMode): void;
  setEyeComfort(enabled: boolean): void;
  toggleFullscreen(): void;
  fitSelection(): void;
};
