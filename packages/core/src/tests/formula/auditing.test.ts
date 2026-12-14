import { describe, expect, test } from "vitest";
import { traceFormulaDependents, traceFormulaPrecedents } from "../../formula/index.js";
import { MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from "../../sheet-limits.js";
import { createBuiltinTableStyles } from "../../table-styles.js";
import {
  createSheet,
  createWorkbookEvaluator,
  getActiveSheet,
  insertSheet,
  setCellContent,
  setCellValue,
  type Sheet,
} from "../../workbook.js";
import { createTestWorkbook } from "../helpers.js";

const formula = (sheet: Sheet, row: number, column: number, source: string) =>
  setCellContent(sheet, { row, column }, { kind: "formula", formula: { source } });

describe("formula auditing: precedents & dependents", () => {
  test("resolves A1 refs, ranges, whole-axis refs, and deduplicates identical targets", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    formula(sheet, 0, 5, "=A1 + A1 + SUM(B1:C3) + SUM(B1:C3) + SUM(D:D) + SUM(5:6)");

    const result = traceFormulaPrecedents(workbook, sheet.id, { row: 0, column: 5 });
    expect(result.hasError).toBe(false);
    expect(result.targets).toEqual([
      {
        sheetId: sheet.id,
        sheetName: "Sheet1",
        range: { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
        address: { row: 0, column: 0 },
        isExternal: false,
      },
      {
        sheetId: sheet.id,
        sheetName: "Sheet1",
        range: { start: { row: 0, column: 1 }, end: { row: 2, column: 2 } },
        isExternal: false,
      },
      {
        sheetId: sheet.id,
        sheetName: "Sheet1",
        range: {
          start: { row: 0, column: 3 },
          end: { row: MAX_SHEET_ROWS - 1, column: 3 },
        },
        isExternal: false,
      },
      {
        sheetId: sheet.id,
        sheetName: "Sheet1",
        range: {
          start: { row: 4, column: 0 },
          end: { row: 5, column: MAX_SHEET_COLUMNS - 1 },
        },
        isExternal: false,
      },
    ]);
  });

  test("expands A1# spill references to full spilled bounds and flags #SPILL! errors", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    formula(sheet, 0, 0, "=SEQUENCE(3, 2)"); // A1:B3
    formula(sheet, 0, 3, "=SUM(A1#)"); // D1

    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    const okPrecedents = traceFormulaPrecedents(
      workbook,
      sheet.id,
      { row: 0, column: 3 },
      evaluator,
    );
    expect(okPrecedents).toEqual({
      hasError: false,
      targets: [
        {
          sheetId: sheet.id,
          sheetName: "Sheet1",
          range: { start: { row: 0, column: 0 }, end: { row: 2, column: 1 } },
          isExternal: false,
        },
      ],
    });

    // Dependents of spilled cell B2 ({ row: 1, column: 1 }) must include D1 (=SUM(A1#)).
    const spillDependents = traceFormulaDependents(
      workbook,
      sheet.id,
      { row: 1, column: 1 },
      evaluator,
    );
    expect(spillDependents).toEqual({
      hasError: false,
      targets: [
        {
          sheetId: sheet.id,
          sheetName: "Sheet1",
          range: { start: { row: 0, column: 3 }, end: { row: 0, column: 3 } },
          address: { row: 0, column: 3 },
          isExternal: false,
        },
      ],
    });

    // Block the spill at B2 -> A1# has error and falls back to anchor A1.
    setCellValue(sheet, { row: 1, column: 1 }, 999);
    const blockedResult = traceFormulaPrecedents(workbook, sheet.id, { row: 0, column: 3 });
    expect(blockedResult.hasError).toBe(true);
    expect(blockedResult.targets).toEqual([
      {
        sheetId: sheet.id,
        sheetName: "Sheet1",
        range: { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
        address: { row: 0, column: 0 },
        isExternal: false,
      },
    ]);
  });

  test("resolves 3D sheet spans, defined names with LET shadowing, and structured table refs", () => {
    const workbook = createTestWorkbook();
    const sheet1 = getActiveSheet(workbook);
    const sheet2 = createSheet("Mid", "sheet-2");
    const sheet3 = createSheet("End", "sheet-3");
    insertSheet(workbook, sheet2);
    insertSheet(workbook, sheet3);

    workbook.definedNames.set("rate", {
      id: "rate",
      name: "Rate",
      reference: { sheetId: sheet2.id, start: { row: 1, column: 1 }, end: { row: 1, column: 1 } },
    });
    workbook.definedNames.set("x", {
      id: "x",
      name: "x",
      reference: { sheetId: sheet1.id, start: { row: 9, column: 9 }, end: { row: 9, column: 9 } },
    });

    sheet1.tables = [
      {
        id: "t1",
        name: "Sales",
        range: { start: { row: 0, column: 0 }, end: { row: 3, column: 2 } },
        columns: [
          { id: "c1", name: "Item" },
          { id: "c2", name: "Amount" },
          { id: "c3", name: "Total" },
        ],
        style: createBuiltinTableStyles()[0]!,
        headerRow: true,
        totalRow: false,
        firstColumn: false,
        lastColumn: false,
        bandedRows: true,
        bandedColumns: false,
        filterButton: true,
        filter: null,
      },
    ];

    formula(
      sheet1,
      1,
      2,
      "=SUM(Sheet1:End!A1) + Rate + SUM(Sales[Amount]) + LET(x, 10, x + [@Amount])",
    );

    const precedents = traceFormulaPrecedents(workbook, sheet1.id, { row: 1, column: 2 });
    expect(precedents.hasError).toBe(false);
    expect(precedents.targets).toEqual([
      {
        sheetId: sheet1.id,
        sheetName: "Sheet1",
        range: { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
        address: { row: 0, column: 0 },
        isExternal: false,
      },
      {
        sheetId: sheet2.id,
        sheetName: "Mid",
        range: { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
        address: { row: 0, column: 0 },
        isExternal: true,
      },
      {
        sheetId: sheet3.id,
        sheetName: "End",
        range: { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
        address: { row: 0, column: 0 },
        isExternal: true,
      },
      {
        sheetId: sheet2.id,
        sheetName: "Mid",
        range: { start: { row: 1, column: 1 }, end: { row: 1, column: 1 } },
        address: { row: 1, column: 1 },
        isExternal: true,
      },
      {
        sheetId: sheet1.id,
        sheetName: "Sheet1",
        range: { start: { row: 1, column: 1 }, end: { row: 3, column: 1 } },
        isExternal: false,
      },
      {
        sheetId: sheet1.id,
        sheetName: "Sheet1",
        range: { start: { row: 1, column: 1 }, end: { row: 1, column: 1 } },
        address: { row: 1, column: 1 },
        isExternal: false,
      },
    ]);

    // Dependents of Mid!A1 via 3D span.
    const midDependents = traceFormulaDependents(workbook, sheet2.id, { row: 0, column: 0 });
    expect(midDependents).toEqual({
      hasError: false,
      targets: [
        {
          sheetId: sheet1.id,
          sheetName: "Sheet1",
          range: { start: { row: 1, column: 2 }, end: { row: 1, column: 2 } },
          address: { row: 1, column: 2 },
          isExternal: true,
        },
      ],
    });
  });

  test("resolves dynamic INDIRECT and OFFSET reads with live evaluator for both precedents and dependents", () => {
    const workbook = createTestWorkbook();
    const sheet1 = getActiveSheet(workbook);
    const sheet2 = createSheet("Data", "sheet-2");
    insertSheet(workbook, sheet2);

    setCellValue(sheet1, { row: 0, column: 0 }, "Data!B2"); // A1
    setCellValue(sheet1, { row: 0, column: 1 }, 2); // B1
    setCellValue(sheet2, { row: 1, column: 1 }, 100); // Data!B2
    setCellValue(sheet2, { row: 2, column: 2 }, 50); // Data!C3
    setCellValue(sheet2, { row: 3, column: 2 }, 70); // Data!C4
    formula(sheet1, 1, 0, "=INDIRECT(A1) + SUM(OFFSET(Data!B1, B1, 1, 2, 1))"); // A2
    formula(sheet2, 4, 0, "=C3 + 1"); // Data!A5

    const evaluator = createWorkbookEvaluator(workbook, sheet1.id);
    const precedents = traceFormulaPrecedents(
      workbook,
      sheet1.id,
      { row: 1, column: 0 },
      evaluator,
    );
    expect(precedents.hasError).toBe(false);
    expect(precedents.targets).toEqual([
      {
        sheetId: sheet1.id,
        sheetName: "Sheet1",
        range: { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
        address: { row: 0, column: 0 },
        isExternal: false,
      },
      {
        sheetId: sheet2.id,
        sheetName: "Data",
        range: { start: { row: 0, column: 1 }, end: { row: 0, column: 1 } },
        address: { row: 0, column: 1 },
        isExternal: true,
      },
      {
        sheetId: sheet1.id,
        sheetName: "Sheet1",
        range: { start: { row: 0, column: 1 }, end: { row: 0, column: 1 } },
        address: { row: 0, column: 1 },
        isExternal: false,
      },
      {
        sheetId: sheet2.id,
        sheetName: "Data",
        range: { start: { row: 1, column: 1 }, end: { row: 1, column: 1 } },
        address: { row: 1, column: 1 },
        isExternal: true,
      },
      {
        sheetId: sheet2.id,
        sheetName: "Data",
        range: { start: { row: 2, column: 2 }, end: { row: 3, column: 2 } },
        isExternal: true,
      },
    ]);

    // Data!C3 is read by Sheet1!A2 (via OFFSET) AND Data!A5 (direct), grouped per sheet.
    const dependents = traceFormulaDependents(
      workbook,
      sheet2.id,
      { row: 2, column: 2 },
      evaluator,
    );
    expect(dependents.hasError).toBe(false);
    expect(dependents.targets).toEqual([
      {
        sheetId: sheet1.id,
        sheetName: "Sheet1",
        range: { start: { row: 1, column: 0 }, end: { row: 1, column: 0 } },
        address: { row: 1, column: 0 },
        isExternal: true,
      },
      {
        sheetId: sheet2.id,
        sheetName: "Data",
        range: { start: { row: 4, column: 0 }, end: { row: 4, column: 0 } },
        address: { row: 4, column: 0 },
        isExternal: false,
      },
    ]);
  });

  test("flags parse, missing sheet, undefined name, and invalid dynamic ref errors", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    formula(sheet, 0, 0, "=SUM(");
    formula(sheet, 0, 1, "=Missing!A1");
    formula(sheet, 0, 2, "=UnknownName");
    formula(sheet, 0, 3, '=INDIRECT("not a ref!")');
    setCellValue(sheet, { row: 0, column: 4 }, 42);

    expect(traceFormulaPrecedents(workbook, sheet.id, { row: 0, column: 0 })).toEqual({
      targets: [],
      hasError: true,
    });
    expect(traceFormulaPrecedents(workbook, sheet.id, { row: 0, column: 1 }).hasError).toBe(true);
    expect(traceFormulaPrecedents(workbook, sheet.id, { row: 0, column: 2 }).hasError).toBe(true);
    expect(traceFormulaPrecedents(workbook, sheet.id, { row: 0, column: 3 }).hasError).toBe(true);
    expect(traceFormulaPrecedents(workbook, sheet.id, { row: 0, column: 4 })).toEqual({
      targets: [],
      hasError: false,
    });
  });

  test("handles sheet-scoped defined name shadowing, INDIRECT spill/R1C1, space intersection, and @", () => {
    const workbook = createTestWorkbook();
    const sheet1 = getActiveSheet(workbook);
    const sheet2 = createSheet("S2", "sheet-2");
    insertSheet(workbook, sheet2);

    workbook.definedNames.set("global-tax", {
      id: "global-tax",
      name: "Tax",
      reference: { sheetId: sheet1.id, start: { row: 9, column: 0 }, end: { row: 9, column: 0 } },
    });
    workbook.definedNames.set("local-tax", {
      id: "local-tax",
      name: "Tax",
      scopeSheetId: sheet1.id,
      reference: { sheetId: sheet1.id, start: { row: 8, column: 0 }, end: { row: 8, column: 0 } },
    });

    formula(sheet2, 0, 0, "=SEQUENCE(2)"); // S2!A1:A2
    setCellValue(sheet1, { row: 0, column: 1 }, 10);
    setCellValue(sheet1, { row: 1, column: 0 }, 20);
    setCellValue(sheet1, { row: 1, column: 1 }, 30);

    // Row 1 (row index 1): @A1:A3 resolves to A2 (1:0); A1:C3 B2:D4 intersects to B2:C3 (1:1..2:2).
    formula(
      sheet1,
      1,
      5,
      '=Tax + SUM(INDIRECT("S2!A1#")) + INDIRECT("R1C2", FALSE) + SUM(A1:C3 B2:D4) + @A1:A3',
    );

    const result = traceFormulaPrecedents(workbook, sheet1.id, { row: 1, column: 5 });
    expect(result.hasError).toBe(false);
    expect(result.targets).toEqual([
      {
        sheetId: sheet1.id,
        sheetName: "Sheet1",
        range: { start: { row: 8, column: 0 }, end: { row: 8, column: 0 } },
        address: { row: 8, column: 0 },
        isExternal: false,
      },
      {
        sheetId: sheet1.id,
        sheetName: "Sheet1",
        range: { start: { row: 1, column: 1 }, end: { row: 2, column: 2 } },
        isExternal: false,
      },
      {
        sheetId: sheet1.id,
        sheetName: "Sheet1",
        range: { start: { row: 1, column: 0 }, end: { row: 1, column: 0 } },
        address: { row: 1, column: 0 },
        isExternal: false,
      },
      {
        sheetId: sheet2.id,
        sheetName: "S2",
        range: { start: { row: 0, column: 0 }, end: { row: 1, column: 0 } },
        isExternal: true,
      },
      {
        sheetId: sheet1.id,
        sheetName: "Sheet1",
        range: { start: { row: 0, column: 1 }, end: { row: 0, column: 1 } },
        address: { row: 0, column: 1 },
        isExternal: false,
      },
    ]);
  });
});
