import { describe, expect, test } from "vitest";
import {
  createCollaborationOperation,
  replayCollaboration,
  type CollaborationEdit,
  type CollaborationOperation,
} from "../../collaboration/index.js";
import { serializeWorkbook } from "../../serialization.js";
import {
  createWorkbook,
  createWorkbookEvaluator,
  getActiveSheet,
  getCellContent,
  setCellValue,
} from "../../workbook.js";

const sheetId = "data";
const address = { row: 0, column: 3 };
const workbook = createWorkbook({ id: "sheet-aggregate", sheetId });
for (const [row, amount] of [0, 10, 20, 30, 40, 50].entries())
  setCellValue(getActiveSheet(workbook), { row, column: 0 }, amount);
const base = { id: "baseline", snapshot: serializeWorkbook(workbook) };
function op(id: string, edit: CollaborationEdit, ...visible: CollaborationOperation[]) {
  return createCollaborationOperation(
    base,
    visible,
    { actorId: id[0]!, replicaId: "desktop" },
    id,
    edit,
  );
}
const formula = (source: string): CollaborationEdit => ({
  kind: "write-reference",
  sheetId,
  address,
  source,
});
const content = (source: string) => ({ kind: "formula", formula: { source } });
function merged(...operations: CollaborationOperation[]) {
  const projection = replayCollaboration(base, operations);
  const reversed = replayCollaboration(base, JSON.parse(JSON.stringify([...operations].reverse())));
  expect(serializeWorkbook(projection.workbook)).toEqual(serializeWorkbook(reversed.workbook));
  expect(projection.conflicts).toEqual(reversed.conflicts);
  expect(projection.resolvedConflicts).toEqual(reversed.resolvedConflicts);
  expect(projection.pendingOperationIds).toEqual([]);
  return {
    ...projection,
    cell: getCellContent(getActiveSheet(projection.workbook), address),
    result: createWorkbookEvaluator(projection.workbook, sheetId).getComputedValue(address),
  };
}

describe("collaborative range aggregates", () => {
  test.each([
    ["=SUM($A2:B$5)", 100],
    ["=AVERAGE(A2:A5)", 25],
    ["=MIN(A2:A5)", 10],
    ["=MAX(A2:A5)", 40],
  ] as const)("evaluates %s while retaining V1 for direct references", (source, result) => {
    const direct = op("direct", formula("=A2"));
    const aggregate = op("aggregate", formula(source), direct);
    expect(direct.protocolVersion).toBe(1);
    expect(aggregate.protocolVersion).toBe(2);
    expect(merged(aggregate, direct, aggregate)).toMatchObject({ cell: content(source), result });
    expect(replayCollaboration(base, [aggregate]).pendingOperationIds).toEqual([aggregate.id]);
  });

  for (const writer of ["a", "z"]) {
    test.each([
      ["insert-rows", 1, 1, "=SUM($A$3:A6)", 100],
      ["insert-rows", 2, 2, "=SUM($A$2:A7)", 100],
      ["insert-rows", 5, 1, "=SUM($A$2:A5)", 100],
      ["delete-rows", 1, 2, "=SUM($A$2:A3)", 70],
      ["delete-rows", 2, 1, "=SUM($A$2:A4)", 80],
      ["delete-rows", 4, 2, "=SUM($A$2:A4)", 60],
      ["delete-rows", 1, 4, "=SUM(#REF!)", { code: "REF" }],
    ] as const)(
      `writer ${writer} with concurrent %s at %d, count %d`,
      (kind, index, count, expected, result) => {
        const aggregate = op(writer, formula("=SUM($A$2:A5)"));
        const structural = op("m", { kind, sheetId, index, count });
        const projection = merged(aggregate, structural);
        expect(projection.cell).toEqual(content(expected));
        if (typeof result === "number") expect(projection.result).toBe(result);
        else expect(projection.result).toMatchObject(result);
        const other = op("n", { kind: "write-cell", sheetId, address, value: 1 });
        const conflict = merged(aggregate, structural, other);
        expect(conflict.conflicts[0]).toMatchObject({
          candidates: expect.arrayContaining([
            expect.objectContaining({ id: writer, content: content(expected) }),
          ]),
        });
        const restore = op(
          "r",
          { kind: "restore-original", sourceOperationId: writer },
          aggregate,
          structural,
          other,
        );
        const resolved = merged(restore, aggregate, structural, other);
        expect(resolved.cell).toEqual(content(expected));
        expect(
          resolved.resolvedConflicts[0]?.candidates.find((item) => item.id === writer)?.content,
        ).toEqual(content(expected));
        const undo = op(
          "r-undo",
          { kind: "undo-write", sourceOperationId: restore.id },
          aggregate,
          structural,
          other,
          restore,
        );
        expect(merged(undo, aggregate, structural, other, restore).conflicts).toEqual(
          conflict.conflicts,
        );
      },
    );
  }

  test("binds to generated rows when a concurrent edit sorts before an observed edit", () => {
    const unseen = op("a", { kind: "insert-rows", sheetId, index: 1, count: 2 });
    const seen = op("b", { kind: "insert-rows", sheetId, index: 2, count: 1 });
    const write = op(
      "c",
      { kind: "write-cell", sheetId, address: { row: 2, column: 0 }, value: 70 },
      seen,
    );
    const aggregate = op("d", formula("=SUM(A3:A4)"), seen, write);
    const remove = op("e", { kind: "delete-rows", sheetId, index: 3, count: 1 }, seen);
    expect(merged(remove, aggregate, write, unseen, seen)).toMatchObject({
      cell: content("=SUM(A5:A5)"),
      result: 70,
    });
  });

  test("keeps an interior insertion when concurrent deletion removes the original rows", () => {
    const insert = op("a", { kind: "insert-rows", sheetId, index: 2, count: 1 });
    const write = op(
      "b",
      { kind: "write-cell", sheetId, address: { row: 2, column: 0 }, value: 55 },
      insert,
    );
    const remove = op("c", { kind: "delete-rows", sheetId, index: 1, count: 4 });
    const aggregate = op("z", formula("=SUM(A2:A5)"));
    expect(merged(remove, aggregate, write, insert)).toMatchObject({
      cell: content("=SUM(A2:A2)"),
      result: 55,
    });
    const observed = op("d", { kind: "insert-rows", sheetId, index: 7, count: 1 });
    const interleaved = op("z", formula("=SUM(A2:A5)"), observed);
    expect(merged(remove, interleaved, write, insert, observed)).toMatchObject({
      cell: content("=SUM(A2:A2)"),
      result: 55,
    });
  });

  test("restores a deleted write on its original sheet and retains the initial range binding", () => {
    const aggregate = op("a", formula("=MAX($A2:A$5)"));
    const remove = op("b", { kind: "delete-rows", sheetId, index: 0, count: 2 });
    const projection = merged(aggregate, remove);
    expect(projection.conflicts[0]).toMatchObject({
      kind: "deleted-row-write",
      candidate: { content: content("=MAX($A1:A$3)") },
    });
    const restore = op(
      "c",
      { kind: "restore-write", sheetId, address, sourceOperationId: aggregate.id },
      aggregate,
      remove,
    );
    const insert = op(
      "d",
      { kind: "insert-rows", sheetId, index: 1, count: 2 },
      aggregate,
      remove,
      restore,
    );
    const next = op(
      "e",
      { kind: "restore-write", sheetId, address, sourceOperationId: restore.id },
      aggregate,
      remove,
      restore,
      insert,
    );
    expect(merged(next, insert, restore, remove, aggregate)).toMatchObject({
      cell: content("=MAX($A1:A$5)"),
      result: 40,
    });
    expect(() =>
      op(
        "f",
        { kind: "restore-write", sheetId: "different", address, sourceOperationId: aggregate.id },
        aggregate,
        remove,
      ),
    ).toThrow("original sheet");
  });

  test("rejects unsupported and malformed formulas even while predecessors are missing", () => {
    const aggregate = op("a", formula("=SUM(A2:A5)"));
    const direct = op("b", formula("=A2"));
    const invalid = expect.objectContaining({ code: "invalid-operation" });
    for (const operation of [
      { ...aggregate, protocolVersion: 1 },
      { ...direct, protocolVersion: 2 },
    ] as const)
      expect(() => replayCollaboration(base, [operation])).toThrow(invalid);
    if (aggregate.intent.kind !== "write-cell") throw new Error("Expected write");
    for (const source of [
      "=A1:A2",
      "=SUM(A1)",
      "=SUM(A1:A2,B1:B2)",
      "=MAX(A1:A2)+1",
      "=SUM('Data'!A1:A2)",
      "=SUM(A:B)",
      "=COUNT(A1:A2)",
      "=MIN(A1:A1048577)",
      '=SUM(INDIRECT("A1:A2"))',
    ]) {
      expect(() => op("bad", formula(source))).toThrow(invalid);
      const forged = {
        ...aggregate,
        dependencies: ["later"],
        intent: { ...aggregate.intent, value: { kind: "aggregate", source } },
      } as const;
      expect(() => replayCollaboration(base, [forged])).toThrow(invalid);
    }
  });
});
