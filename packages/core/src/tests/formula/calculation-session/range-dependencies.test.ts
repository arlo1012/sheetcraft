import { describe, expect, test } from "vitest";
import { DependencyGraph } from "../../../formula/calculation-session.js";
import { MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from "../../../sheet-limits.js";

const at = (row: number, column: number) => ({ row, column });
const sheetId = "data|sheet:1";
const cell = (row: number, column: number) => ({ sheetId, address: at(row, column) });
const key = (row: number, column: number) => `${sheetId}|${row}:${column}`;
const range = (row: number, column: number, lastRow = row, lastColumn = column) => ({
  sheetId,
  start: at(row, column),
  end: at(lastRow, lastColumn),
});

describe("indexed formula range dependencies", () => {
  test("follows ranges, direct references and projections transitively in both directions", () => {
    const graph = new DependencyGraph();
    graph.updateFormula(key(1, 0), [], [range(0, 0)], false, []);
    graph.updateFormula(key(2, 0), [cell(1, 0)], [], false, [key(2, 1), key(2, 2)]);
    graph.updateFormula("other|0:0", [], [range(2, 1, 2, 2)], false, []);
    graph.updateFormula(
      "other|1:0",
      [],
      [{ sheetId: "other", start: at(0, 0), end: at(0, 0) }],
      false,
      [],
    );
    const downstream = [key(2, 0), key(2, 1), key(2, 2), "other|0:0", "other|1:0"];
    expect(graph.collectDirty([cell(0, 0)])).toEqual(
      new Set([key(0, 0), key(1, 0), ...downstream]),
    );
    expect(graph.collectDirty([cell(2, 1)])).toEqual(new Set(downstream));
    graph.removeFormula(key(2, 0));
    expect(graph.collectDirty([cell(2, 1)])).toEqual(
      new Set([key(2, 1), "other|0:0", "other|1:0"]),
    );
    graph.updateFormula(key(2, 2), [], [], true, []);
    expect(graph.collectDirty([])).toEqual(new Set([key(2, 2), "other|0:0", "other|1:0"]));
  });

  test("checks exact overlap inside shared blocks and supports reversed, whole-axis edits", () => {
    const graph = new DependencyGraph();
    const lastRow = MAX_SHEET_ROWS - 1,
      lastColumn = MAX_SHEET_COLUMNS - 1;
    graph.updateFormula("out|0:0", [], [range(1, 3, 1, 5)], false, []);
    graph.updateFormula("out|1:0", [], [range(1, 2, 1, 4)], false, []);
    graph.updateFormula("out|2:0", [], [range(0, lastColumn, lastRow)], false, []);
    graph.updateFormula("out|3:0", [], [range(lastRow, lastColumn, lastRow, 0)], false, []);
    expect(graph.collectDirty([cell(1, 2), cell(1, 5)])).toEqual(
      new Set([key(1, 2), key(1, 5), "out|0:0", "out|1:0"]),
    );
    expect(graph.collectDirty([cell(1, 0)])).toEqual(new Set([key(1, 0)]));
    expect(
      graph.collectDirty([], [{ sheetId, range: range(lastRow, lastColumn, 0, lastColumn) }]),
    ).toEqual(new Set(["out|2:0", "out|3:0"]));
    expect(graph.collectDirty([], [{ sheetId, range: range(0, 0, lastRow, lastColumn) }])).toEqual(
      new Set(["out|0:0", "out|1:0", "out|2:0", "out|3:0"]),
    );
  });

  test("updates the batch estimate and touches only the relevant columns on a wide row", () => {
    const graph = new DependencyGraph();
    let reads = 0;
    for (let i = 0; i < 4096; i++) {
      const input = range(0, i);
      graph.updateFormula(
        `out|${i}:0`,
        [],
        [
          {
            ...input,
            get start() {
              reads++;
              return input.start;
            },
          },
        ],
        false,
        [],
      );
    }
    expect(graph.shouldTargetCells(4096)).toBe(true);
    reads = 0;
    graph.updateFormula("out|3:0", [], [range(0, 4)], false, []);
    expect(graph.collectDirty([cell(0, 3)])).toEqual(new Set([key(0, 3)]));
    expect(graph.collectDirty([cell(0, 4)])).toEqual(new Set([key(0, 4), "out|3:0", "out|4:0"]));
    expect(reads).toBeLessThan(16);
    graph.clear();
    expect(graph.collectDirty([cell(0, 4)])).toEqual(new Set([key(0, 4)]));
    for (let i = 0; i < 100; i++) graph.updateFormula(`out|${i}:0`, [], [range(0, 4)], false, []);
    expect(graph.shouldTargetCells(100)).toBe(false);
    for (let i = 0; i < 100; i++) graph.updateFormula(`out|${i}:0`, [], [], false, []);
    expect(graph.shouldTargetCells(100)).toBe(true);
  });
});
