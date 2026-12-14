# ADR 0001: Workspace and Runtime Boundaries

Status: accepted (monorepo migration completed)

## Context

The workbook engine is consumed by the Vue Web application, other
frontends, workers, and server runtimes. The workspace separates the Web
application, runtime-neutral packages, and the compatibility regression harness
with automated boundary enforcement (`bun run check:boundaries`).

## Decision

Use a Bun workspace with these ownership boundaries:

- `apps/web` owns the Vue 3 and TDesign application.
- `packages/core` publishes `@sheetcraft/core` and owns workbook state, commands,
  history, serialization, formula runtime, styles, input rules, queries, and
  domain errors.
- `packages/sheet-engine` publishes `@sheetcraft/sheet-engine` and owns headless
  Sheet geometry, selection, view state, layout, and interaction contracts.
- `packages/xlsx-io` publishes `@sheetcraft/xlsx-io` and owns runtime-neutral
  first-party OOXML conversion, compatibility diagnostics, and Office
  encryption/decryption.
- `tools/compatibility-lab` is a private development workspace consuming public
  `@sheetcraft/core` and `@sheetcraft/xlsx-io` build outputs; it is never
  imported by product runtime.

The allowed dependency direction is:

```text
apps/web -> @sheetcraft/sheet-engine -> @sheetcraft/core
apps/web -> @sheetcraft/xlsx-io ------> @sheetcraft/core
apps/web -------------------------> @sheetcraft/core
worker/server/other frontend -----> @sheetcraft/core, @sheetcraft/xlsx-io
tools/compatibility-lab ----------> @sheetcraft/core, @sheetcraft/xlsx-io
```

`@sheetcraft/core`, `@sheetcraft/sheet-engine`, and `@sheetcraft/xlsx-io`
target ES2022 and are tested without DOM libraries. They must not import Vue,
TDesign, application i18n, browser storage, clipboard APIs, or network clients.
Runtime capabilities such as ID generation are supplied through explicit ports
when deterministic or portable behavior matters.

Package entrypoints expose thin, explicit subpath APIs. Application code must
not deep-import package implementation files. Package build output is ESM with
TypeScript declarations. Packages remain private until a release and registry
policy is accepted, while retaining a publishable layout.

## Consequences

- Web-only effects stay in adapters even when their data types originate in a
  package.
- Public commands and snapshots use serializable data contracts.
- Internal Maps may remain for performance, but snapshots use versioned DTOs.
- Root scripts orchestrate package and application checks.
