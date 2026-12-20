import { describe, expect, test, vi } from "vitest";
import * as protocol from "../../collaboration/protocol.js";
import {
  createCollaborationOperation,
  preflightCollaborationOperations,
  replayCollaboration,
  type CollaborationEdit,
  type CollaborationOperation,
} from "../../collaboration/index.js";
import { serializeWorkbook } from "../../serialization.js";
import {
  createWorkbook,
  getActiveSheet,
  getCellValue,
  setCellContent,
  setCellValue,
  type CellAddress,
  type Sheet,
} from "../../workbook.js";

const sheetId = "data";
const a1 = { row: 0, column: 0 };
const a2 = { row: 1, column: 0 };
const a3 = { row: 2, column: 0 };
const b1 = { row: 0, column: 1 };
const list = {
  id: "status",
  range: { start: a2, end: a2 },
  type: "list" as const,
  list: ["open", "closed"],
  allowBlank: false,
};

function fixture(setup: (sheet: Sheet) => void) {
  const workbook = createWorkbook({ id: "doc", sheetId });
  setup(getActiveSheet(workbook));
  const base = { id: "base", snapshot: serializeWorkbook(workbook) };
  function op(id: string, edit: CollaborationEdit, ...seen: CollaborationOperation[]) {
    return createCollaborationOperation(base, seen, { actorId: id[0]!, replicaId: "r" }, id, edit);
  }
  function write(
    id: string,
    address: CellAddress,
    value: string | null,
    ...seen: CollaborationOperation[]
  ) {
    return op(id, { kind: "write-cell", sheetId, address, value }, ...seen);
  }
  function check(previous: CollaborationOperation[], ...additions: CollaborationOperation[]) {
    return preflightCollaborationOperations(base, previous, additions);
  }
  return { base, op, write, check };
}

describe("collaboration admission", () => {
  test("rejects merge tails without changing old projections, retries or valid conflicts", () => {
    const { base, write, check } = fixture((sheet) => {
      sheet.mergedCells = [{ start: a1, end: b1 }];
    });
    const tail = write("a", b1, "legacy");
    expect(() => check([], tail)).toThrow(/anchor/);
    const old = replayCollaboration(base, [tail]);
    expect(getCellValue(getActiveSheet(old.workbook), a1)).toBe("legacy");
    expect(check([tail], tail)).toEqual(old);
    const left = write("b", a1, "left", tail);
    const right = write("c", a1, "right", tail);
    expect(check([tail, right], left).conflicts).toHaveLength(1);
    expect(check([tail, left], right)).toEqual(check([tail, right], left));
  });

  test("checks empty spill children, permits the root and recomputes after edits", () => {
    const { write, check } = fixture((sheet) => {
      setCellContent(sheet, a1, { kind: "formula", formula: { source: "=SEQUENCE(2)" } });
    });
    expect(() => check([], write("a", a2, "block"))).toThrow(/spill/);
    const root = write("b", a1, null);
    const replacement = write("c", a2, "free", root);
    expect(getCellValue(getActiveSheet(check([], replacement, root).workbook), a2)).toBe("free");
  });

  test.each(["a", "z"])(
    "checks shifted input and restoration with a concurrent row insert by %s",
    (actor) => {
      const { op, write, check } = fixture((sheet) => {
        sheet.dataValidations = [list];
      });
      const insert = op(actor, { kind: "insert-rows", sheetId, index: 0, count: 1 });
      expect(() => check([insert], write("m1", a2, "invalid"))).toThrow(/validation/);
      const good = write("m2", a2, "open");
      expect(getCellValue(getActiveSheet(check([insert], good).workbook), a3)).toBe("open");
      const other = write("m3", a1, "other");
      const restore = op(
        "n",
        { kind: "restore-write", sheetId, address: a2, sourceOperationId: other.id },
        other,
      );
      expect(() => check([insert, other], restore)).toThrow(/validation/);
    },
  );

  test("validates reference results, blanks and restoration of a legacy value", () => {
    const { op, write, check } = fixture((sheet) => {
      sheet.dataValidations = [list];
      setCellValue(sheet, a1, "invalid");
    });
    const ref = op("a1", { kind: "write-reference", sheetId, address: a2, source: "=A1" });
    const legacy = write("b1", a2, "other");
    const restore = op("b2", { kind: "restore-original", sourceOperationId: legacy.id }, legacy);
    expect(() => check([], ref)).toThrow(/validation/);
    expect(() => check([], write("a2", a2, null))).toThrow(/validation/);
    expect(() => check([legacy], restore)).toThrow(/validation/);
    const undo = op("b3", { kind: "undo-write", sourceOperationId: legacy.id }, legacy);
    expect(check([legacy], undo).pendingOperationIds).toEqual([]);
  });

  test("a later causal edit to a reference source does not retroactively reject a valid batch", () => {
    const { op, write, check } = fixture((sheet) => {
      sheet.dataValidations = [list];
      setCellValue(sheet, a1, "open");
    });
    const reference = op("a", { kind: "write-reference", sheetId, address: a2, source: "=A1" });
    const update = write("b", a1, "other", reference);
    expect(check([], reference, update)).toEqual(check([reference], update));
    expect(check([update], reference)).toEqual(check([reference], update));
  });

  test.each(["0", "z"])(
    "validates a reference at admission regardless of a concurrent writer %s or batch split",
    (actor) => {
      const { op, write, check } = fixture((sheet) => {
        sheet.dataValidations = [list];
        setCellValue(sheet, a1, "open");
      });
      const reference = op("m1", { kind: "write-reference", sheetId, address: a2, source: "=A1" });
      const update = write("m2", a1, "other", reference);
      const unrelated = write(actor, b1, "unrelated");
      const split = check([unrelated, reference], update);
      expect(check([unrelated], reference, update)).toEqual(split);
      expect(check([unrelated, update], reference)).toEqual(split);

      const invalidSource = write(actor, a1, "other");
      const later = write("m2", b1, "later", reference);
      expect(() => check([invalidSource], reference)).toThrow(/validation/);
      expect(() => check([invalidSource], reference, later)).toThrow(/validation/);
      const corrected = write("zz", a1, "open", reference);
      expect(() => check([invalidSource], reference, corrected)).toThrow(/validation/);
    },
  );

  test("checks newly unblocked references at their own admission points with one log sort", () => {
    const { op, write, check } = fixture((sheet) => {
      sheet.dataValidations = [{ ...list, range: { start: a2, end: a3 } }];
      setCellValue(sheet, a1, "open");
    });
    const first = op("m1", { kind: "write-reference", sheetId, address: a2, source: "=A1" });
    const second = op(
      "m2",
      { kind: "write-reference", sheetId, address: a3, source: "=A1" },
      first,
    );
    const change = write("m3", a1, "other", first, second);
    const remote = write("z", b1, "unrelated");
    const invalid = write("z", a1, "invalid");
    const split = check([remote, first, second], change);
    const arrange = vi.spyOn(protocol, "arrangeOperations");
    try {
      expect(check([remote, change, second], first)).toEqual(split);
      expect(arrange).toHaveBeenCalledTimes(1);
      expect(() => check([invalid, change, second], first)).toThrow(/validation/);
    } finally {
      arrange.mockRestore();
    }
  });

  test("validates a literal against its cell-backed list before later edits in a batch", () => {
    const { write, check } = fixture((sheet) => {
      sheet.dataValidations = [{ ...list, list: undefined, formula1: "$A$1" }];
      setCellValue(sheet, a1, "open");
    });
    const input = write("m1", a2, "open");
    const update = write("m2", a1, "closed", input);
    const concurrent = write("z", b1, "other");
    expect(check([concurrent], input, update)).toEqual(check([concurrent, input], update));
    expect(() => check([write("z", a1, "closed")], input, update)).toThrow(/validation/);
  });

  test("tracks the validated target by row identity across a later insert", () => {
    const { op, write, check } = fixture((sheet) => {
      sheet.dataValidations = [list];
      setCellValue(sheet, a1, "open");
    });
    const remote = write("z", b1, "other");
    const reference = op("a", { kind: "write-reference", sheetId, address: a2, source: "=A1" });
    const insert = op("b", { kind: "insert-rows", sheetId, index: 0, count: 1 }, reference);
    const update = write("c", a2, "other", reference, insert);
    expect(check([remote], reference, insert, update)).toEqual(
      check([remote, reference], insert, update),
    );
  });

  test("does not accept a duplicate just because the incoming edit sorts first", () => {
    const { write, check } = fixture((sheet) => {
      sheet.duplicateRules = [{ id: "unique", kind: "reject", range: { start: a1, end: a2 } }];
    });
    const left = write("a", a1, "same");
    const right = write("z", a2, "same");
    expect(() => check([right], left)).toThrow(/duplicate/);
    expect(() => check([left], right)).toThrow(/duplicate/);
    expect(check([left], write("z2", a1, "different")).conflicts).toHaveLength(1);
  });

  test("undo checks the exposed baseline at its live row but skips deleted rows and retries", () => {
    const { base, op, write, check } = fixture((sheet) => {
      sheet.duplicateRules = [{ id: "unique", kind: "reject", range: { start: a1, end: a2 } }];
      setCellValue(sheet, a1, "x");
    });
    const clear = write("a1", a1, null);
    const reuse = write("b1", a2, "x", clear);
    const insert = op("b2", { kind: "insert-rows", sheetId, index: 0, count: 1 }, clear, reuse);
    const undo = op(
      "a2",
      { kind: "undo-write", sourceOperationId: clear.id },
      clear,
      reuse,
      insert,
    );
    expect(() => check([clear, reuse, insert], undo)).toThrow(/duplicate/);
    expect(() => check([clear, reuse, undo], insert)).toThrow(/duplicate/);
    const remove = op(
      "b3",
      { kind: "delete-rows", sheetId, index: 1, count: 1 },
      clear,
      reuse,
      insert,
    );
    expect(check([clear, reuse, insert, remove], undo).pendingOperationIds).toEqual([]);
    const legacy = [clear, reuse, insert, undo];
    expect(check(legacy, undo)).toEqual(replayCollaboration(base, legacy));
  });

  test("undo checks an exposed concurrent candidate but leaves hidden and overwritten writes alone", () => {
    const { op, write, check } = fixture((sheet) => {
      sheet.duplicateRules = [{ id: "unique", kind: "reject", range: { start: a1, end: a2 } }];
    });
    const other = write("a1", a1, "x");
    const winner = write("b1", a1, "y");
    const reuse = write("c1", a2, "x", other, winner);
    const undo = op(
      "b2",
      { kind: "undo-write", sourceOperationId: winner.id },
      other,
      winner,
      reuse,
    );
    expect(() => check([other, winner, reuse], undo)).toThrow(/duplicate/);
    const replace = write("c2", a1, "safe", other, winner, reuse);
    expect(check([other, winner, reuse], undo, replace).conflicts).toEqual([]);

    // An unrelated historical duplicate must not block undoing a losing write.
    const duplicate = write("c3", a2, "y", other, winner);
    const hidden = op("a2", { kind: "undo-write", sourceOperationId: other.id }, other, winner);
    expect(check([other, winner, duplicate], hidden).conflicts).toEqual([]);
    const overwrite = write("c4", a1, "y", other, winner);
    const superseded = op(
      "b3",
      { kind: "undo-write", sourceOperationId: winner.id },
      other,
      winner,
    );
    expect(check([other, winner, duplicate, overwrite], superseded).conflicts).toEqual([]);
  });

  test("checks transitive pending writes only once their dependencies arrive", () => {
    const { write, check } = fixture((sheet) => {
      sheet.dataValidations = [list];
    });
    const first = write("a", a1, "first");
    const second = write("b", a1, "second", first);
    const third = write("c", a2, "invalid", first, second);
    expect(check([third], second).pendingOperationIds).toEqual(["b", "c"]);
    expect(() => check([second, third], first)).toThrow(/validation/);
    expect(check([second, third], write("d", b1, "independent")).pendingOperationIds).toEqual([
      "b",
      "c",
    ]);
  });

  test("keeps Core protection checks on edits and structural operations", () => {
    const { op, write, check } = fixture((sheet) => {
      sheet.properties.protected = true;
      sheet.protection = { editableRanges: [{ name: "entry", range: { start: a1, end: a1 } }] };
    });
    expect(() => check([], write("a", a2, "locked"))).toThrow(/protected/);
    const insert = op("b", { kind: "insert-rows", sheetId, index: 0, count: 1 });
    expect(() => check([], insert)).toThrow(/protected/);
    expect(getCellValue(getActiveSheet(check([], write("c", a1, "ok")).workbook), a1)).toBe("ok");
  });
});
