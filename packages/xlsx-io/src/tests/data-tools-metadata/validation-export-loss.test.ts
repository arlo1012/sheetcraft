import { deserializeWorkbook, serializeWorkbook } from "@sheetcraft/core/serialization";
import {
  createSheet,
  createWorkbook,
  getActiveSheet,
  type SheetDataValidation,
} from "@sheetcraft/core/workbook";
import { describe, expect, test } from "vitest";
import { decodeXlsx, encodeXlsx } from "../../index.js";

function listRule(
  id: string,
  firstRow: number,
  lastRow: number,
  source: string | string[],
): SheetDataValidation {
  return {
    id,
    type: "list",
    range: {
      start: { row: firstRow, column: 0 },
      end: { row: lastRow, column: 0 },
    },
    allowBlank: false,
    ...(typeof source === "string" ? { formula1: source } : { list: source }),
  };
}

function workbookWith(rules: SheetDataValidation[]) {
  const workbook = createWorkbook({ id: "workbook", sheetId: "data", sheetName: "Data" });
  const choices = createSheet("Choices", "choices");
  workbook.sheets.set(choices.id, choices);
  getActiveSheet(workbook).dataValidations = rules;
  return deserializeWorkbook(JSON.parse(JSON.stringify(serializeWorkbook(workbook))));
}

function source({ formula1, list }: SheetDataValidation) {
  return formula1 ?? list;
}

describe("XLSX validation export loss", () => {
  const extended = listRule("extended", 0, 1, "Choices!$A$1:$A$2");
  const ordinary = listRule("ordinary", 0, 1, ["yes", "no"]);
  const extendedPartial = listRule("extended-partial", 1, 2, "Choices!$B$1:$B$2");

  test.each([
    ["cross-sheet before ordinary with the same target", [extended, ordinary], [source(ordinary)]],
    ["ordinary before cross-sheet with the same target", [ordinary, extended], [source(ordinary)]],
    [
      "cross-sheet before partly overlapping ordinary",
      [extendedPartial, ordinary],
      [source(ordinary), source(extendedPartial)],
    ],
    [
      "different cross-sheet rules with the same target",
      [extended, listRule("second", 0, 1, "Choices!$B$1:$B$2")],
      [source(extended)],
    ],
    [
      "a JSON inline item containing a comma",
      [listRule("comma", 0, 1, ["a,b", "c"])],
      [["a", "b", "c"]],
    ],
    [
      "multiple lossy validations on a sheet",
      [extended, ordinary, listRule("comma", 3, 4, ["a,b", "c"])],
      [source(ordinary), ["a", "b", "c"]],
    ],
  ])("warns once before saving %s", async (_scenario, rules, expected) => {
    const encoded = await encodeXlsx(workbookWith(rules));
    expect(encoded.report.issues).toContainEqual({
      code: "feature-omitted",
      severity: "warning",
      count: 1,
      locations: ["Data.dataValidations"],
    });
    const decoded = await decodeXlsx(encoded.bytes);
    expect(getActiveSheet(decoded.workbook).dataValidations?.map(source)).toEqual(expected);
  });

  test.each([
    ["overlapping ordinary rules", [ordinary, listRule("second", 0, 1, ["other"])], 2],
    [
      "equivalent cross-sheet rules over the same target",
      [
        extended,
        {
          ...listRule("second", 0, 1, "='CHOICES'!$A$1:$A$2"),
          showError: true,
          showInput: false,
          showDropdown: true,
          errorStyle: "stop",
          promptTitle: "",
        } satisfies SheetDataValidation,
      ],
      1,
    ],
    ["partly overlapping cross-sheet rules", [extendedPartial, extended], 2],
    ["ordinary first with a partial overlap", [ordinary, extendedPartial], 2],
    [
      "disjoint ordinary and cross-sheet rules",
      [listRule("disjoint", 3, 4, "Choices!$A$1:$A$2"), ordinary],
      2,
    ],
    ["an inline item containing a quote", [listRule("quote", 0, 1, ['a"b', "c"])], 1],
  ])("does not report a validation loss for %s", async (_scenario, rules, expectedCount) => {
    const encoded = await encodeXlsx(workbookWith(rules));
    expect(encoded.report.issues.flatMap(({ locations }) => locations)).not.toContain(
      "Data.dataValidations",
    );
    const decoded = await decodeXlsx(encoded.bytes);
    expect(getActiveSheet(decoded.workbook).dataValidations).toHaveLength(expectedCount);
  });
});
