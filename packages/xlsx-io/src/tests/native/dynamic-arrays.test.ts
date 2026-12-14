import { XMLValidator } from "fast-xml-parser";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import {
  createWorkbook,
  createWorkbookEvaluator,
  getActiveSheet,
  getCellContent,
  getCellStyle,
  setCellContent,
} from "@sheetcraft/core/workbook";
import { describe, expect, test } from "vitest";
import { decodeXlsx, encodeXlsx, XlsxCompatibilityError } from "../../index.js";
import { readNativeWorkbook } from "../../native/reader.js";
import { preflightXlsxArchive } from "../../zip-preflight.js";

const MAIN_NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const REL_NS = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';
const REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1]);

function packageFromParts(parts: Record<string, string>): Uint8Array {
  return zipSync(
    Object.fromEntries(Object.entries(parts).map(([name, value]) => [name, strToU8(value)])),
  );
}

function sheetFixture(sheetBody: string, extras: Record<string, string> = {}): Uint8Array {
  return packageFromParts({
    "[Content_Types].xml":
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>',
    "_rels/.rels": `<Relationships ${REL_NS}><Relationship Id="rId1" Type="${REL_TYPE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook ${MAIN_NS} xmlns:r="${REL_TYPE}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships ${REL_NS}><Relationship Id="rId1" Type="${REL_TYPE}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL_TYPE}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `<styleSheet ${MAIN_NS}><fonts count="1"><font/></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="1" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/></cellXfs><numFmts count="1"><numFmt numFmtId="164" formatCode="0.00"/></numFmts></styleSheet>`,
    "xl/worksheets/sheet1.xml": `<worksheet ${MAIN_NS}>${sheetBody}</worksheet>`,
    ...extras,
  });
}

describe("OOXML dynamic arrays", () => {
  test("exports and imports dynamic array formulas with XLDAPR metadata and 0 preflight/export warnings", async () => {
    const workbook = createWorkbook({ id: "dynamic-arrays", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);

    // Input table for FILTER / SORT / UNIQUE in A1:B4
    const rows: ReadonlyArray<[string, number]> = [
      ["Pear", 2],
      ["Apple", 5],
      ["Apple", 5],
      ["Fig", 1],
    ];
    for (const [r, [label, score]] of rows.entries()) {
      setCellContent(sheet, { row: r, column: 0 }, { kind: "literal", value: label });
      setCellContent(sheet, { row: r, column: 1 }, { kind: "literal", value: score });
    }

    // Dynamic array formulas across columns D..I
    setCellContent(
      sheet,
      { row: 0, column: 3 },
      { kind: "formula", formula: { source: "=SEQUENCE(2,3)" } },
    ); // D1:F2
    setCellContent(sheet, { row: 3, column: 3 }, { kind: "formula", formula: { source: "=D1#" } }); // D4:F5
    setCellContent(
      sheet,
      { row: 0, column: 7 },
      { kind: "formula", formula: { source: "=FILTER(A1:A4,B1:B4>1)" } },
    ); // H1:H3
    setCellContent(
      sheet,
      { row: 0, column: 8 },
      { kind: "formula", formula: { source: "=SORT(UNIQUE(A1:A4))" } },
    ); // I1:I3
    setCellContent(
      sheet,
      { row: 0, column: 9 },
      { kind: "formula", formula: { source: "={1,2;3,4}" } },
    ); // J1:K2
    // Single-cell (1x1) and blocked/error dynamic array formulas still keep cm="1" + t="array"
    setCellContent(
      sheet,
      { row: 5, column: 7 },
      { kind: "formula", formula: { source: "=FILTER(A1:A4,B1:B4>99)" } },
    ); // H6 -> #CALC!
    setCellContent(
      sheet,
      { row: 6, column: 7 },
      { kind: "formula", formula: { source: "=SEQUENCE(1)" } },
    ); // H7 -> 1 (1x1 ref)
    // Additional dynamic-array functions: TAKE, DROP, HSTACK, VSTACK, CHOOSECOLS, CHOOSEROWS, TRANSPOSE
    setCellContent(
      sheet,
      { row: 0, column: 12 },
      { kind: "formula", formula: { source: "=TAKE(A1:B4,2,2)" } },
    ); // M1:N2
    setCellContent(
      sheet,
      { row: 3, column: 12 },
      { kind: "formula", formula: { source: "=DROP(A1:B4,2,1)" } },
    ); // M4:M5
    setCellContent(
      sheet,
      { row: 0, column: 14 },
      { kind: "formula", formula: { source: "=HSTACK(A1:A2,B1:B2)" } },
    ); // O1:P2
    setCellContent(
      sheet,
      { row: 3, column: 14 },
      { kind: "formula", formula: { source: "=VSTACK(A1:A2,A3:A4)" } },
    ); // O4:O7
    setCellContent(
      sheet,
      { row: 0, column: 16 },
      { kind: "formula", formula: { source: "=CHOOSECOLS(A1:B2,2)" } },
    ); // Q1:Q2
    setCellContent(
      sheet,
      { row: 3, column: 16 },
      { kind: "formula", formula: { source: "=CHOOSEROWS(A1:A4,1,4)" } },
    ); // Q4:Q5
    setCellContent(
      sheet,
      { row: 0, column: 17 },
      { kind: "formula", formula: { source: "=TRANSPOSE(A1:A2)" } },
    ); // R1:S1
    // Ordinary scalar formulas remain plain <f> without cm="1", while runtime array formulas
    // without AST spill/array keywords (e.g., B1:B3*2) still get cm="1" and t="array" ref.
    setCellContent(
      sheet,
      { row: 5, column: 0 },
      { kind: "formula", formula: { source: '=CONCAT("ok",SUM(B1:B4))' } },
    ); // A6
    setCellContent(
      sheet,
      { row: 0, column: 11 },
      { kind: "formula", formula: { source: "=B1:B3*2" } },
    ); // L1:L3

    const encoded = await encodeXlsx(workbook);
    expect(encoded.report.issues).toEqual([]);
    expect((await preflightXlsxArchive(encoded.bytes)).issues).toEqual([]);

    const entries = unzipSync(encoded.bytes);
    for (const [path, bytes] of Object.entries(entries)) {
      if (path.endsWith(".xml") || path.endsWith(".rels")) {
        expect(XMLValidator.validate(strFromU8(bytes)), path).toBe(true);
      }
    }

    const sheetXml = strFromU8(entries["xl/worksheets/sheet1.xml"]!);
    expect(sheetXml).toMatch(
      /<c r="D1"[^>]* cm="1"><f t="array" ref="D1:F2">_xlfn\.SEQUENCE\(2,3\)<\/f>/,
    );
    expect(sheetXml).toMatch(/<c r="D4"[^>]* cm="1"><f t="array" ref="D4:F5">D1#<\/f>/);
    expect(sheetXml).toMatch(
      /<c r="H1"[^>]* t="str" cm="1"><f t="array" ref="H1:H3">_xlfn\._xlws\.FILTER\(A1:A4,B1:B4&gt;1\)<\/f>/,
    );
    expect(sheetXml).toMatch(
      /<c r="I1"[^>]* t="str" cm="1"><f t="array" ref="I1:I3">_xlfn\._xlws\.SORT\(_xlfn\.UNIQUE\(A1:A4\)\)<\/f>/,
    );
    expect(sheetXml).toMatch(/<c r="J1"[^>]* cm="1"><f t="array" ref="J1:K2">\{1,2;3,4\}<\/f>/);
    expect(sheetXml).toMatch(
      /<c r="H6"[^>]* t="e" cm="1"><f t="array" ref="H6">_xlfn\._xlws\.FILTER\(A1:A4,B1:B4&gt;99\)<\/f>/,
    );
    expect(sheetXml).toMatch(
      /<c r="H7"[^>]* cm="1"><f t="array" ref="H7">_xlfn\.SEQUENCE\(1\)<\/f><v>1<\/v>/,
    );
    expect(sheetXml).toMatch(/<c r="M1"[^>]* cm="1"><f t="array" ref="M1:N2">_xlfn\.TAKE\(/);
    expect(sheetXml).toMatch(/<c r="M4"[^>]* cm="1"><f t="array" ref="M4:M5">_xlfn\.DROP\(/);
    expect(sheetXml).toMatch(/<c r="O1"[^>]* cm="1"><f t="array" ref="O1:P2">_xlfn\.HSTACK\(/);
    expect(sheetXml).toMatch(/<c r="O4"[^>]* cm="1"><f t="array" ref="O4:O7">_xlfn\.VSTACK\(/);
    expect(sheetXml).toMatch(/<c r="Q1"[^>]* cm="1"><f t="array" ref="Q1:Q2">_xlfn\.CHOOSECOLS\(/);
    expect(sheetXml).toMatch(/<c r="Q4"[^>]* cm="1"><f t="array" ref="Q4:Q5">_xlfn\.CHOOSEROWS\(/);
    expect(sheetXml).toMatch(/<c r="R1"[^>]* cm="1"><f t="array" ref="R1:S1">TRANSPOSE\(/);
    expect(sheetXml).toMatch(
      /<c r="A6"[^>]* t="str"><f>_xlfn\.CONCAT\(&quot;ok&quot;,SUM\(B1:B4\)\)<\/f><v>ok13<\/v><\/c>/,
    );
    expect(sheetXml).toMatch(/<c r="L1"[^>]* cm="1"><f t="array" ref="L1:L3">B1:B3\*2<\/f>/);
    expect(sheetXml).not.toContain('r="A6" s="1" cm="1"');
    expect(sheetXml).not.toContain('<c r="E1"');

    const metadataXml = strFromU8(entries["xl/metadata.xml"]!);
    expect(metadataXml).toContain('<metadataType name="XLDAPR"');
    expect(metadataXml).toContain('cellMeta="1"');
    expect(metadataXml).toContain('<futureMetadata name="XLDAPR" count="1">');
    expect(metadataXml).toContain('<xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/>');
    expect(metadataXml).toContain(
      '<cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata>',
    );

    expect(strFromU8(entries["[Content_Types].xml"]!)).toContain(
      '<Override PartName="/xl/metadata.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheetMetadata+xml"/>',
    );
    expect(strFromU8(entries["xl/_rels/workbook.xml.rels"]!)).toContain(
      'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sheetMetadata" Target="metadata.xml"/>',
    );

    const restored = await decodeXlsx(encoded.bytes);
    expect(
      restored.report.issues.filter((issue) => issue.code !== "formula-cache-discarded"),
    ).toEqual([]);
    const restoredSheet = getActiveSheet(restored.workbook);
    const evaluator = createWorkbookEvaluator(restored.workbook, restoredSheet.id);
    expect(evaluator.getComputedValue({ row: 0, column: 3 })).toBe(1);
    expect(evaluator.getComputedValue({ row: 1, column: 5 })).toBe(6);
    expect(evaluator.getComputedValue({ row: 4, column: 5 })).toBe(6);
    expect(evaluator.getComputedValue({ row: 2, column: 7 })).toBe("Apple");
    expect(evaluator.getComputedValue({ row: 0, column: 8 })).toBe("Apple");
    expect(evaluator.getComputedValue({ row: 2, column: 8 })).toBe("Pear");
    expect(evaluator.getComputedValue({ row: 1, column: 10 })).toBe(4);
    expect(evaluator.getComputedValue({ row: 5, column: 0 })).toBe("ok13");
    expect(evaluator.getComputedValue({ row: 2, column: 11 })).toBe(10);

    // Uncached Excel-style dynamic-array import yields literally 0 warnings.
    entries["xl/worksheets/sheet1.xml"] = strToU8(
      sheetXml.replace(/(<f\b[^>]*>[\s\S]*?<\/f>)<v>[\s\S]*?<\/v>/g, "$1"),
    );
    const uncached = await decodeXlsx(zipSync(entries));
    expect(uncached.report.issues).toEqual([]);
  });

  test("clears Excel materialized spill caches for t=array ranges while preserving styles and own formulas", async () => {
    const bytes = sheetFixture(
      "<sheetData>" +
        '<row r="1">' +
        '<c r="A1" cm="1"><f t="array" ref="A1:C2">_xlfn.SEQUENCE(2,3)</f></c>' +
        '<c r="B1" s="1"><v>2</v></c>' +
        '<c r="C1" s="1" t="str"><v>3</v></c>' +
        "</row>" +
        '<row r="2">' +
        '<c r="A2"><v>4</v></c>' +
        '<c r="B2" s="1"><v>5</v></c>' +
        '<c r="C2" s="1" t="b"><v>1</v></c>' +
        "</row>" +
        // Own formulas (including forward shared formulas) inside a second t="array" range must never be cleared
        '<row r="4">' +
        '<c r="A4" cm="1"><f t="array" ref="A4:A6">_xlfn.SEQUENCE(3)</f></c>' +
        '<c r="B4"><f t="shared" si="0"/></c>' +
        "</row>" +
        '<row r="5">' +
        '<c r="A5"><f>99</f><v>99</v></c>' +
        '<c r="B5"><f t="shared" si="0" ref="B4:B5">10+ROW()</f></c>' +
        "</row>" +
        '<row r="6">' +
        '<c r="A6"><v>3</v></c>' +
        "</row>" +
        // Invalid, out-of-bounds, and > MAX_CELLS refs are safely ignored without crashing or clearing neighbors
        '<row r="8">' +
        '<c r="A8"><f t="array" ref="A8:XFD1048576">1</f></c>' +
        '<c r="B8" t="str"><v>keep-large</v></c>' +
        "</row>" +
        '<row r="9">' +
        '<c r="A9"><f t="array" ref="XFE1:XFE3">1</f></c>' +
        '<c r="B9" t="str"><v>keep-oob</v></c>' +
        "</row>" +
        '<row r="10">' +
        '<c r="A10"><f t="array" ref="NOT_A_REF">1</f></c>' +
        '<c r="B10" t="str"><v>keep-invalid</v></c>' +
        "</row>" +
        "</sheetData>",
      {
        "xl/metadata.xml":
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><metadata xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray"><metadataTypes count="1"><metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/></metadataTypes><futureMetadata name="XLDAPR" count="1"><bk><extLst><ext uri="{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk></futureMetadata><cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>',
      },
    );

    const decoded = await decodeXlsx(bytes);
    expect(
      decoded.report.issues.filter((issue) => issue.code !== "formula-cache-discarded"),
    ).toEqual([]);
    const sheet = getActiveSheet(decoded.workbook);

    // A1 formula intact and spills cleanly across A1:C2 with zero #SPILL!
    expect(getCellContent(sheet, { row: 0, column: 0 })).toEqual({
      kind: "formula",
      formula: { source: "=_xlfn.SEQUENCE(2,3)" },
    });
    for (const [row, column] of [
      [0, 1],
      [0, 2],
      [1, 0],
      [1, 1],
      [1, 2],
    ] as const) {
      expect(getCellContent(sheet, { row, column })).toBeNull();
    }

    // Custom styles on B1, C1, B2, C2 are preserved after clearing cached spill values
    for (const [row, column] of [
      [0, 1],
      [0, 2],
      [1, 1],
      [1, 2],
    ] as const) {
      expect(getCellStyle(sheet, { row, column })).toMatchObject({
        fillColor: "#ffff00",
        numberFormat: { kind: "number", fractionDigits: 2, useGrouping: false },
      });
    }

    const evaluator = createWorkbookEvaluator(decoded.workbook, sheet.id);
    expect(evaluator.getComputedValue({ row: 0, column: 0 })).toBe(1);
    expect(evaluator.getComputedValue({ row: 0, column: 1 })).toBe(2);
    expect(evaluator.getComputedValue({ row: 0, column: 2 })).toBe(3);
    expect(evaluator.getComputedValue({ row: 1, column: 0 })).toBe(4);
    expect(evaluator.getComputedValue({ row: 1, column: 1 })).toBe(5);
    expect(evaluator.getComputedValue({ row: 1, column: 2 })).toBe(6);

    // Cell A5 had its own <f> so it was NOT cleared -> A4 spills into #SPILL! as expected
    expect(getCellContent(sheet, { row: 4, column: 0 })).toEqual({
      kind: "formula",
      formula: { source: "=99" },
    });
    expect(getCellContent(sheet, { row: 5, column: 0 })).toBeNull();
    expect(evaluator.getComputedValue({ row: 3, column: 0 })).toMatchObject({
      kind: "formula-error",
      code: "SPILL",
    });

    // Forward shared formula B4 still intact
    expect(getCellContent(sheet, { row: 3, column: 1 })).toEqual({
      kind: "formula",
      formula: { source: "=10+ROW()" },
    });

    // Native reader kept neighbor values on guarded >MAX_CELLS / OOB / invalid array refs
    const nativeSheet = readNativeWorkbook(bytes).sheets[0]!;
    expect(nativeSheet.rows.get(8)?.cells.get(2)?.value).toBe("keep-large");
    expect(nativeSheet.rows.get(9)?.cells.get(2)?.value).toBe("keep-oob");
    expect(nativeSheet.rows.get(10)?.cells.get(2)?.value).toBe("keep-invalid");
  });

  test("warns on unsupported metadataType names while continuing to block richData/richValue", async () => {
    const unknownMetadataZip = sheetFixture("<sheetData/>", {
      "xl/metadata.xml":
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><metadata xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><metadataTypes count="2"><metadataType name="XLDAPR"/><metadataType name="XLOTHER"/></metadataTypes></metadata>',
    });
    const report = await preflightXlsxArchive(unknownMetadataZip);
    expect(report.issues).toEqual([
      {
        code: "feature-omitted",
        severity: "warning",
        count: 1,
        locations: ["xl/metadata.xml"],
      },
    ]);

    const richDataZip = sheetFixture("<sheetData/>", {
      "xl/metadata.xml":
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><metadata xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><metadataTypes count="1"><metadataType name="XLRICHVALUE"/></metadataTypes></metadata>',
      "xl/richData/rdrichvalue.xml": "<rvData/>",
    });
    await expect(preflightXlsxArchive(richDataZip)).rejects.toBeInstanceOf(XlsxCompatibilityError);
  });

  test("merges XLDAPR (t=1) and XLRICHVALUE (t=2) cleanly when workbook has both dynamic arrays and cell images", async () => {
    const workbook = createWorkbook({ id: "combined-metadata", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=SEQUENCE(2)" } },
    );
    setCellContent(
      sheet,
      { row: 0, column: 2 },
      {
        kind: "image",
        image: { assetId: "logo", altText: "Brand logo" },
      },
    );

    const encoded = await encodeXlsx(workbook, {
      images: [{ assetId: "logo", bytes: PNG_BYTES, extension: "png", width: 20, height: 20 }],
    });
    expect(encoded.report.issues).toEqual([]);

    const entries = unzipSync(encoded.bytes);
    for (const [path, bytes] of Object.entries(entries)) {
      if (path.endsWith(".xml") || path.endsWith(".rels")) {
        expect(XMLValidator.validate(strFromU8(bytes)), path).toBe(true);
      }
    }

    const sheetXml = strFromU8(entries["xl/worksheets/sheet1.xml"]!);
    expect(sheetXml).toMatch(
      /<c r="A1"[^>]* cm="1"><f t="array" ref="A1:A2">_xlfn\.SEQUENCE\(2\)<\/f><v>1<\/v><\/c>/,
    );
    expect(sheetXml).toMatch(/<c r="C1"[^>]* t="e" vm="1"><v>#VALUE!<\/v><\/c>/);

    const metadataXml = strFromU8(entries["xl/metadata.xml"]!);
    expect(metadataXml).toContain('<metadataTypes count="2">');
    expect(metadataXml).toContain('<metadataType name="XLDAPR"');
    expect(metadataXml).toContain('<metadataType name="XLRICHVALUE"');
    expect(metadataXml).toContain('<futureMetadata name="XLDAPR" count="1">');
    expect(metadataXml).toContain('<futureMetadata name="XLRICHVALUE" count="1">');
    expect(metadataXml).toContain(
      '<cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata>',
    );
    expect(metadataXml).toContain(
      '<valueMetadata count="1"><bk><rc t="2" v="0"/></bk></valueMetadata>',
    );

    // Verify schema-valid CT_Metadata child order: metadataTypes -> futureMetadata x2 -> cellMetadata -> valueMetadata
    const typesPos = metadataXml.indexOf("<metadataTypes");
    const xldaprFuturePos = metadataXml.indexOf('<futureMetadata name="XLDAPR"');
    const richFuturePos = metadataXml.indexOf('<futureMetadata name="XLRICHVALUE"');
    const cellMetaPos = metadataXml.indexOf("<cellMetadata");
    const valueMetaPos = metadataXml.indexOf("<valueMetadata");
    expect(typesPos).toBeGreaterThan(-1);
    expect(typesPos).toBeLessThan(xldaprFuturePos);
    expect(xldaprFuturePos).toBeLessThan(richFuturePos);
    expect(richFuturePos).toBeLessThan(cellMetaPos);
    expect(cellMetaPos).toBeLessThan(valueMetaPos);

    // No duplicate overrides or sheetMetadata relationships
    const contentTypes = strFromU8(entries["[Content_Types].xml"]!);
    expect(contentTypes.match(/PartName="\/xl\/metadata\.xml"/g)).toHaveLength(1);
    const workbookRels = strFromU8(entries["xl/_rels/workbook.xml.rels"]!);
    expect(workbookRels.match(/Target="metadata\.xml"/g)).toHaveLength(1);
  });
});
