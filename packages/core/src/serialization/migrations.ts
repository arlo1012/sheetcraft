import { WorkbookDomainError } from "../errors.js";
import {
  asArray,
  asRecord,
  CURRENT_SNAPSHOT_VERSION,
  failSnapshot,
  type UnknownRecord,
} from "./schema.js";

export const MIN_SUPPORTED_SNAPSHOT_VERSION = 115;

export type SnapshotMigration = (snapshot: UnknownRecord) => UnknownRecord;

export const SNAPSHOT_MIGRATIONS: ReadonlyMap<number, SnapshotMigration> = new Map([
  [115, migrateV115ToV116],
]);

function readOwnField(owner: object, key: string, path: string): unknown {
  const field = Object.getOwnPropertyDescriptor(owner, key);
  if (field && "value" in field) return field.value as unknown;
  if (key in owner) return failSnapshot(path, "Expected an own data field.");
  return undefined;
}

function rejectV116ChartSetting(container: unknown, key: string, path: string): void {
  if (container === undefined) return;
  const record = asRecord(container, path);
  const settingPath = `${path}.${key}`;
  if (key in record && readOwnField(record, key, settingPath) !== "none") {
    failSnapshot(settingPath, "An active chart setting requires snapshot version 116.");
  }
}

function migrateV115ToV116(snapshot: UnknownRecord): UnknownRecord {
  // The legacy V115 writer used the same document structure. Its reader reserved active error
  // bars and display units for V116, but allowed explicit "none" in lower-version snapshots.
  const sheets = asArray(readOwnField(snapshot, "sheets", "$.sheets"), "$.sheets");
  for (let sheetIndex = 0; sheetIndex < sheets.length; sheetIndex += 1) {
    const sheetPath = `$.sheets[${sheetIndex}]`;
    const sheet = asRecord(readOwnField(sheets, String(sheetIndex), sheetPath), sheetPath);
    const drawingsPath = `${sheetPath}.drawings`;
    const rawDrawings = readOwnField(sheet, "drawings", drawingsPath);
    if (rawDrawings === undefined) continue;
    const drawings = asArray(rawDrawings, drawingsPath);
    for (let index = 0; index < drawings.length; index += 1) {
      const path = `${drawingsPath}[${index}]`;
      const drawing = asRecord(readOwnField(drawings, String(index), path), path);
      if (readOwnField(drawing, "kind", `${path}.kind`) !== "chart") continue;
      const chartPath = `${path}.chart`;
      const chart = asRecord(readOwnField(drawing, "chart", chartPath), chartPath);
      const elementsPath = `${chartPath}.elements`;
      rejectV116ChartSetting(
        readOwnField(chart, "elements", elementsPath),
        "errorBars",
        elementsPath,
      );

      const formatPath = `${chartPath}.format`;
      const rawFormat = readOwnField(chart, "format", formatPath);
      if (rawFormat === undefined) continue;
      const format = asRecord(rawFormat, formatPath);
      for (const axis of ["valueAxis", "secondaryValueAxis"]) {
        const axisPath = `${formatPath}.${axis}`;
        rejectV116ChartSetting(readOwnField(format, axis, axisPath), "displayUnit", axisPath);
      }
    }
  }
  return { ...snapshot, version: 116 };
}

function unsupportedSnapshotVersion(version: unknown): never {
  throw new WorkbookDomainError(
    {
      code: "unsupported_snapshot_version",
      details: {
        version: typeof version === "string" || typeof version === "number" ? version : null,
      },
    },
    `Unsupported workbook snapshot version ${String(version)}.`,
  );
}

export function migrateWorkbookSnapshot(
  record: UnknownRecord,
  options?: {
    targetVersion?: number;
    migrations?: ReadonlyMap<number, SnapshotMigration>;
  },
): UnknownRecord {
  const targetVersion = options?.targetVersion ?? CURRENT_SNAPSHOT_VERSION;
  const migrations = options?.migrations ?? SNAPSHOT_MIGRATIONS;
  const version = record.version;

  if (
    typeof targetVersion === "number" &&
    Number.isInteger(targetVersion) &&
    version === targetVersion
  ) {
    return record;
  }

  if (
    typeof version === "number" &&
    Number.isInteger(version) &&
    typeof targetVersion === "number" &&
    Number.isInteger(targetVersion) &&
    version < targetVersion
  ) {
    for (let step = version; step < targetVersion; step += 1) {
      if (!migrations.has(step)) {
        unsupportedSnapshotVersion(version);
      }
    }
    let current = record;
    for (let step = version; step < targetVersion; step += 1) {
      const migrate = migrations.get(step);
      if (!migrate) {
        unsupportedSnapshotVersion(version);
      }
      current = migrate(current);
    }
    return current;
  }

  unsupportedSnapshotVersion(version);
}
