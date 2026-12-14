import type { CellNumberFormat } from "@sheetcraft/core/style";
import { readNativeValue } from "./pivot-native-values.js";
import { cacheGroupFingerprint, readNativePivotGroups } from "./pivot-native-groups.js";
import type { FormulaValue } from "@sheetcraft/core/formula";
import { createWorkbookEvaluator, type Workbook } from "@sheetcraft/core/workbook";
import {
  buildPivotResult,
  getPivotTableSource,
  normalizePivotTable,
  parsePivotFormula,
  resolvePivotTableSource,
  type PivotCalculatedField,
  type PivotCalculatedItem,
  type SheetPivotTable,
} from "@sheetcraft/core/pivot-tables";
import {
  pivotCacheSourceFingerprint,
  primitivePivotValue,
  readPivotSharedItems,
  readPivotCacheRecords,
} from "./pivot-cache.js";
import { readNativePivotFilters } from "./pivot-native-filters.js";
import {
  attr,
  child,
  flag,
  nodes,
  parseRange,
  parseXml,
  PIVOT_EXT,
  pivotFingerprint,
  type XmlNode,
} from "./pivot-xml.js";
import { xlsxPivotTableStyleId } from "./table-styles.js";
import { restoreCachedLeafPivotLayout } from "./pivot-cached-leaf-layout.js";

function requiresBoundTable(root: XmlNode, cacheRoot: XmlNode): boolean {
  const ext = nodes(child(root, "extLst").ext).find((ext) => attr(ext, "uri") === PIVOT_EXT);
  if (typeof ext?.metadata !== "string") return false;
  try {
    const data = JSON.parse(ext.metadata) as {
      version?: unknown;
      table?: { sourceTableId?: unknown };
      nativeFingerprint?: unknown;
      cacheSourceFingerprint?: unknown;
    };
    return (
      data.version === 1 &&
      typeof data.table?.sourceTableId === "string" &&
      !!data.table.sourceTableId.trim() &&
      data.nativeFingerprint === pivotFingerprint(root) &&
      data.cacheSourceFingerprint === pivotCacheSourceFingerprint(cacheRoot)
    );
  } catch {
    return false;
  }
}
function nativeSource(
  workbook: Workbook,
  cacheRoot: XmlNode,
  headers: string[],
  boundTableRequired: boolean,
): Pick<SheetPivotTable, "sourceSheetId" | "sourceTableId" | "source" | "consolidation"> {
  const source = child(cacheRoot, "cacheSource");
  const sheetNamed = (name: string) => {
    const sheet = [...workbook.sheets.values()].find((sheet) => sheet.name === name);
    if (!sheet) throw new Error("Missing pivot source worksheet.");
    return sheet;
  };
  if (attr(source, "type") === "worksheet") {
    const worksheet = child(source, "worksheetSource");
    const name = attr(worksheet, "name");
    if (name) {
      const sheetName = attr(worksheet, "sheet");
      const tables = [...workbook.sheets.values()].flatMap((sheet) =>
        (sheet.tables ?? [])
          .filter((table) => table.name.toLowerCase() === name.toLowerCase())
          .map((table) => ({ sheet, table })),
      );
      if (tables.length) {
        if (tables.length !== 1) throw new Error("Ambiguous pivot source table.");
        const { sheet, table } = tables[0]!;
        if (!table.headerRow || (sheetName && sheet.name !== sheetName))
          throw new Error("Invalid pivot source table.");
        return {
          sourceSheetId: sheet.id,
          // Native table IDs are rewritten on export; the imported table is authoritative.
          sourceTableId: table.id,
          source: {
            start: { ...table.range.start },
            end: { ...table.range.end, row: table.range.end.row - (table.totalRow ? 1 : 0) },
          },
        };
      }
      // A matching own binding cannot turn into an identically named defined range.
      if (boundTableRequired) throw new Error("Missing bound pivot source table.");
      const definition = [...workbook.definedNames.values()].find(
        (definition) => definition.name.toLowerCase() === name.toLowerCase(),
      );
      if (definition)
        return {
          sourceSheetId: definition.reference.sheetId,
          source: { start: definition.reference.start, end: definition.reference.end },
        };
      throw new Error("Unsupported pivot named source.");
    }
    return {
      sourceSheetId: sheetNamed(attr(worksheet, "sheet")).id,
      source: parseRange(attr(worksheet, "ref")),
    };
  }
  if (attr(source, "type") !== "consolidation") throw new Error("Unsupported pivot source.");
  const consolidation = child(source, "consolidation");
  const pages = nodes(child(consolidation, "pages").page).map((page) =>
    nodes(page.pageItem).map((item) => attr(item, "name")),
  );
  const count = headers.length - 3;
  if (count < 0 || count > 4) throw new Error("Unsupported consolidation pages.");
  const autoPage = flag(consolidation, "autoPage");
  const ranges = nodes(child(consolidation, "rangeSets").rangeSet).map((range, index) => {
    const pageItems = Array.from({ length: count }, (_, page) => {
      const item = pages[page]?.[Number(attr(range, `i${page + 1}`, "-1"))];
      if (item !== undefined) return item;
      if (autoPage && count === 1) return `Item${index + 1}`;
      throw new Error("Invalid consolidation page assignment.");
    });
    return {
      sheetId: sheetNamed(attr(range, "sheet")).id,
      range: parseRange(attr(range, "ref")),
      label: pageItems[0] ?? `Area ${index + 1}`,
      pageItems,
    };
  });
  if (!ranges.length) throw new Error("Empty consolidation source.");
  return {
    sourceSheetId: ranges[0]!.sheetId,
    source: ranges[0]!.range,
    consolidation: {
      labels: headers,
      ranges,
      pageFields: { mode: autoPage ? "single" : "custom", count },
    },
  };
}
function restoreMetadata(
  root: XmlNode,
  cacheRoot: XmlNode,
  workbook: Workbook,
  native: SheetPivotTable,
): SheetPivotTable {
  const ext = nodes(child(root, "extLst").ext).find((ext) => attr(ext, "uri") === PIVOT_EXT);
  if (!ext || typeof ext.metadata !== "string") return native;
  try {
    const data = JSON.parse(ext.metadata) as {
      version?: unknown;
      nativeFingerprint?: string;
      cacheGroupFingerprint?: string;
      cacheSourceFingerprint?: string;
      table?: SheetPivotTable;
      bindings?: Record<string, string>;
    };
    if (
      data.version !== 1 ||
      !data.table ||
      !data.bindings ||
      data.nativeFingerprint !== pivotFingerprint(root) ||
      (data.cacheSourceFingerprint !== undefined &&
        data.cacheSourceFingerprint !== pivotCacheSourceFingerprint(cacheRoot)) ||
      (data.table.sourceTableId !== undefined && data.cacheSourceFingerprint === undefined) ||
      (data.cacheGroupFingerprint !== undefined
        ? data.cacheGroupFingerprint !== cacheGroupFingerprint(cacheRoot)
        : !!native.groups?.length)
    )
      return native;
    const remap = (id: string) => {
      const sheet = [...workbook.sheets.values()].find(
        (sheet) => sheet.name === data.bindings![id],
      );
      if (!sheet) throw new Error("Missing metadata source.");
      return sheet.id;
    };
    const restored = normalizePivotTable({
      ...data.table,
      sourceSheetId: remap(data.table.sourceSheetId),
      ...(data.table.sourceTableId !== undefined
        ? {
            // Native identity wins; source remains the last-refresh rectangle.
            sourceTableId: native.sourceTableId,
          }
        : {}),
      ...(data.table.consolidation
        ? {
            consolidation: {
              ...data.table.consolidation,
              ranges: data.table.consolidation.ranges.map((area) => ({
                ...area,
                sheetId: remap(area.sheetId),
              })),
            },
          }
        : {}),
    });
    // External edits to the native axes/source/layout take precedence over stale extension data.
    const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
    const width =
      native.dataCache?.headers.length ??
      native.consolidation?.labels.length ??
      (native.source ? native.source.end.column - native.source.start.column + 1 : 0);
    const valueSignatures = (table: SheetPivotTable) => {
      const calcBase = Math.max(width, ...(table.groups?.map((group) => group.field + 1) ?? [0]));
      return table.values.map((value) => ({
        aggregate: value.aggregate,
        target:
          value.calculatedField !== undefined
            ? `calc:${value.calculatedField.trim().toLowerCase()}`
            : table.calculatedFields && value.field >= calcBase
              ? `calc:${(table.calculatedFields[value.field - calcBase]?.name ?? "").trim().toLowerCase()}`
              : `field:${value.field}`,
      }));
    };
    const normFormula = (formula: string) => formula.trim().replace(/^=\s*/, "");
    const calcFieldSignatures = (fields: PivotCalculatedField[] | undefined) =>
      (fields ?? []).map((cf) => ({
        name: cf.name.trim().toLowerCase(),
        formula: normFormula(cf.formula),
        ...(cf.numberFormat ? { numberFormat: cf.numberFormat } : {}),
      }));
    const calcItemSignatures = (items: PivotCalculatedItem[] | undefined) =>
      (items ?? []).map((item) => ({
        field: item.field,
        name: item.name.trim().toLowerCase(),
        formula: normFormula(item.formula),
        ...(item.solveOrder !== undefined ? { solveOrder: item.solveOrder } : {}),
      }));
    if (
      !same(restored.rowFields, native.rowFields) ||
      !same(restored.columnFields, native.columnFields) ||
      Boolean(restored.dataOnRows) !== Boolean(native.dataOnRows) ||
      (native.dataOnRows &&
        (restored.dataPosition ?? restored.rowFields.length) !==
          (native.dataPosition ?? native.rowFields.length)) ||
      !same(valueSignatures(restored), valueSignatures(native)) ||
      !same(
        calcFieldSignatures(restored.calculatedFields),
        calcFieldSignatures(native.calculatedFields),
      ) ||
      !same(
        calcItemSignatures(restored.calculatedItems),
        calcItemSignatures(native.calculatedItems),
      ) ||
      (data.table.sourceTableId === undefined) !== (native.sourceTableId === undefined) ||
      !(restored.sourceTableId !== undefined && restored.source && native.source
        ? restored.source.start.column === native.source.start.column &&
          restored.source.end.column === native.source.end.column
        : same(restored.source, native.source)) ||
      restored.sourceSheetId !== native.sourceSheetId
    )
      return native;
    restored.dataCache = native.dataCache;
    const result = buildPivotResult(workbook, restored, { useCache: true });
    if (
      restored.anchor.row + result.headerStart !==
        parseRange(attr(child(root, "location"), "ref")).start.row ||
      restored.anchor.column !== parseRange(attr(child(root, "location"), "ref")).start.column
    )
      return native;
    return restored;
  } catch {
    return native;
  }
}
export function readPivotTable(
  workbook: Workbook,
  definitionBytes: Uint8Array,
  cacheBytes: Uint8Array,
  id: string,
  recordsBytes?: Uint8Array,
  reportSheetId?: string,
  readNumberFormat?: (id: number) => CellNumberFormat | undefined,
): { table: SheetPivotTable; cachedLeafLayout: boolean } {
  const root = child(parseXml(definitionBytes), "pivotTableDefinition");
  const cacheRoot = child(parseXml(cacheBytes), "pivotCacheDefinition");
  if ("cacheHierarchies" in cacheRoot) throw new Error("Unsupported pivot cache hierarchy.");
  const cacheFields = nodes(child(cacheRoot, "cacheFields").cacheField);
  const cache = readPivotSharedItems(cacheBytes, workbook.dateSystem);
  const groups = readNativePivotGroups(cacheRoot, workbook.dateSystem);
  const calculatedFields: PivotCalculatedField[] = [];
  const calcFieldByCacheIndex = new Map<number, string>();
  for (const [index, field] of cacheFields.entries()) {
    const rawFormula = attr(field, "formula");
    if (rawFormula === "") continue;
    if (attr(field, "databaseField", "1") !== "0")
      throw new Error("Unsupported non-virtual calculated cache field.");
    const name = attr(field, "name");
    const trimmed = rawFormula.trim();
    const formula = trimmed.startsWith("=") ? trimmed : `=${trimmed}`;
    parsePivotFormula(formula);
    const formatId = Number(attr(field, "numFmtId", "0"));
    const numberFormat = formatId > 0 ? readNumberFormat?.(formatId) : undefined;
    calculatedFields.push({
      name,
      formula,
      ...(numberFormat ? { numberFormat } : {}),
    });
    calcFieldByCacheIndex.set(index, name);
  }
  const fields = nodes(child(root, "pivotFields").pivotField);
  const source = nativeSource(
    workbook,
    cacheRoot,
    cache.databaseHeaders,
    requiresBoundTable(root, cacheRoot),
  );
  const locationNode = child(root, "location");
  const location = parseRange(attr(locationNode, "ref"));
  const rawTokens = (tag: string) =>
    nodes(child(root, tag).field).map((field) => Number(attr(field, "x", "-1")));
  const rawRowTokens = rawTokens("rowFields");
  const rawColTokens = rawTokens("colFields");
  const rowFields = rawRowTokens.filter((field) => field !== -2);
  const columnFields = rawColTokens.filter((field) => field !== -2);
  const dataOnRows = flag(root, "dataOnRows") || rawRowTokens.includes(-2);
  const rowDataTokenIdx = rawRowTokens.indexOf(-2);
  const rawDataPosAttr = attr(root, "dataPosition") || attr(locationNode, "dataPosition");
  const parsedDataPos = rawDataPosAttr !== "" ? Number(rawDataPosAttr) : undefined;
  const dataPosition = dataOnRows
    ? rowDataTokenIdx >= 0
      ? rowDataTokenIdx
      : parsedDataPos !== undefined &&
          Number.isInteger(parsedDataPos) &&
          parsedDataPos >= 0 &&
          parsedDataPos <= rowFields.length
        ? parsedDataPos
        : undefined
    : undefined;
  const readValues = (
    field: number,
  ): { values: FormulaValue[]; hidden: boolean; itemValues: FormulaValue[] } => {
    if (
      !Number.isInteger(field) ||
      field < 0 ||
      field >= cache.headers.length ||
      calcFieldByCacheIndex.has(field)
    )
      throw new Error("Invalid pivot field.");
    const members = groups.find((group) => group.field === field)?.labels ?? cache.shared[field]!;
    const items = nodes(child(fields[field] ?? {}, "items").item).filter((item) =>
      ["", "data"].includes(attr(item, "t")),
    );
    const values: FormulaValue[] = [];
    const itemValues: FormulaValue[] = [];
    let hidden = false;
    for (const item of items) {
      const index = Number(attr(item, "x", "-1"));
      if (index < 0 || index >= members.length) throw new Error("Invalid pivot member.");
      const value = members[index]!;
      itemValues.push(value);
      if (flag(item, "h")) hidden = true;
      else values.push(value);
    }
    return { values, hidden, itemValues };
  };
  const filters = nodes(child(root, "pageFields").pageField).map((page) => {
    const field = Number(attr(page, "fld", "-1"));
    const selection = readValues(field);
    const item = attr(page, "item");
    if (item !== "") {
      const value = selection.itemValues[Number(item)];
      if (value === undefined) throw new Error("Invalid page selection.");
      return { field, all: false, values: [primitivePivotValue(value)] };
    }
    return {
      field,
      all: !selection.hidden,
      values: selection.hidden ? selection.values.map(primitivePivotValue) : [],
    };
  });
  const baseMembers = cache.headers.map((_, index) => {
    if (calcFieldByCacheIndex.has(index)) return [];
    const items = readValues(index).itemValues;
    return items.length
      ? items
      : (groups.find((group) => group.field === index)?.labels ?? cache.shared[index]!);
  });
  const values = nodes(child(root, "dataFields").dataField).map((field) => {
    const index = Number(attr(field, "fld", "-1"));
    const calcName = calcFieldByCacheIndex.get(index);
    const value = readNativeValue(field, baseMembers);
    const formatId = Number(attr(field, "numFmtId", "0"));
    const type = value.display?.type;
    const format =
      readNumberFormat?.(formatId) ??
      (formatId === 0 && type && (type.startsWith("percent") || type === "percentDiff")
        ? { kind: "custom" as const, code: "General" }
        : undefined);
    return {
      field: index,
      ...(calcName !== undefined ? { calculatedField: calcName } : {}),
      ...value,
      ...(format ? { numberFormat: format } : {}),
      caption: attr(field, "name", cache.headers[index] ?? "Value"),
    };
  });
  const rawCalcItems = nodes(child(cacheRoot, "calculatedItems").calculatedItem);
  const calcItemNodes = rawCalcItems.length
    ? rawCalcItems
    : nodes(child(root, "calculatedItems").calculatedItem);
  const calculatedItems: PivotCalculatedItem[] = calcItemNodes.map((ci) => {
    const field = Number(attr(ci, "field", "-1"));
    if (
      !Number.isInteger(field) ||
      field < 0 ||
      field >= cache.headers.length ||
      calcFieldByCacheIndex.has(field)
    )
      throw new Error("Invalid calculated item field.");
    const rawFormula = attr(ci, "formula");
    const trimmed = rawFormula.trim();
    if (!trimmed) throw new Error("Missing calculated item formula.");
    const formula = trimmed.startsWith("=") ? trimmed : `=${trimmed}`;
    parsePivotFormula(formula);
    const solveAttr = attr(ci, "solveOrder");
    const solveOrder = solveAttr !== "" ? Number(solveAttr) : undefined;
    let itemName = attr(ci, "name");
    if (!itemName) {
      const refs = nodes(child(child(ci, "pivotArea"), "references").reference);
      const ref = refs.find((r) => Number(attr(r, "field", "-1")) === field) ?? refs[0];
      const xIndex = ref ? Number(attr(child(ref, "x"), "v", "-1")) : -1;
      const members =
        groups.find((group) => group.field === field)?.labels ?? cache.shared[field] ?? [];
      const resolved = members[xIndex];
      if (typeof resolved !== "string" || !resolved.trim())
        throw new Error("Invalid calculated item reference.");
      itemName = resolved;
    }
    return {
      field,
      name: itemName,
      formula,
      ...(solveOrder !== undefined ? { solveOrder } : {}),
    };
  });
  const compact = flag(root, "compact", true);
  const outline = flag(root, "outline");
  const style = child(root, "pivotTableStyleInfo");
  const rowField = fields[rowFields[0] ?? -1] ?? {};
  const table: SheetPivotTable = {
    id,
    ...(groups.length ? { groups } : {}),
    ...(calculatedFields.length ? { calculatedFields } : {}),
    ...(calculatedItems.length ? { calculatedItems } : {}),
    ...(recordsBytes
      ? {
          dataCache: {
            headers: cache.databaseHeaders,
            records: readPivotCacheRecords(recordsBytes, cache, workbook.dateSystem),
          },
        }
      : {}),
    name: attr(root, "name", "PivotTable"),
    ...source,
    anchor: {
      ...location.start,
      row: Math.max(0, location.start.row - (filters.length ? filters.length + 1 : 0)),
    },
    outputRange: {
      start: {
        ...location.start,
        row: Math.max(0, location.start.row - (filters.length ? filters.length + 1 : 0)),
      },
      end: location.end,
    },
    rowFields,
    columnFields,
    values,
    filters,
    ...(dataOnRows ? { dataOnRows: true } : {}),
    ...(dataPosition !== undefined ? { dataPosition } : {}),
    rowTotals: flag(root, "colGrandTotals", true),
    columnTotals: flag(root, "rowGrandTotals", true),
    includeHidden: true,
    sort: "source",
    totalLabel: attr(root, "grandTotalCaption", "Grand Total"),
    // missingCaption is a data-cell replacement, not the name of a blank axis member.
    emptyLabel: "(blank)",
    styleId: xlsxPivotTableStyleId(attr(style, "name")),
    reportLayout: {
      rowLabel: attr(root, "rowHeaderCaption", "Row Labels"),
      columnLabel: attr(root, "colHeaderCaption", "Column Labels"),
      allLabel: "(All)",
      multipleLabel: "(Multiple Items)",
    },
    presentation: {
      layout: compact ? "compact" : outline ? "outline" : "tabular",
      subtotals: flag(rowField, "defaultSubtotal", true)
        ? flag(rowField, "subtotalTop", true)
          ? "top"
          : "bottom"
        : "off",
      repeatLabels:
        rowFields.length > 0 &&
        rowFields.every((field) => {
          const extension = nodes(child(fields[field] ?? {}, "extLst").ext).find(
            (ext) => attr(ext, "uri") === "{2946ED86-A175-432a-8AC1-64E0C546D7DE}",
          );
          return extension ? flag(child(extension, "pivotField"), "fillDownLabels") : false;
        }),
      blankRows: flag(rowField, "insertBlankRow"),
      rowHeaders: flag(style, "showRowHeaders", true),
      columnHeaders: flag(style, "showColHeaders", true),
      bandedRows: flag(style, "showRowStripes"),
      bandedColumns: flag(style, "showColStripes"),
    },
  };
  for (const [axis, indices] of [
    ["rows", rowFields],
    ["columns", columnFields],
  ] as const) {
    for (const field of indices) {
      const selection = readValues(field);
      if (selection.hidden)
        (table.axisFilters ??= []).push({
          axis,
          field,
          values: selection.values.map(primitivePivotValue),
        });
      const definition = fields[field] ?? {};
      const order = attr(definition, "sortType", "manual");
      if (order === "ascending" || order === "descending") {
        const reference = nodes(
          child(child(child(definition, "autoSortScope"), "pivotArea"), "references").reference,
        ).find((reference) => attr(reference, "field") === "4294967294");
        const measure = reference ? Number(attr(nodes(reference.x)[0] ?? {}, "v", "0")) : undefined;
        (table.sortFields ??= []).push({
          axis,
          field,
          order,
          ...(measure === undefined ? {} : { measure }),
        });
      }
    }
  }
  readNativePivotFilters(root, table, workbook.dateSystem, cache);
  const normalized = normalizePivotTable(table);
  // Validate actual sources without replacing the already cached worksheet results.
  const width =
    normalized.consolidation?.labels.length ??
    (normalized.sourceTableId !== undefined
      ? resolvePivotTableSource(workbook, normalized).headers.length
      : normalized.source
        ? normalized.source.end.column - normalized.source.start.column + 1
        : 0);
  if (width !== cache.databaseHeaders.length) throw new Error("Pivot source fields changed.");
  if (!normalized.dataCache) getPivotTableSource(workbook, normalized);
  const restored = restoreMetadata(root, cacheRoot, workbook, normalized);
  let cachedLeafLayout = false;
  if (reportSheetId)
    try {
      cachedLeafLayout = restoreCachedLeafPivotLayout(
        workbook,
        reportSheetId,
        restored,
        root,
        cacheBytes,
        restored !== normalized,
      );
    } catch {
      // Keep a valid native report/cache when chart-layout proof cannot be rebuilt.
    }
  if (restored.dataCache && !restored.resultLayout) {
    // Offer drill-through only when our rebuilt layout agrees with the imported displayed cells.
    // External clients may retain manual ordering/layouts that this model cannot reproduce.
    try {
      const result = buildPivotResult(workbook, restored, { useCache: true });
      if (
        reportSheetId &&
        restored.outputRange &&
        result.matrix.length === restored.outputRange.end.row - restored.anchor.row + 1 &&
        result.matrix[0]?.length === restored.outputRange.end.column - restored.anchor.column + 1
      ) {
        const evaluator = createWorkbookEvaluator(workbook, reportSheetId);
        const norm = (value: unknown) => (value === "" ? null : value);
        const matches = result.matrix.every((row, rowIndex) =>
          row.every(
            (value, column) =>
              JSON.stringify(norm(value)) ===
              JSON.stringify(
                norm(
                  evaluator.getComputedValue({
                    row: restored.anchor.row + rowIndex,
                    column: restored.anchor.column + column,
                  }),
                ),
              ),
          ),
        );
        if (matches)
          restored.resultLayout = {
            labelColumns: result.rowLabelColumns,
            dataRows: result.dataRows,
            rowLabels: result.rowLabels,
            headerRows: result.headerRows,
            rowFieldIndices: result.rowFieldIndices,
            ...(result.rowMeasureIndices ? { rowMeasureIndices: result.rowMeasureIndices } : {}),
            valueRows: result.rowMembers.flatMap((members, row) => (members === null ? [] : [row])),
            seriesLabels: result.seriesLabels,
          };
      }
    } catch {
      /* Keep the native report and cache available for a subsequent explicit refresh. */
    }
  }
  return { table: restored, cachedLeafLayout };
}
