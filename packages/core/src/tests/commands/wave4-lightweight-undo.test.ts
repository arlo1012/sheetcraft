import { describe, expect, test } from "vitest";
import {
  applyWorkbookCommand,
  createAddSheetCommand,
  createApplySubtotalsCommand,
  createBatchCommandsCommand,
  createBatchDeleteSheetsCommand,
  createBatchSetCellContentsCommand,
  createBatchSetSheetPropertiesCommand,
  createCreateTableCommand,
  createDeleteCellsCommand,
  createInsertCellsCommand,
  createMoveSheetAxisCommand,
  createRemoveDuplicatesCommand,
  createRemovePivotTableCommand,
  createRemoveSubtotalsCommand,
  createRemoveTableCommand,
  createRenameSheetCommand,
  createResizeTableCommand,
  createSetCellContentCommand,
  createSetPivotTableCommand,
  createSetSheetProtectionCommand,
  createSetWorkbookStructureProtectionCommand,
  createSetWorkbookTableStylesCommand,
  createSplitColumnCommand,
  createUpdateTableCommand,
  createUpsertDefinedNameCommand,
  getWorkbookOperation,
  isDefinedNameValid,
  type WorkbookCommand,
} from "../../commands/index.js";
import { WorkbookDomainError } from "../../errors.js";
import { executeWorkbookCommand, redoWorkbookCommand, undoWorkbookCommand } from "../../history.js";
import { serializeWorkbook } from "../../serialization.js";
import { createBuiltinTableStyles } from "../../table-styles.js";
import {
  createSheet,
  getActiveSheet,
  getCellContent,
  getCellHyperlink,
  getCellNamedStyle,
  getCellNote,
  getCellSparkline,
  getCellValue,
  insertSheet,
  setCellContent,
  setCellHyperlink,
  setCellNamedStyle,
  setCellNote,
  setCellSparkline,
  setCellStyle,
  setCellValue,
  setSheetDimensionHidden,
  type Sheet,
  type SheetTable,
} from "../../workbook.js";
import { createTestWorkbookSession } from "../helpers.js";
import { fixture as pivotFixture } from "../pivot-tables/fixture.js";

function populateUnrelatedCells(sheet: Sheet, count = 2_000): void {
  for (let index = 0; index < count; index += 1) {
    const address = { row: 100 + index, column: 10 };
    setCellContent(sheet, address, { kind: "literal", value: `unrelated-${index}` });
    setCellStyle(sheet, address, { bold: true, fillColor: "#f0f4f8" });
  }
}

function expectLightweightRoundTrip(
  session: ReturnType<typeof createTestWorkbookSession>,
  command: WorkbookCommand,
  expectedInverseType: WorkbookCommand["type"],
  maxBytes = 8192,
): WorkbookCommand {
  const before = serializeWorkbook(session.workbook);
  expect(executeWorkbookCommand(session, command)).toBe(true);
  const after = serializeWorkbook(session.workbook);

  const inverse = session.history.undoStack.at(-1)?.command;
  expect(inverse).toBeDefined();
  expect(inverse!.type).toBe(expectedInverseType);
  expect(inverse!.type).not.toBe("restoreSheetState");
  expect(inverse!.type).not.toBe("restoreTableTransaction");
  expect(inverse!.type).not.toBe("restoreCellShift");
  const json = JSON.stringify(inverse);
  expect(json.length).toBeLessThan(maxBytes);
  expect(json).not.toContain("unrelated-");
  expect(structuredClone(inverse)).toEqual(inverse);
  expect(JSON.parse(json)).toEqual(inverse);

  expect(undoWorkbookCommand(session)).toBe(true);
  expect(serializeWorkbook(session.workbook)).toEqual(before);

  const redo = session.history.redoStack.at(-1)?.command;
  expect(redo).toBeDefined();
  expect(redo!.type).not.toBe("restoreSheetState");
  expect(redo!.type).not.toBe("restoreTableTransaction");
  expect(redo!.type).not.toBe("restoreCellShift");
  const redoJson = JSON.stringify(redo);
  expect(redoJson.length).toBeLessThan(maxBytes);
  expect(redoJson).not.toContain("unrelated-");
  expect(structuredClone(redo)).toEqual(redo);
  expect(JSON.parse(redoJson)).toEqual(redo);

  expect(redoWorkbookCommand(session)).toBe(true);
  expect(serializeWorkbook(session.workbook)).toEqual(after);
  return inverse!;
}

function sampleTable(override: Partial<SheetTable> = {}): SheetTable {
  return {
    id: "sales-table",
    name: "Sales",
    range: { start: { row: 0, column: 0 }, end: { row: 2, column: 1 } },
    columns: [
      { id: "col-1", name: "Item" },
      { id: "col-2", name: "Amount" },
    ],
    style: createBuiltinTableStyles("#4f81bd")[1]!,
    headerRow: true,
    totalRow: false,
    firstColumn: false,
    lastColumn: false,
    bandedRows: true,
    bandedColumns: false,
    filterButton: true,
    filter: null,
    ...override,
  };
}

describe("wave4 shared atomic commands and validation", () => {
  test("isDefinedNameValid accepts valid names and rejects cell addresses and booleans", () => {
    expect(isDefinedNameValid("TaxRate")).toBe(true);
    expect(isDefinedNameValid("_sales_2026")).toBe(true);
    expect(isDefinedNameValid("Été")).toBe(true);

    expect(isDefinedNameValid("A1")).toBe(false);
    expect(isDefinedNameValid("XFD1048576")).toBe(false);
    expect(isDefinedNameValid("R1C1")).toBe(false);
    expect(isDefinedNameValid("r12c34")).toBe(false);
    expect(isDefinedNameValid("TRUE")).toBe(false);
    expect(isDefinedNameValid("false")).toBe(false);
    expect(isDefinedNameValid("1invalid")).toBe(false);
    expect(isDefinedNameValid("bad-name")).toBe(false);
    expect(isDefinedNameValid("")).toBe(false);
  });

  test("batchCommands executes sequentially, supports single undo/redo, and preserves operation mapping", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);

    const emptyBatch = createBatchCommandsCommand([]);
    expect(getWorkbookOperation(emptyBatch)).toBe("history.restore");
    expect(executeWorkbookCommand(session, emptyBatch)).toBe(false);

    const batch = createBatchCommandsCommand(
      [
        createSetCellContentCommand(
          sheet.id,
          { row: 0, column: 0 },
          { kind: "literal", value: 10 },
        ),
        createRenameSheetCommand(sheet.id, "Summary"),
        createUpsertDefinedNameCommand(session.workbook, {
          id: "rate",
          name: "TaxRate",
          reference: `=${sheet.name}!$A$1`,
        }),
      ],
      sheet.id,
    );
    expect(getWorkbookOperation(batch)).toBe("cells.edit");

    const before = serializeWorkbook(session.workbook);
    expect(executeWorkbookCommand(session, batch)).toBe(true);
    const after = serializeWorkbook(session.workbook);
    expect(session.history.undoStack).toHaveLength(1);
    expect(getWorkbookOperation(session.history.undoStack[0]!.command)).toBe("formulas.names");
    expect(getCellValue(sheet, { row: 0, column: 0 })).toBe(10);
    expect(sheet.name).toBe("Summary");
    expect(session.workbook.definedNames.get("rate")?.name).toBe("TaxRate");

    expect(undoWorkbookCommand(session)).toBe(true);
    expect(serializeWorkbook(session.workbook)).toEqual(before);

    expect(redoWorkbookCommand(session)).toBe(true);
    expect(serializeWorkbook(session.workbook)).toEqual(after);

    const restoreBatch = createBatchCommandsCommand([
      createBatchSetCellContentsCommand([
        {
          sheetId: sheet.id,
          address: { row: 1, column: 0 },
          content: { kind: "literal", value: 99 },
        },
      ]),
    ]);
    const pureRestore = applyWorkbookCommand(session.workbook, restoreBatch);
    expect(pureRestore).toBeDefined();
    const restoreOnlyBatch = createBatchCommandsCommand([
      {
        type: "restoreCellContentAndStyle",
        sheetId: sheet.id,
        changes: [{ address: { row: 1, column: 0 }, content: null, style: null }],
      },
    ]);
    expect(getWorkbookOperation(restoreOnlyBatch)).toBe("history.restore");
  });

  test("batchCommands rolls back all applied steps atomically when a nested command throws", () => {
    const session = createTestWorkbookSession();
    const first = getActiveSheet(session.workbook);
    const second = createSheet("Locked", "locked");
    insertSheet(session.workbook, second);
    executeWorkbookCommand(session, createSetSheetProtectionCommand(second.id, true));

    const before = serializeWorkbook(session.workbook);
    const historyLength = session.history.undoStack.length;

    const failing = createBatchCommandsCommand([
      createSetCellContentCommand(first.id, { row: 0, column: 0 }, { kind: "literal", value: "x" }),
      createRenameSheetCommand(first.id, "RenamedBeforeFail"),
      createSetCellContentCommand(
        second.id,
        { row: 0, column: 0 },
        { kind: "literal", value: "fail" },
      ),
    ]);

    expect(() => executeWorkbookCommand(session, failing)).toThrow(WorkbookDomainError);
    expect(serializeWorkbook(session.workbook)).toEqual(before);
    expect(session.history.undoStack).toHaveLength(historyLength);

    // Also enforces sheetId protection upfront when batch specifies a protected sheetId.
    const protectedTarget = createBatchCommandsCommand(
      [createAddSheetCommand(session.workbook, { id: "new-sheet", name: "Added" })],
      second.id,
    );
    expect(() => applyWorkbookCommand(session.workbook, protectedTarget)).toThrow(
      WorkbookDomainError,
    );
    expect(serializeWorkbook(session.workbook)).toEqual(before);
  });

  test("batchSetSheetProperties updates multiple sheets, clears tabColor across JSON, and guards last_visible_sheet & protection", () => {
    const session = createTestWorkbookSession();
    const s1 = getActiveSheet(session.workbook);
    const s2 = createSheet("S2", "s2");
    const s3 = createSheet("S3", "s3");
    s2.properties.tabColor = "#112233";
    insertSheet(session.workbook, s2);
    insertSheet(session.workbook, s3);

    const before = serializeWorkbook(session.workbook);
    const cmd = createBatchSetSheetPropertiesCommand([
      { sheetId: s1.id, patch: { hidden: true, tabColor: "#abcdef" } },
      { sheetId: s2.id, patch: { tabColor: undefined, pinned: true } },
    ]);
    expect(getWorkbookOperation(cmd)).toBe("sheets.properties");
    const wire = JSON.parse(JSON.stringify(cmd)) as typeof cmd;

    expect(executeWorkbookCommand(session, wire)).toBe(true);
    const after = serializeWorkbook(session.workbook);
    expect(s1.properties.hidden).toBe(true);
    expect(s1.properties.tabColor).toBe("#ABCDEF");
    expect(s2.properties.tabColor).toBeUndefined();
    expect(s2.properties.pinned).toBe(true);
    expect(session.workbook.activeSheetId).toBe(s2.id);

    const undoJson = JSON.parse(
      JSON.stringify(session.history.undoStack.at(-1)!.command),
    ) as WorkbookCommand;
    expect(undoJson.type).toBe("batchSetSheetProperties");
    session.history.undoStack.at(-1)!.command = undoJson;

    expect(undoWorkbookCommand(session)).toBe(true);
    expect(serializeWorkbook(session.workbook)).toEqual(before);
    expect(s1.properties.tabColor).toBeUndefined();
    expect(s2.properties.tabColor).toBe("#112233");

    expect(redoWorkbookCommand(session)).toBe(true);
    expect(serializeWorkbook(session.workbook)).toEqual(after);

    // Rejects hiding every remaining visible sheet atomically.
    const hideAll = createBatchSetSheetPropertiesCommand([
      { sheetId: s2.id, patch: { hidden: true } },
      { sheetId: s3.id, patch: { hidden: true } },
    ]);
    expect(() => applyWorkbookCommand(session.workbook, hideAll)).toThrow(/visible sheet/);
    expect(serializeWorkbook(session.workbook)).toEqual(after);

    // Workbook structure protection blocks hidden changes in batch.
    applyWorkbookCommand(session.workbook, createSetWorkbookStructureProtectionCommand(true));
    expect(() =>
      applyWorkbookCommand(
        session.workbook,
        createBatchSetSheetPropertiesCommand([{ sheetId: s3.id, patch: { hidden: true } }]),
      ),
    ).toThrow(WorkbookDomainError);
    expect(serializeWorkbook(session.workbook).sheets[2]!.properties.hidden).toBe(false);
  });

  test("batchDeleteSheets removes multiple sheets atomically with single-step undo/redo and guards", () => {
    const session = createTestWorkbookSession();
    const s1 = getActiveSheet(session.workbook);
    const s2 = createSheet("Second", "s2");
    const s3 = createSheet("Third", "s3");
    insertSheet(session.workbook, s2);
    insertSheet(session.workbook, s3);
    session.workbook.activeSheetId = s2.id;
    setCellContent(s2, { row: 0, column: 0 }, { kind: "literal", value: 42 });
    setCellContent(
      s1,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=Second!A1*2" } },
    );

    const before = serializeWorkbook(session.workbook);
    const cmd = createBatchDeleteSheetsCommand([s2.id, s3.id]);
    expect(getWorkbookOperation(cmd)).toBe("sheets.delete");

    expect(executeWorkbookCommand(session, cmd)).toBe(true);
    const after = serializeWorkbook(session.workbook);
    expect([...session.workbook.sheets.keys()]).toEqual([s1.id]);
    expect(session.workbook.activeSheetId).toBe(s1.id);
    expect(session.history.undoStack).toHaveLength(1);

    expect(undoWorkbookCommand(session)).toBe(true);
    expect(serializeWorkbook(session.workbook)).toEqual(before);
    expect([...session.workbook.sheets.keys()]).toEqual([s1.id, s2.id, s3.id]);
    expect(session.workbook.activeSheetId).toBe(s2.id);

    expect(redoWorkbookCommand(session)).toBe(true);
    expect(serializeWorkbook(session.workbook)).toEqual(after);

    // Rejects deleting all remaining visible sheets.
    expect(() =>
      applyWorkbookCommand(session.workbook, createBatchDeleteSheetsCommand([s1.id])),
    ).toThrow(/at least one sheet/);

    // Structure protection blocks batchDeleteSheets.
    const s4 = createSheet("Fourth", "s4");
    insertSheet(session.workbook, s4);
    applyWorkbookCommand(session.workbook, createSetWorkbookStructureProtectionCommand(true));
    expect(() =>
      applyWorkbookCommand(session.workbook, createBatchDeleteSheetsCommand([s4.id])),
    ).toThrow(WorkbookDomainError);
    expect(session.workbook.sheets.has(s4.id)).toBe(true);
  });
});

describe("wave4 P1.7 lightweight undo across 2,000-cell sheets", () => {
  test("table create, update (header/totals/rename), resize, remove, cell-edit, and styles avoid full snapshots", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const other = createSheet("Other", "other");
    insertSheet(session.workbook, other);
    populateUnrelatedCells(sheet, 2_000);
    setCellValue(sheet, { row: 0, column: 0 }, "Item");
    setCellValue(sheet, { row: 0, column: 1 }, "Amount");
    setCellValue(sheet, { row: 1, column: 0 }, "Pen");
    setCellValue(sheet, { row: 1, column: 1 }, 5);
    setCellValue(sheet, { row: 2, column: 0 }, "Book");
    setCellValue(sheet, { row: 2, column: 1 }, 8);
    setCellContent(
      other,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=SUM(Sales[Amount])" } },
    );

    expectLightweightRoundTrip(
      session,
      createCreateTableCommand(sheet.id, sampleTable()),
      "restoreTableEdit",
    );

    expectLightweightRoundTrip(
      session,
      createUpdateTableCommand(sheet.id, "sales-table", { name: "Orders", totalRow: true }),
      "restoreTableEdit",
    );
    expect(getCellContent(other, { row: 0, column: 0 })).toEqual({
      kind: "formula",
      formula: { source: "=SUM(Orders[Amount])" },
    });

    expectLightweightRoundTrip(
      session,
      createBatchSetCellContentsCommand([
        {
          sheetId: sheet.id,
          address: { row: 0, column: 1 },
          content: { kind: "literal", value: "TotalCost" },
        },
      ]),
      "restoreTableEdit",
    );

    expectLightweightRoundTrip(
      session,
      createResizeTableCommand(sheet.id, "sales-table", {
        start: { row: 0, column: 0 },
        end: { row: 4, column: 1 },
      }),
      "restoreTableEdit",
    );

    const stylesInverse = expectLightweightRoundTrip(
      session,
      createSetWorkbookTableStylesCommand(createBuiltinTableStyles("#1f4e78"), "table-style-1"),
      "restoreTableEdit",
      40960,
    );
    expect("cellDeltas" in stylesInverse).toBe(false);

    expectLightweightRoundTrip(
      session,
      createRemoveTableCommand(sheet.id, "sales-table"),
      "restoreTableEdit",
    );

    // Also create headerless table (exercises cell shift inside table transaction).
    expectLightweightRoundTrip(
      session,
      createCreateTableCommand(
        sheet.id,
        sampleTable({
          id: "headerless",
          name: "Headerless",
          range: { start: { row: 10, column: 0 }, end: { row: 11, column: 1 } },
        }),
        { hasHeaders: false },
      ),
      "restoreTableEdit",
    );
  });

  test("cell-shift (insertCells/deleteCells) uses RestoreCellShiftDeltaCommand without snapshotting unrelated cells", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const other = createSheet("Other", "other");
    insertSheet(session.workbook, other);
    populateUnrelatedCells(sheet, 2_000);

    setCellValue(sheet, { row: 0, column: 0 }, 10);
    setCellValue(sheet, { row: 1, column: 0 }, 20);
    setCellValue(sheet, { row: 2, column: 0 }, 30);
    setCellContent(
      other,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: `=${sheet.name}!A2` } },
    );
    session.workbook.definedNames.set("dn1", {
      id: "dn1",
      name: "TargetCell",
      reference: { sheetId: sheet.id, start: { row: 1, column: 0 }, end: { row: 2, column: 0 } },
    });

    expectLightweightRoundTrip(
      session,
      createInsertCellsCommand(
        sheet.id,
        { start: { row: 1, column: 0 }, end: { row: 1, column: 0 } },
        "down",
      ),
      "restoreCellShiftDelta",
    );
    expect(getCellValue(sheet, { row: 2, column: 0 })).toBe(20);

    expectLightweightRoundTrip(
      session,
      createDeleteCellsCommand(
        sheet.id,
        { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
        "up",
      ),
      "restoreCellShiftDelta",
    );
    expect(getCellValue(sheet, { row: 1999 + 100, column: 10 })).toBe("unrelated-1999");
  });

  test("axis-move uses RestoreMoveSheetAxisCommand with in-place band permutation", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    populateUnrelatedCells(sheet, 2_000);

    setCellValue(sheet, { row: 1, column: 0 }, "RowOne");
    setCellValue(sheet, { row: 2, column: 0 }, "RowTwo");
    setCellContent(sheet, { row: 10, column: 0 }, { kind: "formula", formula: { source: "=B2" } });
    sheet.rowHeights.set(1, 36);
    setSheetDimensionHidden(sheet, "row", 1, true);

    expectLightweightRoundTrip(
      session,
      createMoveSheetAxisCommand(sheet.id, "row", 1, 1, 4),
      "restoreMoveSheetAxis",
    );
    expect(getCellValue(sheet, { row: 4, column: 0 })).toBe("RowOne");
    expect(sheet.rowHeights.get(4)).toBe(36);
    expect(sheet.hiddenRows?.has(4)).toBe(true);
    expect(getCellValue(sheet, { row: 2099, column: 10 })).toBe("unrelated-1999");
  });

  test("splitColumn & non-table removeDuplicates emit RestoreCellContentAndStyleCommand preserving rich cell metadata; table removeDuplicates emits RestoreTableEditCommand", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    populateUnrelatedCells(sheet, 2_000);

    // Rich cell metadata on destination cells stays intact across splitColumn & undo.
    setCellValue(sheet, { row: 0, column: 0 }, "a,b");
    setCellValue(sheet, { row: 1, column: 0 }, "c,d");
    setCellNote(sheet, { row: 1, column: 1 }, { text: "keep-note" });
    setCellHyperlink(sheet, { row: 1, column: 1 }, { target: "https://example.com" });
    setCellSparkline(
      sheet,
      { row: 1, column: 1 },
      {
        type: "line",
        sourceSheetId: sheet.id,
        source: { start: { row: 5, column: 5 }, end: { row: 5, column: 6 } },
        color: "#112233",
        negativeColor: "#aa0000",
        markers: false,
        axis: false,
        showHidden: false,
        empty: "gap",
      },
    );
    setCellNamedStyle(
      sheet,
      { row: 1, column: 1 },
      { fillColor: "#ffffff" },
      {
        styleId: "accent",
        includes: ["fill"],
      },
    );

    expectLightweightRoundTrip(
      session,
      createSplitColumnCommand(
        sheet.id,
        0,
        { start: { row: 0, column: 0 }, end: { row: 1, column: 0 } },
        {
          mode: "delimiter",
          delimiter: ",",
          destinationColumn: 0,
          destinationRow: 1,
          overwrite: true,
        },
      ),
      "restoreCellContentAndStyle",
    );
    expect(getCellNote(sheet, { row: 1, column: 1 })?.text).toBe("keep-note");
    expect(getCellHyperlink(sheet, { row: 1, column: 1 })?.target).toBe("https://example.com");
    expect(getCellSparkline(sheet, { row: 1, column: 1 })?.type).toBe("line");
    expect(getCellNamedStyle(sheet, { row: 1, column: 1 })?.styleId).toBe("accent");

    // Non-table removeDuplicates
    setCellValue(sheet, { row: 5, column: 0 }, "Key");
    setCellValue(sheet, { row: 6, column: 0 }, "X");
    setCellValue(sheet, { row: 7, column: 0 }, "X");
    setCellValue(sheet, { row: 8, column: 0 }, "Y");
    expectLightweightRoundTrip(
      session,
      createRemoveDuplicatesCommand(
        sheet.id,
        { start: { row: 5, column: 0 }, end: { row: 8, column: 0 } },
        [0],
        { hasHeader: true },
      ),
      "restoreCellContentAndStyle",
    );

    // Table removeDuplicates
    setCellValue(sheet, { row: 20, column: 0 }, "Item");
    setCellValue(sheet, { row: 20, column: 1 }, "Qty");
    setCellValue(sheet, { row: 21, column: 0 }, "A");
    setCellValue(sheet, { row: 21, column: 1 }, 1);
    setCellValue(sheet, { row: 22, column: 0 }, "A");
    setCellValue(sheet, { row: 22, column: 1 }, 1);
    setCellValue(sheet, { row: 23, column: 0 }, "B");
    setCellValue(sheet, { row: 23, column: 1 }, 2);
    executeWorkbookCommand(
      session,
      createCreateTableCommand(
        sheet.id,
        sampleTable({
          id: "dedupe-tbl",
          name: "DedupeTbl",
          range: { start: { row: 20, column: 0 }, end: { row: 23, column: 1 } },
          columns: [
            { id: "c1", name: "Item" },
            { id: "c2", name: "Qty" },
          ],
        }),
      ),
    );
    expectLightweightRoundTrip(
      session,
      createRemoveDuplicatesCommand(
        sheet.id,
        { start: { row: 20, column: 0 }, end: { row: 23, column: 1 } },
        [0],
        { tableId: "dedupe-tbl" },
      ),
      "restoreTableEdit",
    );
  });

  test("subtotal apply/replace/remove emit RestoreSubtotalTransactionCommand without snapshotting unrelated cells", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    populateUnrelatedCells(sheet, 2_000);

    [
      ["Group", "Amount"],
      ["A", 2],
      ["A", 3],
      ["B", 4],
    ].forEach((rowValues, r) =>
      rowValues.forEach((value, c) => setCellValue(sheet, { row: r, column: c }, value)),
    );

    expectLightweightRoundTrip(
      session,
      createApplySubtotalsCommand(
        sheet.id,
        { start: { row: 0, column: 0 }, end: { row: 3, column: 1 } },
        [0],
        [1],
        "sum",
        { hasHeader: true, labels: { subtotal: "Total", grandTotal: "Grand Total" } },
      ),
      "restoreSubtotalTransaction",
      16384,
    );

    expectLightweightRoundTrip(
      session,
      createRemoveSubtotalsCommand(sheet.id),
      "restoreSubtotalTransaction",
      16384,
    );
  });

  test("setPivotTable & removePivotTable emit RestorePivotTableStateCommand with output-range-only cells", () => {
    const { session, destination, table } = pivotFixture();
    populateUnrelatedCells(destination, 2_000);

    expectLightweightRoundTrip(
      session,
      createSetPivotTableCommand(destination.id, table, { overwrite: true }),
      "restorePivotTableState",
      16384,
    );

    const moved = { ...table, anchor: { row: 12, column: 2 } };
    expectLightweightRoundTrip(
      session,
      createSetPivotTableCommand(destination.id, moved, { overwrite: true }),
      "restorePivotTableState",
      16384,
    );

    expectLightweightRoundTrip(
      session,
      createRemovePivotTableCommand(destination.id, table.id, true),
      "restorePivotTableState",
      16384,
    );
  });
});
