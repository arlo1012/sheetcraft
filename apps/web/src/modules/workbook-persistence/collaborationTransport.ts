import type { CollaborationBaseline, CollaborationOperation } from "@sheetcraft/core/collaboration";
import {
  type CollaborationJournalKey,
  type CollaborationJournalState,
  type createIndexedDbCollaborationJournal,
} from "./collaborationJournal";

type Session = Readonly<{ actorId: string; tenantId: string }>;
type Checkpoint = Readonly<{
  baseline: CollaborationBaseline;
  checkpointCursor: number;
  revision: number;
  actorId: string;
}>;
type Increment = Readonly<{
  baselineId: string;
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

export function createCollaborationTransport(
  options: Readonly<{
    baseUrl: string;
    getToken: () => string | Promise<string>;
    fetch?: typeof globalThis.fetch;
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
    const url = new URL(base);
    const [pathname, query] = path.split("?", 2);
    url.pathname = base.pathname.replace(/\/$/, "") + pathname;
    url.search = query ?? "";
    let response: Response;
    try {
      response = await requestFetch(url, {
        method,
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        signal,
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
      throw new CollaborationTransportError("invalid-response", response.status, error);
    }
    if (!response.ok)
      throw new CollaborationTransportError(
        isId(value.code) ? value.code : "http-error",
        response.status,
      );
    return value;
  }

  const documentPath = (documentId: string, resource: "snapshot" | "operations") =>
    `/v1/documents/${encodeURIComponent(documentId)}/${resource}`;

  function checkpoint(value: Record<string, unknown>): Checkpoint {
    const baseline = recordOf(value.baseline);
    if (
      !isId(baseline.id) ||
      !baseline.snapshot ||
      !isCursor(value.checkpointCursor) ||
      !isCursor(value.revision) ||
      !isId(value.actorId)
    ) {
      throw new CollaborationTransportError("invalid-response");
    }
    return value as Checkpoint;
  }

  return {
    async getSession(signal?: AbortSignal): Promise<Session> {
      const value = await request("/v1/session", "GET", signal);
      if (!isId(value.actorId) || !isId(value.tenantId))
        throw new CollaborationTransportError("invalid-response");
      return { actorId: value.actorId, tenantId: value.tenantId };
    },

    async getSnapshot(documentId: string, signal?: AbortSignal): Promise<Checkpoint> {
      return checkpoint(await request(documentPath(documentId, "snapshot"), "GET", signal));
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
type SyncResult = Readonly<{ state: CollaborationJournalState; cursor: number }>;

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
  while (true) {
    const delta = await transport.pull(key.documentId, baselineId, cursor, signal);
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
  return { state, cursor };
}
