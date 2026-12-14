import { describe, expect, test, vi } from "vitest";
import { applyBatchInsertSheetRows } from "../commands/axis-insert-delete.js";
import {
  applyWorkbookCommand,
  createDeleteSheetAxisCommand,
  createInsertSheetAxisCommand,
} from "../commands/index.js";
import {
  createCellKey,
  createSheet,
  createSheetCellsMap,
  createWorkbook,
  forEachSheetImageCell,
  getActiveSheet,
  setCellContent,
  setCellStyle,
  type Cell,
} from "../workbook.js";
import { framedCellImage } from "./cell-picture-frame/fixture.js";

function makeLegacyImageContent(assetId = "asset-legacy") {
  return {
    kind: "image" as const,
    image: { assetId, altText: "Image" },
  };
}

function collectVisitedImageCells(sheet: ReturnType<typeof createSheet>) {
  const visited: Array<{ key: string; cell: Cell }> = [];
  forEachSheetImageCell(sheet, (cell, key) => {
    visited.push({ key, cell });
  });
  return visited;
}

describe("sheet image-cell index", () => {
  test("skips iterating thousands of non-image cells when no images exist and visits only tracked images", () => {
    const sheet = createSheet("LargeSheet", "sheet");
    for (let row = 0; row < 3_000; row++) {
      setCellContent(sheet, { row, column: 0 }, { kind: "literal", value: row });
      setCellContent(sheet, { row, column: 1 }, { kind: "formula", formula: { source: "=1+1" } });
    }
    setCellStyle(sheet, { row: 0, column: 2 }, { bold: true });

    const valuesSpy = vi.spyOn(sheet.cells, "values");
    const entriesSpy = vi.spyOn(sheet.cells, "entries");
    const keysSpy = vi.spyOn(sheet.cells, "keys");
    const forEachSpy = vi.spyOn(sheet.cells, "forEach");
    const iteratorSpy = vi.spyOn(sheet.cells, Symbol.iterator);
    const getSpy = vi.spyOn(sheet.cells, "get");

    expect(collectVisitedImageCells(sheet)).toEqual([]);
    expect(valuesSpy).not.toHaveBeenCalled();
    expect(entriesSpy).not.toHaveBeenCalled();
    expect(keysSpy).not.toHaveBeenCalled();
    expect(forEachSpy).not.toHaveBeenCalled();
    expect(iteratorSpy).not.toHaveBeenCalled();
    expect(getSpy).not.toHaveBeenCalled();

    setCellContent(sheet, { row: 500, column: 4 }, makeLegacyImageContent("img-1"));
    setCellContent(sheet, { row: 1200, column: 7 }, { kind: "image", image: framedCellImage() });

    getSpy.mockClear();
    const visited = collectVisitedImageCells(sheet);
    expect(visited.map((entry) => entry.key)).toEqual(["500:4", "1200:7"]);
    expect(valuesSpy).not.toHaveBeenCalled();
    expect(entriesSpy).not.toHaveBeenCalled();
    expect(keysSpy).not.toHaveBeenCalled();
    expect(forEachSpy).not.toHaveBeenCalled();
    expect(iteratorSpy).not.toHaveBeenCalled();
    expect(getSpy).toHaveBeenCalledTimes(2);
  });

  test("tracks set, overwrite, delete, and clear operations accurately", () => {
    const sheet = createSheet("Ops", "sheet");
    sheet.cells = createSheetCellsMap();

    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: "text" });
    expect(collectVisitedImageCells(sheet)).toEqual([]);

    setCellContent(sheet, { row: 1, column: 1 }, makeLegacyImageContent("a"));
    setCellStyle(sheet, { row: 1, column: 1 }, { bold: true });
    expect(collectVisitedImageCells(sheet).map((entry) => entry.key)).toEqual(["1:1"]);

    // Overwriting an image cell with non-image content (retaining style) drops it from the index.
    setCellContent(sheet, { row: 1, column: 1 }, null);
    expect(collectVisitedImageCells(sheet)).toEqual([]);

    // Overwriting a plain cell directly on the map adds it to the index, and overwriting back removes it.
    sheet.cells.set("2:3", { content: makeLegacyImageContent("b") });
    sheet.cells.set("4:5", { content: { kind: "image", image: framedCellImage() } });
    expect(collectVisitedImageCells(sheet).map((entry) => entry.key)).toEqual(["2:3", "4:5"]);

    sheet.cells.set("2:3", { content: { kind: "literal", value: 99 } });
    expect(collectVisitedImageCells(sheet).map((entry) => entry.key)).toEqual(["4:5"]);

    sheet.cells.set("6:7", { content: makeLegacyImageContent("c") });
    sheet.cells.delete("4:5");
    expect(collectVisitedImageCells(sheet).map((entry) => entry.key)).toEqual(["6:7"]);

    sheet.cells.clear();
    const getSpy = vi.spyOn(sheet.cells, "get");
    expect(collectVisitedImageCells(sheet)).toEqual([]);
    expect(getSpy).not.toHaveBeenCalled();
  });

  test("preserves tracked index across row/column insert, delete, and batch row insert", () => {
    const workbook = createWorkbook({ id: "wb", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    for (let row = 0; row < 500; row++) {
      setCellContent(sheet, { row, column: 0 }, { kind: "literal", value: row });
    }
    setCellContent(sheet, { row: 2, column: 1 }, { kind: "image", image: framedCellImage() });

    applyWorkbookCommand(workbook, createInsertSheetAxisCommand(sheet.id, "row", 1, 2));
    applyWorkbookCommand(workbook, createInsertSheetAxisCommand(sheet.id, "column", 0, 1));
    expect(collectVisitedImageCells(sheet).map((entry) => entry.key)).toEqual([
      createCellKey({ row: 4, column: 2 }),
    ]);

    applyWorkbookCommand(workbook, createDeleteSheetAxisCommand(sheet.id, "row", 0, 1));
    expect(collectVisitedImageCells(sheet).map((entry) => entry.key)).toEqual([
      createCellKey({ row: 3, column: 2 }),
    ]);

    // applyBatchInsertSheetRows replaces sheet.cells with a fresh map.
    expect(applyBatchInsertSheetRows(workbook, sheet.id, [0, 2])).toBe(true);
    const valuesSpy = vi.spyOn(sheet.cells, "values");
    const iteratorSpy = vi.spyOn(sheet.cells, Symbol.iterator);
    const getSpy = vi.spyOn(sheet.cells, "get");
    expect(collectVisitedImageCells(sheet).map((entry) => entry.key)).toEqual([
      createCellKey({ row: 5, column: 2 }),
    ]);
    expect(valuesSpy).not.toHaveBeenCalled();
    expect(iteratorSpy).not.toHaveBeenCalled();
    expect(getSpy).toHaveBeenCalledTimes(1);

    // Deleting the row holding the image clears it from the tracked index.
    applyWorkbookCommand(workbook, createDeleteSheetAxisCommand(sheet.id, "row", 5, 1));
    getSpy.mockClear();
    expect(collectVisitedImageCells(sheet)).toEqual([]);
    expect(getSpy).not.toHaveBeenCalled();
  });

  test("falls back to iterating entries after structuredClone or plain Map replacement", () => {
    const workbook = createWorkbook({ id: "wb", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: 123 });
    setCellContent(sheet, { row: 3, column: 4 }, { kind: "image", image: framedCellImage() });

    const cloned = structuredClone(workbook);
    const clonedSheet = getActiveSheet(cloned);
    expect(collectVisitedImageCells(clonedSheet).map((entry) => entry.key)).toEqual(["3:4"]);

    sheet.cells = new Map(sheet.cells);
    expect(collectVisitedImageCells(sheet).map((entry) => entry.key)).toEqual(["3:4"]);
  });

  test("inspects cell descriptors safely without invoking accessor getters on image.frame, content, or kind", () => {
    const sheet = createSheet("Descriptors", "sheet");

    const frameGetter = vi.fn(() => {
      throw new Error("Must not inspect image.frame getter.");
    });
    const imageWithFrameGetter = Object.defineProperty(
      { assetId: "source", altText: "Framed" },
      "frame",
      { get: frameGetter, enumerable: true },
    );
    sheet.cells.set("0:0", {
      content: { kind: "image", image: imageWithFrameGetter } as Cell["content"],
    });

    const contentGetter = vi.fn(() => {
      throw new Error("Must not invoke content getter.");
    });
    sheet.cells.set(
      "0:1",
      Object.defineProperty({}, "content", { get: contentGetter, enumerable: true }) as Cell,
    );

    const kindGetter = vi.fn(() => {
      throw new Error("Must not invoke kind getter.");
    });
    sheet.cells.set("0:2", {
      content: Object.defineProperty({}, "kind", {
        get: kindGetter,
        enumerable: true,
      }) as Cell["content"],
    });

    expect(collectVisitedImageCells(sheet).map((entry) => entry.key)).toEqual(["0:0"]);
    expect(frameGetter).not.toHaveBeenCalled();
    expect(contentGetter).not.toHaveBeenCalled();
    expect(kindGetter).not.toHaveBeenCalled();
  });

  test("remains Vitest toEqual-compatible against structuredClone(workbook)", () => {
    const workbook = createWorkbook({ id: "wb", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: "plain" });
    setCellContent(sheet, { row: 1, column: 2 }, { kind: "image", image: framedCellImage() });

    const cloned = structuredClone(workbook);
    const clonedSheet = getActiveSheet(cloned);
    expect(Object.keys(sheet.cells)).toEqual([]);
    expect(
      Object.getOwnPropertySymbols(sheet.cells).filter((symbol) =>
        Object.prototype.propertyIsEnumerable.call(sheet.cells, symbol),
      ),
    ).toEqual([]);
    expect(sheet.cells).toEqual(clonedSheet.cells);
    expect(workbook).toEqual(cloned);
  });
});
