import { effectScope } from "vue";
import { mount } from "@vue/test-utils";
import { useCollaborationGrid } from "../../../modules/collaboration/useCollaborationGrid";
import { createCollaborationOperation, replayCollaboration } from "@sheetcraft/core/collaboration";
import { expect, test, vi } from "vitest";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import {
  createWorkbook,
  getActiveSheet,
  getCellThreadedComments,
  getCellValue,
  setCellContent,
  setCellThreadedComments,
  upsertWorkbookPerson,
  type Workbook,
} from "@sheetcraft/core/workbook";
import { createIndexedDbCollaborationJournal } from "../../../modules/collaboration/collaborationJournal";
import {
  createCollaborationTransport,
  CollaborationTransportError,
  type ArchivedConflictCandidate,
  type CollaborationConflictHistory,
  type syncCollaborationJournal,
} from "../../../modules/collaboration/collaborationTransport";
import { useCollaborationSession } from "../../../modules/collaboration/useCollaborationSession";
import { listLocalReplicaIdentities } from "../../../modules/collaboration/localReplicas";
import { createJournalDatabase } from "./collaboration-journal-fixture";

const credentials = { baseUrl: "http://127.0.0.1:7358", documentId: "doc", token: "session-token" };
const key = { documentId: credentials.documentId, replicaId: "device" };
const remoteAuthor = { actorId: "bob", replicaId: "remote" };
const edit = {
  kind: "write-cell",
  sheetId: "sheet",
  address: { row: 0, column: 0 },
  value: "offline draft",
} as const;

function fixture(
  role: "owner" | "writer" | "reader" = "writer",
  confirmUpgrade?: () => Promise<boolean>,
  prepareWorkbook?: (workbook: Workbook) => void,
) {
  const workbook = createWorkbook({ id: credentials.documentId, sheetId: "sheet" });
  prepareWorkbook?.(workbook);
  const baseline = { id: "baseline", snapshot: serializeWorkbook(workbook) };
  const checkpoint = { baseline, revision: 1, checkpointCursor: 0, actorId: "alice", role };
  const transport = {
    getSession: vi.fn<ReturnType<typeof createCollaborationTransport>["getSession"]>(async () => ({
      actorId: "alice",
      tenantId: "team",
    })),
    getSnapshot: vi.fn(
      async (): ReturnType<ReturnType<typeof createCollaborationTransport>["getSnapshot"]> =>
        checkpoint,
    ),
    putSnapshot: vi.fn(async () => checkpoint),
    getConflictHistory: vi.fn(
      async (documentId: string, _signal?: AbortSignal): Promise<CollaborationConflictHistory> => ({
        documentId,
        actorId: "alice",
        tenantId: "team",
        baselineId: baseline.id,
        records: [],
      }),
    ),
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
      confirmUpgrade,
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

test("continues typing through an outstanding save without competing against the previous draft", async () => {
  const f = fixture();
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    expect(await f.session.connect(credentials)).toBe(true);
    await vi.waitFor(() => expect(f.session.remoteStatus.value).toBe("synced"));
    const save = f.journal.save.bind(f.journal);
    vi.spyOn(f.journal, "save").mockImplementationOnce(async (...args) => {
      await hold;
      return save(...args);
    });
    let session!: ReturnType<typeof useCollaborationGrid>["session"];
    const wrapper = mount({
      setup() {
        session = useCollaborationGrid(
          {
            actorId: "alice",
            get journal() {
              return f.session.state.value!;
            },
            get workbook() {
              return f.session.projection.value!.workbook;
            },
            get editable() {
              return f.session.canEdit.value;
            },
            get saving() {
              return f.session.localSaving.value;
            },
            applyEdit: f.session.apply,
          },
          vi.fn(),
          vi.fn(),
        ).session;
        return () => null;
      },
    });
    try {
      session.begin(
        { sheetId: edit.sheetId, address: edit.address, input: "" },
        { mode: "replace", surface: "grid", initialValue: "A" },
      );
      expect(session.finish()).toBe(false);
      expect(f.session.localSaving.value).toBe(true);
      session.setDraft("AB");
      const first = session.pendingCommit;
      release();
      expect(await first).toBe(false);
      expect(session.state.source).toBe("A");
      expect(session.state.draft).toBe("AB");
      expect(session.finish()).toBe(false);
      expect(await session.pendingCommit).toBe(true);
      const result = f.session.projection.value!;
      expect(result.conflicts).toHaveLength(0);
      expect(getCellValue(getActiveSheet(result.workbook), edit.address)).toBe("AB");
      expect(f.session.state.value?.operations[1]?.dependencies).toEqual(["operation-1"]);
    } finally {
      wrapper.unmount();
    }
  } finally {
    release();
    f.close();
  }
});

test("successive edits from one draft keep an unseen remote branch concurrent", async () => {
  const f = fixture();
  try {
    expect(await f.session.connect(credentials)).toBe(true);
    await vi.waitFor(() => expect(f.session.remoteStatus.value).toBe("synced"));
    const basis = f.session.state.value!;
    const remote = createCollaborationOperation(f.baseline, [], remoteAuthor, "remote", {
      ...edit,
      value: "remote",
    });
    await f.journal.save(key, {
      baseline: f.baseline,
      expectedRevision: basis.revision,
      operations: [remote],
    });
    await f.session.synchronize();
    expect(await f.session.apply(edit, basis)).toBe(true);
    expect(await f.session.apply({ ...edit, value: "latest" }, basis)).toBe(true);
    expect(f.session.state.value?.operations.at(-1)?.dependencies).toEqual(["operation-1"]);
    expect(f.session.projection.value?.conflicts).toMatchObject([
      { kind: "concurrent-writes", candidates: [{ id: "operation-2" }, { id: "remote" }] },
    ]);
  } finally {
    f.close();
  }
});

test.each(["success", "retry"] as const)(
  "a delayed sync %s cannot restore permissions revoked by conflict history",
  async (outcome) => {
    const f = fixture();
    let resume!: () => void;
    const hold = new Promise<void>((resolve) => {
      resume = resolve;
    });
    try {
      expect(await f.session.connect(credentials)).toBe(true);
      await vi.waitFor(() => expect(f.session.remoteStatus.value).toBe("synced"));
      f.session.select({ sheetId: edit.sheetId, ...edit.address });
      f.synchronize.mockImplementationOnce(async ({ cursor }) => {
        await hold;
        if (outcome === "retry") throw new CollaborationTransportError("network");
        return { state: f.session.state.value!, role: "writer", cursor };
      });
      const pending = f.session.synchronize();
      f.transport.getConflictHistory.mockRejectedValueOnce(
        new CollaborationTransportError("forbidden", 403),
      );
      await f.session.loadConflictHistory();
      expect(f.session.canEdit.value).toBe(false);
      resume();
      await pending;
      expect(f.session.remoteStatus.value).toBe("paused");
      expect(f.session.issue.value).toBe("permission");
      expect(f.session.presence.value).toEqual([]);
      expect(f.transport.publishSelection).not.toHaveBeenCalled();
      expect(f.session.canEdit.value).toBe(false);
      expect(await f.session.apply(edit)).toBe(false);
    } finally {
      resume();
      f.close();
    }
  },
);

test("keeps the rendered workbook stable on a presence-only poll", async () => {
  const { session, close } = fixture();
  try {
    expect(await session.connect(credentials)).toBe(true);
    await vi.waitFor(() => expect(session.remoteStatus.value).toBe("synced"));
    const book = session.projection.value!.workbook;
    await session.synchronize();
    expect(session.projection.value!.workbook).toBe(book);
  } finally {
    close();
  }
});

test("preserves a draft and a concurrent write to the same cell as separate candidates", async () => {
  const f = fixture();
  try {
    expect(await f.session.connect(credentials)).toBe(true);
    await vi.waitFor(() => expect(f.session.remoteStatus.value).toBe("synced"));
    const basis = structuredClone(f.session.state.value!);
    const remote = createCollaborationOperation(f.baseline, [], remoteAuthor, "remote-write", {
      ...edit,
      value: "remote update",
    });
    await f.journal.save(key, {
      expectedRevision: basis.revision,
      baseline: basis.baseline,
      operations: [remote],
    });
    await f.session.synchronize();

    expect(await f.session.apply(edit, basis)).toBe(true);
    expect(f.session.state.value?.operations[1]?.dependencies).toEqual([]);
    expect(f.session.projection.value?.conflicts).toMatchObject([
      {
        kind: "concurrent-writes",
        location: { address: edit.address, deleted: false },
        candidates: [
          { id: "operation-1", value: { kind: "literal", value: edit.value } },
          { id: remote.id, value: { kind: "literal", value: "remote update" } },
        ],
      },
    ]);
    expect(await f.session.apply({ kind: "undo-write", sourceOperationId: "operation-1" })).toBe(
      true,
    );
    const sheet = getActiveSheet(f.session.projection.value!.workbook);
    expect(getCellValue(sheet, edit.address)).toBe("remote update");
    expect(f.session.projection.value?.conflicts).toEqual([]);
  } finally {
    f.close();
  }
});

test("retries a draft after a concurrent row insertion using the original operation and row", async () => {
  const f = fixture();
  try {
    expect(await f.session.connect(credentials)).toBe(true);
    await vi.waitFor(() => expect(f.session.remoteStatus.value).toBe("synced"));
    expect(
      await f.session.apply({ kind: "insert-rows", sheetId: "sheet", index: 1, count: 1 }),
    ).toBe(true);
    const basis = f.session.state.value!;
    const remote = createCollaborationOperation(
      f.baseline,
      basis.operations,
      remoteAuthor,
      "remote-insert",
      { kind: "insert-rows", sheetId: "sheet", index: 0, count: 1 },
    );
    const newer = await f.journal.save(key, {
      expectedRevision: basis.revision,
      baseline: basis.baseline,
      operations: [remote],
    });
    const save = vi.spyOn(f.journal, "save");

    expect(await f.session.apply({ ...edit, address: { row: 1, column: 0 } }, basis)).toBe(true);
    expect(save.mock.calls.map(([, input]) => input.expectedRevision)).toEqual([
      basis.revision,
      newer.revision,
    ]);
    const first = save.mock.calls[0]?.[1].operations[0];
    expect(save.mock.calls[1]?.[1].operations[0]).toBe(first);
    expect(first).toMatchObject({
      dependencies: ["operation-1"],
      intent: { target: { row: { operationId: "operation-1", offset: 0 } } },
    });
    const sheet = getActiveSheet(f.session.projection.value!.workbook);
    expect(getCellValue(sheet, { row: 1, column: 0 })).toBeNull();
    expect(getCellValue(sheet, { row: 2, column: 0 })).toBe(edit.value);
  } finally {
    f.close();
  }
});

test("rejects draft bases from another document or with unrelated journal data", async () => {
  const f = fixture();
  try {
    expect(await f.session.connect(credentials)).toBe(true);
    expect(await f.session.apply(edit)).toBe(true);
    expect(await f.session.apply({ ...edit, value: "newer" })).toBe(true);
    const record = f.session.state.value!;
    const [first, second] = record.operations;
    const altered = { ...first!, actorId: "unrelated" };
    const { baseline } = record;
    const save = vi.spyOn(f.journal, "save");
    for (const basis of [
      {
        baseline: { ...baseline, snapshot: { ...baseline.snapshot, id: "another-doc" } },
        operations: [],
      },
      { baseline: { ...baseline, snapshot: { ...baseline.snapshot, sheets: [] } }, operations: [] },
      { baseline, operations: [altered] },
      { baseline, operations: [second!] },
    ]) {
      expect(await f.session.apply(edit, basis)).toBe(false);
      expect(f.session.issue.value).toBe("invalid-edit");
    }
    expect(save).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test("replies to the thread selected before a concurrent row insertion", async () => {
  const address = { row: 1, column: 0 };
  const f = fixture("writer", undefined, (workbook) => {
    upsertWorkbookPerson(workbook, { id: "author", displayName: "Author" });
    setCellThreadedComments(getActiveSheet(workbook), address, [
      { id: "thread", personId: "author", text: "Review", createdAt: "2026-01-01T00:00:00Z" },
    ]);
  });
  try {
    expect(await f.session.connect(credentials)).toBe(true);
    await vi.waitFor(() => expect(f.session.remoteStatus.value).toBe("synced"));
    const basis = f.session.state.value!;
    const remote = createCollaborationOperation(f.baseline, [], remoteAuthor, "remote-insert", {
      kind: "insert-rows",
      sheetId: "sheet",
      index: 0,
      count: 1,
    });
    await f.journal.save(key, {
      expectedRevision: basis.revision,
      baseline: basis.baseline,
      operations: [remote],
    });
    await f.session.synchronize();
    expect(
      await f.session.apply(
        {
          kind: "threaded-comment-reply",
          sheetId: "sheet",
          address,
          parentId: "thread",
          displayName: "Alice",
          text: "Reviewed",
          createdAt: "2026-01-02T00:00:00Z",
        },
        basis,
      ),
    ).toBe(true);
    const sheet = getActiveSheet(f.session.projection.value!.workbook);
    expect(getCellThreadedComments(sheet, address)).toBeUndefined();
    expect(getCellThreadedComments(sheet, { row: 2, column: 0 })).toMatchObject([
      { id: "thread" },
      { parentId: "thread", text: "Reviewed" },
    ]);
  } finally {
    f.close();
  }
});

test.each(["before apply", "during confirmation"])(
  "rejects the old draft when a checkpoint replaces its basis %s",
  async (when) => {
    let approve!: (accepted: boolean) => void;
    const confirmation = vi.fn(() => new Promise<boolean>((resolve) => (approve = resolve)));
    const f = fixture("writer", confirmation);
    try {
      f.transport.getSession.mockResolvedValue({
        actorId: "alice",
        tenantId: "team",
        protocolVersion: 2,
      });
      expect(await f.session.connect(credentials)).toBe(true);
      await vi.waitFor(() => expect(f.session.remoteStatus.value).toBe("synced"));
      const basis = f.session.state.value!;
      const commit = () =>
        f.session.apply(
          {
            kind: "write-reference",
            sheetId: "sheet",
            address: { row: 0, column: 2 },
            source: "=MAX(A1:A3)",
          },
          basis,
        );
      const pending = when === "during confirmation" ? commit() : undefined;
      f.synchronize.mockRejectedValueOnce(new CollaborationTransportError("checkpoint-required"));
      f.transport.getSnapshot.mockResolvedValueOnce({
        baseline: { ...f.baseline, id: "replacement" },
        revision: 2,
        checkpointCursor: 0,
        actorId: "alice",
        role: "writer",
        previousCheckpoint: { baselineId: f.baseline.id, confirmedOperationIds: [] },
      });
      await f.session.synchronize();
      expect(f.session.state.value?.baseline.id).toBe("replacement");
      if (pending) approve(true);
      expect(await (pending ?? commit())).toBe(false);
      expect(confirmation).toHaveBeenCalledTimes(pending ? 1 : 0);
      expect(f.session.issue.value).toBe("checkpoint");
      expect((await f.journal.load(key))?.operations).toEqual([]);
    } finally {
      f.close();
    }
  },
);

test("reports a replaced checkpoint even on the final save attempt", async () => {
  const f = fixture();
  try {
    expect(await f.session.connect(credentials)).toBe(true);
    await vi.waitFor(() => expect(f.session.remoteStatus.value).toBe("synced"));
    const basis = f.session.state.value!;
    const save = f.journal.save;
    let revision = 1;
    const attempts = vi.spyOn(f.journal, "save").mockImplementation(async (journalKey, input) => {
      revision += 1;
      const replace = revision === 4;
      await f.journal.acceptServerCheckpoint(journalKey, {
        expectedRevision: input.expectedRevision,
        baseline: replace ? { ...f.baseline, id: "replacement" } : f.baseline,
        position: { revision, cursor: 0 },
        previous: replace ? { baselineId: f.baseline.id, confirmedOperationIds: [] } : undefined,
      });
      return save(journalKey, input);
    });

    expect(await f.session.apply(edit, basis)).toBe(false);
    expect(attempts).toHaveBeenCalledTimes(3);
    expect(f.session.issue.value).toBe("checkpoint");
    expect(await f.journal.load(key)).toMatchObject({
      baseline: { id: "replacement" },
      operations: [],
    });
  } finally {
    f.close();
  }
});

test("requires an upgraded service and explicit confirmation before the first range formula", async () => {
  const change = {
    kind: "write-reference",
    sheetId: "sheet",
    address: { row: 0, column: 1 },
    source: "=SUM($A$1:A3)",
  } as const;
  const old = fixture();
  try {
    expect(await old.session.connect(credentials)).toBe(true);
    expect(await old.session.apply(change)).toBe(false);
    expect(old.session.issue.value).toBe("old-service");
    expect((await old.journal.load(key))?.operations).toEqual([]);
    expect(await old.session.apply(edit)).toBe(true);
  } finally {
    old.close();
  }
  const approve = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const f = fixture("writer", approve);
  try {
    f.transport.getSession.mockResolvedValue({
      actorId: "alice",
      tenantId: "team",
      protocolVersion: 2,
    });
    expect(await f.session.connect(credentials)).toBe(true);
    expect(await f.session.apply(change)).toBe(false);
    expect((await f.journal.load(key))?.operations).toEqual([]);
    expect(await f.session.apply(edit)).toBe(true);
    expect(await f.session.apply(change)).toBe(true);
    expect(await f.session.apply({ ...change, source: "=AVERAGE(A1:A3)" })).toBe(true);
    expect(approve).toHaveBeenCalledTimes(2);
    expect((await f.journal.load(key))?.operations.map((o) => o.protocolVersion)).toEqual([
      1, 2, 2,
    ]);
    f.session.disconnect();
    f.transport.getSession.mockResolvedValue({ actorId: "alice", tenantId: "team" });
    expect(await f.session.connect(credentials)).toBe(false);
    expect(f.session.issue.value).toBe("old-service");
    expect((await f.journal.load(key))?.operations).toHaveLength(3);
  } finally {
    f.close();
  }
});

test("protects an outstanding upgrade prompt if access is revoked", async () => {
  let resolve!: (accepted: boolean) => void;
  const promise = new Promise<boolean>((done) => {
    resolve = done;
  });
  const approve = vi.fn(() => promise);
  const f = fixture("writer", approve);
  try {
    f.transport.getSession.mockResolvedValue({
      actorId: "alice",
      tenantId: "team",
      protocolVersion: 2,
    });
    expect(await f.session.connect(credentials)).toBe(true);
    await vi.waitFor(() => expect(f.session.remoteStatus.value).toBe("synced"));
    const pending = f.session.apply(
      {
        kind: "write-reference",
        sheetId: "sheet",
        address: { row: 0, column: 2 },
        source: "=MAX(A1:A3)",
      },
      f.session.state.value,
    );
    expect(approve).toHaveBeenCalledTimes(1);
    f.synchronize.mockRejectedValueOnce(new CollaborationTransportError("forbidden", 403));
    await f.session.synchronize();
    resolve(true);
    expect(await pending).toBe(false);
    expect(f.session.issue.value).toBe("permission");
    expect((await f.journal.load(key))?.operations).toEqual([]);
  } finally {
    f.close();
  }
});

test("ignores confirmation from a disconnected session after reopening the same document", async () => {
  let approve!: (accepted: boolean) => void;
  const f = fixture("writer", () => new Promise<boolean>((resolve) => (approve = resolve)));
  try {
    f.transport.getSession.mockResolvedValue({
      actorId: "alice",
      tenantId: "team",
      protocolVersion: 2,
    });
    expect(await f.session.connect(credentials)).toBe(true);
    const pending = f.session.apply(
      {
        kind: "write-reference",
        sheetId: "sheet",
        address: { row: 0, column: 2 },
        source: "=MAX(A1:A3)",
      },
      f.session.state.value,
    );
    expect(f.session.localSaving.value).toBe(true);
    expect(await f.session.connect(credentials)).toBe(true);
    approve(true);
    expect(await pending).toBe(false);
    expect(f.session.localSaving.value).toBe(false);
    expect((await f.journal.load(key))?.operations).toEqual([]);
  } finally {
    f.close();
  }
});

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

test.each(["network", "unauthenticated"])(
  "opens the explicitly selected prior device copy after a failed re-open (%s)",
  async (failure) => {
    const f = fixture();
    const identity = { tenantId: "team", actorId: "alice" };
    const prefix = "sheetcraft.collaboration.replica:";
    const original =
      prefix + JSON.stringify([credentials.baseUrl, identity.tenantId, identity.actorId]);
    const otherTenant =
      prefix + JSON.stringify([credentials.baseUrl, "other-team", identity.actorId]);
    const otherService = prefix + JSON.stringify(["http://127.0.0.1:8358", "team", "alice"]);
    localStorage.setItem(original, key.replicaId);
    localStorage.setItem(otherTenant, "other-replica");
    localStorage.setItem(otherService, "other-service-replica");
    const scope = effectScope();
    try {
      f.synchronize.mockRejectedValue(new CollaborationTransportError("network"));
      expect(await f.session.connect(credentials)).toBe(true);
      await vi.waitFor(() => expect(f.session.remoteStatus.value).toBe("offline"));
      expect(await f.session.apply(edit)).toBe(true);
      const saved = await f.journal.load(key);
      expect(saved?.pendingOperationIds).toEqual(["operation-1"]);
      f.close();

      f.transport.getSession.mockRejectedValueOnce(
        new CollaborationTransportError(failure, failure === "unauthenticated" ? 401 : undefined),
      );
      const reopened = scope.run(() =>
        useCollaborationSession({
          journal: f.journal,
          makeTransport: f.makeTransport,
          syncJournal: f.synchronize,
        }),
      )!;
      expect(await reopened.connect(credentials)).toBe(false);
      expect(reopened.recoveryKey.value).toBeUndefined();
      const reads = vi.spyOn(f.journal, "load");
      expect(listLocalReplicaIdentities(`${credentials.baseUrl}/`)).toEqual([
        { tenantId: "other-team", actorId: "alice" },
        identity,
      ]);
      expect(reads).not.toHaveBeenCalled();
      expect(
        await reopened.recoverLocalCopy(credentials, { tenantId: "other-team", actorId: "alice" }),
      ).toBe(false);
      expect(reads).toHaveBeenLastCalledWith({ ...key, replicaId: "other-replica" });
      expect(
        await reopened.recoverLocalCopy(
          { ...credentials, baseUrl: "http://127.0.0.1:8358" },
          identity,
        ),
      ).toBe(false);
      expect(reads).toHaveBeenLastCalledWith({ ...key, replicaId: "other-service-replica" });
      expect(
        await reopened.recoverLocalCopy({ ...credentials, documentId: "other-doc" }, identity),
      ).toBe(false);
      expect(reads).toHaveBeenLastCalledWith({ ...key, documentId: "other-doc" });
      expect(
        await reopened.recoverLocalCopy(
          { ...credentials, baseUrl: `${credentials.baseUrl}/` },
          identity,
        ),
      ).toBe(true);
      expect(reopened.recovered.value).toEqual({ ...identity, key });
      expect(reopened.active.value).toBeUndefined();
      expect(reopened.canEdit.value).toBe(false);
      expect(reopened.state.value).toEqual(saved);
      expect(await reopened.readRecovery()).toEqual(await f.journal.readOriginal(key));
      const previousCalls = f.makeTransport.mock.calls.length;
      window.dispatchEvent(new Event("online"));
      expect(await reopened.apply(edit)).toBe(false);
      await reopened.synchronize();
      expect(f.makeTransport).toHaveBeenCalledTimes(previousCalls);
      expect(await f.journal.load(key)).toEqual(saved);
    } finally {
      scope.stop();
      f.close();
      for (const entry of [original, otherTenant, otherService]) localStorage.removeItem(entry);
    }
  },
);

test("adopts a valid direct checkpoint even if confirmed remote edits never reached this replica", async () => {
  const f = fixture("reader");
  try {
    expect(await f.session.connect(credentials)).toBe(true);
    f.session.disconnect();
    const received = createCollaborationOperation(
      f.baseline,
      [],
      { actorId: "bob", replicaId: "remote-1" },
      "received",
      edit,
    );
    const missed = createCollaborationOperation(
      f.baseline,
      [received],
      { actorId: "bob", replicaId: "remote-2" },
      "missed",
      { ...edit, value: "updated remotely" },
    );
    const stored = (await f.journal.load(key))!;
    const saved = await f.journal.save(key, {
      expectedRevision: stored.revision,
      baseline: f.baseline,
      operations: [received],
    });
    await f.journal.acknowledge(key, {
      expectedRevision: saved.revision,
      baselineId: f.baseline.id,
      operationIds: [received.id],
    });
    const snapshot = serializeWorkbook(
      replayCollaboration(f.baseline, [received, missed]).workbook,
    );
    f.transport.getSnapshot.mockResolvedValueOnce({
      baseline: { id: "valid-next", snapshot },
      actorId: "alice",
      role: "reader",
      revision: 3,
      checkpointCursor: 2,
      previousCheckpoint: {
        baselineId: f.baseline.id,
        confirmedOperationIds: [received.id, missed.id],
      },
    });
    expect(await f.session.connect(credentials)).toBe(true);
    expect((await f.journal.load(key))?.baseline.id).toBe("valid-next");
    expect(f.session.state.value?.snapshot).toEqual(snapshot);
    expect(f.session.state.value?.confirmedOperationIds).toEqual([]);
    expect(f.session.canEdit.value).toBe(false);
    await vi.waitFor(() => expect(f.session.remoteStatus.value).toBe("synced"));
    expect(f.synchronize.mock.lastCall?.[0].cursor).toBe(2);
  } finally {
    f.close();
  }
});

test("loads archived conflicts only on request and clears them when authorization is revoked", async () => {
  const f = fixture("reader");
  try {
    expect(await f.session.connect(credentials)).toBe(true);
    await vi.waitFor(() => expect(f.session.remoteStatus.value).toBe("synced"));
    expect(f.transport.getConflictHistory).not.toHaveBeenCalled();
    expect(f.session.conflictHistory.value).toEqual({ status: "hidden" });
    await f.session.loadConflictHistory();
    expect(f.transport.getSession).toHaveBeenCalledTimes(2);
    expect(f.transport.getConflictHistory).toHaveBeenCalledWith(
      key.documentId,
      expect.any(AbortSignal),
    );
    expect(f.session.conflictHistory.value).toMatchObject({
      status: "available",
      result: { documentId: key.documentId },
    });

    f.synchronize.mockRejectedValue(new CollaborationTransportError("forbidden", 403));
    await f.session.synchronize();
    expect(f.session.conflictHistory.value).toEqual({ status: "denied" });
    await f.session.loadConflictHistory();
    expect(f.transport.getConflictHistory).toHaveBeenCalledOnce();
    expect(f.transport.getSession).toHaveBeenCalledTimes(2);
    f.session.disconnect();
    expect(f.session.conflictHistory.value).toEqual({ status: "hidden" });
  } finally {
    f.close();
  }
});

test("distinguishes an old service from a failed read and cancels an explicit archive request", async () => {
  const f = fixture();
  try {
    expect(await f.session.connect(credentials)).toBe(true);
    f.transport.getConflictHistory.mockRejectedValueOnce(
      new CollaborationTransportError("unknown-route", 404),
    );
    await f.session.loadConflictHistory();
    expect(f.session.conflictHistory.value).toEqual({ status: "unsupported" });
    f.transport.getConflictHistory.mockRejectedValueOnce(
      new CollaborationTransportError("storage-unavailable", 500),
    );
    await f.session.loadConflictHistory();
    expect(f.session.conflictHistory.value).toEqual({ status: "failed" });

    let resolveResponse!: (
      value: Awaited<ReturnType<typeof f.transport.getConflictHistory>>,
    ) => void;
    const response = new Promise<Awaited<ReturnType<typeof f.transport.getConflictHistory>>>(
      (resolve) => {
        resolveResponse = resolve;
      },
    );
    f.transport.getConflictHistory.mockReturnValueOnce(response);
    const pending = f.session.loadConflictHistory();
    await vi.waitFor(() => expect(f.transport.getConflictHistory).toHaveBeenCalledTimes(3));
    f.session.closeConflictHistory();
    expect(f.transport.getConflictHistory.mock.lastCall?.[1]?.aborted).toBe(true);
    resolveResponse({
      documentId: key.documentId,
      tenantId: "team",
      actorId: "alice",
      baselineId: f.baseline.id,
      records: [],
    });
    await pending;
    expect(f.session.conflictHistory.value).toEqual({ status: "hidden" });
  } finally {
    f.close();
  }
});

test("does not request another tenant's archive if the service identity changed", async () => {
  const f = fixture();
  try {
    expect(await f.session.connect(credentials)).toBe(true);
    f.transport.getSession.mockResolvedValueOnce({ actorId: "alice", tenantId: "other-team" });
    await f.session.loadConflictHistory();
    expect(f.transport.getConflictHistory).not.toHaveBeenCalled();
    expect(f.session.conflictHistory.value).toEqual({ status: "denied" });
  } finally {
    f.close();
  }
});

test("copies only the selected authorized archived literal into the active baseline as a new write", async () => {
  const f = fixture();
  const numeric: ArchivedConflictCandidate = {
    id: "historical-value",
    actorId: "bob",
    replicaId: "desktop",
    value: { kind: "literal", value: 13 },
  };
  const formula: ArchivedConflictCandidate = {
    id: "historical-formula",
    actorId: "alice",
    replicaId: "phone",
    value: { kind: "formula", source: "=A2" },
  };
  const loaded = {
    documentId: credentials.documentId,
    tenantId: "team",
    actorId: "alice",
    baselineId: f.baseline.id,
    records: [
      {
        id: "old-conflict",
        baselineId: "old",
        checkpointCursor: 0,
        archivedRevision: 3,
        sheetId: "sheet",
        sheetName: "Data",
        address: { row: 0, column: 0 },
        sourceDeleted: false,
        candidates: [numeric, formula],
      },
    ],
  };
  const address = { row: 1, column: 0 };
  try {
    expect(await f.session.connect(credentials)).toBe(true);
    await vi.waitFor(() => expect(f.session.remoteStatus.value).toBe("synced"));
    f.transport.getConflictHistory.mockResolvedValueOnce({
      ...loaded,
      baselineId: "other-baseline",
    });
    await f.session.loadConflictHistory();
    expect(await f.session.copyArchivedValue(numeric, "sheet", address)).toBe(false);
    f.transport.getConflictHistory.mockResolvedValueOnce(loaded);
    await f.session.loadConflictHistory();
    expect(await f.session.copyArchivedValue(formula, "sheet", address)).toBe(false);
    expect(await f.session.copyArchivedValue({ ...numeric }, "sheet", address)).toBe(false);
    expect(await f.session.copyArchivedValue(numeric, "sheet", address)).toBe(true);
    const local = await f.journal.load(key);
    expect(local?.operations).toMatchObject([
      {
        id: "operation-1",
        actorId: "alice",
        intent: {
          kind: "write-cell",
          target: { sheetId: "sheet", row: { offset: 1 } },
          value: { kind: "literal", value: 13 },
        },
      },
    ]);
    f.session.closeConflictHistory();
    expect(await f.session.copyArchivedValue(numeric, "sheet", address)).toBe(false);
  } finally {
    f.close();
  }
});
