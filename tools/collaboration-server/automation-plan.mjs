import {
  getCell,
  getColumnWidth,
  getRowHeight,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
} from "../../packages/core/dist/workbook.js";

export const AUTOMATION_VERSION = 1;
export const AUTOMATION_REPLICA_ID = "sheetcraft-background";
export const MAX_PLANS = 32;

const ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const MAX_CELLS = 32;
const MAX_SCRIPT_LENGTH = 4096;
const isId = (value) => typeof value === "string" && ID.test(value);
const isVersion = (value) => Number.isSafeInteger(value) && value > 0;

function exact(value, keys) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function validAddress(value) {
  return (
    exact(value, ["row", "column"]) &&
    Number.isSafeInteger(value.row) &&
    Number.isSafeInteger(value.column) &&
    value.row >= 0 &&
    value.column >= 0 &&
    value.row < MAX_SHEET_ROWS &&
    value.column < MAX_SHEET_COLUMNS
  );
}

export function parsePlan(value) {
  if (
    !exact(value, [
      "tenantId",
      "documentId",
      "actorId",
      "scheduledAt",
      "permissionVersion",
      "baselineId",
      "snapshotVersion",
      "revision",
      "sheetId",
      "range",
      "source",
      "language",
    ]) ||
    ![value.tenantId, value.documentId, value.actorId, value.baselineId, value.sheetId].every(
      isId,
    ) ||
    ![value.permissionVersion, value.snapshotVersion, value.revision].every(isVersion) ||
    !Number.isSafeInteger(value.scheduledAt) ||
    value.scheduledAt < 0 ||
    value.scheduledAt > 8_640_000_000_000_000 ||
    typeof value.source !== "string" ||
    !value.source.length ||
    value.source.length > MAX_SCRIPT_LENGTH ||
    !["javascript", "typescript"].includes(value.language) ||
    !exact(value.range, ["start", "end"]) ||
    !validAddress(value.range.start) ||
    !validAddress(value.range.end)
  )
    return undefined;
  const { start, end } = value.range;
  const rows = end.row - start.row + 1;
  const columns = end.column - start.column + 1;
  if (rows < 1 || columns < 1 || rows * columns > MAX_CELLS) return undefined;
  return structuredClone(value);
}

// Align with the host's plain numeric selection contract. Hidden, computed and decorated cells
// are outside the background grant, even when the synchronized actor can edit the document.
export function readPlainNumberCells(workbook, { sheetId, range: { start, end } }) {
  const sheet = workbook.sheets.get(sheetId);
  if (
    !sheet ||
    sheet.properties.hidden ||
    sheet.properties.protected ||
    sheet.dashboard ||
    sheet.filter ||
    [
      sheet.tables,
      sheet.pivotTables,
      sheet.mergedCells,
      sheet.dataValidations,
      sheet.duplicateRules,
      sheet.outlineGroups,
      sheet.conditionalFormats,
      sheet.subtotalMetadata,
    ].some((items) => items?.length)
  )
    return undefined;

  const cells = [];
  for (let row = start.row; row <= end.row; row += 1) {
    if (getRowHeight(sheet, row) <= 0) return undefined;
    for (let column = start.column; column <= end.column; column += 1) {
      const address = { row, column };
      const cell = getCell(sheet, address);
      if (
        getColumnWidth(sheet, column) <= 0 ||
        cell?.content?.kind !== "literal" ||
        !Number.isFinite(cell.content.value) ||
        cell.style ||
        cell.namedStyle ||
        cell.hyperlink ||
        cell.note ||
        cell.sparkline ||
        cell.threadedComments?.length
      )
        return undefined;
      cells.push({ address, value: cell.content.value });
    }
  }
  return cells;
}
