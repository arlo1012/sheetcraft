import { expect, test, vi } from "vitest";
import {
  OfficeMacroError,
  planOfficeMacro,
  type OfficeMacroInput,
} from "../../automation/office-macro.js";

const MONTHLY_REPORT = `Sub MonthlyReport()
  Dim i As Long, total As Double
  total = 0
  For i = 2 To 5
    If Worksheets("Payments").Cells(i, 3).Value = "Paid" Then
      total = total + Worksheets("Payments").Cells(i, 2).Value
    End If
  Next i
  Worksheets("Summary").Range("B2").Value = total
  Worksheets("Summary").Range("B2").NumberFormat = "#,##0.00"
End Sub`;

const input: OfficeMacroInput = {
  sheets: [
    {
      name: "Payments",
      regions: [
        {
          row: 1,
          column: 1,
          values: [
            [10, "Paid"],
            [5, "Open"],
            [7, "Paid"],
            [8, "paid"],
          ],
        },
      ],
    },
    {
      name: "Summary",
      regions: [{ row: 1, column: 1, values: [["Old"], [null]], writable: true }],
    },
  ],
};

function macro(body: string): string {
  return `Sub TestReport()\n${body}\nEnd Sub`;
}

test("plans the paid monthly total and numeric format across explicitly authorized sheets", () => {
  expect(planOfficeMacro(MONTHLY_REPORT, input)).toEqual([
    { kind: "value", sheet: "Summary", row: 1, column: 1, value: 17 },
    { kind: "number-format", sheet: "Summary", row: 1, column: 1, format: "#,##0.00" },
  ]);
  expect(input.sheets[1]?.regions[0]?.values).toEqual([["Old"], [null]]);
});

test.each([
  ["Empty + 10", 10],
  ["10 + Empty", 10],
  ["Empty + Empty", 0],
  ['"Total: " & 10 & Empty', "Total: 10"],
  ['-3.75 & " USD"', "-3.75 USD"],
])("evaluates office scalar conversion %s", (expression, expected) => {
  const source = macro(`Worksheets("Summary").Range("B2").Value = ${expression}`);
  expect(planOfficeMacro(source, input)).toEqual([
    { kind: "value", sheet: "Summary", row: 1, column: 1, value: expected },
  ]);
});

test("does not turn unsupported amounts into zero or allow concatenation beyond the cell limit", () => {
  const target = 'Worksheets("Summary").Range("B2").Value = ';
  expect(() => planOfficeMacro(macro(target + '10 + "unknown"'), input)).toThrow(
    expect.objectContaining({ code: "invalid-result" }),
  );
  const full = {
    sheets: [
      {
        name: "Summary",
        regions: [{ row: 1, column: 1, writable: true, values: [["x".repeat(32767)]] }],
      },
    ],
  };
  expect(() =>
    planOfficeMacro(macro(target + 'Worksheets("Summary").Range("B2").Value & 5'), full),
  ).toThrow(expect.objectContaining({ code: "limit" }));
});

test("supports case-insensitive worksheet lookup, literal strings, staged reads and final cell changes", () => {
  const body = `Dim text As String
text = "=" & "literal ""report"""
worksheets("summary").range("$B$2").value = text ' the value is literal text
Worksheets("Summary").Cells(3, 2).Value = Worksheets("Summary").Range("B2").Value
Worksheets("Summary").Range("B2").Value = Empty`;
  expect(planOfficeMacro(macro(body).replaceAll("\n", "\r\n"), input)).toEqual([
    { kind: "value", sheet: "Summary", row: 1, column: 1, value: null },
    { kind: "value", sheet: "Summary", row: 2, column: 1, value: '=literal "report"' },
  ]);
});

test("clears authorized ranges and cells and exposes the staged blank to later statements", () => {
  const body = `Dim rowIndex As Long
Worksheets("Summary").Range("B2:B3").Value = 88
Worksheets("Summary").Range("B2:B3").clearContents ' clear prior totals
Worksheets("Summary").Range("B3").Value = Worksheets("Summary").Range("B2").Value + 5
rowIndex = 2
Worksheets("Summary").Cells(rowIndex, 2).ClearContents`;
  expect(planOfficeMacro(macro(body), input)).toEqual([
    { kind: "value", sheet: "Summary", row: 1, column: 1, value: null },
    { kind: "value", sheet: "Summary", row: 2, column: 1, value: 5 },
  ]);
  expect(input.sheets[1]?.regions[0]?.values).toEqual([["Old"], [null]]);
});

test.each([
  'Worksheets("Payments").Range("B2:C5").ClearContents',
  'Worksheets("Summary").Range("B2:B4").ClearContents',
  'If 1 = 0 Then\n  Worksheets("Summary").Range("B4").ClearContents\nEnd If',
])("requires write access to every statically addressed cell in %s", (body) => {
  expect(() => planOfficeMacro(macro(body), input)).toThrow(
    expect.objectContaining({ code: "out-of-scope" }),
  );
});

test("discards the whole plan when a later dynamic clear falls outside the grant", () => {
  const body = `Dim i As Long
For i = 2 To 4
  Worksheets("Summary").Cells(i, 2).ClearContents
Next i`;
  expect(() => planOfficeMacro(macro(body), input)).toThrow(
    expect.objectContaining({ code: "out-of-scope", line: 4 }),
  );
  expect(input.sheets[1]?.regions[0]?.values).toEqual([["Old"], [null]]);
});

test("charges clears to the range and cell visit budgets", () => {
  const values = Array.from({ length: 1000 }, () => [1]);
  const scoped: OfficeMacroInput = {
    sheets: [{ name: "Sheet", regions: [{ row: 0, column: 0, values, writable: true }] }],
  };
  const clear = 'Worksheets("Sheet").Range("A1:A1000").ClearContents';
  const repeated = (loops: number) =>
    macro(`Dim i As Long\nFor i = 1 To ${loops}\n${clear}\nNext i`);
  expect(() => planOfficeMacro(macro(clear.replace("A1000", "A1001")), scoped)).toThrow(
    expect.objectContaining({ code: "limit", line: 2 }),
  );
  expect(planOfficeMacro(repeated(9), scoped)).toHaveLength(1000);
  expect(() => planOfficeMacro(repeated(10), scoped)).toThrow(
    expect.objectContaining({ code: "limit", line: 4 }),
  );
  expect(values.every(([value]) => value === 1)).toBe(true);
});

test("supports descending loops, Else, arithmetic, Sum and formatting a rectangular range", () => {
  const body = `Dim i As Long, total As Double
For i = 5 To 3 Step -2
  total = total + Worksheets("Payments").Cells(i, 2).Value
Next
If total > 10 Then
  Worksheets("Summary").Range("B2:B3").Value = (total - 1) / 3 + 1 * -1
Else
  Worksheets("Summary").Range("B2:B3").Value = 0
End If
Worksheets("Summary").Range("B3").Value = Application.WorksheetFunction.Sum(Worksheets("Payments").Range("B2:C5"))
Worksheets("Summary").Range("B3:B2").NumberFormat = "0.00"`;
  expect(planOfficeMacro(macro(body), input)).toEqual([
    { kind: "value", sheet: "Summary", row: 1, column: 1, value: 3 },
    { kind: "value", sheet: "Summary", row: 2, column: 1, value: 30 },
    { kind: "number-format", sheet: "Summary", row: 1, column: 1, format: "0.00" },
    { kind: "number-format", sheet: "Summary", row: 2, column: 1, format: "0.00" },
  ]);
});

test("rejects an unsupported operation in an unreachable branch before accessing the input", () => {
  const get = vi.fn(Reflect.get);
  const scopedInput = new Proxy<OfficeMacroInput>(input, { get });
  const source = macro(`If 0 = 1 Then
  Application.Run "Outside"
End If`);
  expect(() => planOfficeMacro(source, scopedInput)).toThrow(
    expect.objectContaining({
      name: "OfficeMacroError",
      code: "unsupported",
      line: 3,
      column: source.split("\n")[2]!.indexOf("Application.Run") + 1,
    }),
  );
  expect(get).not.toHaveBeenCalled();
});

test.each([
  'Shell "cmd.exe"',
  'Call CreateObject("WScript.Shell")',
  'ActiveWorkbook.Worksheets("Summary").Range("B2").Value = 1',
  'Worksheets("Summary").Range("B2").Formula = "=1"',
  'Worksheets("Summary").Range("B2").Clear',
  'Worksheets("Summary").Range("B2").ClearFormats',
  'Worksheets("Summary").Range("NamedRange").Value = 1',
  'Worksheets("Summary").Cells(2, 2).Value = Evaluate("1")',
  'Worksheets("Summary").Cells(2, 2).Value = Worksheets("Payments").Range("B2:C2").Value',
  'Worksheets("Summary").Range("B2").NumberFormat = "[Red]0.00"',
  'Worksheets("Summary").Range("B2").NumberFormat = "0; ;0"',
  'Worksheets("Summary").Range("B2").NumberFormat = "---"',
  "Do While 1 = 1",
  "GoTo ExitNow",
  'With Worksheets("Summary")',
])("declines arbitrary macro capabilities and expressions %s", (body) => {
  expect(() => planOfficeMacro(macro(body), input)).toThrow(
    expect.objectContaining({ code: "unsupported" }),
  );
});

test("rejects nested procedures, trailing statements, and incorrect loop terminators", () => {
  for (const source of [
    macro("Exit Sub"),
    `${MONTHLY_REPORT}\nSub Other()\nEnd Sub`,
    macro("Dim i As Long\nFor i = 1 To 2\nNext notI"),
    macro("Dim i As Long\nFor i = 1 To 2\ni = 1\nNext"),
  ])
    expect(() => planOfficeMacro(source, input)).toThrow(OfficeMacroError);
  expect(() => planOfficeMacro("Sub Example()\r\n  If 2 = 2 Then\r\nEnd Sub", input)).toThrow(
    expect.objectContaining({ code: "syntax", line: 3, column: 5 }),
  );
});

test("enforces writable bounds plus static read bounds even in untaken branches", () => {
  for (const source of [
    macro('Worksheets("Payments").Range("B2").Value = 1'),
    macro('Worksheets("Summary").Range("B2:C2").NumberFormat = "0.0"'),
    macro('If 1 = 0 Then\n  Worksheets("Summary").Range("B4").Value = 1\nEnd If'),
    macro('If 1 = 0 Then\n  Worksheets("Hidden").Cells(2, 2).Value = 1\nEnd If'),
    macro(
      'Worksheets("Summary").Range("B2").Value = WorksheetFunction.Sum(Worksheets("Payments").Range("A1:B5"))',
    ),
  ])
    expect(() => planOfficeMacro(source, input)).toThrow(
      expect.objectContaining({ code: "out-of-scope" }),
    );
});

test("uses the workbook's case-insensitive sheet name matching for the captured grant", () => {
  const scoped: OfficeMacroInput = {
    sheets: [
      { name: "Maße", regions: [{ row: 0, column: 0, values: [[0]], writable: true }] },
      { name: "Masse", regions: [{ row: 0, column: 0, values: [[0]] }] },
    ],
  };
  expect(planOfficeMacro(macro('Worksheets("MAẞE").Range("A1").Value = 1'), scoped)).toEqual([
    { kind: "value", sheet: "Maße", row: 0, column: 0, value: 1 },
  ]);
  expect(() => planOfficeMacro(macro('Worksheets("MASSE").Range("A1").Value = 1'), scoped)).toThrow(
    expect.objectContaining({ code: "out-of-scope" }),
  );
});

test("rejects late out-of-scope reads and arithmetic errors without publishing any partial writes", () => {
  const outOfScope = macro(`Dim i As Long
Worksheets("Summary").Range("B2").Value = 99
For i = 5 To 6
  Worksheets("Summary").Range("B3").Value = Worksheets("Payments").Cells(i, 2).Value
Next i`);
  expect(() => planOfficeMacro(outOfScope, input)).toThrow(
    expect.objectContaining({
      code: "out-of-scope",
      line: 5,
      column: outOfScope.split("\n")[4]!.indexOf("Cells(i, 2)") + 1,
    }),
  );
  const divideByZero = macro(`Worksheets("Summary").Range("B2").Value = 99
Worksheets("Summary").Range("B3").Value = 1 / 0`);
  expect(() => planOfficeMacro(divideByZero, input)).toThrow(
    expect.objectContaining({ code: "invalid-result", line: 3 }),
  );
  expect(input.sheets[1]?.regions[0]?.values).toEqual([["Old"], [null]]);
});

test("rejects non-ordinary cells, mismatched dimensions and overlapping grants", () => {
  for (const regions of [
    [{ row: 1, column: 1, values: [[NaN]] }],
    [{ row: 1, column: 1, values: [[1, 2], [3]] }],
    [
      { row: 1, column: 1, values: [[1]] },
      { row: 1, column: 1, values: [[2]], writable: true },
    ],
  ])
    expect(() => planOfficeMacro(macro(""), { sheets: [{ name: "Sheet", regions }] })).toThrow(
      expect.objectContaining({ code: "invalid-input" }),
    );
  expect(() =>
    planOfficeMacro(macro(""), {
      sheets: [input.sheets[1]!, { ...input.sheets[1]!, name: "SUMMARY" }],
    }),
  ).toThrow(expect.objectContaining({ code: "invalid-input" }));
});

test("bounds program length, scope size, ranges, nesting and loop iterations", () => {
  expect(() => planOfficeMacro(MONTHLY_REPORT.padEnd(16_385), input)).toThrow(
    expect.objectContaining({ code: "limit" }),
  );
  expect(() =>
    planOfficeMacro(macro(""), {
      sheets: [
        {
          name: "Sheet",
          regions: [{ row: 0, column: 0, values: Array.from({ length: 1001 }, () => [0]) }],
        },
      ],
    }),
  ).toThrow(expect.objectContaining({ code: "limit" }));
  expect(() =>
    planOfficeMacro(macro('Worksheets("Summary").Range("B2:B1002").Value = 1'), input),
  ).toThrow(expect.objectContaining({ code: "limit" }));
  expect(() =>
    planOfficeMacro(macro(`Dim x As Double\nx = ${"(".repeat(25)}1${")".repeat(25)}`), input),
  ).toThrow(expect.objectContaining({ code: "limit" }));
  expect(() => planOfficeMacro(macro("Dim i As Long\nFor i = 1 To 1001\nNext i"), input)).toThrow(
    expect.objectContaining({ code: "limit" }),
  );
  expect(() =>
    planOfficeMacro(macro("Dim i As Long\nFor i = 1 To 2 Step 0\nNext i"), input),
  ).toThrow(expect.objectContaining({ code: "invalid-result" }));
});

test("bounds cell visits and expression execution when individual loops fit the iteration budget", () => {
  const bigScope: OfficeMacroInput = {
    sheets: [
      {
        name: "Sheet",
        regions: [{ row: 0, column: 0, values: Array.from({ length: 1000 }, () => [1]) }],
      },
    ],
  };
  const sum = 'WorksheetFunction.Sum(Worksheets("Sheet").Range("A1:A1000"))';
  expect(planOfficeMacro(macro(`Dim total As Double\ntotal = ${sum}`), bigScope)).toEqual([]);
  expect(() =>
    planOfficeMacro(
      macro(`Dim i As Long, total As Double\nFor i = 1 To 15\ntotal = ${sum}\nNext i`),
      bigScope,
    ),
  ).toThrow(expect.objectContaining({ code: "limit", line: 4 }));
  const repeated = Array.from({ length: 30 }, () => "total = total + 1").join("\n");
  expect(() =>
    planOfficeMacro(
      macro(`Dim i As Long, total As Double\nFor i = 1 To 1000\n${repeated}\nNext i`),
      bigScope,
    ),
  ).toThrow(expect.objectContaining({ code: "limit" }));
});

test("bounds aggregate planned text and leaves authorized input untouched", () => {
  const text = "a".repeat(32_767);
  const writable = [null, null, null, null, null];
  const scoped: OfficeMacroInput = {
    sheets: [
      {
        name: "Sheet",
        regions: [
          { row: 0, column: 0, values: [[text]] },
          { row: 1, column: 0, values: [writable], writable: true },
        ],
      },
    ],
  };
  const source = macro(
    'Worksheets("Sheet").Range("A2:E2").Value = Worksheets("Sheet").Range("A1").Value',
  );
  expect(() => planOfficeMacro(source, scoped)).toThrow(expect.objectContaining({ code: "limit" }));
  expect(writable).toEqual([null, null, null, null, null]);
});
