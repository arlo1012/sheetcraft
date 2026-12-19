import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createCollaborationOperation,
  replayCollaboration,
} from "../../packages/core/dist/collaboration/index.js";
import { serializeWorkbook } from "../../packages/core/dist/serialization.js";
import { createWorkbook, getActiveSheet, setCellValue } from "../../packages/core/dist/workbook.js";
import {
  HISTORY_LIMITS,
  MAX_ARCHIVED_DOCUMENT_BYTES,
  assertArchivedDocumentSize,
} from "./conflict-history.mjs";
import { createCollaborationServer } from "./server.mjs";
import { createFileStorage } from "./storage.mjs";

const doc = "shared";
const sheetId = "sheet";
const address = { row: 0, column: 0 };
const alice = { actorId: "alice", replicaId: "device-a" };
const bob = { actorId: "bob", replicaId: "device-b" };
const wire = (workbook) => JSON.parse(JSON.stringify(serializeWorkbook(workbook)));
const name = (id) => Buffer.from(id).toString("base64url");

async function fixture(t, historyLimits = HISTORY_LIMITS) {
  const dir = await mkdtemp(join(tmpdir(), "sheetcraft-archive-test-"));
  const storage = createFileStorage(dir);
  const config = {
    identities: [
      { actorId: "alice", tenantId: "first", token: "first-alice" },
      { actorId: "bob", tenantId: "first", token: "first-bob" },
      { actorId: "alice", tenantId: "second", token: "second-alice" },
    ],
    documents: {
      first: { [doc]: { alice: "owner", bob: "writer" } },
      second: { [doc]: { alice: "owner" } },
    },
  };
  async function open(read = storage.read) {
    const server = createCollaborationServer({
      storage: { ...storage, read },
      readConfig: async () => config,
      historyLimits,
      now: () => 10,
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const baseUrl = `http://127.0.0.1:${server.address().port}/v1/documents/${doc}`;
    const close = async () => {
      if (server.listening) await new Promise((resolve) => server.close(resolve));
    };
    t.after(close);
    async function call(path, token = "first-alice", method = "GET", body) {
      const response = await fetch(`${baseUrl}/${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    }
    return { call, close, tick: server.runAutomationDue };
  }
  return {
    config,
    open,
    service: await open(),
    bytes: () => readFile(join(dir, name("first"), `${name(doc)}.json`), "utf8"),
    storage,
  };
}

async function create(service, token = "first-alice") {
  const workbook = createWorkbook({ id: doc, sheetId, sheetName: "Data" });
  setCellValue(getActiveSheet(workbook), address, 2);
  setCellValue(getActiveSheet(workbook), { row: 1, column: 0 }, 7);
  const baseline = { id: "initial", snapshot: wire(workbook) };
  assert.equal(
    (
      await service.call("snapshot", token, "PUT", {
        baseline,
        expectedRevision: null,
        confirmedOperationIds: [],
      })
    ).status,
    200,
  );
  return baseline;
}

async function submit(service, base, operation) {
  assert.equal(
    (
      await service.call("operations", `first-${operation.actorId}`, "POST", {
        baselineId: base.id,
        operations: [operation],
      })
    ).status,
    200,
  );
}

async function conflict(service, base, suffix, formula = false) {
  const left = createCollaborationOperation(base, [], alice, `left-${suffix}`, {
    kind: "write-cell",
    sheetId,
    address,
    value: 10 + suffix.length,
  });
  const right = createCollaborationOperation(
    base,
    [],
    bob,
    `right-${suffix}`,
    formula
      ? { kind: "write-reference", sheetId, address, source: "=A2" }
      : { kind: "write-cell", sheetId, address, value: 30 },
  );
  const restore = createCollaborationOperation(base, [left, right], alice, `resolve-${suffix}`, {
    kind: "restore-original",
    sourceOperationId: left.id,
  });
  for (const operation of [right, restore, left]) await submit(service, base, operation);
  return [left, right, restore];
}

async function saveCheckpoint(service, base, operations, id) {
  const current = (await service.call("snapshot")).body;
  const baseline = { id, snapshot: wire(replayCollaboration(base, operations).workbook) };
  const response = await service.call("snapshot", "first-alice", "PUT", {
    baseline,
    expectedRevision: current.revision,
    confirmedOperationIds: operations.map(({ id }) => id),
  });
  return { response, baseline };
}

test("archives immutable candidates across checkpoints, restart, tenant ACL and a background write", async (t) => {
  const { service, config, storage, open } = await fixture(t);
  const base = await create(service);
  await create(service, "second-alice");
  assert.equal((await storage.read("first", doc)).version, 1);
  const noConflict = await saveCheckpoint(service, base, [], "no-history");
  assert.equal(noConflict.response.status, 200);
  assert.equal((await storage.read("first", doc)).version, 1);

  const first = await saveCheckpoint(
    service,
    noConflict.baseline,
    await conflict(service, noConflict.baseline, "one"),
    "first-history",
  );
  assert.equal(first.response.status, 200);
  assert.equal((await storage.read("first", doc)).version, 2);
  const firstArchive = (await service.call("conflict-history", "first-bob")).body;
  assert.deepEqual(
    firstArchive.records[0].candidates.map(({ value }) => value),
    [
      { kind: "literal", value: 13 },
      { kind: "literal", value: 30 },
    ],
  );
  const second = await saveCheckpoint(
    service,
    first.baseline,
    await conflict(service, first.baseline, "two", true),
    "second-history",
  );
  assert.equal(second.response.status, 200);
  await service.close();
  const restarted = await open();
  const archive = (await restarted.call("conflict-history", "first-bob")).body;
  assert.equal(archive.baselineId, second.baseline.id);
  assert.equal(archive.records.length, 2);
  assert.deepEqual(archive.records[0], firstArchive.records[0]);
  assert.notEqual(archive.records[0].id, archive.records[1].id);
  assert.deepEqual(archive.records[1].candidates[1].value, { kind: "formula", source: "=A2" });
  assert.deepEqual(archive.records[1].address, address);
  assert.equal(archive.records[1].sheetName, "Data");
  assert.equal((await restarted.call("snapshot")).body.records, undefined);
  assert.deepEqual((await restarted.call("conflict-history", "second-alice")).body.records, []);
  config.documents.first[doc].bob = "reader";
  assert.equal((await restarted.call("conflict-history", "first-bob")).status, 200);
  const duringRead = await open(async (tenantId, documentId) => {
    const state = await storage.read(tenantId, documentId);
    delete config.documents.first[doc].bob;
    return state;
  });
  assert.equal((await duringRead.call("conflict-history", "first-bob")).status, 403);
  await duringRead.close();
  assert.equal((await restarted.call("conflict-history", "first-bob")).status, 403);

  config.backgroundAutomation = {
    mode: "background",
    version: 1,
    jobs: [
      {
        tenantId: "first",
        documentId: doc,
        actorId: "alice",
        scheduledAt: 10,
        permissionVersion: 1,
        baselineId: second.baseline.id,
        snapshotVersion: second.baseline.snapshot.version,
        revision: second.response.body.revision,
        sheetId,
        range: { start: address, end: address },
        source: "selection.map((x) => x + 1)",
        language: "javascript",
      },
    ],
  };
  assert.deepEqual(
    (await restarted.tick()).results.map(({ status }) => status),
    ["committed"],
  );
  assert.deepEqual((await restarted.call("conflict-history")).body.records, archive.records);
});

test("bounds the combined file for archived documents without imposing a new v1 limit", () => {
  const large = { data: "x".repeat(MAX_ARCHIVED_DOCUMENT_BYTES) };
  assert.throws(() => assertArchivedDocumentSize({ ...large, version: 2 }), {
    code: "archived-document-limit",
  });
  assert.doesNotThrow(() => assertArchivedDocumentSize({ ...large, version: 1 }));
});

test("keeps the archive and live journal byte-for-byte when archive capacity rejects compaction", async (t) => {
  const { service, bytes } = await fixture(t, { ...HISTORY_LIMITS, groups: 1 });
  const base = await create(service);
  const first = await saveCheckpoint(
    service,
    base,
    await conflict(service, base, "one"),
    "first-history",
  );
  assert.equal(first.response.status, 200);
  const next = await conflict(service, first.baseline, "two");
  const before = await bytes();
  const full = await saveCheckpoint(service, first.baseline, next, "over-limit");
  assert.deepEqual(full.response, { status: 409, body: { code: "conflict-history-limit" } });
  assert.equal(await bytes(), before);
  assert.equal((await service.call("conflict-history")).body.records.length, 1);

  const deleted = createCollaborationOperation(first.baseline, next, alice, "remove-row", {
    kind: "delete-rows",
    sheetId,
    index: 1,
    count: 1,
  });
  const edited = createCollaborationOperation(first.baseline, next, bob, "edit-deleted-row", {
    kind: "write-cell",
    sheetId,
    address: { row: 1, column: 0 },
    value: 42,
  });
  await submit(service, first.baseline, deleted);
  await submit(service, first.baseline, edited);
  const conflictBytes = await bytes();
  const blocked = await saveCheckpoint(
    service,
    first.baseline,
    [...next, deleted, edited],
    "with-deleted-conflict",
  );
  assert.deepEqual(blocked.response, { status: 409, body: { code: "checkpoint-incomplete" } });
  assert.equal(await bytes(), conflictBytes);
});
