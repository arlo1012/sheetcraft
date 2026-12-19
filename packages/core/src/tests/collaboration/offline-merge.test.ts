import { describe, expect, test } from "vitest";
import { serializeWorkbook } from "../../serialization.js";
import {
  createSheet,
  createWorkbook,
  createWorkbookEvaluator,
  getCellContent,
  getCellValue,
  insertSheet,
  MAX_SHEET_ROWS,
  setCellContent,
  setCellValue,
  type CellAddress,
} from "../../workbook.js";
import { OfflineReplica } from "./offline-replica.js";

const dataId = "data";
const summaryId = "summary";
const a1 = { row: 0, column: 0 };
const a2 = { row: 1, column: 0 };
const a3 = { row: 2, column: 0 };
const a4 = { row: 3, column: 0 };

function createBaseline() {
  const workbook = createWorkbook({ id: "shared-base", sheetId: dataId, sheetName: "Sales Data" });
  const data = workbook.sheets.get(dataId)!;
  const summary = createSheet("Summary", summaryId);
  insertSheet(workbook, summary);
  setCellValue(data, a1, "Header");
  setCellValue(data, a2, 10);
  setCellValue(data, a3, 99);
  setCellContent(summary, a1, { kind: "formula", formula: { source: "='Sales Data'!$A$2" } });
  return serializeWorkbook(workbook);
}

function value(replica: OfflineReplica, sheetId: string, address: CellAddress) {
  return getCellValue(replica.workbook.sheets.get(sheetId)!, address);
}

function expectReference(
  replica: OfflineReplica,
  address: CellAddress,
  source: string,
  result: number,
) {
  expect(getCellContent(replica.workbook.sheets.get(summaryId)!, address)).toEqual({
    kind: "formula",
    formula: { source },
  });
  expect(createWorkbookEvaluator(replica.workbook, summaryId).getComputedValue(address)).toBe(
    result,
  );
}

function expectConverged(left: OfflineReplica, right: OfflineReplica) {
  expect(left.pendingCount).toBe(0);
  expect(right.pendingCount).toBe(0);
  expect(serializeWorkbook(left.workbook)).toEqual(serializeWorkbook(right.workbook));
}

describe("offline merge experiment", () => {
  test.each([
    ["a-inserter", "b-editor"],
    ["b-inserter", "a-editor"],
  ])(
    "rebases existing and new formulas once with replica ordering %s before %s",
    (inserter, editor) => {
      const baseline = createBaseline();
      const left = new OfflineReplica(baseline, inserter);
      const right = new OfflineReplica(baseline, editor);
      const insert = left.insertRows(dataId, a2.row, 1);
      const change = right.writeLiteral(dataId, a2, 42);
      const beforeInsert = right.writeReference(summaryId, a2, "='Sales Data'!A$2");
      const afterInsert = left.writeReference(summaryId, a3, "='Sales Data'!$A3");

      expect(value(left, dataId, a3)).toBe(10);
      expect(value(right, dataId, a2)).toBe(42);

      left.receive(beforeInsert);
      left.receive(structuredClone(beforeInsert));
      expect(left.pendingCount).toBe(1);
      expect(getCellContent(left.workbook.sheets.get(summaryId)!, a2)).toBeNull();
      right.receive(afterInsert);
      expect(right.pendingCount).toBe(1);
      right.receive(insert);
      left.receive(change);
      left.receive(structuredClone(change));
      right.receive(structuredClone(insert));

      expectConverged(left, right);
      expect(value(left, dataId, a2)).toBeNull();
      expect(value(left, dataId, a3)).toBe(42);
      expect(value(left, dataId, a4)).toBe(99);
      expect(left.identityAt(dataId, a3.row)).toEqual({ insertionId: null, offset: a2.row });
      expectReference(left, a1, "='Sales Data'!$A$3", 42);
      expectReference(left, a2, "='Sales Data'!A$3", 42);
      expectReference(left, a3, "='Sales Data'!$A3", 42);
    },
  );

  test("retains a large blank insertion and rebases a concurrent write to an originally blank row", () => {
    const baseline = createBaseline();
    const left = new OfflineReplica(baseline, "left");
    const right = new OfflineReplica(baseline, "right");
    const blankRow = { row: 800_000, column: 0 };
    const count = 20_000;
    expect(left.segmentCount(dataId)).toBe(1);

    const insert = left.insertRows(dataId, blankRow.row, count);
    const edit = right.writeLiteral(dataId, blankRow, "authored before insert");
    expect(serializeWorkbook(left.workbook)).toEqual(baseline);
    expect(left.segmentCount(dataId)).toBe(3);
    expect(left.identityAt(dataId, blankRow.row + count - 1)).toEqual({
      insertionId: insert.id,
      offset: count - 1,
    });
    expect(left.identityAt(dataId, MAX_SHEET_ROWS - 1)).toEqual({
      insertionId: null,
      offset: MAX_SHEET_ROWS - count - 1,
    });

    right.receive(insert);
    left.receive(edit);
    left.receive(structuredClone(edit));

    expectConverged(left, right);
    expect(value(left, dataId, blankRow)).toBeNull();
    expect(value(left, dataId, { ...blankRow, row: blankRow.row + count })).toBe(
      "authored before insert",
    );
  });

  test("orders concurrent same-position insertions by replica and retains each inserted offset", () => {
    const baseline = createBaseline();
    const left = new OfflineReplica(baseline, "a");
    const right = new OfflineReplica(baseline, "b");
    const leftInsert = left.insertRows(dataId, a2.row, 2);
    const rightInsert = right.insertRows(dataId, a2.row, 1);
    const leftEdit = left.writeLiteral(dataId, a3, 21);
    const rightEdit = right.writeLiteral(dataId, a2, 31);
    const rightReference = right.writeReference(summaryId, a2, "='Sales Data'!A2");

    right.receive(leftEdit);
    left.receive(rightReference);
    left.receive(rightEdit);
    expect(right.pendingCount).toBe(1);
    expect(left.pendingCount).toBe(2);
    right.receive(leftInsert);
    left.receive(rightInsert);
    right.receive(structuredClone(leftEdit));
    left.receive(structuredClone(rightInsert));

    expectConverged(left, right);
    expect(left.identityAt(dataId, a2.row)).toEqual({ insertionId: leftInsert.id, offset: 0 });
    expect(left.identityAt(dataId, a3.row)).toEqual({ insertionId: leftInsert.id, offset: 1 });
    expect(left.identityAt(dataId, a4.row)).toEqual({ insertionId: rightInsert.id, offset: 0 });
    expect(right.identityAt(dataId, a4.row)).toEqual(left.identityAt(dataId, a4.row));
    expect(value(left, dataId, a2)).toBeNull();
    expect(value(left, dataId, a3)).toBe(21);
    expect(value(left, dataId, a4)).toBe(31);
    expect(value(left, dataId, { row: 4, column: 0 })).toBe(10);
    expectReference(left, a1, "='Sales Data'!$A$5", 10);
    expectReference(left, a2, "='Sales Data'!A4", 31);
  });
});
