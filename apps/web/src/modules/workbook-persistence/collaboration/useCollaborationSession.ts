import { computed, onScopeDispose, ref, shallowRef, triggerRef } from "vue";
import {
  createCollaborationOperation,
  replayCollaboration,
  type CollaborationEdit,
} from "@sheetcraft/core/collaboration";
import { deserializeWorkbook, serializeWorkbook } from "@sheetcraft/core/serialization";
import type { CellAddress, Workbook } from "@sheetcraft/core/workbook";
import { collectWorkbookImageAssetIds } from "../../../shared/image-assets/useImageAssetUrls";
import {
  CollaborationJournalError,
  createIndexedDbCollaborationJournal,
  type CollaborationJournalKey,
  type CollaborationJournalState,
} from "../collaborationJournal";
import {
  CollaborationTransportError,
  createCollaborationTransport,
  syncCollaborationJournal,
  type ArchivedConflictCandidate,
  type CollaborationConflictHistory,
  type CollaborationPresence,
} from "../collaborationTransport";
import { findLocalReplica, identifyReplica, type LocalReplicaIdentity } from "./localReplicas";

type Credentials = Readonly<{ baseUrl: string; token: string; documentId: string }>;
type Transport = ReturnType<typeof createCollaborationTransport>;
type Checkpoint = Awaited<ReturnType<Transport["getSnapshot"]>>;
type Selection = CollaborationPresence["selection"];
type Active = {
  key: CollaborationJournalKey;
  transport: Transport;
  abort: AbortController;
  actorId: string;
  tenantId: string;
  protocolVersion: 1 | 2;
  upgraded: boolean;
  role: "reader" | "writer" | "owner";
  cursor: number;
  paused: boolean;
};
type RecoveredReplica = LocalReplicaIdentity & { key: CollaborationJournalKey };
export type CollaborationEditBasis = Pick<CollaborationJournalState, "baseline" | "operations">;
export type ConflictHistoryView =
  | Readonly<{ status: "hidden" | "loading" | "unsupported" | "failed" | "offline" | "denied" }>
  | Readonly<{ status: "available"; result: CollaborationConflictHistory }>;

export type CollaborationSessionIssue =
  | "pictures"
  | "permission"
  | "checkpoint"
  | "quota"
  | "version"
  | "storage"
  | "connection"
  | "local-missing"
  | "old-service"
  | "invalid-edit";

function hasUnsupportedAssets(workbook: Workbook): boolean {
  return (
    collectWorkbookImageAssetIds(workbook).size > 0 ||
    [...workbook.sheets.values()].some((sheet) =>
      sheet.drawings?.some((drawing) => drawing.kind === "attachment"),
    )
  );
}

function issueOf(error: unknown): CollaborationSessionIssue {
  if (error instanceof CollaborationTransportError) {
    if (error.status === 401 || error.status === 403) return "permission";
    if (error.code === "checkpoint-required" || error.code === "revision-conflict")
      return "checkpoint";
    if (error.code === "unsupported-version") return "version";
    return "connection";
  }
  if (error instanceof CollaborationJournalError) {
    if (error.code === "quota") return "quota";
    if (error.code === "unsupported-version") return "version";
    return "storage";
  }
  return "invalid-edit";
}

function equalData(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (!equalData(left[index], right[index])) return false;
    }
    return true;
  }
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  // Accept copies carried through JSON, where optional fields are omitted.
  const keys = Object.keys(a).filter((key) => a[key] !== undefined);
  return (
    keys.length === Object.keys(b).filter((key) => b[key] !== undefined).length &&
    keys.every((key) => Object.hasOwn(b, key) && equalData(a[key], b[key]))
  );
}

function validateEditBasis(basis: CollaborationEditBasis, current: CollaborationEditBasis): void {
  if (basis === current) return;
  if (basis.baseline.snapshot.id !== current.baseline.snapshot.id)
    throw new Error("The edit basis belongs to another document.");
  if (basis.baseline.id !== current.baseline.id)
    throw new CollaborationTransportError("checkpoint-required");
  if (
    !equalData(basis.baseline, current.baseline) ||
    !Array.isArray(basis.operations) ||
    basis.operations.length > current.operations.length
  )
    throw new Error("The edit basis is not a revision of this journal.");
  // Each journal revision retains the previous operation list as a prefix.
  for (let index = 0; index < basis.operations.length; index += 1) {
    if (!equalData(basis.operations[index], current.operations[index]))
      throw new Error("The edit basis is not a revision of this journal.");
  }
}

export function useCollaborationSession(
  dependencies: {
    journal?: ReturnType<typeof createIndexedDbCollaborationJournal>;
    makeTransport?: typeof createCollaborationTransport;
    syncJournal?: typeof syncCollaborationJournal;
    replicaId?: typeof identifyReplica;
    findReplica?: typeof findLocalReplica;
    newId?: () => string;
    confirmUpgrade?: () => Promise<boolean>;
  } = {},
) {
  const journal = dependencies.journal ?? createIndexedDbCollaborationJournal();
  const makeTransport = dependencies.makeTransport ?? createCollaborationTransport;
  const syncJournal = dependencies.syncJournal ?? syncCollaborationJournal;
  const replicaId = dependencies.replicaId ?? identifyReplica;
  const findReplica = dependencies.findReplica ?? findLocalReplica;
  const newId = dependencies.newId ?? (() => crypto.randomUUID());
  const active = shallowRef<Active>();
  const recovered = shallowRef<RecoveredReplica>();
  const state = shallowRef<CollaborationJournalState>();
  const connecting = ref(false);
  const recovering = ref(false);
  const localSaving = ref(false);
  const remoteStatus = ref<"idle" | "syncing" | "synced" | "offline" | "paused">("idle");
  const issue = ref<CollaborationSessionIssue>();
  const presence = shallowRef<readonly CollaborationPresence[]>([]);
  const selected = shallowRef<Selection>();
  const recoveryKey = shallowRef<CollaborationJournalKey>();
  const conflictHistory = shallowRef<ConflictHistoryView>({ status: "hidden" });
  let connection: AbortController | undefined;
  let historyRequest: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let syncing: Active | undefined;
  let refreshAfterSync = false;

  const projection = computed(() =>
    state.value ? replayCollaboration(state.value.baseline, state.value.operations) : undefined,
  );
  const canEdit = computed(() =>
    Boolean(active.value && active.value.role !== "reader" && remoteStatus.value !== "paused"),
  );

  function accept(record: CollaborationJournalState) {
    // A presence poll returns a fresh object even if the journal is unchanged.
    if (!state.value || record.revision > state.value.revision) state.value = record;
  }

  function clearTimer(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }

  function schedule(delay = 3000): void {
    clearTimer();
    if (!active.value || active.value.paused) return;
    timer = setTimeout(() => {
      timer = undefined;
      void synchronize();
    }, delay);
  }

  function disconnect(): void {
    connection?.abort();
    connection = undefined;
    clearTimer();
    active.value = undefined;
    recovered.value = undefined;
    state.value = undefined;
    connecting.value = false;
    recovering.value = false;
    localSaving.value = false;
    issue.value = undefined;
    remoteStatus.value = "idle";
    presence.value = [];
    selected.value = undefined;
    recoveryKey.value = undefined;
    closeConflictHistory();
  }

  function validateCheckpoint(checkpoint: Checkpoint, documentId: string, actorId: string): void {
    if (checkpoint.actorId !== actorId || checkpoint.baseline.snapshot.id !== documentId) {
      throw new CollaborationTransportError("invalid-response");
    }
  }

  async function advanceCheckpoint(
    key: CollaborationJournalKey,
    record: CollaborationJournalState | undefined,
    checkpoint: Checkpoint,
  ): Promise<CollaborationJournalState | undefined> {
    try {
      return await journal.acceptServerCheckpoint(key, {
        expectedRevision: record?.revision,
        baseline: checkpoint.baseline,
        position: { revision: checkpoint.revision, cursor: checkpoint.checkpointCursor },
        previous: checkpoint.previousCheckpoint,
      });
    } catch (error) {
      if (
        error instanceof CollaborationJournalError &&
        ["conflict", "unconfirmed", "unresolved-conflicts"].includes(error.code)
      )
        return undefined;
      throw error;
    }
  }

  async function recoverLocalCopy(
    location: { baseUrl: string; documentId: string },
    identity: LocalReplicaIdentity,
  ): Promise<boolean> {
    disconnect();
    const abort = new AbortController();
    connection = abort;
    recovering.value = true;
    try {
      const documentId = location.documentId.trim();
      const localReplicaId = findReplica(location.baseUrl, identity.tenantId, identity.actorId);
      if (!localReplicaId || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(documentId)) {
        issue.value = "local-missing";
        return false;
      }
      const key = { documentId, replicaId: localReplicaId };
      recoveryKey.value = key;
      const record = await journal.load(key);
      if (abort.signal.aborted) return false;
      if (!record) {
        recoveryKey.value = undefined;
        issue.value = "local-missing";
        return false;
      }
      accept(record);
      recovered.value = { key, ...identity };
      return true;
    } catch (error) {
      if (!abort.signal.aborted) issue.value = issueOf(error);
      return false;
    } finally {
      if (connection === abort) recovering.value = false;
    }
  }

  async function connect(credentials: Credentials, source?: Workbook): Promise<boolean> {
    disconnect();
    if (source && hasUnsupportedAssets(source)) {
      issue.value = "pictures";
      return false;
    }
    const abort = new AbortController();
    connection = abort;
    connecting.value = true;
    const documentId = credentials.documentId.trim();
    try {
      if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(documentId) || !credentials.token.trim())
        throw new CollaborationTransportError("invalid-credentials");
      const token = credentials.token.trim();
      const transport = makeTransport({
        baseUrl: credentials.baseUrl.trim(),
        getToken: () => token,
      });
      const draft = source
        ? { id: newId(), snapshot: serializeWorkbook({ ...source, id: documentId }) }
        : undefined;
      const identity = await transport.getSession(abort.signal);
      if (abort.signal.aborted) return false;
      const key = {
        documentId,
        replicaId: replicaId(credentials.baseUrl.trim(), identity.tenantId, identity.actorId),
      };
      recoveryKey.value = key;
      const stored = await journal.load(key);
      if (abort.signal.aborted) return false;
      const protocolVersion = identity.protocolVersion ?? 1;
      if (protocolVersion === 1 && stored?.operations.some((op) => op.protocolVersion === 2)) {
        issue.value = "old-service";
        return false;
      }
      const checkpoint = draft
        ? await transport.putSnapshot(
            documentId,
            { baseline: draft, expectedRevision: null, confirmedOperationIds: [] },
            abort.signal,
          )
        : await transport.getSnapshot(documentId, abort.signal);
      if (abort.signal.aborted) return false;
      validateCheckpoint(checkpoint, documentId, identity.actorId);
      if (hasUnsupportedAssets(deserializeWorkbook(checkpoint.baseline.snapshot))) {
        issue.value = "pictures";
        return false;
      }
      const advanced = await advanceCheckpoint(key, stored, checkpoint);
      const previousCheckpoint = !advanced;
      const record = advanced ?? stored;
      if (!record) throw new CollaborationTransportError("checkpoint-required");
      if (abort.signal.aborted) return false;
      accept(record);
      active.value = {
        key,
        transport,
        abort,
        actorId: identity.actorId,
        tenantId: identity.tenantId,
        role: checkpoint.role,
        cursor: checkpoint.checkpointCursor,
        protocolVersion,
        upgraded: checkpoint.minimumProtocolVersion === 2,
        paused: previousCheckpoint,
      };
      if (previousCheckpoint) {
        issue.value = "checkpoint";
        remoteStatus.value = "paused";
      } else {
        void synchronize();
      }
      return true;
    } catch (error) {
      if (!abort.signal.aborted) {
        const failure = issueOf(error);
        issue.value = failure === "invalid-edit" ? "connection" : failure;
      }
      return false;
    } finally {
      if (connection === abort) connecting.value = false;
    }
  }

  function closeConflictHistory(): void {
    historyRequest?.abort();
    historyRequest = undefined;
    conflictHistory.value = { status: "hidden" };
  }

  async function loadConflictHistory(): Promise<void> {
    const context = active.value;
    if (!context) return;
    closeConflictHistory();
    if (issue.value === "permission") {
      conflictHistory.value = { status: "denied" };
      return;
    }
    if (navigator.onLine === false) {
      conflictHistory.value = { status: "offline" };
      return;
    }

    const request = new AbortController();
    historyRequest = request;
    const signal = AbortSignal.any([context.abort.signal, request.signal]);
    conflictHistory.value = { status: "loading" };
    try {
      const { actorId, tenantId } = await context.transport.getSession(signal);
      if (actorId !== context.actorId || tenantId !== context.tenantId)
        throw new CollaborationTransportError("actor-mismatch", 403);
      const result = await context.transport.getConflictHistory(context.key.documentId, signal);
      if (historyRequest !== request || active.value !== context) return;
      if (
        result.actorId !== actorId ||
        result.tenantId !== tenantId ||
        result.documentId !== context.key.documentId
      )
        throw new CollaborationTransportError("invalid-response");
      conflictHistory.value = { status: "available", result };
    } catch (error) {
      if (historyRequest !== request || active.value !== context) return;
      if (
        error instanceof CollaborationTransportError &&
        error.code === "unknown-route" &&
        error.status === 404
      )
        conflictHistory.value = { status: "unsupported" };
      else if (
        error instanceof CollaborationTransportError &&
        (error.status === 401 || error.status === 403)
      ) {
        issue.value = "permission";
        context.paused = true;
        remoteStatus.value = "paused";
        clearTimer();
        presence.value = [];
        conflictHistory.value = { status: "denied" };
      } else conflictHistory.value = { status: "failed" };
    } finally {
      if (historyRequest === request) historyRequest = undefined;
    }
  }

  async function synchronize(): Promise<void> {
    const context = active.value;
    const record = state.value;
    if (!context || !record || context.paused) return;
    if (syncing === context) {
      refreshAfterSync = true;
      return;
    }
    clearTimer();
    if (navigator.onLine === false) {
      remoteStatus.value = "offline";
      return;
    }
    syncing = context;
    refreshAfterSync = false;
    remoteStatus.value = "syncing";
    try {
      const result = await syncJournal({
        key: context.key,
        journal,
        transport: context.transport,
        cursor: context.cursor,
        signal: context.abort.signal,
      });
      if (active.value !== context) return;
      accept(result.state);
      context.cursor = result.cursor;
      context.role = result.role;
      triggerRef(active);
      remoteStatus.value = "synced";
      if (issue.value === "connection") issue.value = undefined;
      const selection = selected.value;
      if (selection) {
        const present = await context.transport.publishSelection(
          context.key.documentId,
          {
            baselineId: record.baseline.id,
            replicaId: context.key.replicaId,
            selection,
          },
          context.abort.signal,
        );
        if (active.value === context) {
          context.role = present.role;
          triggerRef(active);
          presence.value = present.positions.filter(
            ({ replicaId }) => replicaId !== context.key.replicaId,
          );
        }
      }
    } catch (error) {
      if (active.value !== context) return;
      let cause = error;
      if (error instanceof CollaborationTransportError && error.code === "checkpoint-required") {
        try {
          const checkpoint = await context.transport.getSnapshot(
            context.key.documentId,
            context.abort.signal,
          );
          if (active.value !== context) return;
          validateCheckpoint(checkpoint, context.key.documentId, context.actorId);
          const latest = await journal.load(context.key);
          if (active.value !== context) return;
          const advanced = latest && (await advanceCheckpoint(context.key, latest, checkpoint));
          if (active.value !== context) return;
          if (advanced) {
            accept(advanced);
            context.cursor = checkpoint.checkpointCursor;
            context.upgraded = checkpoint.minimumProtocolVersion === 2;
            context.role = checkpoint.role;
            triggerRef(active);
            remoteStatus.value = "synced";
            refreshAfterSync = true;
            return;
          }
        } catch (readError) {
          if (active.value !== context) return;
          cause = readError;
        }
      }
      if (error instanceof CollaborationJournalError && error.code === "conflict") {
        try {
          const latest = await journal.load(context.key);
          if (active.value !== context) return;
          if (!latest || latest.baseline.id !== record.baseline.id)
            throw new CollaborationTransportError("checkpoint-required");
          accept(latest);
          refreshAfterSync = true;
          return;
        } catch (readError) {
          if (active.value !== context) return;
          cause = readError;
        }
      }
      presence.value = [];
      issue.value = issueOf(cause);
      if (issue.value === "permission" && conflictHistory.value.status !== "hidden") {
        closeConflictHistory();
        conflictHistory.value = { status: "denied" };
      }
      const retryable = cause instanceof CollaborationTransportError && cause.retryable;
      context.paused = !retryable;
      remoteStatus.value = retryable ? "offline" : "paused";
    } finally {
      if (syncing === context) syncing = undefined;
      if (active.value === context) schedule(refreshAfterSync ? 100 : 3000);
    }
  }

  async function apply(edit: CollaborationEdit, basis?: CollaborationEditBasis): Promise<boolean> {
    const context = active.value;
    const initial = state.value;
    if (!context || !initial || !canEdit.value || localSaving.value) return false;
    localSaving.value = true;
    try {
      if (basis) validateEditBasis(basis, initial);
      const operation = createCollaborationOperation(
        initial.baseline,
        basis ? initial.operations.slice(0, basis.operations.length) : initial.operations,
        { actorId: context.actorId, replicaId: context.key.replicaId },
        newId(),
        edit,
      );
      let record = initial;
      if (operation.protocolVersion > context.protocolVersion) {
        issue.value = "old-service";
        return false;
      }
      if (
        operation.protocolVersion === 2 &&
        !context.upgraded &&
        !record.operations.some((op) => op.protocolVersion === 2)
      ) {
        if (!(await dependencies.confirmUpgrade?.()) || active.value !== context || !canEdit.value)
          return false;
        if (!state.value) return false;
        validateEditBasis(initial, state.value);
        record = state.value;
      }
      for (let attempt = 0; attempt < 3; attempt += 1) {
        // Preflight again after a revision conflict without changing the edit's original intent.
        replayCollaboration(record.baseline, [...record.operations, operation]);
        try {
          const result = await journal.save(context.key, {
            expectedRevision: record.revision,
            baseline: record.baseline,
            operations: [operation],
          });
          if (active.value !== context) return false;
          accept(result);
          if (remoteStatus.value !== "offline" && remoteStatus.value !== "paused")
            issue.value = undefined;
          void synchronize();
          return true;
        } catch (error) {
          if (!(error instanceof CollaborationJournalError) || error.code !== "conflict")
            throw error;
          const latest = await journal.load(context.key);
          if (active.value !== context || !canEdit.value) return false;
          if (!latest) throw new CollaborationTransportError("checkpoint-required");
          validateEditBasis(initial, latest);
          record = latest;
        }
      }
      throw new CollaborationJournalError("conflict");
    } catch (error) {
      if (active.value === context) issue.value = issueOf(error);
      return false;
    } finally {
      if (active.value === context) localSaving.value = false;
    }
  }

  function copyArchivedValue(
    candidate: ArchivedConflictCandidate,
    sheetId: string,
    address: CellAddress,
  ): Promise<boolean> {
    const history = conflictHistory.value;
    const context = active.value;
    if (
      !context ||
      history.status !== "available" ||
      candidate.value.kind === "formula" ||
      history.result.baselineId !== state.value?.baseline.id ||
      history.result.documentId !== context.key.documentId ||
      history.result.actorId !== context.actorId ||
      history.result.tenantId !== context.tenantId ||
      !history.result.records.some(({ candidates }) => candidates.includes(candidate))
    )
      return Promise.resolve(false);
    return apply({
      kind: "write-cell",
      sheetId,
      address,
      value: candidate.value.kind === "blank" ? null : candidate.value.value,
    });
  }

  function select(selection: Selection): void {
    if (!active.value) return;
    selected.value = selection;
    if (syncing !== active.value) schedule(150);
  }

  async function readRecovery(): Promise<unknown> {
    return recoveryKey.value ? journal.readOriginal(recoveryKey.value) : undefined;
  }

  window.addEventListener("online", synchronize);
  onScopeDispose(() => {
    window.removeEventListener("online", synchronize);
    disconnect();
  });

  return {
    active,
    recovered,
    state,
    projection,
    connecting,
    recovering,
    localSaving,
    remoteStatus,
    issue,
    canEdit,
    presence,
    recoveryKey,
    conflictHistory,
    loadConflictHistory,
    closeConflictHistory,
    copyArchivedValue,
    connect,
    recoverLocalCopy,
    disconnect,
    synchronize,
    apply,
    select,
    readRecovery,
  };
}
