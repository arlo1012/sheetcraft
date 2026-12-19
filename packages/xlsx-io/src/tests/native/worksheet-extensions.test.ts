import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { createWorkbook, getActiveSheet } from "@sheetcraft/core/workbook";
import { describe, expect, test } from "vitest";
import { decodeXlsx, encodeXlsx } from "../../index.js";
import { readExternalFixture } from "../external-fixtures.js";

const sheetPart = "xl/worksheets/sheet1.xml";
const sheetRels = "xl/worksheets/_rels/sheet1.xml.rels";
const relatedPart = "xl/worksheets/vendor-extension.xml";
const relationship =
  '<Relationship Id="vendor" Type="urn:example:worksheet-metadata" Target="vendor-extension.xml"/>';
const extension =
  '<ext uri="urn:example:worksheet-extension" xmlns:vendor="urn:example:worksheet" ' +
  'xmlns:rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
  '<vendor:settings><vendor:metadata rel:id="vendor"/></vendor:settings></ext>';

async function workbookWith(xml: string) {
  const entries = unzipSync(await readExternalFixture("codec-active-tab"));
  entries[sheetPart] = strToU8(
    strFromU8(entries[sheetPart]!).replace("</worksheet>", xml + "</worksheet>"),
  );
  entries[sheetRels] = strToU8(
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      relationship +
      "</Relationships>",
  );
  entries[relatedPart] = strToU8(
    '<settings xmlns="urn:example:worksheet" name="Custom sheet settings"/>',
  );
  const contentTypes = "[Content_Types].xml";
  entries[contentTypes] = strToU8(
    strFromU8(entries[contentTypes]!).replace(
      "</Types>",
      '<Override PartName="/' +
        relatedPart +
        '" ContentType="application/vnd.example.worksheet-metadata+xml"/></Types>',
    ),
  );
  return entries;
}

describe("unknown worksheet extension compatibility", () => {
  test("locates a discarded worksheet extension and follows its internal package association", async () => {
    const source = await workbookWith("<extLst>" + extension + "</extLst>");
    const original = zipSync(source);
    const decoded = await decodeXlsx(original);
    expect(decoded.report.issues).toContainEqual({
      code: "worksheet-extension-omitted",
      severity: "warning",
      count: 1,
      locations: ["Data.extLst[urn:example:worksheet-extension].settings → " + relatedPart],
    });

    const { bytes } = await encodeXlsx(decoded.workbook);
    const output = unzipSync(bytes);
    expect(Object.keys(source)).toContain(relatedPart);
    expect(strFromU8(source[sheetRels]!)).toContain(relationship);
    expect(Object.keys(output)).not.toContain(relatedPart);
    expect(output[sheetRels]).toBeUndefined();
    expect(strFromU8(output[sheetPart]!)).not.toContain("urn:example:worksheet-extension");
    expect(strFromU8(output["[Content_Types].xml"]!)).not.toContain(relatedPart);
    expect(unzipSync(original)[relatedPart]).toEqual(source[relatedPart]);
    expect(
      (await decodeXlsx(bytes)).report.issues.some(
        ({ code }) => code === "worksheet-extension-omitted",
      ),
    ).toBe(false);
  });

  test("does not confuse a foreign extLst or local rule extensions with worksheet extensions", async () => {
    const foreign = '<vendor:extLst xmlns:vendor="urn:foreign">' + extension + "</vendor:extLst>";
    const nested =
      '<conditionalFormatting sqref="A1"><cfRule type="expression" priority="1">' +
      "<formula>TRUE</formula><extLst>" +
      extension +
      "</extLst></cfRule></conditionalFormatting>";
    const workbook = await decodeXlsx(zipSync(await workbookWith(foreign + nested)));
    expect(workbook.report.issues.some(({ code }) => code === "worksheet-extension-omitted")).toBe(
      false,
    );
  });

  test("does not treat a prefixed attribute in a foreign namespace as an OOXML relationship", async () => {
    const xml =
      "<extLst>" +
      extension.replace(
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
        "urn:other",
      ) +
      "</extLst>";
    const decoded = await decodeXlsx(zipSync(await workbookWith(xml)));
    expect(decoded.report.issues).toContainEqual({
      code: "worksheet-extension-omitted",
      severity: "warning",
      count: 1,
      locations: ["Data.extLst[urn:example:worksheet-extension].settings"],
    });
  });

  test("retains known metadata and reports only an unknown sibling in the same extension", async () => {
    const uri = "{5287BA6D-C3DA-4B63-96FA-DB7F661264EC}";
    const rowVisibility =
      '<sheetcraft:rowVisibility xmlns:sheetcraft="https://sheetcraft.dev/xlsx/row-visibility/v1" manualHiddenRows="1"/>';
    const allPayload = extension
      .replace("urn:example:worksheet-extension", uri)
      .replace("</ext>", rowVisibility + "</ext>");
    const entries = await workbookWith("<extLst>" + allPayload + "</extLst>");
    entries[sheetPart] = strToU8(
      strFromU8(entries[sheetPart]!).replace(
        "<sheetData/>",
        '<sheetData><row r="2" hidden="1"/></sheetData>',
      ),
    );
    const decoded = await decodeXlsx(zipSync(entries));
    expect([...decoded.workbook.sheets.values()][0]?.hiddenRows?.has(1)).toBe(true);
    expect(decoded.report.issues).toContainEqual({
      code: "worksheet-extension-omitted",
      severity: "warning",
      count: 1,
      locations: ["Data.extLst[" + uri + "].settings → " + relatedPart],
    });
  });

  test("locates an unreadable conditional formatting payload with a valid namespace alias", async () => {
    const uri = "{78C0D931-6437-407D-A8EE-F0AAD7539E65}";
    const workbook = createWorkbook({ id: "workbook", sheetId: "data", sheetName: "Data" });
    const entries = unzipSync((await encodeXlsx(workbook)).bytes);
    const extension = `<extLst><ext uri="${uri}" xmlns:cf="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">
      <cf:conditionalFormattings><cf:conditionalFormatting>
        <cf:cfRule type="iconSet" priority="1"><cf:iconSet iconSet="3Triangles">
          <cf:cfvo type="percent"><xm:f>0</xm:f></cf:cfvo>
          <cf:cfvo type="percent"><xm:f>33</xm:f></cf:cfvo>
          <cf:cfvo type="percent"><xm:f>67</xm:f></cf:cfvo>
        </cf:iconSet></cf:cfRule><xm:sqref>A1:A3</xm:sqref>
      </cf:conditionalFormatting></cf:conditionalFormattings></ext></extLst>`;
    entries[sheetPart] = strToU8(
      strFromU8(entries[sheetPart]!).replace("</worksheet>", extension + "</worksheet>"),
    );

    const decoded = await decodeXlsx(zipSync(entries));
    expect(getActiveSheet(decoded.workbook).conditionalFormats).toEqual([]);
    expect(decoded.report.issues).toContainEqual({
      code: "worksheet-extension-omitted",
      severity: "warning",
      count: 1,
      locations: ["Data.extLst[" + uri + "].conditionalFormattings"],
    });
  });
});
