import { onScopeDispose } from "vue";
import { formatCellAddress } from "@sheetcraft/core/coordinates";
import type { CellContent } from "@sheetcraft/core/formula";
import type {
  AssistantPurpose,
  AssistantSelection,
} from "../modules/ai-assistant/assistant-selection";
import type { ScriptSelection } from "../modules/automation/script-selection";
import { createBrowserIdFactory } from "../shared/runtime/browser-id-factory";
import type { WorkspaceRuntime } from "../shared/runtime/workspace-runtime";
import {
  createSelectionGrant,
  requireCondition,
  unsubscribeOnce,
  type HostActions,
  type SelectionPermission,
  type SelectionReader,
} from "./selection-grant";

export type { SelectionPermission } from "./selection-grant";
type Revision = Readonly<{ generation: number; revision: number }>;
type Lease<T extends string | number> = ReturnType<typeof createSelectionGrant<T>>;

function readNumber(content: CellContent) {
  requireCondition(
    content.kind === "literal" &&
      typeof content.value === "number" &&
      Number.isFinite(content.value),
    "unsupported-cell",
  );
  return content.value;
}

function readAssistantCell(purpose: AssistantPurpose, content: CellContent) {
  if (purpose === "explain") {
    requireCondition(content.kind === "formula", "unsupported-cell");
    return content.formula.source;
  }
  requireCondition(content.kind === "literal" && !content.fontRuns?.length, "unsupported-cell");
  if (typeof content.value === "string" && content.value.length > 0) return content.value;
  requireCondition(purpose === "chart" || purpose === "report", "unsupported-cell");
  return readNumber(content);
}

function reviewableSelection<T extends string | number>(lease: Lease<T>, canWrite: boolean) {
  const { cells, revision } = lease.read();
  let planId: string | undefined;
  return Object.freeze({
    cells: Object.freeze(
      cells.map((cell) => Object.freeze({ address: formatCellAddress(cell), value: cell.value })),
    ),
    isCurrent() {
      try {
        lease.read();
        return true;
      } catch {
        return false;
      }
    },
    preview(values: readonly T[]) {
      requireCondition(canWrite, "permission-denied");
      planId = undefined;
      const plan = lease.preview(values, revision);
      planId = plan?.planId;
      return Object.freeze(
        (plan?.changes ?? []).map((change) =>
          Object.freeze({
            address: formatCellAddress(change),
            before: String(change.before),
            after: String(change.after),
          }),
        ),
      );
    },
    approve() {
      requireCondition(canWrite && planId, "missing-plan");
      return lease.approve(planId).count > 0;
    },
    dispose: lease.dispose,
  });
}

// Only view refreshes can skip revisions. Keep the last refresh while the
// previous one is in flight, without holding a stopped listener or workspace.
function latestRevision(deliver: ((change: Revision) => unknown) | undefined) {
  let pending: Revision | undefined;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  async function drain() {
    const latest = pending;
    pending = undefined;
    if (latest && deliver) {
      try {
        await deliver(latest);
      } catch {
        // A failed observer cannot block its peers or expose its payload in logs.
      }
    }
    if (pending) timer = setTimeout(drain, 0);
    else running = false;
  }
  return {
    offer({ generation, revision }: Revision) {
      if (!deliver) return;
      pending = Object.freeze({ generation, revision });
      if (running) return;
      running = true;
      queueMicrotask(drain);
    },
    close() {
      clearTimeout(timer);
      pending = deliver = undefined;
    },
  };
}

/** Created by SpreadsheetWorkspace. Only the two tools of an explicit grant may cross an agent bridge. */
export function createWorkspaceExtensions(runtime: WorkspaceRuntime, actions: HostActions) {
  const nextId = createBrowserIdFactory();
  const subscriptions = new Set<() => void>();
  let closed = false;
  const grants = new Map<
    string,
    Pick<Lease<number>, "generation" | "revoke"> & { instanceId: string }
  >();
  const stopReplacement = runtime.events.on("workbook:replaced", ({ generation }) => {
    for (const grant of grants.values()) if (grant.generation !== generation) grant.revoke("stale");
  });
  onScopeDispose(() => {
    closed = true;
    for (const grant of grants.values()) grant.revoke("expired");
    stopReplacement();
    for (const off of subscriptions) off();
    subscriptions.clear();
  });

  function watchChanges(listener: (change: Revision) => unknown) {
    requireCondition(!closed, "closed");
    const queue = latestRevision((change) => {
      if (change.generation === runtime.workbookGeneration.value) return listener(change);
    });
    const off = runtime.events.on("command:executed", queue.offer);
    const stop = unsubscribeOnce(() => {
      queue.close();
      subscriptions.delete(stop);
      off();
    });
    subscriptions.add(stop);
    return stop;
  }

  /** Trusted host only. A tool receives its own closed-over methods, never this factory. */
  function authorize(subject: string, permissions: readonly SelectionPermission[]) {
    requireCondition(!closed, "closed");
    requireCondition(subject.trim() && subject.length <= 128, "invalid-subject");
    const instanceId = nextId("extension");
    const allowed = new Set(permissions);
    let revoked = false;
    function open<T extends string | number>(taskId: string, reader: SelectionReader<T>) {
      requireCondition(!closed && !revoked, "closed");
      requireCondition(taskId.trim() && taskId.length <= 128, "invalid-task");
      requireCondition(allowed.has("read"), "permission-denied");
      const key = instanceId + "/" + taskId;
      const lease = createSelectionGrant(runtime, actions, reader, allowed, nextId, () =>
        grants.delete(key),
      );
      grants.get(key)?.revoke("expired");
      grants.set(key, { instanceId, generation: lease.generation, revoke: lease.revoke });
      return lease;
    }
    function openNumberSelection(taskId: string) {
      const lease = open(taskId, { readValue: readNumber });
      function previewTruncate(revision: number) {
        const snapshot = lease.read();
        requireCondition(snapshot.revision === revision, "stale");
        return (
          lease.review() ??
          lease.preview(
            snapshot.cells.map((cell) => Math.trunc(cell.value) || 0),
            revision,
          )
        );
      }
      return Object.freeze({
        task: Object.freeze({ subject, instanceId, taskId }),
        tools: Object.freeze({ readNumbers: lease.read, previewTruncate }),
        review: lease.review,
        approve: lease.approve,
        dispose: lease.dispose,
        signal: lease.signal,
      });
    }
    function openAssistantSelection(taskId: string, purpose: AssistantPurpose): AssistantSelection {
      requireCondition(["explain", "clean", "chart", "report"].includes(purpose), "invalid-task");
      const lease = open(taskId, {
        allowPresentation: true,
        readValue: (content) => readAssistantCell(purpose, content),
      });
      const { preview, ...methods } = reviewableSelection(lease, purpose === "clean");
      return Object.freeze({
        ...methods,
        size: lease.size,
        signal: lease.signal,
        previewClean: preview,
      });
    }
    function openScriptSelection(taskId: string): ScriptSelection {
      const lease = open(taskId, { allowPresentation: true, readValue: readNumber });
      return Object.freeze({ ...reviewableSelection(lease, true), signal: lease.signal });
    }
    function revoke() {
      revoked = true;
      for (const current of grants.values()) {
        if (current.instanceId === instanceId) current.revoke("expired");
      }
    }
    return Object.freeze({
      instanceId,
      openNumberSelection,
      openAssistantSelection,
      openScriptSelection,
      revoke,
    });
  }

  const host = authorize("workspace", ["read", "preview", "commit"]);
  return Object.freeze({
    watchChanges,
    authorize,
    openNumberSelection: () => host.openNumberSelection("numeric-selection"),
  });
}
