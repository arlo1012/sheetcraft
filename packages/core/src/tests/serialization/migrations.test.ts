import { describe, expect, test, vi } from "vitest";
import { WorkbookDomainError } from "../../errors.js";
import {
  CURRENT_SNAPSHOT_VERSION,
  MIN_SUPPORTED_SNAPSHOT_VERSION,
  SNAPSHOT_MIGRATIONS,
  deserializeWorkbook,
  migrateWorkbookSnapshot,
  serializeWorkbook,
  type SnapshotMigration,
} from "../../serialization.js";
import { getActiveSheet, getCellValue, setCellValue } from "../../workbook.js";
import { createTestWorkbook } from "../helpers.js";

describe("workbook snapshot migrations", () => {
  test("exports current V116 floor and empty default migration map", () => {
    expect(MIN_SUPPORTED_SNAPSHOT_VERSION).toBe(CURRENT_SNAPSHOT_VERSION);
    expect(CURRENT_SNAPSHOT_VERSION).toBe(116);
    expect(SNAPSHOT_MIGRATIONS.size).toBe(0);
  });

  test("returns the input record unchanged when version matches targetVersion", () => {
    const snapshot = serializeWorkbook(createTestWorkbook()) as unknown as Record<string, unknown>;
    expect(migrateWorkbookSnapshot(snapshot)).toBe(snapshot);

    const custom = { version: 120, marker: "unchanged" };
    expect(migrateWorkbookSnapshot(custom, { targetVersion: 120 })).toBe(custom);
  });

  test("executes multi-step migration chains sequentially without mutating the source record", () => {
    const stepsExecuted: number[] = [];
    const migrations = new Map<number, SnapshotMigration>([
      [
        114,
        (snapshot) => {
          stepsExecuted.push(114);
          return { ...snapshot, version: 115, step114: true };
        },
      ],
      [
        115,
        (snapshot) => {
          stepsExecuted.push(115);
          return { ...snapshot, version: 116, step115: snapshot.step114 === true };
        },
      ],
    ]);

    const workbook = createTestWorkbook();
    setCellValue(getActiveSheet(workbook), { row: 0, column: 0 }, "migrated-value");
    const v116 = serializeWorkbook(workbook);
    const v114 = { ...v116, version: 114 } as unknown as Record<string, unknown>;

    const migrated = migrateWorkbookSnapshot(v114, {
      targetVersion: CURRENT_SNAPSHOT_VERSION,
      migrations,
    });

    expect(stepsExecuted).toEqual([114, 115]);
    expect(v114.version).toBe(114);
    expect(v114).not.toHaveProperty("step114");
    expect(migrated).toMatchObject({
      version: CURRENT_SNAPSHOT_VERSION,
      step114: true,
      step115: true,
    });

    const restored = deserializeWorkbook(migrated);
    expect(getCellValue(getActiveSheet(restored), { row: 0, column: 0 })).toBe("migrated-value");
  });

  test("rejects chains with any missing step before executing earlier steps", () => {
    const step114 = vi.fn((snapshot: Record<string, unknown>) => ({
      ...snapshot,
      version: 115,
    }));
    const migrations = new Map<number, SnapshotMigration>([[114, step114]]);

    expect(() =>
      migrateWorkbookSnapshot(
        { version: 114 },
        { targetVersion: CURRENT_SNAPSHOT_VERSION, migrations },
      ),
    ).toThrowError(
      expect.objectContaining<Partial<WorkbookDomainError>>({
        data: { code: "unsupported_snapshot_version", details: { version: 114 } },
      }),
    );
    expect(step114).not.toHaveBeenCalled();

    const step115 = vi.fn((snapshot: Record<string, unknown>) => ({
      ...snapshot,
      version: 116,
    }));
    const gapAtStart = new Map<number, SnapshotMigration>([[115, step115]]);

    expect(() =>
      migrateWorkbookSnapshot(
        { version: 114 },
        { targetVersion: CURRENT_SNAPSHOT_VERSION, migrations: gapAtStart },
      ),
    ).toThrowError(
      expect.objectContaining<Partial<WorkbookDomainError>>({
        data: { code: "unsupported_snapshot_version", details: { version: 114 } },
      }),
    );
    expect(step115).not.toHaveBeenCalled();
  });

  test.each([
    [CURRENT_SNAPSHOT_VERSION + 1, CURRENT_SNAPSHOT_VERSION + 1],
    [9999, 9999],
    ["116", "116"],
    [115.5, 115.5],
    [null, null],
    [undefined, null],
    [true, null],
    [{}, null],
  ])("rejects future and invalid snapshot version %j", (version, expectedDetail) => {
    const migrations = new Map<number, SnapshotMigration>([
      [115, (snapshot) => ({ ...snapshot, version: 116 })],
    ]);

    expect(() =>
      migrateWorkbookSnapshot({ version }, { targetVersion: CURRENT_SNAPSHOT_VERSION, migrations }),
    ).toThrowError(
      expect.objectContaining<Partial<WorkbookDomainError>>({
        data: {
          code: "unsupported_snapshot_version",
          details: { version: expectedDetail as string | number | null },
        },
      }),
    );
  });

  test("rejects NaN snapshot version as unsupported_snapshot_version", () => {
    let caught: unknown;
    try {
      migrateWorkbookSnapshot({ version: Number.NaN });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(WorkbookDomainError);
    expect((caught as WorkbookDomainError).data.code).toBe("unsupported_snapshot_version");
  });

  test.each([1, 2, 115, 117, "116", null])(
    "preserves strict default V116 rejection for version %j",
    (version) => {
      const current = serializeWorkbook(createTestWorkbook());
      const expectedDetail =
        typeof version === "string" || typeof version === "number" ? version : null;

      expect(() => migrateWorkbookSnapshot({ version })).toThrowError(
        expect.objectContaining<Partial<WorkbookDomainError>>({
          data: {
            code: "unsupported_snapshot_version",
            details: { version: expectedDetail },
          },
        }),
      );

      expect(() => deserializeWorkbook({ ...current, version })).toThrowError(
        expect.objectContaining<Partial<WorkbookDomainError>>({
          data: {
            code: "unsupported_snapshot_version",
            details: { version: expectedDetail },
          },
        }),
      );
    },
  );
});
