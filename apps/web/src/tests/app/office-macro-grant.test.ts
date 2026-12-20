import { expect, test, vi } from "vitest";
import {
  createSheet,
  getCellContent,
  getCellStyle,
  getCellValue,
  insertSheet,
  setCellValue,
  setCellStyle,
  setCellContent,
} from "@sheetcraft/core/workbook";
import { planOfficeMacro, type OfficeMacroChange } from "@sheetcraft/core/automation/office-macro";
import { workspace } from "./extension-workspace";
import { openOfficeMacroGrant } from "../../app/office-macro-grant";

const monthly = `Sub MonthlyReport()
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
const scope = { read: "Payments!B2:C5", write: "Summary!B2" };
const output = { row: 1, column: 1 };
function setup() {
  const { c, runtime, sheet: payments, state } = workspace();
  payments.name = "Payments";
  const summary = createSheet("Summary", "report");
  insertSheet(c.session.workbook, summary);
  for (const [i, amount] of [10, 5, 7, 8].entries()) {
    setCellValue(payments, { row: i + 1, column: 1 }, amount);
    setCellValue(payments, { row: i + 1, column: 2 }, ["Paid", "Open", "Paid", "paid"][i]!);
  }
  const apply = vi.fn(c.applyExtensionEdit);
  const open = (areas = scope) =>
    openOfficeMacroGrant(runtime, { hasStableSelection: () => state.stable, apply }, areas);
  return { c, summary, payments, state, apply, open };
}
test("a reviewed monthly report and format constitute one cross-sheet undo step", () => {
  const { open, c, summary, payments, apply } = setup();
  const grant = open();
  expect(grant.input.sheets[0]?.regions[0]?.values).toEqual([
    [10, "Paid"],
    [5, "Open"],
    [7, "Paid"],
    [8, "paid"],
  ]);
  expect(grant.input.sheets[1]?.regions[0]?.values).toEqual([[null]]);
  const plan = planOfficeMacro(monthly, grant.input);
  expect(grant.preview(plan)).toEqual([
    { address: "Summary!B2", before: "null", after: "17" },
    { address: "Summary!B2", before: "General", after: "#,##0.00", format: true },
  ]);
  expect(getCellValue(summary, output)).toBeNull();
  expect(grant.approve()).toBe(true);
  expect(() => grant.approve()).toThrow();
  expect(apply).toHaveBeenCalledOnce();
  expect(getCellValue(summary, output)).toBe(17);
  expect(getCellStyle(summary, output)?.numberFormat).toEqual({ kind: "custom", code: "#,##0.00" });
  expect(getCellValue(payments, output)).toBe(10);
  expect(c.session.history.undoStack).toHaveLength(1);
  const again = open();
  expect(again.preview(planOfficeMacro(monthly, again.input))).toEqual([]);
  expect(() => again.approve()).toThrow();
  c.undo();
  expect(getCellValue(summary, output)).toBeNull();
  expect(getCellStyle(summary, output)).toBeUndefined();
  c.redo();
  expect(getCellValue(summary, output)).toBe(17);
});
test("reads raw currency without sending styles and updates only the approved number format", () => {
  const { open, c, payments, summary } = setup();
  const currency = { kind: "currency", currency: "USD", fractionDigits: 2 } as const;
  const appearance = { bold: true, fillColor: "#ffcccc", horizontalAlign: "right" } as const;
  setCellStyle(payments, output, { italic: true, numberFormat: currency });
  setCellStyle(summary, output, { ...appearance, numberFormat: currency });
  setCellStyle(summary, { row: 1, column: 2 }, { fillColor: "#AABBCC" });
  const old = getCellStyle(summary, output);
  const grant = open();
  expect(grant.input.sheets[0]?.regions[0]?.values[0]).toEqual([10, "Paid"]);
  expect(JSON.stringify(grant.input)).not.toMatch(/USD|bold|fillColor/u);
  const diff = grant.preview(planOfficeMacro(monthly, grant.input));
  expect(diff[1]).toMatchObject({ address: "Summary!B2", after: "#,##0.00", format: true });
  expect(diff[1]?.before).not.toBe("General");
  expect(grant.approve()).toBe(true);
  expect(getCellStyle(summary, output)).toEqual({
    ...appearance,
    numberFormat: { kind: "custom", code: "#,##0.00" },
  });
  expect(getCellStyle(summary, { row: 1, column: 2 })).toEqual({ fillColor: "#aabbcc" });
  expect(getCellStyle(payments, output)).toMatchObject({ italic: true, numberFormat: currency });
  expect(getCellValue(summary, output)).toBe(17);
  c.undo();
  expect(getCellStyle(summary, output)).toEqual(old);
  expect(getCellValue(summary, output)).toBeNull();
  c.redo();
  const reset = open();
  reset.preview([{ sheet: "Summary", ...output, kind: "number-format", format: "General" }]);
  expect(reset.approve()).toBe(true);
  expect(getCellStyle(summary, output)).toEqual(appearance);
  expect(getCellValue(summary, output)).toBe(17);
});

test("a value-only edit keeps an existing numeric format and font", () => {
  const { open, summary } = setup();
  setCellStyle(summary, output, {
    bold: true,
    numberFormat: { kind: "number", fractionDigits: 2 },
  });
  const style = getCellStyle(summary, output);
  const grant = open();
  grant.preview([{ sheet: "Summary", ...output, kind: "value", value: 11 }]);
  expect(grant.approve()).toBe(true);
  expect(getCellStyle(summary, output)).toEqual(style);
});

test("clears old report values only after approval and preserves the template through undo and redo", () => {
  const { open, c, summary, apply } = setup();
  const subtotal = { row: 2, column: 1 };
  const outside = { row: 3, column: 1 };
  setCellValue(summary, output, 99);
  setCellValue(summary, subtotal, "Prior total");
  setCellValue(summary, outside, "Next section");
  setCellStyle(summary, output, {
    bold: true,
    fillColor: "#ddeeff",
    numberFormat: { kind: "currency", currency: "USD", fractionDigits: 2 },
  });
  setCellStyle(summary, subtotal, {
    italic: true,
    numberFormat: { kind: "number", fractionDigits: 2 },
  });
  const styles = [output, subtotal].map((address) => getCellStyle(summary, address));
  const grant = open({ read: "", write: "Summary!B2:B3" });
  const clear = `Sub ResetReport()
Worksheets("Summary").Range("B2:B3").ClearContents
End Sub`;
  expect(grant.preview(planOfficeMacro(clear, grant.input))).toEqual([
    { address: "Summary!B2", before: "99", after: "null" },
    { address: "Summary!B3", before: '"Prior total"', after: "null" },
  ]);
  expect(getCellValue(summary, output)).toBe(99);
  expect(getCellValue(summary, subtotal)).toBe("Prior total");
  expect(apply).not.toHaveBeenCalled();

  expect(grant.approve()).toBe(true);
  expect(apply).toHaveBeenCalledOnce();
  expect(c.session.history.undoStack).toHaveLength(1);
  expect(getCellContent(summary, output)).toBeNull();
  expect(getCellContent(summary, subtotal)).toBeNull();
  expect(getCellValue(summary, outside)).toBe("Next section");
  expect([output, subtotal].map((address) => getCellStyle(summary, address))).toEqual(styles);

  c.undo();
  expect(getCellValue(summary, output)).toBe(99);
  expect(getCellValue(summary, subtotal)).toBe("Prior total");
  expect([output, subtotal].map((address) => getCellStyle(summary, address))).toEqual(styles);
  c.redo();
  expect(getCellContent(summary, output)).toBeNull();
  expect(getCellContent(summary, subtotal)).toBeNull();
  expect([output, subtotal].map((address) => getCellStyle(summary, address))).toEqual(styles);
});

test("literal strings never enter the formula parser, even when the format comes first", () => {
  const { open, summary } = setup();
  const grant = open();
  const cell = { sheet: "Summary", ...output };
  grant.preview([
    { ...cell, kind: "number-format", format: "0.00" },
    { ...cell, kind: "value", value: "=A1" },
  ]);
  grant.approve();
  expect(getCellContent(summary, output)).toEqual({ kind: "literal", value: "=A1" });
  expect(getCellStyle(summary, output)?.numberFormat).toEqual({ kind: "custom", code: "0.00" });
});
test.each([
  { read: "", write: "" },
  { read: "Payments!A1:A1001", write: "" },
  { read: "Payments!B2:C5", write: "Payments!B3" },
  { read: "Payments!C5:B2", write: "" },
  { read: "Payments!A1:Z9:B3", write: "" },
  { read: "Other!B2", write: "Summary!B2" },
])("rejects missing, overlapping and invalid scopes %j", (areas) => {
  expect(() => setup().open(areas)).toThrow();
});
test.each([
  "hidden",
  "filtered",
  "protected",
  "concealed-format",
  "calendar",
  "formula",
  "spill",
  "hidden-row",
  "hidden-column",
])("does not grant %s cells", (mode) => {
  const { payments, open } = setup();
  if (mode === "hidden") payments.properties.hidden = true;
  if (mode === "protected") payments.properties.protected = true;
  if (mode === "filtered") payments.filter = {} as never;
  if (mode === "concealed-format")
    setCellStyle(payments, output, { numberFormat: { kind: "custom", code: ";;;" } });
  if (mode === "calendar")
    setCellStyle(payments, output, { numberFormat: { kind: "date", code: "yyyy-mm-dd" } });
  if (mode === "formula")
    setCellContent(payments, output, { kind: "formula", formula: { source: "=1" } });
  if (mode === "hidden-row") payments.hiddenRows = new Set([1]);
  if (mode === "hidden-column") payments.hiddenColumns = new Set([1]);
  if (mode === "spill") {
    setCellValue(payments, output, null);
    setCellContent(
      payments,
      { row: 0, column: 1 },
      { kind: "formula", formula: { source: "=SEQUENCE(2)" } },
    );
  }
  expect(() => open()).toThrow();
});
test.each(["readonly", "off-range", "format", "formula", "bad-value", "duplicate", "too-many"])(
  "discards the entire previous plan for forged %s changes",
  (mode) => {
    const { open, apply } = setup();
    const grant = open();
    const good: OfficeMacroChange = { sheet: "Summary", ...output, kind: "value", value: 17 };
    grant.preview([good]);
    const forged = {
      readonly: { ...good, sheet: "Payments" },
      "off-range": { ...good, column: 3 },
      format: { ...good, kind: "number-format", format: "[Red]0.00" },
      formula: { ...good, kind: "formula" },
      "bad-value": { ...good, value: Infinity },
      duplicate: good,
      "too-many": good,
    }[mode] as OfficeMacroChange;
    expect(() =>
      grant.preview(mode === "too-many" ? Array(2001).fill(good) : [good, forged]),
    ).toThrow();
    expect(() => grant.approve()).toThrow();
    expect(apply).not.toHaveBeenCalled();
  },
);
test.each([
  "source",
  "destination",
  "state",
  "expired",
  "dispose",
  "revocation",
  "source-style",
  "target-style",
])("rechecks %s before submitting", (mode) => {
  const { open, payments, summary, state, apply } = setup();
  const grant = open();
  grant.preview(planOfficeMacro(monthly, grant.input));
  if (mode === "source") setCellValue(payments, output, 99);
  if (mode === "destination") setCellValue(summary, output, 99);
  if (mode === "source-style") setCellStyle(payments, output, { bold: true });
  if (mode === "target-style") setCellStyle(summary, output, { italic: true });
  if (mode === "state") state.stable = false;
  if (mode === "dispose") grant.dispose();
  if (mode === "revocation") summary.properties.protected = true;
  const now = vi.spyOn(Date, "now");
  try {
    if (mode === "expired") now.mockReturnValue(Date.now() + 61000);
    expect(() => grant.approve()).toThrow();
    expect(apply).not.toHaveBeenCalled();
  } finally {
    now.mockRestore();
  }
});
