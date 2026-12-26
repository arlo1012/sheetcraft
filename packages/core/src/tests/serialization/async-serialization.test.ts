import { describe, expect, test, vi } from "vitest";
import { serializeWorkbook, serializeWorkbookAsync } from "../../serialization/index.js";
import {
  createSheet,
  createWorkbook,
  getActiveSheet,
  insertSheet,
  setCellContent,
  setCellStyle,
} from "../../workbook.js";

function createSampleWorkbook() {
  const workbook = createWorkbook({ id: "wb-1", sheetId: "sheet-1" });
  const sheet1 = getActiveSheet(workbook);
  setCellContent(sheet1, { row: 0, column: 0 }, { kind: "literal", value: "Alpha" });
  setCellStyle(sheet1, { row: 0, column: 0 }, { bold: true, fillColor: "#ffeeaa" });

  const sheet2 = createSheet("Second", "sheet-2");
  insertSheet(workbook, sheet2);
  setCellContent(sheet2, { row: 1, column: 2 }, { kind: "literal", value: 42 });

  const sheet3 = createSheet("Third", "sheet-3");
  insertSheet(workbook, sheet3);
  setCellContent(sheet3, { row: 0, column: 1 }, { kind: "literal", value: 99 });

  workbook.definedNames.set("dn-1", {
    id: "dn-1",
    name: "TargetCell",
    reference: {
      sheetId: sheet1.id,
      start: { row: 0, column: 0 },
      end: { row: 0, column: 0 },
    },
  });

  return workbook;
}

describe("serializeWorkbookAsync", () => {
  test("produces the exact same snapshot as serializeWorkbook", async () => {
    const workbook = createSampleWorkbook();
    const expected = serializeWorkbook(workbook);
    const actual = await serializeWorkbookAsync(workbook);

    expect(actual).toEqual(expected);
  });

  test("yields between sheets when yieldBudgetMs is 0", async () => {
    const workbook = createSampleWorkbook();
    const yieldToMain = vi.fn(async () => undefined);

    const snapshot = await serializeWorkbookAsync(workbook, {
      yieldBudgetMs: 0,
      yieldToMain,
    });

    expect(snapshot).toEqual(serializeWorkbook(workbook));
    expect(yieldToMain).toHaveBeenCalledTimes(2);
  });

  test("aborts early and returns null when shouldAbort flips true mid-serialization", async () => {
    const workbook = createSampleWorkbook();
    let aborted = false;
    const yieldToMain = vi.fn(async () => {
      aborted = true;
    });

    const snapshot = await serializeWorkbookAsync(workbook, {
      yieldBudgetMs: 0,
      yieldToMain,
      shouldAbort: () => aborted,
    });

    expect(snapshot).toBeNull();
    expect(yieldToMain).toHaveBeenCalledTimes(1);
  });
});
