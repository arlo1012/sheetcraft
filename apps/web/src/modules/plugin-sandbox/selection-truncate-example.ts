import type { SelectionPluginManifest } from "./manifest";

export const selectionTruncateExample = JSON.stringify(
  {
    format: "sheetcraft.selection-plugin",
    manifestVersion: 1,
    id: "selection-truncate",
    version: "1.0.0",
    name: "Preview truncation",
    permissions: ["selection:preview:truncate"],
    program: { kind: "truncate" },
  } satisfies SelectionPluginManifest,
  null,
  2,
);
