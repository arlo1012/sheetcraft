import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import { createWorkbook, getActiveSheet } from "@sheetcraft/core/workbook";
import { describe, expect, test } from "vitest";
import { decodeXlsx, encodeXlsx } from "../index.js";

describe("XLSX conditional formatting", () => {
  test("writes a compatibility Dxf fill and accepts XlsxWriter-style background-only DXFs", async () => {
    const workbook = createWorkbook({ id: "dxf-fill", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    sheet.conditionalFormats = [
      {
        id: "pink-fill",
        ranges: [{ start: { row: 0, column: 0 }, end: { row: 0, column: 0 } }],
        anchor: { row: 0, column: 0 },
        condition: { kind: "cellValue", operator: "greaterThan", value: 0 },
        style: { fillColor: "#FDE2E1", textColor: "#9C0006" },
      },
    ];
    const encoded = await encodeXlsx(workbook);
    const entries = unzipSync(encoded.bytes);
    const styles = strFromU8(entries["xl/styles.xml"]!);
    // Keep the standard solid foreground and a matching background fallback.
    expect(styles).toContain(
      '<patternFill patternType="solid"><fgColor rgb="FFFDE2E1"/><bgColor rgb="FFFDE2E1"/></patternFill>',
    );

    const explicitSolid = unzipSync(encoded.bytes);
    explicitSolid["xl/styles.xml"] = strToU8(
      styles.replace('bgColor rgb="FFFDE2E1"', 'bgColor rgb="FF00FF00"'),
    );
    expect(
      getActiveSheet((await decodeXlsx(zipSync(explicitSolid))).workbook).conditionalFormats?.[0]
        ?.style.fillColor,
    ).toBe("#FDE2E1");

    entries["xl/styles.xml"] = strToU8(
      styles.replace(
        '<patternFill patternType="solid"><fgColor rgb="FFFDE2E1"/><bgColor rgb="FFFDE2E1"/></patternFill>',
        '<patternFill><bgColor rgb="FFFDE2E1"/></patternFill>',
      ),
    );
    const restored = getActiveSheet((await decodeXlsx(zipSync(entries))).workbook)
      .conditionalFormats?.[0];
    expect(restored?.style.fillColor).toBe("#FDE2E1");
  });

  test.each([
    ["threeSymbols", "3Symbols2"],
    ["threeSymbolsCircled", "3Symbols"],
  ] as const)("exports %s using the standard %s icon set", async (iconSet, xlsxName) => {
    const workbook = createWorkbook({ id: "symbol-export", sheetId: "sheet" });
    getActiveSheet(workbook).conditionalFormats = [
      {
        id: "symbols",
        ranges: [{ start: { row: 0, column: 0 }, end: { row: 2, column: 0 } }],
        anchor: { row: 0, column: 0 },
        condition: {
          kind: "iconSet",
          iconSet,
          thresholds: [
            { kind: "percent", value: 0 },
            { kind: "percent", value: 33 },
            { kind: "percent", value: 67 },
          ],
        },
        style: {},
      },
    ];
    const encoded = await encodeXlsx(workbook);
    const xml = strFromU8(unzipSync(encoded.bytes)["xl/worksheets/sheet1.xml"]!);
    expect(xml).toContain(`iconSet="${xlsxName}"`);
  });

  test.each([
    ["3Symbols", "threeSymbolsCircled"],
    ["3Symbols2", "threeSymbols"],
  ] as const)("imports the standard %s icon set as %s", async (xlsxName, iconSet) => {
    const workbook = createWorkbook({ id: "symbol-import", sheetId: "sheet" });
    const entries = unzipSync((await encodeXlsx(workbook)).bytes);
    entries["xl/worksheets/sheet1.xml"] = strToU8(
      strFromU8(entries["xl/worksheets/sheet1.xml"]!).replace(
        /<\/worksheet>/i,
        `<conditionalFormatting sqref="A1:A3"><cfRule type="iconSet" priority="1"><iconSet iconSet="${xlsxName}"><cfvo type="percent" val="0"/><cfvo type="percent" val="33"/><cfvo type="percent" val="67"/></iconSet></cfRule></conditionalFormatting></worksheet>`,
      ),
    );
    const rules = getActiveSheet((await decodeXlsx(zipSync(entries))).workbook).conditionalFormats;
    expect(rules).toHaveLength(1);
    expect(rules?.[0]?.condition).toMatchObject({ kind: "iconSet", iconSet });
  });

  test("roundtrips rank, average, date and visual conditional-formatting rules", async () => {
    const workbook = createWorkbook({
      id: "extended-conditional-format",
      sheetId: "sheet",
    });
    const sheet = getActiveSheet(workbook);
    const range = { start: { row: 1, column: 0 }, end: { row: 20, column: 0 } };
    sheet.conditionalFormats = [
      {
        id: "rank",
        ranges: [range],
        anchor: range.start,
        condition: { kind: "rank", count: 10, percent: true, bottom: true },
        style: { fillColor: "#FEE2E2" },
      },
      {
        id: "average",
        ranges: [range],
        anchor: range.start,
        condition: {
          kind: "average",
          above: false,
          equalAverage: true,
          stdDev: 2,
        },
        style: { fillColor: "#DBEAFE" },
      },
      {
        id: "today",
        ranges: [range],
        anchor: range.start,
        condition: { kind: "date", period: "today" },
        style: { fillColor: "#DCFCE7" },
      },
      {
        id: "bar",
        ranges: [range],
        anchor: range.start,
        condition: {
          kind: "dataBar",
          minimum: { kind: "min" },
          maximum: { kind: "percentile", value: 95 },
          color: "#638EC6",
          showValue: false,
        },
        style: {},
      },
      {
        id: "scale",
        ranges: [range],
        anchor: range.start,
        condition: {
          kind: "colorScale",
          stops: [
            { threshold: { kind: "min" }, color: "#F8696B" },
            { threshold: { kind: "percentile", value: 50 }, color: "#FFEB84" },
            { threshold: { kind: "max" }, color: "#63BE7B" },
          ],
        },
        style: {},
      },
      {
        id: "icons",
        ranges: [range],
        anchor: range.start,
        condition: {
          kind: "iconSet",
          iconSet: "threeArrows",
          thresholds: [
            { kind: "percent", value: 0 },
            { kind: "percent", value: 33 },
            { kind: "percent", value: 67 },
          ],
          reverse: true,
          showValue: false,
        },
        style: {},
      },
    ];
    const encoded = await encodeXlsx(workbook);
    const xml = strFromU8(unzipSync(encoded.bytes)["xl/worksheets/sheet1.xml"]!);
    expect(xml).toContain('type="top10"');
    expect(xml).toContain('aboveAverage="0"');
    expect(xml).toContain('timePeriod="today"');
    expect(xml).toContain('<dataBar showValue="0">');
    expect(xml).toContain("<colorScale>");
    expect(xml).toContain('iconSet="3Arrows" reverse="1" showValue="0"');
    const rules = getActiveSheet((await decodeXlsx(encoded.bytes)).workbook).conditionalFormats;
    expect(rules?.map((rule) => rule.condition)).toEqual([
      { kind: "rank", count: 10, percent: true, bottom: true },
      { kind: "average", above: false, equalAverage: true, stdDev: 2 },
      { kind: "date", period: "today" },
      {
        kind: "dataBar",
        minimum: { kind: "min" },
        maximum: { kind: "percentile", value: 95 },
        color: "#638EC6",
        showValue: false,
      },
      {
        kind: "colorScale",
        stops: [
          { threshold: { kind: "min" }, color: "#F8696B" },
          { threshold: { kind: "percentile", value: 50 }, color: "#FFEB84" },
          { threshold: { kind: "max" }, color: "#63BE7B" },
        ],
      },
      {
        kind: "iconSet",
        iconSet: "threeArrows",
        thresholds: [
          { kind: "percent", value: 0 },
          { kind: "percent", value: 33 },
          { kind: "percent", value: 67 },
        ],
        reverse: true,
        showValue: false,
      },
    ]);
  });

  test("reports non-Core visual threshold and data-bar extension semantics", async () => {
    const workbook = createWorkbook({
      id: "unsupported-visual-conditional-format",
      sheetId: "sheet",
    });
    const encoded = await encodeXlsx(workbook);
    const entries = unzipSync(encoded.bytes);
    entries["xl/worksheets/sheet1.xml"] = strToU8(
      strFromU8(entries["xl/worksheets/sheet1.xml"]!).replace(
        /<\/worksheet>/i,
        '<conditionalFormatting sqref="A1"><cfRule type="dataBar" priority="1"><dataBar minLength="10"><cfvo type="min" gte="0"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar></cfRule></conditionalFormatting></worksheet>',
      ),
    );
    const decoded = await decodeXlsx(zipSync(entries));
    expect(getActiveSheet(decoded.workbook).conditionalFormats).toHaveLength(0);
    expect(decoded.report.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "feature-omitted" })]),
    );
  });

  test("encodes data-bar extensions without compatibility loss", async () => {
    const workbook = createWorkbook({
      id: "data-bar-extension",
      sheetId: "sheet",
    });
    const sheet = getActiveSheet(workbook);
    sheet.conditionalFormats = [
      {
        id: "bar",
        ranges: [{ start: { row: 0, column: 0 }, end: { row: 3, column: 0 } }],
        anchor: { row: 0, column: 0 },
        condition: {
          kind: "dataBar",
          minimum: { kind: "min" },
          maximum: { kind: "max" },
          color: "#638EC6",
          negativeColor: "#FF0000",
          gradient: false,
        },
        style: {},
      },
    ];
    const encoded = await encodeXlsx(workbook);
    expect(encoded.report.issues).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "feature-omitted" })]),
    );
    const xml = strFromU8(unzipSync(encoded.bytes)["xl/worksheets/sheet1.xml"]!);
    expect(xml).toContain("negativeFillColor");
    expect(xml).toContain('gradient="0"');
  });

  test("uses the standard 3TrafficLights1 default when an iconSet attribute is omitted", async () => {
    const workbook = createWorkbook({ id: "icon-default", sheetId: "sheet" });
    const encoded = await encodeXlsx(workbook);
    const entries = unzipSync(encoded.bytes);
    entries["xl/worksheets/sheet1.xml"] = strToU8(
      strFromU8(entries["xl/worksheets/sheet1.xml"]!).replace(
        /<\/worksheet>/i,
        '<conditionalFormatting sqref="A1:A3"><cfRule type="iconSet" priority="1"><iconSet><cfvo type="percent" val="0"/><cfvo type="percent" val="33"/><cfvo type="percent" val="67"/></iconSet></cfRule></conditionalFormatting></worksheet>',
      ),
    );
    const rule = getActiveSheet((await decodeXlsx(zipSync(entries))).workbook)
      .conditionalFormats?.[0];
    expect(rule?.condition).toMatchObject({
      kind: "iconSet",
      iconSet: "threeTrafficLights",
    });
  });

  test("escapes literal SEARCH wildcards for text conditions", async () => {
    const workbook = createWorkbook({ id: "literal-text", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    sheet.conditionalFormats = [
      {
        id: "literal-search",
        ranges: [{ start: { row: 0, column: 0 }, end: { row: 3, column: 0 } }],
        anchor: { row: 0, column: 0 },
        condition: { kind: "text", operator: "contains", text: "A*?~" },
        style: { fillColor: "#FEE2E2" },
      },
    ];
    const xml = strFromU8(
      unzipSync((await encodeXlsx(workbook)).bytes)["xl/worksheets/sheet1.xml"]!,
    );
    expect(xml).toContain("SEARCH(&quot;A~*~?~~&quot;,A1)");
  });

  test.each([
    [
      "contains",
      'IFERROR(AND(NOT(ISBLANK(A4)),NOT(ISERROR(A4)),OR(ISTEXT((C4)),ISNUMBER((C4))),NOT(ISERROR(SEARCH(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE((C4)&"","~","~~"),"*","~*"),"?","~?"),A4)))),FALSE)',
    ],
    [
      "notContains",
      'IFERROR(AND(NOT(ISBLANK(A4)),NOT(ISERROR(A4)),OR(ISTEXT((C4)),ISNUMBER((C4))),ISERROR(SEARCH(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE((C4)&"","~","~~"),"*","~*"),"?","~?"),A4))),FALSE)',
    ],
    [
      "beginsWith",
      'IFERROR(AND(NOT(ISBLANK(A4)),NOT(ISERROR(A4)),OR(ISTEXT((C4)),ISNUMBER((C4))),LEFT(A4,LEN((C4)&""))=(C4)&""),FALSE)',
    ],
    [
      "endsWith",
      'IFERROR(AND(NOT(ISBLANK(A4)),NOT(ISERROR(A4)),OR(ISTEXT((C4)),ISNUMBER((C4))),RIGHT(A4,LEN((C4)&""))=(C4)&""),FALSE)',
    ],
  ] as const)(
    "roundtrips dynamic text %s criteria as a canonical expression",
    async (operator, formula) => {
      const workbook = createWorkbook({ id: `dynamic-text-${operator}`, sheetId: "sheet" });
      const sheet = getActiveSheet(workbook);
      sheet.conditionalFormats = [
        {
          id: `dynamic-text-${operator}`,
          ranges: [{ start: { row: 3, column: 0 }, end: { row: 7, column: 0 } }],
          // The formula was created against A2 and must rebase to A4 for XLSX.
          anchor: { row: 1, column: 0 },
          condition: { kind: "text", operator, text: { formula: "=C2" } },
          style: { fillColor: "#FEE2E2" },
        },
      ];
      const encoded = await encodeXlsx(workbook);
      const xml = strFromU8(unzipSync(encoded.bytes)["xl/worksheets/sheet1.xml"]!);
      expect(xml).toContain('<cfRule type="expression"');
      expect(xml).toContain(
        `<formula>${formula.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}</formula>`,
      );

      expect(
        getActiveSheet((await decodeXlsx(encoded.bytes)).workbook).conditionalFormats,
      ).toMatchObject([
        {
          anchor: { row: 3, column: 0 },
          condition: { kind: "text", operator, text: { formula: "=C4" } },
        },
      ]);
    },
  );

  test("keeps anchor-mismatched canonical text expressions as formula conditions", async () => {
    const workbook = createWorkbook({ id: "mismatched-text-expression", sheetId: "sheet" });
    const entries = unzipSync((await encodeXlsx(workbook)).bytes);
    entries["xl/worksheets/sheet1.xml"] = strToU8(
      strFromU8(entries["xl/worksheets/sheet1.xml"]!).replace(
        /<\/worksheet>/i,
        '<conditionalFormatting sqref="A1"><cfRule type="expression" priority="1" stopIfTrue="1"><formula>IFERROR(AND(NOT(ISBLANK(A2)),NOT(ISERROR(A2)),OR(ISTEXT((C1)),ISNUMBER((C1))),NOT(ISERROR(SEARCH(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE((C1)&amp;&quot;&quot;,&quot;~&quot;,&quot;~~&quot;),&quot;*&quot;,&quot;~*&quot;),&quot;?&quot;,&quot;~?&quot;),A2)))),FALSE)</formula></cfRule></conditionalFormatting></worksheet>',
      ),
    );
    expect(
      getActiveSheet((await decodeXlsx(zipSync(entries))).workbook).conditionalFormats,
    ).toMatchObject([
      {
        condition: {
          kind: "formula",
          formula:
            '=IFERROR(AND(NOT(ISBLANK(A2)),NOT(ISERROR(A2)),OR(ISTEXT((C1)),ISNUMBER((C1))),NOT(ISERROR(SEARCH(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE((C1)&"","~","~~"),"*","~*"),"?","~?"),A2)))),FALSE)',
        },
      },
    ]);
  });

  test("rebases a formula when a partial clear leaves its original Core anchor behind", async () => {
    const workbook = createWorkbook({ id: "cleared-format", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    sheet.conditionalFormats = [
      {
        id: "remaining-bottom",
        ranges: [{ start: { row: 3, column: 0 }, end: { row: 9, column: 4 } }],
        // This is the original source anchor; the remaining sqref begins at A4.
        anchor: { row: 1, column: 0 },
        condition: { kind: "formula", formula: '=$D2="Overdue"' },
        style: { fillColor: "#FEE2E2" },
      },
    ];
    const encoded = await encodeXlsx(workbook);
    const xml = strFromU8(unzipSync(encoded.bytes)["xl/worksheets/sheet1.xml"]!);
    expect(xml).toContain("<formula>$D4=&quot;Overdue&quot;</formula>");
    const restored = getActiveSheet((await decodeXlsx(encoded.bytes)).workbook)
      .conditionalFormats?.[0];
    expect(restored).toMatchObject({
      anchor: { row: 3, column: 0 },
      condition: { kind: "formula", formula: '=$D4="Overdue"' },
    });
  });

  test("roundtrips formula comparison operands, numeric values and literal strings", async () => {
    const workbook = createWorkbook({ id: "comparison-operands", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    const range = { start: { row: 3, column: 0 }, end: { row: 8, column: 0 } };
    sheet.conditionalFormats = [
      {
        id: "references",
        ranges: [range],
        // A retained lower range must rebase formula operands to A4.
        anchor: { row: 1, column: 0 },
        condition: {
          kind: "cellValue",
          operator: "between",
          value: { formula: "=B2+$C$1" },
          secondValue: { formula: "=D2" },
        },
        style: { fillColor: "#DBEAFE" },
      },
      {
        id: "literal",
        ranges: [range],
        anchor: range.start,
        condition: { kind: "cellValue", operator: "equal", value: "Done" },
        style: { fillColor: "#DCFCE7" },
      },
      {
        id: "number",
        ranges: [range],
        anchor: range.start,
        condition: { kind: "cellValue", operator: "greaterThan", value: 42 },
        style: { fillColor: "#FEE2E2" },
      },
    ];

    const encoded = await encodeXlsx(workbook);
    const xml = strFromU8(unzipSync(encoded.bytes)["xl/worksheets/sheet1.xml"]!);
    expect(xml).toContain("<formula>B4+$C$1</formula><formula>D4</formula>");
    expect(xml).toContain("<formula>&quot;Done&quot;</formula>");
    expect(xml).toContain("<formula>42</formula>");
    expect(getActiveSheet((await decodeXlsx(encoded.bytes)).workbook).conditionalFormats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          condition: {
            kind: "cellValue",
            operator: "between",
            value: { formula: "=B4+$C$1" },
            secondValue: { formula: "=D4" },
          },
        }),
        expect.objectContaining({
          condition: { kind: "cellValue", operator: "equal", value: "Done" },
        }),
        expect.objectContaining({
          condition: { kind: "cellValue", operator: "greaterThan", value: 42 },
        }),
      ]),
    );
  });

  test("imports general cellIs formula operands from raw OOXML", async () => {
    const workbook = createWorkbook({ id: "raw-comparison-operand", sheetId: "sheet" });
    const entries = unzipSync((await encodeXlsx(workbook)).bytes);
    entries["xl/worksheets/sheet1.xml"] = strToU8(
      strFromU8(entries["xl/worksheets/sheet1.xml"]!).replace(
        /<\/worksheet>/i,
        '<conditionalFormatting sqref="A1"><cfRule type="cellIs" operator="greaterThan" priority="1" stopIfTrue="1"><formula>SUM($B$1:B1)</formula></cfRule></conditionalFormatting></worksheet>',
      ),
    );
    const condition = getActiveSheet((await decodeXlsx(zipSync(entries))).workbook)
      .conditionalFormats?.[0]?.condition;
    expect(condition).toEqual({
      kind: "cellValue",
      operator: "greaterThan",
      value: { formula: "=SUM($B$1:B1)" },
    });
  });

  test("imports and exports error conditional-formatting rules", async () => {
    const workbook = createWorkbook({ id: "error-conditional-format", sheetId: "sheet" });
    const entries = unzipSync((await encodeXlsx(workbook)).bytes);
    entries["xl/worksheets/sheet1.xml"] = strToU8(
      strFromU8(entries["xl/worksheets/sheet1.xml"]!).replace(
        /<\/worksheet>/i,
        '<conditionalFormatting sqref="A1:A3"><cfRule type="containsErrors" priority="1" stopIfTrue="1"><formula>ISERROR(A1)</formula></cfRule></conditionalFormatting><conditionalFormatting sqref="B2:B4"><cfRule type="notContainsErrors" priority="2" stopIfTrue="1"><formula>NOT(ISERROR(B2))</formula></cfRule></conditionalFormatting></worksheet>',
      ),
    );
    const decoded = await decodeXlsx(zipSync(entries));
    const rules = getActiveSheet(decoded.workbook).conditionalFormats;
    expect(rules).toMatchObject([
      { condition: { kind: "error", error: true } },
      { condition: { kind: "error", error: false } },
    ]);

    const exported = await encodeXlsx(decoded.workbook);
    const xml = strFromU8(unzipSync(exported.bytes)["xl/worksheets/sheet1.xml"]!);
    expect(xml).toContain('<cfRule type="containsErrors" priority="1"');
    expect(xml).toContain("<formula>ISERROR(A1)</formula>");
    expect(xml).toContain('<cfRule type="notContainsErrors" priority="2"');
    expect(xml).toContain("<formula>NOT(ISERROR(B2))</formula>");
    expect(
      getActiveSheet((await decodeXlsx(exported.bytes)).workbook).conditionalFormats,
    ).toMatchObject([
      { condition: { kind: "error", error: true } },
      { condition: { kind: "error", error: false } },
    ]);
  });

  test("roundtrips standard cfvo formula thresholds with absolute references", async () => {
    const workbook = createWorkbook({ id: "formula-thresholds", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    sheet.conditionalFormats = [
      {
        id: "formula-icon-thresholds",
        ranges: [{ start: { row: 3, column: 0 }, end: { row: 8, column: 0 } }],
        anchor: { row: 1, column: 0 },
        condition: {
          kind: "iconSet",
          iconSet: "threeArrows",
          thresholds: [
            { kind: "formula", formula: "=$B$2+$C$1" },
            { kind: "formula", formula: "=$D$2" },
            { kind: "formula", formula: "=$E$1" },
          ],
        },
        style: {},
      },
    ];
    const encoded = await encodeXlsx(workbook);
    const xml = strFromU8(unzipSync(encoded.bytes)["xl/worksheets/sheet1.xml"]!);
    expect(xml).toContain('type="formula" val="$B$2+$C$1"');
    expect(xml).toContain('type="formula" val="$D$2"');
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

  test("omits raw cfvo formula thresholds with relative references", async () => {
    const workbook = createWorkbook({ id: "relative-cfvo", sheetId: "sheet" });
    const entries = unzipSync((await encodeXlsx(workbook)).bytes);
    entries["xl/worksheets/sheet1.xml"] = strToU8(
      strFromU8(entries["xl/worksheets/sheet1.xml"]!).replace(
        /<\/worksheet>/i,
        '<conditionalFormatting sqref="A1:A3"><cfRule type="iconSet" priority="1"><iconSet iconSet="3Arrows"><cfvo type="formula" val="B1"/><cfvo type="formula" val="$C$1"/><cfvo type="formula" val="$D$1"/></iconSet></cfRule></conditionalFormatting></worksheet>',
      ),
    );
    const decoded = await decodeXlsx(zipSync(entries));
    expect(getActiveSheet(decoded.workbook).conditionalFormats).toHaveLength(0);
    expect(decoded.report.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "feature-omitted" })]),
    );
  });

  test("roundtrips ordered rules, their ranges, differential style and formula source", async () => {
    const workbook = createWorkbook({
      id: "conditional-formatting",
      sheetId: "sheet",
    });
    const sheet = getActiveSheet(workbook);
    sheet.conditionalFormats = [
      {
        id: "overdue",
        ranges: [{ start: { row: 1, column: 0 }, end: { row: 10, column: 4 } }],
        anchor: { row: 1, column: 0 },
        condition: { kind: "formula", formula: '=$D2="Overdue"' },
        style: { fillColor: "#FEE2E2", textColor: "#B91C1C", bold: true },
        stopIfTrue: true,
      },
      {
        id: "high-value",
        ranges: [{ start: { row: 1, column: 5 }, end: { row: 10, column: 5 } }],
        anchor: { row: 1, column: 5 },
        condition: { kind: "cellValue", operator: "greaterThan", value: 100 },
        style: { italic: true },
      },
      {
        id: "completed",
        ranges: [{ start: { row: 1, column: 6 }, end: { row: 10, column: 6 } }],
        anchor: { row: 1, column: 6 },
        condition: { kind: "cellValue", operator: "equal", value: "Done" },
        style: { textColor: "#166534" },
      },
    ];

    const encoded = await encodeXlsx(workbook);
    const entries = unzipSync(encoded.bytes);
    const sheetXml = strFromU8(entries["xl/worksheets/sheet1.xml"]!);
    const stylesXml = strFromU8(entries["xl/styles.xml"]!);
    expect(sheetXml).toContain('type="expression"');
    expect(sheetXml).toContain('stopIfTrue="1"');
    expect(sheetXml).toContain('priority="1"');
    expect(sheetXml).toContain('priority="2"');
    expect(sheetXml).toContain('priority="3"');
    expect(sheetXml).toContain("<formula>$D2=&quot;Overdue&quot;</formula>");
    expect(sheetXml).toContain("<formula>&quot;Done&quot;</formula>");
    expect(stylesXml).toContain('<dxfs count="3">');
    expect(stylesXml).toContain('rgb="FFFEE2E2"');

    const restored = await decodeXlsx(encoded.bytes);
    const rules = getActiveSheet(restored.workbook).conditionalFormats;
    expect(rules).toHaveLength(3);
    expect(rules?.[0]).toMatchObject({
      ranges: [{ start: { row: 1, column: 0 }, end: { row: 10, column: 4 } }],
      anchor: { row: 1, column: 0 },
      condition: { kind: "formula", formula: '=$D2="Overdue"' },
      style: { fillColor: "#FEE2E2", textColor: "#B91C1C", bold: true },
      stopIfTrue: true,
    });
    expect(rules?.[1]).toMatchObject({
      condition: { kind: "cellValue", operator: "greaterThan", value: 100 },
      style: { italic: true },
    });
    expect(rules?.[2]).toMatchObject({
      condition: { kind: "cellValue", operator: "equal", value: "Done" },
      style: { textColor: "#166534" },
    });
    expect(restored.report.issues).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "feature-omitted" })]),
    );
  });

  test("reports unsupported rule types and unsupported differential style fields", async () => {
    const workbook = createWorkbook({
      id: "unsupported-conditional-format",
      sheetId: "sheet",
    });
    const encoded = await encodeXlsx(workbook);
    const entries = unzipSync(encoded.bytes);
    const styles = strFromU8(entries["xl/styles.xml"]!).replace(
      /<dxfs\b[^>]*\/?\s*>/i,
      '<dxfs count="1"><dxf><border><left style="thin"/></border></dxf></dxfs>',
    );
    const sheet = strFromU8(entries["xl/worksheets/sheet1.xml"]!).replace(
      /<\/worksheet>/i,
      '<conditionalFormatting sqref="A1"><cfRule type="top10" dxfId="0" priority="1"/></conditionalFormatting><conditionalFormatting sqref="B1"><cfRule type="duplicateValues" dxfId="0" priority="2"/></conditionalFormatting></worksheet>',
    );
    entries["xl/styles.xml"] = strToU8(styles);
    entries["xl/worksheets/sheet1.xml"] = strToU8(sheet);
    const bytes = zipSync(entries);
    const decoded = await decodeXlsx(bytes);
    const rules = getActiveSheet(decoded.workbook).conditionalFormats;
    expect(rules).toHaveLength(0);
    expect(decoded.report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "feature-omitted" }),
        expect.objectContaining({ code: "style-omitted" }),
      ]),
    );
  });

  test("preserves a styleless stop-if-true rule", async () => {
    const workbook = createWorkbook({ id: "stop-rule", sheetId: "sheet" });
    getActiveSheet(workbook).conditionalFormats = [
      {
        id: "stop",
        ranges: [{ start: { row: 0, column: 0 }, end: { row: 0, column: 0 } }],
        anchor: { row: 0, column: 0 },
        condition: { kind: "formula", formula: "=TRUE" },
        style: {},
        stopIfTrue: true,
      },
    ];
    const decoded = await decodeXlsx((await encodeXlsx(workbook)).bytes);
    expect(getActiveSheet(decoded.workbook).conditionalFormats).toEqual([
      expect.objectContaining({
        condition: { kind: "formula", formula: "=TRUE" },
        style: {},
        stopIfTrue: true,
      }),
    ]);
  });

  test("resolves theme+tint and 64-entry indexed colors across CF DXFs and visual rules", async () => {
    const workbook = createWorkbook({ id: "cf-theme-indexed", sheetId: "sheet" });
    const entries = unzipSync((await encodeXlsx(workbook)).bytes);
    entries["xl/theme/theme1.xml"] = strToU8(
      '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="Custom"><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt2><a:srgbClr val="EEECE1"/></a:lt2><a:dk2><a:srgbClr val="1F497D"/></a:dk2><a:accent1><a:srgbClr val="FF0000"/></a:accent1><a:accent2><a:srgbClr val="00FF00"/></a:accent2><a:accent3><a:srgbClr val="0000FF"/></a:accent3><a:accent4><a:srgbClr val="8064A2"/></a:accent4><a:accent5><a:srgbClr val="4BACC6"/></a:accent5><a:accent6><a:srgbClr val="F79646"/></a:accent6><a:hlink><a:srgbClr val="112233"/></a:hlink><a:folHlink><a:srgbClr val="445566"/></a:folHlink></a:clrScheme></a:themeElements></a:theme>',
    );
    entries["xl/styles.xml"] = strToU8(
      strFromU8(entries["xl/styles.xml"]!).replace(
        /<dxfs\b[^>]*\/?\s*>/i,
        '<dxfs count="1"><dxf><font><color theme="4" tint="0.5"/></font><fill><patternFill patternType="solid"><fgColor indexed="63"/></patternFill></fill></dxf></dxfs>',
      ),
    );
    entries["xl/worksheets/sheet1.xml"] = strToU8(
      strFromU8(entries["xl/worksheets/sheet1.xml"]!).replace(
        /<\/worksheet>/i,
        '<conditionalFormatting sqref="A1:A3"><cfRule type="cellIs" operator="greaterThan" dxfId="0" priority="1"><formula>0</formula></cfRule><cfRule type="colorScale" priority="2"><colorScale><cfvo type="min"/><cfvo type="max"/><color theme="10" tint="0.5"/><color indexed="25"/></colorScale></cfRule><cfRule type="dataBar" priority="3"><dataBar><cfvo type="min"/><cfvo type="max"/><color theme="4" tint="-0.5"/></dataBar></cfRule></conditionalFormatting></worksheet>',
      ),
    );
    const decoded = await decodeXlsx(zipSync(entries));
    expect(decoded.report.issues).toEqual([]);
    expect(getActiveSheet(decoded.workbook).conditionalFormats).toMatchObject([
      {
        style: { textColor: "#FF8080", fillColor: "#333333" },
      },
      {
        condition: {
          kind: "colorScale",
          stops: [
            { threshold: { kind: "min" }, color: "#5990C8" },
            { threshold: { kind: "max" }, color: "#993366" },
          ],
        },
      },
      {
        condition: {
          kind: "dataBar",
          color: "#800000",
        },
      },
    ]);
  });

  test("prefixes _xlfn. and _xlfn._xlws. in CF formulas without double-prefixing", async () => {
    const workbook = createWorkbook({ id: "cf-future-functions", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    const range = { start: { row: 0, column: 0 }, end: { row: 3, column: 0 } };
    sheet.conditionalFormats = [
      {
        id: "expr",
        ranges: [range],
        anchor: range.start,
        condition: { kind: "formula", formula: '=CONCAT(A1,"!")="x!"' },
        style: { fillColor: "#FEE2E2" },
      },
      {
        id: "cell-is",
        ranges: [range],
        anchor: range.start,
        condition: {
          kind: "cellValue",
          operator: "greaterThan",
          value: { formula: "=XMATCH(A1,$B$1:$B$4)" },
        },
        style: { fillColor: "#DBEAFE" },
      },
      {
        id: "dynamic-text",
        ranges: [range],
        anchor: range.start,
        condition: {
          kind: "text",
          operator: "contains",
          text: { formula: '=TEXTJOIN(",",TRUE,$C$1:$C$2)' },
        },
        style: { fillColor: "#DCFCE7" },
      },
      {
        id: "scale-cfvo",
        ranges: [range],
        anchor: range.start,
        condition: {
          kind: "colorScale",
          stops: [
            { threshold: { kind: "formula", formula: "=XMATCH(1,$B$1:$B$4)" }, color: "#F8696B" },
            {
              threshold: { kind: "formula", formula: "=SUM(FILTER($C$1:$C$4,$D$1:$D$4>0))" },
              color: "#63BE7B",
            },
          ],
        },
        style: {},
      },
    ];
    const encoded = await encodeXlsx(workbook);
    const xml = strFromU8(unzipSync(encoded.bytes)["xl/worksheets/sheet1.xml"]!);
    expect(xml).toContain("<formula>_xlfn.CONCAT(A1,&quot;!&quot;)=&quot;x!&quot;</formula>");
    expect(xml).toContain("<formula>_xlfn.XMATCH(A1,$B$1:$B$4)</formula>");
    expect(xml).toContain("_xlfn.TEXTJOIN(&quot;,&quot;,TRUE,$C$1:$C$2)");
    expect(xml).toContain('type="formula" val="_xlfn.XMATCH(1,$B$1:$B$4)"');
    expect(xml).toContain('type="formula" val="SUM(_xlfn._xlws.FILTER($C$1:$C$4,$D$1:$D$4&gt;0))"');

    const decoded = await decodeXlsx(encoded.bytes);
    expect(getActiveSheet(decoded.workbook).conditionalFormats).toHaveLength(4);
    const reencodedXml = strFromU8(
      unzipSync((await encodeXlsx(decoded.workbook)).bytes)["xl/worksheets/sheet1.xml"]!,
    );
    expect(reencodedXml).not.toContain("_xlfn._xlfn.");
    expect(reencodedXml).not.toContain("_xlws._xlws.");
  });
});
