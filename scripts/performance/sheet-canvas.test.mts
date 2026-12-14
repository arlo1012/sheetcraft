import assert from "node:assert/strict";
import test from "node:test";

import { CURRENT_SNAPSHOT_VERSION, deserializeWorkbook } from "@sheetcraft/core/serialization";

import { createFixture } from "./sheet-canvas.mts";

test("createFixture builds a valid current-version snapshot with panes, merge, and styles", () => {
  const snapshot = createFixture({ rows: 6, columns: 6 });

  assert.equal(snapshot.version, CURRENT_SNAPSHOT_VERSION);

  const workbook = deserializeWorkbook(snapshot);
  const sheet = workbook.sheets.get(workbook.activeSheetId);
  assert.ok(sheet);
  assert.equal(sheet.cells.size, 31);
  assert.deepEqual(sheet.freezePanes, { rows: 1, columns: 1 });
  assert.deepEqual(sheet.mergedCells, [
    { start: { row: 2, column: 2 }, end: { row: 3, column: 4 } },
  ]);

  const styledCells = [...sheet.cells.values()].filter((cell) => cell.style !== undefined);
  assert.ok(styledCells.length > 0);
  assert.equal(
    styledCells.some((cell) => cell.style?.bold === true),
    true,
  );
  assert.equal(
    styledCells.some((cell) => cell.style?.numberFormat?.kind === "number"),
    true,
  );
  assert.equal(
    styledCells.some((cell) => cell.style?.wrapText === true),
    true,
  );
});
