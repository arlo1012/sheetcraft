# Quality Checks

Run checks from the workspace root with the Bun version in `packageManager` and
a Node version supported by the root `package.json`. Install dependencies once
with `bun install --frozen-lockfile`. Subsequent checks run locally without a
hosted CI service, credentials or a Git hook.

## Local regression

With dependencies installed, run `node scripts/regression/local-ci.mjs` directly
for the quick checks. Add `--browser` to build with Vite and exercise the local
production UI. Both commands use the installed Node modules and work without
Bun on PATH. The optional `--full` flag requires Bun for the shared gate.

| Command                             | Scope                                                       |
| ----------------------------------- | ----------------------------------------------------------- |
| `bun run ci:local`                  | Build the public packages and run focused regression tests. |
| `bun run ci:local --browser`        | Add a production Web build and a local browser check.       |
| `bun run ci:local --full`           | Run the complete `bun run ci` gate with local reporting.    |
| `bun run ci:local --full --browser` | Reuse the full gate's Web build for the browser check.      |

Quick mode checks cell editing, incremental formula recalculation, paste,
undo/redo, selection and geometry, XLSX round trips, autosave, recovery and
workbook history. The [SR-03](acceptance/sheet-runtime.md) test pastes both
formula inputs together and checks the results 30, 59 and 28 through undo and
redo. The runner uses explicit file filters and up to three Vitest workers per
workspace. When moving tests, update the file list in
[local-ci.mjs](../scripts/regression/local-ci.mjs).
Run `bun run test:ci-local` to test both scripts without opening a browser.

The first failing step stops the run and returns a nonzero exit code. Each run
writes to a separate ignored `test-results/ci-local/<run-id>/` directory. The
`[ci:local]` result line points to `summary.json`. It records the mode, browser flag,
start time, duration, status and exit code. Each executed step includes the
command arguments and a relative path to its combined stdout/stderr log. Full
mode records the shared gate as one step in `ci.log`.

## Browser check

`--browser` requires Node 22.12+ and an installed Chrome or Edge browser. It
starts a temporary Vite preview server on the loopback interface. Set
`SHEETCRAFT_BROWSER_PATH` to the local browser executable if discovery fails.
The check covers [SR-22](acceptance/sheet-runtime.md) keyboard editing,
entering SR-03 values separately with Enter, reopening a saved copy and
restoring an earlier version through the File menu.
Inspect `browser/report.json` and, when captured, `browser/failure.png`
inside the run directory. Run `node --test scripts/regression/browser.test.mjs`
to test the browser runner without launching a browser. See the
[browser guide](../scripts/regression/browser.md) for details.

## Full gate

`bun run ci` runs formatting, lint, strict types, all package and Web unit tests,
script unit tests (`bun run test:scripts`), architecture boundaries, offline
compatibility checks, public package imports, Worker smoke tests and production
bundle budgets. The Worker tests build for a browser target and execute in Bun's
Worker runtime.

Standalone Web runs via `bun run test:web` build the workspace packages first
(`bun run build:packages`) so Web tests consume current built exports, while
`bun run test` builds the packages once before running all package suites and Web
tests. `bun run test:scripts` executes `node --test scripts/performance/sheet-canvas.test.mts`
against those built `@sheetcraft/core` exports.

High-risk visible interaction changes also need browser verification as
described in [the development guide](development.md). Routine feature work
starts with the owning module's checks; the full CI gate remains the shared
integration check.
