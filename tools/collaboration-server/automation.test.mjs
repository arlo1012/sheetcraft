import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import {
  createCollaborationOperation,
  replayCollaboration,
} from "../../packages/core/dist/collaboration/index.js";
import { runNumberScript } from "../../packages/core/dist/automation/number-script.js";
import {
  CURRENT_SNAPSHOT_VERSION,
  serializeWorkbook,
} from "../../packages/core/dist/serialization.js";
import {
  createWorkbook,
  getActiveSheet,
  getCellValue,
  setCellValue,
} from "../../packages/core/dist/workbook.js";
import { AUTOMATION_REPLICA_ID } from "./automation-plan.mjs";
import { runInNumberScriptWorker } from "./number-script-worker.mjs";
import { createCollaborationServer } from "./server.mjs";
import { createFileStorage } from "./storage.mjs";

const scheduledAt = 2_000_000;
const documentId = "workbook";
const sheetId = "numbers";
const tenantId = "first";
const range = { start: { row: 0, column: 0 }, end: { row: 0, column: 1 } };
const source = "selection.map((value: number, index: number): number => value * 2 + index)";
const plan = {
  tenantId,
  documentId,
  actorId: "alice",
  scheduledAt,
  permissionVersion: 1,
  baselineId: "baseline-1",
  revision: 1,
  snapshotVersion: CURRENT_SNAPSHOT_VERSION,
  sheetId,
  range,
  source,
  language: "typescript",
};
const tokenFor = (tenant, actor) => `${tenant}-${actor}`;
const wire = (workbook) => JSON.parse(JSON.stringify(serializeWorkbook(workbook)));

async function fixture(t, options = {}) {
  const config = {
    identities: ["first", "second"].flatMap((tenantId) =>
      ["alice", "bob"].map((actorId) => ({
        tenantId,
        actorId,
        token: tokenFor(tenantId, actorId),
      })),
    ),
    documents: Object.fromEntries(
      ["first", "second"].map((tenant) => [
        tenant,
        { workbook: { alice: "owner", bob: "writer" } },
      ]),
    ),
    backgroundAutomation: { mode: "local", version: 1, jobs: [structuredClone(plan)] },
  };
  const root = await mkdtemp(join(tmpdir(), "sheetcraft-automation-"));
  const storage = createFileStorage(root);
  let time = scheduledAt;
  const open = async (serverOptions = options) => {
    const server = createCollaborationServer({
      readConfig: async () => config,
      storage,
      now: () => time,
      ...serverOptions,
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = `http://127.0.0.1:${server.address().port}`;
    const close = async () => {
      if (server.listening) await new Promise((resolve) => server.close(resolve));
    };
    t.after(close);
    async function call(path, { tenant = tenantId, actor = "alice", method = "GET", body } = {}) {
      const response = await fetch(`${origin}/v1/documents/${documentId}/${path}`, {
        method,
        headers: {
          authorization: `Bearer ${tokenFor(tenant, actor)}`,
          "content-type": "application/json",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    }
    async function seed(tenant = tenantId, configureSheet = () => {}) {
      const workbook = createWorkbook({ id: documentId, sheetId });
      const sheet = getActiveSheet(workbook);
      setCellValue(sheet, range.start, 2.5);
      setCellValue(sheet, range.end, -3);
      configureSheet(sheet);
      const baseline = { id: plan.baselineId, snapshot: wire(workbook) };
      assert.equal(
        (
          await call("snapshot", {
            tenant,
            method: "PUT",
            body: {
              expectedRevision: null,
              baseline,
              confirmedOperationIds: [],
            },
          })
        ).status,
        200,
      );
      return baseline;
    }
    return { close, call, seed, tick: server.runAutomationDue };
  };
  const service = await open();
  return {
    config,
    storage,
    open,
    service,
    clock: (value) => {
      time = value;
    },
  };
}

const enable = (config) => {
  config.backgroundAutomation.mode = "background";
};
const operationPath = (baseline = plan.baselineId) => `operations?after=0&baselineId=${baseline}`;
const statuses = ({ results }) => results.map(({ status }) => status);

test("runs due work without a client, deduplicates after restart and checkpoint, and lets offline replicas catch up", async (t) => {
  const { config, service, open, clock } = await fixture(t);
  const baseline = await service.seed();
  const offline = createCollaborationOperation(
    baseline,
    [],
    { actorId: "bob", replicaId: "offline-bob" },
    "bob-offline",
    {
      kind: "write-cell",
      sheetId,
      address: { row: 1, column: 0 },
      value: 42,
    },
  );
  assert.deepEqual(await service.tick(), { status: "disabled" });
  enable(config);
  clock(scheduledAt - 1);
  assert.deepEqual(statuses(await service.tick()), []);
  clock(scheduledAt);
  const completed = await service.tick();
  assert.deepEqual(statuses(completed), ["committed"]);
  assert.equal(completed.results[0].receipt.revision, 2);
  await service.close();
  const restarted = await open();
  assert.deepEqual(statuses(await restarted.tick()), ["duplicate"]);
  const background = (await restarted.call(operationPath(), { actor: "bob" })).body.operations;
  assert.equal(background.length, 2);
  assert.ok(
    background.every(
      ({ replicaId, actorId }) => replicaId === AUTOMATION_REPLICA_ID && actorId === "alice",
    ),
  );
  assert.equal(
    (
      await restarted.call("operations", {
        method: "POST",
        body: {
          baselineId: baseline.id,
          operations: [{ ...background[0], id: "forged" }],
        },
      })
    ).body.code,
    "reserved-replica",
  );
  assert.equal(
    (
      await restarted.call("operations", {
        actor: "bob",
        method: "POST",
        body: {
          baselineId: baseline.id,
          operations: [offline],
        },
      })
    ).status,
    200,
  );
  const operations = (await restarted.call(operationPath(), { actor: "bob" })).body.operations;
  const projection = replayCollaboration(baseline, operations);
  const sheet = getActiveSheet(projection.workbook);
  assert.deepEqual(projection.conflicts, []);
  assert.deepEqual(
    [getCellValue(sheet, range.start), getCellValue(sheet, range.end)],
    runNumberScript(plan.source, plan.language, [2.5, -3]),
  );
  assert.equal(getCellValue(sheet, { row: 1, column: 0 }), 42);

  const checkpoint = await restarted.call("snapshot", {
    method: "PUT",
    body: {
      expectedRevision: 3,
      baseline: { id: "baseline-2", snapshot: wire(projection.workbook) },
      confirmedOperationIds: operations.map(({ id }) => id),
    },
  });
  assert.equal(checkpoint.status, 200);
  const retried = await restarted.tick();
  assert.deepEqual(statuses(retried), ["duplicate"]);
  assert.deepEqual(retried.results[0].receipt, completed.results[0].receipt);
  assert.equal((await restarted.call("snapshot")).body.revision, 4);
});

test("retries failed storage writes and a lost acknowledgement without applying twice", async (t) => {
  const { config, storage, service, open } = await fixture(t);
  await service.seed();
  await service.close();
  enable(config);
  let failure = "before-write";
  const unreliable = {
    read: storage.read,
    async update(tenantId, documentId, change) {
      const result = await storage.update(tenantId, documentId, async (current) => {
        const update = await change(current);
        if (update.response.status === "committed" && failure === "before-write")
          throw Error("test storage failure");
        return update;
      });
      if (result.status === "committed" && failure === "after-write")
        throw Error("test response loss");
      return result;
    },
  };
  const reopened = await open({ storage: unreliable });
  assert.deepEqual(statuses(await reopened.tick()), ["unavailable"]);
  assert.deepEqual((await reopened.call(operationPath())).body.operations, []);
  failure = "after-write";
  assert.deepEqual(statuses(await reopened.tick()), ["unavailable"]);
  assert.deepEqual(statuses(await reopened.tick()), ["duplicate"]);
  assert.equal((await reopened.call(operationPath())).body.operations.length, 2);
  assert.equal((await reopened.call("snapshot")).body.revision, 2);
});

test("terminates an overdue worker and isolates the next tenant's run", async (t) => {
  let worker;
  let invocations = 0;
  const unresponsive = new URL(
    "data:text/javascript," +
      encodeURIComponent(`
    import { parentPort } from "node:worker_threads";
    parentPort.on("message", () => {});
  `),
  );
  class StalledWorker extends Worker {
    constructor(_entry, options) {
      super(unresponsive, options);
      worker = this;
    }
  }
  const { config, service } = await fixture(t, {
    executeAutomationScript: (payload) => {
      invocations += 1;
      return invocations === 1
        ? runInNumberScriptWorker(payload, { timeoutMs: 50, WorkerClass: StalledWorker })
        : runInNumberScriptWorker(payload);
    },
  });
  await service.seed();
  await service.seed("second");
  enable(config);
  config.backgroundAutomation.jobs.push({ ...structuredClone(plan), tenantId: "second" });
  assert.deepEqual(statuses(await service.tick()), ["timeout", "committed"]);
  assert.equal(worker.threadId, -1);
  assert.deepEqual((await service.call(operationPath())).body.operations, []);
  assert.equal(
    (await service.call(operationPath(), { tenant: "second" })).body.operations.length,
    2,
  );
  assert.deepEqual(statuses(await service.tick()), ["committed", "duplicate"]);
});

for (const [label, expected, revise] of [
  [
    "revocation",
    "forbidden",
    ({ config }) => {
      config.documents.first.workbook.alice = "reader";
    },
  ],
  [
    "permission version",
    "authorization-changed",
    ({ config }) => {
      config.backgroundAutomation.jobs[0].permissionVersion += 1;
    },
  ],
  [
    "local mode",
    "disabled",
    ({ config }) => {
      config.backgroundAutomation.mode = "local";
    },
  ],
  [
    "future runner version",
    "unsupported-version",
    ({ config }) => {
      config.backgroundAutomation.version += 1;
    },
  ],
  [
    "document revision",
    "document-changed",
    async ({ service, baseline }) => {
      const edit = createCollaborationOperation(
        baseline,
        [],
        { actorId: "bob", replicaId: "test-bob" },
        "bob-live",
        {
          kind: "write-cell",
          sheetId,
          address: range.start,
          value: 12,
        },
      );
      assert.equal(
        (
          await service.call("operations", {
            actor: "bob",
            method: "POST",
            body: {
              baselineId: baseline.id,
              operations: [edit],
            },
          })
        ).status,
        200,
      );
    },
  ],
]) {
  test(`rechecks ${label} immediately before committing a completed worker`, async (t) => {
    const started = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const f = await fixture(t, {
      executeAutomationScript: async (payload) => {
        started.resolve();
        await resume.promise;
        return runInNumberScriptWorker(payload);
      },
    });
    const baseline = await f.service.seed();
    enable(f.config);
    const inflight = f.service.tick();
    await started.promise;
    try {
      assert.deepEqual(await f.service.tick(), { status: "busy" });
      await revise({ ...f, baseline });
    } finally {
      resume.resolve();
    }
    assert.deepEqual(statuses(await inflight), [expected]);
    const operations = (await f.service.call(operationPath(), { actor: "bob" })).body.operations;
    assert.ok(operations.every(({ replicaId }) => replicaId !== AUTOMATION_REPLICA_ID));
  });
}

test("refuses stale, duplicate and unsupported plan scopes before evaluating numbers", async (t) => {
  const { service, config } = await fixture(t, {
    executeAutomationScript: () => assert.fail("unexpected script read"),
  });
  await service.seed(tenantId, (sheet) => {
    sheet.properties.protected = true;
  });
  enable(config);
  assert.deepEqual(statuses(await service.tick()), ["unsupported-selection"]);
  config.backgroundAutomation.jobs[0].snapshotVersion += 1;
  assert.deepEqual(statuses(await service.tick()), ["unsupported-version"]);
  config.backgroundAutomation.jobs[0] = { ...structuredClone(plan), revision: 2 };
  assert.deepEqual(statuses(await service.tick()), ["document-changed"]);
  config.backgroundAutomation.jobs = [structuredClone(plan), structuredClone(plan)];
  assert.deepEqual(statuses(await service.tick()), [
    "authorization-changed",
    "authorization-changed",
  ]);
  config.backgroundAutomation.jobs = [
    { ...structuredClone(plan), range: { start: range.start, end: { row: 32, column: 0 } } },
  ];
  assert.equal((await service.tick()).invalidPlans, 1);
  assert.deepEqual((await service.call(operationPath())).body.operations, []);
});

test("records identity transforms once and exposes no write after an invalid numeric result", async (t) => {
  const { service, config } = await fixture(t);
  await service.seed();
  enable(config);
  const [current] = config.backgroundAutomation.jobs;
  current.language = "javascript";
  current.source = "selection.map((value) => value / 0)";
  assert.deepEqual(statuses(await service.tick()), ["script-error"]);
  assert.equal((await service.call("snapshot")).body.revision, 1);
  current.source = "selection.map((value) => value)";
  current.permissionVersion += 1;
  const result = await service.tick();
  assert.deepEqual(statuses(result), ["committed"]);
  assert.deepEqual(result.results[0].receipt, { operationIds: [], revision: 1 });
  current.source = "selection.map((value) => value + 1)";
  current.permissionVersion += 1;
  assert.deepEqual(statuses(await service.tick()), ["duplicate"]);
  assert.deepEqual((await service.call(operationPath())).body.operations, []);
});

test("preserves an unrecognized stored automation ledger and pauses an ambiguous actor", async (t) => {
  const { service, config, storage } = await fixture(t, {
    executeAutomationScript: () => assert.fail("unexpected script read"),
  });
  await service.seed();
  enable(config);
  config.identities[1].token = config.identities[0].token;
  assert.deepEqual(statuses(await service.tick()), ["forbidden"]);
  config.identities[1].token = tokenFor("first", "bob");
  const newer = await storage.update(tenantId, documentId, (current) => {
    const state = { ...current, automation: { version: 99, data: ["future-receipt"] } };
    return { state, response: state };
  });
  assert.deepEqual(statuses(await service.tick()), ["unsupported-version"]);
  assert.deepEqual(await storage.read(tenantId, documentId), newer);
});
