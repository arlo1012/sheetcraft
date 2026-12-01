import {
  cloneConditionalFormatRule,
  conditionalFormatFormulaSources,
  mapConditionalFormatFormulas,
  type SheetConditionalFormatRule,
} from "../conditional-formatting.js";
import { WorkbookDomainError, toWorkbookErrorDetail } from "../errors.js";
import {
  collectFormulaReferences,
  transformFormulaForAxis,
  transformFormulaForAxisMove,
  transformFormulaForRowMapper,
  translateFormulaForCopy,
} from "../formula/references.js";
import { rewriteQualifiedFormulaSource } from "../formula/workbook-references.js";
import {
  transformMergedCellRangesForAxisDelete,
  transformMergedCellRangesForAxisInsert,
} from "../merged-cells.js";
import { cloneSheetPageDecoration } from "../page-decoration.js";
import {
  cloneSheetPageSetup,
  DEFAULT_SHEET_PAGE_SETUP,
  type SheetPageSetup,
  type SheetPrintTitleRange,
} from "../page-setup.js";
import type { PictureSheetMetrics } from "../picture-axis-metrics.js";
import { normalizePivotTables } from "../pivot-tables.js";
import { normalizeSheetProtection } from "../protection.js";
import { materializeShapeConnectorTargets } from "../shape-connector-materialize.js";
import {
  isShapeGroupDrawing,
  traverseShapeGroupVisibility,
  type ShapeGroupNode,
} from "../shape-group.js";
import { transformShapeFrameAxis } from "../shape-frame.js";
import { canEditShapeObject } from "../shape-protection.js";
import {
  hasShapeObjectFrame,
  mapDrawingSource,
  normalizeSheetDrawings,
  type SheetDrawing,
} from "../sheet-drawings.js";
import { transformTableCalculatedColumnFormulas } from "../table-calculated-column-references.js";
import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  cloneSheetTable,
  type CellAddress,
  type CellRange,
  type Sheet,
  type SheetDimensionAxis,
  type SheetFilter,
  type SheetFilterCondition,
  type SheetMetadata,
  type SheetSubtotalMetadata,
  type SheetTable,
  type Workbook,
} from "../workbook.js";
import { invalidCommandPayload } from "./helpers.js";

export function cloneSheetFilterCondition(condition: SheetFilterCondition): SheetFilterCondition {
  return condition.kind === "compound"
    ? { ...condition, conditions: [{ ...condition.conditions[0] }, { ...condition.conditions[1] }] }
    : condition.kind === "color-set"
      ? { ...condition, colors: [...condition.colors] }
      : { ...condition };
}

export function cloneSheetFilter(filter: SheetFilter): SheetFilter {
  return {
    range: { start: { ...filter.range.start }, end: { ...filter.range.end } },
    columns: filter.columns.map((column) => ({
      column: column.column,
      allowedValues: column.allowedValues.map((value) => ({ ...value })),
      ...(column.condition ? { condition: cloneSheetFilterCondition(column.condition) } : {}),
    })),
    ...(filter.allowMergedCells === undefined ? {} : { allowMergedCells: filter.allowMergedCells }),
    ...(filter.advanced
      ? {
          advanced: {
            ...(filter.advanced.criteria
              ? {
                  criteria: {
                    sheetId: filter.advanced.criteria.sheetId,
                    range: {
                      start: { ...filter.advanced.criteria.range.start },
                      end: { ...filter.advanced.criteria.range.end },
                    },
                  },
                }
              : {}),
            uniqueOnly: filter.advanced.uniqueOnly,
            hiddenRows: filter.advanced.hiddenRows.map((interval) => ({ ...interval })),
          },
        }
      : {}),
  };
}

export function cloneSubtotalMetadata(entry: SheetSubtotalMetadata): SheetSubtotalMetadata {
  return {
    ...entry,
    range: { start: { ...entry.range.start }, end: { ...entry.range.end } },
    generatedRows: [...entry.generatedRows],
    ...(entry.generatedColumns ? { generatedColumns: [...entry.generatedColumns] } : {}),
    ...(entry.summaryBelow === undefined ? {} : { summaryBelow: entry.summaryBelow }),
    ...(entry.pageBreakRows ? { pageBreakRows: [...entry.pageBreakRows] } : {}),
  };
}

export function cloneSheetMetadata(metadata: SheetMetadata): SheetMetadata {
  return {
    freezePanes: { ...metadata.freezePanes },
    filter: metadata.filter ? cloneSheetFilter(metadata.filter) : null,
    mergedCells: metadata.mergedCells.map((range) => ({
      start: { ...range.start },
      end: { ...range.end },
    })),
    dataValidations: (metadata.dataValidations ?? []).map((rule) => ({
      ...rule,
      range: { start: { ...rule.range.start }, end: { ...rule.range.end } },
      ...(rule.list ? { list: [...rule.list] } : {}),
    })),
    outlineGroups: (metadata.outlineGroups ?? []).map((group) => ({ ...group })),
    subtotalMetadata: (metadata.subtotalMetadata ?? []).map(cloneSubtotalMetadata),
    duplicateRules: (metadata.duplicateRules ?? []).map((rule) => ({
      ...rule,
      range: { start: { ...rule.range.start }, end: { ...rule.range.end } },
    })),
    conditionalFormats: (metadata.conditionalFormats ?? []).map(cloneConditionalFormatRule),
    tables: (metadata.tables ?? []).map(cloneSheetTable),
    pageSetup: cloneSheetPageSetup(metadata.pageSetup ?? DEFAULT_SHEET_PAGE_SETUP),
    pageDecoration: cloneSheetPageDecoration(metadata.pageDecoration),
    drawings: normalizeSheetDrawings(metadata.drawings),
    pivotTables: normalizePivotTables(metadata.pivotTables),
    protection: normalizeSheetProtection(metadata.protection),
  };
}

export function assertNoAdvancedCriteriaReferencesSheet(workbook: Workbook, sheetId: string): void {
  if (
    [...workbook.sheets.values()].some(
      (sheet) => sheet.filter?.advanced?.criteria?.sheetId === sheetId,
    )
  )
    throw invalidCommandPayload(
      "sheetId",
      sheetId,
      "Changing a sheet used by an active advanced filter criteria range is not supported.",
    );
}

/**
 * A conditional-format formula is evaluated after translating it from the rule
 * anchor to each applied cell. When another sheet's structural axis changes,
 * a single stored formula can only be rewritten safely if every applied cell
 * has the same offset on that axis. Otherwise rows/cells on opposite sides of
 * the edit would need different formula text, so reject rather than corrupt it.
 */
export function assertConditionalFormatReferencesCanTransform(
  workbook: Workbook,
  targetSheetId: string,
  axis: SheetDimensionAxis,
): void {
  const targetName = workbook.sheets.get(targetSheetId)?.name.toLowerCase();
  if (!targetName) return;
  for (const sourceSheet of workbook.sheets.values()) {
    if (sourceSheet.id === targetSheetId) continue;
    for (const rule of sourceSheet.conditionalFormats ?? []) {
      const hasRelativeQualifiedReference = conditionalFormatFormulaSources(rule).some((formula) =>
        collectFormulaReferences(formula).some(
          (reference) =>
            reference.sheetName?.toLowerCase() === targetName &&
            (axis === "row" ? !reference.rowAbsolute : !reference.columnAbsolute),
        ),
      );
      if (!hasRelativeQualifiedReference) continue;
      const anchorIndex = axis === "row" ? rule.anchor.row : rule.anchor.column;
      const hasOneAxisOffset = rule.ranges.every((range) => {
        const start = axis === "row" ? range.start.row : range.start.column;
        const end = axis === "row" ? range.end.row : range.end.column;
        return start === anchorIndex && end === anchorIndex;
      });
      if (!hasOneAxisOffset)
        throw invalidCommandPayload(
          "sheetId",
          targetSheetId,
          "Structural axis changes cannot safely rewrite a relative conditional-format reference across multiple applied rows or columns.",
        );
    }
  }
}

export function assertSheetAxisRange(
  axis: SheetDimensionAxis,
  index: number,
  count: number,
): number {
  if (axis !== "row" && axis !== "column") {
    throw invalidCommandPayload("axis", axis);
  }
  const maximum = axis === "row" ? MAX_SHEET_ROWS : MAX_SHEET_COLUMNS;
  if (!Number.isInteger(index) || index < 0 || index >= maximum) {
    throw invalidCommandPayload(
      "index",
      index,
      `${axis === "row" ? "Row" : "Column"} index ${index} is outside the sheet.`,
    );
  }
  if (!Number.isInteger(count) || count <= 0 || count > maximum - index) {
    throw invalidCommandPayload(
      "count",
      count,
      `Cannot change ${count} ${axis}s starting at index ${index}.`,
    );
  }
  return maximum;
}

export function transformAxisIndexForMove(
  value: number,
  index: number,
  count: number,
  toIndex: number,
): number {
  if (index === toIndex) return value;
  const sourceEnd = index + count;
  if (value >= index && value < sourceEnd) return toIndex + value - index;
  if (toIndex < index) return value >= toIndex && value < index ? value + count : value;
  return value >= sourceEnd && value < toIndex + count ? value - count : value;
}

export function transformRangeForAxisMove<T extends CellRange>(
  range: T,
  axis: SheetDimensionAxis,
  index: number,
  count: number,
  toIndex: number,
): T | null {
  const start = axis === "row" ? range.start.row : range.start.column;
  const end = axis === "row" ? range.end.row : range.end.column;
  const nextStart = transformAxisIndexForMove(start, index, count, toIndex);
  const nextEnd = transformAxisIndexForMove(end, index, count, toIndex);
  // A merged/filter/formula range can only survive a move when it remains one
  // contiguous physical range. Rejecting before mutation keeps the command atomic.
  if (nextStart > nextEnd || nextEnd - nextStart !== end - start) return null;
  return (
    axis === "row"
      ? {
          start: { row: nextStart, column: range.start.column },
          end: { row: nextEnd, column: range.end.column },
        }
      : {
          start: { row: range.start.row, column: nextStart },
          end: { row: range.end.row, column: nextEnd },
        }
  ) as T;
}

export function transformAxisIndex(
  value: number,
  index: number,
  count: number,
  maximum: number,
  operation: "insert" | "delete",
): number | null {
  if (operation === "insert") {
    if (value >= maximum - count) return null;
    return value >= index ? value + count : value;
  }
  if (value >= index && value < index + count) return null;
  return value >= index + count ? value - count : value;
}

export function transformRangeForAxis<T extends CellRange>(
  range: T,
  axis: SheetDimensionAxis,
  index: number,
  count: number,
  maximum: number,
  operation: "insert" | "delete",
): T | null {
  const start = axis === "row" ? range.start.row : range.start.column;
  const end = axis === "row" ? range.end.row : range.end.column;
  const deletedEnd = index + count - 1;
  let nextStart = start;
  let nextEnd = end;
  if (operation === "insert") {
    if (index <= start) {
      nextStart += count;
      nextEnd += count;
    } else if (index <= end) nextEnd += count;
    if (nextStart >= maximum) return null;
    nextEnd = Math.min(maximum - 1, nextEnd);
  } else if (end < index) {
    // no-op
  } else if (start > deletedEnd) {
    nextStart -= count;
    nextEnd -= count;
  } else {
    nextStart = start < index ? start : index;
    nextEnd = end > deletedEnd ? end - count : index - 1;
    if (nextEnd < nextStart) return null;
  }
  return (
    axis === "row"
      ? {
          start: { row: nextStart, column: range.start.column },
          end: { row: nextEnd, column: range.end.column },
        }
      : {
          start: { row: range.start.row, column: nextStart },
          end: { row: range.end.row, column: nextEnd },
        }
  ) as T;
}

function transformConditionalFormatsForAxis(
  rules: readonly SheetConditionalFormatRule[],
  axis: SheetDimensionAxis,
  index: number,
  count: number,
  maximum: number,
  operation: "insert" | "delete",
): SheetConditionalFormatRule[] {
  return rules.flatMap((rule) => {
    const ranges = rule.ranges.flatMap((range) => {
      const next = transformRangeForAxis(range, axis, index, count, maximum, operation);
      return next ? [next] : [];
    });
    if (!ranges.length) return [];
    const anchorIndex = axis === "row" ? rule.anchor.row : rule.anchor.column;
    const transformedAnchor = transformAxisIndex(anchorIndex, index, count, maximum, operation);
    const anchor =
      transformedAnchor === null
        ? { ...ranges[0]!.start }
        : axis === "row"
          ? { row: transformedAnchor, column: rule.anchor.column }
          : { row: rule.anchor.row, column: transformedAnchor };
    let transformedRule = rule;
    if (conditionalFormatFormulaSources(rule).length) {
      // A deleted anchor is replaced by the first surviving applied cell. Move
      // relative references to that former cell before the deletion transform,
      // so `=A1` remains meaningful instead of becoming `#REF!`.
      const sourceAnchor =
        transformedAnchor === null
          ? axis === "row"
            ? { row: anchor.row >= index ? anchor.row + count : anchor.row, column: anchor.column }
            : {
                row: anchor.row,
                column: anchor.column >= index ? anchor.column + count : anchor.column,
              }
          : rule.anchor;
      const rebased =
        transformedAnchor === null
          ? (formula: string) =>
              translateFormulaForCopy(formula, {
                row: sourceAnchor.row - rule.anchor.row,
                column: sourceAnchor.column - rule.anchor.column,
              })
          : (formula: string) => formula;
      transformedRule = mapConditionalFormatFormulas(rule, (formula) =>
        transformFormulaForAxis(rebased(formula), { axis, operation, index, count }),
      );
    }
    return [cloneConditionalFormatRule({ ...transformedRule, ranges, anchor })];
  });
}

function cloneAdvancedFilter(advanced: NonNullable<SheetFilter["advanced"]>) {
  return {
    ...(advanced.criteria
      ? {
          criteria: {
            sheetId: advanced.criteria.sheetId,
            range: {
              start: { ...advanced.criteria.range.start },
              end: { ...advanced.criteria.range.end },
            },
          },
        }
      : {}),
    uniqueOnly: advanced.uniqueOnly,
    hiddenRows: advanced.hiddenRows.map((interval) => ({ ...interval })),
  };
}

function transformFilterForAxis(
  filter: SheetFilter | null,
  axis: SheetDimensionAxis,
  index: number,
  count: number,
  maximum: number,
  operation: "insert" | "delete",
): SheetFilter | null {
  if (!filter) return null;
  if (
    axis === "row" &&
    operation === "delete" &&
    index <= filter.range.start.row &&
    filter.range.start.row < index + count
  ) {
    return null;
  }
  const range = transformRangeForAxis(filter.range, axis, index, count, maximum, operation);
  if (!range) return null;
  const columns =
    axis === "row"
      ? filter.columns.map((column) => ({
          column: column.column,
          allowedValues: column.allowedValues.map((value) => ({ ...value })),
          ...(column.condition ? { condition: cloneSheetFilterCondition(column.condition) } : {}),
        }))
      : filter.columns.flatMap((column) => {
          const next = transformAxisIndex(column.column, index, count, maximum, operation);
          return next === null
            ? []
            : [
                {
                  column: next,
                  allowedValues: column.allowedValues.map((value) => ({
                    ...value,
                  })),
                  ...(column.condition
                    ? { condition: cloneSheetFilterCondition(column.condition) }
                    : {}),
                },
              ];
        });
  if (range.end.row <= range.start.row) return null;
  if (filter.advanced && axis === "row")
    throw invalidCommandPayload(
      "axis",
      axis,
      "Changing rows while an advanced filter is active is not supported.",
    );
  return {
    range,
    columns,
    ...(filter.allowMergedCells === undefined ? {} : { allowMergedCells: filter.allowMergedCells }),
    ...(filter.advanced ? { advanced: cloneAdvancedFilter(filter.advanced) } : {}),
  };
}

function mapAdvancedHiddenRowsForMove(
  hiddenRows: readonly { start: number; end: number }[],
  index: number,
  count: number,
  toIndex: number,
): Array<{ start: number; end: number }> {
  if (index === toIndex || hiddenRows.length === 0) {
    return hiddenRows.map((interval) => ({ ...interval }));
  }
  const rows: number[] = [];
  for (const interval of hiddenRows) {
    for (let row = interval.start; row <= interval.end; row += 1) {
      rows.push(transformAxisIndexForMove(row, index, count, toIndex));
    }
  }
  rows.sort((left, right) => left - right);
  const merged: Array<{ start: number; end: number }> = [];
  for (const row of rows) {
    const tail = merged[merged.length - 1];
    if (tail && row <= tail.end + 1) {
      if (row > tail.end) tail.end = row;
    } else {
      merged.push({ start: row, end: row });
    }
  }
  return merged;
}

function transformFilterForAxisMove(
  filter: SheetFilter | null,
  axis: SheetDimensionAxis,
  index: number,
  count: number,
  toIndex: number,
  errorMessage: string,
): SheetFilter | null {
  if (!filter) return null;
  const range = transformRangeForAxisMove(filter.range, axis, index, count, toIndex);
  if (!range) {
    throw invalidCommandPayload("axis", axis, errorMessage);
  }
  return {
    range,
    columns: filter.columns.map((column) => ({
      column:
        axis === "column"
          ? transformAxisIndexForMove(column.column, index, count, toIndex)
          : column.column,
      allowedValues: column.allowedValues.map((value) => ({ ...value })),
      ...(column.condition ? { condition: cloneSheetFilterCondition(column.condition) } : {}),
    })),
    ...(filter.allowMergedCells === undefined ? {} : { allowMergedCells: filter.allowMergedCells }),
    ...(filter.advanced
      ? {
          advanced: {
            ...cloneAdvancedFilter(filter.advanced),
            hiddenRows:
              axis === "row"
                ? mapAdvancedHiddenRowsForMove(filter.advanced.hiddenRows, index, count, toIndex)
                : filter.advanced.hiddenRows.map((interval) => ({ ...interval })),
          },
        }
      : {}),
  };
}

function mapSheetDrawingsForAxis(
  drawings: readonly SheetDrawing[],
  axis: SheetDimensionAxis,
  index: number,
  count: number,
  maximum: number,
  operation: "insert" | "delete",
  nextMetrics: PictureSheetMetrics,
): SheetDrawing[] {
  return drawings.flatMap<SheetDrawing>((drawing) => {
    if (hasShapeObjectFrame(drawing)) {
      const shapeFrame = transformShapeFrameAxis(
        drawing.shapeFrame,
        { axis, operation, index, count },
        nextMetrics,
      );
      return shapeFrame === null ? [] : [{ ...drawing, shapeFrame }];
    }
    const target = transformAxisIndex(drawing.anchor[axis], index, count, maximum, operation);
    return target === null
      ? []
      : [
          mapDrawingSource({ ...drawing, anchor: { ...drawing.anchor, [axis]: target } }, (range) =>
            transformRangeForAxis(range, axis, index, count, maximum, operation),
          ),
        ];
  });
}

function indexAxisDrawingForest(drawings: readonly SheetDrawing[]) {
  const entries = new Map<
    string,
    { node: SheetDrawing | ShapeGroupNode; root: SheetDrawing; visible: boolean }
  >();
  for (const root of drawings) {
    if (isShapeGroupDrawing(root)) {
      for (const { node, visible } of traverseShapeGroupVisibility(root))
        entries.set(node.id, { node, root, visible });
    } else
      entries.set(root.id, {
        node: root,
        root,
        visible: !("hidden" in root && root.hidden === true),
      });
  }
  return entries;
}

function transformSheetDrawingsForAxis(
  drawings: readonly SheetDrawing[] | undefined,
  axis: SheetDimensionAxis,
  index: number,
  count: number,
  maximum: number,
  operation: "insert" | "delete",
  previousMetrics: PictureSheetMetrics,
  nextMetrics: PictureSheetMetrics,
  permissionSheet?: Sheet,
): SheetDrawing[] {
  const original = normalizeSheetDrawings(drawings);
  const map = (forest: readonly SheetDrawing[]) =>
    mapSheetDrawingsForAxis(forest, axis, index, count, maximum, operation, nextMetrics);
  const planned = map(original);
  const before = indexAxisDrawingForest(original);
  const after = indexAxisDrawingForest(planned);
  const removedIds = new Set([...before.keys()].filter((id) => !after.has(id)));
  const affected = [...before.values()].filter(
    ({ node }) =>
      after.has(node.id) &&
      node.kind === "shape" &&
      node.shapeConnector &&
      [node.shapeConnector.begin, node.shapeConnector.end].some(
        (endpoint) => endpoint.kind === "site" && removedIds.has(endpoint.targetId),
      ),
  );
  if (!affected.length) return planned;
  // Only an explicit endpoint detachment needs object-edit permission. Ordinary
  // structural movement of other anchored objects keeps its existing policy.
  if (permissionSheet && affected.some(({ root }) => !canEditShapeObject(permissionSheet, root)))
    throw new WorkbookDomainError(
      { code: "sheet_protected", details: { sheetId: toWorkbookErrorDetail(permissionSheet.id) } },
      `Sheet ${permissionSheet.id} has a protected connector requiring endpoint detachment.`,
    );
  // Connection layout intentionally resolves hidden source data too. Capturing
  // an invisible source/site here would guess a tip the user cannot inspect.
  for (const { node, visible } of affected) {
    if (node.kind !== "shape" || !node.shapeConnector) continue;
    if (
      !visible ||
      [node.shapeConnector.begin, node.shapeConnector.end].some(
        (endpoint) =>
          endpoint.kind === "site" &&
          removedIds.has(endpoint.targetId) &&
          !before.get(endpoint.targetId)!.visible,
      )
    )
      throw new RangeError(`Connector ${node.id} cannot materialize an unavailable hidden tip.`);
  }
  // Capture against the old worksheet, before changing dimensions or removing
  // an owner and all of its descendants. Reapply the same carrier transform so
  // fixed, moving and stretching anchors retain their structural semantics.
  return map(
    materializeShapeConnectorTargets(original, [...removedIds], previousMetrics, {
      connectorIds: affected.map(({ node }) => node.id),
    }),
  );
}

function transformPageSetupForAxis(
  pageSetup: SheetPageSetup,
  axis: SheetDimensionAxis,
  index: number,
  count: number,
  maximum: number,
  operation: "insert" | "delete",
): SheetPageSetup {
  const setup = cloneSheetPageSetup(pageSetup);
  const range = setup.printArea
    ? transformRangeForAxis(setup.printArea, axis, index, count, maximum, operation)
    : null;
  const transformBreaks = (breaks: number[]) =>
    breaks.flatMap((value) => {
      const next = transformAxisIndex(value, index, count, maximum, operation);
      return next === null || next === 0 ? [] : [next];
    });
  const transformTitle = (
    title: SheetPrintTitleRange | null,
    titleAxis: SheetDimensionAxis,
  ): SheetPrintTitleRange | null => {
    if (!title || axis !== titleAxis) return title;
    const titleRange: CellRange =
      axis === "row"
        ? {
            start: { row: title.start, column: 0 },
            end: { row: title.end, column: MAX_SHEET_COLUMNS - 1 },
          }
        : {
            start: { row: 0, column: title.start },
            end: { row: MAX_SHEET_ROWS - 1, column: title.end },
          };
    const transformed = transformRangeForAxis(titleRange, axis, index, count, maximum, operation);
    return transformed
      ? axis === "row"
        ? { start: transformed.start.row, end: transformed.end.row }
        : { start: transformed.start.column, end: transformed.end.column }
      : null;
  };
  const titles = setup.printTitles!;
  return cloneSheetPageSetup({
    ...setup,
    printArea: range,
    rowBreaks: axis === "row" ? transformBreaks(setup.rowBreaks) : setup.rowBreaks,
    columnBreaks: axis === "column" ? transformBreaks(setup.columnBreaks) : setup.columnBreaks,
    printTitles: {
      rows: transformTitle(titles.rows, "row"),
      columns: transformTitle(titles.columns, "column"),
      bottomRows: transformTitle(titles.bottomRows, "row"),
    },
  });
}

export function transformSheetMetadataForAxis(
  metadata: SheetMetadata,
  axis: SheetDimensionAxis,
  index: number,
  count: number,
  maximum: number,
  operation: "insert" | "delete",
  sheetName: string,
  previousMetrics: PictureSheetMetrics,
  nextMetrics: PictureSheetMetrics,
  permissionSheet?: Sheet,
): SheetMetadata {
  const transformTableColumns = (table: SheetTable) => {
    if (axis !== "column") return table.columns.map((column) => ({ ...column }));
    const columns = table.columns.map((column) => ({ ...column }));
    if (
      operation === "insert" &&
      index > table.range.start.column &&
      index <= table.range.end.column
    ) {
      const at = index - table.range.start.column;
      const used = new Set(columns.map((column) => column.name.toLowerCase()));
      const added = Array.from({ length: count }, (_, offset) => {
        const base = `Column${columns.length + offset + 1}`;
        let name = base;
        let suffix = 2;
        while (used.has(name.toLowerCase())) name = `${base}${suffix++}`;
        used.add(name.toLowerCase());
        return { id: `${table.id}-column-${index + offset}`, name };
      });
      columns.splice(at, 0, ...added);
    }
    if (operation === "delete") {
      const first = Math.max(index, table.range.start.column);
      const last = Math.min(index + count - 1, table.range.end.column);
      if (first <= last) columns.splice(first - table.range.start.column, last - first + 1);
    }
    return columns;
  };
  const transformValidationFormula = (source: string | undefined) =>
    source === undefined
      ? undefined
      : (() => {
          const explicit = source.startsWith("=");
          const next = transformFormulaForAxis(explicit ? source : `=${source}`, {
            axis,
            operation,
            index,
            count,
          });
          return explicit ? next : next.slice(1);
        })();
  const freezeValue = axis === "row" ? metadata.freezePanes.rows : metadata.freezePanes.columns;
  const nextFreezeValue =
    operation === "insert"
      ? index <= freezeValue
        ? Math.min(maximum, freezeValue + count)
        : freezeValue
      : freezeValue <= index
        ? freezeValue
        : Math.max(index, freezeValue - count);
  const mergedCells =
    operation === "insert"
      ? transformMergedCellRangesForAxisInsert(metadata.mergedCells, axis, index, count)
      : transformMergedCellRangesForAxisDelete(metadata.mergedCells, axis, index, count);
  const pageSetup = transformPageSetupForAxis(
    metadata.pageSetup ?? DEFAULT_SHEET_PAGE_SETUP,
    axis,
    index,
    count,
    maximum,
    operation,
  );
  return {
    pivotTables: normalizePivotTables(metadata.pivotTables),
    drawings: transformSheetDrawingsForAxis(
      metadata.drawings,
      axis,
      index,
      count,
      maximum,
      operation,
      previousMetrics,
      nextMetrics,
      permissionSheet,
    ),
    freezePanes:
      axis === "row"
        ? { rows: nextFreezeValue, columns: metadata.freezePanes.columns }
        : { rows: metadata.freezePanes.rows, columns: nextFreezeValue },
    filter: transformFilterForAxis(metadata.filter, axis, index, count, maximum, operation),
    mergedCells,
    dataValidations: (metadata.dataValidations ?? []).flatMap((rule) => {
      const range = transformRangeForAxis(rule.range, axis, index, count, maximum, operation);
      return range
        ? [
            {
              ...rule,
              range,
              ...(rule.formula1 === undefined
                ? {}
                : { formula1: transformValidationFormula(rule.formula1) }),
              ...(rule.formula2 === undefined
                ? {}
                : { formula2: transformValidationFormula(rule.formula2) }),
            },
          ]
        : [];
    }),
    outlineGroups: (metadata.outlineGroups ?? []).flatMap((group) => {
      if (group.axis !== axis) return [{ ...group }];
      const start = transformAxisIndex(group.start, index, count, maximum, operation);
      const end = transformAxisIndex(group.end, index, count, maximum, operation);
      return start === null || end === null
        ? []
        : [{ ...group, start: Math.min(start, end), end: Math.max(start, end) }];
    }),
    subtotalMetadata: (metadata.subtotalMetadata ?? []).flatMap((entry) => {
      const range = transformRangeForAxis(entry.range, axis, index, count, maximum, operation);
      if (!range) return [];
      const rows =
        axis === "row"
          ? entry.generatedRows.flatMap((row) => {
              const next = transformAxisIndex(row, index, count, maximum, operation);
              return next === null ? [] : [next];
            })
          : [...entry.generatedRows];
      const columns =
        axis === "column"
          ? (entry.generatedColumns ?? []).flatMap((column) => {
              const next = transformAxisIndex(column, index, count, maximum, operation);
              return next === null ? [] : [next];
            })
          : [...(entry.generatedColumns ?? [])];
      const pageBreakRows =
        axis === "row"
          ? (entry.pageBreakRows ?? []).flatMap((row) => {
              const next = transformAxisIndex(row, index, count, maximum, operation);
              return next === null ? [] : [next];
            })
          : [...(entry.pageBreakRows ?? [])];
      return [
        {
          ...entry,
          range,
          generatedRows: rows,
          ...(entry.generatedColumns ? { generatedColumns: columns } : {}),
          ...(entry.pageBreakRows ? { pageBreakRows } : {}),
        },
      ];
    }),
    duplicateRules: (metadata.duplicateRules ?? []).flatMap((rule) => {
      const range = transformRangeForAxis(rule.range, axis, index, count, maximum, operation);
      return range ? [{ ...rule, range }] : [];
    }),
    conditionalFormats: transformConditionalFormatsForAxis(
      metadata.conditionalFormats ?? [],
      axis,
      index,
      count,
      maximum,
      operation,
    ),
    tables: (metadata.tables ?? []).flatMap((table) => {
      const range = transformRangeForAxis(table.range, axis, index, count, maximum, operation);
      if (!range) return [];
      const filter = transformFilterForAxis(table.filter, axis, index, count, maximum, operation);
      const next = {
        ...cloneSheetTable(table),
        range,
        columns: transformTableColumns(table),
        filter,
      };
      const map = (address: CellAddress) => {
        const target = transformAxisIndex(address[axis], index, count, maximum, operation);
        return target === null ? null : { ...address, [axis]: target };
      };
      next.columns = transformTableCalculatedColumnFormulas(table, next, map, (source) =>
        rewriteQualifiedFormulaSource(
          transformFormulaForAxis(source, { axis, index, count, operation }),
          sheetName,
          map,
        ),
      );
      return [next];
    }),
    pageSetup,
    pageDecoration: cloneSheetPageDecoration(metadata.pageDecoration),
    protection: metadata.protection
      ? {
          ...normalizeSheetProtection(metadata.protection)!,
          editableRanges: metadata.protection.editableRanges.flatMap((entry) => {
            const range = transformRangeForAxis(
              entry.range,
              axis,
              index,
              count,
              maximum,
              operation,
            );
            return range ? [{ ...entry, range }] : [];
          }),
        }
      : undefined,
  };
}

function transformPageSetupForAxisMove(
  pageSetup: SheetPageSetup,
  axis: SheetDimensionAxis,
  index: number,
  count: number,
  toIndex: number,
): SheetPageSetup {
  const setup = cloneSheetPageSetup(pageSetup);
  const map = (value: number) => transformAxisIndexForMove(value, index, count, toIndex);
  const range = setup.printArea
    ? transformRangeForAxisMove(setup.printArea, axis, index, count, toIndex)
    : null;
  const transformTitle = (
    title: SheetPrintTitleRange | null,
    titleAxis: SheetDimensionAxis,
  ): SheetPrintTitleRange | null => {
    if (!title || axis !== titleAxis) return title;
    const titleRange: CellRange =
      axis === "row"
        ? {
            start: { row: title.start, column: 0 },
            end: { row: title.end, column: MAX_SHEET_COLUMNS - 1 },
          }
        : {
            start: { row: 0, column: title.start },
            end: { row: MAX_SHEET_ROWS - 1, column: title.end },
          };
    const transformed = transformRangeForAxisMove(titleRange, axis, index, count, toIndex);
    if (!transformed)
      throw invalidCommandPayload("axis", axis, "Moving this band would split print titles.");
    return axis === "row"
      ? { start: transformed.start.row, end: transformed.end.row }
      : { start: transformed.start.column, end: transformed.end.column };
  };
  const titles = setup.printTitles!;
  return cloneSheetPageSetup({
    ...setup,
    printArea: range,
    rowBreaks:
      axis === "row" ? setup.rowBreaks.map(map).filter((value) => value > 0) : setup.rowBreaks,
    columnBreaks:
      axis === "column"
        ? setup.columnBreaks.map(map).filter((value) => value > 0)
        : setup.columnBreaks,
    printTitles: {
      rows: transformTitle(titles.rows, "row"),
      columns: transformTitle(titles.columns, "column"),
      bottomRows: transformTitle(titles.bottomRows, "row"),
    },
  });
}

export function transformSheetMetadataForAxisMove(
  metadata: SheetMetadata,
  axis: SheetDimensionAxis,
  index: number,
  count: number,
  toIndex: number,
  sheetName: string,
): SheetMetadata {
  const transformValidationFormula = (source: string | undefined) =>
    source === undefined
      ? undefined
      : (() => {
          const explicit = source.startsWith("=");
          const next = transformFormulaForAxisMove(explicit ? source : `=${source}`, {
            axis,
            index,
            count,
            toIndex,
          });
          return explicit ? next : next.slice(1);
        })();
  const mergedCells = metadata.mergedCells.map((range) => {
    const transformed = transformRangeForAxisMove(range, axis, index, count, toIndex);
    if (!transformed) {
      throw invalidCommandPayload(
        "axis",
        axis,
        "Moving this row or column band would split a merged range.",
      );
    }
    return transformed;
  });
  const filter = transformFilterForAxisMove(
    metadata.filter,
    axis,
    index,
    count,
    toIndex,
    "Moving this row or column band would split the active filter range.",
  );
  const map = (value: number) => transformAxisIndexForMove(value, index, count, toIndex);
  const moveRange = (range: CellRange) =>
    transformRangeForAxisMove(range, axis, index, count, toIndex);
  const pageSetup = transformPageSetupForAxisMove(
    metadata.pageSetup ?? DEFAULT_SHEET_PAGE_SETUP,
    axis,
    index,
    count,
    toIndex,
  );
  return {
    pivotTables: normalizePivotTables(metadata.pivotTables),
    drawings: normalizeSheetDrawings(metadata.drawings).map((drawing) => {
      if (hasShapeObjectFrame(drawing)) {
        if (drawing.shapeFrame.anchor.mode !== "fixed")
          throw invalidCommandPayload(
            "drawing.shapeFrame.anchor",
            drawing.shapeFrame.anchor,
            "Axis reordering with moving framed shapes is not yet supported.",
          );
        return drawing;
      }
      return mapDrawingSource(
        { ...drawing, anchor: { ...drawing.anchor, [axis]: map(drawing.anchor[axis]) } },
        moveRange,
      );
    }),
    freezePanes: { ...metadata.freezePanes },
    filter,
    mergedCells,
    dataValidations: (metadata.dataValidations ?? []).map((rule) => {
      const range = moveRange(rule.range);
      if (!range)
        throw invalidCommandPayload(
          "axis",
          axis,
          "Moving this row or column band would split a data validation range.",
        );
      return {
        ...rule,
        range,
        ...(rule.formula1 === undefined
          ? {}
          : { formula1: transformValidationFormula(rule.formula1) }),
        ...(rule.formula2 === undefined
          ? {}
          : { formula2: transformValidationFormula(rule.formula2) }),
      };
    }),
    outlineGroups: (metadata.outlineGroups ?? []).map((group) => {
      if (group.axis !== axis) return { ...group };
      const range = moveRange({
        start: axis === "row" ? { row: group.start, column: 0 } : { row: 0, column: group.start },
        end: axis === "row" ? { row: group.end, column: 0 } : { row: 0, column: group.end },
      });
      if (!range)
        throw invalidCommandPayload(
          "axis",
          axis,
          "Moving this row or column band would split an outline group.",
        );
      return {
        ...group,
        start: axis === "row" ? range.start.row : range.start.column,
        end: axis === "row" ? range.end.row : range.end.column,
      };
    }),
    subtotalMetadata: (metadata.subtotalMetadata ?? []).map((entry) => {
      const range = moveRange(entry.range);
      if (!range)
        throw invalidCommandPayload(
          "axis",
          axis,
          "Moving this row or column band would split subtotal metadata.",
        );
      return {
        ...entry,
        range,
        generatedRows: axis === "row" ? entry.generatedRows.map(map) : [...entry.generatedRows],
        ...(entry.generatedColumns
          ? {
              generatedColumns:
                axis === "column" ? entry.generatedColumns.map(map) : [...entry.generatedColumns],
            }
          : {}),
        ...(entry.pageBreakRows
          ? {
              pageBreakRows:
                axis === "row" ? entry.pageBreakRows.map(map) : [...entry.pageBreakRows],
            }
          : {}),
      };
    }),
    duplicateRules: (metadata.duplicateRules ?? []).map((rule) => {
      const range = moveRange(rule.range);
      if (!range)
        throw invalidCommandPayload(
          "axis",
          axis,
          "Moving this row or column band would split a duplicate rule range.",
        );
      return { ...rule, range };
    }),
    conditionalFormats: (metadata.conditionalFormats ?? []).map((rule) => {
      const ranges = rule.ranges.map((range) => {
        const next = moveRange(range);
        if (!next)
          throw invalidCommandPayload(
            "axis",
            axis,
            "Moving this row or column band would split a conditional-format range.",
          );
        return next;
      });
      const anchor =
        axis === "row"
          ? { row: map(rule.anchor.row), column: rule.anchor.column }
          : { row: rule.anchor.row, column: map(rule.anchor.column) };
      const transformedRule = mapConditionalFormatFormulas(rule, (formula) =>
        transformFormulaForAxisMove(formula, {
          axis,
          index,
          count,
          toIndex,
        }),
      );
      return cloneConditionalFormatRule({ ...transformedRule, ranges, anchor });
    }),
    tables: (metadata.tables ?? []).map((table) => {
      const range = moveRange(table.range);
      if (!range)
        throw invalidCommandPayload(
          "axis",
          axis,
          "Moving this row or column band would split a table.",
        );
      const mapCell = (address: CellAddress): CellAddress => ({
        ...address,
        [axis]: transformAxisIndexForMove(address[axis], index, count, toIndex),
      });
      const columns = table.columns
        .map((column, oldIndex) => ({
          column,
          physical: mapCell({
            row: table.range.start.row,
            column: table.range.start.column + oldIndex,
          }).column,
        }))
        .sort((left, right) => left.physical - right.physical)
        .map((entry) => ({ ...entry.column }));
      const filter = transformFilterForAxisMove(
        table.filter,
        axis,
        index,
        count,
        toIndex,
        "Moving this row or column band would split a table filter range.",
      );
      const next = { ...cloneSheetTable(table), range, columns, filter };
      next.columns = transformTableCalculatedColumnFormulas(table, next, mapCell, (source) =>
        rewriteQualifiedFormulaSource(
          transformFormulaForAxisMove(source, { axis, index, count, toIndex }),
          sheetName,
          mapCell,
        ),
      );
      return next;
    }),
    pageSetup,
    pageDecoration: cloneSheetPageDecoration(metadata.pageDecoration),
    protection: metadata.protection
      ? {
          ...normalizeSheetProtection(metadata.protection)!,
          editableRanges: metadata.protection.editableRanges.map((entry) => {
            const range = moveRange(entry.range);
            if (!range)
              throw invalidCommandPayload(
                "axis",
                axis,
                "Moving this band would split an editable range.",
              );
            return { ...entry, range };
          }),
        }
      : undefined,
  };
}

export type BatchRowInsertRun = { index: number; count: number };

export function collapseBatchRowInsertRuns(
  sortedPreShiftRows: readonly number[],
): BatchRowInsertRun[] {
  const runs: BatchRowInsertRun[] = [];
  for (const row of sortedPreShiftRows) {
    const tail = runs[runs.length - 1];
    if (tail && tail.index === row) tail.count += 1;
    else runs.push({ index: row, count: 1 });
  }
  return runs;
}

export function createBatchRowInsertMapper(sortedPreShiftRows: readonly number[]): {
  mapRow: (row: number) => number | null;
  mapRange: <T extends CellRange>(range: T) => T | null;
  mapMergedRange: (range: CellRange) => CellRange | null;
} {
  const countLessOrEqual = (value: number): number => {
    let low = 0;
    let high = sortedPreShiftRows.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (sortedPreShiftRows[mid]! <= value) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  const mapRow = (row: number): number | null => {
    const shift = countLessOrEqual(row);
    const next = row + shift;
    return next >= MAX_SHEET_ROWS ? null : next;
  };
  const mapRange = <T extends CellRange>(range: T): T | null => {
    const startShift = countLessOrEqual(range.start.row);
    const nextStart = range.start.row + startShift;
    if (nextStart >= MAX_SHEET_ROWS) return null;
    const endShift = countLessOrEqual(range.end.row);
    const nextEnd = Math.min(MAX_SHEET_ROWS - 1, range.end.row + endShift);
    return {
      ...range,
      start: { row: nextStart, column: range.start.column },
      end: { row: nextEnd, column: range.end.column },
    } as T;
  };
  const mapMergedRange = (range: CellRange): CellRange | null => {
    const next = mapRange(range);
    if (!next) return null;
    if (next.start.row > next.end.row || next.start.column > next.end.column) return null;
    if (next.start.row === next.end.row && next.start.column === next.end.column) return null;
    return next;
  };
  return { mapRow, mapRange, mapMergedRange };
}

export function transformSheetMetadataForBatchRowInsert(
  metadata: SheetMetadata,
  sortedPreShiftRows: readonly number[],
  sheetName: string,
  nextMetrics: PictureSheetMetrics,
): SheetMetadata {
  const { mapRow, mapRange, mapMergedRange } = createBatchRowInsertMapper(sortedPreShiftRows);
  const runsDescending = collapseBatchRowInsertRuns(sortedPreShiftRows).reverse();
  const mapAddress = (address: CellAddress): CellAddress | null => {
    const row = mapRow(address.row);
    return row === null ? null : { row, column: address.column };
  };
  const mapSource = (source: string): string =>
    rewriteQualifiedFormulaSource(
      transformFormulaForRowMapper(source, mapRow),
      sheetName,
      mapAddress,
    );
  const transformValidationFormula = (source: string | undefined) =>
    source === undefined
      ? undefined
      : (() => {
          const explicit = source.startsWith("=");
          const next = transformFormulaForRowMapper(explicit ? source : `=${source}`, mapRow);
          return explicit ? next : next.slice(1);
        })();
  const freezeShift = sortedPreShiftRows.filter((row) => row <= metadata.freezePanes.rows).length;
  const pageSetup = cloneSheetPageSetup(metadata.pageSetup ?? DEFAULT_SHEET_PAGE_SETUP);
  const nextPrintArea = pageSetup.printArea ? mapRange(pageSetup.printArea) : null;
  const titles = pageSetup.printTitles!;
  const transformRowTitle = (title: SheetPrintTitleRange | null): SheetPrintTitleRange | null => {
    if (!title) return null;
    const mapped = mapRange({
      start: { row: title.start, column: 0 },
      end: { row: title.end, column: MAX_SHEET_COLUMNS - 1 },
    });
    return mapped ? { start: mapped.start.row, end: mapped.end.row } : null;
  };
  const nextPageSetup = cloneSheetPageSetup({
    ...pageSetup,
    printArea: nextPrintArea,
    rowBreaks: pageSetup.rowBreaks.flatMap((row) => {
      const next = mapRow(row);
      return next && next > 0 ? [next] : [];
    }),
    printTitles: {
      rows: transformRowTitle(titles.rows),
      columns: titles.columns ? { ...titles.columns } : null,
      bottomRows: transformRowTitle(titles.bottomRows),
    },
  });
  const mapFilter = (filter: SheetFilter | null): SheetFilter | null => {
    if (!filter) return null;
    const range = mapRange(filter.range);
    if (!range || range.end.row <= range.start.row) return null;
    if (filter.advanced) {
      throw invalidCommandPayload(
        "axis",
        "row",
        "Changing rows while an advanced filter is active is not supported.",
      );
    }
    return {
      range,
      columns: filter.columns.map((column) => ({
        column: column.column,
        allowedValues: column.allowedValues.map((value) => ({ ...value })),
        ...(column.condition ? { condition: cloneSheetFilterCondition(column.condition) } : {}),
      })),
      ...(filter.allowMergedCells === undefined
        ? {}
        : { allowMergedCells: filter.allowMergedCells }),
    };
  };
  const drawings = normalizeSheetDrawings(metadata.drawings).flatMap<SheetDrawing>((drawing) => {
    if (hasShapeObjectFrame(drawing)) {
      let frame: typeof drawing.shapeFrame | null = drawing.shapeFrame;
      for (const run of runsDescending) {
        if (!frame) break;
        frame = transformShapeFrameAxis(
          frame,
          { axis: "row", operation: "insert", index: run.index, count: run.count },
          nextMetrics,
        );
      }
      return frame === null ? [] : [{ ...drawing, shapeFrame: frame }];
    }
    const targetRow = mapRow(drawing.anchor.row);
    return targetRow === null
      ? []
      : [
          mapDrawingSource({ ...drawing, anchor: { ...drawing.anchor, row: targetRow } }, (range) =>
            mapRange(range),
          ),
        ];
  });
  return {
    pivotTables: normalizePivotTables(metadata.pivotTables),
    drawings,
    freezePanes: {
      rows: Math.min(MAX_SHEET_ROWS - 1, metadata.freezePanes.rows + freezeShift),
      columns: metadata.freezePanes.columns,
    },
    filter: mapFilter(metadata.filter),
    mergedCells: metadata.mergedCells.flatMap((range) => {
      const next = mapMergedRange(range);
      return next ? [next] : [];
    }),
    dataValidations: (metadata.dataValidations ?? []).flatMap((rule) => {
      const range = mapRange(rule.range);
      return range
        ? [
            {
              ...rule,
              range,
              ...(rule.formula1 === undefined
                ? {}
                : { formula1: transformValidationFormula(rule.formula1) }),
              ...(rule.formula2 === undefined
                ? {}
                : { formula2: transformValidationFormula(rule.formula2) }),
            },
          ]
        : [];
    }),
    outlineGroups: (metadata.outlineGroups ?? []).flatMap((group) => {
      if (group.axis !== "row") return [{ ...group }];
      const start = mapRow(group.start);
      const end = mapRow(group.end);
      return start === null || end === null
        ? []
        : [{ ...group, start: Math.min(start, end), end: Math.max(start, end) }];
    }),
    subtotalMetadata: (metadata.subtotalMetadata ?? []).flatMap((entry) => {
      const range = mapRange(entry.range);
      if (!range) return [];
      const rows = entry.generatedRows.flatMap((row) => {
        const next = mapRow(row);
        return next === null ? [] : [next];
      });
      const pageBreakRows = (entry.pageBreakRows ?? []).flatMap((row) => {
        const next = mapRow(row);
        return next === null ? [] : [next];
      });
      return [
        {
          ...entry,
          range,
          generatedRows: rows,
          ...(entry.generatedColumns ? { generatedColumns: [...entry.generatedColumns] } : {}),
          ...(entry.pageBreakRows ? { pageBreakRows } : {}),
        },
      ];
    }),
    duplicateRules: (metadata.duplicateRules ?? []).flatMap((rule) => {
      const range = mapRange(rule.range);
      return range ? [{ ...rule, range }] : [];
    }),
    conditionalFormats: (metadata.conditionalFormats ?? []).flatMap((rule) => {
      const ranges = rule.ranges.flatMap((range) => {
        const next = mapRange(range);
        return next ? [next] : [];
      });
      if (!ranges.length) return [];
      const anchorRow = mapRow(rule.anchor.row);
      const anchor =
        anchorRow === null
          ? { ...ranges[0]!.start }
          : { row: anchorRow, column: rule.anchor.column };
      const transformed = conditionalFormatFormulaSources(rule).length
        ? mapConditionalFormatFormulas(rule, (formula) =>
            transformFormulaForRowMapper(formula, mapRow),
          )
        : rule;
      return [cloneConditionalFormatRule({ ...transformed, ranges, anchor })];
    }),
    tables: (metadata.tables ?? []).flatMap((table) => {
      const range = mapRange(table.range);
      if (!range) return [];
      const filter = mapFilter(table.filter);
      const next = {
        ...cloneSheetTable(table),
        range,
        columns: table.columns.map((column) => ({ ...column })),
        filter,
      };
      next.columns = transformTableCalculatedColumnFormulas(table, next, mapAddress, mapSource);
      return [next];
    }),
    pageSetup: nextPageSetup,
    pageDecoration: cloneSheetPageDecoration(metadata.pageDecoration),
    protection: metadata.protection
      ? {
          ...normalizeSheetProtection(metadata.protection)!,
          editableRanges: metadata.protection.editableRanges.flatMap((entry) => {
            const range = mapRange(entry.range);
            return range ? [{ ...entry, range }] : [];
          }),
        }
      : undefined,
  };
}
