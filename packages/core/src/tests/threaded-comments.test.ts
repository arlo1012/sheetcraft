import { describe, expect, test } from "vitest";
import { getCellRangeThreadedComments } from "../clipboard.js";
import {
  createAdvancedFilterCommand,
  createApplySubtotalsCommand,
  createBatchSetCellContentsCommand,
  createClearCellRangeCommand,
  createClearCellThreadedCommentsCommand,
  createCreateTableCommand,
  createDeleteCellsCommand,
  createDeleteSheetAxisCommand,
  createInsertCellsCommand,
  createInsertSheetAxisCommand,
  createMoveCellRangeCommand,
  createPasteCellContentsCommand,
  createRemoveSubtotalsCommand,
  createSetCellThreadedCommentCommand,
  createSetCellThreadedCommentsCommand,
  createSortSheetRangeCommand,
  getWorkbookOperation,
} from "../commands/index.js";
import { cloneSparseState } from "../commands/helpers.js";
import { createBuiltinTableStyles } from "../table-styles.js";
import { executeWorkbookCommand, redoWorkbookCommand, undoWorkbookCommand } from "../history.js";
import {
  deserializeSheet,
  deserializeWorkbook,
  serializeSheet,
  serializeWorkbook,
} from "../serialization.js";
import {
  areCellThreadedCommentsEqual,
  cloneCellThreadedComments,
  cloneWorkbookPerson,
  normalizeCellThreadedComments,
  normalizeWorkbookPerson,
  normalizeWorkbookPersons,
  type CellThreadedComment,
  type WorkbookPerson,
} from "../threaded-comments.js";
import {
  createSheet,
  createSheetSparseState,
  getActiveSheet,
  getCellContent,
  getCellThreadedComments,
  getWorkbookPerson,
  replaceSheetSparseState,
  setCellContent,
  setCellNote,
  setCellStyle,
  setCellThreadedComments,
  setCellValue,
  upsertWorkbookPerson,
} from "../workbook.js";
import { createTestWorkbookSession } from "./helpers.js";

const alice: WorkbookPerson = {
  id: "person-alice",
  displayName: "Alice",
  userId: "u-alice",
  providerId: "aad",
};

const bob: WorkbookPerson = {
  id: "person-bob",
  displayName: "Bob",
};

const makeThread = (): CellThreadedComment[] => [
  {
    id: "c-root",
    personId: alice.id,
    text: "Please check @Bob",
    createdAt: "2026-01-10T10:00:00.000Z",
    done: false,
    mentions: [
      {
        mentionpersonId: bob.id,
        mentionId: "m-1",
        startIndex: 13,
        length: 4,
      },
    ],
  },
  {
    id: "c-reply",
    parentId: "c-root",
    personId: bob.id,
    text: "Looks good now",
    createdAt: "2026-01-10T10:05:00.000Z",
  },
];

describe("threaded comments and workbook persons", () => {
  test("validates, clones, and compares workbook persons and threaded comments", () => {
    const normalizedPerson = normalizeWorkbookPerson({
      id: " p1 ",
      displayName: " Alice Smith ",
      userId: " u1 ",
      providerId: " local ",
    });
    expect(normalizedPerson).toEqual({
      id: "p1",
      displayName: "Alice Smith",
      userId: "u1",
      providerId: "local",
    });
    const clonedPerson = cloneWorkbookPerson(normalizedPerson);
    clonedPerson.displayName = "Changed";
    expect(normalizedPerson.displayName).toBe("Alice Smith");
    expect(normalizeWorkbookPersons([])).toBeUndefined();
    expect(() => normalizeWorkbookPersons([alice, { id: alice.id, displayName: "Dup" }])).toThrow();

    const input = makeThread();
    const normalizedComments = normalizeCellThreadedComments(input)!;
    const clonedComments = cloneCellThreadedComments(normalizedComments)!;
    clonedComments[0]!.mentions![0]!.mentionId = "changed";
    expect(normalizedComments[0]!.mentions![0]!.mentionId).toBe("m-1");
    expect(areCellThreadedCommentsEqual(input, normalizedComments)).toBe(true);
    expect(areCellThreadedCommentsEqual(undefined, [])).toBe(true);

    for (const invalid of [
      [
        { id: "c1", personId: "p1", text: "hi", createdAt: "2026-01-10T10:00:00Z" },
        { id: "c1", personId: "p1", text: "dup", createdAt: "2026-01-10T10:01:00Z" },
      ],
      [
        {
          id: "c1",
          parentId: "c1",
          personId: "p1",
          text: "self",
          createdAt: "2026-01-10T10:00:00Z",
        },
      ],
      [
        {
          id: "c1",
          parentId: "missing",
          personId: "p1",
          text: "orphan",
          createdAt: "2026-01-10T10:00:00Z",
        },
      ],
      [
        { id: "c1", parentId: "c2", personId: "p1", text: "a", createdAt: "2026-01-10T10:00:00Z" },
        { id: "c2", parentId: "c1", personId: "p1", text: "b", createdAt: "2026-01-10T10:01:00Z" },
      ],
      [{ id: "c1", personId: "p1", text: "bad date", createdAt: "not-a-timestamp" }],
      [
        {
          id: "c1",
          personId: "p1",
          text: "A🙂B",
          createdAt: "2026-01-10T10:00:00Z",
          mentions: [{ mentionpersonId: "p2", mentionId: "m1", startIndex: 1, length: 1 }],
        },
      ],
    ]) {
      expect(() => normalizeCellThreadedComments(invalid)).toThrow();
    }
  });

  test("preserves note and threadedComments across setCellContent and prunes only empty sparse cells", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const address = { row: 0, column: 0 };

    expect(upsertWorkbookPerson(session.workbook, alice)).toBe(true);
    expect(upsertWorkbookPerson(session.workbook, alice)).toBe(false);
    expect(getWorkbookPerson(session.workbook, alice.id)).toEqual(alice);

    setCellValue(sheet, address, "Revenue");
    setCellNote(sheet, address, { text: "Classic note" });
    setCellThreadedComments(sheet, address, makeThread());

    setCellContent(sheet, address, null);
    expect(getCellContent(sheet, address)).toBeNull();
    expect(sheet.cells.get("0:0")?.note).toEqual({ text: "Classic note" });
    expect(getCellThreadedComments(sheet, address)).toEqual(makeThread());

    setCellNote(sheet, address, null);
    expect(sheet.cells.has("0:0")).toBe(true);

    setCellThreadedComments(sheet, address, []);
    expect(sheet.cells.has("0:0")).toBe(false);
  });

  test("executes SetCellThreadedCommentsCommand with exact cell + persons delta undo/redo", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const address = { row: 2, column: 3 };
    setCellValue(sheet, address, 42);
    upsertWorkbookPerson(session.workbook, alice);

    const updatedAlice: WorkbookPerson = { ...alice, displayName: "Alice Updated" };
    const thread = makeThread();
    const commentCmd = createSetCellThreadedCommentCommand(
      session.workbook,
      sheet.id,
      address,
      thread,
      [updatedAlice, bob],
    );
    expect(getWorkbookOperation(commentCmd)).toBe("comments.edit");
    expect(executeWorkbookCommand(session, commentCmd)).toBe(true);

    expect(getCellThreadedComments(sheet, address)).toEqual(thread);
    expect(session.workbook.persons).toEqual([updatedAlice, bob]);
    const beforeSnapshot = serializeWorkbook(session.workbook);

    const clearCmd = createClearCellThreadedCommentsCommand(session.workbook, sheet.id, {
      start: address,
      end: address,
    });
    expect(clearCmd).not.toBeNull();
    expect(executeWorkbookCommand(session, clearCmd!)).toBe(true);
    expect(getCellThreadedComments(sheet, address)).toBeUndefined();

    expect(undoWorkbookCommand(session)).toBe(true);
    expect(serializeWorkbook(session.workbook)).toEqual(beforeSnapshot);

    expect(undoWorkbookCommand(session)).toBe(true);
    expect(getCellThreadedComments(sheet, address)).toBeUndefined();
    expect(session.workbook.persons).toEqual([alice]);

    expect(redoWorkbookCommand(session)).toBe(true);
    expect(serializeWorkbook(session.workbook)).toEqual(beforeSnapshot);
  });

  test("round-trips workbook persons, cell threads, and comment-only cells through serialization", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    upsertWorkbookPerson(session.workbook, alice);
    upsertWorkbookPerson(session.workbook, bob);
    setCellValue(sheet, { row: 0, column: 0 }, "With content");
    setCellThreadedComments(sheet, { row: 0, column: 0 }, makeThread());
    setCellThreadedComments(sheet, { row: 4, column: 2 }, [
      {
        id: "c-only",
        personId: bob.id,
        text: "Standalone cell comment",
        createdAt: "2026-02-01T12:00:00.000Z",
        done: true,
      },
    ]);

    const snapshot = serializeWorkbook(session.workbook);
    const restoredWorkbook = deserializeWorkbook(snapshot);
    expect(restoredWorkbook.persons).toEqual([alice, bob]);
    const restoredSheet = restoredWorkbook.sheets.get(sheet.id)!;
    expect(getCellThreadedComments(restoredSheet, { row: 0, column: 0 })).toEqual(makeThread());
    expect(getCellThreadedComments(restoredSheet, { row: 4, column: 2 })).toEqual([
      {
        id: "c-only",
        personId: bob.id,
        text: "Standalone cell comment",
        createdAt: "2026-02-01T12:00:00.000Z",
        done: true,
      },
    ]);
    expect(restoredSheet.cells.get("4:2")?.note).toBeUndefined();
    expect(serializeWorkbook(restoredWorkbook)).toEqual(snapshot);

    const soloSheet = createSheet("Solo", "solo");
    setCellThreadedComments(soloSheet, { row: 1, column: 1 }, makeThread());
    const restoredSolo = deserializeSheet(serializeSheet(soloSheet));
    expect(getCellThreadedComments(restoredSolo, { row: 1, column: 1 })).toEqual(makeThread());

    expect(() =>
      deserializeWorkbook({
        ...snapshot,
        persons: [
          { id: "p1", displayName: "One" },
          { id: "p1", displayName: "Dup" },
        ],
      }),
    ).toThrow();
    const invalidCommentSnapshot = serializeWorkbook(session.workbook);
    invalidCommentSnapshot.sheets[0]!.cells[0]!.threadedComments = [
      { id: "bad", personId: alice.id, text: "Invalid date", createdAt: "nope" },
    ];
    expect(() => deserializeWorkbook(invalidCommentSnapshot)).toThrow();
  });

  test("advanced filtering and its undo preserve threads inside and outside the filtered area", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const amount = { row: 1, column: 0 };
    const review = { row: 2, column: 3 };
    setCellValue(sheet, { row: 0, column: 0 }, "Amount");
    setCellValue(sheet, amount, 20);
    setCellValue(sheet, { row: 2, column: 0 }, 20);
    setCellThreadedComments(sheet, amount, makeThread());
    setCellThreadedComments(sheet, review, makeThread());
    const before = serializeSheet(sheet);
    const filter = createAdvancedFilterCommand(
      sheet.id,
      { start: { row: 0, column: 0 }, end: { row: 2, column: 0 } },
      { mode: "inPlace", uniqueOnly: true, overwrite: false },
    );
    expect(executeWorkbookCommand(session, filter)).toBe(true);
    expect(sheet.filter?.advanced?.hiddenRows).toEqual([{ start: 2, end: 2 }]);
    expect(undoWorkbookCommand(session)).toBe(true);
    expect(serializeSheet(sheet)).toEqual(before);
    expect(redoWorkbookCommand(session)).toBe(true);
    expect(serializeSheet(sheet).cells).toEqual(before.cells);
  });

  test("keeps standalone threads and replies in sparse snapshots and undo copies", () => {
    const sheet = createSheet("Review", "review");
    const only = { row: 8, column: 4 };
    const mixed = { row: 0, column: 1 };
    setCellThreadedComments(sheet, only, makeThread());
    setCellValue(sheet, mixed, "Total");
    setCellNote(sheet, mixed, { text: "Keep note" });
    setCellThreadedComments(sheet, mixed, makeThread());
    const snapshot = serializeSheet(sheet);
    const saved = createSheetSparseState(sheet);
    expect(saved.cells).toEqual(snapshot.cells);
    const undo = cloneSparseState(saved);
    saved.cells[1]!.threadedComments![0]!.mentions![0]!.mentionId = "changed";
    expect(undo.cells).toEqual(snapshot.cells);
    expect(getCellThreadedComments(sheet, only)).toEqual(makeThread());

    setCellThreadedComments(sheet, mixed, null);
    expect(replaceSheetSparseState(sheet, undo)).toBe(true);
    expect(replaceSheetSparseState(sheet, undo)).toBe(false);
    expect(serializeSheet(sheet)).toEqual(snapshot);
    expect(sheet.cells.get("8:4")?.note).toBeUndefined();
    undo.cells[1]!.threadedComments![1]!.parentId = "missing";
    expect(() => replaceSheetSparseState(sheet, undo)).toThrow(/missing parentId/);
    expect(serializeSheet(sheet)).toEqual(snapshot);
  });

  test("preserves, shifts, pastes, sorts, and restores threadedComments across structural commands", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const threadA = makeThread();
    const threadB: CellThreadedComment[] = [
      {
        id: "c-b",
        personId: alice.id,
        text: "Row B comment",
        createdAt: "2026-02-02T09:00:00.000Z",
      },
    ];

    setCellValue(sheet, { row: 1, column: 0 }, 20);
    setCellThreadedComments(sheet, { row: 1, column: 0 }, threadA);
    setCellThreadedComments(sheet, { row: 2, column: 0 }, threadB);

    // Clipboard matrix helper + paste command
    const matrix = getCellRangeThreadedComments(sheet, {
      start: { row: 1, column: 0 },
      end: { row: 2, column: 0 },
    });
    expect(matrix).toEqual([[threadA], [threadB]]);
    expect(
      executeWorkbookCommand(
        session,
        createPasteCellContentsCommand(
          sheet.id,
          { row: 1, column: 3 },
          [[{ kind: "literal", value: 20 }], [null]],
          { threadedComments: matrix },
        ),
      ),
    ).toBe(true);
    expect(getCellThreadedComments(sheet, { row: 1, column: 3 })).toEqual(threadA);
    expect(getCellThreadedComments(sheet, { row: 2, column: 3 })).toEqual(threadB);

    // Move cell range
    expect(
      executeWorkbookCommand(
        session,
        createMoveCellRangeCommand(
          sheet.id,
          { start: { row: 1, column: 3 }, end: { row: 2, column: 3 } },
          { row: 5, column: 4 },
        ),
      ),
    ).toBe(true);
    expect(getCellThreadedComments(sheet, { row: 1, column: 3 })).toBeUndefined();
    expect(getCellThreadedComments(sheet, { row: 5, column: 4 })).toEqual(threadA);
    expect(getCellThreadedComments(sheet, { row: 6, column: 4 })).toEqual(threadB);
    undoWorkbookCommand(session);
    expect(getCellThreadedComments(sheet, { row: 1, column: 3 })).toEqual(threadA);

    // Cell shift insert/delete
    expect(
      executeWorkbookCommand(
        session,
        createInsertCellsCommand(
          sheet.id,
          { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
          "down",
        ),
      ),
    ).toBe(true);
    expect(getCellThreadedComments(sheet, { row: 2, column: 0 })).toEqual(threadA);
    expect(getCellThreadedComments(sheet, { row: 3, column: 0 })).toEqual(threadB);
    expect(
      executeWorkbookCommand(
        session,
        createDeleteCellsCommand(
          sheet.id,
          { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
          "up",
        ),
      ),
    ).toBe(true);
    expect(getCellThreadedComments(sheet, { row: 1, column: 0 })).toEqual(threadA);

    // Axis delete on comment-only cell + undo
    expect(
      executeWorkbookCommand(session, createInsertSheetAxisCommand(sheet.id, "row", 0, 1)),
    ).toBe(true);
    expect(getCellThreadedComments(sheet, { row: 2, column: 0 })).toEqual(threadA);
    expect(
      executeWorkbookCommand(session, createDeleteSheetAxisCommand(sheet.id, "row", 3, 1)),
    ).toBe(true);
    expect(getCellThreadedComments(sheet, { row: 3, column: 0 })).toBeUndefined();
    expect(undoWorkbookCommand(session)).toBe(true);
    expect(getCellThreadedComments(sheet, { row: 3, column: 0 })).toEqual(threadB);

    // Sort preserves threadedComments along with values
    const sortSession = createTestWorkbookSession();
    const sortSheet = getActiveSheet(sortSession.workbook);
    setCellValue(sortSheet, { row: 0, column: 0 }, "Name");
    setCellValue(sortSheet, { row: 1, column: 0 }, "Zed");
    setCellValue(sortSheet, { row: 2, column: 0 }, "Amy");
    setCellThreadedComments(sortSheet, { row: 1, column: 0 }, threadA);
    expect(
      executeWorkbookCommand(
        sortSession,
        createSortSheetRangeCommand(
          sortSheet.id,
          { start: { row: 1, column: 0 }, end: { row: 2, column: 0 } },
          0,
          "ascending",
        ),
      ),
    ).toBe(true);
    expect(getCellThreadedComments(sortSheet, { row: 2, column: 0 })).toEqual(threadA);
    expect(getCellThreadedComments(sortSheet, { row: 1, column: 0 })).toBeUndefined();
    undoWorkbookCommand(sortSession);
    expect(getCellThreadedComments(sortSheet, { row: 1, column: 0 })).toEqual(threadA);

    // Clear range leaves threadedComments intact
    expect(
      executeWorkbookCommand(
        sortSession,
        createClearCellRangeCommand(sortSheet.id, {
          start: { row: 1, column: 0 },
          end: { row: 1, column: 0 },
        }),
      ),
    ).toBe(true);
    expect(getCellContent(sortSheet, { row: 1, column: 0 })).toBeNull();
    expect(getCellThreadedComments(sortSheet, { row: 1, column: 0 })).toEqual(threadA);

    // Subtotals preserve/restore comment-bearing rows cleanly
    const subSession = createTestWorkbookSession();
    const subSheet = getActiveSheet(subSession.workbook);
    setCellValue(subSheet, { row: 0, column: 0 }, "Dept");
    setCellValue(subSheet, { row: 0, column: 1 }, "Amt");
    setCellValue(subSheet, { row: 1, column: 0 }, "A");
    setCellValue(subSheet, { row: 1, column: 1 }, 10);
    setCellThreadedComments(subSheet, { row: 1, column: 1 }, threadA);
    expect(
      executeWorkbookCommand(
        subSession,
        createApplySubtotalsCommand(
          subSheet.id,
          { start: { row: 0, column: 0 }, end: { row: 1, column: 1 } },
          [0],
          [1],
          "sum",
          { hasHeader: true },
        ),
      ),
    ).toBe(true);
    expect(getCellThreadedComments(subSheet, { row: 1, column: 1 })).toEqual(threadA);
    expect(executeWorkbookCommand(subSession, createRemoveSubtotalsCommand(subSheet.id))).toBe(
      true,
    );
    expect(getCellThreadedComments(subSheet, { row: 1, column: 1 })).toEqual(threadA);

    // Table transaction (shift inside table) preserves and restores threadedComments
    const tableSession = createTestWorkbookSession();
    const tableSheet = getActiveSheet(tableSession.workbook);
    setCellValue(tableSheet, { row: 0, column: 0 }, "Item");
    setCellValue(tableSheet, { row: 1, column: 0 }, "A");
    setCellValue(tableSheet, { row: 2, column: 0 }, "B");
    setCellThreadedComments(tableSheet, { row: 2, column: 0 }, threadB);
    expect(
      executeWorkbookCommand(
        tableSession,
        createCreateTableCommand(tableSheet.id, {
          id: "t-1",
          name: "Items",
          range: { start: { row: 0, column: 0 }, end: { row: 2, column: 0 } },
          columns: [{ id: "col-0", name: "Item" }],
          style: createBuiltinTableStyles("#4f81bd")[1]!,
          headerRow: true,
          totalRow: false,
          firstColumn: false,
          lastColumn: false,
          bandedRows: true,
          bandedColumns: false,
          filterButton: true,
          filter: null,
        }),
      ),
    ).toBe(true);
    expect(
      executeWorkbookCommand(
        tableSession,
        createInsertCellsCommand(
          tableSheet.id,
          { start: { row: 1, column: 0 }, end: { row: 1, column: 0 } },
          "down",
        ),
      ),
    ).toBe(true);
    expect(getCellThreadedComments(tableSheet, { row: 3, column: 0 })).toEqual(threadB);
    expect(undoWorkbookCommand(tableSession)).toBe(true);
    expect(getCellThreadedComments(tableSheet, { row: 2, column: 0 })).toEqual(threadB);
  });

  test("enforces sheet protection editObjects on setCellThreadedComments and setCellContents", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const address = { row: 0, column: 0 };
    setCellStyle(sheet, address, { unlocked: true });
    sheet.properties.protected = true;
    sheet.protection = { editableRanges: [] };

    expect(() =>
      executeWorkbookCommand(
        session,
        createSetCellThreadedCommentsCommand(sheet.id, [
          { address, threadedComments: makeThread() },
        ]),
      ),
    ).toThrow();
    expect(() =>
      executeWorkbookCommand(
        session,
        createBatchSetCellContentsCommand([
          {
            sheetId: sheet.id,
            address,
            content: { kind: "literal", value: "v" },
            threadedComments: makeThread(),
          },
        ]),
      ),
    ).toThrow();

    sheet.protection = { editableRanges: [], editObjects: true };
    expect(
      executeWorkbookCommand(
        session,
        createSetCellThreadedCommentsCommand(sheet.id, [
          { address, threadedComments: makeThread() },
        ]),
      ),
    ).toBe(true);
    expect(getCellThreadedComments(sheet, address)).toEqual(makeThread());
  });
});
