import { describe, expect, test, vi } from "vitest";
import type { WorkbookCommand } from "@sheetcraft/core/commands";
import {
  createWorkbookSession,
  executeWorkbookCommand,
  undoWorkbookCommand,
} from "@sheetcraft/core/history";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import type { SheetAttachmentDrawing } from "@sheetcraft/core/sheet-drawings";
import {
  createSheet,
  createWorkbook,
  getActiveSheet,
  insertSheet,
  type Sheet,
} from "@sheetcraft/core/workbook";
import { createAttachmentDrawing } from "../../../shared/attachments/create-attachment-drawing";
import {
  decodeMindMapAttachment,
  encodeMindMapAttachment,
  type MindMapDocument,
} from "../../../modules/mind-maps/mind-map-document";
import { useMindMapActions } from "../../../modules/mind-maps/useMindMapActions";

function fixture() {
  const workbook = createWorkbook({ id: "mind-map-actions", sheetId: "sheet" });
  const initialSheet = getActiveSheet(workbook);
  let sheet = initialSheet;
  let busy = false;
  const address = { row: 1, column: 2 };
  const session = createWorkbookSession({ workbook, idFactory: createSequentialIdFactory() });
  const flush = vi.fn(() => true);
  const execute = vi.fn((command: WorkbookCommand) => executeWorkbookCommand(session, command));
  const onInserted = vi.fn();
  const actions = useMindMapActions({
    getSheets: () => workbook.sheets.values(),
    getSheet: () => sheet,
    getAddress: () => address,
    isBusy: () => busy,
    flush,
    execute,
    onInserted,
  });
  return {
    workbook,
    initialSheet,
    session,
    address,
    flush,
    execute,
    onInserted,
    actions,
    get sheet() {
      return sheet;
    },
    switchSheet() {
      sheet = createSheet("Other", "other");
      insertSheet(workbook, sheet);
    },
    setBusy(value: boolean) {
      busy = value;
    },
  };
}

function sampleDoc(title = "Roadmap"): MindMapDocument {
  return {
    format: "sheetcraft-mindmap",
    version: 1,
    title,
    layout: "right",
    theme: "green",
    root: {
      id: "root",
      text: title,
      collapsed: false,
      children: [
        { id: "n1", text: "Phase 1", collapsed: false, children: [] },
        { id: "n2", text: "Phase 2", collapsed: false, children: [] },
      ],
    },
  };
}

function addMindMap(sheet: Sheet, doc = sampleDoc(), id = "mm-source"): SheetAttachmentDrawing {
  const drawing = {
    ...createAttachmentDrawing(id, { row: 4, column: 4 }, encodeMindMapAttachment(doc)),
    name: doc.title,
  };
  sheet.drawings = [...(sheet.drawings ?? []), drawing];
  return drawing;
}

describe("mind map actions", () => {
  test("collects existing mind maps from visible sheets and skips hidden sheets", () => {
    const f = fixture();
    addMindMap(f.sheet, sampleDoc("Visible One"), "mm-1");
    const hidden = createSheet("Hidden", "hidden");
    hidden.properties.hidden = true;
    insertSheet(f.workbook, hidden);
    addMindMap(hidden, sampleDoc("Secret Map"), "mm-hidden");

    expect(f.actions.open("workbook")).toBe(true);
    expect(f.actions.editor.value?.existing).toEqual([
      { sheetName: f.sheet.name, document: sampleDoc("Visible One") },
    ]);
    expect(f.execute).not.toHaveBeenCalled();
  });

  test("inserts a mind map with bounded auto-layout frame and supports undo", () => {
    const f = fixture();
    const before = serializeWorkbook(f.workbook);
    f.actions.open("local");
    const doc = sampleDoc("Q1 Goals");
    f.actions.save(doc);

    expect(f.execute).toHaveBeenCalledTimes(1);
    const inserted = (f.sheet.drawings ?? [])[0] as SheetAttachmentDrawing;
    expect(inserted.kind).toBe("attachment");
    expect(inserted.name).toBe("Q1 Goals");
    expect(inserted.width).toBeGreaterThanOrEqual(30);
    expect(inserted.width).toBeLessThanOrEqual(560);
    expect(inserted.height).toBeGreaterThanOrEqual(30);
    expect(inserted.height).toBeLessThanOrEqual(360);
    expect(decodeMindMapAttachment(inserted.attachment)).toEqual(doc);
    expect(f.onInserted).toHaveBeenCalledExactlyOnceWith(inserted.id);
    expect(f.actions.editor.value).toBeUndefined();

    expect(undoWorkbookCommand(f.session)).toBe(true);
    expect(serializeWorkbook(f.workbook)).toEqual(before);
  });

  test("updates an existing mind map in place and skips no-op saves", () => {
    const f = fixture();
    const original = addMindMap(f.sheet, sampleDoc("Original"));
    expect(f.actions.open("local", original)).toBe(true);
    f.actions.save(sampleDoc("Original"));
    expect(f.execute).not.toHaveBeenCalled();
    expect(f.actions.editor.value).toBeUndefined();

    expect(f.actions.open("local", original)).toBe(true);
    f.actions.save(sampleDoc("Updated"));
    expect(f.execute).toHaveBeenCalledTimes(1);
    const updated = (f.sheet.drawings ?? [])[0] as SheetAttachmentDrawing;
    expect(decodeMindMapAttachment(updated.attachment)).toEqual(sampleDoc("Updated"));
  });

  test("blocks opening or saving when sheet is protected or workspace is busy", () => {
    const f = fixture();
    f.sheet.properties.protected = true;
    expect(f.actions.open("local")).toBe(false);

    f.sheet.properties.protected = false;
    f.actions.open("local");
    f.setBusy(true);
    f.actions.save(sampleDoc("Blocked"));
    expect(f.execute).not.toHaveBeenCalled();
    expect(f.actions.error.value).toBe(true);
  });
});
