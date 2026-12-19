import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import {
  createWorkbook,
  getActiveSheet,
  createWorkbookEvaluator,
  setCellValue,
} from "@sheetcraft/core/workbook";
import { createConditionalFormatVisualResolver } from "@sheetcraft/core/conditional-formatting";
import type {
  ConditionalFormatIconSet,
  ConditionalFormatThreshold,
} from "@sheetcraft/core/conditional-formatting";
import { describe, expect, test } from "vitest";
import { decodeXlsx, encodeXlsx } from "../index.js";
import {
  readXlsxConditionalFormats,
  writeXlsxConditionalFormats,
} from "../conditional-formatting.js";
import { CompatibilityReportBuilder } from "../report.js";

const range = { start: { row: 0, column: 0 }, end: { row: 4, column: 0 } };

function thresholds(count: number): ConditionalFormatThreshold[] {
  return Array.from({ length: count }, (_, index) => ({
    kind: "percent" as const,
    value: Math.round((index / (count - 1)) * 100),
  }));
}

function iconRule(id: string, iconSet: ConditionalFormatIconSet, reverse = false) {
  return {
    id,
    ranges: [range],
    anchor: range.start,
    condition: {
      kind: "iconSet" as const,
      iconSet,
      thresholds: thresholds(iconSet.startsWith("five") ? 5 : 3),
      ...(reverse ? { reverse: true } : {}),
      showValue: false,
    },
    style: {},
  };
}

describe("XLSX x14 visual conditional formatting", () => {
  test("imports an Excel-style linked data-bar extension that inherits base fields", () => {
    const report = new CompatibilityReportBuilder();
    const xml = `<worksheet><conditionalFormatting sqref="A1:A3"><cfRule type="dataBar" priority="1"><dataBar showValue="0"><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar><extLst><ext uri="{B025F937-C7B1-47D3-B67F-A62EFF666E3E}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:id>{D0A6F76B-7C0B-4E89-A7A3-0DB2B85E7A1E}</x14:id></ext></extLst></cfRule></conditionalFormatting><extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:conditionalFormattings><x14:conditionalFormatting xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:cfRule type="dataBar" id="{D0A6F76B-7C0B-4E89-A7A3-0DB2B85E7A1E}"><x14:dataBar border="1" gradient="0" negativeBarColorSameAsPositive="1" axisPosition="none"><x14:borderColor rgb="FF2F5597"/></x14:dataBar></x14:cfRule><xm:sqref>A1:A3</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst></worksheet>`;
    expect(readXlsxConditionalFormats(xml, undefined, 0, report).rules).toMatchObject([
      {
        condition: {
          kind: "dataBar",
          minimum: { kind: "min" },
          maximum: { kind: "max" },
          color: "#638EC6",
          borderColor: "#2F5597",
          gradient: false,
          showValue: false,
          axisPosition: "none",
        },
      },
    ]);
    expect(report.build().issues).toEqual([]);
  });

  test("roundtrips the complete Office 2010 data-bar appearance through its linked base rule", async () => {
    const workbook = createWorkbook({ id: "x14-data-bar", sheetId: "sheet" });
    getActiveSheet(workbook).conditionalFormats = [
      {
        id: "bar",
        ranges: [range],
        anchor: range.start,
        condition: {
          kind: "dataBar",
          minimum: { kind: "autoMin" },
          maximum: { kind: "autoMax" },
          color: "#638EC6",
          borderColor: "#2F5597",
          negativeColor: "#F8696B",
          negativeBorderColor: "#C00000",
          gradient: false,
          showValue: false,
          direction: "rightToLeft",
          axisPosition: "middle",
          axisColor: "#101010",
        },
        style: {},
      },
    ];
    const encoded = await encodeXlsx(workbook);
    const xml = strFromU8(unzipSync(encoded.bytes)["xl/worksheets/sheet1.xml"]!);
    const id = /<x14:id>(\{[^<]+\})<\/x14:id>/.exec(xml)?.[1];
    expect(id).toBeTruthy();
    expect(xml).toContain(`<x14:cfRule type="dataBar" id="${id}">`);
    expect(xml).toContain('<x14:cfvo type="autoMin"/>');
    expect(xml).toContain('<x14:cfvo type="autoMax"/>');
    expect(xml).toContain('border="1"');
    expect(xml).toContain('direction="rightToLeft"');
    expect(xml).toContain('axisPosition="middle"');
    expect(xml).toContain('<x14:negativeBorderColor rgb="FFC00000"/>');
    const restored = getActiveSheet((await decodeXlsx(encoded.bytes)).workbook).conditionalFormats;
    expect(restored).toHaveLength(1);
    expect(restored?.[0]).toMatchObject({
      condition: {
        kind: "dataBar",
        minimum: { kind: "autoMin" },
        maximum: { kind: "autoMax" },
        color: "#638EC6",
        borderColor: "#2F5597",
        negativeColor: "#F8696B",
        negativeBorderColor: "#C00000",
        gradient: false,
        showValue: false,
        direction: "rightToLeft",
        axisPosition: "middle",
        axisColor: "#101010",
      },
    });
  });

  test.each(["threeStars", "threeTriangles"] as const)(
    "keeps %s visible over a lower-priority ratings rule after export",
    async (iconSet) => {
      const workbook = createWorkbook({ id: "overlapping-icons", sheetId: "sheet" });
      const sheet = getActiveSheet(workbook);
      for (let row = 0; row < 5; row++) setCellValue(sheet, { row, column: 0 }, row + 1);
      sheet.conditionalFormats = [iconRule("top", iconSet), iconRule("underneath", "fiveRatings")];
      const restored = (await decodeXlsx((await encodeXlsx(workbook)).bytes)).workbook;
      const importedSheet = getActiveSheet(restored);
      const resolve = createConditionalFormatVisualResolver(
        importedSheet,
        createWorkbookEvaluator(restored, importedSheet.id),
      );
      expect(
        Array.from({ length: 5 }, (_, row) => {
          const icon = resolve({ row, column: 0 })?.iconSet;
          return icon && !icon.hidden ? icon.iconSet : undefined;
        }),
      ).toEqual(Array(5).fill(iconSet));
    },
  );

  test.each([
    "<extLst/>",
    '<extLst><ext uri="unrelated"><other:metadata xmlns:other="urn:other"/></ext></extLst>',
  ])("preserves one worksheet extension container: %s", (existing) => {
    const entries = {
      "xl/styles.xml": strToU8('<styleSheet><dxfs count="0"/><tableStyles/></styleSheet>'),
      "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData/>${existing}</worksheet>`),
    };
    writeXlsxConditionalFormats(entries, [[iconRule("stars", "threeStars")]]);
    const xml = strFromU8(entries["xl/worksheets/sheet1.xml"]);
    expect(xml.match(/<extLst\b/g)).toHaveLength(1);
    expect(xml).toContain("<x14:conditionalFormattings>");
    if (existing.includes("unrelated"))
      expect(xml).toContain('<ext uri="unrelated"><other:metadata xmlns:other="urn:other"/></ext>');
  });

  test("encodes min/max as valid percentage thresholds and preserves stopping semantics", async () => {
    const workbook = createWorkbook({ id: "icon-min-max", sheetId: "sheet" });
    const rule = { ...iconRule("stars", "threeStars"), stopIfTrue: true };
    rule.condition.thresholds = [
      { kind: "min" },
      { kind: "percentile", value: 50 },
      { kind: "max" },
    ];
    getActiveSheet(workbook).conditionalFormats = [rule];
    const encoded = await encodeXlsx(workbook);
    const xml = strFromU8(unzipSync(encoded.bytes)["xl/worksheets/sheet1.xml"]!);
    expect(xml).not.toMatch(/<x14:cfvo type="(?:min|max)"/);
    expect(
      getActiveSheet((await decodeXlsx(encoded.bytes)).workbook).conditionalFormats?.[0],
    ).toMatchObject({
      stopIfTrue: true,
      condition: {
        thresholds: [
          { kind: "percent", value: 0 },
          { kind: "percentile", value: 50 },
          { kind: "percent", value: 100 },
        ],
      },
    });
  });

  test("roundtrips x14 formula thresholds with absolute references", async () => {
    const workbook = createWorkbook({ id: "x14-formula-thresholds", sheetId: "sheet" });
    const rule = iconRule("stars", "threeStars");
    rule.ranges = [{ start: { row: 3, column: 0 }, end: { row: 7, column: 0 } }];
    rule.anchor = { row: 1, column: 0 };
    rule.condition.thresholds = [
      { kind: "formula", formula: "=$B$2+$C$1" },
      { kind: "formula", formula: "=$D$2" },
      { kind: "formula", formula: "=$E$1" },
    ];
    getActiveSheet(workbook).conditionalFormats = [rule];
    const encoded = await encodeXlsx(workbook);
    const xml = strFromU8(unzipSync(encoded.bytes)["xl/worksheets/sheet1.xml"]!);
    expect(xml).toContain('<x14:cfvo type="formula"><xm:f>$B$2+$C$1</xm:f></x14:cfvo>');
    expect(xml).toContain('<x14:cfvo type="formula"><xm:f>$D$2</xm:f></x14:cfvo>');
    expect(
      getActiveSheet((await decodeXlsx(encoded.bytes)).workbook).conditionalFormats?.[0],
    ).toMatchObject({
      condition: {
        thresholds: [
          { kind: "formula", formula: "=$B$2+$C$1" },
          { kind: "formula", formula: "=$D$2" },
          { kind: "formula", formula: "=$E$1" },
        ],
      },
    });
  });

  test("writes custom icons in display order, including strict thresholds and hidden levels", async () => {
    const workbook = createWorkbook({ id: "custom-icons", sheetId: "sheet" });
    getActiveSheet(workbook).conditionalFormats = [
      {
        ...iconRule("custom", "threeArrows", true),
        condition: {
          kind: "iconSet",
          iconSet: "threeArrows",
          thresholds: [
            { kind: "percent", value: 0, inclusive: false },
            { kind: "percent", value: 33 },
            { kind: "percent", value: 67 },
          ],
          icons: [
            { iconSet: "threeTrafficLights", iconIndex: 0 },
            null,
            { iconSet: "fiveQuarters", iconIndex: 4 },
          ],
          reverse: true,
          showValue: false,
        },
      },
    ];

    const encoded = await encodeXlsx(workbook);
    const xml = strFromU8(unzipSync(encoded.bytes)["xl/worksheets/sheet1.xml"]!);
    const id = /<x14:id>(\{[^<]+\})<\/x14:id>/.exec(xml)?.[1];
    expect(id).toBeTruthy();
    expect(xml).toContain(`<x14:cfRule type="iconSet" priority="1" id="${id}">`);
    expect(xml).toContain('<x14:iconSet iconSet="3Arrows" custom="1" showValue="0">');
    expect(xml).toContain('<x14:cfvo type="percent" gte="0"><xm:f>0</xm:f></x14:cfvo>');
    expect(xml).toContain(
      '<x14:cfIcon iconSet="5Quarters" iconId="4"/><x14:cfIcon iconSet="NoIcons" iconId="0"/><x14:cfIcon iconSet="3TrafficLights1" iconId="0"/>',
    );
    expect(xml).not.toContain('custom="1" reverse=');

    const restored = getActiveSheet((await decodeXlsx(encoded.bytes)).workbook).conditionalFormats;
    expect(restored).toHaveLength(1);
    expect(restored?.[0]?.condition).toMatchObject({
      kind: "iconSet",
      thresholds: [
        { kind: "percent", value: 0, inclusive: false },
        { kind: "percent", value: 33 },
        { kind: "percent", value: 67 },
      ],
      icons: [
        { iconSet: "fiveQuarters", iconIndex: 4 },
        null,
        { iconSet: "threeTrafficLights", iconIndex: 0 },
      ],
    });
    expect(restored?.[0]?.condition).not.toMatchObject({ reverse: true });
  });

  test("imports a linked Excel custom-icon rule without applying its ignored reverse attribute", () => {
    const report = new CompatibilityReportBuilder();
    const id = "{AA6A1E20-8D22-4EBE-8E0C-4D22D2B9E30A}";
    const xml = `<worksheet><conditionalFormatting sqref="A1:A3"><cfRule type="iconSet" priority="1"><iconSet iconSet="3Arrows"><cfvo type="percent" val="0" gte="false"/><cfvo type="percent" val="33"/><cfvo type="percent" val="67"/></iconSet><extLst><ext uri="{B025F937-C7B1-47D3-B67F-A62EFF666E3E}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:id>${id}</x14:id></ext></extLst></cfRule></conditionalFormatting><extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:conditionalFormattings><x14:conditionalFormatting xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:cfRule type="iconSet" priority="1" id="${id}"><x14:iconSet iconSet="3Arrows" custom="true" reverse="true"><x14:cfvo type="percent" gte="false"><xm:f>0</xm:f></x14:cfvo><x14:cfvo type="percent"><xm:f>33</xm:f></x14:cfvo><x14:cfvo type="percent"><xm:f>67</xm:f></x14:cfvo><x14:cfIcon iconSet="5Quarters" iconId="4"/><x14:cfIcon iconSet="NoIcons" iconId="0"/><x14:cfIcon iconSet="3TrafficLights1" iconId="2"/></x14:iconSet></x14:cfRule><xm:sqref>A1:A3</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst></worksheet>`;
    expect(readXlsxConditionalFormats(xml, undefined, 0, report).rules).toMatchObject([
      {
        condition: {
          kind: "iconSet",
          iconSet: "threeArrows",
          thresholds: [
            { kind: "percent", value: 0, inclusive: false },
            { kind: "percent", value: 33 },
            { kind: "percent", value: 67 },
          ],
          icons: [
            { iconSet: "fiveQuarters", iconIndex: 4 },
            null,
            { iconSet: "threeTrafficLights", iconIndex: 2 },
          ],
        },
      },
    ]);
    expect(report.build().issues).toEqual([]);
  });

  test("keeps a linked custom rule's base priority and omitted rule settings", () => {
    const report = new CompatibilityReportBuilder();
    const id = "{1881E5C0-A51F-4E56-BDEA-676157584B1D}";
    const xml = `<worksheet><conditionalFormatting sqref="A1:A3"><cfRule type="iconSet" priority="1" stopIfTrue="1"><iconSet iconSet="3Arrows" showValue="0"><cfvo type="percent" val="0"/><cfvo type="percent" val="33"/><cfvo type="percent" val="67"/></iconSet><extLst><ext uri="{B025F937-C7B1-47D3-B67F-A62EFF666E3E}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:id>${id}</x14:id></ext></extLst></cfRule></conditionalFormatting><conditionalFormatting sqref="B1:B3"><cfRule type="iconSet" priority="2"><iconSet iconSet="3Flags"><cfvo type="percent" val="0"/><cfvo type="percent" val="33"/><cfvo type="percent" val="67"/></iconSet></cfRule></conditionalFormatting><extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:conditionalFormattings><x14:conditionalFormatting xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:cfRule type="iconSet" id="${id}"><x14:iconSet iconSet="3Arrows" custom="1"><x14:cfvo type="percent"><xm:f>0</xm:f></x14:cfvo><x14:cfvo type="percent"><xm:f>33</xm:f></x14:cfvo><x14:cfvo type="percent"><xm:f>67</xm:f></x14:cfvo><x14:cfIcon iconSet="3TrafficLights1" iconId="0"/><x14:cfIcon iconSet="NoIcons" iconId="0"/><x14:cfIcon iconSet="5Quarters" iconId="4"/></x14:iconSet></x14:cfRule><xm:sqref>A1:A3</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst></worksheet>`;
    const rules = readXlsxConditionalFormats(xml, undefined, 0, report).rules;
    expect(rules.map((rule) => rule.ranges[0]!.start.column)).toEqual([0, 1]);
    expect(rules[0]).toMatchObject({
      stopIfTrue: true,
      condition: {
        kind: "iconSet",
        showValue: false,
        icons: [
          { iconSet: "threeTrafficLights", iconIndex: 0 },
          null,
          { iconSet: "fiveQuarters", iconIndex: 4 },
        ],
      },
    });
    expect(report.build().issues).toEqual([]);
  });

  test.each(['custom="1"', 'activePresent="1"'])(
    "reports unsupported x14 icon behavior instead of silently changing it: %s",
    (attributes) => {
      const report = new CompatibilityReportBuilder();
      const xml = `<worksheet><x14:conditionalFormatting><x14:cfRule type="iconSet" priority="1" ${attributes}><x14:iconSet iconSet="3Stars" ${attributes}><x14:cfvo type="percent"><xm:f>0</xm:f></x14:cfvo><x14:cfvo type="percent"><xm:f>50</xm:f></x14:cfvo><x14:cfvo type="percent"><xm:f>100</xm:f></x14:cfvo></x14:iconSet></x14:cfRule><xm:sqref>A1:A3</xm:sqref></x14:conditionalFormatting></worksheet>`;
      expect(readXlsxConditionalFormats(xml, undefined, 0, report).rules).toHaveLength(0);
      expect(report.build().issues).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: "feature-omitted" })]),
      );
    },
  );

  test.each([
    ["threeStars", "3Stars"],
    ["threeTriangles", "3Triangles"],
    ["fiveBoxes", "5Boxes"],
  ] as const)("exports and imports x14-only %s", async (iconSet, xlsxName) => {
    const workbook = createWorkbook({ id: `${iconSet}-x14`, sheetId: "sheet" });
    getActiveSheet(workbook).conditionalFormats = [iconRule(iconSet, iconSet, true)];

    const encoded = await encodeXlsx(workbook);
    const xml = strFromU8(unzipSync(encoded.bytes)["xl/worksheets/sheet1.xml"]!);
    expect(xml).toContain("x14:conditionalFormattings");
    expect(xml).toContain(`x14:iconSet iconSet="${xlsxName}" reverse="1" showValue="0"`);
    expect(xml).toContain("<xm:f>0</xm:f>");
    expect(encoded.report.issues).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "feature-omitted" })]),
    );

    expect(
      getActiveSheet((await decodeXlsx(encoded.bytes)).workbook).conditionalFormats?.[0],
    ).toMatchObject({
      condition: { kind: "iconSet", iconSet, reverse: true, showValue: false },
    });
  });

  test("keeps base and x14 icon rules in their shared priority order", async () => {
    const workbook = createWorkbook({ id: "mixed-icon-priority", sheetId: "sheet" });
    getActiveSheet(workbook).conditionalFormats = [
      iconRule("stars", "threeStars", true),
      iconRule("arrows", "threeArrows"),
      iconRule("triangles", "threeTriangles", true),
      // This mirrors the real overlap: the base ratings rule is lower priority.
      iconRule("ratings", "fiveRatings"),
    ];

    const encoded = await encodeXlsx(workbook);
    const xml = strFromU8(unzipSync(encoded.bytes)["xl/worksheets/sheet1.xml"]!);
    expect(
      [...xml.matchAll(/<(?:x14:)?cfRule type="iconSet" priority="(\d+)"/g)].map(
        (match) => match[1],
      ),
    ).toEqual(["2", "4", "1", "3"]);
    expect(
      getActiveSheet((await decodeXlsx(encoded.bytes)).workbook).conditionalFormats?.map(
        (rule) => rule.condition.kind === "iconSet" && rule.condition.iconSet,
      ),
    ).toEqual(["threeStars", "threeArrows", "threeTriangles", "fiveRatings"]);
  });

  test.each(["x14", "x14ac"])(
    "round-trips an external x14 icon rule using the %s prefix",
    async (prefix) => {
      const workbook = createWorkbook({ id: "external-x14", sheetId: "sheet" });
      const entries = unzipSync((await encodeXlsx(workbook)).bytes);
      entries["xl/worksheets/sheet1.xml"] = strToU8(
        strFromU8(entries["xl/worksheets/sheet1.xml"]!).replace(
          /<\/worksheet>/i,
          '<extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:conditionalFormattings><x14:conditionalFormatting xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:cfRule type="iconSet" priority="1" id="{00000000-0000-0000-0000-000000000001}"><x14:iconSet iconSet="3Triangles" reverse="true" showValue="false"><x14:cfvo type="percent"><xm:f>0</xm:f></x14:cfvo><x14:cfvo type="percent"><xm:f>33</xm:f></x14:cfvo><x14:cfvo type="percent"><xm:f>67</xm:f></x14:cfvo></x14:iconSet></x14:cfRule><xm:sqref>A1:A3</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst></worksheet>'
            .replaceAll("x14:", `${prefix}:`)
            .replace("xmlns:x14=", `xmlns:${prefix}=`),
        ),
      );
      const imported = await decodeXlsx(zipSync(entries));
      const rules = getActiveSheet(imported.workbook).conditionalFormats;
      expect(rules).toHaveLength(1);
      expect(rules?.[0]).toMatchObject({
        condition: {
          kind: "iconSet",
          iconSet: "threeTriangles",
          reverse: true,
          showValue: false,
        },
      });
      expect(imported.report.issues).toEqual([]);
      const reloaded = await decodeXlsx((await encodeXlsx(imported.workbook)).bytes);
      expect(getActiveSheet(reloaded.workbook).conditionalFormats).toEqual(rules);
      expect(reloaded.report.issues).toEqual([]);
    },
  );

  test("imports cross-sheet x14 colorScale rules with xm:f thresholds and theme/indexed colors", () => {
    const report = new CompatibilityReportBuilder();
    const themeXml =
      '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="Custom"><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt2><a:srgbClr val="EEECE1"/></a:lt2><a:dk2><a:srgbClr val="1F497D"/></a:dk2><a:accent1><a:srgbClr val="FF0000"/></a:accent1><a:accent2><a:srgbClr val="00FF00"/></a:accent2><a:accent3><a:srgbClr val="0000FF"/></a:accent3><a:accent4><a:srgbClr val="8064A2"/></a:accent4><a:accent5><a:srgbClr val="4BACC6"/></a:accent5><a:accent6><a:srgbClr val="F79646"/></a:accent6><a:hlink><a:srgbClr val="0000FF"/></a:hlink><a:folHlink><a:srgbClr val="800080"/></a:folHlink></a:clrScheme></a:themeElements></a:theme>';
    const xml =
      '<worksheet><extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:conditionalFormattings><x14:conditionalFormatting xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:cfRule type="colorScale" priority="1" stopIfTrue="1"><x14:colorScale><x14:cfvo type="min"/><x14:cfvo type="formula"><xm:f>Sheet2!$A$1</xm:f></x14:cfvo><x14:cfvo type="max"/><x14:color theme="4" tint="0.5"/><x14:color indexed="25"/><x14:color rgb="FF63BE7B"/></x14:colorScale></x14:cfRule><xm:sqref>A1:A5</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst></worksheet>';
    expect(readXlsxConditionalFormats(xml, undefined, 0, report, themeXml).rules).toMatchObject([
      {
        stopIfTrue: true,
        condition: {
          kind: "colorScale",
          stops: [
            { threshold: { kind: "min" }, color: "#FF8080" },
            { threshold: { kind: "formula", formula: "=Sheet2!$A$1" }, color: "#993366" },
            { threshold: { kind: "max" }, color: "#63BE7B" },
          ],
        },
        style: {},
      },
    ]);
    expect(report.build().issues).toEqual([]);
  });

  test("imports non-visual x14 rules with xm:f formulas and inline x14:dxf styles across rule types", () => {
    const report = new CompatibilityReportBuilder();
    const xml = `<worksheet>
      <conditionalFormatting sqref="Z1"><cfRule type="expression" priority="5" stopIfTrue="1"><formula>TRUE</formula></cfRule></conditionalFormatting>
      <extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:conditionalFormattings>
        <x14:conditionalFormatting xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">
          <x14:cfRule type="expression" priority="1" stopIfTrue="1"><xm:f>A1&gt;Sheet2!$A$1</xm:f><x14:dxf><fill><patternFill patternType="solid"><bgColor rgb="FFFEE2E2"/></patternFill></fill></x14:dxf></x14:cfRule>
          <x14:cfRule type="cellIs" operator="between" priority="2"><xm:f>Sheet2!$A$1</xm:f><xm:f>Sheet2!$B$1</xm:f><x14:dxf><font><b/><color indexed="10"/></font></x14:dxf></x14:cfRule>
          <x14:cfRule type="containsText" operator="containsText" text="ok" priority="3"><xm:f>NOT(ISERROR(SEARCH("ok",A1)))</xm:f><x14:dxf><font><i/></font></x14:dxf></x14:cfRule>
          <x14:cfRule type="notContainsText" operator="notContainsText" text="err" priority="4"><xm:f>ISERROR(SEARCH("err",A1))</xm:f><x14:dxf><font><strike/></font></x14:dxf></x14:cfRule>
          <x14:cfRule type="beginsWith" operator="beginsWith" text="pre" priority="6"><xm:f>LEFT(A1,3)="pre"</xm:f><x14:dxf><font><u/></font></x14:dxf></x14:cfRule>
          <x14:cfRule type="endsWith" operator="endsWith" text="suf" priority="7"><xm:f>RIGHT(A1,3)="suf"</xm:f><x14:dxf><font><b/></font></x14:dxf></x14:cfRule>
          <x14:cfRule type="containsBlanks" priority="8"><xm:f>LEN(TRIM(A1))=0</xm:f><x14:dxf><font><b/></font></x14:dxf></x14:cfRule>
          <x14:cfRule type="notContainsBlanks" priority="9"><xm:f>LEN(TRIM(A1))&gt;0</xm:f><x14:dxf><font><b/></font></x14:dxf></x14:cfRule>
          <x14:cfRule type="containsErrors" priority="10"><xm:f>ISERROR(A1)</xm:f><x14:dxf><font><b/></font></x14:dxf></x14:cfRule>
          <x14:cfRule type="notContainsErrors" priority="11"><xm:f>NOT(ISERROR(A1))</xm:f><x14:dxf><font><b/></font></x14:dxf></x14:cfRule>
          <x14:cfRule type="duplicateValues" priority="12"><x14:dxf><font><b/></font></x14:dxf></x14:cfRule>
          <x14:cfRule type="uniqueValues" priority="13"><x14:dxf><font><b/></font></x14:dxf></x14:cfRule>
          <x14:cfRule type="top10" rank="3" percent="1" bottom="1" priority="14"><x14:dxf><font><b/></font></x14:dxf></x14:cfRule>
          <x14:cfRule type="aboveAverage" aboveAverage="0" equalAverage="1" stdDev="1" priority="15"><x14:dxf><font><b/></font></x14:dxf></x14:cfRule>
          <x14:cfRule type="timePeriod" timePeriod="thisWeek" priority="16"><x14:dxf><font><b/></font></x14:dxf></x14:cfRule>
          <x14:cfRule type="expression" priority="17" stopIfTrue="1"><xm:f>FALSE</xm:f></x14:cfRule>
          <xm:sqref>A1:A10</xm:sqref>
        </x14:conditionalFormatting>
      </x14:conditionalFormattings></ext></extLst></worksheet>`;
    const result = readXlsxConditionalFormats(xml, undefined, 0, report);
    expect(report.build().issues).toEqual([]);
    expect(result.rules).toHaveLength(17);
    expect(result.rules.map((rule) => rule.condition)).toEqual([
      { kind: "formula", formula: "=A1>Sheet2!$A$1" },
      {
        kind: "cellValue",
        operator: "between",
        value: { formula: "=Sheet2!$A$1" },
        secondValue: { formula: "=Sheet2!$B$1" },
      },
      { kind: "text", operator: "contains", text: "ok" },
      { kind: "text", operator: "notContains", text: "err" },
      { kind: "formula", formula: "=TRUE" },
      { kind: "text", operator: "beginsWith", text: "pre" },
      { kind: "text", operator: "endsWith", text: "suf" },
      { kind: "blank", blank: true },
      { kind: "blank", blank: false },
      { kind: "error", error: true },
      { kind: "error", error: false },
      { kind: "duplicate", unique: false },
      { kind: "duplicate", unique: true },
      { kind: "rank", count: 3, percent: true, bottom: true },
      { kind: "average", above: false, equalAverage: true, stdDev: 1 },
      { kind: "date", period: "thisWeek" },
      { kind: "formula", formula: "=FALSE" },
    ]);
    expect(result.rules[0]).toMatchObject({ stopIfTrue: true, style: { fillColor: "#FEE2E2" } });
    expect(result.rules[1]).toMatchObject({ style: { bold: true, textColor: "#FF0000" } });
    expect(result.rules[16]).toMatchObject({ stopIfTrue: true, style: {} });
  });

  test("rejects activePresent=1 and styleless non-stop x14 rules", () => {
    const report = new CompatibilityReportBuilder();
    const xml = `<worksheet><x14:conditionalFormatting xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">
      <x14:cfRule type="expression" priority="1" activePresent="1"><xm:f>A1&gt;0</xm:f><x14:dxf><font><b/></font></x14:dxf></x14:cfRule>
      <x14:cfRule type="colorScale" priority="2" activePresent="1"><x14:colorScale><x14:cfvo type="min"/><x14:cfvo type="max"/><x14:color rgb="FF000000"/><x14:color rgb="FFFFFFFF"/></x14:colorScale></x14:cfRule>
      <x14:cfRule type="expression" priority="3"><xm:f>A1&gt;0</xm:f></x14:cfRule>
      <xm:sqref>A1:A3</xm:sqref>
    </x14:conditionalFormatting></worksheet>`;
    const result = readXlsxConditionalFormats(xml, undefined, 0, report);
    expect(result.rules).toHaveLength(0);
    expect(result.unsupported).toBe(true);
    expect(report.build().issues).toEqual([
      expect.objectContaining({ code: "feature-omitted", count: 3 }),
    ]);
  });
});
