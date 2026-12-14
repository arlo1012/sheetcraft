import { WorkbookDomainError } from "../errors.js";
import { CURRENT_SNAPSHOT_VERSION, type UnknownRecord } from "./schema.js";

export const MIN_SUPPORTED_SNAPSHOT_VERSION = CURRENT_SNAPSHOT_VERSION;

export type SnapshotMigration = (snapshot: UnknownRecord) => UnknownRecord;

export const SNAPSHOT_MIGRATIONS: ReadonlyMap<number, SnapshotMigration> = new Map();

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
