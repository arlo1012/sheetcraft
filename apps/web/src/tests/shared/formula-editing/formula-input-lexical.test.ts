import { describe, expect, test } from "vitest";
import {
  applyFormulaCompletionCandidate,
  applyFunctionCompletion,
  cycleFormulaReferenceAbsoluteMarkers,
  getFormulaArgumentContext,
  getFormulaCompletionContext,
  getFormulaReferenceEditContext,
  getSupportedFormulaCandidates,
  replaceFormulaReference,
  splitFormulaSignature,
} from "../../../shared/formula-editing/formula-input-lexical";
import { getFormulaFunctionMetadata } from "@sheetcraft/core/formula";

function completion(value: string, start = value.length, end = start) {
  const context = getFormulaCompletionContext(value, start, end);
  expect(context).not.toBeNull();
  return context!;
}

describe("formula input lexical assistance", () => {
  test("offers the complete Core registry while keeping SUM first for an =s prefix", () => {
    const context = completion("=s");
    const candidates = getSupportedFormulaCandidates(context).map((item) => item.id);
    const registered = getFormulaFunctionMetadata().map((item) => item.name);
    expect(candidates[0]).toBe("SUM");
    expect(candidates).toEqual(registered.filter((name) => name.startsWith("S")));
    expect(applyFunctionCompletion("=s", context, "SUM")).toEqual({
      value: "=SUM(",
      caret: 5,
    });
    expect(getSupportedFormulaCandidates(completion("=i")).map((item) => item.id)).toEqual(
      registered.filter((name) => name.startsWith("I")),
    );
  });

  test("replaces a prefix in the middle or a whole selected identifier without duplicate parentheses", () => {
    const middle = completion("=SXM", 2);
    expect(applyFunctionCompletion("=SXM", middle, "SUM")).toEqual({
      value: "=SUM(",
      caret: 5,
    });

    const selected = completion("=sum(A1)", 1, 4);
    expect(applyFunctionCompletion("=sum(A1)", selected, "SUM")).toEqual({
      value: "=SUM(A1)",
      caret: 4,
    });
  });

  test("finds nested argument context and avoids quoted text or arbitrary selections", () => {
    const nested = completion("=SUM(A1,s");
    expect(nested.argument).toEqual({ functionName: "SUM", index: 1 });
    expect(getFormulaCompletionContext('="s', 3, 3)).toBeNull();
    expect(getFormulaCompletionContext("=SUM", 1, 3)).toBeNull();
    expect(getFormulaCompletionContext("=S1", 2, 2)).toBeNull();
  });

  test("inserts and continuously replaces a reference range", () => {
    const context = getFormulaReferenceEditContext("=SUM(", 5, 5);
    expect(context).toEqual({ replaceStart: 5, replaceEnd: 5 });
    const start = replaceFormulaReference("=SUM(", context!, {
      start: { row: 0, column: 0 },
      end: { row: 0, column: 0 },
    });
    expect(start.value).toBe("=SUM(A1");
    const updated = replaceFormulaReference(start.value, start.context, {
      start: { row: 0, column: 0 },
      end: { row: 1, column: 1 },
    });
    expect(updated.value).toBe("=SUM(A1:B2");
  });

  test("allows reference insertion after supported comparison and concatenation operators", () => {
    for (const operator of ["<", ">", "=", "&"]) {
      const value = `=A1${operator}`;
      expect(getFormulaReferenceEditContext(value, value.length, value.length)).toEqual({
        replaceStart: value.length,
        replaceEnd: value.length,
      });
    }
    expect(getFormulaReferenceEditContext('="A1"&', 6, 6)).toEqual({
      replaceStart: 6,
      replaceEnd: 6,
    });
  });

  test("formats reverse keyboard ranges in top-left to bottom-right order", () => {
    expect(
      replaceFormulaReference(
        "=SUM(",
        { replaceStart: 5, replaceEnd: 5 },
        {
          start: { row: 4, column: 2 },
          end: { row: 3, column: 1 },
        },
      ).value,
    ).toBe("=SUM(B4:C5");
  });

  test("allows an existing A1 range but rejects quoted text and closed-call insertion", () => {
    expect(getFormulaReferenceEditContext("=SUM(A1:B2)", 7, 7)).toEqual({
      replaceStart: 5,
      replaceEnd: 10,
    });
    expect(getFormulaReferenceEditContext('="A1"', 3, 3)).toBeNull();
    expect(getFormulaReferenceEditContext("=SUM(A1)", 8, 8)).toBeNull();
  });

  test("keeps quoted cross-sheet references as one editable token without treating their punctuation as formula syntax", () => {
    const value = "=SUM('FY, (draft)'!A1)";
    expect(getFormulaReferenceEditContext(value, 16, 16)).toEqual({
      replaceStart: 5,
      replaceEnd: 21,
    });
    expect(getFormulaArgumentContext(value, 20)).toEqual({
      functionName: "SUM",
      index: 0,
    });
  });

  test("cycles absolute markers for every endpoint in a range", () => {
    const context = { replaceStart: 1, replaceEnd: 6 };
    expect(cycleFormulaReferenceAbsoluteMarkers("=A1:B2", context)).toMatchObject({
      value: "=$A$1:$B$2",
    });
    expect(
      cycleFormulaReferenceAbsoluteMarkers("=$A$1:$B$2", {
        replaceStart: 1,
        replaceEnd: 10,
      }),
    ).toMatchObject({
      value: "=A$1:B$2",
    });
    expect(
      cycleFormulaReferenceAbsoluteMarkers("=A$1:B$2", {
        replaceStart: 1,
        replaceEnd: 8,
      }),
    ).toMatchObject({
      value: "=$A1:$B2",
    });
    expect(
      cycleFormulaReferenceAbsoluteMarkers("=$A1:$B2", {
        replaceStart: 1,
        replaceEnd: 8,
      }),
    ).toMatchObject({
      value: "=A1:B2",
    });
  });

  test("edits axis and spill references without unbounded overlay geometry", () => {
    expect(getFormulaReferenceEditContext("=SUM(A:A)", 6, 6)).toEqual({
      replaceStart: 5,
      replaceEnd: 8,
    });
    expect(getFormulaReferenceEditContext("=SUM(A1#)", 7, 7)).toEqual({
      replaceStart: 5,
      replaceEnd: 8,
    });
    expect(
      cycleFormulaReferenceAbsoluteMarkers("=A:A", { replaceStart: 1, replaceEnd: 4 }),
    ).toMatchObject({ value: "=$A:$A" });
    expect(
      cycleFormulaReferenceAbsoluteMarkers("=$1:$3", { replaceStart: 1, replaceEnd: 6 }),
    ).toMatchObject({ value: "=1:3" });
    expect(
      cycleFormulaReferenceAbsoluteMarkers("=A1#", { replaceStart: 1, replaceEnd: 4 }),
    ).toMatchObject({ value: "=$A$1#" });
    expect(
      replaceFormulaReference(
        "=SUM(",
        { replaceStart: 5, replaceEnd: 5 },
        { start: { row: 0, column: 0 }, end: { row: 1048575, column: 2 } },
      ).value,
    ).toBe("=SUM(A:C");
    expect(
      replaceFormulaReference(
        "=SUM(",
        { replaceStart: 5, replaceEnd: 5 },
        { start: { row: 1, column: 0 }, end: { row: 3, column: 16383 } },
      ).value,
    ).toBe("=SUM(2:4");
  });

  test("supports dotted function names for completion and argument context", () => {
    for (const fnName of ["STDEV.S", "RANK.EQ", "CEILING.MATH", "WORKDAY.INTL"]) {
      const prefix = fnName.slice(0, fnName.indexOf(".") + 2);
      const context = completion(`=${prefix}`);
      expect(getSupportedFormulaCandidates(context).some((item) => item.name === fnName)).toBe(
        true,
      );
      expect(getFormulaArgumentContext(`=${fnName}(A1,`, fnName.length + 5)).toEqual({
        functionName: fnName,
        index: 1,
      });
    }
  });

  test("offers defined names and table names without trailing parenthesis", () => {
    const context = completion("=SUM(Sal");
    const candidates = getSupportedFormulaCandidates(context, {
      definedNames: ["SalesTax"],
      tableNames: ["SalesTable"],
    });
    expect(candidates.map((item) => ({ name: item.name, kind: item.kind }))).toEqual([
      { name: "SalesTax", kind: "defined-name" },
      { name: "SalesTable", kind: "table" },
    ]);
    expect(applyFormulaCompletionCandidate("=SUM(Sal", context, candidates[0]!)).toEqual({
      value: "=SUM(SalesTax",
      caret: 13,
    });
  });

  test("splits formula signatures into prefix, params, and suffix", () => {
    expect(splitFormulaSignature("IF(logical_test, value_if_true, [value_if_false])")).toEqual({
      prefix: "IF(",
      params: ["logical_test", "value_if_true", "[value_if_false]"],
      suffix: ")",
    });
  });
});
