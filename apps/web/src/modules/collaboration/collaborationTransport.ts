import {
  COLLABORATION_PROTOCOL_VERSION,
  isCollaborationProtocolVersion,
  type CollaborationBaseline,
  type CollaborationOperation,
} from "@sheetcraft/core/collaboration";
import {
  type CollaborationJournalKey,
  type CollaborationJournalState,
  type createIndexedDbCollaborationJournal,
} from "./collaborationJournal";

type Session = Readonly<{
  actorId: string;
  tenantId: string;
  protocolVersion?: CollaborationOperation["protocolVersion"];
}>;
type Role = "reader" | "writer" | "owner";
type Checkpoint = Readonly<{
  baseline: CollaborationBaseline;
  checkpointCursor: number;
  minimumProtocolVersion?: CollaborationOperation["protocolVersion"];
  revision: number;
  actorId: string;
  role: Role;
  previousCheckpoint?: Readonly<{ baselineId: string; confirmedOperationIds: readonly string[] }>;
}>;
export type CollaborationPresence = Readonly<{
  actorId: string;
  replicaId: string;
  selection: Readonly<{ sheetId: string; row: number; column: number }>;
}>;
type ArchivedConflictValue =
  | Readonly<{ kind: "blank" }>
  | Readonly<{ kind: "literal"; value: string | number | boolean }>
  | Readonly<{ kind: "formula"; source: string }>;
export type ArchivedConflictCandidate = Readonly<{
  id: string;
  actorId: string;
  replicaId: string;
  value: ArchivedConflictValue;
}>;
export type ArchivedConflict = Readonly<{
  id: string;
  baselineId: string;
  checkpointCursor: number;
  archivedRevision: number;
  sheetId: string;
  sheetName: string;
  address: Readonly<{ row: number; column: number }> | null;
  sourceDeleted: boolean;
  candidates: readonly ArchivedConflictCandidate[];
}>;
export type CollaborationConflictHistory = Session &
  Readonly<{
    documentId: string;
    baselineId: string;
    records: readonly ArchivedConflict[];
  }>;
type Increment = Readonly<{
  baselineId: string;
  role: Role;
  operations: readonly CollaborationOperation[];
  nextCursor: number;
  hasMore: boolean;
}>;
type Submission = Readonly<{
  baselineId: string;
  confirmedOperationIds: readonly string[];
  revision: number;
}>;
type Journal = ReturnType<typeof createIndexedDbCollaborationJournal>;

export class CollaborationTransportError extends Error {
  constructor(
    readonly code: string,
    readonly status?: number,
    cause?: unknown,
  ) {
    super(`Collaboration transport: ${code}`, { cause });
    this.name = "CollaborationTransportError";
  }

  get retryable(): boolean {
    return (
      this.code === "network" ||
      this.status === 429 ||
      (this.status !== undefined && this.status >= 500)
    );
  }
}

function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new CollaborationTransportError("invalid-response");
  return value as Record<string, unknown>;
}

function isId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isCursor(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isRole(value: unknown): value is Role {
  return value === "reader" || value === "writer" || value === "owner";
}

function conflictHistory(
  response: Record<string, unknown>,
  documentId: string,
): CollaborationConflictHistory {
  const { documentId: returnedDocument, tenantId, actorId, baselineId, records } = response;
  if (
    response.version !== 1 ||
    returnedDocument !== documentId ||
    !isId(tenantId) ||
    !isId(actorId) ||
    !isId(baselineId) ||
    !Array.isArray(records) ||
    records.length > 1024
  )
    throw new CollaborationTransportError("invalid-response");
  const known = new Set<string>();
  let candidateCount = 0;
  for (const item of records) {
    const record = recordOf(item);
    if (
      !isId(record.id) ||
      known.has(record.id) ||
      !isId(record.baselineId) ||
      !isId(record.sheetId) ||
      !isId(record.sheetName) ||
      !isCursor(record.checkpointCursor) ||
      !isCursor(record.archivedRevision) ||
      record.archivedRevision < 2 ||
      typeof record.sourceDeleted !== "boolean" ||
      !Array.isArray(record.candidates) ||
      !record.candidates.length
    )
      throw new CollaborationTransportError("invalid-response");
    known.add(record.id);
    candidateCount += record.candidates.length;
    if (candidateCount > 4096) throw new CollaborationTransportError("invalid-response");
    if (record.address !== null) {
      const address = recordOf(record.address);
      if (
        !isCursor(address.row) ||
        address.row >= 1048576 ||
        !isCursor(address.column) ||
        address.column >= 16384
      )
        throw new CollaborationTransportError("invalid-response");
    }
    const candidateIds = new Set<string>();
    for (const entry of record.candidates) {
      const candidate = recordOf(entry);
      const value = recordOf(candidate.value);
      if (
        !isId(candidate.id) ||
        candidateIds.has(candidate.id) ||
        !isId(candidate.actorId) ||
        !isId(candidate.replicaId) ||
        !(
          value.kind === "blank" ||
          (value.kind === "formula" && isId(value.source)) ||
          (value.kind === "literal" &&
            (typeof value.value === "string" ||
              typeof value.value === "boolean" ||
              Number.isFinite(value.value)))
        )
      )
        throw new CollaborationTransportError("invalid-response");
      candidateIds.add(candidate.id);
    }
  }
  if (
    new TextEncoder().encode(JSON.stringify({ version: response.version, records })).length >
    2 * 1024 * 1024
  )
    throw new CollaborationTransportError("invalid-response");
  return { documentId, tenantId, actorId, baselineId, records };
}

export function createCollaborationTransport(
  options: Readonly<{
    baseUrl: string;
    getToken: () => string | Promise<string>;
    fetch?: typeof globalThis.fetch;
    timeoutMs?: number;
  }>,
) {
  const base = new URL(options.baseUrl);
  if (
    !["http:", "https:"].includes(base.protocol) ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  ) {
    throw new CollaborationTransportError("invalid-service-url");
  }
  const requestFetch = options.fetch ?? globalThis.fetch.bind(globalThis);

  async function request(
    path: string,
    method: "GET" | "POST" | "PUT",
    signal?: AbortSignal,
    body?: unknown,
  ): Promise<Record<string, unknown>> {
    const token = await options.getToken();
    if (!token) throw new CollaborationTransportError("unauthenticated", 401);
    if (signal?.aborted) throw new CollaborationTransportError("aborted");
    const timeout = AbortSignal.timeout(options.timeoutMs ?? 10_000);
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const url = new URL(base);
    const [pathname, query] = path.split("?", 2);
    url.pathname = base.pathname.replace(/\/$/, "") + pathname;
    url.search = query ?? "";
    url.searchParams.set("protocolVersion", String(COLLABORATION_PROTOCOL_VERSION));
    let response: Response;
    try {
      response = await requestFetch(url, {
        method,
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        signal: requestSignal,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      if (signal?.aborted) throw new CollaborationTransportError("aborted", undefined, error);
      throw new CollaborationTransportError("network", undefined, error);
    }
    let value: Record<string, unknown>;
    try {
      value = recordOf(await response.json());
    } catch (error) {
      if (signal?.aborted) throw new CollaborationTransportError("aborted", undefined, error);
      if (timeout.aborted) throw new CollaborationTransportError("network", undefined, error);
      throw new CollaborationTransportError("invalid-response", response.status, error);
    }
    if (!response.ok)
      throw new CollaborationTransportError(
        isId(value.code) ? value.code : "http-error",
        response.status,
      );
    return value;
  }

  const documentPath = (
    documentId: string,
    resource: "snapshot" | "operations" | "presence" | "conflict-history",
  ) => `/v1/documents/${encodeURIComponent(documentId)}/${resource}`;

  function checkpoint(value: Record<string, unknown>): Checkpoint {
    if (
      value.minimumProtocolVersion !== undefined &&
      !isCollaborationProtocolVersion(value.minimumProtocolVersion)
    )
      throw new CollaborationTransportError("unsupported-version");
    const baseline = recordOf(value.baseline);
    if (
      !isId(baseline.id) ||
      !baseline.snapshot ||
      !isCursor(value.checkpointCursor) ||
      !isCursor(value.revision) ||
      !isId(value.actorId) ||
      !isRole(value.role)
    ) {
      throw new CollaborationTransportError("invalid-response");
    }
    if (value.previousCheckpoint !== undefined) {
      const previous = recordOf(value.previousCheckpoint);
      if (
        !isId(previous.baselineId) ||
        !Array.isArray(previous.confirmedOperationIds) ||
        !previous.confirmedOperationIds.every(isId) ||
        new Set(previous.confirmedOperationIds).size !== previous.confirmedOperationIds.length
      ) {
        throw new CollaborationTransportError("invalid-response");
      }
    }
    return value as Checkpoint;
  }

  return {
    async getSession(signal?: AbortSignal): Promise<Session> {
      const value = await request("/v1/session", "GET", signal);
      if (!isId(value.actorId) || !isId(value.tenantId))
        throw new CollaborationTransportError("invalid-response");
      const protocolVersion = value.protocolVersion === undefined ? 1 : value.protocolVersion;
      if (!isCollaborationProtocolVersion(protocolVersion))
        throw new CollaborationTransportError("unsupported-version");
      return { actorId: value.actorId, tenantId: value.tenantId, protocolVersion };
    },

    async getSnapshot(documentId: string, signal?: AbortSignal): Promise<Checkpoint> {
      return checkpoint(await request(documentPath(documentId, "snapshot"), "GET", signal));
    },

    async getConflictHistory(
      documentId: string,
      signal?: AbortSignal,
    ): Promise<CollaborationConflictHistory> {
      return conflictHistory(
        await request(documentPath(documentId, "conflict-history"), "GET", signal),
        documentId,
      );
    },

    async publishSelection(
      documentId: string,
      input: Readonly<{
        baselineId: string;
        replicaId: string;
        selection: CollaborationPresence["selection"];
      }>,
      signal?: AbortSignal,
    ): Promise<
      Readonly<{ role: Checkpoint["role"]; positions: readonly CollaborationPresence[] }>
    > {
      const value = await request(documentPath(documentId, "presence"), "PUT", signal, input);
      if (!Array.isArray(value.positions) || value.positions.length > 128 || !isRole(value.role))
        throw new CollaborationTransportError("invalid-response");
      const positions = value.positions.map((candidate: unknown) => {
        const position = recordOf(candidate);
        const selection = recordOf(position.selection);
        if (
          !isId(position.actorId) ||
          !isId(position.replicaId) ||
          !isId(selection.sheetId) ||
          !isCursor(selection.row) ||
          selection.row >= 1048576 ||
          !isCursor(selection.column) ||
          selection.column >= 16384
        ) {
          throw new CollaborationTransportError("invalid-response");
        }
        return {
          actorId: position.actorId,
          replicaId: position.replicaId,
          selection: {
            sheetId: selection.sheetId,
            row: selection.row,
            column: selection.column,
          },
        };
      });
      return { role: value.role, positions };
    },

    async putSnapshot(
      documentId: string,
      input: Readonly<{
        baseline: CollaborationBaseline;
        expectedRevision: number | null;
        confirmedOperationIds: readonly string[];
      }>,
      signal?: AbortSignal,
    ): Promise<Checkpoint> {
      return checkpoint(await request(documentPath(documentId, "snapshot"), "PUT", signal, input));
    },

    async pull(
      documentId: string,
      baselineId: string,
      after: number,
      signal?: AbortSignal,
    ): Promise<Increment> {
      const query = new URLSearchParams({ baselineId, after: String(after) });
      const value = await request(
        `${documentPath(documentId, "operations")}?${query}`,
        "GET",
        signal,
      );
      if (
        value.baselineId !== baselineId ||
        !isRole(value.role) ||
        !Array.isArray(value.operations) ||
        !isCursor(value.nextCursor) ||
        value.nextCursor !== after + value.operations.length ||
        typeof value.hasMore !== "boolean" ||
        (value.hasMore && value.operations.length === 0)
      ) {
        throw new CollaborationTransportError("invalid-response");
      }
      return value as Increment;
    },

    async submit(
      documentId: string,
      baselineId: string,
      operations: readonly CollaborationOperation[],
      signal?: AbortSignal,
    ): Promise<Submission> {
      const value = await request(documentPath(documentId, "operations"), "POST", signal, {
        baselineId,
        operations,
      });
      const submitted = new Set(operations.map(({ id }) => id));
      if (
        value.baselineId !== baselineId ||
        !isCursor(value.revision) ||
        !Array.isArray(value.confirmedOperationIds) ||
        value.confirmedOperationIds.length !== submitted.size ||
        new Set(value.confirmedOperationIds).size !== submitted.size ||
        !value.confirmedOperationIds.every((id) => submitted.has(id))
      ) {
        throw new CollaborationTransportError("invalid-response");
      }
      return value as Submission;
    },
  };
}

type Transport = ReturnType<typeof createCollaborationTransport>;
type SyncResult = Readonly<{ state: CollaborationJournalState; cursor: number; role: Role }>;

/** Run after reconnecting. A failed or repeated round leaves unconfirmed operations in the journal. */
export async function syncCollaborationJournal(
  input: Readonly<{
    key: CollaborationJournalKey;
    journal: Journal;
    transport: Transport;
    cursor: number;
    signal?: AbortSignal;
  }>,
): Promise<SyncResult> {
  const { key, journal, transport, signal } = input;
  let state = await journal.load(key);
  if (!state) throw new CollaborationTransportError("journal-missing");
  const baselineId = state.baseline.id;
  let cursor = input.cursor;
  let role: Role;
  while (true) {
    const delta = await transport.pull(key.documentId, baselineId, cursor, signal);
    role = delta.role;
    if (delta.operations.length) {
      state = await journal.save(key, {
        expectedRevision: state.revision,
        baseline: state.baseline,
        operations: delta.operations,
      });
      state = await journal.acknowledge(key, {
        expectedRevision: state.revision,
        baselineId,
        operationIds: delta.operations.map(({ id }) => id),
      });
    }
    cursor = delta.nextCursor;
    if (!delta.hasMore) break;
  }
  if (role === "reader") return { state, cursor, role };
  const pending = new Set(state.pendingOperationIds);
  const outgoing = state.operations.filter(({ id }) => pending.has(id));
  for (let start = 0; start < outgoing.length; start += 256) {
    const sent = await transport.submit(
      key.documentId,
      baselineId,
      outgoing.slice(start, start + 256),
      signal,
    );
    state = await journal.acknowledge(key, {
      expectedRevision: state.revision,
      baselineId,
      operationIds: sent.confirmedOperationIds,
    });
  }
  return { state, cursor, role };
}
