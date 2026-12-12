import { vi } from "vitest";
import type { SheetTabActions } from "../../../../../modules/workbook/workbook-status-bar-actions";

export function createSheetTabActions() {
  return {
    select: vi.fn<SheetTabActions["select"]>(),
    add: vi.fn<SheetTabActions["add"]>(),
    duplicate: vi.fn<SheetTabActions["duplicate"]>(),
    rename: vi.fn<SheetTabActions["rename"]>(),
    move: vi.fn<SheetTabActions["move"]>(),
    delete: vi.fn<SheetTabActions["delete"]>(),
    updateProperties: vi.fn<SheetTabActions["updateProperties"]>(),
    restore: vi.fn<SheetTabActions["restore"]>(),
  };
}
