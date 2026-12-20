import { describe, expect, test } from "vitest";
import { formatCellContentForInput, parseCellContent } from "../../input.js";
import { calendarDateFormat, formatCellNumberValue } from "../../number-format.js";

const calendar = { calendarDateSystem: "1900" } as const;

describe("calendar date input", () => {
  test.each([
    ["[>=40000]yyyy-mm-dd;0.00", true, false, "25.00", "25"],
    ["[>=100]0.00;yyyy-mm-dd", false, true, "1900-01-25", "1900-01-25"],
  ] as const)(
    "selects the displayed numeric section for %s",
    (code, defaultDate, isDate, rendered, editable) => {
      const numberFormat = { kind: "custom", code } as const;
      const options = { ...calendar, numberFormat };
      const content = { kind: "literal", value: 25 } as const;
      expect(Boolean(calendarDateFormat(numberFormat))).toBe(defaultDate);
      expect(Boolean(calendarDateFormat(numberFormat, 25))).toBe(isDate);
      expect(formatCellNumberValue(25, numberFormat).text).toBe(rendered);
      expect(formatCellContentForInput(content, options)).toBe(editable);
      expect(parseCellContent("1900-01-25", options)).toEqual(
        isDate ? content : { kind: "literal", value: "1900-01-25" },
      );
      expect(parseCellContent("2026-12-20", options)).toEqual({
        kind: "literal",
        value: isDate ? "2026-12-20" : 46376,
      });
    },
  );
  test.each([
    ["2026-12-20", 46_376],
    ["2026/12/20 15:04", 46_376 + 54_240 / 86_400],
    ["2026-12-20 15:04:05", 46_376 + 54_245 / 86_400],
    ["2024-02-29", 45_351],
    ["2026-1-2", 46_024],
  ])("treats %s as a numeric value only in the calendar context", (input, value) => {
    expect(parseCellContent(input, calendar)).toEqual({ kind: "literal", value });
    expect(parseCellContent(input)).toEqual({ kind: "literal", value: input });
    expect(parseCellContent(input, { ...calendar, asText: true })).toEqual({
      kind: "literal",
      value: input,
    });
  });

  test.each([
    "2026-02-29",
    "2026-12/20",
    "0005-02-03",
    "2026-12-20T15:04:05",
    "2026-12-20 24:00",
    "2026-12-20 12:60",
    "2026-12-20 12:00:60",
    "2026-12-20\n",
    "1900-02-29",
    "9999-12-31 23:59:59.999999999999",
  ])("preserves unsupported or invalid date %s as text", (input) => {
    expect(parseCellContent(input, calendar)).toEqual({ kind: "literal", value: input });
  });

  test("uses workbook date system and escapes stored date-shaped text", () => {
    const context = { calendarDateSystem: "1904" } as const;
    const text = { kind: "literal", value: "1904/01/01" } as const;
    expect(formatCellContentForInput(text, context)).toBe("'1904/01/01");
    expect(parseCellContent("'1904/01/01", context)).toEqual(text);
    expect(parseCellContent("1904/01/01", context)).toEqual({ kind: "literal", value: 0 });
    expect(formatCellContentForInput({ kind: "literal", value: 0 }, context)).toBe("1904-01-01");
    expect(parseCellContent("=DATE(2026,12,20)", context)).toEqual({
      kind: "formula",
      formula: { source: "=DATE(2026,12,20)" },
    });
  });

  test.each([
    [46_376, "2026-12-20"],
    [46_376.6277777778, "2026-12-20 15:04"],
    [46_376.6278356481, "2026-12-20 15:04:05"],
    [46_376 + 54_245.12 / 86_400, "2026-12-20 15:04:05.12"],
    [46_376.99999999999, "2026-12-20 23:59:59.999"],
  ])("projects serial %s to readable civil time within the original day", (value, expected) => {
    expect(formatCellContentForInput({ kind: "literal", value }, calendar)).toBe(expected);
  });
});
