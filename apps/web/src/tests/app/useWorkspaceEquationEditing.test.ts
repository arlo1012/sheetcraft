import { effectScope, nextTick } from "vue";
import { expect, onTestFinished, test, vi } from "vitest";
import { createWorkbook, getActiveSheet } from "@sheetcraft/core/workbook";
import { useWorkspaceEquationEditing } from "../../app/composables/useWorkspaceEquationEditing";
import { createGraphicDrawing } from "../../modules/sheet-drawings/drawing-defaults";

function fixture() {
  const workbook = createWorkbook({ id: "equations", sheetId: "sheet" });
  const sheet = getActiveSheet(workbook);
  const source = createGraphicDrawing("math", "equation", "Equation", { row: 0, column: 0 });
  sheet.drawings = [source];
  const executeCommand = vi.fn(() => true);
  const flush = vi.fn(() => true);
  const loadFailed = vi.fn();
  const closeCompetingDrawingsAndPanes = vi.fn();
  const owner = effectScope();
  onTestFinished(() => owner.stop());
  const editing = owner.run(() =>
    useWorkspaceEquationEditing({
      getWorkbook: () => workbook,
      getActiveSheet: () => sheet,
      getWorkbookGeneration: () => 0,
      getWorkbookRevision: () => 0,
      getActiveAddress: () => ({ row: 0, column: 0 }),
      getMetrics: () => undefined,
      isBusy: () => false,
      flush,
      executeCommand,
      getEquationName: () => "Equation",
      loadFailed,
      closeCompetingDrawingsAndPanes,
      editGroupLeafDrawing: () => false,
    }),
  )!;
  return {
    owner,
    editing,
    source,
    executeCommand,
    flush,
    loadFailed,
    closeCompetingDrawingsAndPanes,
  };
}

test("a first insert cannot run after its workspace closes during the lazy import", async () => {
  const { owner, editing, flush, executeCommand } = fixture();
  const insert = editing.equationInsertHandler.value;
  expect(insert(null)).toBe(true);
  owner.stop();
  await vi.dynamicImportSettled();
  expect(executeCommand).not.toHaveBeenCalled();
  expect(flush).not.toHaveBeenCalled();
  expect(insert(null)).toBe(false);
});

test("a delayed open never takes focus from a replacement workspace", async () => {
  const { owner, editing, source, closeCompetingDrawingsAndPanes } = fixture();
  expect(editing.beginEquationEdit(source)).toBe(true);
  owner.stop();
  await vi.dynamicImportSettled();
  await nextTick();
  expect(closeCompetingDrawingsAndPanes).not.toHaveBeenCalled();
  expect(editing.equationEdit.snapshot.value).toBeUndefined();
  expect(editing.beginEquationEdit(source)).toBe(false);
});

test("closing an active editor releases its draft and rejects captured controls", async () => {
  const { owner, editing, source, executeCommand } = fixture();
  const insert = editing.equationInsertHandler.value;
  expect(editing.beginEquationEdit(source)).toBe(true);
  await vi.dynamicImportSettled();
  const callbacks = editing.equationEdit.callbacks.value!;
  expect(callbacks.isActive()).toBe(true);
  expect(callbacks.source("x+5")).toBe(true);
  expect(editing.equationEdit.snapshot.value?.sourceText).toBe("x+5");
  owner.stop();
  expect(editing.equationEdit.snapshot.value).toBeUndefined();
  expect(editing.equationEdit.callbacks.value).toBeUndefined();
  expect(callbacks.isActive()).toBe(false);
  expect(callbacks.commit()).toBe(false);
  expect(insert(null)).toBe(false);
  expect(executeCommand).not.toHaveBeenCalled();
});

test.each([false, true])("failed tools only notify the live owner (closed=%s)", async (closed) => {
  const { owner, editing, loadFailed, executeCommand } = fixture();
  const insert = editing.equationInsertHandler.value;
  vi.doMock("../../modules/sheet-drawings/equation/useEquationEditSession", () => {
    throw new Error("offline");
  });
  try {
    insert(null);
    insert(null);
    if (closed) owner.stop();
    await vi.dynamicImportSettled();
    expect(loadFailed).toHaveBeenCalledTimes(closed ? 0 : 1);
    expect(executeCommand).not.toHaveBeenCalled();
  } finally {
    vi.doUnmock("../../modules/sheet-drawings/equation/useEquationEditSession");
  }
  if (!closed) {
    expect(insert(null)).toBe(true);
    await vi.dynamicImportSettled();
    expect(executeCommand).toHaveBeenCalledOnce();
    expect(loadFailed).toHaveBeenCalledOnce();
  }
});
