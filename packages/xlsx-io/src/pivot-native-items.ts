import {
  getPivotPresentation,
  type PivotResult,
  type SheetPivotTable,
} from "@sheetcraft/core/pivot-tables";
import { pivotValueKey, type PivotCache } from "./pivot-cache.js";
import type { FormulaValue } from "@sheetcraft/core/formula";

/** Native item positions can differ from shared-cache indices under manual order. */
export function nativePivotFieldItemOrder(
  table: SheetPivotTable,
  field: number,
  values: readonly FormulaValue[],
): number[] {
  const rule = table.sortFields?.find((rule) => rule.field === field && rule.order === "manual");
  const positions = new Map(
    (rule?.members ?? []).map((value, index) => [pivotValueKey(value), index]),
  );
  return values
    .map((_, index) => index)
    .sort(
      (left, right) =>
        (positions.get(pivotValueKey(values[left]!)) ?? positions.size) -
          (positions.get(pivotValueKey(values[right]!)) ?? positions.size) || left - right,
    );
}

/** Producer-verified leaf axes: indices address pivotField.items, not visible row numbers. */
export function nativePivotAxisItems(
  table: SheetPivotTable,
  cache: PivotCache,
  result: PivotResult,
) {
  const presentation = getPivotPresentation(table);
  const useDataOnRows = table.dataOnRows === true && table.values.length > 0;
  if (
    table.rowFields.length !== 1 ||
    table.columnFields.length !== 1 ||
    (useDataOnRows ? table.values.length < 1 : table.values.length !== 1) ||
    table.groups?.length ||
    table.consolidation ||
    presentation.blankRows ||
    presentation.subtotals !== "off"
  )
    return { rowItems: "", colItems: "" };
  const rowField = table.rowFields[0]!;
  const columnField = table.columnFields[0]!;
  const rowOrder = nativePivotFieldItemOrder(table, rowField, cache.shared[rowField]!);
  const columnOrder = nativePivotFieldItemOrder(table, columnField, cache.shared[columnField]!);
  const rowItemIndex = (value: FormulaValue) =>
    rowOrder.findIndex(
      (index) => pivotValueKey(cache.shared[rowField]![index]!) === pivotValueKey(value),
    );
  const totalColumn =
    result.totalColumnStart === null ? -1 : result.totalColumnStart - result.rowLabelColumns;
  const columnIndices = result.columnMembers
    .filter((_, index) => index !== totalColumn)
    .map((members) =>
      members.length === 1
        ? columnOrder.findIndex(
            (index) =>
              pivotValueKey(cache.shared[columnField]![index]!) === pivotValueKey(members[0]!),
          )
        : -1,
    );
  if (!columnIndices.length || columnIndices.includes(-1)) return { rowItems: "", colItems: "" };
  const items = (tag: string, indices: number[], total: boolean) =>
    `<${tag} count="${indices.length + Number(total)}">${indices
      .map((index) => `<i><x v="${index}"/></i>`)
      .join("")}${total ? '<i t="grand"><x v="0"/></i>' : ""}</${tag}>`;
  const colItems = items("colItems", columnIndices, result.totalColumnStart !== null);
  if (!useDataOnRows) {
    const rowIndices = result.dataRows.map((row) => {
      const values = result.rowMembers[row];
      return values?.length === 1 ? rowItemIndex(values[0]!) : -1;
    });
    if (!rowIndices.length || rowIndices.includes(-1)) return { rowItems: "", colItems: "" };
    return {
      rowItems: items("rowItems", rowIndices, result.totalRow !== null),
      colItems,
    };
  }
  const dataPos = Math.min(table.dataPosition ?? 1, 1);
  const rowItemXml: string[] = [];
  const endRow = result.totalRow ?? result.matrix.length;
  for (let row = result.headerRows; row < endRow; row++) {
    const values = result.rowMembers[row];
    if (values === null) {
      if (presentation.layout === "tabular") return { rowItems: "", colItems: "" };
      if (dataPos === 0) {
        const measure = result.rowMeasureIndices?.[row + 1] ?? -1;
        if (measure < 0) return { rowItems: "", colItems: "" };
        rowItemXml.push(`<i${measure ? ` i="${measure}"` : ""}><x v="${measure}"/></i>`);
      } else {
        const nextValues = result.rowMembers[row + 1];
        const memberIndex = nextValues?.length === 1 ? rowItemIndex(nextValues[0]!) : -1;
        if (memberIndex < 0) return { rowItems: "", colItems: "" };
        rowItemXml.push(`<i><x v="${memberIndex}"/></i>`);
      }
      continue;
    }
    const measure = result.rowMeasureIndices?.[row] ?? 0;
    const memberIndex = values?.length === 1 ? rowItemIndex(values[0]!) : -1;
    if (memberIndex < 0) return { rowItems: "", colItems: "" };
    rowItemXml.push(
      dataPos === 0
        ? `<i${measure ? ` i="${measure}"` : ""}><x v="${measure}"/><x v="${memberIndex}"/></i>`
        : `<i${measure ? ` i="${measure}"` : ""}><x v="${memberIndex}"/><x v="${measure}"/></i>`,
    );
  }
  if (!rowItemXml.length) return { rowItems: "", colItems: "" };
  if (result.totalRow !== null) {
    for (let measure = 0; measure < table.values.length; measure++)
      rowItemXml.push(
        `<i t="grand"${measure ? ` i="${measure}"` : ""}><x${measure ? ` v="${measure}"` : ""}/></i>`,
      );
  }
  return {
    rowItems: `<rowItems count="${rowItemXml.length}">${rowItemXml.join("")}</rowItems>`,
    colItems,
  };
}
