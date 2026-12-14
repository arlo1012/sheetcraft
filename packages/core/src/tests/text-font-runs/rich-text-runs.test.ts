import { describe, expect, test } from "vitest";
import {
  areCellTextFontRunsEqual,
  areCellTextRunStylesEqual,
  cloneCellTextFontRuns,
  getCellTextFontOverride,
  getCellTextFontSegments,
  getCellTextRunStyleOverride,
  getCellTextStyleSegments,
  normalizeCellTextFontRuns,
  replaceCellTextByDiff,
  replaceCellTextRange,
} from "../../text-font-runs.js";
import {
  createApplyCellFormatCommand,
  createApplyCellStyleCommand,
} from "../../commands/formatting.js";
import { getActiveSheet, getCellContent, setCellContent } from "../../workbook.js";
import type { CellTextLiteralContent } from "../../formula/types.js";
import { executeWorkbookCommand, redoWorkbookCommand, undoWorkbookCommand } from "../../history.js";
import { deserializeWorkbook, serializeWorkbook } from "../../serialization.js";
import { createTestWorkbookSession } from "../helpers.js";

describe("cell rich text run styles", () => {
  test("validates all 10 style keys, allows explicit false toggles, drops empty runs, and merges equal adjacent runs", () => {
    const runs = normalizeCellTextFontRuns("HelloWorld!", [
      { start: 0, end: 2 },
      {
        start: 2,
        end: 4,
        fontFamily: " Georgia ",
        fontTheme: "major",
        fontSize: 16,
        bold: true,
        italic: false,
        underline: "double",
        strikethrough: false,
        fontScript: "superscript",
        textColor: "#AABBCC",
        textColorTheme: { slot: "accent1", tint: 0 },
      },
      {
        start: 4,
        end: 5,
        fontFamily: "Georgia",
        fontTheme: "major",
        fontSize: 16,
        bold: true,
        italic: false,
        underline: "double",
        strikethrough: false,
        fontScript: "superscript",
        textColor: "#aabbcc",
        textColorTheme: { slot: "accent1" },
      },
      { start: 5, end: 7, underline: false, fontScript: false },
    ]);

    expect(runs).toEqual([
      {
        start: 2,
        end: 5,
        fontFamily: "Georgia",
        fontTheme: "major",
        fontSize: 16,
        bold: true,
        italic: false,
        underline: "double",
        strikethrough: false,
        fontScript: "superscript",
        textColor: "#aabbcc",
        textColorTheme: { slot: "accent1" },
      },
      { start: 5, end: 7, underline: false, fontScript: false },
    ]);
    expect(normalizeCellTextFontRuns("ABC", [{ start: 0, end: 2 }])).toBeUndefined();
  });

  test("rejects invalid style values including null on rich run properties", () => {
    for (const invalid of [
      { start: 0, end: 1, fontSize: null },
      { start: 0, end: 1, fontTheme: null },
      { start: 0, end: 1, bold: null },
      { start: 0, end: 1, underline: "single" },
      { start: 0, end: 1, fontScript: "super" },
      { start: 0, end: 1, textColorTheme: { slot: "unknown" } },
      { start: 0, end: 1, fontSize: -4 },
    ]) {
      expect(() => normalizeCellTextFontRuns("ABC", [invalid])).toThrow();
    }
  });

  test("clones and compares rich run styles including nested textColorTheme", () => {
    const original = normalizeCellTextFontRuns("ABCD", [
      { start: 0, end: 2, bold: true, textColorTheme: { slot: "accent2", tint: 0.25 } },
    ]);
    const cloned = cloneCellTextFontRuns(original);
    expect(cloned).toEqual(original);
    expect(cloned![0]!.textColorTheme).not.toBe(original![0]!.textColorTheme);
    expect(areCellTextFontRunsEqual(original, cloned)).toBe(true);
    expect(
      areCellTextRunStylesEqual(
        { textColor: "#ABCDEF", textColorTheme: { slot: "accent1", tint: 0 } },
        { textColor: "#abcdef", textColorTheme: { slot: "accent1" } },
      ),
    ).toBe(true);
    expect(areCellTextRunStylesEqual({ bold: true }, { bold: false })).toBe(false);
  });

  test("exposes override and segments helpers with backwards compatibility", () => {
    const doc = {
      text: "Hello!",
      fontRuns: [
        { start: 0, end: 2, fontFamily: "Georgia", bold: true },
        { start: 2, end: 4, fontFamily: "Georgia", italic: true },
        { start: 4, end: 5, underline: "singleAccounting" as const },
      ],
    };

    expect(getCellTextRunStyleOverride(doc, 2, "backward")).toEqual({
      fontFamily: "Georgia",
      bold: true,
    });
    expect(getCellTextRunStyleOverride(doc, 2, "forward")).toEqual({
      fontFamily: "Georgia",
      italic: true,
    });
    expect(getCellTextFontOverride(doc, 2, "backward")).toBe("Georgia");
    expect(getCellTextStyleSegments(doc)).toEqual([
      { start: 0, end: 2, text: "He", fontFamily: "Georgia", bold: true },
      { start: 2, end: 4, text: "ll", fontFamily: "Georgia", italic: true },
      { start: 4, end: 5, text: "o", underline: "singleAccounting" },
      { start: 5, end: 6, text: "!" },
    ]);
    expect(getCellTextFontSegments(doc)).toEqual([
      { start: 0, end: 4, text: "Hell", fontFamily: "Georgia" },
      { start: 4, end: 6, text: "o!" },
    ]);
  });

  test("preserves surrounding run styles and inherits full run styles across edits", () => {
    const doc = {
      text: "Hello World",
      fontRuns: [
        { start: 0, end: 5, bold: true, textColor: "#112233" },
        { start: 6, end: 11, italic: true, fontSize: 14 },
      ],
    };
    const inserted = replaceCellTextRange(doc, 5, 6, ", ", {
      fontFamily: "Courier New",
      underline: true,
    });
    expect(inserted).toEqual({
      text: "Hello, World",
      caret: 7,
      fontRuns: [
        { start: 0, end: 5, bold: true, textColor: "#112233" },
        { start: 5, end: 7, fontFamily: "Courier New", underline: true },
        { start: 7, end: 12, italic: true, fontSize: 14 },
      ],
    });

    const diffInherited = replaceCellTextByDiff(
      {
        text: "Hello",
        fontRuns: [{ start: 1, end: 4, bold: true, textColorTheme: { slot: "accent1" } }],
      },
      "Hexllo",
      { inheritInsertionFont: true },
    );
    expect(diffInherited).toEqual({
      text: "Hexllo",
      caret: 3,
      fontRuns: [{ start: 1, end: 5, bold: true, textColorTheme: { slot: "accent1" } }],
    });
  });

  test("cell-wide formatting strips only overridden font run keys and supports clean undo/redo", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const address = { row: 0, column: 0 };
    const initial: CellTextLiteralContent = {
      kind: "literal",
      value: "ABCD",
      fontRuns: [
        {
          start: 0,
          end: 2,
          fontFamily: "Symbol",
          bold: true,
          textColor: "#ff0000",
        },
        {
          start: 2,
          end: 4,
          bold: false,
          italic: true,
        },
      ],
    };
    setCellContent(sheet, address, initial);

    expect(
      executeWorkbookCommand(
        session,
        createApplyCellStyleCommand(sheet.id, { start: address, end: address }, { bold: true }),
      ),
    ).toBe(true);
    expect(getCellContent(sheet, address)).toEqual({
      kind: "literal",
      value: "ABCD",
      fontRuns: [
        { start: 0, end: 2, fontFamily: "Symbol", textColor: "#ff0000" },
        { start: 2, end: 4, italic: true },
      ],
    });

    expect(
      executeWorkbookCommand(
        session,
        createApplyCellFormatCommand(
          sheet.id,
          { start: address, end: address },
          { style: { textColorTheme: { slot: "accent1", tint: -0.2 } } },
        ),
      ),
    ).toBe(true);
    expect(getCellContent(sheet, address)).toEqual({
      kind: "literal",
      value: "ABCD",
      fontRuns: [
        { start: 0, end: 2, fontFamily: "Symbol" },
        { start: 2, end: 4, italic: true },
      ],
    });

    undoWorkbookCommand(session);
    expect(getCellContent(sheet, address)).toEqual({
      kind: "literal",
      value: "ABCD",
      fontRuns: [
        { start: 0, end: 2, fontFamily: "Symbol", textColor: "#ff0000" },
        { start: 2, end: 4, italic: true },
      ],
    });
    undoWorkbookCommand(session);
    expect(getCellContent(sheet, address)).toEqual(initial);
    redoWorkbookCommand(session);
    redoWorkbookCommand(session);

    const roundTripped = deserializeWorkbook(serializeWorkbook(session.workbook));
    expect(getCellContent(roundTripped.sheets.get(sheet.id)!, address)).toEqual({
      kind: "literal",
      value: "ABCD",
      fontRuns: [
        { start: 0, end: 2, fontFamily: "Symbol" },
        { start: 2, end: 4, italic: true },
      ],
    });
  });

  test("named style with font group clears all run style keys cleanly and round-trips", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const address = { row: 1, column: 1 };
    const initial: CellTextLiteralContent = {
      kind: "literal",
      value: "Title",
      fontRuns: [{ start: 0, end: 5, italic: true, fontSize: 18, textColor: "#008800" }],
    };
    setCellContent(sheet, address, initial);

    expect(
      executeWorkbookCommand(
        session,
        createApplyCellStyleCommand(
          sheet.id,
          { start: address, end: address },
          {
            id: "heading-1",
            name: "Heading 1",
            category: "titles",
            style: { bold: true },
            includes: ["font"],
          },
        ),
      ),
    ).toBe(true);
    expect(getCellContent(sheet, address)).toEqual({ kind: "literal", value: "Title" });

    undoWorkbookCommand(session);
    expect(getCellContent(sheet, address)).toEqual(initial);
  });
});
