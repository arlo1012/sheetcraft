import { describe, expect, test } from "vitest";
import {
  createCollaborationOperation,
  replayCollaboration,
  type CollaborationAuthor,
  type CollaborationBaseline,
  type CollaborationEdit,
  type CollaborationOperation,
  type CollaborationProjection,
} from "../../collaboration/index.js";
import { serializeWorkbook } from "../../serialization.js";
import {
  createSheet,
  createWorkbook,
  createWorkbookEvaluator,
  getCellContent,
  getCellThreadedComments,
  getCellValue,
  getWorkbookPerson,
  insertSheet,
  setCellContent,
  setCellThreadedComments,
  setCellValue,
  upsertWorkbookPerson,
  type CellAddress,
} from "../../workbook.js";

const alice = { actorId: "alice", replicaId: "laptop" };
const bob = { actorId: "bob", replicaId: "desktop" };
const dataId = "data";
const summaryId = "summary";
const a1 = { row: 0, column: 0 };
const a2 = { row: 1, column: 0 };
const a3 = { row: 2, column: 0 };
const a4 = { row: 3, column: 0 };

function baseline(): CollaborationBaseline {
  const workbook = createWorkbook({ id: "doc-01", sheetId: dataId, sheetName: "Sales Data" });
  const data = workbook.sheets.get(dataId)!;
  const summary = createSheet("Summary", summaryId);
  insertSheet(workbook, summary);
  setCellValue(data, a1, "Header");
  setCellValue(data, a2, 10);
  setCellValue(data, a3, 99);
  setCellContent(summary, a1, { kind: "formula", formula: { source: "='Sales Data'!$A$2" } });
  upsertWorkbookPerson(workbook, { id: "author", displayName: "Author" });
  setCellThreadedComments(data, a2, [
    { id: "root", personId: "author", text: "Review", createdAt: "2026-01-01T00:00:00Z" },
  ]);
  return { id: "checkpoint-01", snapshot: serializeWorkbook(workbook) };
}

function operationFactory(base: CollaborationBaseline) {
  return (
    author: CollaborationAuthor,
    id: string,
    edit: CollaborationEdit,
    ...visible: CollaborationOperation[]
  ) => createCollaborationOperation(base, visible, author, id, edit);
}

function value(projection: CollaborationProjection, address: CellAddress) {
  return getCellValue(projection.workbook.sheets.get(dataId)!, address);
}

function expectReference(
  projection: CollaborationProjection,
  address: CellAddress,
  source: string,
  result: number,
) {
  expect(getCellContent(projection.workbook.sheets.get(summaryId)!, address)).toEqual({
    kind: "formula",
    formula: { source },
  });
  expect(createWorkbookEvaluator(projection.workbook, summaryId).getComputedValue(address)).toBe(
    result,
  );
}

function expectConvergence(base: CollaborationBaseline, operations: CollaborationOperation[]) {
  const first = replayCollaboration(base, operations);
  const second = replayCollaboration(
    base,
    [...operations].reverse().map((op) => JSON.parse(JSON.stringify(op)) as CollaborationOperation),
  );
  expect(serializeWorkbook(first.workbook)).toEqual(serializeWorkbook(second.workbook));
  expect(first.conflicts).toEqual(second.conflicts);
  expect(first.resolvedConflicts).toEqual(second.resolvedConflicts);
  expect(first.frontier).toEqual(second.frontier);
  expect(first.pendingOperationIds).toEqual([]);
  return first;
}

describe("collaboration protocol", () => {
  test.each([
    [alice, bob],
    [bob, alice],
  ])("projects existing and new cross-sheet references once (%j, %j)", (rowAuthor, valueAuthor) => {
    const base = baseline();
    const op = operationFactory(base);
    const insert = op(rowAuthor, "insert", {
      kind: "insert-rows",
      sheetId: dataId,
      index: 1,
      count: 1,
    });
    const write = op(valueAuthor, "write-old", {
      kind: "write-cell",
      sheetId: dataId,
      address: a2,
      value: 42,
    });
    const oldCoordinates = op(
      valueAuthor,
      "reference-old",
      { kind: "write-reference", sheetId: summaryId, address: a2, source: "='Sales Data'!A$2" },
      write,
    );
    const newCoordinates = op(
      rowAuthor,
      "reference-new",
      { kind: "write-reference", sheetId: summaryId, address: a3, source: "='Sales Data'!$A3" },
      insert,
    );

    expect(
      replayCollaboration(base, [oldCoordinates, oldCoordinates, newCoordinates])
        .pendingOperationIds,
    ).toEqual(expect.arrayContaining([oldCoordinates.id, newCoordinates.id]));
    const projection = expectConvergence(base, [
      newCoordinates,
      write,
      oldCoordinates,
      insert,
      structuredClone(insert),
      structuredClone(oldCoordinates),
    ]);
    expect(value(projection, a2)).toBeNull();
    expect(value(projection, a3)).toBe(42);
    expect(value(projection, a4)).toBe(99);
    expectReference(projection, a1, "='Sales Data'!$A$3", 42);
    expectReference(projection, a2, "='Sales Data'!A$3", 42);
    expectReference(projection, a3, "='Sales Data'!$A3", 42);
  });

  test("retains same-position insertion offsets and deterministic ordering for a shared actor on different replicas", () => {
    const base = baseline();
    const op = operationFactory(base);
    const mobile = { actorId: alice.actorId, replicaId: "phone" };
    const left = op(alice, "z-insert", {
      kind: "insert-rows",
      sheetId: dataId,
      index: 1,
      count: 2,
    });
    const right = op(mobile, "a-insert", {
      kind: "insert-rows",
      sheetId: dataId,
      index: 1,
      count: 1,
    });
    const leftEdit = op(
      alice,
      "left-write",
      { kind: "write-cell", sheetId: dataId, address: a3, value: 21 },
      left,
    );
    const rightEdit = op(
      mobile,
      "right-write",
      { kind: "write-cell", sheetId: dataId, address: a2, value: 31 },
      right,
    );
    const projection = expectConvergence(base, [rightEdit, leftEdit, right, left]);

    expect(value(projection, a2)).toBeNull();
    expect(value(projection, a3)).toBe(21);
    expect(value(projection, a4)).toBe(31);
    expectReference(projection, a1, "='Sales Data'!$A$5", 10);
  });

  test("keeps concurrent same-cell candidates and restores a selected value with a new operation", () => {
    const base = baseline();
    const op = operationFactory(base);
    const left = op(alice, "alice-value", {
      kind: "write-cell",
      sheetId: dataId,
      address: a2,
      value: 20,
    });
    const right = op(bob, "bob-value", {
      kind: "write-cell",
      sheetId: dataId,
      address: a2,
      value: 30,
    });
    const first = expectConvergence(base, [right, left]);

    expect(value(first, a2)).toBe(30);
    expect(first.conflicts).toMatchObject([
      {
        kind: "concurrent-writes",
        visibleOperationId: right.id,
        candidates: [
          { ...alice, id: left.id, value: { kind: "literal", value: 20 } },
          { ...bob, id: right.id, value: { kind: "literal", value: 30 } },
        ],
      },
    ]);
    const restored = op(
      bob,
      "restore",
      { kind: "restore-write", sheetId: dataId, address: a2, sourceOperationId: left.id },
      right,
      left,
    );
    expect(restored.dependencies).toEqual([left.id, right.id]);
    const merged = expectConvergence(base, [restored, right, left]);
    expect(merged.conflicts).toEqual([]);
    expect(value(merged, a2)).toBe(20);
    expect(merged.resolvedConflicts).toMatchObject([
      {
        location: { address: a2, deleted: false },
        candidates: [{ id: left.id }, { id: right.id }],
      },
    ]);
  });

  test("keeps superseded concurrent values under reorder and does not repeat history after ordinary writes or undo", () => {
    const base = baseline();
    const op = operationFactory(base);
    const charlie = { actorId: "charlie", replicaId: "phone" };
    const left = op(alice, "left-original", {
      kind: "write-cell",
      sheetId: dataId,
      address: a2,
      value: 20,
    });
    const right = op(bob, "right", { kind: "write-cell", sheetId: dataId, address: a2, value: 30 });
    const successor = op(
      alice,
      "left-successor",
      { kind: "write-cell", sheetId: dataId, address: a2, value: 21 },
      left,
    );
    expect(expectConvergence(base, [left, right]).resolvedConflicts).toEqual([]);
    const mixed = expectConvergence(base, [right, successor, left, structuredClone(successor)]);
    expect(mixed.conflicts).toMatchObject([
      { candidates: [{ id: successor.id }, { id: right.id }] },
    ]);
    expect(mixed.resolvedConflicts).toMatchObject([{ candidates: [{ id: left.id }] }]);
    const originalResolution = op(
      charlie,
      "resolution",
      { kind: "restore-original", sourceOperationId: left.id },
      right,
      successor,
      left,
    );
    expect(originalResolution.intent).toMatchObject({
      kind: "restore-write",
      sourceOperationId: left.id,
    });
    const ordinary = op(
      bob,
      "ordinary-after-resolution",
      { kind: "write-cell", sheetId: dataId, address: a2, value: 40 },
      originalResolution,
      right,
      successor,
      left,
    );
    const changes = [ordinary, originalResolution, successor, right, left];
    const completed = expectConvergence(base, changes);
    expect(value(completed, a2)).toBe(40);
    expect(value(completed, a3)).toBe(99);
    expect(completed.resolvedConflicts[0]?.candidates.map(({ id }) => id)).toEqual([
      left.id,
      successor.id,
      right.id,
    ]);
    const undoOrdinary = op(
      bob,
      "undo-ordinary",
      { kind: "undo-write", sourceOperationId: ordinary.id },
      ...changes,
    );
    const undoResolution = op(
      charlie,
      "undo-resolution",
      { kind: "undo-write", sourceOperationId: originalResolution.id },
      undoOrdinary,
      ...changes,
    );
    const reopened = expectConvergence(base, [undoResolution, undoOrdinary, ...changes]);
    expect(reopened.conflicts).toMatchObject([
      { candidates: [{ id: successor.id }, { id: right.id }] },
    ]);
    expect(reopened.resolvedConflicts).toMatchObject([{ candidates: [{ id: left.id }] }]);
    const undoRight = op(
      bob,
      "undo-right",
      { kind: "undo-write", sourceOperationId: right.id },
      right,
    );
    const undoneCandidate = expectConvergence(base, [undoRight, left, right]);
    expect(undoneCandidate.conflicts).toEqual([]);
    expect(undoneCandidate.resolvedConflicts).toMatchObject([
      { candidates: [{ id: left.id }, { id: right.id }] },
    ]);
  });

  test("shows projected references and restores the stable original after both sheets move", () => {
    const base = baseline();
    const op = operationFactory(base);
    const carol = { actorId: "carol", replicaId: "tablet" };
    const left = op(alice, "formula", {
      kind: "write-reference",
      sheetId: summaryId,
      address: a2,
      source: "='Sales Data'!$A$2",
    });
    const right = op(bob, "literal", {
      kind: "write-cell",
      sheetId: summaryId,
      address: a2,
      value: 31,
    });
    const dataInsert = op(carol, "data-insert", {
      kind: "insert-rows",
      sheetId: dataId,
      index: 1,
      count: 1,
    });
    const summaryInsert = op(
      carol,
      "summary-insert",
      { kind: "insert-rows", sheetId: summaryId, index: 1, count: 1 },
      dataInsert,
    );
    const operations = [left, right, dataInsert, summaryInsert];
    const conflict = expectConvergence(base, operations);
    expect(conflict.conflicts).toMatchObject([
      {
        location: { address: a3, deleted: false },
        candidates: [
          { id: left.id, content: { kind: "formula", formula: { source: "='Sales Data'!$A$3" } } },
          { id: right.id },
        ],
      },
    ]);
    const restored = op(
      bob,
      "restore-into-moved-cell",
      { kind: "restore-original", sourceOperationId: left.id },
      ...operations,
    );
    const resolved = expectConvergence(base, [restored, ...operations]);
    expectReference(resolved, a3, "='Sales Data'!$A$3", 10);
    expect(getCellContent(resolved.workbook.sheets.get(summaryId)!, a2)).toBeNull();
    expect(resolved.resolvedConflicts[0]?.location?.address).toEqual(a3);
  });

  test.each([
    [alice, bob],
    [bob, alice],
  ])("preserves concurrent writes to a deleted row (%j, %j)", (rowAuthor, valueAuthor) => {
    const base = baseline();
    const op = operationFactory(base);
    const deletion = op(rowAuthor, "delete", {
      kind: "delete-rows",
      sheetId: dataId,
      index: 1,
      count: 1,
    });
    const write = op(valueAuthor, "write", {
      kind: "write-cell",
      sheetId: dataId,
      address: a2,
      value: "recover me",
    });
    const merged = expectConvergence(base, [write, deletion, write]);

    expect(value(merged, a2)).toBe(99);
    expect(merged.conflicts).toMatchObject([
      {
        kind: "deleted-row-write",
        candidate: {
          ...valueAuthor,
          id: write.id,
          value: { kind: "literal", value: "recover me" },
        },
        deletions: [{ ...rowAuthor, id: deletion.id }],
      },
    ]);
    const restore = op(
      rowAuthor,
      "recover",
      { kind: "restore-write", sheetId: dataId, address: a3, sourceOperationId: write.id },
      deletion,
      write,
    );
    const recovered = expectConvergence(base, [restore, deletion, write]);
    expect(value(recovered, a2)).toBe(99);
    expect(value(recovered, a3)).toBe("recover me");
  });

  test("deletes only observed rows and stores a large blank deletion as a sparse span", () => {
    const base = baseline();
    const op = operationFactory(base);
    const deletion = op({ actorId: "carol", replicaId: "tablet" }, "delete", {
      kind: "delete-rows",
      sheetId: dataId,
      index: 1,
      count: 20_000,
    });
    const insertion = op(bob, "insert", {
      kind: "insert-rows",
      sheetId: dataId,
      index: 2,
      count: 1,
    });
    const edit = op(
      bob,
      "write",
      { kind: "write-cell", sheetId: dataId, address: a3, value: "inserted" },
      insertion,
    );
    expect(deletion.intent).toEqual({
      kind: "delete-rows",
      sheetId: dataId,
      spans: [{ operationId: null, offset: 1, count: 20_000 }],
    });

    // This ordering projects the observed deletion as two physical Core operations around the insertion.
    const projection = expectConvergence(base, [deletion, edit, insertion]);
    expect(value(projection, a2)).toBe("inserted");
    expect(projection.conflicts).toEqual([]);
  });

  test.each([
    [alice, bob],
    [bob, alice],
  ])(
    "keeps the insertion gap, cross-sheet references and a deleted value with either actor order",
    (deleter, inserter) => {
      const base = baseline();
      const op = operationFactory(base);
      const carol = { actorId: "carol", replicaId: "tablet" };
      const deletion = op(deleter, "delete-anchor", {
        kind: "delete-rows",
        sheetId: dataId,
        index: 1,
        count: 1,
      });
      const insertion = op(inserter, "insert-at-anchor", {
        kind: "insert-rows",
        sheetId: dataId,
        index: 1,
        count: 1,
      });
      const inserted = op(
        inserter,
        "inserted-value",
        {
          kind: "write-cell",
          sheetId: dataId,
          address: a2,
          value: 27,
        },
        insertion,
      );
      const deletedEdit = op(carol, "deleted-value", {
        kind: "write-cell",
        sheetId: dataId,
        address: a2,
        value: 42,
      });
      const reference = op(
        carol,
        "inserted-reference",
        {
          kind: "write-reference",
          sheetId: summaryId,
          address: a2,
          source: "='Sales Data'!A$2",
        },
        insertion,
        inserted,
      );
      const removedReference = op(carol, "deleted-reference", {
        kind: "write-reference",
        sheetId: summaryId,
        address: a3,
        source: "='Sales Data'!A$2",
      });
      const projection = expectConvergence(base, [
        reference,
        deletion,
        removedReference,
        inserted,
        deletedEdit,
        insertion,
        structuredClone(insertion),
      ]);
      expect(value(projection, a2)).toBe(27);
      expect(value(projection, a3)).toBe(99);
      expectReference(projection, a2, "='Sales Data'!A$2", 27);
      const evaluator = createWorkbookEvaluator(projection.workbook, summaryId);
      expect(evaluator.getComputedValue(a1)).toMatchObject({ code: "REF" });
      expect(evaluator.getComputedValue(a3)).toMatchObject({ code: "REF" });
      expect(projection.conflicts).toMatchObject([
        {
          kind: "deleted-row-write",
          candidate: {
            id: deletedEdit.id,
            actorId: carol.actorId,
            value: { kind: "literal", value: 42 },
          },
          deletions: [{ id: deletion.id, actorId: deleter.actorId }],
        },
      ]);
    },
  );

  test("keeps same-anchor and distinct gaps ordered inside one deleted span", () => {
    const base = baseline();
    const op = operationFactory(base);
    const carol = { actorId: "carol", replicaId: "tablet" };
    const dana = { actorId: "dana", replicaId: "phone" };
    const deletion = op(alice, "delete-span", {
      kind: "delete-rows",
      sheetId: dataId,
      index: 1,
      count: 2,
    });
    const firstGap = op(carol, "first-gap", {
      kind: "insert-rows",
      sheetId: dataId,
      index: 1,
      count: 1,
    });
    const secondGap = op(bob, "second-gap", {
      kind: "insert-rows",
      sheetId: dataId,
      index: 2,
      count: 1,
    });
    const sameGap = op(dana, "same-first-gap", {
      kind: "insert-rows",
      sheetId: dataId,
      index: 1,
      count: 1,
    });
    const firstValue = op(
      carol,
      "first-value",
      { kind: "write-cell", sheetId: dataId, address: a2, value: 21 },
      firstGap,
    );
    const secondValue = op(
      bob,
      "second-value",
      { kind: "write-cell", sheetId: dataId, address: a3, value: 32 },
      secondGap,
    );
    const sameGapValue = op(
      dana,
      "same-first-value",
      { kind: "write-cell", sheetId: dataId, address: a2, value: 23 },
      sameGap,
    );
    const projection = expectConvergence(base, [
      firstValue,
      secondValue,
      deletion,
      firstGap,
      secondGap,
      sameGapValue,
      sameGap,
    ]);
    expect(value(projection, a2)).toBe(21);
    expect(value(projection, a3)).toBe(23);
    expect(value(projection, a4)).toBe(32);
    expect(() =>
      replayCollaboration(base, [{ ...firstGap, dependencies: [deletion.id] }, deletion]),
    ).toThrow(expect.objectContaining({ code: "unavailable-row" }));
  });

  test("undoes only the actor's selected operation and leaves collaborators' edits visible", () => {
    const base = baseline();
    const op = operationFactory(base);
    const left = op(alice, "a-write", {
      kind: "write-cell",
      sheetId: dataId,
      address: a2,
      value: 20,
    });
    const right = op(bob, "b-write", {
      kind: "write-cell",
      sheetId: dataId,
      address: a2,
      value: 30,
    });
    expect(() =>
      op(alice, "wrong-undo", { kind: "undo-write", sourceOperationId: right.id }, left, right),
    ).toThrow(expect.objectContaining({ code: "unauthorized-undo" }));
    const rightUndo = op(bob, "b-undo", { kind: "undo-write", sourceOperationId: right.id }, right);
    const leftUndo = op(alice, "a-undo", { kind: "undo-write", sourceOperationId: left.id }, left);
    expect(value(expectConvergence(base, [rightUndo, right, left]), a2)).toBe(20);
    expect(value(expectConvergence(base, [leftUndo, right, left]), a2)).toBe(30);
    const later = op(
      alice,
      "later",
      { kind: "write-cell", sheetId: dataId, address: a2, value: 40 },
      right,
      left,
    );
    expect(value(expectConvergence(base, [rightUndo, later, right, left]), a2)).toBe(40);
  });

  test("merges two authors' replies to the same thread following a concurrent row insertion", () => {
    const base = baseline();
    const op = operationFactory(base);
    const entry = {
      kind: "threaded-comment-reply",
      sheetId: dataId,
      address: a2,
      parentId: "root",
      createdAt: "2026-01-02T00:00:00Z",
    } as const;
    const left = op(alice, "alice-reply", {
      ...entry,
      displayName: "Alice",
      text: "First appraisal",
    });
    const right = op(bob, "bob-reply", { ...entry, displayName: "Bob", text: "Second appraisal" });
    const insert = op({ ...bob, replicaId: "phone" }, "b-insert", {
      kind: "insert-rows",
      sheetId: dataId,
      index: 1,
      count: 1,
    });
    const projection = expectConvergence(base, [
      right,
      insert,
      left,
      JSON.parse(JSON.stringify(right)) as CollaborationOperation,
    ]);
    const sheet = projection.workbook.sheets.get(dataId)!;

    expect(getCellThreadedComments(sheet, a2)).toBeUndefined();
    expect(getCellThreadedComments(sheet, a3)).toMatchObject([
      {
        id: "root",
        personId: "author",
        text: "Review",
      },
      { id: left.id, parentId: "root", personId: alice.actorId, text: "First appraisal" },
      {
        id: right.id,
        parentId: "root",
        personId: bob.actorId,
        text: "Second appraisal",
      },
    ]);
    expect(getWorkbookPerson(projection.workbook, alice.actorId)?.displayName).toBe("Alice");
    expect(getWorkbookPerson(projection.workbook, bob.actorId)?.displayName).toBe("Bob");
  });

  test("checks log envelopes and rejects conflicting identities and causal cycles", () => {
    const base = baseline();
    const op = operationFactory(base);
    const a = op(alice, "a", { kind: "write-cell", sheetId: dataId, address: a2, value: 20 });
    const b = op(bob, "b", { kind: "write-cell", sheetId: dataId, address: a2, value: 20 });
    expect(a).toMatchObject({
      protocolVersion: 1,
      documentId: "doc-01",
      baselineId: "checkpoint-01",
      ...alice,
      dependencies: [],
    });
    expect(() => replayCollaboration(base, [{ ...a, documentId: "elsewhere" }])).toThrow(
      expect.objectContaining({ code: "baseline-mismatch" }),
    );
    expect(() => replayCollaboration(base, [{ ...a, baselineId: "stale" }])).toThrow(
      expect.objectContaining({ code: "baseline-mismatch" }),
    );
    expect(() => replayCollaboration(base, [a, { ...a, replicaId: "other" }])).toThrow(
      expect.objectContaining({ code: "duplicate-operation-id" }),
    );
    expect(() =>
      replayCollaboration(base, [
        { ...b, dependencies: [a.id] },
        { ...a, dependencies: [b.id] },
      ]),
    ).toThrow(expect.objectContaining({ code: "causal-cycle" }));
  });

  test("rejects an unknown intent before sorting unresolved dependencies", () => {
    const base = baseline();
    const write = operationFactory(base)(alice, "known-write", {
      kind: "write-cell",
      sheetId: dataId,
      address: a2,
      value: 20,
    });
    const unknown = {
      ...write,
      id: "unknown-intent",
      dependencies: [write.id],
      intent: { kind: "future-edit" },
    } as unknown as CollaborationOperation;
    for (const operations of [[unknown], [unknown, write]]) {
      expect(() => replayCollaboration(base, operations)).toThrow(
        expect.objectContaining({ code: "invalid-operation" }),
      );
    }
    const supported = operationFactory(base)(
      bob,
      "known-later-edit",
      {
        kind: "write-cell",
        sheetId: dataId,
        address: a3,
        value: 30,
      },
      write,
    );
    expect(replayCollaboration(base, [supported]).pendingOperationIds).toEqual([supported.id]);
    expect(value(expectConvergence(base, [supported, write]), a2)).toBe(20);
  });
});
