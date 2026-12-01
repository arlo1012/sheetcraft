import { describe, expect, test } from "vitest";
import {
  CURRENT_SNAPSHOT_VERSION,
  deserializeWorkbook,
  serializeWorkbook,
} from "../../serialization.js";
import {
  DEFAULT_COLUMN_WIDTH,
  getActiveSheet,
  getCellValue,
  setCellValue,
  setColumnWidth,
  setRowHeight,
} from "../../workbook.js";
import { createTestWorkbook } from "../helpers.js";

describe("single-version workbook snapshot compatibility", () => {
  test.each([1, 2, 3, 9, 43, 86, 115])("rejects legacy snapshot version V%s cleanly", (version) => {
    const current = serializeWorkbook(createTestWorkbook());
    expect(() => deserializeWorkbook({ ...current, version })).toThrow(
      expect.objectContaining({
        data: { code: "unsupported_snapshot_version", details: { version } },
      }),
    );
  });

  test("roundtrips CURRENT_SNAPSHOT_VERSION and defaults optional dimension fields cleanly", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    setCellValue(sheet, { row: 0, column: 0 }, "keep me");
    setRowHeight(sheet, 2, 36);
    setColumnWidth(sheet, 2, 140);
    const base = serializeWorkbook(workbook);
    expect(base.version).toBe(CURRENT_SNAPSHOT_VERSION);

    for (const mask of [1, 2, 3, 4, 5, 6, 7]) {
      const snapshot = structuredClone(base);
      const target = snapshot.sheets[0]!;
      target.hiddenRows = mask & 1 ? [3] : [];
      target.hiddenColumns = mask & 2 ? [4] : [];
      if (mask & 4) {
        target.defaultColumnWidth = 120;
      } else {
        delete target.defaultColumnWidth;
      }
      const restored = getActiveSheet(deserializeWorkbook(snapshot));
      expect(restored.hiddenRows).toEqual(new Set(mask & 1 ? [3] : []));
      expect(restored.hiddenColumns).toEqual(new Set(mask & 2 ? [4] : []));
      expect(restored.defaultColumnWidth).toBe(mask & 4 ? 120 : DEFAULT_COLUMN_WIDTH);
      expect(getCellValue(restored, { row: 0, column: 0 })).toBe("keep me");
    }
  });

  test.each([
    { hiddenRows: null },
    { hiddenColumns: "bad" },
    { defaultColumnWidth: null },
    { hiddenRows: [-1] },
    { hiddenColumns: [1.5] },
    { defaultColumnWidth: 0 },
  ])("does not silently discard an invalid supplied setting: %j", (dimensions) => {
    const snapshot = serializeWorkbook(createTestWorkbook());
    Object.assign(snapshot.sheets[0]!, dimensions);
    expect(() => deserializeWorkbook(snapshot)).toThrow();
  });
});
