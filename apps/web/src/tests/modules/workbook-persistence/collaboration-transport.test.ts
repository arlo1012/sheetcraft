// @vitest-environment node
import { once } from "node:events";
import { mkdtemp } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCollaborationOperation,
  type CollaborationBaseline,
} from "@sheetcraft/core/collaboration";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createWorkbook } from "@sheetcraft/core/workbook";
import { expect, test } from "vitest";
import { createIndexedDbCollaborationJournal } from "../../../modules/workbook-persistence/collaborationJournal";
import {
  createCollaborationTransport,
  syncCollaborationJournal,
} from "../../../modules/workbook-persistence/collaborationTransport";
import { createJournalDatabase } from "./collaboration-journal-fixture";

test("announces the client protocol on all routes and rejects unknown session versions", async () => {
  const urls: string[] = [];
  const transport = createCollaborationTransport({
    baseUrl: "http://127.0.0.1:7358/api/",
    getToken: () => "temp",
    fetch: async (resource) => {
      urls.push(String(resource));
      return Response.json(
        urls.length === 1
          ? { actorId: "a", tenantId: "tenant", protocolVersion: 3 }
          : { baselineId: "base", role: "reader", operations: [], nextCursor: 2, hasMore: false },
      );
    },
  });
  await expect(transport.getSession()).rejects.toMatchObject({ code: "unsupported-version" });
  await transport.pull("a", "base", 2);
  expect(urls.map((text) => new URL(text).searchParams.get("protocolVersion"))).toEqual(["2", "2"]);
  expect(new URL(urls[1]!).searchParams.get("after")).toBe("2");
});

test("two Web replicas recover a lost submission response over the local service and retain edits on revoked permission", async () => {
  const serverPath = new URL(
    "../../../../../../tools/collaboration-server/server.mjs",
    import.meta.url,
  );
  const storagePath = new URL(
    "../../../../../../tools/collaboration-server/storage.mjs",
    import.meta.url,
  );
  const { createCollaborationServer } = (await import(serverPath.href)) as {
    createCollaborationServer: (options: {
      readConfig: () => Promise<unknown>;
      storage: unknown;
    }) => Server;
  };
  const { createFileStorage } = (await import(storagePath.href)) as {
    createFileStorage: (path: string) => unknown;
  };
  const documentId = "doc";
  const sheetId = "sheet";
  const roles: Record<string, string> = { alice: "owner", bob: "writer" };
  const config = {
    identities: [
      { token: "owner-local-test", actorId: "alice", tenantId: "tenant" },
      { token: "writer-local-test", actorId: "bob", tenantId: "tenant" },
    ],
    documents: { tenant: { [documentId]: roles } },
  };
  const root = await mkdtemp(join(tmpdir(), "sheetcraft-transport-test-"));
  const server = createCollaborationServer({
    readConfig: async () => config,
    storage: createFileStorage(root),
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a local TCP address.");
  try {
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const aliceKey = { documentId, replicaId: "left" };
    const bobKey = { documentId, replicaId: "right" };
    const left = createIndexedDbCollaborationJournal(createJournalDatabase().factory);
    const right = createIndexedDbCollaborationJournal(createJournalDatabase().factory);
    let loseNextResponse = true;
    const alice = createCollaborationTransport({
      baseUrl,
      getToken: () => "owner-local-test",
      fetch: async (resource, options) => {
        const response = await fetch(resource, options);
        if (options?.method === "POST" && loseNextResponse) {
          loseNextResponse = false;
          await response.text();
          throw new TypeError("Simulated connection loss after the service wrote the request");
        }
        return response;
      },
    });
    const bob = createCollaborationTransport({ baseUrl, getToken: () => "writer-local-test" });
    const source = {
      id: "base-1",
      snapshot: serializeWorkbook(createWorkbook({ id: documentId, sheetId })),
    };
    expect(await bob.getSession()).toEqual({
      actorId: "bob",
      tenantId: "tenant",
      protocolVersion: 2,
    });
    const { baseline } = await alice.putSnapshot(documentId, {
      baseline: source,
      expectedRevision: null,
      confirmedOperationIds: [],
    });
    const shared = await bob.getSnapshot(documentId);
    expect(shared.baseline).toEqual(baseline);
    const write = (
      base: CollaborationBaseline,
      actorId: string,
      replicaId: string,
      id: string,
      row: number,
    ) =>
      createCollaborationOperation(base, [], { actorId, replicaId }, id, {
        kind: "write-cell",
        sheetId,
        address: { row, column: 0 },
        value: id,
      });
    await left.save(aliceKey, {
      baseline,
      operations: [write(baseline, "alice", "left", "first", 0)],
    });
    await right.save(bobKey, {
      baseline,
      operations: [write(baseline, "bob", "right", "second", 1)],
    });
    await expect(
      syncCollaborationJournal({ key: aliceKey, journal: left, transport: alice, cursor: 0 }),
    ).rejects.toMatchObject({ code: "network", retryable: true });
    expect((await left.load(aliceKey))?.pendingOperationIds).toEqual(["first"]);
    const firstSync = await syncCollaborationJournal({
      key: aliceKey,
      journal: left,
      transport: alice,
      cursor: 0,
    });
    expect(firstSync.state.pendingOperationIds).toEqual([]);
    expect(firstSync.state.operations).toHaveLength(1);
    const rightSync = await syncCollaborationJournal({
      key: bobKey,
      journal: right,
      transport: bob,
      cursor: 0,
    });
    const secondSync = await syncCollaborationJournal({
      key: aliceKey,
      journal: left,
      transport: alice,
      cursor: firstSync.cursor,
    });
    expect(secondSync.state.snapshot).toEqual(rightSync.state.snapshot);
    expect(secondSync.cursor).toBe(2);
    expect(rightSync.state.pendingOperationIds).toEqual([]);

    const localDraft = await right.save(bobKey, {
      expectedRevision: rightSync.state.revision,
      baseline,
      operations: [write(baseline, "bob", "right", "reader-draft", 5)],
    });
    roles.bob = "reader";
    const readOnly = await syncCollaborationJournal({
      key: bobKey,
      journal: right,
      transport: bob,
      cursor: 2,
    });
    expect(readOnly.role).toBe("reader");
    expect(readOnly.state).toEqual(localDraft);
    expect((await alice.pull(documentId, baseline.id, 2)).operations).toEqual([]);

    const previousCheckpoint = await alice.getSnapshot(documentId);
    const checkpoint = await alice.putSnapshot(documentId, {
      baseline: { id: "base-2", snapshot: secondSync.state.snapshot },
      expectedRevision: previousCheckpoint.revision,
      confirmedOperationIds: secondSync.state.confirmedOperationIds,
    });
    const compacted = await left.compact(aliceKey, {
      expectedRevision: secondSync.state.revision,
      baselineId: baseline.id,
      checkpoint: checkpoint.baseline,
      confirmedOperationIds: secondSync.state.confirmedOperationIds,
    });
    expect(compacted.operations).toEqual([]);
    expect(compacted.snapshot).toEqual(secondSync.state.snapshot);

    const retained = await right.save(bobKey, {
      expectedRevision: readOnly.state.revision,
      baseline,
      operations: [write(baseline, "bob", "right", "offline-later", 7)],
    });
    delete roles.bob;
    await expect(
      syncCollaborationJournal({
        key: bobKey,
        journal: right,
        transport: bob,
        cursor: rightSync.cursor,
      }),
    ).rejects.toMatchObject({ status: 403, code: "forbidden", retryable: false });
    expect(await right.load(bobKey)).toEqual(retained);
    expect(retained.pendingOperationIds).toEqual(["reader-draft", "offline-later"]);
    const aggregate = createCollaborationOperation(
      compacted.baseline,
      [],
      { actorId: "alice", replicaId: "left" },
      "total",
      { kind: "write-reference", sheetId, address: { row: 0, column: 1 }, source: "=SUM(A1:A2)" },
    );
    await left.save(aliceKey, {
      baseline: compacted.baseline,
      expectedRevision: compacted.revision,
      operations: [aggregate],
    });
    const synced = await syncCollaborationJournal({
      key: aliceKey,
      journal: left,
      transport: alice,
      cursor: checkpoint.checkpointCursor,
    });
    expect(synced.state.pendingOperationIds).toEqual([]);
    expect((await alice.getSnapshot(documentId)).minimumProtocolVersion).toBe(2);
    expect(
      (await alice.pull(documentId, compacted.baseline.id, checkpoint.checkpointCursor)).operations,
    ).toEqual([aggregate]);
    const legacy = await fetch(`${baseUrl}/v1/documents/doc/snapshot`, {
      headers: { authorization: "Bearer owner-local-test" },
    });
    expect(legacy.status).toBe(409);
    expect(await legacy.json()).toMatchObject({ code: "unsupported-version" });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
