import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { describe, expect, test } from "vitest";
import {
  createWorkbook,
  getActiveSheet,
  getCellContent,
  setCellContent,
} from "@sheetcraft/core/workbook";
import { parseWpsDispimgFormula } from "../../cell-image-reader.js";
import { decodeXlsx, encodeXlsx, XlsxCompatibilityError } from "../../index.js";
import { preflightXlsxArchive } from "../../zip-preflight.js";

const PNG_A = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
    "base64",
  ),
);
const PNG_B = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4GBgYGBgQEAJxgEAV0kK8gAAAAASUVORK5CYII=",
    "base64",
  ),
);
const GIF_BYTES = new Uint8Array(
  Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64"),
);

const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const CT_NS = "http://schemas.openxmlformats.org/package/2006/content-types";
const XDR_NS = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";
const ART_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";
const ETC_NS = "http://www.wps.cn/officeDocument/2017/etCustomData";

function createMinimalWpsPackage(options: {
  sheetCellsXml: string;
  cellImagesXml: string;
  cellImagesRelsXml: string;
  includeWorkbookRel?: boolean;
  extraMedia?: Record<string, Uint8Array>;
  extraWorkbookRels?: string;
}): Uint8Array {
  const relEntries: string[] = [
    `<Relationship Id="rId1" Type="${REL_NS}/worksheet" Target="worksheets/sheet1.xml"/>`,
    `<Relationship Id="rId2" Type="${REL_NS}/styles" Target="styles.xml"/>`,
  ];
  if (options.includeWorkbookRel !== false) {
    relEntries.push(
      `<Relationship Id="rId3" Type="http://schemas.wps.cn/officeDocument/2018/relationships/cellImage" Target="cellimages.xml"/>`,
    );
  }
  if (options.extraWorkbookRels) relEntries.push(options.extraWorkbookRels);

  const entries: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="${CT_NS}">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Default Extension="png" ContentType="image/png"/>` +
        `<Default Extension="gif" ContentType="image/gif"/>` +
        `</Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="${PKG_REL_NS}">` +
        `<Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/>` +
        `</Relationships>`,
    ),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">` +
        `<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>` +
        `</workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="${PKG_REL_NS}">${relEntries.join("")}</Relationships>`,
    ),
    "xl/styles.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<styleSheet xmlns="${MAIN_NS}">` +
        `<fonts count="1"><font/></fonts>` +
        `<fills count="1"><fill><patternFill patternType="none"/></fill></fills>` +
        `<borders count="1"><border/></borders>` +
        `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
        `<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>` +
        `</styleSheet>`,
    ),
    "xl/worksheets/sheet1.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<worksheet xmlns="${MAIN_NS}"><sheetData>${options.sheetCellsXml}</sheetData></worksheet>`,
    ),
    "xl/cellimages.xml": strToU8(options.cellImagesXml),
    "xl/_rels/cellimages.xml.rels": strToU8(options.cellImagesRelsXml),
    ...options.extraMedia,
  };
  return zipSync(entries);
}

function wpsCellImageXml(items: readonly { name: string; rId: string; descr?: string }[]): string {
  const children = items
    .map(
      (item, index) =>
        `<etc:cellImage>` +
        `<xdr:pic>` +
        `<xdr:nvPicPr>` +
        `<xdr:cNvPr id="${index + 1}" name="${item.name}"${item.descr !== undefined ? ` descr="${item.descr}"` : ""}/>` +
        `<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr>` +
        `</xdr:nvPicPr>` +
        `<xdr:blipFill><a:blip r:embed="${item.rId}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
        `<xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr>` +
        `</xdr:pic>` +
        `</etc:cellImage>`,
    )
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<etc:cellImages xmlns:etc="${ETC_NS}" xmlns:xdr="${XDR_NS}" xmlns:a="${ART_NS}" xmlns:r="${REL_NS}">` +
    `${children}</etc:cellImages>`
  );
}

async function expectDrawingOrMediaBlock(bytes: Uint8Array): Promise<void> {
  await expect(preflightXlsxArchive(bytes)).rejects.toMatchObject({
    name: "XlsxCompatibilityError",
    report: {
      issues: expect.arrayContaining([
        expect.objectContaining({ code: "drawing-or-media", severity: "block" }),
      ]),
    },
  });
  await expect(decodeXlsx(bytes)).rejects.toBeInstanceOf(XlsxCompatibilityError);
}

describe("native cell image import (Excel 365 richData & WPS DISPIMG)", () => {
  test("parses WPS DISPIMG formulas cleanly", () => {
    expect(parseWpsDispimgFormula('DISPIMG("ID_ABC123", 1)')).toEqual({
      id: "ID_ABC123",
      mode: 1,
    });
    expect(parseWpsDispimgFormula('  = _xlfn.DISPIMG( "ID_XYZ" , 2 )  ')).toEqual({
      id: "ID_XYZ",
      mode: 2,
    });
    expect(parseWpsDispimgFormula('=dispimg("ID_LOWER",0)')).toEqual({
      id: "ID_LOWER",
      mode: 0,
    });
    expect(parseWpsDispimgFormula("=SUM(A1:A2)")).toBeNull();
    expect(parseWpsDispimgFormula('=DISPIMG("", 1)')).toBeNull();
    expect(parseWpsDispimgFormula(undefined)).toBeNull();
  });

  test("roundtrips Excel 365 cell images with/without altText, shared media, dynamic array XLDAPR, and floating picture", async () => {
    const workbook = createWorkbook({ id: "cell-images-rt", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);

    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "image", image: { assetId: "shared-png", altText: "Brand logo" } },
    );
    setCellContent(
      sheet,
      { row: 0, column: 1 },
      { kind: "image", image: { assetId: "shared-png", altText: "" } },
    );
    setCellContent(
      sheet,
      { row: 1, column: 0 },
      { kind: "image", image: { assetId: "gif-asset", altText: "Animated badge" } },
    );
    setCellContent(
      sheet,
      { row: 0, column: 3 },
      { kind: "formula", formula: { source: "=SEQUENCE(2)" } },
    );
    sheet.floatingImages.push({
      id: "floating-shared",
      assetId: "shared-png",
      altText: "Floating shared",
      frame: {
        kind: "object-frame-v1",
        anchor: { mode: "fixed", x: 0, y: 120, size: { width: 64, height: 64 } },
        source: { widthRatio: 1, heightRatio: 1, offsetXRatio: 0, offsetYRatio: 0 },
        angleDeg: 0,
      },
      transform: {
        appearance: {
          suppressThemeEffects: { shadow: true, outline: true, reflection: true, bevel: true },
        },
      },
    });

    const encoded = await encodeXlsx(workbook, {
      images: [
        { assetId: "shared-png", bytes: PNG_A, extension: "png", width: 1, height: 1 },
        { assetId: "gif-asset", bytes: GIF_BYTES, extension: "gif", width: 1, height: 1 },
      ],
    });
    expect(encoded.report.issues).toEqual([]);

    const preflightReport = await preflightXlsxArchive(encoded.bytes);
    expect(preflightReport.issues).toEqual([]);

    const decoded = await decodeXlsx(encoded.bytes);
    expect(
      decoded.report.issues.filter((issue) => issue.code !== "formula-cache-discarded"),
    ).toEqual([]);

    const restoredSheet = getActiveSheet(decoded.workbook);
    const a1 = getCellContent(restoredSheet, { row: 0, column: 0 });
    const b1 = getCellContent(restoredSheet, { row: 0, column: 1 });
    const a2 = getCellContent(restoredSheet, { row: 1, column: 0 });
    const d1 = getCellContent(restoredSheet, { row: 0, column: 3 });

    expect(a1).toEqual({
      kind: "image",
      image: { assetId: expect.any(String), altText: "Brand logo" },
    });
    expect(b1).toEqual({
      kind: "image",
      image: { assetId: expect.any(String), altText: "" },
    });
    expect(a2).toEqual({
      kind: "image",
      image: { assetId: expect.any(String), altText: "Animated badge" },
    });
    expect(d1).toEqual({
      kind: "formula",
      formula: { source: "=_xlfn.SEQUENCE(2)" },
    });

    if (a1?.kind !== "image" || b1?.kind !== "image" || a2?.kind !== "image") {
      throw new Error("Expected image cells");
    }
    expect("frame" in a1.image).toBe(false);
    expect("frame" in b1.image).toBe(false);
    // Shared media deduplicates to the exact same assetId across A1, B1, and floating image
    expect(a1.image.assetId).toBe(b1.image.assetId);
    expect(a1.image.assetId).not.toBe(a2.image.assetId);
    expect(restoredSheet.floatingImages[0]).toMatchObject({
      assetId: a1.image.assetId,
      altText: "Floating shared",
    });

    // Exactly 2 distinct media assets returned
    expect(decoded.images).toHaveLength(2);
    const byId = new Map(decoded.images!.map((img) => [img.assetId, img]));
    expect(byId.get(a1.image.assetId)?.bytes).toEqual(PNG_A);
    expect(byId.get(a1.image.assetId)?.extension).toBe("png");
    expect(byId.get(a2.image.assetId)?.bytes).toEqual(GIF_BYTES);
    expect(byId.get(a2.image.assetId)?.extension).toBe("gif");

    // Re-encode the decoded workbook and verify it still imports identically
    const reEncoded = await encodeXlsx(decoded.workbook, {
      images: decoded.images!.map((img) => ({ ...img, width: 1, height: 1 })),
    });
    expect(reEncoded.report.issues).toEqual([]);
    const reDecoded = await decodeXlsx(reEncoded.bytes);
    const reSheet = getActiveSheet(reDecoded.workbook);
    expect(getCellContent(reSheet, { row: 0, column: 0 })).toMatchObject({
      kind: "image",
      image: { altText: "Brand logo" },
    });
    expect(getCellContent(reSheet, { row: 0, column: 1 })).toMatchObject({
      kind: "image",
      image: { altText: "" },
    });
    expect(getCellContent(reSheet, { row: 1, column: 0 })).toMatchObject({
      kind: "image",
      image: { altText: "Animated badge" },
    });
  });

  test("imports Excel 365 cell images when Text key is omitted in rdrichvaluestructure.xml", async () => {
    const workbook = createWorkbook({ id: "no-alt-text", sheetId: "sheet" });
    setCellContent(
      getActiveSheet(workbook),
      { row: 0, column: 0 },
      { kind: "image", image: { assetId: "img", altText: "" } },
    );
    const encoded = await encodeXlsx(workbook, {
      images: [{ assetId: "img", bytes: PNG_A, extension: "png", width: 1, height: 1 }],
    });
    const entries = unzipSync(encoded.bytes);
    expect(strFromU8(entries["xl/richData/rdrichvaluestructure.xml"]!)).not.toContain('n="Text"');

    const decoded = await decodeXlsx(encoded.bytes);
    expect(decoded.report.issues).toEqual([]);
    expect(getCellContent(getActiveSheet(decoded.workbook), { row: 0, column: 0 })).toEqual({
      kind: "image",
      image: { assetId: "xlsx-image-1", altText: "" },
    });
    expect(decoded.images).toHaveLength(1);
  });

  test.each([true, false])(
    "imports WPS cellimages.xml with =DISPIMG and =_xlfn.DISPIMG (includeWorkbookRel=%s) and omits unused images",
    async (includeWorkbookRel) => {
      const bytes = createMinimalWpsPackage({
        includeWorkbookRel,
        sheetCellsXml:
          '<row r="1">' +
          '<c r="A1" t="e"><f>DISPIMG("ID_ONE",1)</f><v>#VALUE!</v></c>' +
          '<c r="B1"><f>_xlfn.DISPIMG("ID_TWO", 1)</f></c>' +
          '<c r="C1" t="str"><f>DISPIMG("ID_MISSING",1)</f><v></v></c>' +
          "</row>",
        cellImagesXml: wpsCellImageXml([
          { name: "ID_ONE", rId: "rId1", descr: "First cell" },
          { name: "ID_TWO", rId: "rId2" },
          { name: "ID_UNUSED", rId: "rId3", descr: "Never referenced" },
        ]),
        cellImagesRelsXml:
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="${PKG_REL_NS}">` +
          `<Relationship Id="rId1" Type="${REL_NS}/image" Target="media/image1.png"/>` +
          `<Relationship Id="rId2" Type="${REL_NS}/image" Target="/xl/media/image2.png"/>` +
          `<Relationship Id="rId3" Type="${REL_NS}/image" Target="media/unused.gif"/>` +
          `</Relationships>`,
        extraMedia: {
          "xl/media/image1.png": PNG_A,
          "xl/media/image2.png": PNG_B,
          "xl/media/unused.gif": GIF_BYTES,
        },
      });

      const preflight = await preflightXlsxArchive(bytes);
      expect(preflight.issues).toEqual([]);

      const decoded = await decodeXlsx(bytes);
      // A1 (with #VALUE! cache) and B1 decode to images without emitting formula-cache-discarded;
      // Unmapped C1 retains its source and reports the unavailable image function.
      expect(decoded.report.issues).toEqual([
        {
          code: "feature-omitted",
          severity: "warning",
          count: 1,
          locations: ["Sheet1!C1.formula.function[DISPIMG]"],
        },
        {
          code: "formula-cache-discarded",
          severity: "warning",
          count: 1,
          locations: ["Sheet1!C1"],
        },
      ]);

      const sheet = getActiveSheet(decoded.workbook);
      const a1 = getCellContent(sheet, { row: 0, column: 0 });
      const b1 = getCellContent(sheet, { row: 0, column: 1 });
      const c1 = getCellContent(sheet, { row: 0, column: 2 });

      expect(a1).toEqual({
        kind: "image",
        image: { assetId: "xlsx-image-1", altText: "First cell" },
      });
      expect(b1).toEqual({
        kind: "image",
        image: { assetId: "xlsx-image-2", altText: "" },
      });
      expect(c1).toEqual({
        kind: "formula",
        formula: { source: '=DISPIMG("ID_MISSING",1)' },
      });

      // Only the 2 referenced images are returned; unused.gif MUST NOT leak.
      expect(decoded.images).toHaveLength(2);
      expect(decoded.images!.map((img) => img.assetId)).toEqual(["xlsx-image-1", "xlsx-image-2"]);
      expect(decoded.images![0]!.bytes).toEqual(PNG_A);
      expect(decoded.images![1]!.bytes).toEqual(PNG_B);

      // Re-exporting imported WPS cell images converts them cleanly to Excel 365 richData.
      const reEncoded = await encodeXlsx(decoded.workbook, {
        images: decoded.images!.map((img) => ({ ...img, width: 1, height: 1 })),
      });
      expect(reEncoded.report.issues).toEqual([
        {
          code: "feature-omitted",
          severity: "warning",
          count: 1,
          locations: ["Sheet1!C1.formula.function[DISPIMG]"],
        },
        {
          code: "formula-not-calculated",
          severity: "warning",
          count: 1,
          locations: ["Sheet1!C1"],
        },
      ]);
      const reDecoded = await decodeXlsx(reEncoded.bytes);
      expect(
        getCellContent(getActiveSheet(reDecoded.workbook), { row: 0, column: 0 }),
      ).toMatchObject({
        kind: "image",
        image: { altText: "First cell" },
      });
      expect(
        getCellContent(getActiveSheet(reDecoded.workbook), { row: 0, column: 1 }),
      ).toMatchObject({
        kind: "image",
        image: { altText: "" },
      });
    },
  );

  test("handles single-<v> Excel 365 rv entries and filters unreferenced richData media from decoded.images", async () => {
    const workbook = createWorkbook({ id: "single-v", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "image", image: { assetId: "used", altText: "" } },
    );
    setCellContent(
      sheet,
      { row: 0, column: 1 },
      { kind: "image", image: { assetId: "unused", altText: "" } },
    );
    const encoded = await encodeXlsx(workbook, {
      images: [
        { assetId: "used", bytes: PNG_A, extension: "png", width: 1, height: 1 },
        { assetId: "unused", bytes: PNG_B, extension: "png", width: 1, height: 1 },
      ],
    });
    const entries = unzipSync(encoded.bytes);
    // Replace structure with minimal single-key _localImage and single <v> child per <rv>,
    // and drop B1's vm cell reference while keeping unused media linked in richData.
    entries["xl/richData/rdrichvaluestructure.xml"] = strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<rvStructures xmlns="http://schemas.microsoft.com/office/spreadsheetml/2017/richdata" count="1">' +
        '<s t="_localImage"><k n="_rvRel:LocalImageIdentifier" t="i"/></s>' +
        "</rvStructures>",
    );
    entries["xl/richData/rdrichvalue.xml"] = strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<rvData xmlns="http://schemas.microsoft.com/office/spreadsheetml/2017/richdata" count="2">' +
        '<rv s="0"><v>0</v></rv><rv s="0"><v>1</v></rv>' +
        "</rvData>",
    );
    entries["xl/worksheets/sheet1.xml"] = strToU8(
      strFromU8(entries["xl/worksheets/sheet1.xml"]!).replace(/<c r="B1"[^>]*>.*?<\/c>/, ""),
    );

    const decoded = await decodeXlsx(zipSync(entries));
    expect(decoded.report.issues).toEqual([]);
    expect(getCellContent(getActiveSheet(decoded.workbook), { row: 0, column: 0 })).toEqual({
      kind: "image",
      image: { assetId: "xlsx-image-1", altText: "" },
    });
    expect(decoded.images).toHaveLength(1);
    expect(decoded.images![0]!.bytes).toEqual(PNG_A);
  });

  test("fails closed on unsupported richData structures (_stock / _geography / _webimage)", async () => {
    const workbook = createWorkbook({ id: "bad-struct", sheetId: "sheet" });
    setCellContent(
      getActiveSheet(workbook),
      { row: 0, column: 0 },
      { kind: "image", image: { assetId: "img", altText: "A" } },
    );
    const encoded = await encodeXlsx(workbook, {
      images: [{ assetId: "img", bytes: PNG_A, extension: "png", width: 1, height: 1 }],
    });

    for (const structureType of ["_stock", "_geography", "_webimage"]) {
      const entries = unzipSync(encoded.bytes);
      entries["xl/richData/rdrichvaluestructure.xml"] = strToU8(
        strFromU8(entries["xl/richData/rdrichvaluestructure.xml"]!).replace(
          't="_localImage"',
          `t="${structureType}"`,
        ),
      );
      await expectDrawingOrMediaBlock(zipSync(entries));
    }
  });

  test("fails closed on unknown richData parts (rdRichValueWebImage.xml, rdSupportingPropertyBag.xml)", async () => {
    const workbook = createWorkbook({ id: "extra-richdata", sheetId: "sheet" });
    setCellContent(
      getActiveSheet(workbook),
      { row: 0, column: 0 },
      { kind: "image", image: { assetId: "img", altText: "A" } },
    );
    const encoded = await encodeXlsx(workbook, {
      images: [{ assetId: "img", bytes: PNG_A, extension: "png", width: 1, height: 1 }],
    });

    for (const part of [
      "xl/richData/rdRichValueWebImage.xml",
      "xl/richData/rdSupportingPropertyBag.xml",
    ]) {
      const entries = unzipSync(encoded.bytes);
      entries[part] = strToU8("<richValueWebImages/>");
      await expectDrawingOrMediaBlock(zipSync(entries));
    }

    // Also block when rdRichValueWebImage relationship is present in workbook.xml.rels
    const relEntries = unzipSync(encoded.bytes);
    relEntries["xl/richData/rdRichValueWebImage.xml"] = strToU8("<richValueWebImages/>");
    relEntries["xl/_rels/workbook.xml.rels"] = strToU8(
      strFromU8(relEntries["xl/_rels/workbook.xml.rels"]!).replace(
        "</Relationships>",
        '<Relationship Id="rId99" Type="http://schemas.microsoft.com/office/2020/07/relationships/rdRichValueWebImage" Target="richData/rdRichValueWebImage.xml"/></Relationships>',
      ),
    );
    await expectDrawingOrMediaBlock(zipSync(relEntries));
  });

  test("fails closed on bare <rvData/> stub and dangling XLRICHVALUE metadata", async () => {
    const workbook = createWorkbook({ id: "dangling", sheetId: "sheet" });
    const baseEntries = unzipSync((await encodeXlsx(workbook)).bytes);

    // Bare <rvData/> without metadata or rels
    await expectDrawingOrMediaBlock(
      zipSync({
        ...baseEntries,
        "xl/richData/rdrichvalue.xml": strToU8("<rvData/>"),
      }),
    );

    // Dangling XLRICHVALUE metadata without richData parts
    await expectDrawingOrMediaBlock(
      zipSync({
        ...baseEntries,
        "xl/metadata.xml": strToU8(
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><metadata xmlns="${MAIN_NS}"><metadataTypes count="1"><metadataType name="XLRICHVALUE"/></metadataTypes></metadata>`,
        ),
      }),
    );

    // <valueMetadata> pointing to non-XLRICHVALUE type or out-of-range v index
    const imgWb = createWorkbook({ id: "bad-vm", sheetId: "sheet" });
    setCellContent(
      getActiveSheet(imgWb),
      { row: 0, column: 0 },
      { kind: "image", image: { assetId: "img", altText: "A" } },
    );
    setCellContent(
      getActiveSheet(imgWb),
      { row: 0, column: 1 },
      { kind: "formula", formula: { source: "=SEQUENCE(2)" } },
    );
    const imgEncoded = await encodeXlsx(imgWb, {
      images: [{ assetId: "img", bytes: PNG_A, extension: "png", width: 1, height: 1 }],
    });

    const wrongTypeEntries = unzipSync(imgEncoded.bytes);
    wrongTypeEntries["xl/metadata.xml"] = strToU8(
      strFromU8(wrongTypeEntries["xl/metadata.xml"]!).replace(
        '<valueMetadata count="1"><bk><rc t="2" v="0"/></bk></valueMetadata>',
        '<valueMetadata count="1"><bk><rc t="1" v="0"/></bk></valueMetadata>',
      ),
    );
    await expectDrawingOrMediaBlock(zipSync(wrongTypeEntries));

    const oobVEntries = unzipSync(imgEncoded.bytes);
    oobVEntries["xl/metadata.xml"] = strToU8(
      strFromU8(oobVEntries["xl/metadata.xml"]!).replace(
        '<valueMetadata count="1"><bk><rc t="2" v="0"/></bk></valueMetadata>',
        '<valueMetadata count="1"><bk><rc t="2" v="9"/></bk></valueMetadata>',
      ),
    );
    await expectDrawingOrMediaBlock(zipSync(oobVEntries));
  });

  test("fails closed on broken WPS cellimages.xml rels and orphan xl/media/* parts", async () => {
    // Missing media target in cellimages.xml.rels
    await expectDrawingOrMediaBlock(
      createMinimalWpsPackage({
        sheetCellsXml: '<row r="1"><c r="A1" t="str"><f>DISPIMG("ID_1",1)</f></c></row>',
        cellImagesXml: wpsCellImageXml([{ name: "ID_1", rId: "rId1" }]),
        cellImagesRelsXml:
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="${PKG_REL_NS}">` +
          `<Relationship Id="rId1" Type="${REL_NS}/image" Target="media/missing.png"/>` +
          `</Relationships>`,
      }),
    );

    // Broken workbook.xml.rels cellImage relationship pointing to nonexistent part
    const workbook = createWorkbook({ id: "broken-wb-rel", sheetId: "sheet" });
    const brokenWbRelEntries = unzipSync((await encodeXlsx(workbook)).bytes);
    brokenWbRelEntries["xl/_rels/workbook.xml.rels"] = strToU8(
      strFromU8(brokenWbRelEntries["xl/_rels/workbook.xml.rels"]!).replace(
        "</Relationships>",
        '<Relationship Id="rId9" Type="http://schemas.wps.cn/officeDocument/2018/relationships/cellImage" Target="cellimages.xml"/></Relationships>',
      ),
    );
    await expectDrawingOrMediaBlock(zipSync(brokenWbRelEntries));

    // Orphan xl/media/extra.png alongside valid cellimages.xml
    await expectDrawingOrMediaBlock(
      createMinimalWpsPackage({
        sheetCellsXml: '<row r="1"><c r="A1" t="str"><f>DISPIMG("ID_1",1)</f></c></row>',
        cellImagesXml: wpsCellImageXml([{ name: "ID_1", rId: "rId1" }]),
        cellImagesRelsXml:
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="${PKG_REL_NS}">` +
          `<Relationship Id="rId1" Type="${REL_NS}/image" Target="media/image1.png"/>` +
          `</Relationships>`,
        extraMedia: {
          "xl/media/image1.png": PNG_A,
          "xl/media/orphan.png": PNG_B,
        },
      }),
    );

    // Unreferenced image relationship in cellimages.xml.rels
    await expectDrawingOrMediaBlock(
      createMinimalWpsPackage({
        sheetCellsXml: '<row r="1"><c r="A1" t="str"><f>DISPIMG("ID_1",1)</f></c></row>',
        cellImagesXml: wpsCellImageXml([{ name: "ID_1", rId: "rId1" }]),
        cellImagesRelsXml:
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="${PKG_REL_NS}">` +
          `<Relationship Id="rId1" Type="${REL_NS}/image" Target="media/image1.png"/>` +
          `<Relationship Id="rId2" Type="${REL_NS}/image" Target="media/image2.png"/>` +
          `</Relationships>`,
        extraMedia: {
          "xl/media/image1.png": PNG_A,
          "xl/media/image2.png": PNG_B,
        },
      }),
    );
  });
});
