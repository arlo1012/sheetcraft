import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { createFormulaError } from "@sheetcraft/core/formula";
import {
  createWorkbook,
  createWorkbookEvaluator,
  getActiveSheet,
  getCellContent,
  setCellContent,
} from "@sheetcraft/core/workbook";
import { describe, expect, test } from "vitest";
import { decodeXlsx, encodeXlsx } from "../../index.js";
import { findFormulaSupportLoss } from "../../native/formula-compatibility.js";

const worksheet = "xl/worksheets/sheet1.xml";

describe("native formula compatibility evidence", () => {
  test.each(["1900", "1904"] as const)(
    "keeps sources, blank distinctions, date-system serials and spill results in %s",
    async (dateSystem) => {
      const workbook = createWorkbook({
        id: "f01",
        sheetId: "sheet",
        sheetName: "Formulas",
        dateSystem,
      });
      const sheet = getActiveSheet(workbook);
      setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: 4 });
      setCellContent(sheet, { row: 2, column: 0 }, { kind: "literal", value: 2 });
      setCellContent(sheet, { row: 1, column: 1 }, { kind: "formula", formula: { source: '=""' } });
      const examples = [
        ["=SUM(A1:A3)", 6],
        ["=COUNTBLANK(B1:B2)", 2],
        ["=ISBLANK(B1)", true],
        ["=ISBLANK(B2)", false],
        ["=DATE(1904,1,2)", dateSystem === "1904" ? 1 : 1463],
        ["=MATCH(2,A1:A3,0)", 3],
        ["=IF(FALSE,1/0,42)", 42],
        ["=_xlfn.FAKELABF01(1)", createFormulaError("NAME")],
      ] as const;
      for (const [row, [source]] of examples.entries())
        setCellContent(sheet, { row, column: 3 }, { kind: "formula", formula: { source } });
      setCellContent(
        sheet,
        { row: 0, column: 5 },
        { kind: "formula", formula: { source: "=SEQUENCE(3)" } },
      );
      const output = await encodeXlsx(workbook);
      expect(output.report.issues).toContainEqual({
        code: "feature-omitted",
        severity: "warning",
        count: 1,
        locations: ["Formulas!D8.formula.function[_xlfn.FAKELABF01]"],
      });
      const native = strFromU8(unzipSync(output.bytes)[worksheet]!);
      expect(native).toContain('<f t="array" ref="F1:F3">_xlfn.SEQUENCE(3)</f><v>1</v>');
      const decoded = await decodeXlsx(output.bytes);
      expect(decoded.workbook.dateSystem).toBe(dateSystem);
      expect(decoded.report.issues).toContainEqual({
        code: "feature-omitted",
        severity: "warning",
        count: 1,
        locations: ["Formulas!D8.formula.function[_xlfn.FAKELABF01]"],
      });
      const imported = getActiveSheet(decoded.workbook);
      const evaluator = createWorkbookEvaluator(decoded.workbook, imported.id);
      for (const [row, [source, result]] of examples.entries()) {
        const address = { row, column: 3 };
        expect(getCellContent(imported, address)).toEqual({ kind: "formula", formula: { source } });
        expect(evaluator.getComputedValue(address)).toEqual(result);
      }
      expect([0, 1, 2].map((row) => evaluator.getComputedValue({ row, column: 5 }))).toEqual([
        1, 2, 3,
      ]);
    },
  );

  test("retains unquoted, quoted and numeric external qualifiers without exporting a cached value", async () => {
    const workbook = createWorkbook({ id: "f01", sheetId: "sheet", sheetName: "Local" });
    const sheet = getActiveSheet(workbook);
    const source = ["=[LocalBook.xlsx]Other!A1", "='[1]Other Sheet'!$A$1", "=[1]!ExternalName"];
    source.forEach((formula, row) =>
      setCellContent(sheet, { row, column: 0 }, { kind: "formula", formula: { source: formula } }),
    );
    const output = await encodeXlsx(workbook);
    const parts = unzipSync(output.bytes);
    expect(Object.keys(parts).some((path) => path.includes("externalLinks"))).toBe(false);
    const native = strFromU8(parts[worksheet]!);
    expect(native).not.toContain("<v>");
    const locations = source.map(
      (_formula, index) => "Local!A" + (index + 1) + ".formula.externalReference",
    );
    const expected = {
      code: "feature-omitted",
      severity: "warning",
      count: source.length,
      locations,
    };
    expect(output.report.issues).toContainEqual(expected);
    const decoded = await decodeXlsx(output.bytes);
    expect(decoded.report.issues).toContainEqual(expected);
    expect(
      source.map((_formula, row) =>
        getCellContent(getActiveSheet(decoded.workbook), { row, column: 0 }),
      ),
    ).toEqual(source.map((formula) => ({ kind: "formula", formula: { source: formula } })));

    parts["xl/externalLinks/externalLink1.xml"] = strToU8("<externalLink/>");
    await expect(decodeXlsx(zipSync(parts))).rejects.toMatchObject({
      report: {
        issues: expect.arrayContaining([
          expect.objectContaining({ code: "external-content", severity: "block" }),
        ]),
      },
    });
  });

  test("ignores strings, table references and scoped functions when reporting formula support", () => {
    for (const source of [
      '="[1]Other!A1 + UNKNOWN(A1)"',
      "=SUM(TableName[Column],1)",
      "=LET(handler,LAMBDA(arg,arg+1),handler(3))",
      "=_xlfn.LET(_xlpm.handler,_xlfn.LAMBDA(_xlpm.arg,_xlpm.arg+1),_xlpm.handler(3))",
      "=MAP(A1:A2,LAMBDA(item,item+1))",
    ])
      expect(findFormulaSupportLoss(source), source).toBeUndefined();

    expect(findFormulaSupportLoss("=LET(left,1,vendor.DO_WORK(left))")).toEqual({
      kind: "unknownFunction",
      name: "vendor.DO_WORK",
    });
    expect(findFormulaSupportLoss("=SUM('C:\\External\\[Other.xlsx]Data'!A1:B3)")).toEqual({
      kind: "externalReference",
    });
  });
});
