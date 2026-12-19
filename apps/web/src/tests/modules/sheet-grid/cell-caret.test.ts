import { describe, expect, test } from "vitest";
import { cellCaretAtPoint, isCellCaretVisible } from "../../../modules/sheet-grid/cell-caret";
import { layoutCellText } from "../../../shared/cell-text/text-presentation";
import type { TextMeasurer } from "@sheetcraft/sheet-engine/text-layout";

const measurer: TextMeasurer = { measure: (text, font) => Array.from(text).length * font.size };
describe("grid caret hit testing", () => {
  test("maps soft wraps, hard breaks and an empty last line to source offsets", () => {
    const text = "甲乙丙丁\n戊\n";
    const layout = layoutCellText({
      text,
      width: 36,
      height: 100,
      measurer,
      style: { wrapText: true, verticalAlign: "middle" },
    });
    expect(layout.lines.map((line) => line.text)).toEqual(["甲乙", "丙丁", "戊", ""]);
    const offsets = layout.lines.map((line) =>
      cellCaretAtPoint(text, layout, 18, layout.y + line.y + 4, measurer),
    );
    expect(offsets).toEqual([1, 3, 6, 7]);
  });
  test("reveals overflow only when the caret leaves the visible line or column", () => {
    const text = "甲\n\n乙丙丁戊己庚辛";
    const layout = layoutCellText({
      text,
      width: 45,
      height: 80,
      measurer,
      style: { verticalAlign: "top", bold: true, italic: true },
    });
    const visible = (offset: number, width = 45, height = 80) =>
      isCellCaretVisible(text, layout, offset, width, height, measurer);
    expect(visible(2)).toBe(true);
    expect(visible(4)).toBe(true);
    expect(visible(4, 45, 25)).toBe(false);
    expect(visible(text.length)).toBe(false);
    expect(visible(text.length, 200)).toBe(true);
  });
  test("measures a right-aligned second line using each run's own font", () => {
    const text = "AB\nCDE";
    const layout = layoutCellText({
      text,
      width: 110,
      height: 90,
      measurer,
      style: { horizontalAlign: "right" },
      fontRuns: [{ start: 4, end: 5, fontSize: 24, bold: true }],
    });
    const y = layout.y + layout.lines[1]!.y + 5;
    expect(cellCaretAtPoint(text, layout, 77, y, measurer)).toBe(4);
    expect(cellCaretAtPoint(text, layout, 86, y, measurer)).toBe(5);
  });
  test("does not split a surrogate pair or a combining character sequence", () => {
    const text = "😀e\u0301";
    const layout = layoutCellText({ text, width: 120, height: 50, measurer });
    expect(cellCaretAtPoint(text, layout, 17, 40, measurer)).toBe(2);
    expect(cellCaretAtPoint(text, layout, 40, 40, measurer)).toBe(4);
  });
});
