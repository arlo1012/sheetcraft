import { afterEach, describe, expect, test, vi } from "vitest";
import {
  buildSheetFromDelimitedRows,
  createWorkbookFromDelimitedRows,
  decodeDelimitedBytes,
  detectDelimiter,
  encodeDelimitedBytes,
  parseDelimitedCellValue,
  parseDelimitedText,
  serializeSheetToDelimitedText,
} from "../../delimited-text.js";
import { createFormulaError } from "../../formula/types.js";
import {
  createCellKey,
  createSheet,
  createWorkbook,
  forEachSheetImageCell,
  getActiveSheet,
  getCellContent,
  insertSheet,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  setCellContent,
  setCellStyle,
  setColumnWidth,
  setRowHeight,
} from "../../workbook.js";

const GBK_CHINESE_CSV = new Uint8Array([
  0xd0, 0xd5, 0xc3, 0xfb, 0x2c, 0xc4, 0xea, 0xc1, 0xe4, 0x0d, 0x0a, 0xd5, 0xc5, 0xc8, 0xfd, 0x2c,
  0x32, 0x38,
]);

function encodeUtf16BeWithBom(text: string): Uint8Array {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes[0] = 0xfe;
  bytes[1] = 0xff;
  for (let index = 0; index < text.length; index += 1) {
    const codeUnit = text.charCodeAt(index);
    const offset = 2 + index * 2;
    bytes[offset] = codeUnit >>> 8;
    bytes[offset + 1] = codeUnit & 0xff;
  }
  return bytes;
}

function encodeUtf16LeNoBom(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length * 2);
  for (let index = 0; index < text.length; index += 1) {
    const codeUnit = text.charCodeAt(index);
    const offset = index * 2;
    bytes[offset] = codeUnit & 0xff;
    bytes[offset + 1] = codeUnit >>> 8;
  }
  return bytes;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("decodeDelimitedBytes", () => {
  test("auto-detects UTF-8 BOM, UTF-16LE BOM, and UTF-16BE BOM", () => {
    const sample = "Name,City\r\n张三,北京 😀";

    const utf8Bom = encodeDelimitedBytes(sample, "utf-8-bom");
    expect(decodeDelimitedBytes(utf8Bom)).toEqual({
      text: sample,
      encoding: "utf-8-bom",
    });

    const utf16Le = encodeDelimitedBytes(sample, "utf-16le");
    expect(decodeDelimitedBytes(utf16Le)).toEqual({
      text: sample,
      encoding: "utf-16le",
    });

    const utf16Be = encodeUtf16BeWithBom(sample);
    expect(decodeDelimitedBytes(utf16Be)).toEqual({
      text: sample,
      encoding: "utf-16be",
    });
  });

  test("auto-detects strict UTF-8 without BOM and falls back to GB18030 for Chinese legacy bytes", () => {
    const utf8Bytes = new TextEncoder().encode("姓名,城市\n李四,上海");
    expect(decodeDelimitedBytes(utf8Bytes, "auto")).toEqual({
      text: "姓名,城市\n李四,上海",
      encoding: "utf-8",
    });

    expect(decodeDelimitedBytes(GBK_CHINESE_CSV, "auto")).toEqual({
      text: "姓名,年龄\r\n张三,28",
      encoding: "gb18030",
    });
  });

  test("falls back to non-fatal UTF-8 when bytes are invalid in both UTF-8 and GB18030", () => {
    const malformed = new Uint8Array([0x41, 0xff, 0x42]);
    const result = decodeDelimitedBytes(malformed, "auto");
    expect(result.encoding).toBe("utf-8");
    expect(result.text).toBe("A\uFFFDB");
  });

  test("handles explicit encoding overrides and strips matching BOMs", () => {
    const utf8WithBom = new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x2c, 0x62]);
    expect(decodeDelimitedBytes(utf8WithBom, "utf-8")).toEqual({
      text: "a,b",
      encoding: "utf-8",
    });
    expect(decodeDelimitedBytes(new TextEncoder().encode("a,b"), "utf-8-bom")).toEqual({
      text: "a,b",
      encoding: "utf-8-bom",
    });

    expect(decodeDelimitedBytes(encodeUtf16LeNoBom("a\tb"), "utf-16le")).toEqual({
      text: "a\tb",
      encoding: "utf-16le",
    });
    expect(decodeDelimitedBytes(encodeUtf16BeWithBom("a;b"), "utf-16be")).toEqual({
      text: "a;b",
      encoding: "utf-16be",
    });

    expect(decodeDelimitedBytes(GBK_CHINESE_CSV, "gbk")).toEqual({
      text: "姓名,年龄\r\n张三,28",
      encoding: "gbk",
    });

    const gb18030FourByteCjk = new Uint8Array([0x95, 0x32, 0x82, 0x36]);
    expect(decodeDelimitedBytes(gb18030FourByteCjk, "gb18030")).toEqual({
      text: "\u{20000}",
      encoding: "gb18030",
    });
  });

  test("falls back from gbk to gb18030 when runtime lacks the gbk label", () => {
    const RealTextDecoder = globalThis.TextDecoder;
    const requestedLabels: string[] = [];
    vi.stubGlobal(
      "TextDecoder",
      class MockTextDecoder {
        private readonly inner: TextDecoder;
        constructor(label = "utf-8", options?: { fatal?: boolean; ignoreBOM?: boolean }) {
          requestedLabels.push(label);
          if (label === "gbk") {
            throw new RangeError("Unsupported encoding: gbk");
          }
          this.inner = new RealTextDecoder(label, options);
        }
        decode(input?: Uint8Array): string {
          return this.inner.decode(input);
        }
      },
    );

    const decoded = decodeDelimitedBytes(GBK_CHINESE_CSV, "gbk");
    expect(decoded).toEqual({
      text: "姓名,年龄\r\n张三,28",
      encoding: "gbk",
    });
    expect(requestedLabels).toEqual(["gbk", "gb18030"]);
  });

  test("throws a clear error when TextDecoder is unavailable on globalThis", () => {
    vi.stubGlobal("TextDecoder", undefined);
    expect(() => decodeDelimitedBytes(new Uint8Array([0x61]))).toThrow(/TextDecoder/i);
  });
});

describe("detectDelimiter", () => {
  test("prefers tab when filenameHint ends with .tsv or .tab (case-insensitive)", () => {
    expect(detectDelimiter("a,b,c\n1,2,3", "report.tsv")).toBe("\t");
    expect(detectDelimiter("a;b;c\n1;2;3", "REPORT.TAB")).toBe("\t");
    expect(detectDelimiter("a;b;c\n1;2;3", "europe.csv")).toBe(";");
  });

  test("detects comma, tab, and semicolon CSVs while ignoring delimiters inside quotes", () => {
    expect(detectDelimiter("name\tage\tcity\nAlice\t30\tNYC\nBob\t25\tLA")).toBe("\t");
    expect(detectDelimiter("name;age;city\nAlice;30;NYC\nBob;25;LA")).toBe(";");
    expect(detectDelimiter('name;notes\n"a,b,c";1\n"d,e,f";2\n"g,h,i";3')).toBe(";");
    expect(detectDelimiter('id,desc\n1,"line 1; still quoted;\nline 2; more;"\n2,"ok"')).toBe(",");
  });

  test("scores European CSV with unquoted decimal commas as semicolon-delimited", () => {
    const euroCsv = [
      "Name;Price;Notes",
      "Apple;1,50;sweet, crisp",
      "Banana;2,30;ripe, yellow",
      "Cherry;4,99;tart, red",
    ].join("\n");
    expect(detectDelimiter(euroCsv)).toBe(";");
  });

  test("defaults to comma when empty or no delimiter candidates appear", () => {
    expect(detectDelimiter("")).toBe(",");
    expect(detectDelimiter("single column\nvalue 1\nvalue 2")).toBe(",");
  });

  test("samples at most the first 20 non-empty lines", () => {
    const first20 = Array.from({ length: 20 }, (_, i) => `a${i};b${i}`);
    const after20 = Array.from({ length: 10 }, () => "1,2,3,4,5,6");
    expect(detectDelimiter(["", ...first20, ...after20].join("\n"))).toBe(";");
  });
});

describe("parseDelimitedText", () => {
  test("handles empty input and trailing newlines without phantom trailing rows", () => {
    expect(parseDelimitedText("")).toEqual([]);
    expect(parseDelimitedText("a,b\n")).toEqual([["a", "b"]]);
    expect(parseDelimitedText("a,b\r\n")).toEqual([["a", "b"]]);
    expect(parseDelimitedText("a,b\r")).toEqual([["a", "b"]]);
    expect(parseDelimitedText("a,b\r\n1,2\n3,4\r")).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ]);
    expect(parseDelimitedText("a,b\n\nc,d\n")).toEqual([["a", "b"], [""], ["c", "d"]]);
  });

  test("handles RFC 4180 quotes, doubled quotes, embedded newlines, and custom delimiters", () => {
    const csv = [
      'id,"full ""nick"" name",bio',
      '1,"Smith, Alice","Line 1\nLine 2"',
      '2,"","Line A\r\nLine B"',
      '12" monitor,200,',
    ].join("\r\n");

    expect(parseDelimitedText(csv)).toEqual([
      ["id", 'full "nick" name', "bio"],
      ["1", "Smith, Alice", "Line 1\nLine 2"],
      ["2", "", "Line A\r\nLine B"],
      ['12" monitor', "200", ""],
    ]);

    expect(parseDelimitedText('""')).toEqual([[""]]);
    expect(parseDelimitedText("a;b;c\n1;2;3", { delimiter: ";" })).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
    expect(parseDelimitedText("a\tb\n1\t2", { delimiter: "\t" })).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
});

describe("parseDelimitedCellValue", () => {
  test("handles blanks, formula injection protection, and literal apostrophes", () => {
    expect(parseDelimitedCellValue("")).toBeNull();
    expect(parseDelimitedCellValue("=1+1")).toEqual({ kind: "literal", value: "=1+1" });
    expect(parseDelimitedCellValue("=CMD|' /C calc'!A0")).toEqual({
      kind: "literal",
      value: "=CMD|' /C calc'!A0",
    });
    expect(parseDelimitedCellValue("=1+1", { parseFormulas: true })).toEqual({
      kind: "formula",
      formula: { source: "=1+1" },
    });

    expect(parseDelimitedCellValue("'0012")).toEqual({ kind: "literal", value: "'0012" });
    expect(parseDelimitedCellValue("'=1+1", { parseFormulas: true })).toEqual({
      kind: "literal",
      value: "'=1+1",
    });
  });

  test("parses booleans, numbers, leading zeros, and high-precision IDs accurately", () => {
    expect(parseDelimitedCellValue("TRUE")).toEqual({ kind: "literal", value: true });
    expect(parseDelimitedCellValue("false")).toEqual({ kind: "literal", value: false });
    expect(parseDelimitedCellValue(" True ")).toEqual({ kind: "literal", value: true });

    expect(parseDelimitedCellValue("00123")).toEqual({ kind: "literal", value: "00123" });
    expect(parseDelimitedCellValue("-007")).toEqual({ kind: "literal", value: "-007" });
    expect(parseDelimitedCellValue("+007")).toEqual({ kind: "literal", value: "+007" });
    expect(parseDelimitedCellValue("00123", { preserveLeadingZeros: false })).toEqual({
      kind: "literal",
      value: 123,
    });

    expect(parseDelimitedCellValue("123456789012345678")).toEqual({
      kind: "literal",
      value: "123456789012345678",
    });
    expect(parseDelimitedCellValue("123456789012345")).toEqual({
      kind: "literal",
      value: 123456789012345,
    });
    expect(parseDelimitedCellValue("0.0000000000000001")).toEqual({
      kind: "literal",
      value: 1e-16,
    });

    expect(parseDelimitedCellValue("  -42.5  ")).toEqual({ kind: "literal", value: -42.5 });
    expect(parseDelimitedCellValue("1.5e3")).toEqual({ kind: "literal", value: 1500 });
    expect(parseDelimitedCellValue("   ")).toEqual({ kind: "literal", value: "   " });
    expect(parseDelimitedCellValue("NaN")).toEqual({ kind: "literal", value: "NaN" });
    expect(parseDelimitedCellValue("1e400")).toEqual({ kind: "literal", value: "1e400" });

    const negZero = parseDelimitedCellValue("-0");
    expect(negZero).toEqual({ kind: "literal", value: 0 });
    if (negZero?.kind === "literal" && typeof negZero.value === "number") {
      expect(Object.is(negZero.value, -0)).toBe(false);
    }
  });
});

describe("buildSheetFromDelimitedRows and createWorkbookFromDelimitedRows", () => {
  test("populates sparse sheet cells while honoring sheet limits and cell-map invariants", () => {
    const sheet = buildSheetFromDelimitedRows(
      [
        ["Name", "", "Code", "Sum"],
        ["Alice", "TRUE", "0042", "=1+2"],
      ],
      { sheetName: "Import", sheetId: "import-sheet" },
    );

    expect(sheet.id).toBe("import-sheet");
    expect(sheet.name).toBe("Import");
    expect(sheet.cells.size).toBe(7);
    expect(getCellContent(sheet, { row: 0, column: 1 })).toBeNull();
    expect(getCellContent(sheet, { row: 1, column: 1 })).toEqual({ kind: "literal", value: true });
    expect(getCellContent(sheet, { row: 1, column: 2 })).toEqual({
      kind: "literal",
      value: "0042",
    });
    expect(getCellContent(sheet, { row: 1, column: 3 })).toEqual({
      kind: "literal",
      value: "=1+2",
    });

    const imageKeys: string[] = [];
    forEachSheetImageCell(sheet, (_cell, key) => imageKeys.push(key));
    expect(imageKeys).toEqual([]);

    setCellContent(
      sheet,
      { row: 2, column: 0 },
      {
        kind: "image",
        image: { assetId: "img-1", altText: "Logo" },
      },
    );
    forEachSheetImageCell(sheet, (_cell, key) => imageKeys.push(key));
    expect(imageKeys).toEqual([createCellKey({ row: 2, column: 0 })]);
  });

  test("enforces row and column bounds and builds workbooks cleanly", () => {
    expect(() => buildSheetFromDelimitedRows([["a"], ["b"], ["c"]], { maxRows: 2 })).toThrow(
      RangeError,
    );
    expect(() => buildSheetFromDelimitedRows([["a", "b", "c"]], { maxColumns: 2 })).toThrow(
      RangeError,
    );
    expect(() => buildSheetFromDelimitedRows([["a"]], { maxRows: MAX_SHEET_ROWS + 1 })).toThrow(
      RangeError,
    );
    expect(() =>
      buildSheetFromDelimitedRows([["a"]], { maxColumns: MAX_SHEET_COLUMNS + 1 }),
    ).toThrow(RangeError);

    const workbook = createWorkbookFromDelimitedRows(
      [
        ["A", "B"],
        ["1", "=A2*10"],
      ],
      {
        workbookId: "wb-csv",
        sheetId: "s-csv",
        sheetName: "Data",
        parseFormulas: true,
      },
    );

    expect(workbook.id).toBe("wb-csv");
    expect(workbook.activeSheetId).toBe("s-csv");
    expect(getActiveSheet(workbook).name).toBe("Data");
    expect(getCellContent(getActiveSheet(workbook), { row: 1, column: 1 })).toEqual({
      kind: "formula",
      formula: { source: "=A2*10" },
    });

    const defaultSheet = buildSheetFromDelimitedRows([["x"]]);
    expect(defaultSheet.name).toBe("Sheet1");
    expect(defaultSheet.id).toBeTruthy();

    const defaultWorkbook = createWorkbookFromDelimitedRows([["x"]]);
    expect(defaultWorkbook.id).toBeTruthy();
    expect(getActiveSheet(defaultWorkbook).name).toBe("Sheet1");
    expect(getCellContent(getActiveSheet(defaultWorkbook), { row: 0, column: 0 })).toEqual({
      kind: "literal",
      value: "x",
    });
  });
});

describe("serializeSheetToDelimitedText", () => {
  test("throws if sheetId does not exist and returns empty string for empty/non-data sheets", () => {
    const workbook = createWorkbook({ id: "wb", sheetId: "sheet-1" });
    expect(() => serializeSheetToDelimitedText(workbook, "missing")).toThrow(/does not exist/);

    const sheet = getActiveSheet(workbook);
    setCellStyle(sheet, { row: 10, column: 10 }, { fillColor: "#ff0000" });
    setRowHeight(sheet, 20, 48);
    setColumnWidth(sheet, 15, 200);
    sheet.freezePanes = { rows: 2, columns: 1 };
    setCellContent(
      sheet,
      { row: 5, column: 5 },
      {
        kind: "image",
        image: { assetId: "asset-1", altText: "Photo" },
      },
    );

    expect(serializeSheetToDelimitedText(workbook, "sheet-1")).toBe("");
  });

  test("evaluates formulas, dynamic array spills, formatted vs raw numbers, and skips images", () => {
    const workbook = createWorkbook({ id: "wb", sheetId: "main", sheetName: "Main" });
    const other = createSheet("Ref", "ref");
    setCellContent(other, { row: 0, column: 0 }, { kind: "literal", value: 100 });
    insertSheet(workbook, other);

    const sheet = getActiveSheet(workbook);
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: 'Item, "1"' });
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "literal", value: 1234.5 });
    setCellStyle(
      sheet,
      { row: 0, column: 1 },
      {
        numberFormat: { kind: "currency", currency: "USD", fractionDigits: 2 },
      },
    );
    setCellContent(sheet, { row: 0, column: 2 }, { kind: "literal", value: true });

    setCellContent(
      sheet,
      { row: 1, column: 0 },
      {
        kind: "formula",
        formula: { source: "=Ref!A1+50" },
      },
    );
    setCellContent(
      sheet,
      { row: 1, column: 1 },
      {
        kind: "image",
        image: { assetId: "img", altText: "Inline" },
      },
    );
    setCellContent(
      sheet,
      { row: 1, column: 2 },
      {
        kind: "error",
        error: createFormulaError("DIV0"),
      },
    );

    // Dynamic array spill starting at A3 (row 2, col 0) -> occupies (2,0)..(3,1)
    setCellContent(
      sheet,
      { row: 2, column: 0 },
      {
        kind: "formula",
        formula: { source: "=SEQUENCE(2, 2)" },
      },
    );

    // Formatting-only cell and image outside data bounds must not expand output bounds.
    setCellStyle(sheet, { row: 50, column: 20 }, { bold: true });
    setCellContent(
      sheet,
      { row: 30, column: 12 },
      {
        kind: "image",
        image: { assetId: "far-img", altText: "Far" },
      },
    );

    expect(serializeSheetToDelimitedText(workbook, "main")).toBe(
      ['"Item, ""1""","$1,234.50",TRUE', "150,,#DIV/0!", "1,2,", "3,4,"].join("\r\n"),
    );

    expect(
      serializeSheetToDelimitedText(workbook, "main", {
        valueMode: "raw",
        delimiter: ";",
        lineEnding: "\n",
      }),
    ).toBe(['"Item, ""1""";1234.5;TRUE', "150;;#DIV/0!", "1;2;", "3;4;"].join("\n"));
  });

  test("respects dateSystem option when formatting date serials", () => {
    const workbook = createWorkbook({ id: "wb-date", sheetId: "dates" });
    const sheet = getActiveSheet(workbook);
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: 0 });
    setCellStyle(
      sheet,
      { row: 0, column: 0 },
      {
        numberFormat: { kind: "date", code: "yyyy-mm-dd" },
      },
    );

    expect(serializeSheetToDelimitedText(workbook, "dates", { dateSystem: "1904" })).toBe(
      "1904-01-01",
    );
  });

  test("quotes fields containing delimiter, quotes, CR, or LF", () => {
    const workbook = createWorkbookFromDelimitedRows([["plain", "a\tb", "c\nd", "e\rf", 'g"h']]);
    const tsv = serializeSheetToDelimitedText(workbook, workbook.activeSheetId, {
      delimiter: "\t",
    });
    expect(tsv).toBe('plain\t"a\tb"\t"c\nd"\t"e\rf"\t"g""h"');
    expect(parseDelimitedText(tsv, { delimiter: "\t" })).toEqual([
      ["plain", "a\tb", "c\nd", "e\rf", 'g"h'],
    ]);
  });
});

describe("encodeDelimitedBytes and roundtrip", () => {
  test("encodes utf-8-bom, utf-8, and utf-16le bytes and roundtrips through decode", () => {
    const text = '标题,"值"\r\n中文,123 😀';

    const utf8Bom = encodeDelimitedBytes(text);
    expect(Array.from(utf8Bom.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(decodeDelimitedBytes(utf8Bom, "auto")).toEqual({
      text,
      encoding: "utf-8-bom",
    });

    const utf8 = encodeDelimitedBytes(text, "utf-8");
    expect(Array.from(utf8.slice(0, 3))).not.toEqual([0xef, 0xbb, 0xbf]);
    expect(decodeDelimitedBytes(utf8, "auto")).toEqual({
      text,
      encoding: "utf-8",
    });

    const utf16Le = encodeDelimitedBytes(text, "utf-16le");
    expect(Array.from(utf16Le.slice(0, 2))).toEqual([0xff, 0xfe]);
    expect(utf16Le.byteLength).toBe(2 + text.length * 2);
    expect(decodeDelimitedBytes(utf16Le, "auto")).toEqual({
      text,
      encoding: "utf-16le",
    });
  });

  test("throws a clear error when TextEncoder is unavailable on globalThis", () => {
    vi.stubGlobal("TextEncoder", undefined);
    expect(() => encodeDelimitedBytes("abc", "utf-8")).toThrow(/TextEncoder/i);
    expect(() => encodeDelimitedBytes("abc", "utf-8-bom")).toThrow(/TextEncoder/i);
  });

  test("roundtrips workbook -> bytes -> decoded rows -> workbook", () => {
    const source = createWorkbookFromDelimitedRows([
      ["Name", "Amount", "Active"],
      ["Alpha, Inc.", "42.5", "TRUE"],
      ["0091", "Line1\nLine2", "FALSE"],
    ]);
    const serialized = serializeSheetToDelimitedText(source, source.activeSheetId);
    const bytes = encodeDelimitedBytes(serialized, "utf-8-bom");
    const decoded = decodeDelimitedBytes(bytes, "auto");
    const delimiter = detectDelimiter(decoded.text, "export.csv");
    const parsedRows = parseDelimitedText(decoded.text, { delimiter });
    const restored = createWorkbookFromDelimitedRows(parsedRows);
    const restoredSheet = getActiveSheet(restored);

    expect(getCellContent(restoredSheet, { row: 1, column: 0 })).toEqual({
      kind: "literal",
      value: "Alpha, Inc.",
    });
    expect(getCellContent(restoredSheet, { row: 1, column: 1 })).toEqual({
      kind: "literal",
      value: 42.5,
    });
    expect(getCellContent(restoredSheet, { row: 1, column: 2 })).toEqual({
      kind: "literal",
      value: true,
    });
    expect(getCellContent(restoredSheet, { row: 2, column: 0 })).toEqual({
      kind: "literal",
      value: "0091",
    });
    expect(getCellContent(restoredSheet, { row: 2, column: 1 })).toEqual({
      kind: "literal",
      value: "Line1\nLine2",
    });
    expect(getCellContent(restoredSheet, { row: 2, column: 2 })).toEqual({
      kind: "literal",
      value: false,
    });
  });
});
