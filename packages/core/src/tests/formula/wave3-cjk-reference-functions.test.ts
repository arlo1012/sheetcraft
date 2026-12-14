import { describe, expect, test } from "vitest";
import {
  createFormulaError,
  evaluateFormula,
  evaluateFormulaRuntime,
  getFormulaFunctionMetadata,
  type FormulaEvaluationResolver,
  type FormulaValue,
} from "../../formula/index.js";
import { formulaArray } from "../../formula/runtime.js";
import {
  createSheet,
  createWorkbook,
  createWorkbookEvaluator,
  insertSheet,
  setCellContent,
} from "../../workbook.js";

function gridResolver(entries: readonly [string, FormulaValue][] = []): FormulaEvaluationResolver {
  const cells = new Map(entries);
  return {
    resolveCell: ({ row, column }) => cells.get(`${row}:${column}`) ?? null,
    resolveRange: ({ start, end }) => {
      const result: FormulaValue[] = [];
      for (let row = start.row; row <= end.row; row += 1) {
        for (let column = start.column; column <= end.column; column += 1) {
          result.push(cells.get(`${row}:${column}`) ?? null);
        }
      }
      return result;
    },
  };
}

describe("Wave 3B-2 metadata contracts", () => {
  test("registers all 18 functions with exact category, arity, and argument labels", () => {
    const metadata = getFormulaFunctionMetadata();
    const byName = new Map(metadata.map((item) => [item.name, item]));

    expect(byName.get("PROPER")).toEqual({
      name: "PROPER",
      category: "Text",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "text" }],
      lazy: false,
    });
    expect(byName.get("LENB")).toEqual({
      name: "LENB",
      category: "Text",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "text" }],
      lazy: false,
    });
    expect(byName.get("LEFTB")).toEqual({
      name: "LEFTB",
      category: "Text",
      minArgs: 1,
      maxArgs: 2,
      arguments: [{ name: "text" }, { name: "num_bytes", optional: true }],
      lazy: false,
    });
    expect(byName.get("RIGHTB")).toEqual({
      name: "RIGHTB",
      category: "Text",
      minArgs: 1,
      maxArgs: 2,
      arguments: [{ name: "text" }, { name: "num_bytes", optional: true }],
      lazy: false,
    });
    expect(byName.get("MIDB")).toEqual({
      name: "MIDB",
      category: "Text",
      minArgs: 3,
      maxArgs: 3,
      arguments: [{ name: "text" }, { name: "start_num" }, { name: "num_bytes" }],
      lazy: false,
    });
    expect(byName.get("FINDB")).toEqual({
      name: "FINDB",
      category: "Text",
      minArgs: 2,
      maxArgs: 3,
      arguments: [
        { name: "find_text" },
        { name: "within_text" },
        { name: "start_num", optional: true },
      ],
      lazy: false,
    });
    expect(byName.get("SEARCHB")).toEqual({
      name: "SEARCHB",
      category: "Text",
      minArgs: 2,
      maxArgs: 3,
      arguments: [
        { name: "find_text" },
        { name: "within_text" },
        { name: "start_num", optional: true },
      ],
      lazy: false,
    });
    expect(byName.get("REPLACEB")).toEqual({
      name: "REPLACEB",
      category: "Text",
      minArgs: 4,
      maxArgs: 4,
      arguments: [
        { name: "old_text" },
        { name: "start_num" },
        { name: "num_bytes" },
        { name: "new_text" },
      ],
      lazy: false,
    });
    expect(byName.get("ASC")).toEqual({
      name: "ASC",
      category: "Text",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "text" }],
      lazy: false,
    });
    expect(byName.get("DBCS")).toEqual({
      name: "DBCS",
      category: "Text",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "text" }],
      lazy: false,
    });
    expect(byName.get("ISFORMULA")).toEqual({
      name: "ISFORMULA",
      category: "Information",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "reference" }],
      lazy: false,
    });
    expect(byName.get("ISREF")).toEqual({
      name: "ISREF",
      category: "Information",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "value" }],
      lazy: false,
    });
    expect(byName.get("SHEET")).toEqual({
      name: "SHEET",
      category: "Information",
      minArgs: 0,
      maxArgs: 1,
      arguments: [{ name: "value", optional: true }],
      lazy: false,
    });
    expect(byName.get("SHEETS")).toEqual({
      name: "SHEETS",
      category: "Information",
      minArgs: 0,
      maxArgs: 1,
      arguments: [{ name: "reference", optional: true }],
      lazy: false,
    });
    expect(byName.get("FORMULATEXT")).toEqual({
      name: "FORMULATEXT",
      category: "Lookup",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "reference" }],
      lazy: false,
    });
    expect(byName.get("INDIRECT")).toEqual({
      name: "INDIRECT",
      category: "Lookup",
      minArgs: 1,
      maxArgs: 2,
      arguments: [{ name: "ref_text" }, { name: "a1", optional: true }],
      lazy: false,
      volatile: true,
    });
    expect(byName.get("OFFSET")).toEqual({
      name: "OFFSET",
      category: "Lookup",
      minArgs: 3,
      maxArgs: 5,
      arguments: [
        { name: "reference" },
        { name: "rows" },
        { name: "cols" },
        { name: "height", optional: true },
        { name: "width", optional: true },
      ],
      lazy: false,
      volatile: true,
    });
    expect(byName.get("HYPERLINK")).toEqual({
      name: "HYPERLINK",
      category: "Lookup",
      minArgs: 1,
      maxArgs: 2,
      arguments: [{ name: "link_location" }, { name: "friendly_name", optional: true }],
      lazy: false,
    });
  });
});

describe("Wave 3B-2 Text & CJK DBCS functions", () => {
  test("PROPER capitalizes after non-letters with Unicode awareness", () => {
    const resolver = gridResolver([
      ["0:0", "hello WORLD"],
      ["0:1", "2-cent's worth"],
      ["0:2", "éCOLE d'été"],
    ]);
    expect(evaluateFormula('=PROPER("this is a TITLE")', resolver)).toBe("This Is A Title");
    expect(evaluateFormula('=PROPER("76Budget")', resolver)).toBe("76Budget");
    expect(evaluateFormula("=PROPER(A1)", resolver)).toBe("Hello World");
    expect(evaluateFormula("=PROPER(B1)", resolver)).toBe("2-Cent'S Worth");
    expect(evaluateFormula("=PROPER(C1)", resolver)).toBe("École D'Été");
    expect(evaluateFormula('=PROPER("中文 hello WORLD")', resolver)).toBe("中文 Hello World");
    expect(evaluateFormula("=PROPER(TRUE)", resolver)).toBe("True");
    expect(evaluateFormula('=PROPER("hello🙂world")', resolver)).toBe("Hello🙂World");
    expect(evaluateFormula('=PROPER("123abc")', resolver)).toBe("123Abc");
    expect(evaluateFormula('=PROPER("")', resolver)).toBe("");
    expect(evaluateFormula("=PROPER(#N/A)", resolver)).toEqual(createFormulaError("NA"));
  });

  test("LENB, LEFTB, RIGHTB compute DBCS byte widths and omit half-cut boundaries", () => {
    const resolver = gridResolver([
      ["0:0", "中文A"],
      ["0:1", "ｶﾀｶﾅ"],
      ["0:2", "カタカナ"],
    ]);
    expect(evaluateFormula('=LENB("中文A")', resolver)).toBe(5);
    expect(evaluateFormula("=LENB(A1)", resolver)).toBe(5);
    expect(evaluateFormula("=LENB(B1)", resolver)).toBe(4);
    expect(evaluateFormula("=LENB(C1)", resolver)).toBe(8);
    expect(evaluateFormula('=LENB("｡｢｣､･ﾞﾟ🙂A")', resolver)).toBe(10);
    expect(evaluateFormula('=LENB("")', resolver)).toBe(0);
    expect(evaluateFormula("=LENB(1234)", resolver)).toBe(4);
    expect(evaluateFormula("=LENB(#DIV/0!)", resolver)).toEqual(createFormulaError("DIV0"));

    expect(evaluateFormula('=LEFTB("中文",3)', resolver)).toBe("中");
    expect(evaluateFormula('=LEFTB("中文",1)', resolver)).toBe("");
    expect(evaluateFormula('=LEFTB("中文")', resolver)).toBe("");
    expect(evaluateFormula('=LEFTB("A中文",3)', resolver)).toBe("A中");
    expect(evaluateFormula("=LEFTB(A1,3)", resolver)).toBe("中");
    expect(evaluateFormula("=LEFTB(A1,4)", resolver)).toBe("中文");
    expect(evaluateFormula("=LEFTB(B1,3)", resolver)).toBe("ｶﾀｶ");
    expect(evaluateFormula('=LEFTB("中文",-1)', resolver)).toEqual(createFormulaError("VALUE"));

    expect(evaluateFormula('=RIGHTB("中文",3)', resolver)).toBe("文");
    expect(evaluateFormula('=RIGHTB("中文",1)', resolver)).toBe("");
    expect(evaluateFormula('=RIGHTB("中文")', resolver)).toBe("");
    expect(evaluateFormula('=RIGHTB("中文A",3)', resolver)).toBe("文A");
    expect(evaluateFormula("=RIGHTB(A1,3)", resolver)).toBe("文A");
    expect(evaluateFormula("=RIGHTB(B1,2)", resolver)).toBe("ｶﾅ");
    expect(evaluateFormula('=RIGHTB("中文",-1)', resolver)).toEqual(createFormulaError("VALUE"));
  });

  test("MIDB and REPLACEB replace half-cut DBCS bytes with spaces", () => {
    const resolver = gridResolver([
      ["0:0", "中文"],
      ["0:1", "中A文"],
    ]);
    expect(evaluateFormula('=MIDB("中文",1,3)', resolver)).toBe("中 ");
    expect(evaluateFormula('=MIDB("中文",2,3)', resolver)).toBe(" 文");
    expect(evaluateFormula('=MIDB("中文",2,2)', resolver)).toBe("  ");
    expect(evaluateFormula('=MIDB("中文",1,1)', resolver)).toBe(" ");
    expect(evaluateFormula('=MIDB("中文",2,1)', resolver)).toBe(" ");
    expect(evaluateFormula("=MIDB(A1,5,2)", resolver)).toBe("");
    expect(evaluateFormula("=MIDB(B1,3,3)", resolver)).toBe("A文");
    expect(evaluateFormula('=MIDB("中文",1,0)', resolver)).toBe("");
    expect(evaluateFormula('=MIDB("中文",0,2)', resolver)).toEqual(createFormulaError("VALUE"));
    expect(evaluateFormula('=MIDB("中文",1,-1)', resolver)).toEqual(createFormulaError("VALUE"));

    expect(evaluateFormula('=REPLACEB("中文",1,2,"A")', resolver)).toBe("A文");
    expect(evaluateFormula('=REPLACEB("中文",1,1,"A")', resolver)).toBe("A 文");
    expect(evaluateFormula('=REPLACEB("中文",2,1,"A")', resolver)).toBe(" A文");
    expect(evaluateFormula('=REPLACEB("中文",2,2,"A")', resolver)).toBe(" A ");
    expect(evaluateFormula('=REPLACEB("中文",4,5,"A")', resolver)).toBe("中 A");
    expect(evaluateFormula('=REPLACEB("中文",5,2,"A")', resolver)).toBe("中文A");
    expect(evaluateFormula('=REPLACEB("中文",2,0,"X")', resolver)).toBe(" X 文");
    expect(evaluateFormula('=REPLACEB(A1,2,1,"")', resolver)).toBe(" 文");
    expect(evaluateFormula('=REPLACEB("中文",0,1,"A")', resolver)).toEqual(
      createFormulaError("VALUE"),
    );
    expect(evaluateFormula('=REPLACEB("中文",1,-1,"A")', resolver)).toEqual(
      createFormulaError("VALUE"),
    );
  });

  test("FINDB and SEARCHB locate 1-based byte offsets with boundary alignment and wildcards", () => {
    const resolver = gridResolver([
      ["0:0", "中文AB"],
      ["0:1", "中a*b文"],
    ]);
    expect(evaluateFormula('=FINDB("文","中文")', resolver)).toBe(3);
    expect(evaluateFormula('=FINDB("文","中文",2)', resolver)).toBe(3);
    expect(evaluateFormula('=FINDB("中","中文",2)', resolver)).toEqual(createFormulaError("VALUE"));
    expect(evaluateFormula('=FINDB("A",A1)', resolver)).toBe(5);
    expect(evaluateFormula('=FINDB("a",A1)', resolver)).toEqual(createFormulaError("VALUE"));
    expect(evaluateFormula('=FINDB("B","中AB",2)', resolver)).toBe(4);
    expect(evaluateFormula('=FINDB("","中文")', resolver)).toBe(1);
    expect(evaluateFormula('=FINDB("","")', resolver)).toBe(1);
    expect(evaluateFormula('=FINDB("x","中文")', resolver)).toEqual(createFormulaError("VALUE"));
    expect(evaluateFormula('=FINDB("文","中文",5)', resolver)).toEqual(createFormulaError("VALUE"));
    expect(evaluateFormula('=FINDB("文","中文",0)', resolver)).toEqual(createFormulaError("VALUE"));

    expect(evaluateFormula('=SEARCHB("a",A1)', resolver)).toBe(5);
    expect(evaluateFormula('=SEARCHB("?文","中A文")', resolver)).toBe(3);
    expect(evaluateFormula('=SEARCHB("*文","中A文")', resolver)).toBe(1);
    expect(evaluateFormula('=SEARCHB("A~*B",B1)', resolver)).toBe(3);
    expect(evaluateFormula('=SEARCHB("文","中文",2)', resolver)).toBe(3);
    expect(evaluateFormula('=SEARCHB("中","中文",2)', resolver)).toEqual(
      createFormulaError("VALUE"),
    );
    expect(evaluateFormula('=SEARCHB("Ａ","ａ")', resolver)).toBe(1);
    expect(evaluateFormula('=SEARCHB("x","中文")', resolver)).toEqual(createFormulaError("VALUE"));
  });

  test("ASC and DBCS convert fullwidth ASCII, spaces, and Katakana inversely", () => {
    const resolver = gridResolver([
      ["0:0", "　ＡＢＣ１２３！～"],
      ["0:1", " ABC123!~"],
    ]);
    expect(evaluateFormula("=ASC(A1)", resolver)).toBe(" ABC123!~");
    expect(
      evaluateFormula('=ASC("カタカナ・ガギグゲゴ・パピプペポ・ヴヷヺ「。」、")', resolver),
    ).toBe("ｶﾀｶﾅ･ｶﾞｷﾞｸﾞｹﾞｺﾞ･ﾊﾟﾋﾟﾌﾟﾍﾟﾎﾟ･ｳﾞﾜﾞｦﾞ｢｡｣､");
    expect(evaluateFormula('=ASC("中文あいう")', resolver)).toBe("中文あいう");
    expect(evaluateFormula("=ASC(123)", resolver)).toBe("123");

    expect(evaluateFormula("=DBCS(B1)", resolver)).toBe("　ＡＢＣ１２３！～");
    expect(evaluateFormula('=DBCS("ｶﾀｶﾅ･ｶﾞｷﾞｸﾞｹﾞｺﾞ･ﾊﾟﾋﾟﾌﾟﾍﾟﾎﾟ･ｳﾞﾜﾞｦﾞ｢｡｣､")', resolver)).toBe(
      "カタカナ・ガギグゲゴ・パピプペポ・ヴヷヺ「。」、",
    );
    expect(evaluateFormula('=DBCS("ｶﾟ")', resolver)).toBe("カ゜");
    expect(evaluateFormula('=DBCS(ASC("　ＡＢＣ　ガパヴ　中文"))', resolver)).toBe(
      "　ＡＢＣ　ガパヴ　中文",
    );
  });
});

describe("Wave 3B-2 Information & Reference functions", () => {
  test("ISFORMULA, FORMULATEXT, ISREF, SHEET, SHEETS, INDIRECT, OFFSET, HYPERLINK", () => {
    const workbook = createWorkbook({ id: "w3b2", sheetId: "s1", sheetName: "Main" });
    const s2 = createSheet("Second Sheet", "s2");
    const s3 = createSheet("Third", "s3");
    insertSheet(workbook, s2);
    insertSheet(workbook, s3);

    const s1 = workbook.sheets.get("s1")!;
    setCellContent(s1, { row: 0, column: 0 }, { kind: "literal", value: 10 }); // A1
    setCellContent(s1, { row: 0, column: 1 }, { kind: "formula", formula: { source: "=A1*2" } }); // B1
    setCellContent(s1, { row: 1, column: 0 }, { kind: "formula", formula: { source: "=1/0" } }); // A2 (#DIV/0!)
    setCellContent(s1, { row: 1, column: 1 }, { kind: "literal", value: "text" }); // B2
    setCellContent(s1, { row: 2, column: 0 }, { kind: "error", error: createFormulaError("REF") }); // A3 (#REF! literal)
    setCellContent(
      s1,
      { row: 2, column: 1 },
      { kind: "formula", formula: { source: '=FORMULATEXT(INDIRECT("B3"))' } },
    ); // B3 (self-inspecting formula via INDIRECT)
    setCellContent(
      s1,
      { row: 3, column: 0 },
      { kind: "formula", formula: { source: '=ISFORMULA(INDIRECT("A4"))' } },
    ); // A4 (self-inspecting via INDIRECT)
    setCellContent(s1, { row: 4, column: 0 }, { kind: "literal", value: 100 }); // A5
    setCellContent(s1, { row: 4, column: 1 }, { kind: "literal", value: 200 }); // B5
    setCellContent(s1, { row: 5, column: 0 }, { kind: "literal", value: 300 }); // A6
    setCellContent(s1, { row: 5, column: 1 }, { kind: "literal", value: 400 }); // B6
    setCellContent(
      s1,
      { row: 0, column: 3 },
      { kind: "formula", formula: { source: "=SEQUENCE(2,1,7)" } },
    ); // D1#
    setCellContent(s2, { row: 1, column: 2 }, { kind: "formula", formula: { source: "=55+5" } }); // 'Second Sheet'!C2

    workbook.definedNames.set("dn1", {
      id: "dn1",
      name: "TargetBox",
      reference: { sheetId: s1.id, start: { row: 4, column: 0 }, end: { row: 5, column: 1 } },
    });

    const evalMain = createWorkbookEvaluator(workbook, s1.id);
    const evalSecond = evalMain.forSheet!(s2.id);
    const evaluateMain = evalMain.evaluateFormula;
    const evaluateSecond = evalSecond.evaluateFormula;
    if (!evaluateMain || !evaluateSecond) {
      throw new Error("Expected workbook evaluator to support evaluateFormula");
    }

    // ISFORMULA
    expect(evaluateMain("=ISFORMULA(B1)", { row: 8, column: 0 })).toBe(true);
    expect(evaluateMain("=ISFORMULA(A1)", { row: 8, column: 0 })).toBe(false);
    expect(evaluateMain("=ISFORMULA(A2)", { row: 8, column: 0 })).toBe(true);
    expect(evaluateMain("=ISFORMULA(Z99)", { row: 8, column: 0 })).toBe(false);
    expect(evaluateMain("=ISFORMULA(123)", { row: 8, column: 0 })).toEqual(
      createFormulaError("VALUE"),
    );
    expect(evaluateMain("=ISFORMULA((A1,B1))", { row: 8, column: 0 })).toEqual(
      createFormulaError("VALUE"),
    );
    expect(evaluateMain("=ISFORMULA('Main:Third'!A1)", { row: 8, column: 0 })).toEqual(
      createFormulaError("VALUE"),
    );
    expect(evaluateMain("=ISFORMULA(Missing!A1)", { row: 8, column: 0 })).toEqual(
      createFormulaError("REF"),
    );
    expect(evalMain.getComputedValue({ row: 3, column: 0 })).toBe(true); // A4 self-check via INDIRECT
    setCellContent(
      s1,
      { row: 7, column: 0 },
      { kind: "formula", formula: { source: "=ISFORMULA(A1:B2)" } },
    );
    expect(evalMain.getRuntimeValue!({ row: 7, column: 0 })).toEqual(
      formulaArray([
        [false, true],
        [true, false],
      ]),
    );

    // FORMULATEXT
    expect(evaluateMain("=FORMULATEXT(B1)", { row: 8, column: 0 })).toBe("=A1*2");
    expect(evaluateMain("=FORMULATEXT(A1:B2)", { row: 8, column: 0 })).toEqual(
      createFormulaError("NA"),
    );
    expect(evaluateMain("=FORMULATEXT(B1:C2)", { row: 8, column: 0 })).toBe("=A1*2");
    expect(evaluateMain("=FORMULATEXT(A2)", { row: 8, column: 0 })).toBe("=1/0");
    expect(evaluateMain("=FORMULATEXT(A3)", { row: 8, column: 0 })).toEqual(
      createFormulaError("NA"),
    );
    expect(evalMain.getComputedValue({ row: 2, column: 1 })).toBe('=FORMULATEXT(INDIRECT("B3"))');
    expect(evaluateMain("=FORMULATEXT('Second Sheet'!C2)", { row: 8, column: 0 })).toBe("=55+5");
    expect(evaluateMain("=FORMULATEXT(1)", { row: 8, column: 0 })).toEqual(
      createFormulaError("VALUE"),
    );
    expect(evaluateMain("=FORMULATEXT((A1,B1))", { row: 8, column: 0 })).toEqual(
      createFormulaError("VALUE"),
    );
    expect(evaluateMain("=FORMULATEXT(Missing!A1)", { row: 8, column: 0 })).toEqual(
      createFormulaError("REF"),
    );

    // ISREF
    expect(evaluateMain("=ISREF(A1)", { row: 8, column: 0 })).toBe(true);
    expect(evaluateMain("=ISREF(A2)", { row: 8, column: 0 })).toBe(true);
    expect(evaluateMain("=ISREF(A3)", { row: 8, column: 0 })).toBe(true);
    expect(evaluateMain("=ISREF(A1:B2)", { row: 8, column: 0 })).toBe(true);
    expect(evaluateMain("=ISREF((A1,B2))", { row: 8, column: 0 })).toBe(true);
    expect(evaluateMain("=ISREF('Main:Third'!A1)", { row: 8, column: 0 })).toBe(true);
    expect(evaluateMain("=ISREF(#REF!)", { row: 8, column: 0 })).toBe(false);
    expect(evaluateMain("=ISREF(1+1)", { row: 8, column: 0 })).toBe(false);
    expect(evaluateMain('=ISREF("A1")', { row: 8, column: 0 })).toBe(false);
    expect(evaluateMain('=ISREF(INDIRECT("A2"))', { row: 8, column: 0 })).toBe(true);
    expect(evaluateMain('=ISREF(INDIRECT("Missing!A1"))', { row: 8, column: 0 })).toBe(false);
    expect(evaluateMain("=ISREF(OFFSET(A1,1,0))", { row: 8, column: 0 })).toBe(true);
    expect(evaluateMain("=ISREF(OFFSET(A1,-1,0))", { row: 8, column: 0 })).toBe(false);
    expect(evaluateMain("=ISREF(Missing!A1)", { row: 8, column: 0 })).toBe(false);

    // SHEET & SHEETS
    expect(evaluateMain("=SHEET()", { row: 8, column: 0 })).toBe(1);
    expect(evaluateSecond("=SHEET()", { row: 8, column: 0 })).toBe(2);
    expect(evaluateMain("=SHEET(A1)", { row: 8, column: 0 })).toBe(1);
    expect(evaluateMain("=SHEET('Second Sheet'!C2)", { row: 8, column: 0 })).toBe(2);
    expect(evaluateMain('=SHEET("Second Sheet")', { row: 8, column: 0 })).toBe(2);
    expect(evaluateMain('=SHEET("NoSuchSheet")', { row: 8, column: 0 })).toEqual(
      createFormulaError("NA"),
    );
    expect(evaluateMain("=SHEET(123)", { row: 8, column: 0 })).toEqual(createFormulaError("VALUE"));
    expect(evaluateMain("=SHEET('Main:Third'!A1)", { row: 8, column: 0 })).toEqual(
      createFormulaError("VALUE"),
    );
    expect(evaluateMain("=SHEET(Missing!A1)", { row: 8, column: 0 })).toEqual(
      createFormulaError("REF"),
    );

    expect(evaluateMain("=SHEETS()", { row: 8, column: 0 })).toBe(3);
    expect(evaluateMain("=SHEETS(A1)", { row: 8, column: 0 })).toBe(1);
    expect(evaluateMain("=SHEETS('Second Sheet'!A1:B2)", { row: 8, column: 0 })).toBe(1);
    expect(evaluateMain("=SHEETS('Main:Third'!A1)", { row: 8, column: 0 })).toBe(3);
    expect(evaluateMain("=SHEETS(Third:Main!A1:B2)", { row: 8, column: 0 })).toBe(3);
    expect(evaluateMain("=SHEETS((A1,B1))", { row: 8, column: 0 })).toEqual(
      createFormulaError("VALUE"),
    );
    expect(evaluateMain("=SHEETS(1)", { row: 8, column: 0 })).toEqual(createFormulaError("VALUE"));

    // INDIRECT & OFFSET (A1, R1C1, defined name, spill, reference chaining)
    expect(evaluateMain('=INDIRECT("B1")', { row: 8, column: 0 })).toBe(20);
    expect(evaluateMain('=INDIRECT("R1C2",FALSE)', { row: 8, column: 0 })).toBe(20);
    expect(evaluateMain('=INDIRECT("R[-1]C[1]",FALSE)', { row: 1, column: 0 })).toBe(20);
    expect(evaluateMain("=INDIRECT(\"'Second Sheet'!C2\")", { row: 8, column: 0 })).toBe(60);
    expect(evaluateMain('=SUM(INDIRECT("TargetBox"))', { row: 8, column: 0 })).toBe(1000);
    expect(evaluateMain('=SUM(INDIRECT("D1#"))', { row: 8, column: 0 })).toBe(15);
    expect(evaluateMain('=FORMULATEXT(INDIRECT("B1"))', { row: 8, column: 0 })).toBe("=A1*2");
    expect(evaluateMain('=FORMULATEXT(INDIRECT("A2"))', { row: 8, column: 0 })).toBe("=1/0");
    expect(evaluateMain('=ISFORMULA(INDIRECT("A2"))', { row: 8, column: 0 })).toBe(true);
    expect(evaluateMain("=INDIRECT(123)", { row: 8, column: 0 })).toEqual(
      createFormulaError("REF"),
    );
    expect(evaluateMain("=INDIRECT(Z99)", { row: 8, column: 0 })).toEqual(
      createFormulaError("REF"),
    );
    expect(evaluateMain('=INDIRECT("A1","bad")', { row: 8, column: 0 })).toEqual(
      createFormulaError("VALUE"),
    );

    expect(evaluateMain("=OFFSET(A5,0,1)", { row: 8, column: 0 })).toBe(200);
    expect(evaluateMain("=OFFSET(A5,0.9,1.9)", { row: 8, column: 0 })).toBe(200);
    expect(evaluateMain("=SUM(OFFSET(A5,0,0,2,2))", { row: 8, column: 0 })).toBe(1000);
    expect(evaluateMain("=SUM(OFFSET(A5:B6,1,0,1,))", { row: 8, column: 0 })).toBe(700);
    expect(evaluateMain("=ROW(OFFSET(A5,1,1))", { row: 8, column: 0 })).toBe(6);
    expect(evaluateMain("=OFFSET('Second Sheet'!C2,0,0)", { row: 8, column: 0 })).toBe(60);
    expect(evaluateMain("=FORMULATEXT(OFFSET(A1,0,1))", { row: 8, column: 0 })).toBe("=A1*2");
    expect(evaluateMain("=ISREF(OFFSET(A1,1,0))", { row: 8, column: 0 })).toBe(true);
    expect(evaluateMain("=OFFSET(A1,-1,0)", { row: 8, column: 0 })).toEqual(
      createFormulaError("REF"),
    );
    expect(evaluateMain("=OFFSET(A1,0,0,0,1)", { row: 8, column: 0 })).toEqual(
      createFormulaError("REF"),
    );
    expect(evaluateMain("=OFFSET(123,0,0)", { row: 8, column: 0 })).toEqual(
      createFormulaError("VALUE"),
    );
    expect(evaluateMain("=OFFSET((A1,B1),0,0)", { row: 8, column: 0 })).toEqual(
      createFormulaError("VALUE"),
    );

    // HYPERLINK
    expect(
      evaluateMain('=HYPERLINK("https://example.com","Example")', {
        row: 8,
        column: 0,
      }),
    ).toBe("Example");
    expect(evaluateMain('=HYPERLINK("https://example.com")', { row: 8, column: 0 })).toBe(
      "https://example.com",
    );
    expect(evaluateMain('=HYPERLINK("https://example.com",)', { row: 8, column: 0 })).toBe(
      "https://example.com",
    );
    expect(evaluateMain('=HYPERLINK("https://example.com",A1)', { row: 8, column: 0 })).toBe(10);
    expect(evaluateMain('=HYPERLINK(#N/A,"Example")', { row: 8, column: 0 })).toEqual(
      createFormulaError("NA"),
    );
    expect(evaluateMain('=HYPERLINK("https://example.com",A2)', { row: 8, column: 0 })).toEqual(
      createFormulaError("DIV0"),
    );
  });

  test("ISFORMULA and FORMULATEXT return NA when resolver has no formula-source hook", () => {
    const resolver = gridResolver([["0:0", 1]]);
    expect(evaluateFormulaRuntime("=ISFORMULA(A1)", resolver)).toEqual(createFormulaError("NA"));
    expect(evaluateFormulaRuntime("=FORMULATEXT(A1)", resolver)).toEqual(createFormulaError("NA"));
  });
});
