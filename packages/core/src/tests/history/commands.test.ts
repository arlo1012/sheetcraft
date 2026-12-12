import { describe, expect, test } from "vitest";
import { createTestWorkbookSession } from "../helpers.js";
import {
  createBatchSetCellContentsCommand,
  createSetCellContentCommand,
} from "../../commands/index.js";
import {
  executeWorkbookCommand,
  redoWorkbookCommand,
  replayWorkbookHistory,
  undoWorkbookCommand,
} from "../../history.js";
import { getActiveSheet, getCellValue } from "../../workbook.js";

describe("workbook commands and history", () => {
  test("executes a cell edit and supports undo and redo", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);

    expect(
      executeWorkbookCommand(
        session,
        createSetCellContentCommand(
          sheet.id,
          { row: 1, column: 1 },
          { kind: "literal", value: "Draft" },
        ),
      ),
    ).toBe(true);
    expect(getCellValue(sheet, { row: 1, column: 1 })).toBe("Draft");

    expect(undoWorkbookCommand(session)).toBe(true);
    expect(getCellValue(sheet, { row: 1, column: 1 })).toBeNull();

    expect(redoWorkbookCommand(session)).toBe(true);
    expect(getCellValue(sheet, { row: 1, column: 1 })).toBe("Draft");
  });

  test("records a batch as one atomic history entry", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);

    executeWorkbookCommand(
      session,
      createBatchSetCellContentsCommand([
        {
          sheetId: sheet.id,
          address: { row: 0, column: 0 },
          content: { kind: "literal", value: "A" },
        },
        {
          sheetId: sheet.id,
          address: { row: 0, column: 1 },
          content: { kind: "literal", value: "B" },
        },
      ]),
    );

    expect(session.history.undoStack).toHaveLength(1);
    undoWorkbookCommand(session);
    expect(getCellValue(sheet, { row: 0, column: 0 })).toBeNull();
    expect(getCellValue(sheet, { row: 0, column: 1 })).toBeNull();
  });

  test("validates a complete batch before changing workbook state", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const command = createBatchSetCellContentsCommand([
      {
        sheetId: sheet.id,
        address: { row: 0, column: 0 },
        content: { kind: "literal", value: "A" },
      },
      {
        sheetId: "missing-sheet",
        address: { row: 0, column: 1 },
        content: { kind: "literal", value: "B" },
      },
    ]);

    expect(() => executeWorkbookCommand(session, command)).toThrow("missing-sheet");
    expect(getCellValue(sheet, { row: 0, column: 0 })).toBeNull();
    expect(session.history.undoStack).toHaveLength(0);
  });

  test("does not record no-ops and clears redo after a new edit", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const address = { row: 0, column: 0 };

    executeWorkbookCommand(
      session,
      createSetCellContentCommand(sheet.id, address, { kind: "literal", value: "One" }),
    );
    expect(
      executeWorkbookCommand(
        session,
        createSetCellContentCommand(sheet.id, address, { kind: "literal", value: "One" }),
      ),
    ).toBe(false);
    expect(session.history.undoStack).toHaveLength(1);

    undoWorkbookCommand(session);
    expect(session.history.redoStack).toHaveLength(1);

    executeWorkbookCommand(
      session,
      createSetCellContentCommand(sheet.id, address, { kind: "literal", value: "Two" }),
    );
    expect(session.history.redoStack).toHaveLength(0);
    expect(redoWorkbookCommand(session)).toBe(false);
  });

  test("rejecting a command after a stale entry leaves the real edit available for replay", () => {
    const session = createTestWorkbookSession();
    const { history } = session;
    const sheet = getActiveSheet(session.workbook);
    const address = { row: 0, column: 0 };
    const set = createSetCellContentCommand(sheet.id, address, { kind: "literal", value: 7 });
    executeWorkbookCommand(session, set);
    const first = history.undoStack[0]!;
    history.undoStack.push({ command: set, operation: "cells.paste" });
    const revision = history.revision;
    expect(replayWorkbookHistory(session, "undo", (command) => command === set)).toBeUndefined();
    expect(history.revision).toBe(revision + 1);
    expect(history.undoStack).toEqual([first]);
    expect(history.redoStack).toHaveLength(0);
    expect(getCellValue(sheet, address)).toBe(7);
    expect(replayWorkbookHistory(session, "undo")).toBe(first);
    expect(getCellValue(sheet, address)).toBeNull();
    expect(redoWorkbookCommand(session)).toBe(true);
    expect(getCellValue(sheet, address)).toBe(7);
  });

  test("keeps a corrupt undo entry when applying it fails", () => {
    const session = createTestWorkbookSession();
    session.history.undoStack.push({
      command: {
        type: "unknownCommand",
      } as unknown as import("../../commands/contracts.js").WorkbookCommand,
      operation: "cells.edit",
    });

    expect(() => undoWorkbookCommand(session)).toThrow("Unknown workbook command.");
    expect(session.history.undoStack).toHaveLength(1);
    expect(session.history.redoStack).toHaveLength(0);
  });

  test("preserves undo stack across Proxy wrappers and clears stale no-op entries", () => {
    const raw = createTestWorkbookSession();
    const sheet = getActiveSheet(raw.workbook);
    executeWorkbookCommand(
      raw,
      createSetCellContentCommand(sheet.id, { row: 0, column: 0 }, { kind: "literal", value: "A" }),
    );
    const proxiedSession = new Proxy(raw, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (prop === "workbook" || prop === "history") {
          return new Proxy(value as object, {});
        }
        return value;
      },
    });
    executeWorkbookCommand(
      proxiedSession,
      createSetCellContentCommand(sheet.id, { row: 0, column: 1 }, { kind: "literal", value: "B" }),
    );
    expect(proxiedSession.history.undoStack).toHaveLength(2);
    // Inject a stale/no-op entry on top of the stack and verify undo pops past it.
    proxiedSession.history.undoStack.push({
      command: createSetCellContentCommand(
        sheet.id,
        { row: 0, column: 1 },
        { kind: "literal", value: "B" },
      ),
      operation: "cells.edit",
    });
    expect(undoWorkbookCommand(proxiedSession)).toBe(true);
    expect(getCellValue(sheet, { row: 0, column: 1 })).toBeNull();
    expect(undoWorkbookCommand(proxiedSession)).toBe(true);
    expect(getCellValue(sheet, { row: 0, column: 0 })).toBeNull();
  });
});
