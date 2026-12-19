import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { describe, expect, test } from "vitest";
import { createWorkbook } from "@sheetcraft/core/workbook";
import { decodeXlsx, encodeXlsx, inspectXlsm } from "../../index.js";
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

function corruptDeflateData(bytes: Uint8Array, target: string): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = 0; view.getUint32(offset, true) === 0x04034b50;) {
    const length = view.getUint16(offset + 26, true);
    const name = strFromU8(bytes.subarray(offset + 30, offset + 30 + length));
    const dataStart = offset + 30 + length + view.getUint16(offset + 28, true);
    if (name === target) {
      if (view.getUint16(offset + 8, true) !== 8)
        throw new Error(`Expected deflate for ${target}.`);
      bytes[dataStart] = 0xff; // Reserved DEFLATE block type.
      return;
    }
    offset = dataStart + view.getUint32(offset + 18, true);
  }
  throw new Error(`Could not find ${target}.`);
}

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
    await expect(inspectXlsm(source)).resolves.toMatchObject({
      worksheets: expect.arrayContaining([expect.objectContaining({ visibility: "visible" })]),
      macroProject: "absent",
      signaturePart: "absent",
      macroSheetCount: 0,
      canSaveMacroEnabled: false,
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

    await expect(inspectXlsm(original)).resolves.toMatchObject({
      macroProject: "present",
      signaturePart: "present",
      canSaveMacroEnabled: false,
    });

    await expect(decodeXlsx(original)).rejects.toMatchObject(blocked);
    await expect(decodeXlsx(candidate)).rejects.toMatchObject(blocked);
  });

  test("reports metadata without inflating executable parts, signature bytes, or cells", async () => {
    const entries = await inertProjectFixture();
    const bytes = zipSync(entries, { level: 6 });
    for (const path of [project, signature, worksheet]) corruptDeflateData(bytes, path);
    const original = bytes.slice();
    await expect(inspectXlsm(bytes)).resolves.toMatchObject({
      macroProject: "present",
      signaturePart: "present",
      worksheets: (await inspectXlsm(zipSync(entries))).worksheets,
    });
    expect(bytes).toEqual(original);
    await expect(decodeXlsx(bytes)).rejects.toMatchObject({
      report: { issues: [expect.objectContaining({ code: "archive-invalid" })] },
    });
  });

  test("reports incomplete associations without reading missing or external targets", async () => {
    const entries = await inertProjectFixture();
    delete entries[signature];
    await expect(inspectXlsm(zipSync(entries))).resolves.toMatchObject({
      macroProject: "present",
      signaturePart: "unknown",
    });
    replace(
      entries,
      workbookRels,
      'Target="vbaProject.bin"',
      'Target="https://example.invalid/vba" TargetMode="External"',
    );
    await expect(inspectXlsm(zipSync(entries))).resolves.toMatchObject({
      macroProject: "incomplete",
      signaturePart: "unknown",
    });
  });

  test("identifies an Excel 4.0 macro sheet with visibility from workbook metadata", async () => {
    const entries = await macroEnabledFixture();
    replace(entries, workbook, 'name="Data" state="visible"', 'name="Data" state="veryHidden"');
    const relation = strFromU8(entries[workbookRels]!).match(/Type="[^"]+\/worksheet"/);
    if (!relation) throw Error("Expected a worksheet relationship.");
    replace(
      entries,
      workbookRels,
      relation[0],
      'Type="http://schemas.microsoft.com/office/2006/relationships/xlMacrosheet"',
    );
    const bytes = zipSync(entries);
    corruptDeflateData(bytes, worksheet);
    await expect(inspectXlsm(bytes)).resolves.toMatchObject({
      macroProject: "absent",
      macroSheetCount: 1,
      worksheets: expect.arrayContaining([expect.objectContaining({ visibility: "veryHidden" })]),
    });
  });

  test("requires macro-enabled workbook metadata and bounds even uninspected ZIP entries", async () => {
    await expect(inspectXlsm(await readExternalFixture("codec-active-tab"))).rejects.toMatchObject({
      report: { issues: [expect.objectContaining({ code: "archive-invalid" })] },
    });
    const entries = await inertProjectFixture();
    await expect(
      inspectXlsm(zipSync({ ...entries, "../uninspected.bin": new Uint8Array(1) })),
    ).rejects.toMatchObject({
      report: { issues: [expect.objectContaining({ code: "archive-unsafe-path" })] },
    });
    replace(entries, workbook, "<sheets>", " ".repeat(2 * 1024 * 1024) + "<sheets>");
    await expect(inspectXlsm(zipSync(entries))).rejects.toMatchObject({
      report: {
        issues: [expect.objectContaining({ code: "archive-limit", locations: [workbook] })],
      },
    });
    const aborted = { aborted: true };
    await expect(inspectXlsm(new Uint8Array(), aborted)).rejects.toMatchObject({
      name: "XlsxAbortError",
    });
  });

  test("rejects malformed or entity-declaring metadata", async () => {
    const entries = await macroEnabledFixture();
    const bytes = zipSync(entries);
    corruptDeflateData(bytes, workbook);
    await expect(inspectXlsm(bytes)).rejects.toMatchObject({
      report: {
        issues: [expect.objectContaining({ code: "archive-invalid", locations: [workbook] })],
      },
    });
    replace(
      entries,
      workbook,
      "<workbook",
      '<!DOCTYPE workbook [<!ENTITY x SYSTEM "file:///secret">]><workbook',
    );
    await expect(inspectXlsm(zipSync(entries))).rejects.toMatchObject({
      report: {
        issues: [expect.objectContaining({ code: "archive-invalid", locations: [workbook] })],
      },
    });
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
