import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  createCollaborationOperation,
  replayCollaboration,
} from "../../packages/core/dist/collaboration/index.js";
import {
  createBatchSetCellContentsCommand,
  tryApplyWorkbookCommand,
} from "../../packages/core/dist/commands/index.js";
import { CURRENT_SNAPSHOT_VERSION } from "../../packages/core/dist/serialization.js";
import {
  AUTOMATION_REPLICA_ID,
  AUTOMATION_VERSION,
  MAX_PLANS,
  parsePlan,
  readPlainNumberCells,
} from "./automation-plan.mjs";
import { runInNumberScriptWorker } from "./number-script-worker.mjs";
import {
  ARCHIVED_STORAGE_VERSION,
  assertArchivedDocumentSize,
  readConflictHistory,
} from "./conflict-history.mjs";

const MAX_RESULTS = 4096;
const MAX_OPERATIONS = 256;
const MAX_SNAPSHOT_CELLS = 10_000;
const slot = ({ actorId, scheduledAt }) => JSON.stringify([actorId, scheduledAt]);

function configuredPlans(config) {
  const options = config.backgroundAutomation;
  if (!options || options.mode === "local") return { status: "disabled" };
  if (options.version !== AUTOMATION_VERSION) return { status: "unsupported-version" };
  if (
    options.mode !== "background" ||
    !Array.isArray(options.jobs) ||
    options.jobs.length > MAX_PLANS
  )
    return { status: "invalid-config" };
  const plans = options.jobs.map(parsePlan);
  return { status: "ready", plans };
}

function sameRun(plan, other) {
  return (
    plan.tenantId === other.tenantId &&
    plan.documentId === other.documentId &&
    plan.actorId === other.actorId &&
    plan.scheduledAt === other.scheduledAt
  );
}

function readGrant(config, plan, roleFor) {
  const { status, plans } = configuredPlans(config);
  if (status !== "ready") return { status };
  const matching = plans.filter((other) => other && sameRun(plan, other));
  if (matching.length !== 1 || !isDeepStrictEqual(matching[0], plan))
    return { status: "authorization-changed" };
  const role = roleFor(config, plan, plan.documentId);
  const identities = config.identities ?? [];
  if (
    !["writer", "owner"].includes(role) ||
    !identities.some(
      (identity) =>
        identity?.tenantId === plan.tenantId &&
        identity.actorId === plan.actorId &&
        typeof identity.token === "string" &&
        /^\S+$/u.test(identity.token) &&
        identities.filter((other) => other?.token === identity.token).length === 1,
    )
  )
    return { status: "forbidden" };
  return { status: "ready", role };
}

function checkRevision(state, plan, stateVersions) {
  if (!state) return { status: "document-missing" };
  if (
    !stateVersions.includes(state.version) ||
    plan.snapshotVersion !== CURRENT_SNAPSHOT_VERSION ||
    state.baseline?.snapshot?.version !== plan.snapshotVersion ||
    (state.automation !== undefined && state.automation?.version !== AUTOMATION_VERSION)
  )
    return { status: "unsupported-version" };
  if (state.version === ARCHIVED_STORAGE_VERSION) readConflictHistory(state);
  const results = state.automation ? state.automation.results : {};
  if (!results || typeof results !== "object" || Array.isArray(results))
    return { status: "unavailable" };
  if (Object.hasOwn(results, slot(plan))) {
    const receipt = results[slot(plan)];
    if (
      !Number.isSafeInteger(receipt?.revision) ||
      !Array.isArray(receipt.operationIds) ||
      receipt.operationIds.some((id) => typeof id !== "string")
    )
      return { status: "unavailable" };
    return { status: "duplicate", receipt };
  }
  if (state.baseline.id !== plan.baselineId || state.revision !== plan.revision)
    return { status: "document-changed" };
  if (
    Object.keys(results).length >= MAX_RESULTS ||
    state.entries.length > MAX_OPERATIONS ||
    state.baseline.snapshot.sheets.reduce((count, sheet) => count + sheet.cells.length, 0) >
      MAX_SNAPSHOT_CELLS
  )
    return { status: "limit" };
  return { status: "ready", results };
}

function makeOperations(plan, state, workbook, previous, cells, values) {
  const changes = cells.flatMap(({ address, value }, index) =>
    value === values[index]
      ? []
      : [
          {
            sheetId: plan.sheetId,
            address,
            content: { kind: "literal", value: values[index] },
          },
        ],
  );
  if (!changes.length) return [];
  const command = createBatchSetCellContentsCommand(changes);
  const checked = tryApplyWorkbookCommand(workbook, command);
  if (!checked.ok || !checked.changed) return undefined;
  const author = { actorId: plan.actorId, replicaId: AUTOMATION_REPLICA_ID };
  return changes.map(({ sheetId, address, content }) =>
    createCollaborationOperation(state.baseline, previous, author, randomUUID(), {
      kind: "write-cell",
      sheetId,
      address,
      value: content.value,
    }),
  );
}

export function createAutomationRunner({
  readConfig,
  storage,
  now,
  stateVersions,
  roleFor,
  submit,
  execute = runInNumberScriptWorker,
}) {
  let running = false;

  async function runPlan(plan) {
    const grant = readGrant(await readConfig(), plan, roleFor);
    if (grant.status !== "ready") return grant;
    const { tenantId, documentId, actorId } = plan;
    const state = await storage.read(tenantId, documentId);
    const version = checkRevision(state, plan, stateVersions);
    if (version.status !== "ready") return version;
    const readPermission = readGrant(await readConfig(), plan, roleFor);
    if (readPermission.status !== "ready") return readPermission;
    if (readPermission.role !== grant.role) return { status: "authorization-changed" };
    const previous = state.entries.map(({ operation }) => operation);
    const projection = replayCollaboration(state.baseline, previous);
    if (projection.pendingOperationIds.length || projection.conflicts.length)
      return { status: "unresolved-collaboration" };
    const cells = readPlainNumberCells(projection.workbook, plan);
    if (!cells) return { status: "unsupported-selection" };
    const outcome = await execute({
      source: plan.source,
      language: plan.language,
      values: cells.map(({ value }) => value),
    });
    if (outcome?.status === "script-error" || outcome?.status === "timeout")
      return { status: outcome.status };
    if (outcome?.status !== "ok") return { status: "worker-error" };
    if (
      !Array.isArray(outcome.values) ||
      outcome.values.length !== cells.length ||
      Array.from(outcome.values).some((value) => !Number.isFinite(value))
    )
      return { status: "worker-error" };
    const operations = makeOperations(
      plan,
      state,
      projection.workbook,
      previous,
      cells,
      outcome.values,
    );
    if (!operations) return { status: "command-rejected" };

    return storage.update(tenantId, documentId, async (current) => {
      const revision = checkRevision(current, plan, stateVersions);
      const next =
        revision.status === "ready" && operations.length
          ? submit(current, { baselineId: plan.baselineId, operations }, documentId, actorId).state
          : current;
      const currentGrant = readGrant(await readConfig(), plan, roleFor);
      if (currentGrant.status !== "ready") return { response: currentGrant };
      if (currentGrant.role !== grant.role)
        return { response: { status: "authorization-changed" } };
      if (revision.status !== "ready") return { response: revision };
      const receipt = {
        operationIds: operations.map(({ id }) => id),
        revision: next.revision,
      };
      const updated = {
        ...next,
        automation: {
          version: AUTOMATION_VERSION,
          results: { ...revision.results, [slot(plan)]: receipt },
        },
      };
      assertArchivedDocumentSize(updated);
      return {
        state: updated,
        response: { status: "committed", receipt },
      };
    });
  }

  return async function runAutomationDue() {
    if (running) return { status: "busy" };
    running = true;
    try {
      const config = configuredPlans(await readConfig());
      if (config.status !== "ready") return config;
      const results = [];
      const cutoff = now();
      const plans = config.plans.filter(Boolean).sort((a, b) => a.scheduledAt - b.scheduledAt);
      for (const plan of plans) {
        if (plan.scheduledAt > cutoff) break;
        const { tenantId, documentId, actorId, scheduledAt } = plan;
        let outcome;
        try {
          outcome = await runPlan(plan);
        } catch {
          outcome = { status: "unavailable" };
        }
        results.push({ tenantId, documentId, actorId, scheduledAt, ...outcome });
      }
      return { status: "ready", results, invalidPlans: config.plans.length - plans.length };
    } catch {
      return { status: "unavailable" };
    } finally {
      running = false;
    }
  };
}
