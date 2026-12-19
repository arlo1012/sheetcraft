import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { describe, expect, test } from "vitest";
import { createWorkbook } from "@sheetcraft/core/workbook";
import { decodeXlsx, encodeXlsx } from "../../index.js";
import { OoxmlPackage, type ArchiveEntries } from "../../ooxml-package.js";
import { readExternalFixture } from "../external-fixtures.js";

const contentTypes = "[Content_Types].xml";
const workbook = "xl/workbook.xml";
const workbookRels = "xl/_rels/workbook.xml.rels";
const worksheet = "xl/worksheets/sheet1.xml";
const project = "xl/vbaProject.bin";
const projectRels = "xl/_rels/vbaProject.bin.rels";
const signature = "xl/vbaProjectSignature.bin";
const macroWorkbookType = "application/vnd.ms-excel.sheet.macroEnabled.main+xml";
const projectType = "application/vnd.ms-office.vbaProject";
const projectRelType = "http://schemas.microsoft.com/office/2006/relationships/vbaProject";
const signatureRelType =
  "http://schemas.microsoft.com/office/2006/relationships/vbaProjectSignature";

function replace(entries: ArchiveEntries, path: string, before: string, after: string): void {
  const source = strFromU8(entries[path]!);
  if (!source.includes(before)) throw new Error("Unexpected fixture structure.");
  entries[path] = strToU8(source.replace(before, () => after));
}

async function macroEnabledFixture(): Promise<ArchiveEntries> {
  const entries = unzipSync(await readExternalFixture("codec-active-tab"));
  replace(
    entries,
    contentTypes,
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
    macroWorkbookType,
  );
  return entries;
}

async function inertProjectFixture(): Promise<ArchiveEntries> {
  const entries = await macroEnabledFixture();
  replace(
    entries,
    contentTypes,
    "</Types>",
    '<Override PartName="/' +
      project +
      '" ContentType="' +
      projectType +
      '"/>' +
      '<Override PartName="/' +
      signature +
      '" ContentType="application/vnd.ms-office.vbaProjectSignature"/></Types>',
  );
  replace(
    entries,
    workbookRels,
    "</Relationships>",
    '<Relationship Id="macro-project" Type="' +
      projectRelType +
      '" Target="vbaProject.bin"/></Relationships>',
  );
  entries[projectRels] = strToU8(
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="macro-signature" Type="' +
      signatureRelType +
      '" Target="vbaProjectSignature.bin"/>' +
      "</Relationships>",
  );
  // Opaque sentinels carry no VBA program or digital signature.
  entries[project] = strToU8("Inert test project contents");
  entries[signature] = strToU8("Inert test signature contents");
  return entries;
}

function inspectAssociations(source: Uint8Array) {
  // Inspect fixed synthetic data in memory. The public workbook decoder is
  // independently tested below and never receives an exemption for this fixture.
  const pkg = OoxmlPackage.fromValidatedBytes(source);
  return {
    mainType: strFromU8(pkg.entries[contentTypes]!).includes(macroWorkbookType),
    projectType: strFromU8(pkg.entries[contentTypes]!).includes(projectType),
    project: pkg.relationships(workbook).get("macro-project"),
    signature: pkg.relationships(project).get("macro-signature"),
    projectBytes: pkg.getBytes(project),
    signatureBytes: pkg.getBytes(signature),
  };
}

const blocked = {
  report: {
    issues: expect.arrayContaining([
      expect.objectContaining({ code: "macro-content", severity: "block" }),
    ]),
  },
};

describe("macro-enabled workbook protection", () => {
  test("recognizes a macro-enabled container by content type even without a VBA project", async () => {
    const source = zipSync(await macroEnabledFixture());
    const unchanged = source.slice();
    expect(inspectAssociations(source)).toEqual({
      mainType: true,
      projectType: false,
      project: undefined,
      signature: undefined,
      projectBytes: undefined,
      signatureBytes: undefined,
    });
    await expect(decodeXlsx(source)).rejects.toMatchObject(blocked);
    expect(source).toEqual(unchanged);
  });

  test("checks VBA relationships and opaque parts on a separate synthetic worksheet edit", async () => {
    const sourceEntries = await inertProjectFixture();
    const original = zipSync(sourceEntries);
    const unchanged = original.slice();
    const originalInventory = inspectAssociations(original);
    expect(originalInventory).toEqual({
      mainType: true,
      projectType: true,
      project: { target: project, type: projectRelType },
      signature: { target: signature, type: signatureRelType },
      projectBytes: sourceEntries[project],
      signatureBytes: sourceEntries[signature],
    });

    const candidateEntries = unzipSync(original);
    replace(
      candidateEntries,
      worksheet,
      "<sheetData/>",
      '<sheetData><row r="1"><c r="A1"><v>42</v></c></row></sheetData>',
    );
    const candidate = zipSync(candidateEntries);
    expect(inspectAssociations(candidate)).toEqual(originalInventory);
    expect(Object.keys(candidateEntries)).toEqual(Object.keys(sourceEntries));
    for (const [path, bytes] of Object.entries(sourceEntries)) {
      if (path !== worksheet) expect(candidateEntries[path], path).toEqual(bytes);
    }
    expect(original).toEqual(unchanged);

    await expect(decodeXlsx(original)).rejects.toMatchObject(blocked);
    await expect(decodeXlsx(candidate)).rejects.toMatchObject(blocked);
  });

  test("blocks generating ordinary XLSX bytes under an XLSM output filename", async () => {
    const sheet = createWorkbook({ id: "workbook", sheetId: "sheet" });
    await expect(encodeXlsx(sheet, { filename: "original.XLSM" })).rejects.toMatchObject({
      report: {
        issues: [
          { code: "macro-content", severity: "block", count: 1, locations: ["original.XLSM"] },
        ],
      },
    });
    const { bytes } = await encodeXlsx(sheet, { filename: "copy.xlsx" });
    expect(inspectAssociations(bytes).mainType).toBe(false);
  });
});
