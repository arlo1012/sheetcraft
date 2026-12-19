import { afterEach, describe, expect, test, vi } from "vitest";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createWorkbook, getActiveSheet } from "@sheetcraft/core/workbook";
import type { ShapeGroupDrawing } from "@sheetcraft/core/shape-group";
import { WorkbookStoreError } from "../../../../modules/workbook-persistence/workbookStore";
import { framedShape } from "../../sheet-drawings/framed-shape-fixture";
import { createWorkbookFile, deferred, mountFileActions } from "./fixture";

const wrappers: Array<{ unmount(): void }> = [];

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) {
    wrapper.unmount();
  }
});

function mountActions(...args: Parameters<typeof mountFileActions>) {
  const fixture = mountFileActions(...args);
  wrappers.push(fixture.wrapper);
  return fixture;
}

describe("useWorkbookFileActions import", () => {
  test("keeps the active document when JSON is invalid or the file cannot be read", async () => {
    const fixture = mountActions();
    const invalidJson = createWorkbookFile(async () => "not json");
    const unreadable = createWorkbookFile(async () => {
      throw new Error("read failed");
    });

    await fixture.actions.importJson(invalidJson);
    expect(fixture.persistence.replaceDocument).not.toHaveBeenCalled();
    expect(fixture.actions.feedback.value).toEqual({ key: "persistence.invalidJson", error: true });

    await fixture.actions.importJson(unreadable);
    expect(fixture.persistence.replaceDocument).not.toHaveBeenCalled();
    expect(fixture.actions.feedback.value).toEqual({ key: "persistence.readFailed", error: true });
  });

  test("shows the conflict instead of blaming storage when a newer tab blocks import", async () => {
    const fixture = mountActions();
    fixture.persistence.replaceDocument.mockRejectedValueOnce(new WorkbookStoreError("conflict"));
    await fixture.actions.importJson(
      createWorkbookFile(async () => JSON.stringify(serializeWorkbook(fixture.workbook))),
    );
    await fixture.actions.confirm();
    expect(fixture.actions.feedback.value).toEqual({ key: "persistence.conflict", error: true });
    expect(fixture.actions.confirmation.value).toBeUndefined();
    expect(fixture.actions.canReset.value).toBe(false);
  });

  test("requires confirmation and keeps the current document when import is canceled", async () => {
    const fixture = mountActions();
    const imported = createWorkbook({ id: "imported", sheetId: "imported-sheet" });

    await fixture.actions.importJson(
      createWorkbookFile(async () => JSON.stringify(serializeWorkbook(imported))),
    );
    expect(fixture.actions.confirmation.value).toBe("import");
    expect(fixture.persistence.replaceDocument).not.toHaveBeenCalled();

    fixture.actions.cancel();
    expect(fixture.actions.confirmation.value).toBeUndefined();
    expect(fixture.persistence.replaceDocument).not.toHaveBeenCalled();
  });

  test("replaces the document only after a confirmed valid import", async () => {
    const fixture = mountActions();
    const imported = createWorkbook({ id: "imported", sheetId: "imported-sheet" });

    await fixture.actions.importJson(
      createWorkbookFile(async () => JSON.stringify(serializeWorkbook(imported))),
    );
    await fixture.actions.confirm();

    expect(fixture.persistence.replaceDocument).toHaveBeenCalledOnce();
    expect(fixture.persistence.replaceDocument.mock.calls[0]?.[0]?.id).toBe(imported.id);
    expect(fixture.persistence.replaceDocument.mock.calls[0]?.[0]?.activeSheetId).toBe(
      imported.activeSheetId,
    );
    expect(fixture.actions.confirmation.value).toBeUndefined();
    expect(fixture.actions.feedback.value).toEqual({ key: "persistence.imported", error: false });
  });

  test("ignores a file read that resolves after unmount", async () => {
    const fixture = mountActions();
    const read = deferred<string>();
    const importing = fixture.actions.importJson(createWorkbookFile(() => read.promise));

    fixture.wrapper.unmount();
    wrappers.splice(wrappers.indexOf(fixture.wrapper), 1);
    read.resolve(
      JSON.stringify(serializeWorkbook(createWorkbook({ id: "late", sheetId: "late-sheet" }))),
    );
    await importing;

    expect(fixture.persistence.replaceDocument).not.toHaveBeenCalled();
    expect(fixture.actions.confirmation.value).toBeUndefined();
  });

  test("rejects unsupported geometry before flushing the current cell draft", async () => {
    const fixture = mountActions();
    const candidate = createWorkbook({ id: "candidate", sheetId: "candidate-sheet" });
    const { shapeFrame, ...appearance } = framedShape();
    const group: ShapeGroupDrawing = {
      kind: "shapeGroup",
      id: "root",
      name: "Group",
      rotation: 0,
      shapeFrame,
      group3d: {
        rotation3d: {
          kind: "value",
          value: {
            projection: "parallel",
            xDeg: 30,
            yDeg: 0,
            zDeg: 0,
            distanceFromGroundPt: 0,
          },
        },
      },
      members: [
        {
          ...appearance,
          groupFrame: {
            kind: "shape-group-local-v1",
            rect: { xRatio: 0, yRatio: 0, widthRatio: 1, heightRatio: 1 },
          },
        },
      ],
    };
    const connector = framedShape();
    connector.id = "related-connector";
    connector.text = "";
    connector.shapeGeometry = { preset: "bentConnector3" };
    connector.shapeConnector = {
      kind: "shape-connector-v1",
      begin: { kind: "site", targetId: appearance.id, preset: "rect", siteIndex: 1 },
      end: { kind: "free", xRatio: 1, yRatio: 1 },
    };
    getActiveSheet(candidate).drawings = [group, connector];
    await fixture.actions.importJson(
      createWorkbookFile(async () => JSON.stringify(serializeWorkbook(candidate))),
    );
    expect(fixture.flushPendingEdits).not.toHaveBeenCalled();
    expect(fixture.persistence.replaceDocument).not.toHaveBeenCalled();
    expect(fixture.actions.confirmation.value).toBeUndefined();
    expect(fixture.actions.feedback.value).toEqual({
      key: "persistence.unsupportedShapes",
      error: true,
    });
  });

  test("reads a valid candidate without replacing or committing while an IME edit still needs completion", async () => {
    const fixture = mountActions({ flushPendingEdits: () => false });
    const file = createWorkbookFile(
      vi.fn(async () =>
        JSON.stringify(
          serializeWorkbook(createWorkbook({ id: "candidate", sheetId: "candidate-sheet" })),
        ),
      ),
    );

    await fixture.actions.importJson(file);

    expect(file.text).toHaveBeenCalledOnce();
    expect(fixture.persistence.replaceDocument).not.toHaveBeenCalled();
    expect(fixture.actions.confirmation.value).toBeUndefined();
    expect(fixture.actions.feedback.value).toEqual({
      key: "persistence.finishEditing",
      error: true,
    });
  });
});
