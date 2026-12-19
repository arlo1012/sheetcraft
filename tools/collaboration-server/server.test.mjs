import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createCollaborationOperation,
  replayCollaboration,
} from "../../packages/core/dist/collaboration/index.js";
import { serializeWorkbook } from "../../packages/core/dist/serialization.js";
import { createWorkbook, getActiveSheet, setCellValue } from "../../packages/core/dist/workbook.js";
import { createCollaborationServer } from "./server.mjs";
import { createFileStorage } from "./storage.mjs";

const documentId = "shared-doc";
const sheetId = "sheet-1";
const address = { row: 0, column: 0 };
const alice = { actorId: "alice", replicaId: "laptop-a" };
const bob = { actorId: "bob", replicaId: "laptop-b" };

function baseline(value) {
  const workbook = createWorkbook({ id: documentId, sheetId });
  setCellValue(getActiveSheet(workbook), address, value);
  return { id: "baseline-1", snapshot: serializeWorkbook(workbook) };
}

function edit(base, author, id, visible = [], row = 0) {
  return createCollaborationOperation(base, visible, author, id, {
    kind: "write-cell",
    sheetId,
    address: { row, column: 0 },
    value: id,
  });
}

function stateValue(checkpoint) {
  return checkpoint.baseline.snapshot.sheets[0].cells[0].content.value;
}

async function service(context, root, config) {
  const server = createCollaborationServer({
    readConfig: async () => config,
    storage: createFileStorage(root),
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}`;
  const close = () =>
    server.listening ? new Promise((resolve) => server.close(resolve)) : Promise.resolve();
  context.after(close);
  return { url, close };
}

function configuration() {
  return {
    identities: [
      { token: "test-a-owner", actorId: alice.actorId, tenantId: "first" },
      { token: "test-a-writer", actorId: bob.actorId, tenantId: "first" },
      { token: "test-b-owner", actorId: alice.actorId, tenantId: "second" },
    ],
    documents: {
      first: { [documentId]: { alice: "owner", bob: "writer" } },
      second: { [documentId]: { alice: "owner" } },
    },
  };
}

async function call(url, resource, token, method = "GET", body) {
  const response = await fetch(`${url}/v1/${resource}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: await response.json() };
}

const snapshots = `documents/${documentId}/snapshot`;
const operations = `documents/${documentId}/operations`;
const create = (base) => ({ baseline: base, expectedRevision: null, confirmedOperationIds: [] });

test("two collaborators submit out of order, retry a lost response and recover after a service restart", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sheetcraft-sync-test-"));
  const config = configuration();
  const first = await service(t, root, config);
  const base = baseline("start");
  const owner = "test-a-owner";
  const writer = "test-a-writer";

  assert.deepEqual(await call(first.url, "session", writer), {
    status: 200,
    body: { actorId: bob.actorId, tenantId: "first" },
  });
  assert.equal((await call(first.url, snapshots, writer, "PUT", create(base))).status, 403);
  assert.equal((await call(first.url, snapshots, owner, "PUT", create(base))).body.revision, 1);
  const left = edit(base, alice, "alice-edit");
  const second = edit(base, alice, "alice-next", [left], 1);
  const right = edit(base, bob, "bob-edit", [], 2);
  const accepted = await call(first.url, operations, owner, "POST", {
    baselineId: base.id,
    operations: [second],
  });
  assert.deepEqual(accepted.body.confirmedOperationIds, [second.id]);
  assert.equal(
    (
      await call(first.url, operations, writer, "POST", {
        baselineId: base.id,
        operations: [right],
      })
    ).status,
    200,
  );
  assert.equal(
    (await call(first.url, operations, writer, "POST", { baselineId: base.id, operations: [left] }))
      .body.code,
    "actor-mismatch",
  );
  const committed = await call(first.url, operations, owner, "POST", {
    baselineId: base.id,
    operations: [left],
  });
  assert.equal(committed.status, 200);
  await first.close();
  await assert.rejects(fetch(`${first.url}/v1/${snapshots}`));

  const reopened = await service(t, root, config);
  const retry = await call(reopened.url, operations, owner, "POST", {
    baselineId: base.id,
    operations: [left, left],
  });
  assert.deepEqual(retry.body, committed.body);
  const increment = await call(reopened.url, `${operations}?after=1&baselineId=${base.id}`, writer);
  assert.equal(increment.body.nextCursor, 3);
  assert.deepEqual(
    increment.body.operations.map(({ id }) => id),
    [right.id, left.id],
  );
  const all = await call(reopened.url, `${operations}?after=0&baselineId=${base.id}`, writer);
  assert.deepEqual(
    all.body.operations.map(({ id }) => id),
    [second.id, right.id, left.id],
  );
  const merged = replayCollaboration(base, all.body.operations);
  assert.deepEqual(merged.pendingOperationIds, []);
  const checkpoint = {
    id: "baseline-2",
    snapshot: JSON.parse(JSON.stringify(serializeWorkbook(merged.workbook))),
  };
  const prior = await call(reopened.url, snapshots, owner);
  const compact = {
    baseline: checkpoint,
    expectedRevision: prior.body.revision,
    confirmedOperationIds: all.body.operations.map(({ id }) => id),
  };
  const recovery = await call(reopened.url, snapshots, owner, "PUT", compact);
  assert.equal(recovery.body.checkpointCursor, 3);
  assert.deepEqual(recovery.body.baseline, checkpoint);
  assert.deepEqual((await call(reopened.url, snapshots, writer)).body.baseline, checkpoint);
  assert.equal(
    (await call(reopened.url, `${operations}?after=1&baselineId=${base.id}`, writer)).body.code,
    "checkpoint-required",
  );
  assert.equal(
    (
      await call(reopened.url, operations, writer, "POST", {
        baselineId: base.id,
        operations: [right],
      })
    ).body.code,
    "checkpoint-required",
  );
  assert.equal(
    (await call(reopened.url, `${operations}?after=3&baselineId=${checkpoint.id}`, writer)).body
      .nextCursor,
    3,
  );
});

test("enforces tenant-specific documents and permission changes without writing rejected data", async (t) => {
  const config = configuration();
  const root = await mkdtemp(join(tmpdir(), "sheetcraft-acl-test-"));
  const { url } = await service(t, root, config);
  const base = baseline("private-first");
  const otherBase = baseline("private-second");
  const owner = "test-a-owner";
  const writer = "test-a-writer";
  const other = "test-b-owner";
  assert.equal((await call(url, snapshots, owner, "PUT", create(base))).status, 200);
  assert.equal((await call(url, snapshots, other)).status, 404);
  assert.equal((await call(url, snapshots, other, "PUT", create(otherBase))).status, 200);
  assert.equal(stateValue((await call(url, snapshots, writer)).body), "private-first");
  assert.equal(stateValue((await call(url, snapshots, other)).body), "private-second");
  assert.equal((await call(url, snapshots)).status, 401);
  assert.equal((await call(url, snapshots, "incorrect")).status, 401);

  const pending = edit(base, bob, "pending-b");
  config.documents.first[documentId].bob = "reader";
  assert.equal(
    (await call(url, operations, writer, "POST", { baselineId: base.id, operations: [pending] }))
      .status,
    403,
  );
  assert.equal((await call(url, snapshots, writer)).status, 200);
  delete config.documents.first[documentId].bob;
  assert.equal((await call(url, snapshots, writer)).status, 403);
  assert.equal(
    (await call(url, `${operations}?after=0&baselineId=${base.id}`, writer)).status,
    403,
  );
  assert.deepEqual(
    (await call(url, `${operations}?after=0&baselineId=${base.id}`, owner)).body.operations,
    [],
  );
  assert.equal(stateValue((await call(url, snapshots, other)).body), "private-second");
});

test("rejects unsupported versions, inconsistent checkpoints and causal cycles while preserving the log", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sheetcraft-versions-test-"));
  const { url } = await service(t, root, configuration());
  const owner = "test-a-owner";
  const base = baseline("start");
  assert.equal((await call(url, snapshots, owner, "PUT", create(base))).status, 200);
  const original = await call(url, snapshots, owner);
  const wrongSnapshot = { ...base, id: "bad", snapshot: { ...base.snapshot, version: 999 } };
  assert.equal(
    (await call(url, snapshots, owner, "PUT", { ...create(wrongSnapshot), expectedRevision: 1 }))
      .body.code,
    "unsupported-version",
  );
  const left = edit(base, alice, "left");
  const right = edit(base, alice, "right");
  assert.equal(
    (
      await call(url, operations, owner, "POST", {
        baselineId: base.id,
        operations: [{ ...left, protocolVersion: 2 }],
      })
    ).body.code,
    "unsupported-version",
  );
  const cycle = [
    { ...left, dependencies: [right.id] },
    { ...right, dependencies: [left.id] },
  ];
  assert.equal(
    (await call(url, operations, owner, "POST", { baselineId: base.id, operations: cycle })).body
      .code,
    "invalid-operations",
  );
  assert.deepEqual(await call(url, snapshots, owner), original);
  assert.deepEqual(
    (await call(url, `${operations}?baselineId=${base.id}`, owner)).body.operations,
    [],
  );
  assert.equal(
    (await call(url, operations, owner, "POST", { baselineId: base.id, operations: [left] }))
      .status,
    200,
  );
  const changed = {
    ...left,
    intent: { ...left.intent, value: { kind: "literal", value: "replacement" } },
  };
  assert.equal(
    (await call(url, operations, owner, "POST", { baselineId: base.id, operations: [changed] }))
      .body.code,
    "operation-id-conflict",
  );
  assert.equal(
    (
      await call(url, snapshots, owner, "PUT", {
        baseline: { ...base, id: "inconsistent" },
        expectedRevision: 2,
        confirmedOperationIds: [left.id],
      })
    ).body.code,
    "checkpoint-incomplete",
  );
  assert.deepEqual(
    (await call(url, `${operations}?baselineId=${base.id}`, owner)).body.operations,
    [left],
  );
});
