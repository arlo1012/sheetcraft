import {
  buildPivotResult,
  getPivotPresentation,
  type SheetPivotTable,
} from "@sheetcraft/core/pivot-tables";
import { createWorkbookEvaluator, type CellValue, type Workbook } from "@sheetcraft/core/workbook";
import { pivotValueKey, readPivotSharedItems } from "./pivot-cache.js";
import { attr, child, nodes, type XmlNode } from "./pivot-xml.js";

/** Restore only leaf layouts whose cache, native item order and displayed cells all agree. */
export function restoreCachedLeafPivotLayout(
  workbook: Workbook,
  sheetId: string,
  table: SheetPivotTable,
  definition: XmlNode,
  cacheBytes: Uint8Array,
  productMetadataRestored = false,
): boolean {
  const range = table.outputRange;
  const presentation = getPivotPresentation(table);
  const useDataOnRows = table.dataOnRows === true && table.values.length > 0;
  if (
    !range ||
    !table.dataCache ||
    table.rowFields.length !== 1 ||
    table.columnFields.length !== 1 ||
    (useDataOnRows ? table.values.length < 1 : table.values.length !== 1) ||
    table.values.some((value) => value.display) ||
    table.groups?.length ||
    table.consolidation ||
    table.filters.length ||
    table.axisFilters?.length ||
    presentation.blankRows
  )
    return false;
  const reportLocation = child(definition, "location");
  const headerRows = Number(attr(reportLocation, "firstDataRow", "-1"));
  const firstDataCol = Number(attr(reportLocation, "firstDataCol", "-1"));
  const expectedLabelCols = useDataOnRows && presentation.layout !== "compact" ? 2 : 1;
  if (
    (useDataOnRows ? headerRows !== 1 && headerRows !== 2 : headerRows !== 2) ||
    firstDataCol !== expectedLabelCols
  )
    return false;
  const shared = readPivotSharedItems(cacheBytes, workbook.dateSystem).shared;
  const fields = nodes(child(definition, "pivotFields").pivotField);
  const resolveFieldMember = (
    field: number,
    fieldItems: XmlNode[],
    fieldIndex: number,
  ): CellValue | undefined => {
    if (!Number.isInteger(fieldIndex) || fieldIndex < 0) return undefined;
    const fieldItem = fieldItems[fieldIndex];
    if (!fieldItem || !["", "data"].includes(attr(fieldItem, "t"))) return undefined;
    const sharedIndex = Number(attr(fieldItem, "x", "-1"));
    if (
      !Number.isInteger(sharedIndex) ||
      sharedIndex < 0 ||
      sharedIndex >= (shared[field]?.length ?? 0)
    )
      return undefined;
    const value = shared[field]![sharedIndex]!;
    if (value !== null && typeof value === "object") return undefined;
    return value;
  };
  const members = (tag: string, field: number, total: boolean): CellValue[] | undefined => {
    const items = nodes(child(definition, tag).i);
    if (!items.length || Number(attr(child(definition, tag), "count", "-1")) !== items.length)
      return;
    const nativeItems = child(fields[field] ?? {}, "items");
    const fieldItems = nodes(nativeItems.item);
    if (Number(attr(nativeItems, "count", "-1")) !== fieldItems.length) return;
    const values: CellValue[] = [];
    for (const [index, item] of items.entries()) {
      const x = Array.isArray(item.x) ? item.x : item.x === undefined ? [] : [item.x];
      if (
        x.length !== 1 ||
        Number(attr(item, "r", "0")) !== 0 ||
        Number(attr(item, "i", "0")) !== 0
      )
        return;
      const grand = attr(item, "t") === "grand";
      if (grand) {
        if (!total || index !== items.length - 1) return;
        continue;
      }
      if (total && index === items.length - 1) return;
      if (!["", "data"].includes(attr(item, "t"))) return;
      const value = resolveFieldMember(field, fieldItems, Number(attr(child(item, "x"), "v", "0")));
      if (value === undefined) return;
      values.push(value);
    }
    return values.length && new Set(values.map(pivotValueKey)).size === values.length
      ? values
      : undefined;
  };
  const dataOnRowsMembers = (
    field: number,
    total: boolean,
    measureCount: number,
  ):
    | {
        rows: CellValue[];
        leafPairs: Array<{ memberKey: string; measure: number }>;
        totalBodyRows: number;
      }
    | undefined => {
    const rawRowTokens = nodes(child(definition, "rowFields").field).map((entry) =>
      Number(attr(entry, "x", "-1")),
    );
    const rowFieldPos = rawRowTokens.indexOf(field);
    const dataTokenPos = rawRowTokens.indexOf(-2);
    if (
      rowFieldPos < 0 ||
      !(
        (rawRowTokens.length === 2 && dataTokenPos >= 0) ||
        (rawRowTokens.length === 1 && measureCount === 1)
      )
    )
      return;
    const items = nodes(child(definition, "rowItems").i);
    if (
      !items.length ||
      Number(attr(child(definition, "rowItems"), "count", "-1")) !== items.length
    )
      return;
    const nativeItems = child(fields[field] ?? {}, "items");
    const fieldItems = nodes(nativeItems.item);
    if (Number(attr(nativeItems, "count", "-1")) !== fieldItems.length) return;
    let prevTuple: number[] = [];
    let nonGrandRows = 0;
    let grandCount = 0;
    const seenMembers: CellValue[] = [];
    const seenMemberKeys = new Set<string>();
    const leafPairs: Array<{ memberKey: string; measure: number }> = [];
    for (const [index, item] of items.entries()) {
      const t = attr(item, "t");
      const xs = nodes(item.x).map((node) => Number(attr(node, "v", "0")));
      if (t === "grand") {
        if (!total || index < items.length - measureCount) return;
        const measure = Number(attr(item, "i", String(xs[0] ?? grandCount)));
        if (!Number.isInteger(measure) || measure < 0 || measure >= measureCount) return;
        grandCount += 1;
        continue;
      }
      if (total && index >= items.length - measureCount) return;
      if (!["", "data"].includes(t)) return;
      const repeat = Number(attr(item, "r", "0"));
      if (!Number.isInteger(repeat) || repeat < 0 || repeat > prevTuple.length) return;
      const tuple = [...prevTuple.slice(0, repeat), ...xs];
      prevTuple = tuple;
      nonGrandRows += 1;
      if (rawRowTokens.length === 2 && tuple.length === 1) {
        if (presentation.layout === "tabular") return;
        continue;
      }
      if (tuple.length !== rawRowTokens.length) return;
      const value = resolveFieldMember(field, fieldItems, tuple[rowFieldPos]!);
      if (value === undefined) return;
      const measure =
        rawRowTokens.length === 2 ? tuple[dataTokenPos]! : Number(attr(item, "i", "0"));
      if (!Number.isInteger(measure) || measure < 0 || measure >= measureCount) return;
      const mk = pivotValueKey(value);
      if (!seenMemberKeys.has(mk)) {
        seenMemberKeys.add(mk);
        seenMembers.push(value);
      }
      leafPairs.push({ memberKey: mk, measure });
    }
    if (total && grandCount !== measureCount) return;
    if (!seenMembers.length || leafPairs.length !== seenMembers.length * measureCount) return;
    return { rows: seenMembers, leafPairs, totalBodyRows: nonGrandRows + grandCount };
  };
  const dataRowInfo = useDataOnRows
    ? dataOnRowsMembers(table.rowFields[0]!, table.rowTotals, table.values.length)
    : undefined;
  const rows = useDataOnRows
    ? dataRowInfo?.rows
    : members("rowItems", table.rowFields[0]!, table.rowTotals);
  const columns = members("colItems", table.columnFields[0]!, table.columnTotals);
  const expectedRows = useDataOnRows
    ? (dataRowInfo?.totalBodyRows ?? -1)
    : rows
      ? rows.length + Number(table.rowTotals)
      : -1;
  if (
    !rows ||
    !columns ||
    range.end.row - range.start.row + 1 !== headerRows + expectedRows ||
    range.end.column - range.start.column + 1 !==
      expectedLabelCols + columns.length + Number(table.columnTotals)
  )
    return false;
  const evaluator = createWorkbookEvaluator(workbook, sheetId);
  const sortFields =
    table.sortFields?.filter(
      (rule) =>
        !(
          (rule.axis === "rows" && rule.field === table.rowFields[0]) ||
          (rule.axis === "columns" && rule.field === table.columnFields[0])
        ),
    ) ?? [];
  for (const [axis, field, values] of [
    ["rows", table.rowFields[0]!, rows],
    ["columns", table.columnFields[0]!, columns],
  ] as const) {
    const order = attr(fields[field] ?? {}, "sortType", "manual");
    if (order === "manual") sortFields.push({ axis, field, order, members: [...values] });
    else if (order === "ascending" || order === "descending") {
      const existing = table.sortFields?.find(
        (rule) => rule.axis === axis && rule.field === field && rule.order === order,
      );
      sortFields.push(existing ?? { axis, field, order });
    } else return false;
  }
  // Native manual order is explicit membership, not an inferred alphabetical rule.
  // Rebuild only from the saved cache to prove Show Details and refresh share it.
  {
    const candidate: SheetPivotTable = {
      ...table,
      // A valid own extension distinguishes source order from native manual
      // order. Preserve its refresh semantics, but still prove native items and
      // saved cells against that rule before restoring a chart-capable layout.
      sortFields: productMetadataRestored ? table.sortFields : sortFields,
      presentation: productMetadataRestored
        ? table.presentation
        : { ...presentation, subtotals: "off" },
    };
    const result = buildPivotResult(workbook, candidate, { useCache: true });
    if (
      result.headerRows !== headerRows ||
      result.rowLabelColumns !== expectedLabelCols ||
      result.matrix.length !== headerRows + expectedRows
    )
      return false;
    const columnMembers = result.columnMembers
      .slice(0, columns.length)
      .map((values) => pivotValueKey(values[0]!));
    if (JSON.stringify(columnMembers) !== JSON.stringify(columns.map(pivotValueKey))) return false;
    if (useDataOnRows) {
      const actualPairs = result.dataRows.map((row) => ({
        memberKey: pivotValueKey(result.rowMembers[row]![0]!),
        measure: result.rowMeasureIndices?.[row] ?? 0,
      }));
      if (JSON.stringify(actualPairs) !== JSON.stringify(dataRowInfo!.leafPairs)) return false;
    } else {
      const rowMembers = result.dataRows.map((row) => pivotValueKey(result.rowMembers[row]![0]!));
      if (JSON.stringify(rowMembers) !== JSON.stringify(rows.map(pivotValueKey))) return false;
    }
    const norm = (value: unknown) => (value === "" ? null : value);
    const matches = result.matrix.every((row, rowIndex) =>
      row.every(
        (value, column) =>
          JSON.stringify(norm(value)) ===
          JSON.stringify(
            norm(
              evaluator.getComputedValue({
                row: range.start.row + rowIndex,
                column: range.start.column + column,
              }),
            ),
          ),
      ),
    );
    if (!matches) return false;
    table.sortFields = candidate.sortFields;
    table.presentation = candidate.presentation;
    table.resultLayout = {
      labelColumns: expectedLabelCols,
      headerRows,
      dataRows: result.dataRows,
      rowLabels: result.rowLabels,
      rowFieldIndices: result.rowFieldIndices,
      ...(result.rowMeasureIndices ? { rowMeasureIndices: result.rowMeasureIndices } : {}),
      valueRows: result.rowMembers.flatMap((value, index) => (value === null ? [] : [index])),
      seriesLabels: Array.from(
        { length: columns.length + Number(table.columnTotals) },
        (_, index) =>
          String(
            evaluator.getComputedValue({
              row: range.start.row + headerRows - 1,
              column: range.start.column + index + expectedLabelCols,
            }) ?? "",
          ),
      ),
    };
    return true;
  }
}
