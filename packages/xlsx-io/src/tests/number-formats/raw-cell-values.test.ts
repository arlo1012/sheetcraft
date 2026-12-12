import { strToU8, zipSync } from "fflate/browser";
import { describe, expect, test } from "vitest";
import { decodeXlsx } from "../../index.js";
import {
  readRawWorksheetFormulas,
  readRawWorksheetNumericValues,
  readRawWorksheetTextDirections,
} from "../../raw-cell-values.js";

describe("raw XLSX cell values", () => {
  test.each(["/>", " />", "></c>"])(
    "keeps blank cells ending in %s separate from adjacent formulas and numbers",
    async (ending) => {
      const bytes = zipSync({
        "[Content_Types].xml": strToU8("<Types/>"),
        "xl/workbook.xml": strToU8(
          '<workbook xmlns:r="urn:r"><sheets><sheet name="Data" sheetId="1" r:id="sheet"/></sheets></workbook>',
        ),
        "xl/_rels/workbook.xml.rels": strToU8(
          '<Relationships><Relationship Id="sheet" Type="x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        ),
        "xl/styles.xml": strToU8(
          '<styleSheet><cellXfs count="2"><xf/><xf><alignment readingOrder="2"/></xf></cellXfs></styleSheet>',
        ),
        "xl/worksheets/sheet1.xml": strToU8(
          `<worksheet><sheetData><row r="1"><c r="A1"${ending}<c r="B1" s="1"><f>1+1</f><v>2</v></c><c r="C1" s="1"${ending}<c r="D1"><v>60</v></c></row></sheetData></worksheet>`,
        ),
      });

      const { workbook } = await decodeXlsx(bytes);
      const cells = workbook.sheets.get(workbook.activeSheetId)!.cells;
      expect(cells.get("0:0")?.content).toBeUndefined();
      expect(cells.get("0:1")?.content).toEqual({ kind: "formula", formula: { source: "=1+1" } });
      expect(cells.get("0:2")?.content).toBeUndefined();
      expect(cells.get("0:3")?.content).toEqual({ kind: "literal", value: 60 });
      expect(readRawWorksheetFormulas(bytes)[0]).toEqual(new Map([["B1", "=1+1"]]));
      expect(readRawWorksheetNumericValues(bytes)[0]).toEqual(new Map([["D1", 60]]));
      expect(readRawWorksheetTextDirections(bytes)[0]).toEqual(
        new Map([
          ["B1", "rtl"],
          ["C1", "rtl"],
        ]),
      );
    },
  );

  test("follows workbook relationship order instead of worksheet filenames or sheet ids", () => {
    const bytes = zipSync({
      "xl/workbook.xml": strToU8(
        '<workbook xmlns:r="urn:r"><sheets><sheet name="Second" sheetId="9" r:id="rSecond"/><sheet name="First" sheetId="2" r:id="rFirst"/></sheets></workbook>',
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships><Relationship Id="rFirst" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/alpha.xml"/><Relationship Id="rSecond" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/beta.xml"/></Relationships>',
      ),
      "xl/worksheets/alpha.xml": strToU8(
        '<worksheet><sheetData><row r="1"><c r="A1"><v>60</v></c></row></sheetData></worksheet>',
      ),
      "xl/worksheets/beta.xml": strToU8(
        '<worksheet><sheetData><row r="1"><c r="A1"><v>0</v></c></row></sheetData></worksheet>',
      ),
    });

    const values = readRawWorksheetNumericValues(bytes);
    expect(values).toHaveLength(2);
    expect(values[0]?.get("A1")).toBe(0);
    expect(values[1]?.get("A1")).toBe(60);
  });

  test("decodes XML entities in raw <f> formulas containing <, >, &, and quotes", async () => {
    const bytes = zipSync({
      "[Content_Types].xml": strToU8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
      ),
      "_rels/.rels": strToU8(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      ),
      "xl/workbook.xml": strToU8(
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><f>IF(B1&lt;10&amp;C1&gt;0,&quot;a&amp;b&quot;,&apos;c&#60;d&#x3E;&apos;)</f></c></row><row r="2"><c r="A2"><f>A1&amp;lt;B1</f></c></row></sheetData></worksheet>',
      ),
    });

    const formulas = readRawWorksheetFormulas(bytes);
    expect(formulas).toHaveLength(1);
    expect(formulas[0]?.get("A1")).toBe(`=IF(B1<10&C1>0,"a&b",'c<d>')`);
    expect(formulas[0]?.get("A2")).toBe("=A1&lt;B1");

    const decoded = await decodeXlsx(bytes);
    const sheet = [...decoded.workbook.sheets.values()][0]!;
    expect(sheet.cells.get("0:0")?.content).toEqual({
      kind: "formula",
      formula: { source: `=IF(B1<10&C1>0,"a&b",'c<d>')` },
    });
  });
});
