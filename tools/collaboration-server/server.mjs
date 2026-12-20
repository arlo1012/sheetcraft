import { timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  COLLABORATION_PROTOCOL_VERSION,
  isCollaborationProtocolVersion,
  preflightCollaborationOperations,
  replayCollaboration,
} from "../../packages/core/dist/collaboration/index.js";
import {
  CURRENT_SNAPSHOT_VERSION,
  serializeWorkbook,
} from "../../packages/core/dist/serialization.js";
import { AUTOMATION_REPLICA_ID } from "./automation-plan.mjs";
import { createAutomationRunner } from "./automation.mjs";
import {
  ARCHIVED_STORAGE_VERSION,
  AGGREGATE_STORAGE_VERSION,
  HISTORY_LIMITS,
  ConflictHistoryError,
  assertArchivedDocumentSize,
  extendConflictHistory,
  readConflictHistory,
} from "./conflict-history.mjs";
import { createFileStorage } from "./storage.mjs";

const VERSION = 1;
const STORAGE_VERSIONS = [VERSION, ARCHIVED_STORAGE_VERSION, AGGREGATE_STORAGE_VERSION];
const MAX_BATCH = 256;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;

class RequestError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function reject(status, code) {
  throw new RequestError(status, code);
}

function auth(request, identities) {
  const header = request.headers.authorization;
  const match = typeof header === "string" && /^Bearer ([^\s]+)$/.exec(header);
  if (!match) reject(401, "unauthenticated");
  const supplied = Buffer.from(match[1]);
  let principal;
  for (const identity of identities) {
    const expected = Buffer.from(identity.token);
    if (supplied.length === expected.length && timingSafeEqual(supplied, expected)) {
      if (principal) reject(500, "invalid-config");
      principal = identity;
    }
  }
  if (!principal) reject(401, "unauthenticated");
  return principal;
}

function roleFor(config, principal, documentId) {
  const documents = config.documents ?? {};
  const tenant = Object.hasOwn(documents, principal.tenantId)
    ? documents[principal.tenantId]
    : undefined;
  const roles = tenant && Object.hasOwn(tenant, documentId) ? tenant[documentId] : undefined;
  return roles && Object.hasOwn(roles, principal.actorId) ? roles[principal.actorId] : undefined;
}

function access(config, principal, documentId, method, resource) {
  const role = roleFor(config, principal, documentId);
  if (
    (method === "GET" || (method === "PUT" && resource === "presence")) &&
    ["reader", "writer", "owner"].includes(role)
  )
    return role;
  if (method === "POST" && resource === "operations" && ["writer", "owner"].includes(role))
    return role;
  if (method === "PUT" && resource === "snapshot" && role === "owner") return role;
  reject(403, "forbidden");
}

async function bodyOf(request, limit) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] ?? ""))
    reject(415, "expected-json");
  const declared = Number(request.headers["content-length"]);
  if (declared > limit) reject(413, "body-too-large");
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) reject(413, "body-too-large");
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body)) reject(400, "invalid-request");
    return body;
  } catch {
    reject(400, "invalid-request");
  }
}

function project(baseline, operations, additions) {
  try {
    return additions?.length
      ? preflightCollaborationOperations(baseline, operations, additions)
      : replayCollaboration(baseline, operations);
  } catch {
    reject(422, "invalid-operations");
  }
}

function wireSnapshot(workbook) {
  return JSON.parse(JSON.stringify(serializeWorkbook(workbook)));
}

function asBaseline(baseline, documentId) {
  if (!baseline || !ID.test(baseline.id ?? "") || baseline.snapshot?.id !== documentId)
    reject(400, "invalid-baseline");
  if (baseline.snapshot.version !== CURRENT_SNAPSHOT_VERSION) reject(409, "unsupported-version");
  return { id: baseline.id, snapshot: wireSnapshot(project(baseline, []).workbook) };
}

function hasKnownState(state, protocolVersion = COLLABORATION_PROTOCOL_VERSION) {
  if (!state) reject(404, "document-missing");
  if (
    !STORAGE_VERSIONS.includes(state.version) ||
    (state.version === AGGREGATE_STORAGE_VERSION && protocolVersion < 2)
  )
    reject(409, "unsupported-version");
  if (
    (state.version === ARCHIVED_STORAGE_VERSION ||
      (state.version === AGGREGATE_STORAGE_VERSION && state.conflictHistory !== undefined)) &&
    state.conflictHistory?.version !== 1
  )
    reject(409, "unsupported-version");
  if (state.version === VERSION && state.conflictHistory !== undefined)
    reject(409, "invalid-conflict-history");
  return state;
}

function snapshotOf(state, actorId, role) {
  return {
    baseline: state.baseline,
    checkpointCursor: state.checkpointCursor,
    revision: state.revision,
    actorId,
    role,
    ...(state.version === AGGREGATE_STORAGE_VERSION && { minimumProtocolVersion: 2 }),
    ...(state.previousCheckpoint ? { previousCheckpoint: state.previousCheckpoint } : {}),
  };
}

function checkpoint(current, body, documentId, actorId, historyLimits) {
  const baseline = asBaseline(body.baseline, documentId);
  if (!current) {
    if (
      body.expectedRevision !== null ||
      !Array.isArray(body.confirmedOperationIds) ||
      body.confirmedOperationIds.length
    )
      reject(409, "revision-conflict");
    const state = {
      version: VERSION,
      baseline,
      revision: 1,
      checkpointCursor: 0,
      cursor: 0,
      entries: [],
    };
    return { state, response: snapshotOf(state, actorId, "owner") };
  }
  hasKnownState(current);
  if (current.baseline.id === baseline.id && isDeepStrictEqual(current.baseline, baseline)) {
    return { response: snapshotOf(current, actorId, "owner") };
  }
  if (body.expectedRevision !== current.revision || baseline.id === current.baseline.id)
    reject(409, "revision-conflict");
  if (!Array.isArray(body.confirmedOperationIds)) reject(400, "invalid-request");
  const covered = new Set(body.confirmedOperationIds);
  const operations = current.entries.map(({ operation }) => operation);
  if (covered.size !== operations.length || !operations.every(({ id }) => covered.has(id)))
    reject(409, "checkpoint-incomplete");
  const projection = project(current.baseline, operations);
  if (
    projection.pendingOperationIds.length ||
    projection.conflicts.length ||
    !isDeepStrictEqual(baseline.snapshot, wireSnapshot(projection.workbook))
  )
    reject(409, "checkpoint-incomplete");
  const history = extendConflictHistory(current, projection, historyLimits);
  const state = {
    ...current,
    ...(history && {
      version: Math.max(current.version, ARCHIVED_STORAGE_VERSION),
      conflictHistory: history,
    }),
    baseline,
    revision: current.revision + 1,
    checkpointCursor: current.cursor,
    previousCheckpoint: {
      baselineId: current.baseline.id,
      confirmedOperationIds: [...covered].sort(),
    },
    entries: [],
  };
  assertArchivedDocumentSize(state);
  return { state, response: snapshotOf(state, actorId, "owner") };
}

function submit(
  current,
  body,
  documentId,
  actorId,
  { background = false, protocolVersion = COLLABORATION_PROTOCOL_VERSION } = {},
) {
  hasKnownState(current);
  if (body.baselineId !== current.baseline.id) reject(409, "checkpoint-required");
  if (
    !Array.isArray(body.operations) ||
    !body.operations.length ||
    body.operations.length > MAX_BATCH
  )
    reject(400, "invalid-operations");
  const known = new Map(current.entries.map(({ operation }) => [operation.id, operation]));
  const additions = [];
  const confirmed = new Set();
  for (const operation of body.operations) {
    if (!operation || typeof operation !== "object" || Array.isArray(operation))
      reject(400, "invalid-operations");
    if (
      !isCollaborationProtocolVersion(operation.protocolVersion) ||
      operation.protocolVersion > protocolVersion
    )
      reject(409, "unsupported-version");
    if (operation.actorId !== actorId) reject(403, "actor-mismatch");
    if (!background && operation.replicaId === AUTOMATION_REPLICA_ID)
      reject(403, "reserved-replica");
    if (operation.documentId !== documentId || operation.baselineId !== current.baseline.id)
      reject(409, "checkpoint-required");
    const previous = known.get(operation.id);
    if (previous && !isDeepStrictEqual(previous, operation)) reject(409, "operation-id-conflict");
    if (!previous) {
      known.set(operation.id, operation);
      additions.push(operation);
    }
    confirmed.add(operation.id);
  }
  project(
    current.baseline,
    current.entries.map(({ operation }) => operation),
    additions,
  );
  const entries = additions.map((operation, index) => ({
    cursor: current.cursor + index + 1,
    operation,
  }));
  const state = additions.length
    ? {
        ...current,
        ...(additions.some((operation) => operation.protocolVersion === 2) && {
          version: AGGREGATE_STORAGE_VERSION,
        }),
        revision: current.revision + 1,
        cursor: current.cursor + additions.length,
        entries: [...current.entries, ...entries],
      }
    : current;
  if (additions.length && current.conflictHistory !== undefined) {
    readConflictHistory(current);
    assertArchivedDocumentSize(state);
  }
  return {
    state,
    response: {
      baselineId: state.baseline.id,
      revision: state.revision,
      confirmedOperationIds: [...confirmed],
    },
  };
}

function pull(current, url, role) {
  hasKnownState(current);
  const afterText = url.searchParams.get("after") ?? "0";
  const after = Number(afterText);
  if (!/^\d+$/.test(afterText) || !Number.isSafeInteger(after)) reject(400, "invalid-cursor");
  if (
    url.searchParams.get("baselineId") !== current.baseline.id ||
    after < current.checkpointCursor
  )
    reject(409, "checkpoint-required");
  if (after > current.cursor) reject(409, "invalid-cursor");
  const offset = after - current.checkpointCursor;
  const entries = current.entries.slice(offset, offset + MAX_BATCH);
  const nextCursor = entries.at(-1)?.cursor ?? after;
  return {
    baselineId: current.baseline.id,
    role,
    operations: entries.map(({ operation }) => operation),
    nextCursor,
    hasMore: nextCursor < current.cursor,
  };
}

function send(response, status, body, corsOrigin) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...(corsOrigin ? { "access-control-allow-origin": corsOrigin, vary: "Origin" } : {}),
  });
  response.end(JSON.stringify(body));
}

export function createCollaborationServer({
  readConfig,
  storage,
  maxBodyBytes = 8 * 1024 * 1024,
  now = Date.now,
  executeAutomationScript,
  historyLimits = HISTORY_LIMITS,
}) {
  const limits = {};
  for (const [name, maximum] of Object.entries(HISTORY_LIMITS)) {
    const limit = historyLimits[name];
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximum)
      throw new RangeError("Invalid collaboration conflict history limit.");
    limits[name] = limit;
  }
  const presence = new Map();

  function updatePresence(config, principal, documentId, state, body) {
    hasKnownState(state);
    if (body.baselineId !== state.baseline.id) reject(409, "checkpoint-required");
    const { replicaId, selection } = body;
    if (
      typeof replicaId !== "string" ||
      !ID.test(replicaId) ||
      !selection ||
      !state.baseline.snapshot.sheets.some(({ id }) => id === selection.sheetId) ||
      !Number.isInteger(selection.row) ||
      selection.row < 0 ||
      selection.row >= 1048576 ||
      !Number.isInteger(selection.column) ||
      selection.column < 0 ||
      selection.column >= 16384
    ) {
      reject(400, "invalid-presence");
    }
    const { tenantId, actorId } = principal;
    const time = now();
    for (const [key, entry] of presence) if (entry.expiresAt <= time) presence.delete(key);
    const key = JSON.stringify([tenantId, documentId, state.baseline.id, actorId, replicaId]);
    if (presence.size >= 4096 && !presence.has(key)) reject(429, "presence-limit");
    presence.set(key, {
      tenantId,
      documentId,
      baselineId: state.baseline.id,
      expiresAt: time + 12000,
      actorId,
      replicaId,
      selection: { sheetId: selection.sheetId, row: selection.row, column: selection.column },
    });
    return {
      role: roleFor(config, principal, documentId),
      positions: [...presence.values()]
        .filter(
          (entry) =>
            entry.tenantId === tenantId &&
            entry.documentId === documentId &&
            entry.baselineId === state.baseline.id &&
            ["reader", "writer", "owner"].includes(roleFor(config, entry, documentId)),
        )
        .slice(0, 128)
        .map(({ actorId, replicaId, selection }) => ({ actorId, replicaId, selection })),
    };
  }

  const server = createServer(async (request, response) => {
    let origin;
    try {
      const config = await readConfig();
      if (request.headers.origin && config.allowedOrigins?.includes(request.headers.origin))
        origin = request.headers.origin;
      if (request.method === "OPTIONS" && origin) {
        response.writeHead(204, {
          "access-control-allow-origin": origin,
          "access-control-allow-methods": "GET, POST, PUT",
          "access-control-allow-headers": "authorization, content-type",
          vary: "Origin",
        });
        response.end();
        return;
      }
      const principal = auth(request, config.identities ?? []);
      if (!ID.test(principal.tenantId) || !ID.test(principal.actorId))
        reject(500, "invalid-config");
      const url = new URL(request.url, "http://localhost");
      const requested = url.searchParams.getAll("protocolVersion");
      if (requested.length > 1 || (requested.length && !["1", "2"].includes(requested[0])))
        reject(409, "unsupported-version");
      const protocolVersion = Number(requested[0] ?? 1);
      if (request.method === "GET" && url.pathname === "/v1/session") {
        send(
          response,
          200,
          {
            actorId: principal.actorId,
            tenantId: principal.tenantId,
            ...(protocolVersion === 2 && { protocolVersion: COLLABORATION_PROTOCOL_VERSION }),
          },
          origin,
        );
        return;
      }
      const match =
        /^\/v1\/documents\/([^/]+)\/(snapshot|operations|presence|conflict-history)$/.exec(
          url.pathname,
        );
      if (!match) reject(404, "unknown-route");
      const [, encoded, resource] = match;
      let documentId;
      try {
        documentId = decodeURIComponent(encoded);
      } catch {
        reject(400, "invalid-document");
      }
      if (!ID.test(documentId)) reject(400, "invalid-document");
      const role = access(config, principal, documentId, request.method, resource);
      const { tenantId, actorId } = principal;
      const readDocument = async () =>
        hasKnownState(await storage.read(tenantId, documentId), protocolVersion);
      let result;
      if (resource === "conflict-history") {
        if (request.method !== "GET") reject(405, "method-not-allowed");
        const current = await readDocument();
        const latestConfig = await readConfig();
        if (origin && !latestConfig.allowedOrigins?.includes(origin)) origin = undefined;
        const verified = auth(request, latestConfig.identities ?? []);
        if (verified.tenantId !== tenantId || verified.actorId !== actorId)
          reject(403, "forbidden");
        access(latestConfig, verified, documentId, "GET", resource);
        result = {
          version: 1,
          documentId,
          tenantId,
          actorId,
          baselineId: current.baseline.id,
          records: readConflictHistory(current)?.records ?? [],
        };
      } else if (resource === "presence") {
        if (request.method !== "PUT") reject(405, "method-not-allowed");
        const body = await bodyOf(request, 4096);
        result = updatePresence(config, principal, documentId, await readDocument(), body);
      } else if (request.method === "GET") {
        const current = await readDocument();
        result =
          resource === "snapshot" ? snapshotOf(current, actorId, role) : pull(current, url, role);
      } else {
        const body = await bodyOf(request, maxBodyBytes);
        result = await storage.update(tenantId, documentId, (current) => {
          // Check inside the serialized update: another writer can upgrade a
          // document while an older client is still uploading its request.
          if (current) hasKnownState(current, protocolVersion);
          return resource === "snapshot"
            ? checkpoint(current, body, documentId, actorId, limits)
            : submit(current, body, documentId, actorId, { protocolVersion });
        });
      }
      send(response, 200, result, origin);
    } catch (error) {
      if (!response.headersSent)
        send(
          response,
          error instanceof RequestError
            ? error.status
            : error instanceof ConflictHistoryError
              ? 409
              : 500,
          {
            code:
              error instanceof RequestError || error instanceof ConflictHistoryError
                ? error.code
                : "storage-unavailable",
          },
          origin,
        );
    }
  });
  server.runAutomationDue = createAutomationRunner({
    readConfig,
    storage,
    now,
    stateVersions: STORAGE_VERSIONS,
    roleFor,
    submit: (current, body, documentId, actorId) =>
      submit(current, body, documentId, actorId, { background: true }),
    execute: executeAutomationScript,
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [configFile, storageDirectory, portText = "7358", host = "127.0.0.1"] =
    process.argv.slice(2);
  const port = Number(portText);
  if (!configFile || !storageDirectory || !Number.isInteger(port) || port < 0 || port > 65535) {
    console.error("Usage: node server.mjs <config.json> <data-directory> [port] [host]");
    process.exitCode = 1;
  } else {
    const server = createCollaborationServer({
      readConfig: async () => JSON.parse(await readFile(configFile, "utf8")),
      storage: createFileStorage(storageDirectory),
    });
    server.listen(port, host, () =>
      console.log(`Collaboration service listening on ${host}:${server.address().port}`),
    );
  }
}
