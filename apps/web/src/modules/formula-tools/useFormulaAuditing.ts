import { computed, ref, shallowRef } from "vue";
import { getCellAddressLabel } from "@sheetcraft/core/coordinates";
import {
  isFormulaError,
  traceFormulaDependents,
  traceFormulaPrecedents,
  type FormulaAuditResult,
} from "@sheetcraft/core/formula";
import { formatComputedValueForDisplay } from "@sheetcraft/core/input";
import {
  getActiveSheet,
  getCellContent,
  type CellAddress,
  type CellRange,
  type Sheet,
  type SheetEvaluator,
  type Workbook,
} from "@sheetcraft/core/workbook";
import { useAppI18n } from "../../shared/i18n";
import { resolveRangeReference } from "../../shared/range-reference/formatRangeReference";
import type { FormulaAuditingMessageKey } from "./formula-tools-messages";
import { formulaAuditingEnUS } from "./formula-tools-messages.en-US";
import { formulaAuditingZhCN } from "./formula-tools-messages.zh-CN";

export type FormulaAuditDirection = "precedents" | "dependents";

export type FormulaAuditArrow = Readonly<{
  id: string;
  direction: FormulaAuditDirection;
  fromCell: CellAddress;
  toCell: CellAddress;
  sourceRange?: CellRange;
  isError: boolean;
  crossSheet: boolean;
  externalSheetId?: string;
  externalSheetName?: string;
  externalRange?: CellRange;
}>;

export type WatchWindowEntry = Readonly<{
  id: string;
  sheetId: string;
  address: CellAddress;
}>;

export type WatchWindowRow = Readonly<{
  id: string;
  sheetId: string;
  sheetName: string;
  address: CellAddress;
  cellLabel: string;
  name: string;
  value: string;
  formula: string;
  hasError: boolean;
}>;

const MAX_RANGE_SCAN_CELLS = 256;
const MAX_WATCH_ADD_CELLS = 250;

function cellKey(address: CellAddress): string {
  return `${address.row}:${address.column}`;
}

function normalizeRange(range: CellRange): CellRange {
  return {
    start: {
      row: Math.min(range.start.row, range.end.row),
      column: Math.min(range.start.column, range.end.column),
    },
    end: {
      row: Math.max(range.start.row, range.end.row),
      column: Math.max(range.start.column, range.end.column),
    },
  };
}

function isSingleCellRange(range: CellRange): boolean {
  return range.start.row === range.end.row && range.start.column === range.end.column;
}

function isAddressInRange(address: CellAddress, range: CellRange): boolean {
  return (
    address.row >= range.start.row &&
    address.row <= range.end.row &&
    address.column >= range.start.column &&
    address.column <= range.end.column
  );
}

function rangeCellCount(range: CellRange): number {
  const normalized = normalizeRange(range);
  return (
    (normalized.end.row - normalized.start.row + 1) *
    (normalized.end.column - normalized.start.column + 1)
  );
}

function formatRangeKey(range: CellRange): string {
  const normalized = normalizeRange(range);
  return `${normalized.start.row}:${normalized.start.column}-${normalized.end.row}:${normalized.end.column}`;
}

/** Reactive localized message lookup for Formula Auditing UI without modifying app catalogs. */
export function useFormulaAuditingMessages() {
  const { locale } = useAppI18n();

  function tAuditing(
    key: FormulaAuditingMessageKey,
    params?: Record<string, string | number>,
  ): string {
    const table = locale.value === "zh-CN" ? formulaAuditingZhCN : formulaAuditingEnUS;
    let message = table[key];
    if (!params) return message;
    for (const [paramKey, paramValue] of Object.entries(params)) {
      message = message.replaceAll(`{${paramKey}}`, String(paramValue));
    }
    return message;
  }

  return { tAuditing };
}

/** Manages formula tracer arrows per sheet, Show Formulas toggle state, Evaluate Formula dialog, and Watch Window entries. */
export function useFormulaAuditing(options: {
  getWorkbook: () => Workbook;
  getRevision?: () => number;
  getSelection: () => { address: CellAddress; range: CellRange };
  getSheetEvaluator: (sheetId?: string) => SheetEvaluator;
  onNavigate?: (target: { sheetId: string; address: CellAddress }) => void;
}) {
  const precedentDepthsBySheet = ref<Record<string, Record<string, number>>>({});
  const dependentDepthsBySheet = ref<Record<string, Record<string, number>>>({});
  const showFormulasBySheet = ref<Record<string, boolean>>({});
  const evaluateDialogVisible = ref(false);
  const watchWindowVisible = ref(false);
  const watchEntries = shallowRef<readonly WatchWindowEntry[]>([]);

  function resolveEvaluator(workbook: Workbook, sheetId: string): SheetEvaluator | undefined {
    const base = options.getSheetEvaluator(sheetId);
    return base?.forSheet?.(sheetId) ?? (sheetId === workbook.activeSheetId ? base : undefined);
  }

  function isCellInError(workbook: Workbook, sheetId: string, address: CellAddress): boolean {
    const evaluator = resolveEvaluator(workbook, sheetId);
    return Boolean(evaluator && isFormulaError(evaluator.getComputedValue(address)));
  }

  function isRangeInError(workbook: Workbook, sheetId: string, range: CellRange): boolean {
    const sheet = workbook.sheets.get(sheetId);
    const evaluator = resolveEvaluator(workbook, sheetId);
    if (!sheet || !evaluator) return false;
    const normalized = normalizeRange(range);
    if (rangeCellCount(normalized) <= MAX_RANGE_SCAN_CELLS) {
      for (let row = normalized.start.row; row <= normalized.end.row; row += 1) {
        for (let column = normalized.start.column; column <= normalized.end.column; column += 1) {
          if (isFormulaError(evaluator.getComputedValue({ row, column }))) return true;
        }
      }
      return false;
    }
    for (const key of sheet.cells.keys()) {
      const [rowText, colText] = key.split(":");
      const address = { row: Number(rowText), column: Number(colText) };
      if (
        isAddressInRange(address, normalized) &&
        isFormulaError(evaluator.getComputedValue(address))
      ) {
        return true;
      }
    }
    for (const projection of evaluator.getSpillProjections?.() ?? []) {
      if (isAddressInRange(projection.address, normalized) && isFormulaError(projection.value)) {
        return true;
      }
    }
    return false;
  }

  function collectFormulaCellsInRange(sheet: Sheet, range: CellRange): CellAddress[] {
    const normalized = normalizeRange(range);
    const addresses: CellAddress[] = [];
    if (rangeCellCount(normalized) <= MAX_RANGE_SCAN_CELLS) {
      for (let row = normalized.start.row; row <= normalized.end.row; row += 1) {
        for (let column = normalized.start.column; column <= normalized.end.column; column += 1) {
          const address = { row, column };
          if (getCellContent(sheet, address)?.kind === "formula") {
            addresses.push(address);
          }
        }
      }
      return addresses;
    }
    for (const [key, cell] of sheet.cells) {
      if (cell.content?.kind !== "formula") continue;
      const [rowText, colText] = key.split(":");
      const address = { row: Number(rowText), column: Number(colText) };
      if (isAddressInRange(address, normalized)) {
        addresses.push(address);
      }
    }
    return addresses;
  }

  function resolveArrowsForSheet(
    workbook: Workbook,
    sheetId: string,
    precedentRoots: Readonly<Record<string, number>> | undefined,
    dependentRoots: Readonly<Record<string, number>> | undefined,
  ): FormulaAuditArrow[] {
    const sheet = workbook.sheets.get(sheetId);
    if (!sheet) return [];
    const evaluator = resolveEvaluator(workbook, sheetId);
    const arrows: FormulaAuditArrow[] = [];
    const seenEdgeIds = new Set<string>();

    const pushArrow = (arrow: FormulaAuditArrow): void => {
      if (seenEdgeIds.has(arrow.id)) return;
      seenEdgeIds.add(arrow.id);
      arrows.push(arrow);
    };

    const appendTraceResult = (
      direction: FormulaAuditDirection,
      originAddress: CellAddress,
      result: FormulaAuditResult,
      queueNext: (address: CellAddress) => void,
    ): void => {
      const originIsError = isCellInError(workbook, sheetId, originAddress);
      for (const target of result.targets) {
        const normalizedRange = normalizeRange(target.range);
        if (target.isExternal) {
          const targetIsError =
            result.hasError ||
            originIsError ||
            isRangeInError(workbook, target.sheetId, normalizedRange);
          const id = `${direction}:ext:${cellKey(originAddress)}:${target.sheetId}:${formatRangeKey(normalizedRange)}`;
          pushArrow({
            id,
            direction,
            fromCell: originAddress,
            toCell: originAddress,
            isError: targetIsError,
            crossSheet: true,
            externalSheetId: target.sheetId,
            externalSheetName: target.sheetName,
            externalRange: normalizedRange,
          });
          continue;
        }

        const anchor = target.address ?? normalizedRange.start;
        if (direction === "precedents") {
          const sourceIsError =
            result.hasError || originIsError || isRangeInError(workbook, sheetId, normalizedRange);
          const id = `precedents:${cellKey(anchor)}:${formatRangeKey(normalizedRange)}->${cellKey(originAddress)}`;
          pushArrow({
            id,
            direction,
            fromCell: anchor,
            toCell: originAddress,
            ...(isSingleCellRange(normalizedRange) ? {} : { sourceRange: normalizedRange }),
            isError: sourceIsError,
            crossSheet: false,
          });
          for (const nestedCell of collectFormulaCellsInRange(sheet, normalizedRange)) {
            queueNext(nestedCell);
          }
        } else {
          const targetIsError =
            result.hasError || originIsError || isCellInError(workbook, sheetId, anchor);
          const id = `dependents:${cellKey(originAddress)}->${cellKey(anchor)}`;
          pushArrow({
            id,
            direction,
            fromCell: originAddress,
            toCell: anchor,
            isError: targetIsError,
            crossSheet: false,
          });
          queueNext(anchor);
        }
      }
    };

    for (const [rootKey, depth] of Object.entries(precedentRoots ?? {})) {
      const [rowText, colText] = rootKey.split(":");
      const rootAddress: CellAddress = { row: Number(rowText), column: Number(colText) };
      let frontier: CellAddress[] = [rootAddress];
      const visited = new Set<string>([rootKey]);
      for (let level = 1; level <= depth && frontier.length > 0; level += 1) {
        const nextFrontier: CellAddress[] = [];
        for (const current of frontier) {
          const result = traceFormulaPrecedents(workbook, sheetId, current, evaluator);
          appendTraceResult("precedents", current, result, (candidate) => {
            const key = cellKey(candidate);
            if (visited.has(key)) return;
            visited.add(key);
            nextFrontier.push(candidate);
          });
        }
        frontier = nextFrontier;
      }
    }

    for (const [rootKey, depth] of Object.entries(dependentRoots ?? {})) {
      const [rowText, colText] = rootKey.split(":");
      const rootAddress: CellAddress = { row: Number(rowText), column: Number(colText) };
      let frontier: CellAddress[] = [rootAddress];
      const visited = new Set<string>([rootKey]);
      for (let level = 1; level <= depth && frontier.length > 0; level += 1) {
        const nextFrontier: CellAddress[] = [];
        for (const current of frontier) {
          const result = traceFormulaDependents(workbook, sheetId, current, evaluator);
          appendTraceResult("dependents", current, result, (candidate) => {
            const key = cellKey(candidate);
            if (visited.has(key)) return;
            visited.add(key);
            nextFrontier.push(candidate);
          });
        }
        frontier = nextFrontier;
      }
    }

    return arrows;
  }

  const activeSheetId = computed(() => {
    void options.getRevision?.();
    return getActiveSheet(options.getWorkbook()).id;
  });

  const activeArrows = computed<readonly FormulaAuditArrow[]>(() => {
    void options.getRevision?.();
    const workbook = options.getWorkbook();
    const sheetId = getActiveSheet(workbook).id;
    return resolveArrowsForSheet(
      workbook,
      sheetId,
      precedentDepthsBySheet.value[sheetId],
      dependentDepthsBySheet.value[sheetId],
    );
  });

  const hasArrows = computed(() => activeArrows.value.length > 0);

  const showFormulas = computed(() => {
    const sheetId = activeSheetId.value;
    return Boolean(showFormulasBySheet.value[sheetId]);
  });

  function getShowFormulasForSheet(sheetId: string): boolean {
    return Boolean(showFormulasBySheet.value[sheetId]);
  }

  function setShowFormulas(enabled: boolean, sheetId?: string): void {
    const targetSheetId = sheetId ?? getActiveSheet(options.getWorkbook()).id;
    showFormulasBySheet.value = {
      ...showFormulasBySheet.value,
      [targetSheetId]: enabled,
    };
  }

  function toggleShowFormulas(sheetId?: string): boolean {
    const targetSheetId = sheetId ?? getActiveSheet(options.getWorkbook()).id;
    const next = !getShowFormulasForSheet(targetSheetId);
    setShowFormulas(next, targetSheetId);
    return next;
  }

  function traceStep(direction: FormulaAuditDirection, targetAddress?: CellAddress): boolean {
    const workbook = options.getWorkbook();
    const sheetId = getActiveSheet(workbook).id;
    const address = targetAddress ?? options.getSelection().address;
    const key = cellKey(address);
    const store = direction === "precedents" ? precedentDepthsBySheet : dependentDepthsBySheet;
    const sheetRoots = store.value[sheetId] ?? {};
    const currentDepth = sheetRoots[key] ?? 0;
    const currentArrows = resolveArrowsForSheet(
      workbook,
      sheetId,
      direction === "precedents" ? sheetRoots : undefined,
      direction === "dependents" ? sheetRoots : undefined,
    );
    const candidateRoots = { ...sheetRoots, [key]: currentDepth + 1 };
    const nextArrows = resolveArrowsForSheet(
      workbook,
      sheetId,
      direction === "precedents" ? candidateRoots : undefined,
      direction === "dependents" ? candidateRoots : undefined,
    );
    if (nextArrows.length <= currentArrows.length) {
      return false;
    }
    store.value = {
      ...store.value,
      [sheetId]: candidateRoots,
    };
    return true;
  }

  function tracePrecedents(targetAddress?: CellAddress): boolean {
    return traceStep("precedents", targetAddress);
  }

  function traceDependents(targetAddress?: CellAddress): boolean {
    return traceStep("dependents", targetAddress);
  }

  function removeArrows(sheetId?: string): void {
    const targetSheetId = sheetId ?? getActiveSheet(options.getWorkbook()).id;
    if (precedentDepthsBySheet.value[targetSheetId]) {
      const nextPrecedents = { ...precedentDepthsBySheet.value };
      delete nextPrecedents[targetSheetId];
      precedentDepthsBySheet.value = nextPrecedents;
    }
    if (dependentDepthsBySheet.value[targetSheetId]) {
      const nextDependents = { ...dependentDepthsBySheet.value };
      delete nextDependents[targetSheetId];
      dependentDepthsBySheet.value = nextDependents;
    }
  }

  function openEvaluateDialog(): void {
    evaluateDialogVisible.value = true;
  }

  function closeEvaluateDialog(): void {
    evaluateDialogVisible.value = false;
  }

  function toggleWatchWindow(visible?: boolean): boolean {
    watchWindowVisible.value = visible ?? !watchWindowVisible.value;
    return watchWindowVisible.value;
  }

  function findDefinedNameLabel(workbook: Workbook, sheetId: string, address: CellAddress): string {
    for (const entry of workbook.definedNames.values()) {
      if (entry.reference.sheetId !== sheetId) continue;
      if (isSingleCellRange(entry.reference) && isAddressInRange(address, entry.reference)) {
        return entry.name;
      }
    }
    return "";
  }

  function addWatch(referenceText?: string): { ok: boolean; added: number } {
    const workbook = options.getWorkbook();
    const activeSheet = getActiveSheet(workbook);
    let targetSheetId = activeSheet.id;
    let targetRange = options.getSelection().range;

    if (referenceText !== undefined) {
      const resolved = resolveRangeReference(workbook, referenceText, activeSheet.id);
      if (!resolved) return { ok: false, added: 0 };
      targetSheetId = resolved.sheetId;
      targetRange = resolved.range;
    }

    const normalized = normalizeRange(targetRange);
    const existingIds = new Set(watchEntries.value.map((entry) => entry.id));
    const additions: WatchWindowEntry[] = [];
    let count = 0;

    for (let row = normalized.start.row; row <= normalized.end.row; row += 1) {
      for (let column = normalized.start.column; column <= normalized.end.column; column += 1) {
        if (count >= MAX_WATCH_ADD_CELLS) break;
        count += 1;
        const address = { row, column };
        const id = `${targetSheetId}:${cellKey(address)}`;
        if (existingIds.has(id)) continue;
        existingIds.add(id);
        additions.push({ id, sheetId: targetSheetId, address });
      }
      if (count >= MAX_WATCH_ADD_CELLS) break;
    }

    if (additions.length > 0) {
      watchEntries.value = [...watchEntries.value, ...additions];
    }
    return { ok: true, added: additions.length };
  }

  function deleteWatch(id: string): void {
    watchEntries.value = watchEntries.value.filter((entry) => entry.id !== id);
  }

  function navigateToWatch(row: Pick<WatchWindowRow, "sheetId" | "address">): void {
    options.onNavigate?.({ sheetId: row.sheetId, address: { ...row.address } });
  }

  const watchRows = computed<readonly WatchWindowRow[]>(() => {
    void options.getRevision?.();
    const workbook = options.getWorkbook();
    return watchEntries.value.map((entry) => {
      const sheet = workbook.sheets.get(entry.sheetId);
      const cellLabel = getCellAddressLabel(entry.address);
      if (!sheet) {
        return {
          id: entry.id,
          sheetId: entry.sheetId,
          sheetName: "#REF!",
          address: entry.address,
          cellLabel,
          name: "",
          value: "#REF!",
          formula: "",
          hasError: true,
        };
      }
      const content = getCellContent(sheet, entry.address);
      const formula =
        content?.kind === "formula"
          ? content.formula.source.startsWith("=")
            ? content.formula.source
            : `=${content.formula.source}`
          : "";
      const evaluator = resolveEvaluator(workbook, sheet.id);
      const rawValue = evaluator?.getComputedValue(entry.address) ?? null;
      const value =
        rawValue === null && !content && !formula ? "" : formatComputedValueForDisplay(rawValue);
      return {
        id: entry.id,
        sheetId: sheet.id,
        sheetName: sheet.name,
        address: entry.address,
        cellLabel,
        name: findDefinedNameLabel(workbook, sheet.id, entry.address),
        value,
        formula,
        hasError: isFormulaError(rawValue),
      };
    });
  });

  return {
    activeArrows,
    hasArrows,
    showFormulas,
    evaluateDialogVisible,
    watchWindowVisible,
    watchEntries,
    watchRows,
    getShowFormulasForSheet,
    setShowFormulas,
    toggleShowFormulas,
    tracePrecedents,
    traceDependents,
    removeArrows,
    openEvaluateDialog,
    closeEvaluateDialog,
    toggleWatchWindow,
    addWatch,
    deleteWatch,
    navigateToWatch,
  };
}
