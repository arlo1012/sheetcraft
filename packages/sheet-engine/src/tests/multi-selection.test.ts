import { describe, expect, test } from "vitest";
import {
  beginAdditionalAxisSelection,
  beginAdditionalCellSelection,
  createAxisSelection,
  createCellSelection,
  createMultiRangeSelection,
  createSheetGridViewState,
  extendAxisSelection,
  extendCellSelection,
  getSelectionRange,
  getSelectionRanges,
  isCellSelected,
  isMultiRangeSelection,
  isSingleCellSelection,
  isSingleLogicalCellSelection,
  moveCellSelection,
} from "../index.js";

describe("multi-range selection", () => {
  test("creates multi-range selections, normalizes ranges, and reports selection predicates", () => {
    const single = createMultiRangeSelection([
      { start: { row: 3, column: 4 }, end: { row: 1, column: 2 } },
    ]);
    expect(isMultiRangeSelection(single)).toBe(false);
    expect(single.additionalRanges).toBeUndefined();
    expect(getSelectionRanges(single)).toEqual([
      { start: { row: 1, column: 2 }, end: { row: 3, column: 4 } },
    ]);

    const multi = createMultiRangeSelection(
      [
        { start: { row: 2, column: 2 }, end: { row: 0, column: 0 } },
        { start: { row: 5, column: 5 }, end: { row: 5, column: 5 } },
      ],
      { row: 1, column: 1 },
    );
    expect(isMultiRangeSelection(multi)).toBe(true);
    expect(isSingleCellSelection(multi)).toBe(false);
    expect(isSingleLogicalCellSelection(multi)).toBe(false);
    expect(multi.active).toEqual({ row: 1, column: 1 });
    expect(getSelectionRanges(multi)).toEqual([
      { start: { row: 0, column: 0 }, end: { row: 2, column: 2 } },
      { start: { row: 5, column: 5 }, end: { row: 5, column: 5 } },
    ]);
    expect(isCellSelected({ row: 1, column: 1 }, multi)).toBe(true);
    expect(isCellSelected({ row: 5, column: 5 }, multi)).toBe(true);
    expect(isCellSelected({ row: 4, column: 4 }, multi)).toBe(false);

    expect(() => createMultiRangeSelection([])).toThrow(RangeError);
  });

  test("adds cell and axis ranges and preserves additionalRanges during extension", () => {
    const bounds = { rowCount: 20, columnCount: 10 };
    let selection = extendCellSelection(createCellSelection({ row: 0, column: 0 }), {
      row: 1,
      column: 1,
    });

    // Ctrl-click cell C3 and drag to D4.
    selection = beginAdditionalCellSelection(selection, { row: 2, column: 2 });
    expect(isMultiRangeSelection(selection)).toBe(true);
    expect(selection.active).toEqual({ row: 2, column: 2 });
    selection = extendCellSelection(selection, { row: 3, column: 3 });
    expect(selection.additionalRanges).toEqual([
      { start: { row: 0, column: 0 }, end: { row: 1, column: 1 } },
    ]);
    expect(getSelectionRange(selection)).toEqual({
      start: { row: 2, column: 2 },
      end: { row: 3, column: 3 },
    });

    // Ctrl-click row 6 and extend to row 8.
    selection = beginAdditionalAxisSelection(selection, "rows", 6);
    selection = extendAxisSelection(selection, "rows", { row: 8, column: 0 });
    expect(getSelectionRanges(selection, bounds)).toEqual([
      { start: { row: 0, column: 0 }, end: { row: 1, column: 1 } },
      { start: { row: 2, column: 2 }, end: { row: 3, column: 3 } },
      { start: { row: 6, column: 0 }, end: { row: 8, column: 9 } },
    ]);

    // Ctrl-click column 9 after whole rows -> whole rows bounded in additionalRanges.
    selection = beginAdditionalAxisSelection(selection, "columns", 9);
    expect(getSelectionRanges(selection, bounds)).toEqual([
      { start: { row: 0, column: 0 }, end: { row: 1, column: 1 } },
      { start: { row: 2, column: 2 }, end: { row: 3, column: 3 } },
      { start: { row: 6, column: 0 }, end: { row: 8, column: 9 } },
      { start: { row: 0, column: 9 }, end: { row: 19, column: 9 } },
    ]);
    expect(isCellSelected({ row: 7, column: 5 }, selection)).toBe(true);
    expect(isCellSelected({ row: 15, column: 9 }, selection)).toBe(true);
    expect(isCellSelected({ row: 15, column: 5 }, selection)).toBe(false);

    // Non-extending keyboard move collapses multi-range selection.
    const collapsed = moveCellSelection(selection, { rows: 1 }, bounds, false);
    expect(isMultiRangeSelection(collapsed)).toBe(false);
  });

  test("preserves and clones additionalRanges in createSheetGridViewState", () => {
    const selection = createMultiRangeSelection([
      { start: { row: 0, column: 0 }, end: { row: 1, column: 1 } },
      { start: { row: 4, column: 2 }, end: { row: 5, column: 3 } },
    ]);
    const viewState = createSheetGridViewState({ selection });
    expect(viewState.selection).toEqual(selection);
    expect(viewState.selection.additionalRanges).not.toBe(selection.additionalRanges);
    expect(viewState.selection.additionalRanges?.[0]).not.toBe(selection.additionalRanges?.[0]);

    // Single-range view state does not add an additionalRanges property.
    const singleView = createSheetGridViewState({
      selection: createAxisSelection("rows", { row: 2, column: 0 }),
    });
    expect("additionalRanges" in singleView.selection).toBe(false);
  });
});
