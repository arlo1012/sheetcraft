import type { SpillRegionInfo } from "@sheetcraft/core/formula";
import type { CellAddress } from "@sheetcraft/core/workbook";
import type { AppLocale, MessageKey } from "../../shared/i18n";
import type { CellErrorDescription } from "../sheet-grid/components/SheetCellErrorMenu.vue";
import type { ErrorCheckKind } from "./error-check-rules";

export type CellErrorQuickActions = Readonly<{
  trimActiveSpaces: () => void;
  recalculateWorkbook: () => void;
  selectObstructingCells?: (cells: readonly CellAddress[]) => void;
  getSpillObstructingCells?: () => readonly CellAddress[];
}>;

export type CellErrorDescriptionContext = Readonly<{
  locale?: AppLocale;
  spillRegion?: SpillRegionInfo;
  obstructingCells?: readonly CellAddress[];
}>;

function isChineseLocale(
  t: (key: MessageKey) => string,
  context?: CellErrorDescriptionContext,
): boolean {
  if (context?.locale) return context.locale === "zh-CN";
  return /[\u4e00-\u9fff]/.test(t("dataTools.duplicates.errorChecks.formulaError"));
}

export function describeCellErrorCheck(
  kind: ErrorCheckKind | undefined,
  t: (key: MessageKey) => string,
  actions: CellErrorQuickActions,
  context?: CellErrorDescriptionContext,
): CellErrorDescription | undefined {
  if (!kind || kind === "duplicate") return undefined;
  switch (kind) {
    case "number-stored-as-text":
      return {
        numberConversion: true,
        label: t("dataTools.duplicates.errorChecks.numberStoredAsText"),
        message: t("dataTools.duplicates.errorChecks.numberStoredAsTextMessage"),
        ignoreAllHint: t("dataTools.duplicates.errorChecks.ignoreAllNumberTextHint"),
      };
    case "spill-error": {
      const isZh = isChineseLocale(t, context);
      const blockers =
        context?.obstructingCells ??
        context?.spillRegion?.blockers ??
        actions.getSpillObstructingCells?.() ??
        [];
      const reason = context?.spillRegion?.reason;
      const message =
        reason === "edge"
          ? isZh
            ? "溢出区域超出了工作表的边界。请缩小公式结果大小或调整起始位置。"
            : "The spill range extends beyond the sheet edge. Reduce the result size or move the formula."
          : reason === "merge"
            ? isZh
              ? "溢出区域内存在合并单元格。请取消合并单元格或移动公式。"
              : "The spill range overlaps merged cells. Unmerge the blocking cells or move the formula."
            : isZh
              ? "溢出区域并非空白，其他单元格中的数据阻塞了动态数组结果。"
              : "The spill range isn't blank. Non-empty obstructing cells are blocking the dynamic array result.";
      const canSelectBlockers =
        Boolean(actions.selectObstructingCells) &&
        (blockers.length > 0 || (reason !== "edge" && reason !== "merge"));
      return {
        label: isZh ? "溢出区域受阻 (#SPILL!)" : "Spill error (#SPILL!)",
        message,
        ignoreAllHint: t("dataTools.duplicates.errorChecks.ignoreAllFormulaErrorHint"),
        ...(canSelectBlockers
          ? {
              quickAction: {
                id: "select-obstructing-cells",
                label: isZh ? "选择阻塞单元格" : "Select obstructing cells",
                run: () => actions.selectObstructingCells?.(blockers),
              },
            }
          : {}),
      };
    }
    case "formula-error":
      return {
        label: t("dataTools.duplicates.errorChecks.formulaError"),
        message: t("dataTools.duplicates.errorChecks.formulaErrorMessage"),
        ignoreAllHint: t("dataTools.duplicates.errorChecks.ignoreAllFormulaErrorHint"),
      };
    case "two-digit-year":
      return {
        label: t("dataTools.duplicates.errorChecks.twoDigitYear"),
        message: t("dataTools.duplicates.errorChecks.twoDigitYearMessage"),
        ignoreAllHint: t("dataTools.duplicates.errorChecks.ignoreAllTwoDigitYearHint"),
      };
    case "inconsistent-formula":
      return {
        label: t("dataTools.duplicates.errorChecks.inconsistentFormula"),
        message: t("dataTools.duplicates.errorChecks.inconsistentFormulaMessage"),
        ignoreAllHint: t("dataTools.duplicates.errorChecks.ignoreAllInconsistentFormulaHint"),
      };
    case "formula-omitting-cells":
      return {
        label: t("dataTools.duplicates.errorChecks.formulaOmittingCells"),
        message: t("dataTools.duplicates.errorChecks.formulaOmittingCellsMessage"),
        ignoreAllHint: t("dataTools.duplicates.errorChecks.ignoreAllFormulaOmittingCellsHint"),
      };
    case "unlocked-formula":
      return {
        label: t("dataTools.duplicates.errorChecks.unlockedFormula"),
        message: t("dataTools.duplicates.errorChecks.unlockedFormulaMessage"),
        ignoreAllHint: t("dataTools.duplicates.errorChecks.ignoreAllUnlockedFormulaHint"),
      };
    case "formula-refers-to-empty":
      return {
        label: t("dataTools.duplicates.errorChecks.formulaRefersToEmpty"),
        message: t("dataTools.duplicates.errorChecks.formulaRefersToEmptyMessage"),
        ignoreAllHint: t("dataTools.duplicates.errorChecks.ignoreAllFormulaRefersToEmptyHint"),
      };
    case "data-validation":
      return {
        label: t("dataTools.duplicates.errorChecks.dataValidation"),
        message: t("dataTools.duplicates.errorChecks.dataValidationMessage"),
        ignoreAllHint: t("dataTools.duplicates.errorChecks.ignoreAllDataValidationHint"),
      };
    case "leading-trailing-spaces":
      return {
        label: t("dataTools.duplicates.errorChecks.leadingTrailingSpaces"),
        message: t("dataTools.duplicates.errorChecks.leadingTrailingSpacesMessage"),
        ignoreAllHint: t("dataTools.duplicates.errorChecks.ignoreAllLeadingTrailingSpacesHint"),
        quickAction: {
          id: "trim-spaces",
          label: t("dataTools.duplicates.errorChecks.trimSpaces"),
          requiresWrite: true,
          run: actions.trimActiveSpaces,
        },
      };
    case "calculated-column":
      return {
        label: t("dataTools.duplicates.errorChecks.calculatedColumn"),
        message: t("dataTools.duplicates.errorChecks.calculatedColumnMessage"),
        ignoreAllHint: t("dataTools.duplicates.errorChecks.ignoreAllCalculatedColumnHint"),
      };
    case "calculation-incomplete":
      return {
        label: t("dataTools.duplicates.errorChecks.calculationIncomplete"),
        message: t("dataTools.duplicates.errorChecks.calculationIncompleteMessage"),
        ignoreAllHint: t("dataTools.duplicates.errorChecks.ignoreAllCalculationIncompleteHint"),
        quickAction: {
          id: "recalculate-workbook",
          label: t("dataTools.duplicates.errorChecks.recalculateNow"),
          run: actions.recalculateWorkbook,
        },
      };
    case "irregular-date":
      return {
        label: t("dataTools.duplicates.errorChecks.irregularDate"),
        message: t("dataTools.duplicates.errorChecks.irregularDateMessage"),
        ignoreAllHint: t("dataTools.duplicates.errorChecks.ignoreAllIrregularDateHint"),
      };
  }
}
