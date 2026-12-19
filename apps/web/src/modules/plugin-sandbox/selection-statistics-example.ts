import type { SelectionPluginManifest } from "./manifest";

export const selectionStatisticsExample = JSON.stringify(
  {
    format: "sheetcraft.selection-plugin",
    manifestVersion: 1,
    id: "selection-statistics",
    version: "1.0.0",
    name: "Selection statistics",
    permissions: ["selection:read:numbers"],
    program: { kind: "statistics", metrics: ["count", "sum", "min", "max", "mean"] },
  } satisfies SelectionPluginManifest,
  null,
  2,
);
