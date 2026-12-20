import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  createCollaborationOperation,
  replayCollaboration,
} from "../../packages/core/dist/collaboration/index.js";
import { serializeWorkbook } from "../../packages/core/dist/serialization.js";
import {
  createWorkbook,
  getActiveSheet,
  setCellContent,
  setCellValue,
} from "../../packages/core/dist/workbook.js";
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

async function service(context, root, config, options = {}) {
  const server = createCollaborationServer({
    readConfig: async () => config,
    storage: createFileStorage(root),
    ...options,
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

async function cliService(context, configFile, root) {
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("./server.mjs", import.meta.url)), configFile, root, "0"],
    {
      env: process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {},
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const close = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill();
    await exited;
  };
  context.after(close);
  const lines = createInterface({ input: child.stdout });
  const deadline = AbortSignal.timeout(10_000);
  const [line] = await once(lines, "line", { signal: deadline });
  const match = /^Collaboration service listening on 127\.0\.0\.1:(\d+)$/.exec(line);
  assert.ok(match, "CLI starts on an isolated loopback port without a cloud environment");
  return { url: `http://127.0.0.1:${match[1]}`, close };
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

test("range operations require V2 and keep the document upgraded through undo, archival and backup", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sheetcraft-aggregate-"));
  const config = configuration();
  const original = await service(t, root, config);
  const { url } = original;
  const owner = "test-a-owner";
  const writer = "test-a-writer";
  const base = baseline(20);
  const history = `documents/${documentId}/conflict-history`;
  const v2 = (path) => `${path}?protocolVersion=2`;
  const unsupported = { status: 409, body: { code: "unsupported-version" } };
  assert.equal((await call(url, v2("session"), owner)).body.protocolVersion, 2);
  assert.deepEqual(await call(url, "session?protocolVersion=3", owner), unsupported);
  assert.deepEqual(
    await call(url, "session?protocolVersion=1&protocolVersion=2", owner),
    unsupported,
  );
  assert.equal((await call(url, v2(snapshots), owner, "PUT", create(base))).status, 200);
  const legacy = edit(base, bob, "alternative", [], 3);
  const aggregate = createCollaborationOperation(base, [], alice, "sum", {
    kind: "write-reference",
    sheetId,
    address: { row: 3, column: 0 },
    source: "=SUM(A1:A3)",
  });
  const body = (operation) => ({ baselineId: base.id, operations: [operation] });
  assert.equal((await call(url, operations, writer, "POST", body(legacy))).status, 200);
  assert.deepEqual(await call(url, operations, owner, "POST", body(aggregate)), unsupported);
  assert.equal(
    (await call(url, v2(operations), owner, "POST", body({ ...aggregate, protocolVersion: 1 })))
      .status,
    422,
  );
  const read = () => createFileStorage(root).read("first", documentId);
  assert.equal((await read()).version, 1);
  assert.equal((await call(url, snapshots, owner)).body.revision, 2);

  const submit = await call(url, v2(operations), owner, "POST", body(aggregate));
  assert.equal(submit.status, 200);
  assert.deepEqual(await call(url, v2(operations), owner, "POST", body(aggregate)), submit);
  const upgraded = await read();
  assert.equal(upgraded.version, 3);
  assert.equal((await call(url, v2(snapshots), owner)).body.minimumProtocolVersion, 2);
  assert.deepEqual(await call(url, snapshots, owner), unsupported);
  assert.deepEqual(await call(url, snapshots, owner, "PUT", create(base)), unsupported);
  assert.deepEqual(await call(url, `${operations}?baselineId=${base.id}`, writer), unsupported);
  assert.deepEqual(await call(url, operations, writer, "POST", body(legacy)), unsupported);
  assert.deepEqual(await call(url, history, owner), unsupported);
  assert.deepEqual(
    await call(url, `documents/${documentId}/presence`, owner, "PUT", {}),
    unsupported,
  );
  assert.deepEqual(await read(), upgraded);

  const undo = createCollaborationOperation(base, [legacy, aggregate], bob, "undo", {
    kind: "undo-write",
    sourceOperationId: legacy.id,
  });
  assert.equal((await call(url, v2(operations), writer, "POST", body(undo))).status, 200);
  const log = (await call(url, `${v2(operations)}&baselineId=${base.id}`, owner)).body.operations;
  assert.deepEqual(log, [legacy, aggregate, undo]);
  const projection = replayCollaboration(base, log);
  const checkpoint = {
    baseline: { id: "next", snapshot: serializeWorkbook(projection.workbook) },
    expectedRevision: 4,
    confirmedOperationIds: log.map(({ id }) => id),
  };
  const compact = await call(url, v2(snapshots), owner, "PUT", checkpoint);
  assert.equal(compact.status, 200);
  assert.equal(compact.body.minimumProtocolVersion, 2);
  assert.equal((await read()).version, 3);
  await original.close();
  const backup = await mkdtemp(join(tmpdir(), "sheetcraft-aggregate-backup-"));
  await cp(root, backup, { recursive: true });
  const restart = await service(t, backup, config);
  assert.deepEqual(await call(restart.url, snapshots, owner), unsupported);
  assert.deepEqual(await call(restart.url, v2(snapshots), owner), compact);
  const archive = (await call(restart.url, v2(history), writer)).body.records;
  assert.deepEqual(archive[0].candidates.find(({ id }) => id === aggregate.id).value, {
    kind: "formula",
    source: "=SUM(A1:A3)",
  });
});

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

test("preflights writes, restores and newly ready dependencies atomically before confirmation", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sheetcraft-preflight-"));
  const { url } = await service(t, root, configuration());
  const owner = "test-a-owner";
  const writer = "test-a-writer";
  const workbook = createWorkbook({ id: documentId, sheetId });
  const sheet = getActiveSheet(workbook);
  const cell = (row) => ({ row, column: 0 });
  sheet.mergedCells = [{ start: cell(0), end: cell(1) }];
  sheet.dataValidations = [
    {
      id: "status",
      type: "list",
      range: { start: cell(2), end: cell(2) },
      list: ["open"],
      allowBlank: false,
    },
  ];
  sheet.duplicateRules = [
    { id: "unique", kind: "reject", range: { start: cell(3), end: cell(4) } },
  ];
  setCellValue(sheet, cell(3), "same");
  setCellContent(sheet, cell(5), { kind: "formula", formula: { source: "=SEQUENCE(2)" } });
  const base = { id: "preflight", snapshot: serializeWorkbook(workbook) };
  assert.equal((await call(url, snapshots, owner, "PUT", create(base))).status, 200);
  const submit = (...batch) =>
    call(url, operations, writer, "POST", { baselineId: base.id, operations: batch });
  const log = async () => (await call(url, `${operations}?baselineId=${base.id}`, writer)).body;
  const first = edit(base, bob, "first");
  const restore = createCollaborationOperation(base, [first], bob, "restore", {
    kind: "restore-write",
    sheetId,
    address: cell(2),
    sourceOperationId: first.id,
  });
  for (const invalid of [
    edit(base, bob, "tail", [], 1),
    edit(base, bob, "invalid", [], 2),
    edit(base, bob, "same", [], 4),
    edit(base, bob, "spill", [], 6),
    restore,
  ]) {
    const response = await submit(first, invalid);
    assert.equal(response.status, 422);
    assert.equal(response.body.code, "invalid-operations");
    assert.deepEqual((await log()).operations, []);
  }
  const accepted = await submit(restore);
  assert.equal(accepted.status, 200);
  assert.equal((await submit(first)).status, 422);
  assert.deepEqual(await submit(restore), accepted);
  const independent = edit(base, bob, "open", [], 2);
  assert.equal((await submit(independent)).status, 200);
  assert.deepEqual((await log()).operations, [restore, independent]);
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

test("rejects an unknown intent before its predecessor arrives and accepts the valid edits afterward", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sheetcraft-unknown-intent-test-"));
  const { url } = await service(t, root, configuration());
  const owner = "test-a-owner";
  const base = baseline("start");
  assert.equal((await call(url, snapshots, owner, "PUT", create(base))).status, 200);
  const predecessor = edit(base, alice, "known-predecessor");
  const dependent = edit(base, alice, "known-dependent", [predecessor], 1);
  const unknown = { ...dependent, id: "future-intent", intent: { kind: "future-edit" } };
  assert.deepEqual(
    await call(url, operations, owner, "POST", { baselineId: base.id, operations: [unknown] }),
    { status: 422, body: { code: "invalid-operations" } },
  );
  const path = `${operations}?baselineId=${base.id}`;
  assert.deepEqual((await call(url, path, owner)).body.operations, []);
  for (const operation of [dependent, predecessor]) {
    const accepted = await call(url, operations, owner, "POST", {
      baselineId: base.id,
      operations: [operation],
    });
    assert.deepEqual(accepted.body.confirmedOperationIds, [operation.id]);
  }
  const log = (await call(url, path, owner)).body.operations;
  assert.deepEqual(
    log.map(({ id }) => id),
    [dependent.id, predecessor.id],
  );
  assert.deepEqual(replayCollaboration(base, log).pendingOperationIds, []);
});

test("converges deleted-anchor insertion in either delivery order and checkpoints the new row", async (t) => {
  const workbook = createWorkbook({ id: documentId, sheetId });
  setCellValue(getActiveSheet(workbook), address, "removed");
  setCellValue(getActiveSheet(workbook), { row: 1, column: 0 }, "survivor");
  const base = { id: "baseline-1", snapshot: serializeWorkbook(workbook) };
  const deletion = createCollaborationOperation(base, [], alice, "delete-anchor", {
    kind: "delete-rows",
    sheetId,
    index: 0,
    count: 1,
  });
  const insertion = createCollaborationOperation(base, [], bob, "insert-before-deleted", {
    kind: "insert-rows",
    sheetId,
    index: 0,
    count: 1,
  });
  const dependent = edit(base, bob, "inserted-value", [insertion]);
  let expectedSnapshot;
  for (const delivery of [
    [deletion, dependent, insertion],
    [dependent, insertion, deletion],
  ]) {
    const root = await mkdtemp(join(tmpdir(), "sheetcraft-deleted-anchor-"));
    const { url } = await service(t, root, configuration());
    const owner = "test-a-owner";
    assert.equal((await call(url, snapshots, owner, "PUT", create(base))).status, 200);
    const path = `${operations}?baselineId=${base.id}`;
    for (const operation of delivery) {
      const author = operation.actorId === alice.actorId ? owner : "test-a-writer";
      const accepted = await call(url, operations, author, "POST", {
        baselineId: base.id,
        operations: [operation, operation],
      });
      assert.deepEqual(accepted.body.confirmedOperationIds, [operation.id]);
      if (operation === dependent) {
        const state = (await call(url, snapshots, owner)).body;
        const partial = (await call(url, path, owner)).body.operations;
        const partialSnapshot = JSON.parse(
          JSON.stringify(serializeWorkbook(replayCollaboration(base, partial).workbook)),
        );
        assert.deepEqual(
          await call(url, snapshots, owner, "PUT", {
            baseline: { id: "early-checkpoint", snapshot: partialSnapshot },
            expectedRevision: state.revision,
            confirmedOperationIds: partial.map(({ id }) => id),
          }),
          { status: 409, body: { code: "checkpoint-incomplete" } },
        );
      }
    }
    const log = (await call(url, path, owner)).body.operations;
    const merged = replayCollaboration(base, log);
    assert.deepEqual(merged.pendingOperationIds, []);
    assert.deepEqual(merged.conflicts, []);
    const snapshot = JSON.parse(JSON.stringify(serializeWorkbook(merged.workbook)));
    assert.deepEqual(
      snapshot.sheets[0].cells.map(({ content }) => content.value),
      ["inserted-value", "survivor"],
    );
    if (expectedSnapshot) assert.deepEqual(snapshot, expectedSnapshot);
    else expectedSnapshot = snapshot;
    const state = (await call(url, snapshots, owner)).body;
    const checkpoint = { id: "baseline-2", snapshot };
    assert.equal(
      (
        await call(url, snapshots, owner, "PUT", {
          baseline: checkpoint,
          expectedRevision: state.revision,
          confirmedOperationIds: log.map(({ id }) => id),
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await call(url, operations, "test-a-writer", "POST", {
          baselineId: base.id,
          operations: [insertion],
        })
      ).body.code,
      "checkpoint-required",
    );
    const postCheckpoint = edit(checkpoint, bob, "still-inserted");
    assert.equal(
      (
        await call(url, operations, "test-a-writer", "POST", {
          baselineId: checkpoint.id,
          operations: [postCheckpoint],
        })
      ).status,
      200,
    );
    const next = (await call(url, `${operations}?after=3&baselineId=${checkpoint.id}`, owner)).body
      .operations;
    assert.equal(
      getActiveSheet(replayCollaboration(checkpoint, next).workbook).cells.get("0:0").content.value,
      "still-inserted",
    );
  }
});

test("runs self-hosted from an explicit config, restores a cold backup and protects a newer on-disk version", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sheetcraft-recovery-test-"));
  const original = join(root, "data");
  const backup = join(root, "backup");
  const restored = join(root, "restored");
  const configFile = join(root, "config.json");
  const config = configuration();
  await writeFile(configFile, JSON.stringify(config), { mode: 0o600 });
  const owner = "test-a-owner";
  const other = "test-b-owner";
  const base = baseline("private-first");
  const otherBase = baseline("private-second");
  const first = await cliService(t, configFile, original);
  assert.equal((await call(first.url, snapshots, owner, "PUT", create(base))).status, 200);
  assert.equal((await call(first.url, snapshots, other, "PUT", create(otherBase))).status, 200);
  const operation = edit(base, alice, "confirmed-before-backup");
  assert.equal(
    (
      await call(first.url, operations, owner, "POST", {
        baselineId: base.id,
        operations: [operation],
      })
    ).status,
    200,
  );
  const checkpointAtBackup = await call(first.url, snapshots, owner);
  const operationsAtBackup = await call(
    first.url,
    `${operations}?after=0&baselineId=${base.id}`,
    owner,
  );
  await first.close();
  await cp(original, backup, { recursive: true });

  const stateFile = join(
    original,
    Buffer.from("first").toString("base64url"),
    `${Buffer.from(documentId).toString("base64url")}.json`,
  );
  const state = JSON.parse(await readFile(stateFile, "utf8"));
  const future = JSON.stringify({ ...state, version: 99, futurePayload: { retain: true } });
  await writeFile(stateFile, future);
  const olderService = await cliService(t, configFile, original);
  assert.equal((await call(olderService.url, snapshots, owner)).body.code, "unsupported-version");
  assert.equal(
    (
      await call(olderService.url, operations, owner, "POST", {
        baselineId: base.id,
        operations: [operation],
      })
    ).body.code,
    "unsupported-version",
  );
  assert.equal(
    (await call(olderService.url, snapshots, owner, "PUT", create(base))).body.code,
    "unsupported-version",
  );
  assert.equal(await readFile(stateFile, "utf8"), future);
  assert.equal(stateValue((await call(olderService.url, snapshots, other)).body), "private-second");
  await olderService.close();

  await cp(backup, restored, { recursive: true });
  const recovery = await cliService(t, configFile, restored);
  assert.deepEqual(await call(recovery.url, snapshots, owner), checkpointAtBackup);
  assert.deepEqual(
    await call(recovery.url, `${operations}?after=0&baselineId=${base.id}`, owner),
    operationsAtBackup,
  );
  assert.equal(stateValue((await call(recovery.url, snapshots, other)).body), "private-second");

  config.identities[2].token = owner;
  await writeFile(configFile, JSON.stringify(config), { mode: 0o600 });
  assert.deepEqual(await call(recovery.url, snapshots, owner), {
    status: 500,
    body: { code: "invalid-config" },
  });
});

test("shares temporary coordinates only inside the current tenant and never journals them", async (t) => {
  const config = configuration();
  const root = await mkdtemp(join(tmpdir(), "sheetcraft-presence-test-"));
  let clock = 1000;
  const { url } = await service(t, root, config, { now: () => clock });
  const owner = "test-a-owner";
  const writer = "test-a-writer";
  const other = "test-b-owner";
  const base = baseline("private-first");
  const path = `documents/${documentId}/presence`;
  await call(url, snapshots, owner, "PUT", create(base));
  await call(url, snapshots, other, "PUT", create(baseline("private-second")));
  const position = {
    baselineId: base.id,
    replicaId: alice.replicaId,
    selection: { sheetId, row: 1, column: 2, content: "never transmit" },
  };
  const first = await call(url, path, owner, "PUT", position);
  assert.deepEqual(first.body.positions, [
    {
      actorId: alice.actorId,
      replicaId: alice.replicaId,
      selection: { sheetId, row: 1, column: 2 },
    },
  ]);
  const otherPosition = { ...position, replicaId: bob.replicaId };
  assert.deepEqual(
    (await call(url, path, writer, "PUT", otherPosition)).body.positions.map(
      ({ actorId }) => actorId,
    ),
    ["alice", "bob"],
  );
  assert.deepEqual(
    (await call(url, path, other, "PUT", position)).body.positions.map(({ actorId }) => actorId),
    ["alice"],
  );
  assert.deepEqual(
    (await call(url, `${operations}?baselineId=${base.id}`, owner)).body.operations,
    [],
  );
  assert.equal((await call(url, snapshots, writer)).body.role, "writer");
  config.documents.first[documentId].bob = "reader";
  assert.equal((await call(url, snapshots, writer)).body.role, "reader");
  clock += 13000;
  assert.deepEqual(
    (await call(url, path, writer, "PUT", otherPosition)).body.positions.map(
      ({ actorId }) => actorId,
    ),
    ["bob"],
  );
  delete config.documents.first[documentId].bob;
  assert.deepEqual(
    (await call(url, path, owner, "PUT", position)).body.positions.map(({ actorId }) => actorId),
    ["alice"],
  );
  assert.equal((await call(url, path, writer, "PUT", otherPosition)).status, 403);
});
