export const SELECTION_PLUGIN_PERMISSION = "selection:read:numbers";
export const SELECTION_TRUNCATE_PERMISSION = "selection:preview:truncate";
export const SELECTION_PLUGIN_METRICS = ["count", "sum", "min", "max", "mean"] as const;
export const MAX_SELECTION_NUMBERS = 100;
export const PLUGIN_PROTOCOL_VERSION = 1;

export type SelectionPluginMetric = (typeof SELECTION_PLUGIN_METRICS)[number];

type ManifestMetadata = Readonly<{
  format: "sheetcraft.selection-plugin";
  manifestVersion: 1;
  id: string;
  version: string;
  name: string;
}>;

export type SelectionTruncateRequest = Readonly<{ kind: "truncate" }>;

export type SelectionPluginManifest = ManifestMetadata &
  (
    | Readonly<{
        permissions: readonly [typeof SELECTION_PLUGIN_PERMISSION];
        program: Readonly<{ kind: "statistics"; metrics: readonly SelectionPluginMetric[] }>;
      }>
    | Readonly<{
        permissions: readonly [typeof SELECTION_TRUNCATE_PERMISSION];
        program: SelectionTruncateRequest;
      }>
  );

export type PluginSandboxErrorCode =
  | "invalid-manifest"
  | "unsupported-manifest-version"
  | "unauthorized"
  | "invalid-selection"
  | "busy"
  | "disabled"
  | "aborted"
  | "timeout"
  | "unavailable"
  | "unsupported-protocol"
  | "invalid-protocol"
  | "numeric-overflow";

export class PluginSandboxError extends Error {
  constructor(readonly code: PluginSandboxErrorCode) {
    super(`Selection plug-in: ${code}`);
    this.name = "PluginSandboxError";
  }
}

export function exactRecord(
  value: unknown,
  keys: readonly string[],
): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return (
    (prototype === Object.prototype || prototype === null) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function invalidManifest(): never {
  throw new PluginSandboxError("invalid-manifest");
}

export function parseSelectionPluginManifest(json: string): SelectionPluginManifest {
  if (
    typeof json !== "string" ||
    json.length > 4096 ||
    new TextEncoder().encode(json).length > 4096
  )
    return invalidManifest();
  let value: unknown;
  try {
    value = JSON.parse(json) as unknown;
  } catch {
    return invalidManifest();
  }
  if (
    !exactRecord(value, [
      "format",
      "manifestVersion",
      "id",
      "version",
      "name",
      "permissions",
      "program",
    ]) ||
    value.format !== "sheetcraft.selection-plugin"
  )
    return invalidManifest();
  if (value.manifestVersion !== 1) throw new PluginSandboxError("unsupported-manifest-version");
  const { id, version, name, permissions, program } = value;
  if (
    typeof id !== "string" ||
    !/^[a-z0-9][a-z0-9.-]{0,63}$/u.test(id) ||
    typeof version !== "string" ||
    version.length > 64 ||
    !/^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u.test(
      version,
    ) ||
    typeof name !== "string" ||
    name.length > 80 ||
    !name.trim() ||
    /[\p{Cc}\p{Cf}]/u.test(name) ||
    !Array.isArray(permissions) ||
    permissions.length !== 1
  ) {
    return invalidManifest();
  }
  const metadata: ManifestMetadata = {
    format: "sheetcraft.selection-plugin",
    manifestVersion: 1,
    id,
    version,
    name: name.trim(),
  };
  if (
    permissions[0] === SELECTION_TRUNCATE_PERMISSION &&
    exactRecord(program, ["kind"]) &&
    program.kind === "truncate"
  ) {
    return Object.freeze({
      ...metadata,
      permissions: Object.freeze([SELECTION_TRUNCATE_PERMISSION] as const),
      program: Object.freeze({ kind: "truncate" }),
    });
  }
  if (
    permissions[0] !== SELECTION_PLUGIN_PERMISSION ||
    !exactRecord(program, ["kind", "metrics"]) ||
    program.kind !== "statistics" ||
    !Array.isArray(program.metrics) ||
    program.metrics.length === 0 ||
    program.metrics.length > SELECTION_PLUGIN_METRICS.length
  ) {
    return invalidManifest();
  }
  const metrics: SelectionPluginMetric[] = [];
  for (const metric of program.metrics) {
    if (
      !SELECTION_PLUGIN_METRICS.includes(metric as SelectionPluginMetric) ||
      metrics.includes(metric as SelectionPluginMetric)
    )
      return invalidManifest();
    metrics.push(metric as SelectionPluginMetric);
  }
  return Object.freeze({
    ...metadata,
    permissions: Object.freeze([SELECTION_PLUGIN_PERMISSION] as const),
    program: Object.freeze({ kind: "statistics", metrics: Object.freeze(metrics) }),
  });
}
