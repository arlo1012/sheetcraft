import { computed, ref, shallowRef, watch } from "vue";
import {
  findSheetGoToTargets,
  type SheetGoToOptions,
  type SheetGoToResult,
} from "@sheetcraft/core/go-to";
import { formatCellAddress } from "@sheetcraft/core/coordinates";
import { formatComputedValueForDisplay } from "@sheetcraft/core/input";
import type { CellAddress, CellRange, SheetEvaluator, Workbook } from "@sheetcraft/core/workbook";
import { useAppI18n } from "../../../shared/i18n";
import type { WorkbookFindResult } from "../workbook-find-types";

export function useWorkbookGoToController(deps: {
  getWorkbook: () => Workbook;
  getRevision: () => unknown;
  getSelection: () => CellRange;
  getAddress: () => CellAddress;
  getEvaluator: (sheetId: string) => SheetEvaluator;
  navigate: (sheetId: string, target: SheetGoToResult) => void;
  navigateToRanges?: (ranges: readonly CellRange[], active?: CellAddress) => void;
}) {
  const { t } = useAppI18n();
  const results = shallowRef<WorkbookFindResult[]>([]);
  const foundTargets = shallowRef<SheetGoToResult[]>([]);
  const foundSheetId = ref<string>();
  const resultCount = ref<number>();
  const failed = ref(false);
  const targets = new Map<string, { sheetId: string; target: SheetGoToResult }>();
  const canSelectAll = computed(
    () =>
      foundTargets.value.length > 0 &&
      !foundTargets.value.some((target) => target.imageId !== undefined),
  );
  const status = computed(() =>
    failed.value
      ? t("navigation.goToFailed")
      : resultCount.value === undefined
        ? ""
        : resultCount.value
          ? t("navigation.goToMatches", { count: resultCount.value })
          : t("navigation.goToNoMatches"),
  );

  function reset(): void {
    targets.clear();
    foundTargets.value = [];
    foundSheetId.value = undefined;
    results.value = [];
    resultCount.value = undefined;
    failed.value = false;
  }
  function selectResult(result: WorkbookFindResult): void {
    const entry = result.id ? targets.get(result.id) : undefined;
    if (!entry || !deps.getWorkbook().sheets.has(entry.sheetId)) return;
    deps.navigate(entry.sheetId, entry.target);
  }
  function selectAllResults(): void {
    const found = foundTargets.value;
    const sheetId = foundSheetId.value;
    if (!found.length || !sheetId || !deps.getWorkbook().sheets.has(sheetId)) return;
    if (found.some((target) => target.imageId !== undefined)) {
      if (results.value[0]) selectResult(results.value[0]);
      return;
    }
    if (deps.navigateToRanges) {
      deps.navigateToRanges(
        found.map((target) => target.range),
        found[0]!.range.start,
      );
      return;
    }
    if (results.value[0]) selectResult(results.value[0]);
  }
  function locate(options: SheetGoToOptions): void {
    reset();
    const workbook = deps.getWorkbook();
    const sheet = workbook.sheets.get(workbook.activeSheetId);
    if (!sheet) return;
    const evaluator = deps.getEvaluator(sheet.id);
    let found: SheetGoToResult[];
    try {
      found = findSheetGoToTargets(sheet, options, {
        selection: deps.getSelection(),
        active: deps.getAddress(),
        evaluator,
      });
    } catch {
      failed.value = true;
      return;
    }
    foundTargets.value = found;
    foundSheetId.value = sheet.id;
    resultCount.value = found.length;
    results.value = found.slice(0, 200).map((target) => {
      const id = `${sheet.id}:goto:${target.range.start.row}:${target.range.start.column}:${target.range.end.row}:${target.range.end.column}:${target.imageId ?? ""}`;
      targets.set(id, { sheetId: sheet.id, target });
      const address = target.range.start;
      const start = formatCellAddress(address);
      const end = formatCellAddress(target.range.end);
      const cell = sheet.cells.get(`${address.row}:${address.column}`);
      const image = target.imageId
        ? sheet.floatingImages.find((item) => item.id === target.imageId)
        : undefined;
      return {
        id,
        workbookName: t("navigation.findScopeWorkbook"),
        sheetId: sheet.id,
        sheetName: sheet.name,
        definedName: "",
        address,
        addressLabel: start === end ? start : `${start}:${end}`,
        value: image?.altText ?? formatComputedValueForDisplay(evaluator.getComputedValue(address)),
        formula: cell?.content?.kind === "formula" ? cell.content.formula.source : "",
      };
    });
    if (found.length === 0) return;
    const isObjects =
      options.kind === "objects" || found.some((target) => target.imageId !== undefined);
    if (!isObjects && deps.navigateToRanges) {
      deps.navigateToRanges(
        found.map((target) => target.range),
        found[0]!.range.start,
      );
      return;
    }
    if (results.value[0]) selectResult(results.value[0]);
  }
  watch(() => deps.getRevision(), reset);
  watch(() => deps.getWorkbook(), reset);
  return {
    results,
    foundTargets: computed(() => foundTargets.value),
    resultCount: computed(() => resultCount.value ?? 0),
    canSelectAll,
    status,
    locate,
    selectResult,
    selectAllResults,
    reset,
  };
}
