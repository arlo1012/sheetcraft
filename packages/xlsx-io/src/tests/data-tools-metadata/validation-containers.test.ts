import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { describe, expect, test } from "vitest";
import { decodeXlsx, encodeXlsx } from "../../index.js";
import { readExternalFixture } from "../external-fixtures.js";

const path = "xl/worksheets/sheet1.xml";
const validationUri = "{CCE6A557-97BC-4B89-ADB6-D9C93CAAB3DF}";
const x14 = "http://schemas.microsoft.com/office/spreadsheetml/2009/9/main";
const xm = "http://schemas.microsoft.com/office/excel/2006/main";
const revision = "http://schemas.microsoft.com/office/spreadsheetml/2014/revision";
const sourceFormula = "'Second'!$A$1:$A$2";
const list =
  '<dataValidation type="list" sqref="A1"><formula1>"yes,no"</formula1></dataValidation>';
const standard = (rules: string) => "<dataValidations>" + rules + "</dataValidations>";
const extension = (rules: string, { uri = validationUri, container = "dv:dataValidations" } = {}) =>
  '<extLst><ext uri="' +
  uri +
  '" xmlns:dv="' +
  x14 +
  '" xmlns:ref="' +
  xm +
  '">' +
  "<" +
  container +
  ">" +
  rules +
  "</" +
  container +
  "></ext></extLst>";

function extendedRule(
  options: { range?: string; formula?: string; type?: string; extra?: string } = {},
): string {
  const { range = "B2:B3", formula = sourceFormula, type = "list", extra = "" } = options;
  return (
    '<dv:dataValidation type="' +
    type +
    '" ' +
    extra +
    ">" +
    "<dv:formula1><ref:f>" +
    formula +
    "</ref:f></dv:formula1>" +
    "<ref:sqref>" +
    range +
    "</ref:sqref></dv:dataValidation>"
  );
}

async function workbookWith(children: string) {
  const entries = unzipSync(await readExternalFixture("codec-active-tab"));
  const extensionStart = children.indexOf("<extLst>");
  const standardRules = extensionStart < 0 ? children : children.slice(0, extensionStart);
  const extensions = extensionStart < 0 ? "" : children.slice(extensionStart);
  const xml = strFromU8(entries[path]!);
  entries[path] = strToU8(
    xml
      .replace("<pageMargins", () => standardRules + "<pageMargins")
      .replace("</worksheet>", () => extensions + "</worksheet>"),
  );
  return decodeXlsx(zipSync(entries));
}

function validations({ workbook }: Awaited<ReturnType<typeof decodeXlsx>>) {
  return [...workbook.sheets.values()].find(({ name }) => name === "Data")!.dataValidations ?? [];
}

function validationWarnings({ report }: Awaited<ReturnType<typeof decodeXlsx>>) {
  return report.issues
    .filter(({ code }) => code === "feature-omitted")
    .flatMap(({ locations }) => locations)
    .filter((location) => location.endsWith(".dataValidations"));
}

describe("XLSX data validation containers", () => {
  test.each([
    ["no rules", "", []],
    ["standard only", standard(list), [{ list: ["yes", "no"] }]],
    ["extended only", extension(extendedRule()), [{ formula1: sourceFormula }]],
    [
      "both containers",
      standard(list) + extension(extendedRule()),
      [{ list: ["yes", "no"] }, { formula1: sourceFormula }],
    ],
  ] as const)("imports %s without a validation warning", async (_name, children, expected) => {
    const decoded = await workbookWith(children);
    expect(validations(decoded)).toEqual(expected.map((rule) => expect.objectContaining(rule)));
    expect(validationWarnings(decoded)).toEqual([]);
  });

  test("uses namespace URIs and retains discontiguous target addresses and list settings", async () => {
    const decoded = await workbookWith(
      extension(
        extendedRule({
          range: "$B$2:$B$3 XFD1048576",
          formula: "&apos;Second&apos;!$A$1:$A$2",
          extra:
            'xmlns:rev="' +
            revision +
            '" rev:uid="{383BDB34-DB4C-44A2-AB52-E74F76DD835A}" ' +
            'allowBlank="1" showDropDown="0" showInputMessage="1" promptTitle="Select" prompt="A &amp; B" ' +
            'showErrorMessage="1" errorStyle="warning" errorTitle="Check" error="Try again"',
        }),
      ),
    );
    const settings = {
      type: "list",
      formula1: sourceFormula,
      allowBlank: true,
      showDropdown: true,
      showInput: true,
      promptTitle: "Select",
      prompt: "A & B",
      showError: true,
      errorStyle: "warning",
      errorTitle: "Check",
      error: "Try again",
    };
    expect(validations(decoded)).toEqual([
      expect.objectContaining({
        ...settings,
        range: { start: { row: 1, column: 1 }, end: { row: 2, column: 1 } },
      }),
      expect.objectContaining({
        ...settings,
        range: {
          start: { row: 1_048_575, column: 16_383 },
          end: { row: 1_048_575, column: 16_383 },
        },
      }),
    ]);
    expect(validationWarnings(decoded)).toEqual([]);
  });

  test.each([
    ["unsupported type", extendedRule({ range: "C1", type: "whole" })],
    ["non-reference formula", extendedRule({ range: "C1", formula: 'INDIRECT("Second!A1")' })],
    ["missing target", extendedRule({ range: " " })],
    ["out-of-bounds targets", extendedRule({ range: "XFE1 A1048577" })],
    ["misbound formula", extendedRule().replace("<ref:f>", '<ref:f xmlns:ref="urn:other">')],
  ])("reports %s once and retains ordinary validations", async (_name, rule) => {
    const decoded = await workbookWith(standard(list) + extension(rule));
    expect(validations(decoded)).toEqual([expect.objectContaining({ list: ["yes", "no"] })]);
    expect(validationWarnings(decoded)).toEqual(["Data.dataValidations"]);
  });

  test("reports discarded validation extension attributes and ignores unrelated extensions", async () => {
    const decoded = await workbookWith(extension(extendedRule({ extra: 'futureSetting="1"' })));
    expect(validations(decoded)).toEqual([expect.objectContaining({ formula1: sourceFormula })]);
    expect(validationWarnings(decoded)).toEqual(["Data.dataValidations"]);

    const unrelated = await workbookWith(
      '<extLst><ext uri="urn:other" xmlns:other="urn:other"><other:dataValidations/></ext></extLst>',
    );
    expect(validations(unrelated)).toEqual([]);
    expect(validationWarnings(unrelated)).toEqual([]);
  });

  test("reports an unsupported validation extension shape", async () => {
    const decoded = await workbookWith(extension("", { container: "dv:other" }));
    expect(validations(decoded)).toEqual([]);
    expect(validationWarnings(decoded)).toEqual(["Data.dataValidations"]);
  });

  test("imports an extended inline list and reports omitted container settings", async () => {
    const xml = extension(extendedRule({ formula: "&quot;yes,no&quot;" })).replace(
      "<dv:dataValidations>",
      '<dv:dataValidations disablePrompts="1">',
    );
    const decoded = await workbookWith(xml);
    expect(validations(decoded)).toEqual([expect.objectContaining({ list: ["yes", "no"] })]);
    expect(validationWarnings(decoded)).toEqual(["Data.dataValidations"]);
    const roundTrip = await decodeXlsx((await encodeXlsx(decoded.workbook)).bytes);
    expect(validations(roundTrip)).toEqual(validations(decoded));
    expect(validationWarnings(roundTrip)).toEqual([]);
  });

  test("deduplicates an equivalent standard fallback and warns on a conflicting rule", async () => {
    const standardReference = (formula: string) =>
      standard(
        '<dataValidation type="list" sqref="B2:B3"><formula1>' +
          formula +
          "</formula1></dataValidation>",
      );
    const equivalentSource = "SECOND!$A$1:$A$2";
    const equivalent = await workbookWith(
      standardReference(equivalentSource) + extension(extendedRule()),
    );
    expect(validations(equivalent)).toEqual([
      expect.objectContaining({ formula1: equivalentSource }),
    ]);
    expect(validationWarnings(equivalent)).toEqual([]);

    const conflict = await workbookWith(standardReference("A1:A2") + extension(extendedRule()));
    expect(validations(conflict)).toEqual([expect.objectContaining({ formula1: "A1:A2" })]);
    expect(validationWarnings(conflict)).toEqual(["Data.dataValidations"]);
  });

  test("warns when divergent rules share only part of their ranges and keeps both ranges", async () => {
    const overlap = list.replace('sqref="A1"', 'sqref="B1:B2"');
    const decoded = await workbookWith(
      standard(overlap) + extension(extendedRule({ range: "B2:B3" })),
    );
    expect(validations(decoded)).toEqual([
      expect.objectContaining({
        list: ["yes", "no"],
        range: {
          start: { row: 0, column: 1 },
          end: { row: 1, column: 1 },
        },
      }),
      expect.objectContaining({
        formula1: sourceFormula,
        range: {
          start: { row: 1, column: 1 },
          end: { row: 2, column: 1 },
        },
      }),
    ]);
    expect(validationWarnings(decoded)).toEqual(["Data.dataValidations"]);
  });

  test("writes direct cross-sheet rules only in x14 and preserves standard and named formulas", async () => {
    const nativeCrossSheet =
      '<dataValidation type="list" sqref="C1"><formula1>' +
      sourceFormula +
      "</formula1></dataValidation>";
    const sameSheet =
      '<dataValidation type="list" sqref="D1"><formula1>Data!$E$1</formula1></dataValidation>';
    const namedList =
      '<dataValidation type="list" sqref="E1"><formula1>Choices</formula1></dataValidation>';
    const decoded = await workbookWith(standard(list + nativeCrossSheet + sameSheet + namedList));
    const encoded = await encodeXlsx(decoded.workbook);
    const xml = strFromU8(unzipSync(encoded.bytes)[path]!);

    expect(xml).toMatch(/<dataValidations count="3">.*<\/dataValidations>/s);
    expect(xml).toContain("<formula1>Data!$E$1</formula1>");
    expect(xml).toContain("<formula1>Choices</formula1>");
    expect(xml).toContain('<ext uri="' + validationUri + '" xmlns:x14="' + x14 + '">');
    expect(xml).toContain('<x14:dataValidations xmlns:xm="' + xm + '" count="1">');
    expect(xml).toContain("<x14:formula1><xm:f>&apos;Second&apos;!$A$1:$A$2</xm:f></x14:formula1>");
    expect(xml).toMatch(/<xm:sqref>C1(?::C1)?<\/xm:sqref>/);
    expect(xml.match(/<extLst>/g)).toHaveLength(1);

    const roundTrip = await decodeXlsx(encoded.bytes);
    const withoutIds = (result: typeof decoded) =>
      validations(result)
        .map(({ id: _id, ...rule }) => rule)
        .sort((left, right) => left.range.start.column - right.range.start.column);
    expect(withoutIds(roundTrip)).toEqual(withoutIds(decoded));
    expect(validationWarnings(roundTrip)).toEqual([]);
  });
});
