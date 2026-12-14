import { XMLValidator } from "fast-xml-parser";
import { strFromU8, unzipSync } from "fflate/browser";
import {
  DEFAULT_FORMULA_FUNCTION_REGISTRY,
  normalizeFormulaFunctionName,
  type FormulaFunctionDefinition,
  type FormulaFunctionRegistry,
} from "@sheetcraft/core/formula";
import {
  createWorkbook,
  createWorkbookEvaluator,
  getActiveSheet,
  setCellContent,
} from "@sheetcraft/core/workbook";
import { describe, expect, test } from "vitest";
import { createFormulaCacheEligibility, createIterativeFormulaCache } from "../../formula-cache.js";
import { encodeXlsx } from "../../index.js";
import { xlsxFormula } from "../../native/writer-formulas.js";
import { preflightXlsxArchive } from "../../zip-preflight.js";

function stubRegistry(names: readonly string[]): FormulaFunctionRegistry {
  const extras = new Map<string, FormulaFunctionDefinition>(
    names.map((name) => [
      name,
      {
        metadata: {
          name,
          category: "Logical",
          minArgs: 0,
          maxArgs: null,
          arguments: [],
          lazy: false,
          ...(name === "MAP" || name === "RANDARRAY" ? { arrayResult: true } : {}),
          ...(name === "RANDARRAY" ? { volatile: true } : {}),
        },
        evaluate: () => 0,
      },
    ]),
  );
  return {
    get: (name) =>
      DEFAULT_FORMULA_FUNCTION_REGISTRY.get(name) ?? extras.get(normalizeFormulaFunctionName(name)),
    list: () => [
      ...DEFAULT_FORMULA_FUNCTION_REGISTRY.list(),
      ...[...extras.values()].map((item) => item.metadata),
    ],
  };
}

describe("LET, LAMBDA and Wave 3 XLSX interop", () => {
  test("prefixes LET/LAMBDA and lexical _xlpm. bindings while protecting literals and shadowed names", () => {
    expect(xlsxFormula("=LET(x, 2, x*3)")).toBe("_xlfn.LET(_xlpm.x, 2, _xlpm.x*3)");
    expect(xlsxFormula("LAMBDA(x, y, x+y)")).toBe(
      "_xlfn.LAMBDA(_xlpm.x, _xlpm.y, _xlpm.x+_xlpm.y)",
    );
    expect(xlsxFormula("=LAMBDA(x, x+1)(5)")).toBe("_xlfn.LAMBDA(_xlpm.x, _xlpm.x+1)(5)");

    // Nested lambdas, sequential LET scope, parenthesized calls and curried invocation.
    expect(xlsxFormula("=LET(x, x+1, y, x+2, LET(x, x+10, x+y))")).toBe(
      "_xlfn.LET(_xlpm.x, x+1, _xlpm.y, _xlpm.x+2, _xlfn.LET(_xlpm.x, _xlpm.x+10, _xlpm.x+_xlpm.y))",
    );
    expect(xlsxFormula("=LET(f, LAMBDA(x, LAMBDA(y, x+y)), f(2)(3))")).toBe(
      "_xlfn.LET(_xlpm.f, _xlfn.LAMBDA(_xlpm.x, _xlfn.LAMBDA(_xlpm.y, _xlpm.x+_xlpm.y)), _xlpm.f(2)(3))",
    );
    expect(xlsxFormula("=LET(f, LAMBDA(x, (x)+1), (f)(5) + (x))")).toBe(
      "_xlfn.LET(_xlpm.f, _xlfn.LAMBDA(_xlpm.x, (_xlpm.x)+1), (_xlpm.f)(5) + (x))",
    );
    expect(xlsxFormula("=LET(x, 1, x) + x")).toBe("_xlfn.LET(_xlpm.x, 1, _xlpm.x) + x");

    // Shadowed built-in future/worksheet names emit _xlpm.<name>(...), never _xlfn._xlpm.<name>.
    expect(xlsxFormula("=LET(map, LAMBDA(x,x+1), map(5))")).toBe(
      "_xlfn.LET(_xlpm.map, _xlfn.LAMBDA(_xlpm.x,_xlpm.x+1), _xlpm.map(5))",
    );
    expect(xlsxFormula("=LET(sort, LAMBDA(x,x), sort(A1:A3))")).toBe(
      "_xlfn.LET(_xlpm.sort, _xlfn.LAMBDA(_xlpm.x,_xlpm.x), _xlpm.sort(A1:A3))",
    );
    expect(xlsxFormula("=LET(let, LAMBDA(x,x+1), let(5))")).toBe(
      "_xlfn.LET(_xlpm.let, _xlfn.LAMBDA(_xlpm.x,_xlpm.x+1), _xlpm.let(5))",
    );
    expect(xlsxFormula("=LET(k, 10, MAP(A1:A3, LAMBDA(x, x+k)))")).toBe(
      "_xlfn.LET(_xlpm.k, 10, _xlfn.MAP(A1:A3, _xlfn.LAMBDA(_xlpm.x, _xlpm.x+_xlpm.k)))",
    );

    // Already-prefixed _xlfn./_xlpm. remain idempotent without double-prefixing.
    const roundtripped = "_xlfn.LET(_xlpm.map,_xlfn.LAMBDA(_xlpm.x,_xlpm.x+1),_xlpm.map(5))";
    expect(xlsxFormula(`=${roundtripped}`)).toBe(roundtripped);
    expect(xlsxFormula("=LET(_xlpm.x, 1, x + _xlpm.x)")).toBe(
      "_xlfn.LET(_xlpm.x, 1, _xlpm.x + _xlpm.x)",
    );

    // String literals and structured/sheet references remain untouched.
    expect(xlsxFormula('=LET(x, 1, "LAMBDA" & "x" & "LET(y,1,y)" & x)')).toBe(
      '_xlfn.LET(_xlpm.x, 1, "LAMBDA" & "x" & "LET(y,1,y)" & _xlpm.x)',
    );
    expect(xlsxFormula('=CONCAT("LAMBDA(x,x)", "LET(x,1,x)")')).toBe(
      '_xlfn.CONCAT("LAMBDA(x,x)", "LET(x,1,x)")',
    );
    expect(xlsxFormula("=LET(x, 1, 'LAMBDA'!A1 + Table1[LET] + x)")).toBe(
      "_xlfn.LET(_xlpm.x, 1, 'LAMBDA'!A1 + Table1[LET] + _xlpm.x)",
    );
    expect(xlsxFormula("=unclosed LET(x")).toBe("unclosed _xlfn.LET(x");

    for (const name of [
      "BYCOL",
      "BYROW",
      "DBCS",
      "EXPAND",
      "FORMULATEXT",
      "ISFORMULA",
      "ISOMITTED",
      "LAMBDA",
      "LET",
      "MAKEARRAY",
      "MAP",
      "MAXIFS",
      "MINIFS",
      "RANDARRAY",
      "REDUCE",
      "SCAN",
      "SHEET",
      "SHEETS",
      "SORTBY",
      "TEXTSPLIT",
      "TOCOL",
      "TOROW",
      "WRAPCOLS",
      "WRAPROWS",
    ]) {
      expect(xlsxFormula(`=${name}(A1)`), name).toBe(`_xlfn.${name}(A1)`);
    }
    for (const name of [
      "ASC",
      "CORREL",
      "DATEDIF",
      "DATEVALUE",
      "FINDB",
      "FORECAST",
      "FREQUENCY",
      "HYPERLINK",
      "INDIRECT",
      "INTERCEPT",
      "ISREF",
      "LEFTB",
      "LENB",
      "MDETERM",
      "MIDB",
      "MINVERSE",
      "MMULT",
      "NPV",
      "OFFSET",
      "PROPER",
      "REPLACEB",
      "RIGHTB",
      "SEARCHB",
      "SLOPE",
      "TIMEVALUE",
    ]) {
      expect(xlsxFormula(`=${name}(A1)`), name).toBe(`${name}(A1)`);
    }
  });

  test("emits XLDAPR metadata and t=array for Wave 3 dynamic array formulas", async () => {
    const workbook = createWorkbook({ id: "wave3-da", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);

    const dynamicFormulas = [
      "=SORTBY(A1:A3,B1:B3,-1)",
      '=TEXTSPLIT("a,b",",")',
      "=TOROW(A1:B2)",
      "=TOCOL(A1:B2)",
      "=WRAPROWS(A1:A4,2)",
      "=WRAPCOLS(A1:A4,2)",
      "=EXPAND(A1:B2,3,3,0)",
      "=RANDARRAY(2,2)",
      "=FREQUENCY(A1:A3,B1:B2)",
      "=MMULT(A1:B2,C1:D2)",
      "=MINVERSE(A1:B2)",
      "=MAP(A1:A3,LAMBDA(x,x*2))",
      "=SCAN(0,A1:A3,LAMBDA(acc,x,acc+x))",
      "=BYROW(A1:B2,LAMBDA(r,SUM(r)))",
      "=BYCOL(A1:B2,LAMBDA(c,SUM(c)))",
      "=MAKEARRAY(2,2,LAMBDA(r,c,r*c))",
      "=REDUCE(0,A1:A3,LAMBDA(acc,x,acc+x))",
      "=LET(map,LAMBDA(x,x+1),map(5))",
      "=LAMBDA(x,SEQUENCE(x))(3)",
    ];
    for (const [row, source] of dynamicFormulas.entries()) {
      setCellContent(sheet, { row, column: 0 }, { kind: "formula", formula: { source } });
    }
    setCellContent(
      sheet,
      { row: dynamicFormulas.length, column: 0 },
      { kind: "formula", formula: { source: "=LAMBDA(x,x+1)(5)" } },
    );

    const encoded = await encodeXlsx(workbook);
    expect((await preflightXlsxArchive(encoded.bytes)).issues).toEqual([]);
    const entries = unzipSync(encoded.bytes);
    for (const [path, bytes] of Object.entries(entries)) {
      if (path.endsWith(".xml") || path.endsWith(".rels")) {
        expect(XMLValidator.validate(strFromU8(bytes)), path).toBe(true);
      }
    }

    const sheetXml = strFromU8(entries["xl/worksheets/sheet1.xml"]!);
    for (const row of dynamicFormulas.keys()) {
      const address = `A${row + 1}`;
      expect(sheetXml).toMatch(
        new RegExp(`<c r="${address}"[^>]* cm="1"><f t="array" ref="${address}(?::[A-Z]+\\d+)?">`),
      );
    }
    expect(sheetXml).toContain("_xlfn.LET(_xlpm.map,_xlfn.LAMBDA(_xlpm.x,_xlpm.x+1),_xlpm.map(5))");

    const scalarRow = dynamicFormulas.length + 1;
    expect(sheetXml).toMatch(
      new RegExp(
        `<c r="A${scalarRow}"[^>]*><f>_xlfn\\.LAMBDA\\(_xlpm\\.x,_xlpm\\.x\\+1\\)\\(5\\)</f>`,
      ),
    );
    expect(sheetXml).not.toMatch(new RegExp(`<c r="A${scalarRow}"[^>]* cm="1"`));

    const metadataXml = strFromU8(entries["xl/metadata.xml"]!);
    expect(metadataXml).toContain('<metadataType name="XLDAPR"');
    expect(metadataXml).toContain('<xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/>');
  });

  test("handles LET/LAMBDA bindings and RANDARRAY/INDIRECT/OFFSET/LET/LAMBDA dependency exclusion", async () => {
    const registry = stubRegistry(["LET", "LAMBDA", "MAP", "RANDARRAY", "INDIRECT", "OFFSET"]);

    const workbook = createWorkbook({ id: "deps", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: 1 });
    setCellContent(sheet, { row: 1, column: 0 }, { kind: "literal", value: 2 });
    setCellContent(
      sheet,
      { row: 0, column: 1 },
      { kind: "formula", formula: { source: "=LET(x, 2, x*3)" } },
    );
    setCellContent(
      sheet,
      { row: 1, column: 1 },
      { kind: "formula", formula: { source: "=LET(f, LAMBDA(x, x+1), f(5))" } },
    );
    setCellContent(
      sheet,
      { row: 2, column: 1 },
      { kind: "formula", formula: { source: "=LAMBDA(x, x+1)(5)" } },
    );
    setCellContent(
      sheet,
      { row: 3, column: 1 },
      { kind: "formula", formula: { source: "=MAP(A1:A2, LAMBDA(x, x*2))" } },
    );
    setCellContent(
      sheet,
      { row: 4, column: 1 },
      { kind: "formula", formula: { source: "=LET(r, A1:A2, @r)" } },
    );
    setCellContent(
      sheet,
      { row: 5, column: 1 },
      { kind: "formula", formula: { source: "=LET(x, 2, x + MissingName)" } },
    );
    setCellContent(
      sheet,
      { row: 6, column: 1 },
      { kind: "formula", formula: { source: "=LET(x, x + 1, x)" } },
    );
    setCellContent(
      sheet,
      { row: 7, column: 1 },
      { kind: "formula", formula: { source: "=SUM(1)(2)" } },
    );
    // Cycle routed through LET initializer is still detected as ineligible.
    setCellContent(
      sheet,
      { row: 8, column: 1 },
      { kind: "formula", formula: { source: "=LET(x, C9, x+1)" } },
    );
    setCellContent(sheet, { row: 8, column: 2 }, { kind: "formula", formula: { source: "=B9" } });

    const eligible = createFormulaCacheEligibility(workbook, registry);
    expect(eligible(sheet.id, 0, 1)).toBe(true);
    expect(eligible(sheet.id, 1, 1)).toBe(true);
    expect(eligible(sheet.id, 2, 1)).toBe(true);
    expect(eligible(sheet.id, 3, 1)).toBe(true);
    expect(eligible(sheet.id, 4, 1)).toBe(true);
    expect(eligible(sheet.id, 5, 1)).toBe(false);
    expect(eligible(sheet.id, 6, 1)).toBe(false);
    expect(eligible(sheet.id, 7, 1)).toBe(false);
    expect(eligible(sheet.id, 8, 1)).toBe(false);

    // Iterative cache excludes RANDARRAY, INDIRECT, OFFSET, LET, LAMBDA in loops.
    for (const call of [
      "RANDARRAY(1,1)",
      'INDIRECT("B1")',
      "OFFSET(B1,0,0)",
      "LET(x, 1, x)",
      "LAMBDA(x, x)(1)",
      "LAMBDA(1)",
    ]) {
      const iterWorkbook = createWorkbook({ id: "iter", sheetId: "sheet" });
      iterWorkbook.calculation = {
        ...iterWorkbook.calculation,
        iterative: true,
        maxIterations: 50,
        maxChange: 0.0001,
      };
      const iterSheet = getActiveSheet(iterWorkbook);
      // Place the convergent loop at A1 so a potential spill at C1 cannot overlap A1.
      setCellContent(
        iterSheet,
        { row: 0, column: 0 },
        { kind: "formula", formula: { source: "=(A1+1)/2" } },
      );
      setCellContent(iterSheet, { row: 0, column: 1 }, { kind: "literal", value: 1 });
      setCellContent(
        iterSheet,
        { row: 0, column: 2 },
        { kind: "formula", formula: { source: `=(C1+${call})/2` } },
      );

      const evaluator = createWorkbookEvaluator(iterWorkbook, iterSheet.id);
      const iterCache = createIterativeFormulaCache(iterWorkbook, evaluator, registry);
      expect(iterCache(iterSheet.id, 0, 2), call).toBeUndefined();
      expect(iterCache(iterSheet.id, 0, 0), call).toBeTypeOf("number");

      const encoded = await encodeXlsx(iterWorkbook);
      const sheetXml = strFromU8(unzipSync(encoded.bytes)["xl/worksheets/sheet1.xml"]!);
      const c1Match = /<c\b(?=[^>]*\br="C1")[^>]*>([\s\S]*?)<\/c>/.exec(sheetXml);
      expect(c1Match?.[1]).not.toContain("<v>");
    }
  });
});
