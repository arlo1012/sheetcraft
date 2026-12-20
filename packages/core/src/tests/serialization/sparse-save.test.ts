import { expect, test } from "vitest";
import { deserializeWorkbook, serializeWorkbook } from "../../serialization.js";
import {
  createSheet,
  createSheetSparseState,
  getActiveSheet,
  normalizeSheetSparseState,
  replaceSheetSparseState,
  setCellHyperlink,
  setCellNamedStyle,
  setCellContent,
  setCellNote,
  setCellStyle,
  setCellValue,
} from "../../workbook.js";
import { createTestWorkbook } from "../helpers.js";

test("detaches sparse cell payloads from both the source and the restore input", () => {
  const sheet = createSheet("Sheet 1", "s1");
  const target = createSheet("Sheet 2", "s2");
  const address = { row: 2, column: 4 };
  setCellNamedStyle(sheet, address, { bold: true }, { styleId: "accent", includes: ["font"] });
  setCellHyperlink(sheet, address, { target: "#Sheet2!B3" });
  setCellContent(sheet, address, { kind: "formula", formula: { source: "=A1+1" } });
  const input = createSheetSparseState(sheet);
  const expected = structuredClone(input.cells);
  expect(replaceSheetSparseState(target, input)).toBe(true);
  const cell = input.cells[0]!;
  delete cell.style!.bold;
  cell.namedStyle!.includes.length = 0;
  cell.hyperlink!.target = "#A2";
  if (cell.content?.kind !== "formula") throw new Error("Missing formula");
  cell.content.formula.source = "=0";
  expect(createSheetSparseState(sheet).cells).toEqual(expected);
  expect(createSheetSparseState(target).cells).toEqual(expected);
  const source = sheet.cells.get("2:4")!;
  const restored = target.cells.get("2:4")!;
  expect(restored).not.toHaveProperty("address");
  expect(source.style).not.toBe(restored.style);
  expect(source.content).not.toBe(restored.content);
});

test("restoring plain and note-only cells keeps only the fields present in each payload", () => {
  const workbook = createTestWorkbook();
  const sheet = getActiveSheet(workbook);
  setCellValue(sheet, { row: 1, column: 0 }, 0);
  setCellValue(sheet, { row: 2, column: 0 }, false);
  setCellNote(sheet, { row: 3, column: 0 }, { text: "standalone" });
  const snapshot = serializeWorkbook(workbook);
  const restored = getActiveSheet(deserializeWorkbook(snapshot));
  expect([...restored.cells]).toStrictEqual([
    ["1:0", { content: { kind: "literal", value: 0 } }],
    ["2:0", { content: { kind: "literal", value: false } }],
    ["3:0", { note: { text: "standalone" } }],
  ]);
  const target = createSheet("Copy", "copy");
  replaceSheetSparseState(target, createSheetSparseState(sheet));
  expect([...target.cells]).toStrictEqual([...restored.cells]);
});

test("an invalid map key cannot alias a different cell in a sparse snapshot", () => {
  const sheet = getActiveSheet(createTestWorkbook());
  setCellValue(sheet, { row: 1, column: 2 }, 1);
  sheet.cells.set("01:2", { content: { kind: "literal", value: 2 } });
  expect(() => createSheetSparseState(sheet)).toThrow("Invalid sheet cell key");
});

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
