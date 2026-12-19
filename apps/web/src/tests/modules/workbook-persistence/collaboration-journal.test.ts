import {
  createCollaborationOperation,
  type CollaborationBaseline,
  type CollaborationOperation,
} from "@sheetcraft/core/collaboration";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createWorkbook, getActiveSheet, setCellValue } from "@sheetcraft/core/workbook";
import { describe, expect, test } from "vitest";
import { createIndexedDbCollaborationJournal } from "../../../modules/workbook-persistence/collaborationJournal";
import { createJournalDatabase } from "./collaboration-journal-fixture";

const key = { documentId: "book", replicaId: "laptop" };
const alice = { actorId: "alice", replicaId: key.replicaId };
const bob = { actorId: "bob", replicaId: "other-device" };
const address = { row: 0, column: 0 };
const sheetId = "sheet";

function baseline(documentId = key.documentId): CollaborationBaseline {
  const workbook = createWorkbook({ id: documentId, sheetId });
  setCellValue(getActiveSheet(workbook), address, "original");
  return { id: "baseline-1", snapshot: serializeWorkbook(workbook) };
}

function write(
  base: CollaborationBaseline,
  id: string,
  author = alice,
  operations: CollaborationOperation[] = [],
) {
  return createCollaborationOperation(base, operations, author, id, {
    kind: "write-cell",
    sheetId,
    address,
    value: id,
  });
}

describe("offline collaboration journal", () => {
  test("rejects rollback, malformed or foreign checkpoints and keeps exact original bytes", async () => {
    const journal = createIndexedDbCollaborationJournal(createJournalDatabase().factory);
    const base = baseline();
    const stored = await journal.acceptServerCheckpoint(key, {
      expectedRevision: undefined,
      baseline: base,
      position: { revision: 8, cursor: 3 },
    });
    const original = await journal.readOriginal(key);
    const newer = {
      expectedRevision: stored.revision,
      baseline: { ...base, id: "direct-next" },
      position: { revision: 9, cursor: 4 },
      previous: { baselineId: base.id, confirmedOperationIds: ["remote-edit"] },
    };
    const rejected: Array<[Parameters<typeof journal.acceptServerCheckpoint>[1], string]> = [
      [{ ...newer, position: { revision: 7, cursor: 4 } }, "conflict"],
      [{ ...newer, position: { revision: 8, cursor: 4 } }, "conflict"],
      [{ ...newer, position: { revision: 9, cursor: 2 } }, "conflict"],
      [{ ...newer, position: { revision: 9, cursor: 5 } }, "conflict"],
      [{ ...newer, previous: { ...newer.previous, baselineId: "unrelated" } }, "conflict"],
      [
        {
          ...newer,
          baseline: {
            ...newer.baseline,
            snapshot: { ...base.snapshot, version: 999 as unknown as typeof base.snapshot.version },
          },
        },
        "unsupported-version",
      ],
      [
        { ...newer, baseline: { ...newer.baseline, snapshot: { ...base.snapshot, sheets: [] } } },
        "invalid-record",
      ],
      [
        { ...newer, baseline: { ...newer.baseline, snapshot: baseline("other-doc").snapshot } },
        "invalid-record",
      ],
      [{ ...newer, baseline: base, position: { revision: 9, cursor: 4 } }, "conflict"],
      [
        {
          ...newer,
          baseline: { ...base, snapshot: { ...base.snapshot, activeSheetId: "missing" } },
          position: { revision: 9, cursor: 3 },
        },
        "conflict",
      ],
    ];
    for (const [input, code] of rejected) {
      await expect(journal.acceptServerCheckpoint(key, input)).rejects.toMatchObject({ code });
      expect(await journal.readOriginal(key)).toEqual(original);
    }
    const changed = await journal.save(key, {
      expectedRevision: stored.revision,
      baseline: base,
      operations: [write(base, "offline")],
    });
    await expect(journal.acceptServerCheckpoint(key, newer)).rejects.toMatchObject({
      code: "conflict",
    });
    await expect(
      journal.acceptServerCheckpoint(key, { ...newer, expectedRevision: changed.revision }),
    ).rejects.toMatchObject({ code: "unconfirmed" });
    expect(await journal.load(key)).toEqual(changed);
  });

  test("reports the snapshot and operation saved only after the write transaction commits", async () => {
    const storage = createJournalDatabase();
    const journal = createIndexedDbCollaborationJournal(storage.factory);
    const base = baseline();
    const operation = write(base, "write");
    let finishCommit!: () => void;
    let commitStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      commitStarted = resolve;
    });
    storage.beforeCommit.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishCommit = resolve;
          commitStarted();
        }),
    );
    let saved = false;
    const saving = journal.save(key, { baseline: base, operations: [operation] }).then((result) => {
      saved = true;
      return result;
    });
    await started;
    expect(saved).toBe(false);
    expect(storage.records.size).toBe(0);
    finishCommit();

    const receipt = await saving;
    expect(receipt.revision).toBe(1);
    expect(receipt.pendingOperationIds).toEqual([operation.id]);
    expect(receipt.snapshot.sheets[0]?.cells[0]?.content).toEqual({
      kind: "literal",
      value: "write",
    });
    expect(storage.close).toHaveBeenCalledOnce();
  });

  test.each([
    ["AbortError", "unavailable"],
    ["QuotaExceededError", "quota"],
  ])("keeps the previous record on %s", async (name, code) => {
    const storage = createJournalDatabase();
    const journal = createIndexedDbCollaborationJournal(storage.factory);
    const base = baseline();
    const first = await journal.save(key, { baseline: base, operations: [] });
    storage.beforeCommit.mockImplementationOnce(() => {
      throw new DOMException(name, name);
    });

    await expect(
      journal.save(key, {
        expectedRevision: first.revision,
        baseline: base,
        operations: [write(base, "retry")],
      }),
    ).rejects.toMatchObject({ code });
    const reopened = createIndexedDbCollaborationJournal(storage.factory);
    expect(await reopened.load(key)).toEqual(first);
    expect(
      (
        await reopened.save(key, {
          expectedRevision: first.revision,
          baseline: base,
          operations: [write(base, "retry")],
        })
      ).pendingOperationIds,
    ).toEqual(["retry"]);
  });

  test("reopens with the same pending operations and keeps journals separate by document and replica", async () => {
    const storage = createJournalDatabase();
    const tab = createIndexedDbCollaborationJournal(storage.factory);
    const base = baseline();
    const local = write(base, "local");
    const received = write(base, "remote", bob);
    const saved = await tab.save(key, { baseline: base, operations: [local, received] });
    const reopened = createIndexedDbCollaborationJournal(storage.factory);
    expect(await reopened.load(key)).toEqual(saved);
    expect(saved.pendingOperationIds).toEqual([local.id]);
    expect(saved.operations.map(({ id }) => id)).toEqual([local.id, received.id]);
    expect(await reopened.load({ ...key, replicaId: "second-device" })).toBeUndefined();
    expect(await reopened.load({ ...key, documentId: "second-document" })).toBeUndefined();
    const otherKey = { ...key, documentId: "second-document" };
    const otherBase = baseline(otherKey.documentId);
    await reopened.save(otherKey, { baseline: otherBase, operations: [write(otherBase, "other")] });
    expect(await reopened.load(key)).toEqual(saved);
  });

  test("records out-of-order acknowledgements once and compacts only from a covering checkpoint", async () => {
    const storage = createJournalDatabase();
    const journal = createIndexedDbCollaborationJournal(storage.factory);
    const base = baseline();
    const first = write(base, "first");
    const second = write(base, "second", alice, [first]);
    const saved = await journal.save(key, { baseline: base, operations: [second, first] });
    const confirmedSecond = await journal.acknowledge(key, {
      expectedRevision: saved.revision,
      baselineId: base.id,
      operationIds: [second.id],
    });
    expect(confirmedSecond.pendingOperationIds).toEqual([first.id]);
    expect(confirmedSecond.confirmedOperationIds).toEqual([second.id]);
    expect(
      await journal.acknowledge(key, {
        expectedRevision: saved.revision,
        baselineId: base.id,
        operationIds: [second.id, second.id],
      }),
    ).toEqual(confirmedSecond);
    const checkpoint = { id: "baseline-2", snapshot: saved.snapshot };
    await expect(
      journal.compact(key, {
        expectedRevision: confirmedSecond.revision,
        baselineId: base.id,
        checkpoint,
        confirmedOperationIds: [second.id],
      }),
    ).rejects.toMatchObject({ code: "unconfirmed" });
    await expect(
      journal.compact(key, {
        expectedRevision: confirmedSecond.revision,
        baselineId: base.id,
        checkpoint,
        confirmedOperationIds: [first.id, second.id],
      }),
    ).rejects.toMatchObject({ code: "unconfirmed" });
    const reopened = createIndexedDbCollaborationJournal(storage.factory);
    const confirmedBoth = await reopened.acknowledge(key, {
      expectedRevision: confirmedSecond.revision,
      baselineId: base.id,
      operationIds: [first.id],
    });
    expect(confirmedBoth.pendingOperationIds).toEqual([]);
    expect(confirmedBoth.operations).toHaveLength(2);
    const compacted = await reopened.compact(key, {
      expectedRevision: confirmedBoth.revision,
      baselineId: base.id,
      checkpoint,
      confirmedOperationIds: [first.id, second.id],
    });
    expect(compacted.operations).toEqual([]);
    expect(compacted.baseline).toEqual(checkpoint);
    expect(compacted.snapshot).toEqual(saved.snapshot);
    await expect(
      reopened.acknowledge(key, {
        expectedRevision: compacted.revision,
        baselineId: base.id,
        operationIds: [first.id],
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await reopened.load(key)).toEqual(compacted);
  });

  test("keeps conflict candidates and refuses to compact an unmatched checkpoint", async () => {
    const journal = createIndexedDbCollaborationJournal(createJournalDatabase().factory);
    const base = baseline();
    const first = write(base, "first");
    const second = write(base, "second", bob);
    const saved = await journal.save(key, { baseline: base, operations: [first, second] });
    const confirmed = await journal.acknowledge(key, {
      expectedRevision: saved.revision,
      baselineId: base.id,
      operationIds: [first.id, second.id],
    });
    await expect(
      journal.compact(key, {
        expectedRevision: confirmed.revision,
        baselineId: base.id,
        checkpoint: { id: "new-base", snapshot: saved.snapshot },
        confirmedOperationIds: [first.id, second.id],
      }),
    ).rejects.toMatchObject({ code: "unresolved-conflicts" });
    expect(await journal.load(key)).toEqual(confirmed);

    const resolve = createCollaborationOperation(base, [first, second], alice, "resolve", {
      kind: "restore-write",
      sheetId,
      address,
      sourceOperationId: first.id,
    });
    const resolved = await journal.save(key, {
      expectedRevision: confirmed.revision,
      baseline: base,
      operations: [resolve],
    });
    const confirmedResolution = await journal.acknowledge(key, {
      expectedRevision: resolved.revision,
      baselineId: base.id,
      operationIds: [resolve.id],
    });
    await expect(
      journal.compact(key, {
        expectedRevision: confirmedResolution.revision,
        baselineId: base.id,
        checkpoint: { id: "new-base", snapshot: base.snapshot },
        confirmedOperationIds: [first.id, second.id, resolve.id],
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await journal.load(key)).toEqual(confirmedResolution);
  });

  test("compares the same revision in the write transaction across tabs", async () => {
    const storage = createJournalDatabase();
    const firstTab = createIndexedDbCollaborationJournal(storage.factory);
    const secondTab = createIndexedDbCollaborationJournal(storage.factory);
    const base = baseline();
    const first = await firstTab.save(key, { baseline: base, operations: [] });
    const contenders = await Promise.allSettled([
      firstTab.save(key, {
        expectedRevision: first.revision,
        baseline: base,
        operations: [write(base, "first tab")],
      }),
      secondTab.save(key, {
        expectedRevision: first.revision,
        baseline: base,
        operations: [write(base, "second-tab")],
      }),
    ]);
    expect(contenders).toMatchObject([
      { status: "fulfilled" },
      { status: "rejected", reason: { code: "conflict" } },
    ]);
    const committed = await secondTab.load(key);
    expect(committed?.pendingOperationIds).toEqual(["first tab"]);
    expect(committed?.revision).toBe(2);
  });

  test.each(["journal", "snapshot", "operation"])(
    "reads the raw %s with an unknown version and blocks overwrite",
    async (part) => {
      const storage = createJournalDatabase();
      const journal = createIndexedDbCollaborationJournal(storage.factory);
      const base = baseline();
      const operation = write(base, "retained");
      const saved = await journal.save(key, { baseline: base, operations: [operation] });
      const raw = (await journal.readOriginal(key)) as Record<string, unknown>;
      const unsupported =
        part === "journal"
          ? { ...raw, version: 99 }
          : part === "snapshot"
            ? { ...raw, snapshot: { ...saved.snapshot, version: 999 } }
            : { ...raw, operations: [{ ...operation, protocolVersion: 99 }] };
      storage.records.set(JSON.stringify([key.documentId, key.replicaId]), unsupported);

      await expect(journal.load(key)).rejects.toMatchObject({ code: "unsupported-version" });
      await expect(
        journal.save(key, { expectedRevision: saved.revision, baseline: base, operations: [] }),
      ).rejects.toMatchObject({ code: "unsupported-version" });
      await expect(
        journal.acknowledge(key, {
          expectedRevision: saved.revision,
          baselineId: base.id,
          operationIds: [operation.id],
        }),
      ).rejects.toMatchObject({ code: "unsupported-version" });
      await expect(journal.readOriginal(key)).resolves.toEqual(unsupported);
    },
  );
});
