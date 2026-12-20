import { expect, test } from "vitest";
import { arrangeOperations, type CollaborationOperation } from "../../collaboration/protocol.js";
import { serializeWorkbook } from "../../serialization.js";
import { createWorkbook } from "../../workbook.js";

const base = {
  id: "baseline",
  snapshot: serializeWorkbook(createWorkbook({ id: "doc", sheetId: "data" })),
};

function write(
  id: string,
  dependencies: string[] = [],
  actorId = "a",
  replicaId = "r",
): CollaborationOperation {
  return {
    protocolVersion: 1,
    id,
    actorId,
    replicaId,
    documentId: "doc",
    baselineId: base.id,
    dependencies,
    intent: {
      kind: "write-cell",
      target: { sheetId: "data", row: { operationId: null, offset: 0 }, column: 0 },
      value: { kind: "literal", value: id },
    },
  };
}

test("a newly unblocked write competes with every ready actor, replica and operation", () => {
  const operations = [
    write("a", ["d"]),
    write("b", ["c", "a"]),
    write("d"),
    write("c"),
    write("e"),
    write("a2", [], "a", "s"),
    write("first", [], "b", "0"),
    write("z", ["external", "c"]),
    write("late", ["z"]),
    write("d"),
  ];
  for (const input of [operations, operations.slice().reverse()]) {
    const result = arrangeOperations(base, input);
    expect(result.ordered.map((op) => op.id)).toEqual(["c", "d", "a", "b", "e", "a2", "first"]);
    expect(result.pendingOperationIds).toEqual(["late", "z"]);
    expect(result.frontier).toEqual(["a2", "b", "e", "first"]);
  }
});

test("a missing dependency cannot conceal a cycle on known edges", () => {
  expect(() =>
    arrangeOperations(base, [write("a", ["b", "external"]), write("b", ["a"]), write("ok")]),
  ).toThrow(expect.objectContaining({ code: "causal-cycle" }));
});

test("a reversed offline chain reads each dependency a bounded number of times", () => {
  let reads = 0;
  const operations = Array.from({ length: 1024 }, (_, i) => {
    const id = String(20000 - i);
    if (!i) return write(id);
    const parent = new Proxy([String(20001 - i)], {
      get(target, key, receiver) {
        if (key === "0") reads++;
        return Reflect.get(target, key, receiver);
      },
    });
    return write(id, parent);
  });
  const result = arrangeOperations(base, operations.slice().reverse());
  expect(result.ordered.map((op) => op.id)).toEqual(operations.map((op) => op.id));
  expect(result.frontier).toEqual([operations.at(-1)!.id]);
  expect(reads).toBeLessThan(operations.length * 10);
});
