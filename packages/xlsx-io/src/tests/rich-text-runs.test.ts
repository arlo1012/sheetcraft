import { XMLValidator } from "fast-xml-parser";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { describe, expect, test } from "vitest";
import {
  createWorkbook,
  getActiveSheet,
  getCellContent,
  getCellStyle,
  setCellContent,
  setCellNamedStyle,
  setCellStyle,
} from "@sheetcraft/core/workbook";
import { normalizeWorkbookTheme } from "@sheetcraft/core/workbook-theme";
import { decodeXlsx, encodeXlsx } from "../index.js";
import { readNativeWorkbook } from "../native/reader.js";
import { writeNativeWorkbook } from "../native/writer.js";

const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_NS = "http://schemas.openxmlformats.org/package/2006/relationships";

describe("XLSX rich text cell runs (<r><rPr><t>)", () => {
  test("round-trips all 10 CellTextRunStyle fields, false toggles, and cell-inherited gap segments", async () => {
    const workbook = createWorkbook({ id: "rich-text", sheetId: "s", sheetName: "Data" });
    workbook.theme = normalizeWorkbookTheme({
      ...workbook.theme,
      headingFont: "Cambria",
      bodyFont: "Calibri",
      accentColors: ["#112233", "#223344", "#334455", "#445566", "#556677", "#667788"],
    });
    const sheet = getActiveSheet(workbook);

    setCellStyle(
      sheet,
      { row: 0, column: 0 },
      {
        fontFamily: "Georgia",
        fontSize: 16,
        bold: true,
        italic: true,
        underline: "double",
        strikethrough: true,
        fontScript: "superscript",
        textColor: "#112233",
      },
    );
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      {
        kind: "literal",
        value: "A😀B_x0041_\nC",
        fontRuns: [
          {
            start: 0,
            end: 3, // "A😀" (UTF-16 surrogate pair preserved!)
            fontFamily: "Arial",
            fontSize: 12,
            bold: false,
            italic: false,
            underline: false,
            strikethrough: false,
            fontScript: false,
            textColor: "#ff0000",
          },
          // 3..4 ("B") is an unstyled gap inheriting Georgia 16 bold italic double-u strike sup #112233!
          {
            start: 4,
            end: 12, // "_x0041_\n"
            fontTheme: "major",
            underline: "singleAccounting",
            fontScript: "subscript",
            textColorTheme: { slot: "accent2", tint: 0.25 },
          },
          {
            start: 12,
            end: 13, // "C"
            underline: "doubleAccounting",
          },
        ],
      },
    );

    const encoded = await encodeXlsx(workbook);
    expect(encoded.report.issues).toEqual([]);
    const entries = unzipSync(encoded.bytes);
    const sheetXml = strFromU8(entries["xl/worksheets/sheet1.xml"]!);
    expect(XMLValidator.validate(sheetXml)).toBe(true);

    // Check <is> structure, CT_RPrElt order, xml:space="preserve", and gap segment cell font inheritance
    const cellMatch = /<c r="A1"[^>]*>(.*?)<\/c>/s.exec(sheetXml)?.[1];
    expect(cellMatch).toBeDefined();
    expect(cellMatch).toContain(
      '<is><r><rPr><rFont val="Arial"/><b val="0"/><i val="0"/><strike val="0"/><color rgb="FFFF0000"/><sz val="12"/><u val="none"/><vertAlign val="baseline"/></rPr><t xml:space="preserve">A😀</t></r>',
    );
    expect(cellMatch).toContain(
      '<r><rPr><rFont val="Georgia"/><b/><i/><strike/><color rgb="FF112233"/><sz val="16"/><u val="double"/><vertAlign val="superscript"/></rPr><t xml:space="preserve">B</t></r>',
    );
    expect(cellMatch).toContain(
      '<r><rPr><rFont val="Cambria"/><b/><i/><strike/><color theme="5" tint="0.25"/><sz val="16"/><u val="singleAccounting"/><vertAlign val="subscript"/><scheme val="major"/></rPr><t xml:space="preserve">_x005F_x0041_&#10;</t></r>',
    );
    expect(cellMatch).toContain(
      '<r><rPr><rFont val="Georgia"/><b/><i/><strike/><color rgb="FF112233"/><sz val="16"/><u val="doubleAccounting"/><vertAlign val="superscript"/></rPr><t xml:space="preserve">C</t></r></is>',
    );

    const decoded = await decodeXlsx(encoded.bytes);
    expect(decoded.report.issues).toEqual([]);
    const restoredSheet = getActiveSheet(decoded.workbook);
    expect(getCellStyle(restoredSheet, { row: 0, column: 0 })).toMatchObject({
      fontFamily: "Georgia",
      fontSize: 16,
      bold: true,
      italic: true,
      underline: "double",
      strikethrough: true,
      fontScript: "superscript",
      textColor: "#112233",
    });
    expect(getCellContent(restoredSheet, { row: 0, column: 0 })).toEqual({
      kind: "literal",
      value: "A😀B_x0041_\nC",
      fontRuns: [
        {
          start: 0,
          end: 3,
          fontFamily: "Arial",
          fontSize: 12,
          bold: false,
          italic: false,
          underline: false,
          strikethrough: false,
          fontScript: false,
          textColor: "#ff0000",
        },
        {
          start: 4,
          end: 12,
          fontFamily: "Cambria",
          fontTheme: "major",
          underline: "singleAccounting",
          fontScript: "subscript",
          textColor: "#446688",
          textColorTheme: { slot: "accent2", tint: 0.25 },
        },
        {
          start: 12,
          end: 13,
          underline: "doubleAccounting",
        },
      ],
    });
  });

  test("preserves gap segments without redundant overrides when cell uses default style", async () => {
    const workbook = createWorkbook({ id: "rich-default", sheetId: "s", sheetName: "Data" });
    const sheet = getActiveSheet(workbook);
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      {
        kind: "literal",
        value: "Hello Bold World",
        fontRuns: [{ start: 6, end: 10, bold: true, textColor: "#cc0000" }],
      },
    );

    const encoded = await encodeXlsx(workbook);
    expect(encoded.report.issues).toEqual([]);
    const sheetXml = strFromU8(unzipSync(encoded.bytes)["xl/worksheets/sheet1.xml"]!);
    expect(sheetXml).toContain(
      '<r><rPr><rFont val="Calibri"/><color rgb="FF20242C"/><sz val="13"/></rPr><t xml:space="preserve">Hello </t></r>',
    );
    expect(sheetXml).toContain(
      '<r><rPr><rFont val="Calibri"/><b/><color rgb="FFCC0000"/><sz val="13"/></rPr><t xml:space="preserve">Bold</t></r>',
    );
    expect(sheetXml).toContain(
      '<r><rPr><rFont val="Calibri"/><color rgb="FF20242C"/><sz val="13"/></rPr><t xml:space="preserve"> World</t></r>',
    );

    const decoded = await decodeXlsx(encoded.bytes);
    expect(decoded.report.issues).toEqual([]);
    expect(getCellContent(getActiveSheet(decoded.workbook), { row: 0, column: 0 })).toEqual({
      kind: "literal",
      value: "Hello Bold World",
      fontRuns: [{ start: 6, end: 10, bold: true, textColor: "#cc0000" }],
    });
  });

  test("decodes sharedStrings.xml rich text with theme/indexed/auto colors and Excel font metadata without warnings", async () => {
    const bytes = zipSync({
      "[Content_Types].xml": strToU8(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>',
      ),
      "_rels/.rels": strToU8(
        `<Relationships xmlns="${PKG_NS}"><Relationship Id="r1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
      "xl/workbook.xml": strToU8(
        `<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets><sheet name="Sheet1" sheetId="1" r:id="r1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        `<Relationships xmlns="${PKG_NS}"><Relationship Id="r1" Type="${REL_NS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Type="${REL_NS}/styles" Target="styles.xml"/><Relationship Id="r3" Type="${REL_NS}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="r4" Type="${REL_NS}/theme" Target="theme/theme1.xml"/></Relationships>`,
      ),
      "xl/theme/theme1.xml": strToU8(
        '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="Custom"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F497D"/></a:dk2><a:lt2><a:srgbClr val="EEECE1"/></a:lt2><a:accent1><a:srgbClr val="224466"/></a:accent1><a:accent2><a:srgbClr val="C0504D"/></a:accent2><a:accent3><a:srgbClr val="9BBB59"/></a:accent3><a:accent4><a:srgbClr val="8064A2"/></a:accent4><a:accent5><a:srgbClr val="4BACC6"/></a:accent5><a:accent6><a:srgbClr val="F79646"/></a:accent6><a:hlink><a:srgbClr val="0000FF"/></a:hlink><a:folHlink><a:srgbClr val="800080"/></a:folHlink></a:clrScheme><a:fontScheme name="Custom"><a:majorFont><a:latin typeface="Aptos Display"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Aptos"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme></a:themeElements></a:theme>',
      ),
      "xl/styles.xml": strToU8(
        `<styleSheet xmlns="${MAIN_NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`,
      ),
      "xl/sharedStrings.xml": strToU8(
        `<sst xmlns="${MAIN_NS}"><si><r><rPr><b/><charset val="134"/><family val="2"/><color theme="4"/><scheme val="minor"/><u val="double"/></rPr><t xml:space="preserve">Lead </t></r><r><rPr><color indexed="2"/><sz val="18"/><vertAlign val="superscript"/><scheme val="none"/></rPr><t>Tail</t></r></si></sst>`,
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet xmlns="${MAIN_NS}"><sheetData><row r="1"><c r="A1" s="0" t="s"><v>0</v></c><c r="B1" s="1" t="s"><v>0</v></c></row></sheetData></worksheet>`,
      ),
    });

    const nativeSheet = readNativeWorkbook(bytes).sheets[0]!;
    expect(nativeSheet.rows.get(1)?.cells.get(1)?.value).toEqual({
      text: "Lead Tail",
      fontRuns: [
        {
          start: 0,
          end: 5,
          bold: true,
          fontTheme: "minor",
          underline: "double",
          textColor: "#224466",
          textColorTheme: { slot: "accent1" },
        },
        {
          start: 5,
          end: 9,
          fontSize: 18,
          fontScript: "superscript",
          textColor: "#ff0000",
        },
      ],
    });

    const decoded = await decodeXlsx(bytes);
    expect(decoded.report.issues).toEqual([]);
    const sheet = getActiveSheet(decoded.workbook);
    // A1 is not bold: keeps bold: true on Lead
    expect(getCellContent(sheet, { row: 0, column: 0 })).toEqual({
      kind: "literal",
      value: "Lead Tail",
      fontRuns: [
        {
          start: 0,
          end: 5,
          bold: true,
          fontTheme: "minor",
          underline: "double",
          textColor: "#224466",
          textColorTheme: { slot: "accent1" },
        },
        {
          start: 5,
          end: 9,
          fontSize: 18,
          fontScript: "superscript",
          textColor: "#ff0000",
        },
      ],
    });
    // B1 has bold: true on cell style: Lead strips redundant bold: true while retaining its remaining overrides
    expect(getCellContent(sheet, { row: 0, column: 1 })).toEqual({
      kind: "literal",
      value: "Lead Tail",
      fontRuns: [
        {
          start: 0,
          end: 5,
          fontTheme: "minor",
          underline: "double",
          textColor: "#224466",
          textColorTheme: { slot: "accent1" },
        },
        {
          start: 5,
          end: 9,
          fontSize: 18,
          fontScript: "superscript",
          textColor: "#ff0000",
        },
      ],
    });
  });

  test("warns style-omitted on unsupported <rPr> attributes without dropping valid rich runs or text", async () => {
    const bytes = zipSync({
      "[Content_Types].xml": strToU8(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>',
      ),
      "_rels/.rels": strToU8(
        `<Relationships xmlns="${PKG_NS}"><Relationship Id="r1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
      "xl/workbook.xml": strToU8(
        `<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets><sheet name="Sheet1" sheetId="1" r:id="r1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        `<Relationships xmlns="${PKG_NS}"><Relationship Id="r1" Type="${REL_NS}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet xmlns="${MAIN_NS}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><r><rPr><b/><outline/><shadow/><condense/><extend/></rPr><t>Hi</t></r><r><rPr><color auto="1"/><i/></rPr><t>!</t></r></is></c></row></sheetData></worksheet>`,
      ),
    });

    const decoded = await decodeXlsx(bytes);
    expect(getCellContent(getActiveSheet(decoded.workbook), { row: 0, column: 0 })).toEqual({
      kind: "literal",
      value: "Hi!",
      fontRuns: [
        { start: 0, end: 2, bold: true },
        { start: 2, end: 3, italic: true },
      ],
    });
    expect(decoded.report.issues).toEqual([
      {
        code: "style-omitted",
        severity: "warning",
        count: 1,
        locations: ["Sheet1!A1.fontRuns"],
      },
    ]);
  });

  test("preserves literal entity strings, named-style font inheritance, and native writer rich runs", async () => {
    const workbook = createWorkbook({ id: "rich-named", sheetId: "s", sheetName: "Data" });
    workbook.cellStyles = [
      {
        id: "xlsx-cell-style-AccentTitle",
        name: "AccentTitle",
        category: "custom",
        includes: ["font"],
        style: { fontFamily: "Verdana", fontSize: 15, bold: true, textColor: "#114488" },
      },
    ];
    const sheet = getActiveSheet(workbook);
    setCellNamedStyle(
      sheet,
      { row: 0, column: 0 },
      { fontFamily: "Verdana", fontSize: 15, bold: true, textColor: "#114488" },
      {
        styleId: "xlsx-cell-style-AccentTitle",
        includes: ["font"],
      },
    );
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      {
        kind: "literal",
        value: "Literal &#10;\nEnd",
        fontRuns: [{ start: 14, end: 17, italic: true }],
      },
    );

    const encoded = await encodeXlsx(workbook);
    expect(encoded.report.issues).toEqual([]);
    const decoded = await decodeXlsx(encoded.bytes);
    expect(decoded.report.issues).toEqual([]);
    expect(getCellContent(getActiveSheet(decoded.workbook), { row: 0, column: 0 })).toEqual({
      kind: "literal",
      value: "Literal &#10;\nEnd",
      fontRuns: [{ start: 14, end: 17, italic: true }],
    });

    // Direct native writer/reader round-trip with { text, fontRuns }
    const nativeBytes = writeNativeWorkbook({
      properties: {},
      calcProperties: { fullCalcOnLoad: true },
      sheets: [
        {
          name: "Native",
          properties: {},
          rows: new Map([
            [
              1,
              {
                number: 1,
                cells: new Map([
                  [
                    1,
                    {
                      address: "A1",
                      value: {
                        text: "NativeRich",
                        fontRuns: [{ start: 6, end: 10, bold: true, textColor: "#008800" }],
                      },
                      style: { font: { name: "Arial", size: 12, color: { argb: "FF000000" } } },
                    },
                  ],
                ]),
              },
            ],
          ]),
          columns: new Map(),
          merges: [],
          images: [],
        },
      ],
      images: [],
    });
    const nativeRestored = readNativeWorkbook(nativeBytes);
    expect(nativeRestored.sheets[0]?.rows.get(1)?.cells.get(1)?.value).toEqual({
      text: "NativeRich",
      fontRuns: [
        { start: 0, end: 6, fontFamily: "Arial", fontSize: 12, textColor: "#000000" },
        {
          start: 6,
          end: 10,
          fontFamily: "Arial",
          fontSize: 12,
          bold: true,
          textColor: "#008800",
        },
      ],
    });
  });
});
