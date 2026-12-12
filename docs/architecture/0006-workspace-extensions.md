# ADR 0006 — Workspace events and selection tools

Status — first implementation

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

An automatic calculation session can reuse unrelated results when an edit
and its recorded inverse both describe one numeric overwrite at the same
address. The controller excludes metadata changes, tables, merged cells,
filters and conditional formatting. Core tracks dependent cells, ranges and
volatile or implicit inputs. It discards the whole cycle for possible spills,
simulation tables, circular references and iterative calculation. Other commands,
undo, redo and replacements continue to invalidate the entire automatic cycle.
Manual calculation retains frozen values until explicit recalculation, which emits
`calculation:recalculated` with its own counter and leaves history unchanged.

The controller increments the workbook revision on each successful mutation.
Grid consumers that supply a revision must advance it when mutating nested
cell properties. Omit the revision for isolated reactive mounts that rely on
Vue tracking those properties directly.

## Host interface

A trusted parent accesses `extensions` through its `SpreadsheetWorkspace`
component ref. A built-in observer can register with `watchChanges` and must
call the returned unsubscribe function when it closes. Each callback receives
only generation and revision after the command stack unwinds. Pending callbacks
are dropped on unsubscribe, workbook replacement or unmount.

A host can grant one short-lived capability for the current selection after an
explicit user action. Here is the full write path for the initial operation.

```ts
const grant = workspace.extensions.openNumberSelection();
try {
  // A future bridge may expose just these two operations as serialized requests.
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
active editors, protected sheets, tables, filters, merged cells, validation and
other unsupported metadata. Even a single edit next to a table can expand it.

A new grant supersedes the previous one. Grants expire after 60 seconds.
Approval rechecks the active sheet, generation, revision, selection, rules and
original values immediately before one batch command. A repeated approval on
the same live grant returns its receipt. Undo restores the entire batch.
F4 cannot replay the result elsewhere.

This is a trusted in-process integration point. It provides no isolation for
third-party JavaScript. Do not pass the component, grant, event bus, workbook
or command executor to a model. Connecting a remote agent still requires a
transport, authorization, explicit disclosure of any outbound data and a
host-owned confirmation UI. No model or network service runs through this API.
