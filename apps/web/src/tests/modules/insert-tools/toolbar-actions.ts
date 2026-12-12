import { vi } from "vitest";

export function createToolbarActions() {
  return {
    insertPivot: vi.fn(),
    refreshPivot: vi.fn(),
    editPivot: vi.fn(),
    removePivot: vi.fn(),
    insertDashboard: vi.fn(),
    insertChart: vi.fn(),
    insertMindMap: vi.fn(),
    insertFlowchart: vi.fn(),
    insertAttachment: vi.fn(),
    insertCamera: vi.fn(),
    insertControl: vi.fn(),
    insertSymbol: vi.fn(),
    insertSparkline: vi.fn(),
    recordScreen: vi.fn(),
    captureScreen: vi.fn(),
    insertDrawing: vi.fn(),
    insertImage: vi.fn(),
    insertHyperlink: vi.fn(),
    insertHeaderFooter: vi.fn(),
    insertTable: vi.fn(),
    insertSlicer: vi.fn(),
    manageTable: vi.fn(),
  };
}
