# ADR 0006 — Workspace events and selection tools

Status — in use for the built-in workspace, reviewed operations and two declarative selection tools

## Ownership

Core commands remain the only write path. The Web controller publishes one
`command:executed` event after a successful edit, replacement, undo or redo.
Synchronous observers keep their order. The event bus reports listener errors
and rejected promises independently of command success. A veto belongs in a
precondition or an edit participant.

`generation` identifies a loaded workbook instance. `revision` can also change
on sheet selection. `activeSheetId` and the existing `sheetId` describe the
active sheet. `targetSheetIds` lists direct targets and includes a restored
target on replacement. It may be empty for a workbook command. Formula
dependencies and indirect effects can extend beyond that list.

An automatic calculation session can reuse unrelated results for plain
numeric overwrites on one sheet. The controller checks that the recorded
inverse contains only distinct addresses from the request, then invalidates
those actual changes together. The inverse can omit unchanged values and
reverse their order. Core skips this work for an empty cache. Above 64 actual
changes it falls back to full invalidation if the batch exceeds the cached
formula count or the estimated range checks exceed 64 per cached formula.
The estimate uses average bucket occupancy across the active index levels.

Direct references have a reverse index. Each range is stored once on its
source sheet in the smallest aligned power-of-two block covering both endpoints
on each axis. A point query visits one bucket per active level and checks exact
intersection. Large edits can visit populated buckets without expanding every
address. Invalidation follows both kinds of reference through the dependency
chain, including references to empty cells.

The command layer supplies the calculation invalidation mode. For targeted
edits it requests at most 512 changed addresses, including dependencies on
other sheets. Metadata changes can also invalidate volatile formulas. An
explicit empty list means no affected formulas. A missing report, including
an over-budget union across edits, requires measuring all candidate formulas
or rebuilding row heights. Conditional formatting that affects geometry
requires a full layout pass.
Core tracks volatile or implicit inputs. It discards the whole cycle for possible spills,
simulation tables, circular references and iterative calculation. Other commands,
undo, redo and replacements continue to invalidate the entire automatic cycle.
Manual calculation retains frozen values until explicit recalculation, which emits
`calculation:recalculated` with its own counter and leaves history unchanged.

The controller increments the workbook revision on each successful mutation.
Grid consumers that supply a revision must advance it when mutating nested
cell properties. Omit the revision for isolated reactive mounts that rely on
Vue tracking those properties directly. The separate [display invalidation
rules](runtime.md#渲染) also allow plain
single-line text overwrites to reuse layout data. These edits still invalidate
the automatic calculation cycle.

## Host interface

A trusted parent accesses `extensions` through its `SpreadsheetWorkspace`
component ref. A built-in observer can register with `watchChanges` and must
call the returned unsubscribe function when it closes. Each callback receives
only generation and revision after the command stack unwinds. Pending callbacks
are dropped on unsubscribe, workbook replacement or unmount. A slow callback
receives the latest pending revision when it finishes. The queue holds at most
one pending summary per subscriber. Durable logging and synchronization consume
committed operations separately.

For concurrent tasks the trusted host calls
`extensions.authorize(subject, ["read", "preview", "commit"])` with only the
permissions accepted for that instance. Its `openNumberSelection(taskId)`
returns an independent grant. Starting another task with the same ID on that
instance expires the old handle. `revoke()` disables all of its tasks. Host
approval is still required when commit permission is present. Share the
restricted message handler only. The instance, grant, plan ID and approval
method stay inside the host.

A host can grant one short-lived capability for the current selection after an
explicit user action. Here is the full write path for the initial operation.

```ts
const grant = workspace.extensions.openNumberSelection();
try {
  const snapshot = grant.tools.readNumbers();
  grant.tools.previewTruncate(snapshot.revision);

  // The host renders its own frozen proposal and owns the confirmation.
  const plan = grant.review();
  if (plan && (await confirmChanges(plan))) grant.approve(plan.planId);
} finally {
  grant.dispose();
}
```

The example truncates toward zero. The host accepts up to 100 visible,
unformatted numeric literals in one explicitly selected rectangle. It rejects
active editors, unsaved note drafts, protected sheets, tables, filters, merged cells, validation and
other unsupported metadata. Even a single edit next to a table can expand it.

Reusing a task ID supersedes that task's previous grant. Grants expire after 60 seconds.
Approval rechecks the active sheet, generation, revision, selection, rules and
original values immediately before one batch command. A repeated approval on
the same live grant returns its receipt. Undo restores the entire batch.
F4 cannot replay the result elsewhere. Revoking a grant releases its references
to the workbook, selected values and host even if a caller retains the tools.

## Agent request handler

For a local integration, bind a handler to the two tools of one grant. The
handler accepts JSON text and returns JSON text. Keep the handler scoped to
the original interaction. Never route an old conversation to a new grant.

```ts
import { createNumberSelectionHandler } from "./number-selection-agent";

const grant = workspace.extensions.openNumberSelection();
try {
  const handle = createNumberSelectionHandler(grant.tools);
  const snapshot = JSON.parse(handle('{"version":1,"method":"readNumbers"}'));
  if (!snapshot.ok) throw new Error(snapshot.error);
  const request = { version: 1, method: "previewTruncate", revision: snapshot.revision };
  const preview = JSON.parse(handle(JSON.stringify(request)));
  if (!preview.ok) throw new Error(preview.error);

  // Only the host has the approval identifier. Review the host plan directly.
  const plan = grant.review();
  if (plan && (await confirmChanges(plan))) grant.approve(plan.planId);
} finally {
  grant.dispose();
}
```

Both successful replies contain `version`, `ok` and `revision`. Reads add
`cells` with zero-based row and column coordinates and the original value.
Previews add `changes` with the coordinates and before/after values. An empty
list means no edit is needed. The response omits the sheet ID and plan ID.
Requests over 1,024 UTF-16 code units, unexpected fields, unsupported methods
and invalid revisions return `invalid-request`. Other errors are `expired`,
`stale` or `unavailable`. A handler has no method for applying edits.

This is a trusted in-process integration point. It provides no isolation for
third-party JavaScript. Do not pass the component, grant, event bus, workbook
or command executor to a model. Connecting a remote agent still requires a
transport, authorization, explicit disclosure of any outbound data and a
host-owned confirmation UI. No model or network service runs through this API.

## Workspace feedback

A controller takes a `WorkspaceNotifier` function. The workspace delivers
`feedback:notify` through its [scoped event bus](../../apps/web/src/shared/runtime/workspace-runtime.ts).
A rejected callback or thrown view error is reported independently of the
command that already changed the workbook. Closing the workspace releases the
feedback subscription.

An embedding host can supply the `notify` prop on
[SpreadsheetWorkspace](../../apps/web/src/app/SpreadsheetWorkspace.vue).
Changing that prop redirects the next message without remounting the
document. The [default adapter](../../apps/web/src/shared/tdesign/feedback.ts)
also serves print and sort dialogs outside a workspace. Controllers pass
a level and a localized message. Keep component-specific event types in Vue views, as
in the [number format panel](../../apps/web/src/modules/cell-format/components/CellFormatNumberPanel.vue).

## Shipped integrations

- [Workspace layouts](../features/extensions.md) use explicit Vue composition.
  The session retains document state and history. The six optional controls
  preload before switching. The built-in recovery action remains available
  outside the replaceable controls. The sheet tabs and status bar can switch
  independently. Layout selection expires on reload.
- The [proofreading package](../../scripts/extensions/README.md) is trusted
  first-party code loaded from the configured site. The host checks the hash,
  compatibility, permissions and a sample response before replacing the worker.
- The [office palette](../../scripts/extensions/README.md) contains JSON data.
  Its only permission replaces the standard color row. A validated candidate
  can replace the installed version while proofreading remains active.
  The host stores one previous package and migrates the selected scheme from a
  digest-bound index to a stable ID. Workbooks store the selected color value.
- [Selection plugins](../development/selection-plugin-sandbox.md) are data-only
  declarations. A fixed interpreter in an isolated frame can receive a numeric
  copy for statistics or request a truncation preview. It cannot approve a plan.
- The [assistant](../features/assistant.md) and [numeric scripts](../features/number-script.md)
  use separate grants for explicitly reviewed ranges. They accept a limited
  set of ordinary cell styles and keep the styles on commit. Model requests
  carry only the disclosed values or formula sources and, for suggestions,
  range dimensions. The host retains target addresses and the approval decision.
  [Office macros](../features/office-macro.md) instead request explicit read
  and write rectangles. All three routes recheck the authorized input before
  applying one undoable Core command.

The current grid display caches are valid for the working revision. They
reference mutable sheet data. Use a versioned workbook snapshot or a frozen
selection for asynchronous processing, persistence and authorization.
