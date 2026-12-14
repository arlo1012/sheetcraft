# Sheetcraft Documentation Index

See the [repository README](../README.md) for project overview, workspace commands, module map, and package APIs.

## Architecture Decisions

- [ADR 0001: Workspace and Runtime Boundaries](architecture/0001-workspace-runtime-boundaries.md) — Monorepo package ownership and allowed dependency directions across Web, `@sheetcraft/sheet-engine`, `@sheetcraft/xlsx-io`, `@sheetcraft/core`, and `tools/compatibility-lab`.
- [ADR 0002: Web UI and TDesign](architecture/0002-web-ui-and-tdesign.md) — TDesign Vue usage, `--sheetcraft-*` semantic tokens, and shared adapter rules.
- [ADR 0003: Workbook and Sheet View State](architecture/0003-state-and-history.md) — Document state vs. session view state, command replay, and persistence lifecycle.
- [ADR 0004: Performance and Verification Gates](architecture/0004-performance-and-verification.md) — CI gates, sparse axis history, Worker verification, and production bundle budgets.
- [ADR 0005: Native Spreadsheet Ownership and Delivery Sequence](architecture/0005-native-spreadsheet-ownership.md) — First-party ownership of workbook state, formulas, and OOXML interchange.
- [ADR 0006: Workspace Events and Selection Tools](architecture/0006-workspace-extensions.md) — Command event bus, incremental invalidation, and scoped selection-tool grants.

## Core & Formula

- [Portable Core Consumers](portable-core.md) — Runtime-neutral contracts for `@sheetcraft/core`, `@sheetcraft/sheet-engine`, `@sheetcraft/xlsx-io`, commands, history, and strict `V116` snapshots.
- [Formula Foundation](formula-foundation.md) — Value/error/empty-text contracts, 1900/1904 date systems, A1 reference parsing, and historical baseline notes.
- [Formula Editing and Formula Tools](formula-editing.md) — Shared formula bar / in-cell draft session, function browser, completion, F2/F4 interactions, and Name Manager.
- [Formula Runtime](formula-runtime.md) — First-party evaluator, 240 registered functions across 11 categories, dynamic arrays, structured table references, calculation modes, and limits.
- [Formula Regression Matrix](formula-regression-matrix.md) — Per-function automated calculation and reference evidence across all 240 registered functions (companion data: [formula-regression-matrix.json](formula-regression-matrix.json)).
- [Formula and Excel Compatibility Plan](formula-excel-compatibility-plan.md) — _(Historical proposal)_ Initial 2026-09-05 design draft; third-party library-candidate sections are superseded by first-party Core formulas and native OOXML conversion.

## Rendering, Persistence & IO

- [Sheet Canvas Renderer](sheet-canvas-renderer.md) — Single-canvas Grid architecture, display snapshot invalidation, accessibility, and 100k-cell benchmark reproduction.
- [Saving and Recovery](workbook-persistence.md) — Local IndexedDB storage, autosave, multi-tab revision checks, local version history, and JSON import/export (`V116`).
- [XLSX IO](xlsx-io.md) — Runtime-neutral native OOXML import/export, Office encryption, compatibility diagnostics, ZIP/XML preflight, and remaining boundaries.
- [Native XLSX Migration](native-xlsx-migration.md) — Migration from third-party spreadsheet engines to the first-party OOXML codec in `packages/xlsx-io/src/native/`.
- [Native XLSX Verification Record](native-xlsx-verification.md) — Verification baseline, audit fixes, and interoperability status from the 2026-10-09 migration.
- [Native XLSX Pivot Aggregation Interoperability](native-xlsx-pivot-interop.md) — Investigation of multi-measure PivotTable export and LibreOffice Calc import behavior.
- [XLSX Helper Dependencies and Notices](third-party-xlsx.md) — Low-level helper dependencies (`fflate`, `fast-xml-parser`, `@noble/*`, `@scure/base`, `cfb`), SBOM/notices, and frozen external fixtures.
- [Images](images.md) — Cell and floating image insertion, transformations, asset storage, and XLSX/JSON boundaries.
- [Filtered Clipboard](filtered-clipboard.md) — Visible-row copy/paste, formula rebasing, atomic undo, and cut/merge restrictions.

## Web Standards & Engineering

- [Web UI Standards](standards/web-ui.md) — Reuse rules, typography, token surfaces, dialogs, ribbon composition, floating layers, and `check:web-ui` enforcement.
- [Web Component Contracts](web-components.md) — Ribbon actions (`RibbonButton`, `RibbonMenuButton`, `RibbonSplitButton`, `vIconAction`), menus (`MenuSurface`, `useMenu`, `useContextMenu`, `useSubmenu`), `FloatingPanelSurface`, and editor/i18n contracts.
- [Development Guide](development.md) — Package/module ownership table, feature workflow, localization, and `bun run dev` / Node test commands.
- [Quality Checks](ci.md) — Local regression runner (`ci:local`), browser smoke checks, and the full `bun run ci` gate.
- [Recovery Package](recovery/README.md) — Pinned source verification (`source-manifest-897addc.json`), recovery logs, and environment setup.

## Scoped Feature & Acceptance Archives

- **Feature Specs (`docs/features/`)**: Scoped behavior contracts for [Cell Styles](features/cell-styles.md), [Conditional Formatting](features/conditional-formatting.md), [Data Tools](features/data-tools.md), [Filter Conditions](features/filter-conditions.md), [Filter Panel](features/filter-panel.md), [Font Sources](features/font-sources.md), [Worksheet Page Views](features/page-views.md), and [Table Styles](features/table-styles.md).
- **Insert-Ribbon Scope (`docs/insert/`)**: Insert parity overview ([wps-alignment.md](insert/wps-alignment.md), [current-scope-20261010.md](insert/current-scope-20261010.md)), [Pictures](insert/pictures.md) (plus `picture-current-scope.md`, `picture-annotations.md`, `picture-arrangement-and-original-reset.md`, `picture-cell-conversion.md`, `picture-cell-insertion.md`, `picture-owned-cut.md`, `picture-shape-crop.md`, `picture-source-formats.md`), [Charts](insert/chart-current-scope.md) (plus `native-bar-charts.md`, `native-column-charts.md`, `native-line-charts.md`, `native-pivotchart-export.md`, `native-pivotchart-import.md`), [Shapes](insert/shape-current-scope.md), [Text Boxes](insert/textbox-current-scope.md), [WordArt](insert/wordart-current-scope.md), [Equations](insert/equation-current-scope.md), [Symbols](insert/symbols.md), [Pivot Manual Member Order](insert/pivot-manual-member-order.md), and [Table-Backed Pivots](insert/table-backed-pivots.md).
- **Compatibility Catalogs (`docs/compatibility/`)**: [Compatibility Catalogs README](compatibility/README.md), [function-inventory.json](compatibility/function-inventory.json), and [feature-inventory.json](compatibility/feature-inventory.json).
- **Acceptance Reports (`docs/acceptance/`)**: Scoped runtime and application verification reports (for example [Sheet Runtime Acceptance](acceptance/sheet-runtime.md), [App Checkpoint 2026-10-10](acceptance/app-checkpoint-20261010.md), [Insert & Print 2026-11-07](acceptance/insert-print-20261107.md), [Calculated Columns 2026-10-11](acceptance/calculated-columns-20261011.md), and archived screenshots/logs in `docs/acceptance/evidence/`).
- **Handoff Archives (`docs/handoff/`)**: Historical checkpoint handoff packages ([2026-10-10](handoff/2026-10-10/README.md) and [2026-10-11](handoff/2026-10-11/wip-export-warnings/README.md)).
