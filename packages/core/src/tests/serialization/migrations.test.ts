import { readFileSync } from "node:fs";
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
  type WorkbookSnapshot,
} from "../../serialization.js";
import type { SheetChart } from "../../sheet-charts.js";
import { getActiveSheet, getCellValue, setCellValue } from "../../workbook.js";
import { createTestWorkbook } from "../helpers.js";

// Exported by the version-selecting serializer at 56116e74, before the V116-only refactor.
const legacyFixtureText = readFileSync(
  new URL("./fixtures/workbook-v115.json", import.meta.url),
  "utf8",
);

function readV115Fixture() {
  return JSON.parse(legacyFixtureText) as Omit<WorkbookSnapshot, "version"> & { version: 115 };
}

function chartFromV115Fixture(snapshot: ReturnType<typeof readV115Fixture>): SheetChart {
  const drawing = snapshot.sheets[0]?.drawings?.[0];
  if (drawing?.kind !== "chart") throw new Error("Expected the V115 fixture chart.");
  return drawing.chart;
}

describe("workbook snapshot migrations", () => {
  test("writes V116 and reads back to V115", () => {
    expect(MIN_SUPPORTED_SNAPSHOT_VERSION).toBe(115);
    expect(CURRENT_SNAPSHOT_VERSION).toBe(116);
    expect([...SNAPSHOT_MIGRATIONS.keys()]).toEqual([115]);
  });

  test("restores the original V115 export and writes its complete document as V116", () => {
    const snapshot = readV115Fixture();
    expect(snapshot.version).toBe(115);
    expect(chartFromV115Fixture(snapshot).elements?.trendline).toBe("linear");
    const before = JSON.stringify(snapshot);

    const restored = deserializeWorkbook(snapshot);
    const saved = serializeWorkbook(restored);

    expect(saved).toEqual({ ...snapshot, version: 116 });
    expect(JSON.stringify(snapshot)).toBe(before);
    expect(serializeWorkbook(deserializeWorkbook(saved))).toEqual(saved);
  });

  test("preserves explicit inactive error bars and display units from a V115 snapshot", () => {
    const snapshot = readV115Fixture();
    const chart = chartFromV115Fixture(snapshot);
    chart.elements = { ...chart.elements, errorBars: "none" };
    chart.format = { valueAxis: { displayUnit: "none" } };

    expect(serializeWorkbook(deserializeWorkbook(snapshot))).toEqual({ ...snapshot, version: 116 });
  });

  test.each([
    [{ elements: { trendline: "linear", errorBars: "percentage" } }, "elements.errorBars"],
    [{ format: { valueAxis: { displayUnit: "thousands" } } }, "format.valueAxis.displayUnit"],
    [
      { format: { secondaryValueAxis: { displayUnit: "millions" } } },
      "format.secondaryValueAxis.displayUnit",
    ],
  ] satisfies [Partial<SheetChart>, string][])(
    "rejects active V116 chart settings in a V115 snapshot (%j)",
    (settings, path) => {
      const snapshot = readV115Fixture();
      Object.assign(chartFromV115Fixture(snapshot), settings);
      const before = JSON.stringify(snapshot);

      expect(() => deserializeWorkbook(snapshot)).toThrowError(
        expect.objectContaining({
          data: expect.objectContaining({
            code: "invalid_snapshot",
            details: expect.objectContaining({ path: `$.sheets[0].drawings[0].chart.${path}` }),
          }),
        }),
      );
      expect(JSON.stringify(snapshot)).toBe(before);
    },
  );

  test("rejects malformed workbooks after migrating without changing the original snapshot", () => {
    const snapshot = { ...readV115Fixture(), activeSheetId: "missing-sheet" };
    const before = JSON.stringify(snapshot);

    expect(() => deserializeWorkbook(snapshot)).toThrowError(
      expect.objectContaining({
        data: expect.objectContaining({
          code: "invalid_snapshot",
          details: expect.objectContaining({ path: "$.activeSheetId" }),
        }),
      }),
    );
    expect(JSON.stringify(snapshot)).toBe(before);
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

  test.each([1, 2, 114, 117, "115", "116", null])(
    "rejects unavailable versions (%j) without changing the original snapshot",
    (version) => {
      const snapshot = { ...readV115Fixture(), version };
      const before = JSON.stringify(snapshot);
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

      expect(() => deserializeWorkbook(snapshot)).toThrowError(
        expect.objectContaining<Partial<WorkbookDomainError>>({
          data: {
            code: "unsupported_snapshot_version",
            details: { version: expectedDetail },
          },
        }),
      );
      expect(JSON.stringify(snapshot)).toBe(before);
    },
  );
});
