# Explicit PivotTable member order prerequisite

This checkpoint adds the Core representation needed to preserve a producer's
explicit axis order during bounded native PivotChart import. The native drawing
importer is still under development; this checkpoint does not admit drawings or
claim that native chart import is complete.

## Contract

`PivotFieldSort` accepts `order: "manual"` with a required, cloned `members` list
of at most 10,000 finite primitive values. Manual order cannot use a measure.
Duplicate members are rejected using the same typed identity as PivotTable
grouping: number `1` and text `"1"` differ, while null and empty text are the same
blank member. Sparse lists, undefined values and nonfinite numbers are invalid.
Ascending and descending rules cannot carry a member list.

Known members use the listed order independently at each row or column hierarchy
level. Members absent from the list append in source encounter order within their
parent group. Listed members absent from current data do not create phantom rows.
Explicit refresh preserves the rule and appends newly observed members. Cached
Show Details uses the same order as the displayed cached report; refresh, undo
and redo retain their existing cache/history semantics.

No manual sorting editor is introduced. The existing field settings tolerate the
imported rule; explicitly choosing an existing sort option replaces it, and
choosing measure sorting uses an ascending or descending rule.

## Snapshot migration

- Manual member order was originally introduced in V44 snapshots as an
  extension over V43. Core now writes and strictly validates `V116`
  (`CURRENT_SNAPSHOT_VERSION`) for all workbook envelopes and rejects any
  non-`V116` snapshot version.
- Both workbook deserialization and standalone sheet deserialization retain,
  clone, and enforce the same validation on manual member rules (`order: "manual"`
  with valid `members`, rejecting `members` on ascending/descending rules).

## Verified checks, 2026-10-10 UTC

- Core focused ordering/details/serialization: 9 files, 106 tests passed.
- Core complete package suite: 177 files, 2,621 tests passed.
- Core typecheck and build passed; full Web typecheck passed.
- Independent read-only source-level review found no remaining blocker after the
  sparse-array validation fix. It checked multi-level axes, per-parent unknown
  members, every cross-cell detail mapping, cache/refresh/history and snapshots.

The bounded XLSX leaf-layout reader and chart-only package collector are separate
unfinished work. Native missing or invalid item/order data must not be presented
as supported import based on this Core representation alone.
