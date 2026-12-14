import { describe, expect, test } from "vitest";
import {
  applyWorkbookCommand,
  createAddSheetOutlineGroupCommand,
  createClearSheetOutlineCommand,
  createMergeCellsCommand,
  createRemoveSheetOutlineGroupCommand,
  createSetSheetFilterCriteriaCommand,
  createSetSheetFreezePanesCommand,
  createSetSheetOutlineGroupCollapsedCommand,
  createSetSheetOutlineGroupsCollapsedCommand,
  createSetSheetOutlineLevelCommand,
  createSetSheetPageSetupCommand,
  createSetSheetProtectionCommand,
  createUngroupSheetRangeCommand,
  createUnmergeCellsCommand,
  tryApplyWorkbookCommand,
  type WorkbookCommand,
} from "../../commands/index.js";
import { executeWorkbookCommand, redoWorkbookCommand, undoWorkbookCommand } from "../../history.js";
import { DEFAULT_SHEET_PAGE_SETUP } from "../../page-setup.js";
import type { FramedFloatingImage } from "../../picture-object.js";
import { serializeWorkbook } from "../../serialization.js";
import type { ShapeGroupDrawing } from "../../shape-group.js";
import type { SheetFramedGraphicDrawing } from "../../sheet-drawings.js";
import { MAX_SHEET_ROWS } from "../../sheet-limits.js";
import {
  createSheetSparseState,
  getActiveSheet,
  getCellContent,
  getCellStyle,
  setCellContent,
  setCellHyperlink,
  setCellNamedStyle,
  setCellNote,
  setCellSparkline,
  setCellStyle,
  setSheetDimensionHidden,
  type Sheet,
} from "../../workbook.js";
import { legacyShapeDrawing } from "../drawings/shape-style-fixture.js";
import { createTestWorkbookSession } from "../helpers.js";

function populateUnrelatedCells(sheet: Sheet, count = 2_000): void {
  for (let index = 0; index < count; index += 1) {
    const address = { row: 100 + index, column: 10 };
    setCellContent(sheet, address, { kind: "literal", value: `unrelated-${index}` });
    setCellStyle(sheet, address, { bold: true, fillColor: "#f0f4f8" });
  }
}

function createPopulatedSession(cellCount = 2_000) {
  const session = createTestWorkbookSession();
  const sheet = getActiveSheet(session.workbook);
  populateUnrelatedCells(sheet, cellCount);
  return { session, sheet };
}

function expectLightweightRoundTrip(
  session: ReturnType<typeof createTestWorkbookSession>,
  command: WorkbookCommand,
  expectedInverseType: WorkbookCommand["type"],
): WorkbookCommand {
  const before = serializeWorkbook(session.workbook);
  expect(executeWorkbookCommand(session, command)).toBe(true);
  const after = serializeWorkbook(session.workbook);
  const inverse = session.history.undoStack.at(-1)?.command;
  expect(inverse).toBeDefined();
  expect(inverse!.type).toBe(expectedInverseType);
  expect(inverse!.type).not.toBe("restoreSheetState");
  expect(JSON.stringify(inverse).length).toBeLessThan(4096);
  expect(structuredClone(inverse)).toEqual(inverse);
  expect(JSON.parse(JSON.stringify(inverse))).toEqual(inverse);

  expect(undoWorkbookCommand(session)).toBe(true);
  expect(serializeWorkbook(session.workbook)).toEqual(before);

  const redoCommand = session.history.redoStack.at(-1)?.command;
  expect(redoCommand).toBeDefined();
  expect(redoCommand!.type).toBe(expectedInverseType);
  expect(redoCommand!.type).not.toBe("restoreSheetState");
  expect(JSON.stringify(redoCommand).length).toBeLessThan(4096);

  expect(redoWorkbookCommand(session)).toBe(true);
  expect(serializeWorkbook(session.workbook)).toEqual(after);
  return inverse!;
}

function createFramedPicture(startRowOffset: number, heightRatio: number): FramedFloatingImage {
  return {
    id: "framed-picture",
    assetId: "asset-1",
    altText: "Framed",
    frame: {
      kind: "object-frame-v1",
      anchor: {
        mode: "move-and-size",
        start: { row: { index: 1, offset: startRowOffset }, column: { index: 0, offset: 0 } },
        end: { row: { index: 2, offset: 5 }, column: { index: 1, offset: 0 } },
      },
      angleDeg: 0,
      source: { widthRatio: 1, heightRatio, offsetXRatio: 0, offsetYRatio: 0 },
    },
  };
}

function createFramedShape(
  startColumn: number,
  startRow: number,
  endColumn: number,
  endRow: number,
): SheetFramedGraphicDrawing {
  const {
    anchor: _anchor,
    offsetX: _x,
    offsetY: _y,
    width: _width,
    height: _height,
    ...body
  } = legacyShapeDrawing();
  return {
    ...body,
    kind: "shape",
    id: "framed-shape",
    shapeFrame: {
      kind: "shape-frame-v1",
      anchor: {
        mode: "move-and-size",
        start: { row: { index: startRow, offset: 0 }, column: { index: startColumn, offset: 0 } },
        end: { row: { index: endRow, offset: 0 }, column: { index: endColumn, offset: 0 } },
      },
    },
  };
}

function createFramedShapeGroup(heightRatio: number): ShapeGroupDrawing {
  const {
    anchor: _anchor,
    offsetX: _x,
    offsetY: _y,
    width: _width,
    height: _height,
    ...body
  } = legacyShapeDrawing();
  return {
    kind: "shapeGroup",
    id: "shape-group",
    name: "Group",
    rotation: 0,
    shapeFrame: {
      kind: "shape-frame-v1",
      anchor: {
        mode: "move-and-size",
        start: { row: { index: 1, offset: 23.5 }, column: { index: 0, offset: 0 } },
        end: { row: { index: 2, offset: 5 }, column: { index: 1, offset: 0 } },
      },
    },
    members: [
      {
        ...body,
        kind: "shape",
        id: "child-shape",
        groupFrame: {
          kind: "shape-group-local-v1",
          rect: { xRatio: 0, yRatio: 0, widthRatio: 1, heightRatio },
        },
      },
    ],
  };
}

describe("lightweight field and delta inverse commands", () => {
  test("baseline populated sheet exceeds 4096 bytes when snapshotted", () => {
    const { sheet } = createPopulatedSession();
    expect(JSON.stringify(createSheetSparseState(sheet)).length).toBeGreaterThan(100_000);
  });

  test("setSheetPageSetup emits a lightweight setSheetPageSetup inverse and handles no-ops", () => {
    const { session, sheet } = createPopulatedSession();
    expectLightweightRoundTrip(
      session,
      createSetSheetPageSetupCommand(sheet.id, {
        ...DEFAULT_SHEET_PAGE_SETUP,
        orientation: "landscape",
        scale: 80,
        rowBreaks: [12, 5, 12],
        printArea: { start: { row: 0, column: 0 }, end: { row: 5, column: 4 } },
      }),
      "setSheetPageSetup",
    );

    const beforeNoop = serializeWorkbook(session.workbook);
    undoWorkbookCommand(session);
    expect(session.history.redoStack).toHaveLength(1);
    expect(
      executeWorkbookCommand(
        session,
        createSetSheetPageSetupCommand(sheet.id, DEFAULT_SHEET_PAGE_SETUP),
      ),
    ).toBe(false);
    expect(session.history.undoStack).toHaveLength(0);
    expect(session.history.redoStack).toHaveLength(1);
    expect(redoWorkbookCommand(session)).toBe(true);
    expect(serializeWorkbook(session.workbook)).toEqual(beforeNoop);
  });

  test("setSheetFreezePanes emits a lightweight inverse and enforces merge boundary validation", () => {
    const { session, sheet } = createPopulatedSession();
    expectLightweightRoundTrip(
      session,
      createSetSheetFreezePanesCommand(sheet.id, { rows: 2, columns: 3 }),
      "setSheetFreezePanes",
    );

    expect(
      executeWorkbookCommand(
        session,
        createSetSheetFreezePanesCommand(sheet.id, { rows: 2, columns: 3 }),
      ),
    ).toBe(false);

    executeWorkbookCommand(
      session,
      createSetSheetFreezePanesCommand(sheet.id, { rows: 0, columns: 0 }),
    );
    executeWorkbookCommand(
      session,
      createMergeCellsCommand(sheet.id, {
        start: { row: 1, column: 1 },
        end: { row: 3, column: 3 },
      }),
    );
    const before = serializeWorkbook(session.workbook);
    expect(
      tryApplyWorkbookCommand(
        session.workbook,
        createSetSheetFreezePanesCommand(sheet.id, { rows: 2, columns: 0 }),
      ),
    ).toMatchObject({
      ok: false,
      error: { code: "invalid_command_payload" },
    });
    expect(serializeWorkbook(session.workbook)).toEqual(before);

    // Boundary check still runs even when freezePanes would match existing sheet.freezePanes.
    sheet.freezePanes = { rows: 2, columns: 0 };
    expect(
      tryApplyWorkbookCommand(
        session.workbook,
        createSetSheetFreezePanesCommand(sheet.id, { rows: 2, columns: 0 }),
      ),
    ).toMatchObject({
      ok: false,
      error: { code: "invalid_command_payload" },
    });
  });

  test("outline commands emit lightweight restoreSheetOutlineState inverses across all variants", () => {
    const { session, sheet } = createPopulatedSession();
    setSheetDimensionHidden(sheet, "row", 30, true);

    const addInverse = expectLightweightRoundTrip(
      session,
      createAddSheetOutlineGroupCommand(sheet.id, {
        id: "r1",
        axis: "row",
        start: 1,
        end: 5,
        collapsed: false,
      }),
      "restoreSheetOutlineState",
    );
    expect(addInverse).not.toHaveProperty("hiddenRows");
    expect(addInverse).not.toHaveProperty("hiddenColumns");

    expectLightweightRoundTrip(
      session,
      createAddSheetOutlineGroupCommand(sheet.id, {
        id: "c1",
        axis: "column",
        start: 2,
        end: 4,
        collapsed: false,
      }),
      "restoreSheetOutlineState",
    );

    const collapseInverse = expectLightweightRoundTrip(
      session,
      createSetSheetOutlineGroupCollapsedCommand(sheet.id, "r1", true),
      "restoreSheetOutlineState",
    );
    expect(collapseInverse).not.toHaveProperty("hiddenRows");

    expectLightweightRoundTrip(
      session,
      createSetSheetOutlineGroupsCollapsedCommand(sheet.id, ["r1", "c1"], false),
      "restoreSheetOutlineState",
    );

    expectLightweightRoundTrip(
      session,
      createSetSheetOutlineLevelCommand(sheet.id, "row", 0),
      "restoreSheetOutlineState",
    );

    // Lowering a collapsed row group updates hiddenRows only, omitting hiddenColumns.
    const ungroupInverse = expectLightweightRoundTrip(
      session,
      createUngroupSheetRangeCommand(sheet.id, "row", 2, 3),
      "restoreSheetOutlineState",
    );
    expect(ungroupInverse).toMatchObject({
      type: "restoreSheetOutlineState",
      hiddenRows: [30],
    });
    expect(ungroupInverse).not.toHaveProperty("hiddenColumns");

    const clearInverse = expectLightweightRoundTrip(
      session,
      createClearSheetOutlineCommand(sheet.id),
      "restoreSheetOutlineState",
    );
    expect(clearInverse).toMatchObject({
      type: "restoreSheetOutlineState",
      hiddenRows: [30, 2, 3].sort((a, b) => a - b),
    });
    expect(clearInverse).not.toHaveProperty("hiddenColumns");

    // Removing a single group after undoing clearSheetOutline also stays lightweight.
    undoWorkbookCommand(session);
    expectLightweightRoundTrip(
      session,
      createRemoveSheetOutlineGroupCommand(sheet.id, "c1"),
      "restoreSheetOutlineState",
    );
  });

  test("outline hidden-axis preflight rejects invalid framed pictures and shapes atomically", () => {
    const picSession = createTestWorkbookSession();
    const picSheet = getActiveSheet(picSession.workbook);
    picSheet.floatingImages = [createFramedPicture(23.5, 2e-15)];
    executeWorkbookCommand(
      picSession,
      createAddSheetOutlineGroupCommand(picSheet.id, {
        id: "pic-row",
        axis: "row",
        start: 2,
        end: 2,
        collapsed: true,
      }),
    );
    const picBefore = serializeWorkbook(picSession.workbook);
    expect(() =>
      executeWorkbookCommand(picSession, createClearSheetOutlineCommand(picSheet.id)),
    ).toThrow(/cannot be represented/);
    expect(serializeWorkbook(picSession.workbook)).toEqual(picBefore);

    const shapeGroupSession = createTestWorkbookSession();
    const shapeGroupSheet = getActiveSheet(shapeGroupSession.workbook);
    shapeGroupSheet.drawings = [createFramedShapeGroup(2e-15)];
    executeWorkbookCommand(
      shapeGroupSession,
      createAddSheetOutlineGroupCommand(shapeGroupSheet.id, {
        id: "shape-row",
        axis: "row",
        start: 2,
        end: 2,
        collapsed: true,
      }),
    );
    const shapeGroupBefore = serializeWorkbook(shapeGroupSession.workbook);
    expect(() =>
      executeWorkbookCommand(
        shapeGroupSession,
        createUngroupSheetRangeCommand(shapeGroupSheet.id, "row", 2, 2),
      ),
    ).toThrow(/cannot be represented/);
    expect(serializeWorkbook(shapeGroupSession.workbook)).toEqual(shapeGroupBefore);

    // Unhiding a column via restoreSheetOutlineState rejects if a framed shape exceeds budget.
    const unhideSession = createTestWorkbookSession();
    const unhideSheet = getActiveSheet(unhideSession.workbook);
    setSheetDimensionHidden(unhideSheet, "column", 0, true);
    unhideSheet.drawings = [createFramedShape(0, 0, 171, 1)];
    const unhideBefore = serializeWorkbook(unhideSession.workbook);
    expect(() =>
      executeWorkbookCommand(unhideSession, {
        type: "restoreSheetOutlineState",
        sheetId: unhideSheet.id,
        outlineGroups: [],
        hiddenColumns: [],
      }),
    ).toThrow(/0–16384/);
    expect(serializeWorkbook(unhideSession.workbook)).toEqual(unhideBefore);

    // Malformed restoreSheetOutlineState payloads reject before mutating.
    for (const badCommand of [
      {
        type: "restoreSheetOutlineState",
        sheetId: unhideSheet.id,
        outlineGroups: [],
        hiddenRows: [-1],
      },
      {
        type: "restoreSheetOutlineState",
        sheetId: unhideSheet.id,
        outlineGroups: [],
        hiddenColumns: [2, 2],
      },
      {
        type: "restoreSheetOutlineState",
        sheetId: unhideSheet.id,
        outlineGroups: [{ id: "", axis: "row", start: 0, end: 1, collapsed: false }],
      },
    ] as unknown as WorkbookCommand[]) {
      expect(tryApplyWorkbookCommand(unhideSession.workbook, badCommand)).toMatchObject({
        ok: false,
        error: { code: "invalid_command_payload" },
      });
      expect(serializeWorkbook(unhideSession.workbook)).toEqual(unhideBefore);
    }
  });

  test("mergeCells and unmergeCells emit lightweight restoreMergedCells inverses and preserve all cell details", () => {
    const { session, sheet } = createPopulatedSession();

    // Rich cell metadata on anchor & subordinate cells, including perimeter borders.
    const a1 = { row: 0, column: 0 };
    const b1 = { row: 0, column: 1 };
    const a2 = { row: 1, column: 0 };
    const b2 = { row: 1, column: 1 };
    setCellContent(sheet, a1, { kind: "literal", value: "Top" });
    setCellNamedStyle(
      sheet,
      a1,
      { borderRight: { style: "thick", color: "#111111" }, bold: true },
      { styleId: "heading-1", includes: ["font"], overrides: ["bold"] },
    );
    setCellHyperlink(sheet, a1, { target: "https://example.com" });
    setCellNote(sheet, a1, { text: "Anchor note" });
    setCellSparkline(sheet, a1, {
      type: "line",
      source: { start: { row: 0, column: 5 }, end: { row: 0, column: 7 } },
      color: "#112233",
      negativeColor: "#445566",
      markers: false,
      axis: false,
      showHidden: false,
      empty: "gap",
    });
    setCellContent(sheet, b1, { kind: "literal", value: "Discard" });
    setCellStyle(sheet, b1, { borderRight: { style: "medium", color: "#223344" } });
    setCellNote(sheet, a2, { text: "Subordinate note" });
    setCellStyle(sheet, b2, { borderBottom: { style: "dashed", color: "#556677" } });

    expectLightweightRoundTrip(
      session,
      createMergeCellsCommand(sheet.id, { start: a1, end: b2 }, "center"),
      "restoreMergedCells",
    );
    expect(getCellStyle(sheet, a1)).toMatchObject({
      bold: true,
      horizontalAlign: "center",
      borderRight: { style: "medium", color: "#223344" },
      borderBottom: { style: "dashed", color: "#556677" },
    });
    expect(getCellContent(sheet, b1)).toBeNull();

    // Unmerge emits restoreMergedCells without a cells array.
    const unmergeInverse = expectLightweightRoundTrip(
      session,
      createUnmergeCellsCommand(sheet.id, { start: a1, end: b2 }),
      "restoreMergedCells",
    );
    expect(unmergeInverse).not.toHaveProperty("cells");

    // Anchor with only an internal border is deleted cleanly on merge and restored on undo.
    const c1 = { row: 0, column: 2 };
    const d1 = { row: 0, column: 3 };
    setCellStyle(sheet, c1, { borderRight: { style: "thin", color: "#123456" } });
    expectLightweightRoundTrip(
      session,
      createMergeCellsCommand(sheet.id, { start: c1, end: d1 }),
      "restoreMergedCells",
    );
    expect(sheet.cells.has("0:2")).toBe(false);

    // Missing anchor materialized from a far perimeter border is deleted on undo.
    const e1 = { row: 0, column: 4 };
    const f1 = { row: 0, column: 5 };
    setCellStyle(sheet, f1, { borderRight: { style: "double", color: "#654321" } });
    expectLightweightRoundTrip(
      session,
      createMergeCellsCommand(sheet.id, { start: e1, end: f1 }),
      "restoreMergedCells",
    );
    expect(getCellStyle(sheet, e1)).toEqual({
      borderRight: { style: "double", color: "#654321" },
    });

    // Whole-column merge exercises the O(sheet.cells.size) resolver branch cleanly without bloated inverses.
    const wholeColInverse = expectLightweightRoundTrip(
      session,
      createMergeCellsCommand(sheet.id, {
        start: { row: 0, column: 8 },
        end: { row: MAX_SHEET_ROWS - 1, column: 8 },
      }),
      "restoreMergedCells",
    );
    expect(wholeColInverse).not.toHaveProperty("cells");
  });

  test("mergeCells preserves filter validation and restoreMergedCells rejects malformed payloads atomically", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    executeWorkbookCommand(
      session,
      createSetSheetFilterCriteriaCommand(
        sheet.id,
        { start: { row: 0, column: 0 }, end: { row: 5, column: 2 } },
        [{ column: 0, allowedValues: [{ kind: "blank" }] }],
      ),
    );
    const beforeFilterReject = serializeWorkbook(session.workbook);
    expect(
      tryApplyWorkbookCommand(
        session.workbook,
        createMergeCellsCommand(sheet.id, {
          start: { row: 1, column: 0 },
          end: { row: 2, column: 0 },
        }),
      ),
    ).toMatchObject({
      ok: false,
      error: { code: "invalid_command_payload" },
    });
    expect(serializeWorkbook(session.workbook)).toEqual(beforeFilterReject);

    // allowMergedCells: false rejects merging inside a filtered column, but allows outside columns.
    executeWorkbookCommand(
      session,
      createSetSheetFilterCriteriaCommand(
        sheet.id,
        { start: { row: 0, column: 0 }, end: { row: 5, column: 2 } },
        [{ column: 0, allowedValues: [{ kind: "blank" }] }],
        { allowMergedCells: false },
      ),
    );
    expect(
      tryApplyWorkbookCommand(
        session.workbook,
        createMergeCellsCommand(sheet.id, {
          start: { row: 1, column: 0 },
          end: { row: 2, column: 0 },
        }),
      ),
    ).toMatchObject({
      ok: false,
      error: { code: "invalid_command_payload" },
    });
    expect(
      executeWorkbookCommand(
        session,
        createMergeCellsCommand(sheet.id, {
          start: { row: 1, column: 1 },
          end: { row: 2, column: 1 },
        }),
      ),
    ).toBe(true);

    const beforeRestoreReject = serializeWorkbook(session.workbook);
    for (const bad of [
      {
        type: "restoreMergedCells",
        sheetId: sheet.id,
        mergedCells: [{ start: { row: 0, column: 0 }, end: { row: 0, column: 0 } }],
      },
      {
        type: "restoreMergedCells",
        sheetId: sheet.id,
        mergedCells: [{ start: { row: 1, column: 0 }, end: { row: 2, column: 0 } }],
      },
      {
        type: "restoreMergedCells",
        sheetId: sheet.id,
        mergedCells: [],
        cells: [
          {
            address: { row: 0, column: 0 },
            content: null,
            style: null,
            namedStyle: null,
            hyperlink: null,
            note: null,
            sparkline: null,
          },
          {
            address: { row: 0, column: 0 },
            content: null,
            style: null,
            namedStyle: null,
            hyperlink: null,
            note: null,
            sparkline: null,
          },
        ],
      },
    ] as unknown as WorkbookCommand[]) {
      expect(tryApplyWorkbookCommand(session.workbook, bad)).toMatchObject({
        ok: false,
        error: { code: "invalid_command_payload" },
      });
      expect(serializeWorkbook(session.workbook)).toEqual(beforeRestoreReject);
    }

    // Matching restoreMergedCells is a genuine no-op.
    expect(
      executeWorkbookCommand(session, {
        type: "restoreMergedCells",
        sheetId: sheet.id,
        mergedCells: [{ start: { row: 1, column: 1 }, end: { row: 2, column: 1 } }],
      }),
    ).toBe(false);
  });

  test("protected sheets reject direct restoreMergedCells and restoreSheetOutlineState while allowing history replay", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    executeWorkbookCommand(
      session,
      createMergeCellsCommand(sheet.id, {
        start: { row: 0, column: 0 },
        end: { row: 1, column: 0 },
      }),
    );
    executeWorkbookCommand(
      session,
      createAddSheetOutlineGroupCommand(sheet.id, {
        id: "g1",
        axis: "row",
        start: 2,
        end: 4,
        collapsed: false,
      }),
    );
    executeWorkbookCommand(session, createSetSheetProtectionCommand(sheet.id, true));

    expect(
      tryApplyWorkbookCommand(session.workbook, {
        type: "restoreMergedCells",
        sheetId: sheet.id,
        mergedCells: [],
      }),
    ).toMatchObject({ ok: false, error: { code: "sheet_protected" } });
    expect(
      tryApplyWorkbookCommand(session.workbook, {
        type: "restoreSheetOutlineState",
        sheetId: sheet.id,
        outlineGroups: [],
      }),
    ).toMatchObject({ ok: false, error: { code: "sheet_protected" } });

    expect(undoWorkbookCommand(session)).toBe(true);
    expect(undoWorkbookCommand(session)).toBe(true);
    expect(undoWorkbookCommand(session)).toBe(true);
    expect(sheet.mergedCells).toEqual([]);
    expect(sheet.outlineGroups).toEqual([]);

    expect(redoWorkbookCommand(session)).toBe(true);
    expect(redoWorkbookCommand(session)).toBe(true);
    expect(sheet.mergedCells).toEqual([
      { start: { row: 0, column: 0 }, end: { row: 1, column: 0 } },
    ]);
    expect(sheet.outlineGroups).toHaveLength(1);
    expect(() =>
      applyWorkbookCommand(
        session.workbook,
        { type: "restoreMergedCells", sheetId: sheet.id, mergedCells: [] },
        { fromHistory: true },
      ),
    ).not.toThrow();
  });
});
