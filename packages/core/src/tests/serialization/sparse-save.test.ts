import { expect, test } from "vitest";
import { deserializeWorkbook, serializeWorkbook } from "../../serialization.js";
import {
  createSheetSparseState,
  getActiveSheet,
  normalizeSheetSparseState,
  setCellContent,
  setCellNote,
  setCellStyle,
  setCellValue,
} from "../../workbook.js";
import { createTestWorkbook } from "../helpers.js";

test("serializing unsorted sparse cells detaches saved values and keeps their canonical order", () => {
  const workbook = createTestWorkbook();
  const sheet = getActiveSheet(workbook);
  const first = { row: 0, column: 2 };
  const last = { row: 100_000, column: 1 };
  setCellContent(sheet, last, { kind: "formula", formula: { source: "=C1" } });
  setCellNote(sheet, last, { text: "formula note" });
  setCellStyle(sheet, last, { bold: true });
  setCellValue(sheet, first, 23);

  const snapshot = serializeWorkbook(workbook);
  setCellValue(sheet, first, 99);
  setCellContent(sheet, last, { kind: "formula", formula: { source: "=D1" } });
  setCellNote(sheet, last, { text: "later note" });
  setCellStyle(sheet, last, { italic: true });

  expect(snapshot.sheets[0]!.cells).toEqual([
    { address: first, content: { kind: "literal", value: 23 } },
    {
      address: last,
      content: { kind: "formula", formula: { source: "=C1" } },
      note: { text: "formula note" },
      style: { bold: true },
    },
  ]);
  expect(serializeWorkbook(deserializeWorkbook(snapshot))).toEqual(snapshot);
});

test("sparse-state normalization still skips holes and rejects duplicate addresses", () => {
  const state = createSheetSparseState(getActiveSheet(createTestWorkbook()));
  const cell = { address: { row: 2, column: 1 }, content: { kind: "literal", value: 4 } as const };
  state.cells[3] = cell;
  expect(normalizeSheetSparseState(state).cells).toEqual([cell]);
  state.cells[5] = { ...cell };
  expect(() => normalizeSheetSparseState(state)).toThrow("duplicate cell 2:1");
});
