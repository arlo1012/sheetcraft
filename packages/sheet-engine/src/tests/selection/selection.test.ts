import { describe, expect, test } from "vitest";
import {
  areCellAddressesEqual,
  createAxisSelection,
  createCellSelection,
  extendAxisSelection,
  getMergedStepOrigin,
  getSelectionRange,
  isCellSelected,
  isCellInRange,
  isSingleCellSelection,
  isSingleLogicalCellSelection,
  moveActiveCellWithinSelection,
  moveCellAddress,
  moveCellSelection,
} from "../../selection.js";

describe("sheet selection", () => {
  test("moves and clamps an active cell within the grid", () => {
    const bounds = { rowCount: 10, columnCount: 5 };

    expect(moveCellAddress({ row: 2, column: 2 }, { rows: 1 }, bounds)).toEqual({
      row: 3,
      column: 2,
    });
    expect(moveCellAddress({ row: 0, column: 0 }, { rows: -1, columns: -1 }, bounds)).toEqual({
      row: 0,
      column: 0,
    });
    expect(moveCellAddress({ row: 9, column: 4 }, { rows: 1, columns: 1 }, bounds)).toEqual({
      row: 9,
      column: 4,
    });
  });

  test("compares addresses by row and column", () => {
    expect(areCellAddressesEqual({ row: 1, column: 3 }, { row: 1, column: 3 })).toBe(true);
    expect(areCellAddressesEqual({ row: 1, column: 3 }, { row: 2, column: 3 })).toBe(false);
  });

  test("normalizes reverse range endpoints and tests membership", () => {
    const selection = {
      active: { row: 4, column: 5 },
      anchor: { row: 4, column: 5 },
      focus: { row: 1, column: 2 },
      mode: "cells" as const,
    };

    expect(getSelectionRange(selection)).toEqual({
      start: { row: 1, column: 2 },
      end: { row: 4, column: 5 },
    });
    expect(isCellInRange({ row: 3, column: 4 }, getSelectionRange(selection))).toBe(true);
    expect(isCellInRange({ row: 0, column: 4 }, getSelectionRange(selection))).toBe(false);
  });

  test("extends from the focus and resets to a moved single cell", () => {
    const initial = createCellSelection({ row: 2, column: 2 });
    const extended = moveCellSelection(
      initial,
      { rows: 2, columns: 1 },
      { rowCount: 10, columnCount: 5 },
      true,
    );

    expect(extended).toEqual({
      active: { row: 2, column: 2 },
      anchor: { row: 2, column: 2 },
      focus: { row: 4, column: 3 },
      mode: "cells",
    });
    expect(isSingleCellSelection(extended)).toBe(false);
    expect(
      moveCellSelection(extended, { columns: 1 }, { rowCount: 10, columnCount: 5 }, false),
    ).toEqual(createCellSelection({ row: 2, column: 3 }));
  });

  test("models whole axes without expanding their render range to sheet limits", () => {
    const rows = extendAxisSelection(createAxisSelection("rows", { row: 2, column: 0 }), "rows", {
      row: 4,
      column: 0,
    });
    const columns = createAxisSelection("columns", { row: 0, column: 3 });

    expect(getSelectionRange(rows, { rowCount: 10, columnCount: 5 })).toEqual({
      start: { row: 2, column: 0 },
      end: { row: 4, column: 4 },
    });
    expect(isCellSelected({ row: 3, column: 99 }, rows)).toBe(true);
    expect(isCellSelected({ row: 1, column: 0 }, rows)).toBe(false);
    expect(isCellSelected({ row: 999, column: 3 }, columns)).toBe(true);
  });

  test("cycles the active cell through a retained range", () => {
    const selection = {
      active: { row: 0, column: 0 },
      anchor: { row: 0, column: 0 },
      focus: { row: 1, column: 1 },
      mode: "cells" as const,
    };

    const tabbed = moveActiveCellWithinSelection(selection, "forward-row");
    expect(tabbed.active).toEqual({ row: 0, column: 1 });
    expect(moveActiveCellWithinSelection(tabbed, "forward-column").active).toEqual({
      row: 1,
      column: 1,
    });
    expect(getSelectionRange(tabbed)).toEqual(getSelectionRange(selection));
  });

  test("cycles through visible cells when dimensions are hidden", () => {
    const selection = {
      active: { row: 0, column: 0 },
      anchor: { row: 0, column: 0 },
      focus: { row: 2, column: 2 },
      mode: "cells" as const,
    };
    const hiddenRows = new Set([1]);
    const hiddenColumns = new Set([1]);
    const nextVisible = (hidden: ReadonlySet<number>, maximum: number) => (index: number) => {
      for (let candidate = index + 1; candidate <= maximum; candidate += 1) {
        if (!hidden.has(candidate)) return candidate;
      }
      return null;
    };
    const previousVisible = (hidden: ReadonlySet<number>) => (index: number) => {
      for (let candidate = index - 1; candidate >= 0; candidate -= 1) {
        if (!hidden.has(candidate)) return candidate;
      }
      return null;
    };
    const visibility = {
      isRowVisible: (index: number) => !hiddenRows.has(index),
      isColumnVisible: (index: number) => !hiddenColumns.has(index),
      getNextVisibleRow: nextVisible(hiddenRows, 2),
      getPreviousVisibleRow: previousVisible(hiddenRows),
      getNextVisibleColumn: nextVisible(hiddenColumns, 2),
      getPreviousVisibleColumn: previousVisible(hiddenColumns),
    };

    const tabbed = moveActiveCellWithinSelection(selection, "forward-row", visibility);
    expect(tabbed.active).toEqual({ row: 0, column: 2 });
    expect(moveActiveCellWithinSelection(tabbed, "forward-row", visibility).active).toEqual({
      row: 2,
      column: 0,
    });
    expect(moveActiveCellWithinSelection(selection, "backward-column", visibility).active).toEqual({
      row: 2,
      column: 2,
    });
  });

  test("identifies single logical cell selections including exact merged cell ranges", () => {
    const mergedCells = [
      { start: { row: 1, column: 1 }, end: { row: 3, column: 2 } },
      { start: { row: 5, column: 4 }, end: { row: 5, column: 6 } },
    ];

    expect(isSingleLogicalCellSelection(createCellSelection({ row: 0, column: 0 }))).toBe(true);
    expect(
      isSingleLogicalCellSelection(
        {
          active: { row: 1, column: 1 },
          anchor: { row: 1, column: 1 },
          focus: { row: 3, column: 2 },
          mode: "cells",
        },
        mergedCells,
      ),
    ).toBe(true);
    expect(
      isSingleLogicalCellSelection(
        {
          active: { row: 1, column: 1 },
          anchor: { row: 3, column: 2 },
          focus: { row: 1, column: 1 },
          mode: "cells",
        },
        mergedCells,
      ),
    ).toBe(true);
    expect(
      isSingleLogicalCellSelection(
        {
          active: { row: 1, column: 1 },
          anchor: { row: 1, column: 1 },
          focus: { row: 3, column: 3 },
          mode: "cells",
        },
        mergedCells,
      ),
    ).toBe(false);
    expect(
      isSingleLogicalCellSelection(
        {
          active: { row: 1, column: 1 },
          anchor: { row: 1, column: 1 },
          focus: { row: 3, column: 2 },
          mode: "cells",
        },
        [],
      ),
    ).toBe(false);
    expect(
      isSingleLogicalCellSelection(createAxisSelection("rows", { row: 1, column: 1 }), mergedCells),
    ).toBe(false);
  });

  test("exits merged cells from the far edge in all four directions", () => {
    const bounds = { rowCount: 10, columnCount: 10 };
    const mergedCells = [{ start: { row: 2, column: 3 }, end: { row: 4, column: 5 } }];
    const mergedSelection = {
      active: { row: 2, column: 3 },
      anchor: { row: 2, column: 3 },
      focus: { row: 4, column: 5 },
      mode: "cells" as const,
    };

    expect(moveCellSelection(mergedSelection, { rows: 1 }, bounds, false, mergedCells)).toEqual(
      createCellSelection({ row: 5, column: 3 }),
    );
    expect(moveCellSelection(mergedSelection, { rows: -1 }, bounds, false, mergedCells)).toEqual(
      createCellSelection({ row: 1, column: 3 }),
    );
    expect(moveCellSelection(mergedSelection, { columns: 1 }, bounds, false, mergedCells)).toEqual(
      createCellSelection({ row: 2, column: 6 }),
    );
    expect(moveCellSelection(mergedSelection, { columns: -1 }, bounds, false, mergedCells)).toEqual(
      createCellSelection({ row: 2, column: 2 }),
    );

    // Also exits from the far edge even when active is inside or at the bottom-right of the merge.
    const interiorActive = {
      ...mergedSelection,
      active: { row: 4, column: 5 },
    };
    expect(moveCellSelection(interiorActive, { rows: -1 }, bounds, false, mergedCells)).toEqual(
      createCellSelection({ row: 1, column: 5 }),
    );
    expect(moveCellSelection(interiorActive, { columns: -1 }, bounds, false, mergedCells)).toEqual(
      createCellSelection({ row: 4, column: 2 }),
    );

    // Extending keeps focus-based extension rather than collapsing to an edge exit.
    expect(moveCellSelection(mergedSelection, { rows: 1 }, bounds, true, mergedCells)).toEqual({
      active: { row: 2, column: 3 },
      anchor: { row: 2, column: 3 },
      focus: { row: 5, column: 5 },
      mode: "cells",
    });

    // Helper resolves the origin directly for visible-row/column stepping.
    expect(getMergedStepOrigin({ row: 3, column: 4 }, { rows: 1 }, mergedCells)).toEqual({
      row: 4,
      column: 4,
    });
    expect(getMergedStepOrigin({ row: 3, column: 4 }, { columns: 1 }, mergedCells)).toEqual({
      row: 3,
      column: 5,
    });
    expect(getMergedStepOrigin({ row: 0, column: 0 }, { rows: 1 }, mergedCells)).toEqual({
      row: 0,
      column: 0,
    });
  });
});
