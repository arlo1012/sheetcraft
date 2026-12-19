# Saving And Recovery

The File menu saves the current workbook locally, imports a Sheetcraft JSON file,
exports a JSON backup, reloads the browser's saved copy and opens Local version history. All feedback and
confirmation text is available in Chinese and English.

## Scope

Storage is local to this browser profile and origin (scheme, host, and port).
There is one current-workbook record, not a cloud account or document library.
Other devices, browsers, private sessions, and different development ports do
not share it. Clearing browser site data removes it. Export JSON for a separate
backup; local browser storage is not a durable backup service.

The Web adapter uses IndexedDB database `sheetcraft-workbook`, object store
`workbooks`, and key `current`. The envelope contains a storage revision, save
timestamp, and Core snapshot. Core remains independent of browser APIs.

| Stored document state                                                                                                         | Session-only state                                 |
| ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Cell values, formulas, cell images, notes, hyperlinks, sparklines                                                             | Selection, scrolling, editor drafts                |
| Cell styles, named styles, borders, number formats, dimensions, hidden rows/cols                                              | Undo/redo history, clipboard, format painter       |
| Sheet identities, names, order, active Sheet, tab properties (color, pinned, hidden, protected)                               | Search, floating panels, focus, transient feedback |
| Freeze settings, filters, merged ranges, floating images & framed pictures/groups                                             | Formula runtime/dependency caches                  |
| Drawings (charts, shapes, textboxes, WordArt, icons, equations), PivotTables, dashboards                                      | Table/style editor drafts                          |
| Conditional formatting, data validation, outline groups, subtotal/duplicate rules                                             | PivotTable style editor drafts                     |
| Page setup (paper, margins, scale, print area, breaks, headers/footers) & page decorations (backgrounds, watermarks, presets) | View mode, rulers, margin handles, white space     |
| Workbook date system, calculation settings, theme, defined names, explicit errors & empty text                                |                                                    |
| Structured tables, table filters, custom/default table & PivotTable styles, custom cell styles                                |                                                    |
| Sheet & workbook structure protection state and OOXML editing-protection password verifiers                                   |                                                    |

Formula results and derived visibility are rebuilt on load. Both the Grid and
formula bar are remounted on document replacement, even when Sheet IDs match.

Core writes `CURRENT_SNAPSHOT_VERSION` (`V116`, defined in
`packages/core/src/serialization/schema.ts`) and strictly validates `V116`
input. There is no automatic legacy snapshot migration; mismatched versions are
rejected with `unsupported_snapshot_version`.

`V116` snapshots persist each sheet's tab color, pinned, hidden, and protected
state, plus each sheet's paper, margins, print scale, print range, manual page
breaks, headers/footers (including first/odd/even variants and repeated-title
ranges), and page decorations. The footer groups pinned sheets first; hidden
sheets can be restored from All sheets, and at least one sheet must remain
visible. Creating a copy retains cell/image contents and tab color, with
protection, pinning, and hiding reset.

Sheet and workbook protection prevents disallowed content, formatting,
structure, filter, freeze, and object edits through Core commands. Selection,
navigation, copying, image preview, sheet management, and undo/redo remain
available where allowed. Persisted OOXML editing-protection password verifiers
(`structurePassword` and sheet protection hashes) act as editing guards across
snapshots and OOXML interchange; they do not implement user accounts or access
control, and are distinct from password-based file encryption used by XLSX
import/export. View mode, rulers, white-space visibility, and margin-handle
visibility remain session state. See
[Worksheet page views](features/page-views.md).

## Save And Restore

Startup validates the saved snapshot before replacing the initial workbook.
Editing controls are temporarily inert while loading or replacing a document.
Late reads cannot overwrite a newer local edit, and queued writes are serialized
so an older snapshot cannot finish after a newer one.

Document changes, including undo/redo and active-Sheet navigation, schedule a
save after 300 ms of inactivity. Selection and scroll changes do not save.
The File menu's Save action and Ctrl/Cmd+S first commit a pending Grid or formula
bar draft without moving the selection. IME composition must finish first.

The application also attempts to flush and save on page hiding and leaving,
and requests the browser's standard unload warning when unsaved content or a
draft remains. Browsers can skip unload events or terminate an IndexedDB write;
only the displayed "Saved locally" state confirms that a transaction finished.

## Local version history

Open **File → Local version history** and select a saved time and revision.
Confirm **Restore selected version** to replace the current workbook. The same
menu is available from **Resolve local document** if the current copy is
unreadable. After a crash, the editor first tries to open the last committed
copy. Earlier versions require explicit selection. Edits that never reached
IndexedDB cannot be recovered this way.

The browser keeps up to five earlier copies for this origin, shared across
document replacements. The first overwrite backs up the previous saved copy.
Further ordinary saves create a backup only when at least five minutes have
elapsed since the last checkpoint attempt. There is no background timer.
Confirmed import, replacement and restore can create an additional checkpoint
immediately. An earlier workbook may therefore remain accessible to anyone
using this browser profile. Clearing site data removes the current copy, its
history and local images. Export an independent JSON backup first.

The lightweight `history:index` lists the previous copies newest first.
`history:snapshot:<id>` stores the snapshot separately. The history update,
eviction, new current copy and storage revision commit together. When the
automatic backup runs out of space or the history index is unreadable, a
normal save can retry once without adding a checkpoint. This retry still
checks the stored revision. An explicit replacement or restore never retries
without its required backup.

Opening history flushes pending valid edits before listing the available
versions. Restore validates the selected snapshot, picture and shape support
and the availability of referenced image assets. The store rechecks both the
selected ID and the current revision inside the write transaction. A successful
restore creates a new revision and clears session undo and redo. A known broken
current snapshot is skipped when backing up. If another tab saved first, export
local edits and reload the current copy before trying again.

## Files And Failures

Export downloads `sheetcraft-workbook.json`: an image-free `V116` snapshot, or a
versioned (`version: 1`) portable envelope containing that `V116` snapshot and
every referenced image as base64.
Image blobs are stored separately in the `sheetcraft-image-assets` IndexedDB database.
Blobs are saved before document references and retained through undoable deletion.
Import accepts image-free `V116` snapshots and portable image envelopes wrapping
a `V116` snapshot. It validates and decodes all images, derives asset metadata
from the bytes, and remaps their IDs before storing them. It then asks for
confirmation. Invalid or unsupported files (including mismatched snapshot
versions, which fail with `unsupported_snapshot_version`) never replace the open
workbook. Canceling a valid import leaves both the document and saved copy
unchanged.

Snapshots require an explicit `dateSystem` (`1900` or `1904`) and preserve error
content separately from error-looking text and explicit empty strings. Formula
source remains raw text; computed values are not saved. Older builds cannot open
newer snapshot versions, so keep original backups when upgrading. See
[Formula Foundation](formula-foundation.md) for the model and serialization contract.

Confirmed import explicitly replaces both the current document and the local
record, including another tab's saved changes, and starts empty undo/redo history.
The browser store saves pending edits before importing, then commits the
replacement before switching the open document. A failed write leaves the
current workbook open. Custom stores without a history adapter keep their prior
behavior of opening the imported document and flagging unsaved changes on failure.

Ordinary saves use a revision comparison inside one IndexedDB read/write
transaction. If another tab has saved first, automatic saving pauses rather
than overwriting that newer record. Export current edits before confirming
Reload local copy, or explicitly import a chosen backup to replace it. Reload
never silently discards edits and reports missing or invalid saved data.

Unavailable storage, corrupt records, unsupported snapshots, and quota failures
produce actionable notices. The application does not delete corrupt records,
loop on failed writes, or claim unsaved changes are safe. Manual Save can retry
transient storage or quota errors. For a corrupt copy, try a previous local
version, import a valid backup or explicitly start a blank document.

## Verification

Focused unit tests cover save ordering, revision conflicts, late reads, lifecycle
disposal, confirmed replacement, invalid imports, pending edits, and IME. App
integration tests cover editor flush and same-ID document replacement. Real
browser verification is required for IndexedDB transactions, reload, download
and multi-tab behavior. The [local runner](../testing/README.md) uses a simulated transaction
store by default. The optional browser check runs in an isolated profile.
