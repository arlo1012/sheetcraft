import type { SheetConditionalFormatRule } from "../conditional-formatting.js";
import { normalizeDashboard } from "../dashboard.js";
import { WorkbookDomainError } from "../errors.js";
import { isFormulaErrorCode } from "../formula/types.js";
import { normalizeSheetPageDecoration } from "../page-decoration.js";
import type { SheetPageSetup } from "../page-setup.js";
import { readPictureDataArray } from "../picture-data-array.js";
import { normalizePivotTables, type SheetPivotTable } from "../pivot-tables.js";
import { normalizeSheetProtection, type SheetProtection } from "../protection.js";
import { createSheetFromNormalizedSparseState } from "../sheet-metadata.js";
import {
  normalizeSheetName,
  type FreezePanes,
  type Sheet,
  type SheetDataValidation,
  type SheetDuplicateRule,
  type SheetFilter,
  type SheetFilterValue,
  type SheetOutlineGroup,
  type SheetProperties,
  type SheetSparseDimension,
  type SheetSparseState,
  type SheetSubtotalMetadata,
  type SheetTable,
} from "../workbook.js";
import { normalizeCellStyle, type CellStyle } from "../style.js";
import { parseCell } from "./cells.js";
import { parseDrawingsSnapshot, parseFloatingImage } from "./objects.js";
import {
  asArray,
  asIdentifier,
  asInteger,
  asRecord,
  failSnapshot,
  parseRange,
  type UnknownRecord,
} from "./schema.js";

function parseDimension(value: unknown, path: string): SheetSparseDimension {
  const record = asRecord(value, path);
  return {
    index: asInteger(record.index, `${path}.index`),
    size: asInteger(record.size, `${path}.size`),
  };
}

function parseFreezePanes(value: unknown, path: string): FreezePanes {
  const record = asRecord(value, path);
  return {
    rows: asInteger(record.rows, `${path}.rows`),
    columns: asInteger(record.columns, `${path}.columns`),
  };
}

function parseFilterValue(value: unknown, path: string): SheetFilterValue {
  const record = asRecord(value, path);
  if (record.kind === "blank") return { kind: "blank" };
  if (record.kind === "boolean" && typeof record.value === "boolean") {
    return { kind: "boolean", value: record.value };
  }
  if (
    record.kind === "number" &&
    typeof record.value === "number" &&
    Number.isFinite(record.value)
  ) {
    return { kind: "number", value: record.value };
  }
  if (record.kind === "string" && typeof record.value === "string") {
    return { kind: "string", value: record.value };
  }
  if (record.kind === "error" && isFormulaErrorCode(record.code)) {
    return { kind: "error", code: record.code };
  }
  return failSnapshot(path, "Invalid filter value.");
}

function parseFilter(value: unknown, path: string): SheetFilter {
  const record = asRecord(value, path);
  const advancedRecord =
    record.advanced === undefined ? undefined : asRecord(record.advanced, `${path}.advanced`);
  const advanced =
    advancedRecord === undefined
      ? undefined
      : (() => {
          if (typeof advancedRecord.uniqueOnly !== "boolean") {
            return failSnapshot(`${path}.advanced.uniqueOnly`, "Expected a boolean.");
          }
          const criteriaRecord =
            advancedRecord.criteria === undefined
              ? undefined
              : asRecord(advancedRecord.criteria, `${path}.advanced.criteria`);
          return {
            ...(criteriaRecord === undefined
              ? {}
              : {
                  criteria: {
                    sheetId: asIdentifier(
                      criteriaRecord.sheetId,
                      `${path}.advanced.criteria.sheetId`,
                    ),
                    range: parseRange(criteriaRecord.range, `${path}.advanced.criteria.range`),
                  },
                }),
            uniqueOnly: advancedRecord.uniqueOnly,
            hiddenRows: asArray(advancedRecord.hiddenRows, `${path}.advanced.hiddenRows`).map(
              (interval, index) => {
                const item = asRecord(interval, `${path}.advanced.hiddenRows[${index}]`);
                return {
                  start: asInteger(item.start, `${path}.advanced.hiddenRows[${index}].start`),
                  end: asInteger(item.end, `${path}.advanced.hiddenRows[${index}].end`),
                };
              },
            ),
          };
        })();
  return {
    range: parseRange(record.range, `${path}.range`),
    columns: asArray(record.columns, `${path}.columns`).map((column, index) => {
      const columnRecord = asRecord(column, `${path}.columns[${index}]`);
      return {
        column: asInteger(columnRecord.column, `${path}.columns[${index}].column`),
        allowedValues: asArray(
          columnRecord.allowedValues,
          `${path}.columns[${index}].allowedValues`,
        ).map((filterValue, valueIndex) =>
          parseFilterValue(filterValue, `${path}.columns[${index}].allowedValues[${valueIndex}]`),
        ),
        ...(columnRecord.condition === undefined
          ? {}
          : { condition: columnRecord.condition as SheetFilter["columns"][number]["condition"] }),
      };
    }),
    ...(record.allowMergedCells === undefined
      ? {}
      : typeof record.allowMergedCells === "boolean"
        ? { allowMergedCells: record.allowMergedCells }
        : failSnapshot(`${path}.allowMergedCells`, "Expected a boolean.")),
    ...(advanced ? { advanced } : {}),
  };
}

function parseSheetProperties(value: unknown, path: string): SheetProperties {
  const record = asRecord(value, path);
  const tabColor = record.tabColor;
  if (
    tabColor !== undefined &&
    (typeof tabColor !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(tabColor))
  ) {
    return failSnapshot(`${path}.tabColor`, "Expected #RRGGBB.");
  }
  for (const key of ["pinned", "hidden", "protected"] as const) {
    if (typeof record[key] !== "boolean")
      return failSnapshot(`${path}.${key}`, "Expected a boolean.");
  }
  return {
    ...(tabColor === undefined ? {} : { tabColor: tabColor.toUpperCase() }),
    pinned: record.pinned as boolean,
    hidden: record.hidden as boolean,
    protected: record.protected as boolean,
  };
}

function parseAxisStyle(value: unknown, path: string): CellStyle {
  const record = asRecord(value, path);
  try {
    const style = normalizeCellStyle(record as CellStyle);
    if (!style) {
      return failSnapshot(path, "Expected at least one supported style property.");
    }
    return style;
  } catch (error) {
    return failSnapshot(path, error instanceof Error ? error.message : "Invalid style.");
  }
}

function parseAxisStyles(
  value: unknown,
  path: string,
): Array<{ index: number; style: CellStyle }> {
  return asArray(value, path).map((entry, position) => {
    const record = asRecord(entry, `${path}[${position}]`);
    return {
      index: asInteger(record.index, `${path}[${position}].index`),
      style: parseAxisStyle(record.style, `${path}[${position}].style`),
    };
  });
}

function parseSparseState(record: UnknownRecord, path: string): SheetSparseState {
  const rawDrawings = Object.hasOwn(record, "drawings")
    ? asArray(record.drawings, `${path}.drawings`)
    : undefined;
  return {
    cells: asArray(record.cells, `${path}.cells`).map((cell, index) =>
      parseCell(cell, `${path}.cells[${index}]`),
    ),
    rowHeights: asArray(record.rowHeights, `${path}.rowHeights`).map((dimension, index) =>
      parseDimension(dimension, `${path}.rowHeights[${index}]`),
    ),
    columnWidths: asArray(record.columnWidths, `${path}.columnWidths`).map((dimension, index) =>
      parseDimension(dimension, `${path}.columnWidths[${index}]`),
    ),
    ...(Object.hasOwn(record, "rowStyles")
      ? { rowStyles: parseAxisStyles(record.rowStyles, `${path}.rowStyles`) }
      : {}),
    ...(Object.hasOwn(record, "columnStyles")
      ? { columnStyles: parseAxisStyles(record.columnStyles, `${path}.columnStyles`) }
      : {}),
    ...(Object.hasOwn(record, "defaultStyle")
      ? { defaultStyle: parseAxisStyle(record.defaultStyle, `${path}.defaultStyle`) }
      : {}),
    ...(Object.hasOwn(record, "hiddenRows")
      ? {
          hiddenRows: asArray(record.hiddenRows, `${path}.hiddenRows`).map((index, position) =>
            asInteger(index, `${path}.hiddenRows[${position}]`),
          ),
        }
      : {}),
    ...(Object.hasOwn(record, "hiddenColumns")
      ? {
          hiddenColumns: asArray(record.hiddenColumns, `${path}.hiddenColumns`).map(
            (index, position) => asInteger(index, `${path}.hiddenColumns[${position}]`),
          ),
        }
      : {}),
    ...(Object.hasOwn(record, "defaultRowHeight")
      ? { defaultRowHeight: asInteger(record.defaultRowHeight, `${path}.defaultRowHeight`) }
      : {}),
    ...(Object.hasOwn(record, "defaultColumnWidth")
      ? { defaultColumnWidth: asInteger(record.defaultColumnWidth, `${path}.defaultColumnWidth`) }
      : {}),
    freezePanes: Object.hasOwn(record, "freezePanes")
      ? parseFreezePanes(record.freezePanes, `${path}.freezePanes`)
      : { rows: 0, columns: 0 },
    filter:
      Object.hasOwn(record, "filter") && record.filter !== null
        ? parseFilter(record.filter, `${path}.filter`)
        : null,
    mergedCells: Object.hasOwn(record, "mergedCells")
      ? asArray(record.mergedCells, `${path}.mergedCells`).map((range, index) =>
          parseRange(range, `${path}.mergedCells[${index}]`),
        )
      : [],
    dataValidations: Object.hasOwn(record, "dataValidations")
      ? (asArray(record.dataValidations, `${path}.dataValidations`) as SheetDataValidation[])
      : [],
    outlineGroups: Object.hasOwn(record, "outlineGroups")
      ? (asArray(record.outlineGroups, `${path}.outlineGroups`) as SheetOutlineGroup[])
      : [],
    subtotalMetadata: Object.hasOwn(record, "subtotalMetadata")
      ? (asArray(record.subtotalMetadata, `${path}.subtotalMetadata`) as SheetSubtotalMetadata[])
      : [],
    duplicateRules: Object.hasOwn(record, "duplicateRules")
      ? (asArray(record.duplicateRules, `${path}.duplicateRules`) as SheetDuplicateRule[])
      : [],
    conditionalFormats: Object.hasOwn(record, "conditionalFormats")
      ? (asArray(
          record.conditionalFormats,
          `${path}.conditionalFormats`,
        ) as SheetConditionalFormatRule[])
      : [],
    tables: Object.hasOwn(record, "tables")
      ? (asArray(record.tables, `${path}.tables`) as SheetTable[])
      : [],
    pageSetup: Object.hasOwn(record, "pageSetup")
      ? (record.pageSetup as SheetPageSetup)
      : undefined,
    protection: normalizeSheetProtection(record.protection as SheetProtection | undefined),
    pageDecoration: Object.hasOwn(record, "pageDecoration")
      ? normalizeSheetPageDecoration(record.pageDecoration)
      : undefined,
    pivotTables: normalizePivotTables(record.pivotTables as SheetPivotTable[] | undefined),
    drawings: rawDrawings ? parseDrawingsSnapshot(rawDrawings, `${path}.drawings`) : [],
    floatingImages: Object.hasOwn(record, "floatingImages")
      ? asArray(record.floatingImages, `${path}.floatingImages`).map((image, index) =>
          parseFloatingImage(image, `${path}.floatingImages[${index}]`),
        )
      : [],
  };
}

export function parseSheetSnapshot(value: unknown, path: string): Sheet {
  const source = asRecord(value, path);
  const rowDefaultDescriptor = Object.getOwnPropertyDescriptor(source, "defaultRowHeight");
  if (!rowDefaultDescriptor && "defaultRowHeight" in source) {
    return failSnapshot(`${path}.defaultRowHeight`, "Default row heights must be own data fields.");
  }
  if (rowDefaultDescriptor && !("value" in rowDefaultDescriptor)) {
    return failSnapshot(
      `${path}.defaultRowHeight`,
      "Default row heights must be data fields, not accessors.",
    );
  }
  const drawingDescriptor = Object.getOwnPropertyDescriptor(source, "drawings");
  if (!drawingDescriptor && "drawings" in source) {
    return failSnapshot(`${path}.drawings`, "Drawings must be own data fields.");
  }
  if (drawingDescriptor && !("value" in drawingDescriptor)) {
    return failSnapshot(`${path}.drawings`, "Drawings must be data fields, not accessors.");
  }
  const pictureDescriptor = Object.getOwnPropertyDescriptor(source, "floatingImages");
  if (pictureDescriptor && !("value" in pictureDescriptor)) {
    return failSnapshot(`${path}.floatingImages`, "Pictures must be data fields.");
  }

  const record: UnknownRecord = Object.create(null) as UnknownRecord;
  Object.assign(record, source);
  if (rowDefaultDescriptor) record.defaultRowHeight = rowDefaultDescriptor.value;
  if (drawingDescriptor && drawingDescriptor.value !== undefined) {
    try {
      record.drawings = readPictureDataArray(
        asArray(drawingDescriptor.value, `${path}.drawings`),
        "snapshot drawings",
        Number.MAX_SAFE_INTEGER,
      );
    } catch (error) {
      return failSnapshot(
        `${path}.drawings`,
        error instanceof Error ? error.message : "Invalid drawings.",
      );
    }
  }
  if (pictureDescriptor) {
    try {
      record.floatingImages = readPictureDataArray(
        asArray(pictureDescriptor.value, `${path}.floatingImages`),
        "snapshot floatingImages",
        10000,
      );
    } catch (error) {
      return failSnapshot(
        `${path}.floatingImages`,
        error instanceof Error ? error.message : "Invalid picture collection.",
      );
    }
  }

  const id = asIdentifier(record.id, `${path}.id`);
  let name: string;
  try {
    name = normalizeSheetName(asIdentifier(record.name, `${path}.name`));
  } catch (error) {
    return failSnapshot(
      `${path}.name`,
      error instanceof Error ? error.message : "Invalid sheet name.",
    );
  }

  try {
    const sheet = createSheetFromNormalizedSparseState(name, id, parseSparseState(record, path));
    if (Object.hasOwn(record, "dashboard")) {
      sheet.dashboard = normalizeDashboard(record.dashboard);
    }
    sheet.properties = parseSheetProperties(record.properties, `${path}.properties`);
    return sheet;
  } catch (error) {
    if (error instanceof WorkbookDomainError) {
      throw error;
    }
    return failSnapshot(
      path,
      error instanceof Error ? error.message : "Invalid sparse sheet state.",
    );
  }
}
