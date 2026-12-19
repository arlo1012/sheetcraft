import { effectScope } from "vue";
import { createCollaborationOperation } from "@sheetcraft/core/collaboration";
import { expect, test, vi } from "vitest";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createWorkbook, getActiveSheet, setCellContent } from "@sheetcraft/core/workbook";
import { createIndexedDbCollaborationJournal } from "../../../modules/workbook-persistence/collaborationJournal";
import {
  createCollaborationTransport,
  CollaborationTransportError,
  type syncCollaborationJournal,
} from "../../../modules/workbook-persistence/collaborationTransport";
import { useCollaborationSession } from "../../../modules/workbook-persistence/collaboration/useCollaborationSession";
import { createJournalDatabase } from "./collaboration-journal-fixture";

const credentials = { baseUrl: "http://127.0.0.1:7358", documentId: "doc", token: "session-token" };
const key = { documentId: credentials.documentId, replicaId: "device" };
const edit = {
  kind: "write-cell",
  sheetId: "sheet",
  address: { row: 0, column: 0 },
  value: "offline draft",
} as const;

function fixture(role: "owner" | "writer" | "reader" = "writer") {
  const workbook = createWorkbook({ id: credentials.documentId, sheetId: "sheet" });
  const baseline = { id: "baseline", snapshot: serializeWorkbook(workbook) };
  const checkpoint = { baseline, revision: 1, checkpointCursor: 0, actorId: "alice", role };
  const transport = {
    getSession: vi.fn(async () => ({ actorId: "alice", tenantId: "team" })),
    getSnapshot: vi.fn(
      async (): ReturnType<ReturnType<typeof createCollaborationTransport>["getSnapshot"]> =>
        checkpoint,
    ),
    putSnapshot: vi.fn(async () => checkpoint),
    publishSelection: vi.fn(async () => ({ role, positions: [] })),
    pull: vi.fn(),
    submit: vi.fn(),
  } satisfies ReturnType<typeof createCollaborationTransport>;
  const makeTransport = vi.fn(() => transport);
  const journal = createIndexedDbCollaborationJournal(createJournalDatabase().factory);
  const synchronize = vi
    .fn<typeof syncCollaborationJournal>()
    .mockImplementation(async ({ cursor }) => {
      const state = await journal.load(key);
      if (!state) throw new Error("No local journal.");
      return { state, cursor, role };
    });
  const scope = effectScope();
  let id = 0;
  const session = scope.run(() =>
    useCollaborationSession({
      journal,
      makeTransport,
      replicaId: () => key.replicaId,
      syncJournal: synchronize,
      newId: () => `operation-${++id}`,
    }),
  )!;
  return {
    workbook,
    baseline,
    transport,
    journal,
    synchronize,
    makeTransport,
    session,
    close: () => scope.stop(),
  };
}

test("requires explicit activation and shares only selections from the active collaboration view", async () => {
  const { session, makeTransport, transport, synchronize, close } = fixture();
  try {
    window.dispatchEvent(new Event("online"));
    session.select({ sheetId: "private-sheet", row: 0, column: 0 });
    expect(await session.apply(edit)).toBe(false);
    expect(makeTransport).not.toHaveBeenCalled();

    expect(await session.connect(credentials)).toBe(true);
    await vi.waitFor(() => expect(session.remoteStatus.value).toBe("synced"));
    expect(transport.publishSelection).not.toHaveBeenCalled();
    session.select({ sheetId: "sheet", row: 3, column: 4 });
    await session.synchronize();
    expect(transport.publishSelection).toHaveBeenCalledWith(
      credentials.documentId,
      {
        baselineId: "baseline",
        replicaId: key.replicaId,
        selection: { sheetId: "sheet", row: 3, column: 4 },
      },
      expect.any(AbortSignal),
    );

    session.disconnect();
    const priorCalls = synchronize.mock.calls.length;
    window.dispatchEvent(new Event("online"));
    session.select({ sheetId: "private-sheet", row: 5, column: 6 });
    await session.synchronize();
    expect(synchronize).toHaveBeenCalledTimes(priorCalls);
    expect(transport.publishSelection).toHaveBeenCalledTimes(1);
  } finally {
    close();
  }
});

test("durably saves an offline edit, resumes on reconnect and preserves it when access is revoked", async () => {
  const { session, synchronize, journal, close } = fixture();
  try {
    synchronize.mockRejectedValue(new CollaborationTransportError("network"));
    expect(await session.connect(credentials)).toBe(true);
    await vi.waitFor(() => expect(session.remoteStatus.value).toBe("offline"));
    expect(await session.apply(edit)).toBe(true);
    const local = await journal.load(key);
    expect(local?.pendingOperationIds).toEqual(["operation-1"]);
    expect(local?.snapshot.sheets[0]?.cells[0]?.content).toEqual({
      kind: "literal",
      value: edit.value,
    });

    synchronize.mockImplementation(async ({ cursor }) => ({
      state: (await journal.load(key))!,
      cursor,
      role: "writer",
    }));
    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(session.remoteStatus.value).toBe("synced"));
    synchronize.mockRejectedValue(new CollaborationTransportError("forbidden", 403));
    await session.synchronize();
    expect(session.remoteStatus.value).toBe("paused");
    expect(session.canEdit.value).toBe(false);
    expect(session.issue.value).toBe("permission");
    expect(await journal.load(key)).toEqual(local);
  } finally {
    close();
  }
});

test("keeps readers read-only and blocks picture-bearing copies before sending any request", async () => {
  const { session, workbook, makeTransport, journal, close } = fixture("reader");
  try {
    setCellContent(
      getActiveSheet(workbook),
      { row: 0, column: 0 },
      { kind: "image", image: { assetId: "private", altText: "private" } },
    );
    expect(await session.connect(credentials, workbook)).toBe(false);
    expect(session.issue.value).toBe("pictures");
    expect(makeTransport).not.toHaveBeenCalled();
    expect(await session.connect(credentials)).toBe(true);
    expect(session.canEdit.value).toBe(false);
    expect(await session.apply(edit)).toBe(false);
    expect((await journal.load(key))?.operations).toEqual([]);
  } finally {
    close();
  }
});

test("stops a pending connection on close before loading or creating any shared workbook", async () => {
  const { session, transport, synchronize, close } = fixture();
  try {
    let finish!: (value: { actorId: string; tenantId: string }) => void;
    transport.getSession.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const connecting = session.connect(credentials);
    session.disconnect();
    finish({ actorId: "alice", tenantId: "team" });
    expect(await connecting).toBe(false);
    expect(transport.getSnapshot).not.toHaveBeenCalled();
    expect(transport.putSnapshot).not.toHaveBeenCalled();
    expect(synchronize).not.toHaveBeenCalled();
  } finally {
    close();
  }
});

test.each([true, false])(
  "adopts a covering checkpoint only after local confirmation (%s)",
  async (confirmed) => {
    const { session, baseline, journal, transport, synchronize, close } = fixture();
    try {
      const operation = createCollaborationOperation(
        baseline,
        [],
        { actorId: "alice", replicaId: key.replicaId },
        "old-write",
        edit,
      );
      const saved = await journal.save(key, { baseline, operations: [operation] });
      if (confirmed)
        await journal.acknowledge(key, {
          expectedRevision: saved.revision,
          baselineId: baseline.id,
          operationIds: [operation.id],
        });
      transport.getSnapshot.mockResolvedValueOnce({
        baseline: { id: "new-base", snapshot: saved.snapshot },
        revision: 3,
        checkpointCursor: 1,
        actorId: "alice",
        role: "writer",
        previousCheckpoint: { baselineId: baseline.id, confirmedOperationIds: [operation.id] },
      });
      expect(await session.connect(credentials)).toBe(true);
      const stored = await journal.load(key);
      expect(stored?.baseline.id).toBe(confirmed ? "new-base" : baseline.id);
      expect(stored?.snapshot).toEqual(saved.snapshot);
      if (!confirmed) {
        expect(stored?.pendingOperationIds).toEqual([operation.id]);
        expect(session.remoteStatus.value).toBe("paused");
        expect(session.canEdit.value).toBe(false);
        expect(synchronize).not.toHaveBeenCalled();
      }
    } finally {
      close();
    }
  },
);
