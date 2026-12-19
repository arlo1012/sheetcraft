# Portable Core Consumers

`@sheetcraft/core` is the runtime-neutral workbook package for Web applications,
other frontends, Workers, and servers. `@sheetcraft/sheet-engine` adds headless Grid
geometry and interaction state and depends only on Core.

## Runtime Contract

Core targets ES2022 and does not read the DOM, browser storage, the network,
Vue, or UI localization. Consumers provide runtime capabilities explicitly.
Workbook and Sheet creation require explicit IDs or an `IdFactory`; factories
keep tests and non-browser runtimes deterministic.

```ts
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { createWorkbook } from "@sheetcraft/core/workbook";

const idFactory = createSequentialIdFactory();
const workbook = createWorkbook({ idFactory });
```

A production adapter may use platform randomness, but that adapter remains
outside Core.

## Commands And History

Commands are structured-cloneable data. Use a `WorkbookSession` when the
consumer needs bounded inverse-command undo and redo.

```ts
import { createSetCellValueCommand } from "@sheetcraft/core/commands";
import { createWorkbookSession, executeWorkbookCommand } from "@sheetcraft/core/history";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { getActiveSheet } from "@sheetcraft/core/workbook";

const session = createWorkbookSession({ idFactory: createSequentialIdFactory() });
const sheet = getActiveSheet(session.workbook);

executeWorkbookCommand(
  session,
  createSetCellValueCommand(sheet.id, { row: 0, column: 0 }, "ready"),
);
```

Use `tryApplyWorkbookCommand` when a transport boundary needs a data result
instead of a thrown exception. Display strings remain in the consuming app;
Core returns stable error and operation codes plus diagnostic details.

Web user edits use commands through the workspace controller's session. The
low-level model mutators exported by `workbook` are intended for Core
implementation, initial construction, deserialization, and test fixtures;
calling them for a user edit bypasses undo/redo and the Web change notification.
Navigation with `setActiveSheet` is an intentional exception: switching Sheets
does not create an undo entry.

## Snapshots

`serializeWorkbook` writes the versioned `WorkbookSnapshot` DTO
(`CURRENT_SNAPSHOT_VERSION`, currently `V116`).
`deserializeWorkbook` strictly validates `V116` input across workbook and sheet
state (cells, formula sources, styles, named styles, dimensions, hidden axes,
frozen panes, filters, merged ranges, floating images, drawings/charts/shapes/textboxes,
tables, PivotTables, dashboards, conditional formatting, data validation, outline
groups, subtotals, duplicate rules, sparklines, notes, hyperlinks, page setup/decorations,
defined names, theme, calculation settings, and protection). Computed formula
caches are not persisted. The snapshot contains arrays and plain records rather
than internal Maps, so it can be serialized as JSON or transferred with
structured clone.

```ts
import { deserializeWorkbook, serializeWorkbook } from "@sheetcraft/core/serialization";

const payload = structuredClone(serializeWorkbook(session.workbook));
const restored = deserializeWorkbook(payload);
```

`deserializeWorkbook` validates the complete payload and rejects mismatched
snapshot versions with `unsupported_snapshot_version` (no automatic legacy
migration). Consumers must not persist internal Workbook, Sheet, Map, or history
objects directly.

Storage and file/network transports belong to the consuming application.
Validate a complete incoming snapshot before replacing the current workbook;
failed reads must not partially mutate the active document. Loading another
workbook starts a fresh session history and clears document-specific transient
view state. `activeSheetId` is retained in snapshots as a reopen preference;
ordinary Sheet navigation remains outside undo history. See
[ADR 0003](../architecture/0003-state-and-history.md) for the state contract.

## Import Boundary

Import from package roots or declared subpaths only:

```ts
import { createWorkbook } from "@sheetcraft/core/workbook";
import { createSheetGeometry } from "@sheetcraft/sheet-engine/geometry";
import { decodeXlsx, encodeXlsx } from "@sheetcraft/xlsx-io";
```

Paths under `@sheetcraft/core/src`, `@sheetcraft/core/dist`,
`@sheetcraft/sheet-engine/src`, `@sheetcraft/sheet-engine/dist`,
`@sheetcraft/xlsx-io/src`, and `@sheetcraft/xlsx-io/dist` are implementation
details and are rejected by repository checks.
