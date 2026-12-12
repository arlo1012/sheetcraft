import { strFromU8, strToU8, unzipSync } from "fflate/browser";
import {
  createWorkbook,
  getActiveSheet,
  getCellHyperlink,
  getCellContent,
  getCellNamedStyle,
  getCellStyle,
  setCellStyle,
} from "@sheetcraft/core/workbook";
import { createClearCellStylePatch } from "@sheetcraft/core/style";
import {
  applySetWorkbookCellStylesCommand,
  createApplyCellStyleCommand,
  createSetWorkbookCellStylesCommand,
} from "@sheetcraft/core/commands";
import { createWorkbookSession, executeWorkbookCommand } from "@sheetcraft/core/history";
import { describe, expect, test } from "vitest";
import { XMLValidator } from "fast-xml-parser";
import { decodeXlsx, encodeXlsx } from "../index.js";
import { readXlsxCellStyles, writeXlsxNamedCellStyleBindings } from "../cell-styles.js";
import { readXlsxHyperlinks, writeXlsxHyperlinks } from "../hyperlinks.js";
import { materializeXlsxStyleColors } from "../xlsx-colors.js";

describe("named cell styles", () => {
  test("allocates cellXfs in binding order even when worksheet cells are sorted", () => {
    const sheet = getActiveSheet(createWorkbook({ id: "styles", sheetId: "sheet" }));
    const styleId = "xlsx-cell-style-Accent";
    // Missing cells must not consume an index. AA1 and C1 share the same override.
    sheet.cells.set("0:1", { namedStyle: { styleId, includes: ["font"], overrides: ["bold"] } });
    sheet.cells.set("0:26", { namedStyle: { styleId, includes: ["font"], overrides: ["italic"] } });
    sheet.cells.set("0:0", { namedStyle: { styleId, includes: ["font"] } });
    sheet.cells.set("0:2", { namedStyle: { styleId, includes: ["font"], overrides: ["italic"] } });
    const entries = {
      "xl/workbook.xml": strToU8('<workbook><sheets><sheet r:id="sheet"/></sheets></workbook>'),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships><Relationship Id="sheet" Type="x/worksheet" Target="worksheets/custom.xml"/></Relationships>',
      ),
      "xl/styles.xml": strToU8(
        '<styleSheet><cellXfs count="2"><xf fontId="0"/><xf fontId="1" xfId="0"><alignment/></xf></cellXfs><cellStyles><cellStyle name="Accent" xfId="3"/></cellStyles></styleSheet>',
      ),
      "xl/worksheets/custom.xml": strToU8(
        '<worksheet><sheetData><row r="1"><c r="A1"></c><c r="C1" s="1" t="n"><v>42</v></c><c r="D1" s="1"></c><c r="AA1" s="1"><f>1+1</f></c></row></sheetData></worksheet>',
      ),
    };

    writeXlsxNamedCellStyleBindings(entries, [sheet], undefined);

    expect(strFromU8(entries["xl/worksheets/custom.xml"])).toBe(
      '<worksheet><sheetData><row r="1"><c r="A1" s="3"></c><c r="C1" t="n" s="2"><v>42</v></c><c r="D1" s="1"></c><c r="AA1" s="2"><f>1+1</f></c></row></sheetData></worksheet>',
    );
    expect(strFromU8(entries["xl/styles.xml"])).toContain(
      '<cellXfs count="4"><xf fontId="0"></xf><xf fontId="1" xfId="0"><alignment/></xf><xf fontId="1" xfId="3" applyFont="1"><alignment/></xf><xf fontId="0" xfId="3"></xf></cellXfs>',
    );
  });

  test("preserves a less-than sign and a literal &lt; in the style name and binding", async () => {
    const workbook = createWorkbook({ id: "escaped-style", sheetId: "sheet" });
    const name = "Below < 5 & literal &lt;";
    workbook.cellStyles = [
      { id: "below", name, category: "custom", includes: ["font"], style: { bold: true } },
    ];
    getActiveSheet(workbook).cells.set("0:0", {
      content: { kind: "literal", value: 4 },
      style: { bold: true },
      namedStyle: { styleId: "below", includes: ["font"] },
    });

    const encoded = await encodeXlsx(workbook);
    expect(strFromU8(unzipSync(encoded.bytes)["xl/styles.xml"]!)).toContain(
      'name="Below &lt; 5 &amp; literal &amp;lt;"',
    );
    const { workbook: restored } = await decodeXlsx(encoded.bytes);
    const styleId = `xlsx-cell-style-${name}`;
    expect(restored.cellStyles?.[0]).toMatchObject({ id: styleId, name });
    expect(getCellNamedStyle(getActiveSheet(restored), { row: 0, column: 0 })).toMatchObject({
      styleId,
    });
  });

  test("writes valid named-style bindings on blank cells", async () => {
    const workbook = createWorkbook({ id: "blank-named-binding", sheetId: "sheet" });
    workbook.cellStyles = [
      {
        id: "accent",
        name: "Accent blank",
        category: "custom",
        includes: ["font", "fill"],
        style: { bold: true, fillColor: "#4472c4" },
      },
    ];
    const sheet = getActiveSheet(workbook);
    sheet.cells.set("0:0", {
      style: { bold: true, fillColor: "#4472c4" },
      namedStyle: { styleId: "accent", includes: ["font", "fill"] },
    });
    const encoded = await encodeXlsx(workbook);
    const entries = unzipSync(encoded.bytes);
    for (const [path, bytes] of Object.entries(entries))
      if (path.endsWith(".xml") || path.endsWith(".rels"))
        expect(XMLValidator.validate(strFromU8(bytes)), path).toBe(true);
    expect(encoded.report.issues).toEqual([]);
    const restored = getActiveSheet((await decodeXlsx(encoded.bytes)).workbook);
    expect(getCellNamedStyle(restored, { row: 0, column: 0 })).toMatchObject({
      styleId: "xlsx-cell-style-Accent blank",
    });
    expect(getCellStyle(restored, { row: 0, column: 0 })).toMatchObject({
      bold: true,
      fillColor: "#4472c4",
    });
  });

  test("writes and restores a custom style through cellStyleXfs and cellStyles", async () => {
    const workbook = createWorkbook({ id: "cell-styles", sheetId: "sheet" });
    workbook.cellStyles = [
      {
        id: "accent",
        name: "Accent heading",
        category: "custom",
        style: {
          bold: true,
          textColor: "#ffffff",
          fillColor: "#4472c4",
          horizontalAlign: "center",
          wrapText: true,
          numberFormat: { kind: "custom", code: "0.00" },
          borderBottom: { style: "thin", color: "#203864" },
        },
      },
    ];

    const encoded = await encodeXlsx(workbook);
    const xml = strFromU8(unzipSync(encoded.bytes)["xl/styles.xml"]!);
    expect(xml).toContain('<cellStyle name="Accent heading" xfId="1"/>');
    expect(xml).toContain('<cellStyleXfs count="2">');
    expect(readXlsxCellStyles(unzipSync(encoded.bytes)["xl/styles.xml"])).toHaveLength(1);

    const restored = await decodeXlsx(encoded.bytes);
    expect(restored.workbook.cellStyles).toEqual([
      expect.objectContaining({
        id: "xlsx-cell-style-Accent heading",
        name: "Accent heading",
        category: "custom",
        style: expect.objectContaining({
          bold: true,
          textColor: "#FFFFFF",
          fillColor: "#4472C4",
          horizontalAlign: "center",
          wrapText: true,
          numberFormat: {
            kind: "number",
            fractionDigits: 2,
            useGrouping: false,
          },
          borderBottom: { style: "thin", color: "#203864" },
        }),
      }),
    ]);
  });

  test("roundtrips a blank custom style as an explicit clearing patch", async () => {
    const workbook = createWorkbook({
      id: "blank-cell-style",
      sheetId: "sheet",
    });
    workbook.cellStyles = [
      {
        id: "blank",
        name: "Blank custom style",
        category: "custom",
        style: createClearCellStylePatch(),
      },
    ];

    const restored = await decodeXlsx((await encodeXlsx(workbook)).bytes);
    const blank = restored.workbook.cellStyles?.[0];
    expect(blank?.id).toBe("xlsx-cell-style-Blank custom style");
    const sheet = getActiveSheet(restored.workbook);
    const target = { row: 0, column: 0 };
    setCellStyle(sheet, target, { bold: true, fillColor: "#4472c4" });
    const session = createWorkbookSession({
      workbook: restored.workbook,
      idFactory: () => "id",
    });
    expect(
      executeWorkbookCommand(
        session,
        createApplyCellStyleCommand(sheet.id, { start: target, end: target }, blank!),
      ),
    ).toBe(true);
    expect(getCellStyle(sheet, target)).toBeUndefined();
  });

  test("preserves named-style provenance and real worksheet hyperlinks", async () => {
    const workbook = createWorkbook({ id: "linked-style", sheetId: "sheet" });
    workbook.cellStyles = [
      {
        id: "accent",
        name: "Accent heading",
        category: "custom",
        includes: ["font", "fill"],
        style: { bold: true, fillColor: "#4472c4" },
      },
    ];
    const sheet = getActiveSheet(workbook);
    sheet.cells.set("0:0", {
      content: { kind: "literal", value: "Open report" },
      style: { bold: true, fillColor: "#4472c4" },
      namedStyle: { styleId: "accent", includes: ["font", "fill"] },
      hyperlink: {
        target: "https://example.test/report",
        tooltip: "Open report",
      },
    });
    sheet.cells.set("1:0", {
      content: { kind: "literal", value: "Go home" },
      hyperlink: { target: "#Sheet1!A1" },
    });
    sheet.cells.set("2:0", {
      content: { kind: "formula", formula: { source: "=1+1" } },
      hyperlink: { target: "mailto:report@example.test" },
    });
    expect(getCellNamedStyle(sheet, { row: 0, column: 0 })).toBeDefined();

    const encoded = await encodeXlsx(workbook);
    const entries = unzipSync(encoded.bytes);
    const styles = strFromU8(entries["xl/styles.xml"]!);
    const worksheet = strFromU8(entries["xl/worksheets/sheet1.xml"]!);
    expect(styles).toContain('applyFont="1"');
    expect(styles).toContain('applyFill="1"');
    expect(worksheet).toContain("<hyperlinks>");
    expect(worksheet).toContain('location="Sheet1!A1"');
    expect(strFromU8(entries["xl/worksheets/_rels/sheet1.xml.rels"]!)).toContain(
      'Target="https://example.test/report"',
    );

    const restored = await decodeXlsx(encoded.bytes);
    const restoredSheet = getActiveSheet(restored.workbook);
    expect(getCellNamedStyle(restoredSheet, { row: 0, column: 0 })).toEqual(
      expect.objectContaining({ styleId: "xlsx-cell-style-Accent heading" }),
    );
    const updatedStyles = restored.workbook.cellStyles!.map((definition) => ({
      ...definition,
      style: { ...definition.style, fillColor: "#112233" },
    }));
    applySetWorkbookCellStylesCommand(
      restored.workbook,
      createSetWorkbookCellStylesCommand(updatedStyles),
    );
    expect(getCellStyle(restoredSheet, { row: 0, column: 0 })).toMatchObject({
      fillColor: "#112233",
    });
    expect(getCellHyperlink(restoredSheet, { row: 0, column: 0 })).toEqual({
      target: "https://example.test/report",
      tooltip: "Open report",
    });
    expect(getCellHyperlink(restoredSheet, { row: 1, column: 0 })).toEqual({
      target: "#Sheet1!A1",
    });
    expect(getCellContent(restoredSheet, { row: 2, column: 0 })).toEqual({
      kind: "formula",
      formula: { source: "=1+1" },
    });
    expect(getCellHyperlink(restoredSheet, { row: 2, column: 0 })).toEqual({
      target: "mailto:report@example.test",
    });
  });

  test("materializes theme and indexed named-style colors to RGB", () => {
    const styles = strToU8(
      `<?xml version="1.0"?><styleSheet><fonts count="2"><font/><font><color theme="4" tint="-0.25"/></font></fonts><fills count="3"><fill/><fill/><fill><patternFill patternType="solid"><fgColor indexed="10"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="2"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/></cellStyleXfs><cellStyles count="2"><cellStyle name="Normal" xfId="0" builtinId="0"/><cellStyle name="Theme" xfId="1"/></cellStyles></styleSheet>`,
    );
    const theme = strToU8(
      `<?xml version="1.0"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="test"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="222222"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="336699"/></a:accent1><a:accent2><a:srgbClr val="000000"/></a:accent2><a:accent3><a:srgbClr val="000000"/></a:accent3><a:accent4><a:srgbClr val="000000"/></a:accent4><a:accent5><a:srgbClr val="000000"/></a:accent5><a:accent6><a:srgbClr val="000000"/></a:accent6></a:clrScheme></a:themeElements></a:theme>`,
    );
    expect(readXlsxCellStyles(styles, theme)[0]?.style).toMatchObject({
      textColor: "#264C73",
      fillColor: "#FF0000",
    });
  });

  test("uses HSL lightness for theme tints", () => {
    const styles = `<styleSheet><fonts><font><color theme="4" tint="0.5"/></font><font><color theme="4" tint="-0.5"/></font></fonts></styleSheet>`;
    const theme = `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:clrScheme><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:dk2><a:srgbClr val="1F1F1F"/></a:dk2><a:accent1><a:srgbClr val="FF0000"/></a:accent1><a:accent2><a:srgbClr val="000000"/></a:accent2><a:accent3><a:srgbClr val="000000"/></a:accent3><a:accent4><a:srgbClr val="000000"/></a:accent4><a:accent5><a:srgbClr val="000000"/></a:accent5><a:accent6><a:srgbClr val="000000"/></a:accent6></a:clrScheme></a:theme>`;
    expect(materializeXlsxStyleColors(styles, theme)).toContain('rgb="FFFF8080"');
    expect(materializeXlsxStyleColors(styles, theme)).toContain('rgb="FF800000"');
  });

  test("adds hyperlinks after validations without colliding with existing relationships", () => {
    const workbook = createWorkbook({
      id: "hyperlink-relations",
      sheetId: "sheet",
    });
    const sheet = getActiveSheet(workbook);
    sheet.cells.set("0:0", {
      content: { kind: "literal", value: "Open" },
      hyperlink: { target: "https://example.test" },
    });
    const entries = {
      "xl/workbook.xml": strToU8('<workbook><sheets><sheet r:id="rId1"/></sheets></workbook>'),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet><sheetData/><dataValidations count="0"></dataValidations><pageMargins/></worksheet>',
      ),
      "xl/worksheets/_rels/sheet1.xml.rels": strToU8(
        '<Relationships><Relationship Id="rId1" Type="x/drawing" Target="../drawings/drawing1.xml"/><Relationship Id="rId2" Type="x/table" Target="../tables/table1.xml"/></Relationships>',
      ),
    };
    writeXlsxHyperlinks(entries, [sheet]);
    const worksheet = strFromU8(entries["xl/worksheets/sheet1.xml"]);
    const relationships = strFromU8(entries["xl/worksheets/_rels/sheet1.xml.rels"]);
    expect(relationships).toContain('Id="rId3"');
    expect(worksheet.indexOf("</dataValidations>")).toBeLessThan(worksheet.indexOf("<hyperlinks>"));
    expect(worksheet.indexOf("<hyperlinks>")).toBeLessThan(worksheet.indexOf("<pageMargins"));
  });

  test("expands safe hyperlink ranges and reports oversized ranges", () => {
    const entries = {
      "xl/workbook.xml": strToU8('<workbook><sheets><sheet r:id="rId1"/></sheets></workbook>'),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet><hyperlinks><hyperlink ref="A1:B1" location="Sheet1!A1"/><hyperlink ref="A1:XFD1048576" location="Sheet1!A1"/></hyperlinks></worksheet>',
      ),
    };
    const unsupported: string[] = [];
    const links = readXlsxHyperlinks(entries, (_sheet, reference) => unsupported.push(reference));
    expect([...links[0]!.keys()]).toEqual(["A1", "B1"]);
    expect(unsupported).toEqual(["A1:XFD1048576"]);
  });
});
