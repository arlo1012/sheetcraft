import { describe, expect, test } from "vitest";
import { completeFormulaForCommit } from "../../../shared/formula-editing/formula-commit";
import {
  cycleFormulaReferenceAbsoluteMarkers,
  getFormulaCompletionContext,
  getFormulaReferenceEditContext,
} from "../../../shared/formula-editing/formula-input-lexical";
import { getFormulaReferenceTokens } from "../../../shared/formula-editing/formula-reference-tokens";

describe("formula reference tokens", () => {
  test("finds all local references in incomplete formulas and reuses color for the same geometry", () => {
    const tokens = getFormulaReferenceTokens("=SUM(a1,$A$1,A1:B2)+C3");
    expect(tokens.map((token) => [token.text, token.colorIndex, token.key])).toEqual([
      ["a1", 0, "0:0-0:0"],
      ["$A$1", 0, "0:0-0:0"],
      ["A1:B2", 1, "0:0-1:1"],
      ["C3", 2, "2:2-2:2"],
    ]);
  });

  test("ignores strings, names and cell-like substrings while retaining qualified references", () => {
    expect(
      getFormulaReferenceTokens("=\"A1\"+Sheet1!B2+'Sheet 2'!C3+TABLE[A1]+A1x+#REF!").map(
        (token) => [token.text, token.sheetName, token.key],
      ),
    ).toEqual([
      ["Sheet1!B2", "Sheet1", "sheet1!1:1-1:1"],
      ["'Sheet 2'!C3", "Sheet 2", "sheet 2!2:2-2:2"],
    ]);
  });

  test("does not scan non-formulas or function identifiers, and recognizes quoted sheet names", () => {
    expect(getFormulaReferenceTokens("A1+B2")).toEqual([]);
    expect(getFormulaReferenceTokens("='A1'!B2+LOG10(A1)+A1").map((token) => token.text)).toEqual([
      "'A1'!B2",
      "A1",
      "A1",
    ]);
  });

  test("uses Core bounds and does not recognize adjacent names or structured references", () => {
    expect(
      getFormulaReferenceTokens("=XFD1048576+XFE1+A1048577+NameA1+A1Name+TABLE[A1]+名A1+A1名").map(
        (token) => token.text,
      ),
    ).toEqual(["XFD1048576"]);
  });

  test("retains a spaced range as one token and skips nested structured contents", () => {
    const tokens = getFormulaReferenceTokens("=SUM(A1 : B2)+LOG10 (C3)+TABLE[[A1 B2 C3]]+D4");
    expect(tokens.map((token) => token.text)).toEqual(["A1 : B2", "C3", "D4"]);
    expect(tokens[0]?.key).toBe("0:0-1:1");
  });

  test("keeps quoted sheet punctuation inside a qualified token and ignores external workbooks", () => {
    expect(
      getFormulaReferenceTokens("=SUM('FY, (draft)'!A1,[Book]Details!B2)").map(
        (token) => token.text,
      ),
    ).toEqual(["'FY, (draft)'!A1"]);
  });

  test("bounds whole row and column references and retains spill anchors", () => {
    const tokens = getFormulaReferenceTokens("=SUM(A:A,$B:$D,2:2,$3:$5,A1#,'Sheet 2'!C:C)");
    expect(tokens.map((token) => [token.text, token.rangeKind, token.range])).toEqual([
      ["A:A", "column-axis", { start: { row: 0, column: 0 }, end: { row: 1048575, column: 0 } }],
      ["$B:$D", "column-axis", { start: { row: 0, column: 1 }, end: { row: 1048575, column: 3 } }],
      ["2:2", "row-axis", { start: { row: 1, column: 0 }, end: { row: 1, column: 16383 } }],
      ["$3:$5", "row-axis", { start: { row: 2, column: 0 }, end: { row: 4, column: 16383 } }],
      ["A1#", "spill", { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } }],
      [
        "'Sheet 2'!C:C",
        "column-axis",
        { start: { row: 0, column: 2 }, end: { row: 1048575, column: 2 } },
      ],
    ]);
  });

  test("recognizes 3D sheet qualifiers across quoting styles while rejecting invalid 3D syntax", () => {
    const tokens = getFormulaReferenceTokens(
      "=SUM(Sheet1:Sheet3!A1,'S 1:S 3'!A1:B2,'S1':S2!A1,S1:'S 2'!A1,'S 1':'S 2'!A1,'S1:S2'!A1,Sheet1!A1,S1:S3!A:B,'S 1:S 3'!1:2)",
    );
    expect(
      tokens.map((token) => [
        token.text,
        token.sheetName,
        token.endSheetName,
        token.rangeKind,
        token.colorIndex,
        token.key,
      ]),
    ).toEqual([
      ["Sheet1:Sheet3!A1", "Sheet1", "Sheet3", "cells", 0, "sheet1:sheet3!0:0-0:0"],
      ["'S 1:S 3'!A1:B2", "S 1", "S 3", "cells", 1, "s 1:s 3!0:0-1:1"],
      ["'S1':S2!A1", "S1", "S2", "cells", 2, "s1:s2!0:0-0:0"],
      ["S1:'S 2'!A1", "S1", "S 2", "cells", 3, "s1:s 2!0:0-0:0"],
      ["'S 1':'S 2'!A1", "S 1", "S 2", "cells", 4, "s 1:s 2!0:0-0:0"],
      ["'S1:S2'!A1", "S1", "S2", "cells", 2, "s1:s2!0:0-0:0"],
      ["Sheet1!A1", "Sheet1", undefined, "cells", 5, "sheet1!0:0-0:0"],
      ["S1:S3!A:B", "S1", "S3", "column-axis", 6, "s1:s3!column-axis:0:0-1048575:1"],
      ["'S 1:S 3'!1:2", "S 1", "S 3", "row-axis", 7, "s 1:s 3!row-axis:0:0-1:16383"],
    ]);

    expect(
      getFormulaReferenceTokens(
        "=SUM('S1:S3'!A1#,S1:S3!A1#,'S1:'!A1,':S3'!A1,'S1:S2:S3'!A1,[Book]S1:S3!A1,'[Book]S1:S3'!A1)+B2",
      ).map((token) => token.text),
    ).toEqual(["B2"]);

    expect(
      cycleFormulaReferenceAbsoluteMarkers("='S 1:S 3'!A1:B2", { replaceStart: 1, replaceEnd: 16 }),
    ).toMatchObject({ value: "='S 1:S 3'!$A$1:$B$2" });
  });

  test("highlights and edits references after @ implicit intersection, space intersection, and union", () => {
    expect(
      getFormulaReferenceTokens("=@A1:A3+@'S 1'!B2+SUM((C1:D2,E1:F2))+A1:B2 B1:C2").map(
        (token) => token.text,
      ),
    ).toEqual(["A1:A3", "'S 1'!B2", "C1:D2", "E1:F2", "A1:B2", "B1:C2"]);

    expect(getFormulaReferenceEditContext("=@", 2, 2)).toEqual({ replaceStart: 2, replaceEnd: 2 });
    expect(getFormulaReferenceEditContext("=@A1:A3", 4, 4)).toEqual({
      replaceStart: 2,
      replaceEnd: 7,
    });
    expect(getFormulaCompletionContext("=@SU", 4, 4)).toMatchObject({
      replaceStart: 2,
      replaceEnd: 4,
      query: "SU",
    });
  });
});

describe("formula commit completion", () => {
  test("closes only valid missing tail parentheses", () => {
    expect(completeFormulaForCommit("=SUM(B1:C2")).toBe("=SUM(B1:C2)");
    expect(completeFormulaForCommit("=SUM(SUM(A1),B1")).toBe("=SUM(SUM(A1),B1)");
    expect(completeFormulaForCommit("=SUM(A1)")).toBe("=SUM(A1)");
  });

  test("does not correct invalid formula parts or quoted parentheses", () => {
    expect(completeFormulaForCommit("=SUM(A1,")).toBe("=SUM(A1,");
    expect(completeFormulaForCommit("=SUM(A1)+")).toBe("=SUM(A1)+");
    expect(completeFormulaForCommit('=SUM("(')).toBe('=SUM("(');
    expect(completeFormulaForCommit("=SUM(A1))")).toBe("=SUM(A1))");
  });

  test("completes the outer call after a supported string literal without counting its parentheses", () => {
    expect(completeFormulaForCommit('=SUM("("')).toBe('=SUM("(")');
    expect(completeFormulaForCommit('=IF(TRUE,"text(","ok"')).toBe('=IF(TRUE,"text(","ok")');
  });
});
