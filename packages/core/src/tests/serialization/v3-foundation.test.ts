import { describe, expect, test } from "vitest";
import {
  createFormulaError,
  FORMULA_ERROR_TOKENS,
  type FormulaErrorCode,
} from "../../formula/types.js";
import {
  CURRENT_SNAPSHOT_VERSION,
  deserializeSheet,
  deserializeWorkbook,
  serializeSheet,
  serializeWorkbook,
} from "../../serialization.js";
import {
  getActiveSheet,
  getCellContent,
  setCellContent,
  setSheetMetadata,
} from "../../workbook.js";
import { createTestWorkbook } from "../helpers.js";

describe("formula and image foundation snapshots", () => {
  test("writes CURRENT_SNAPSHOT_VERSION with date system, typed errors, empty text, raw sources and metadata", () => {
    const workbook = createTestWorkbook();
    workbook.dateSystem = "1904";
    const sheet = getActiveSheet(workbook);
    Object.keys(FORMULA_ERROR_TOKENS).forEach((code, row) => {
      setCellContent(
        sheet,
        { row, column: 0 },
        { kind: "error", error: createFormulaError(code as FormulaErrorCode) },
      );
    });
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "literal", value: "" });
    setCellContent(sheet, { row: 1, column: 1 }, { kind: "literal", value: "#N/A" });
    setCellContent(
      sheet,
      { row: 2, column: 1 },
      { kind: "formula", formula: { source: "= SUM( $a$1 , B2 ) " } },
    );
    setSheetMetadata(sheet, {
      freezePanes: { rows: 1, columns: 2 },
      mergedCells: [],
      filter: {
        range: { start: { row: 0, column: 0 }, end: { row: 15, column: 1 } },
        columns: [{ column: 0, allowedValues: [{ kind: "error", code: "NA" }] }],
      },
    });
    const snapshot = serializeWorkbook(workbook);
    const restored = deserializeWorkbook(JSON.parse(JSON.stringify(snapshot)));
    expect(snapshot.version).toBe(CURRENT_SNAPSHOT_VERSION);
    expect(snapshot.dateSystem).toBe("1904");
    expect(serializeWorkbook(restored)).toEqual(snapshot);
    expect(getCellContent(getActiveSheet(restored), { row: 0, column: 1 })).toEqual({
      kind: "literal",
      value: "",
    });
    expect(getCellContent(getActiveSheet(restored), { row: 15, column: 1 })).toBeNull();
    expect(serializeSheet(deserializeSheet(serializeSheet(sheet)))).toEqual(snapshot.sheets[0]);
    const restoredError = getActiveSheet(restored).cells.get("0:0")?.content;
    if (restoredError?.kind === "error") restoredError.error.code = "REF";
    expect(serializeWorkbook(workbook)).toEqual(snapshot);
    expect(JSON.stringify(snapshot)).not.toContain("computed");
  });

  test("rejects unsupported date systems and malformed error content with a path", () => {
    const snapshot = serializeWorkbook(createTestWorkbook());
    for (const dateSystem of [undefined, null, 1900, "1901"]) {
      expect(() => deserializeWorkbook({ ...snapshot, dateSystem })).toThrow(
        expect.objectContaining({
          data: expect.objectContaining({
            code: "invalid_snapshot",
            details: expect.objectContaining({ path: "$.dateSystem" }),
          }),
        }),
      );
    }
    for (const error of [
      { kind: "formula-error", code: "UNKNOWN" },
      { kind: "other", code: "NA" },
      null,
    ]) {
      const invalid = structuredClone(snapshot);
      Object.assign(invalid.sheets[0]!, {
        cells: [{ address: { row: 0, column: 0 }, content: { kind: "error", error } }],
      });
      expect(() => deserializeWorkbook(invalid)).toThrow(
        expect.objectContaining({
          data: expect.objectContaining({ code: "invalid_snapshot" }),
        }),
      );
    }
  });

  test("rejects legacy pre-current snapshot versions cleanly", () => {
    const current = serializeWorkbook(createTestWorkbook());
    for (const version of [1, 2, 3, CURRENT_SNAPSHOT_VERSION - 1]) {
      expect(() => deserializeWorkbook({ ...current, version })).toThrow(
        expect.objectContaining({
          data: { code: "unsupported_snapshot_version", details: { version } },
        }),
      );
    }
  });
});
