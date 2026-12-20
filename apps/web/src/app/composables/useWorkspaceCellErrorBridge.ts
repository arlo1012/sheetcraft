import { computed, nextTick, ref, watch, type Ref } from "vue";
import type { WorkbookCommand } from "@sheetcraft/core/commands";
import type { CellStyle, CellStylePatch } from "@sheetcraft/core/style";
import {
  getCellContent,
  type CellAddress,
  type CellRange,
  type Sheet,
  type SheetEvaluator,
  type Workbook,
} from "@sheetcraft/core/workbook";
import type { DataValidationFeedback } from "../../modules/data-tools/useDataValidationInput";
import type { ErrorCheckSettings } from "../../modules/data-tools/duplicate-error-preferences";
import { describeCellErrorCheck } from "../../modules/data-tools/error-check-descriptions";
import type { ReadErrorCheckMutationDelta } from "../../modules/data-tools/error-check-index";
import {
  getSpillObstructingCells,
  getSpillObstructingRanges,
} from "../../modules/data-tools/error-check-rules";
import { useDuplicateErrorChecks } from "../../modules/data-tools/useDuplicateErrorChecks";
import type { useCellEditSession } from "../../shared/cell-editing/useCellEditSession";
import type { MessageKey, MessageParams } from "../../shared/i18n";

const RICH_RUN_STYLE_KEYS = new Set([
  "fontFamily",
  "fontTheme",
  "fontSize",
  "bold",
  "italic",
  "underline",
  "strikethrough",
  "fontScript",
  "textColor",
  "textColorTheme",
]);

type WorkspaceCellErrorBridgeOptions = {
  getWorkbook: () => Workbook;
  getActiveSheet: () => Sheet;
  getActiveAddress: () => CellAddress;
  getSelectionRange: () => CellRange;
  getEvaluator: () => SheetEvaluator;
  getActiveCellInput: () => string;
  getWorkbookRevision: () => number;
  getCalculationRevision?: () => number;
  getMutationDelta?: ReadErrorCheckMutationDelta;
  getWorkbookGeneration: () => number;
  isBusy: () => boolean;
  cellEditSession: ReturnType<typeof useCellEditSession>;
  getCellDisplayStyle: (address: CellAddress) => CellStyle | undefined;
  applyCellStyle: (patch: CellStylePatch) => void;
  convertNumberType: (
    mode: "text-to-number" | "number-to-text",
    scope: "cell" | "selection" | "sheet",
    options?: { allowPrecisionLoss?: boolean },
  ) => void;
  commitCellValue: (payload: { address: CellAddress; value: string | number | boolean }) => void;
  executeCommand: (command: WorkbookCommand) => boolean;
  recalculate: () => void;
  validationFeedback: Ref<DataValidationFeedback | undefined>;
  acceptValidationInput: () => boolean;
  dismissValidationInput: () => void;
  navigateToRanges: (ranges: readonly CellRange[]) => void;
  navigateToCell: (address: CellAddress) => void;
  focusCellEditor: () => void;
  focusFormulaBarOrGrid: () => void;
  t: (key: MessageKey, params?: MessageParams) => string;
};

/** Owns duplicate/formula error checks, spill obstruction navigation, validation feedback handlers, and rich-text-vs-cell style bridging. */
export function useWorkspaceCellErrorBridge(options: WorkspaceCellErrorBridgeOptions) {
  const { cellEditSession, validationFeedback, t } = options;

  const duplicateInputError = computed(() => {
    const feedback = validationFeedback.value;
    if (feedback?.source !== "duplicate" || feedback.target.sheetId !== options.getActiveSheet().id)
      return undefined;
    return {
      address: feedback.target.address,
      title: t("dataTools.duplicates.rejectionTitle"),
      message: t("dataTools.duplicates.rejectionMessage"),
    };
  });

  const modalValidationFeedback = computed(() =>
    duplicateInputError.value ? undefined : validationFeedback.value,
  );

  watch(
    () => [
      cellEditSession.state.active,
      cellEditSession.state.draft,
      cellEditSession.state.owner?.sheetId,
      cellEditSession.state.owner?.address.row,
      cellEditSession.state.owner?.address.column,
      options.getActiveSheet().id,
    ],
    () => {
      if (validationFeedback.value?.source === "duplicate") options.dismissValidationInput();
    },
    { flush: "sync" },
  );

  const duplicateErrorChecks = useDuplicateErrorChecks({
    getWorkbook: options.getWorkbook,
    getSheet: options.getActiveSheet,
    getEvaluator: options.getEvaluator,
    getRevision: options.getWorkbookRevision,
    getCalculationRevision: options.getCalculationRevision,
    getMutationDelta: options.getMutationDelta,
  });
  const {
    gridErrorCells: duplicateErrorCells,
    settings: duplicateCheckSettings,
    ignoredCount: ignoredDuplicateCount,
  } = duplicateErrorChecks;

  const activeCellErrorKind = computed(() => {
    const address = options.getActiveAddress();
    return duplicateErrorChecks.getGridErrorKind(`${address.row}:${address.column}`);
  });

  function trimActiveCellErrorSpaces(): void {
    if (options.isBusy() || !cellEditSession.finish()) return;
    const sheet = options.getActiveSheet();
    const address = options.getActiveAddress();
    const content = getCellContent(sheet, address);
    if (content?.kind !== "literal" || typeof content.value !== "string") return;
    const trimmed = content.value.trim();
    if (trimmed === content.value) return;
    options.executeCommand({
      type: "setCellContents",
      changes: [
        {
          sheetId: sheet.id,
          address,
          content: trimmed === "" ? null : { kind: "literal", value: trimmed },
        },
      ],
    });
    void nextTick(options.focusCellEditor);
  }

  function recalculateFromCellError(): void {
    if (options.isBusy() || !cellEditSession.finish()) return;
    options.recalculate();
    void nextTick(options.focusCellEditor);
  }

  const activeSpillRegion = computed(() => {
    void options.getWorkbookRevision();
    return options.getEvaluator().getSpillRegion?.(options.getActiveAddress());
  });

  const activeSpillSourceFormula = computed(() => {
    void options.getWorkbookRevision();
    if (options.getActiveCellInput()) return undefined;
    const spill = activeSpillRegion.value;
    if (!spill) return undefined;
    const rootContent = getCellContent(options.getActiveSheet(), spill.root);
    return rootContent?.kind === "formula" ? rootContent.formula.source : undefined;
  });

  function applyCellOrSelectionStyle(patch: CellStylePatch): void {
    const gridEdit = cellEditSession.state.active && cellEditSession.state.surface === "grid";
    if (cellEditSession.state.active && (gridEdit || cellEditSession.state.richTextMode)) {
      const keys = Object.keys(patch);
      if (keys.length > 0 && keys.every((key) => RICH_RUN_STYLE_KEYS.has(key))) {
        const targetAddress = cellEditSession.state.owner?.address ?? options.getActiveAddress();
        const baseStyle = options.getCellDisplayStyle(targetAddress);
        const selection = cellEditSession.state.selection;
        const key = keys[0];
        const toggle =
          gridEdit &&
          keys.length === 1 &&
          (key === "bold" || key === "italic" || key === "underline" || key === "strikethrough") &&
          (patch[key] === true || patch[key] === null);
        if (
          cellEditSession.applySelectionFormat(
            (toggle ? { [key]: true } : patch) as Parameters<
              typeof cellEditSession.applySelectionFormat
            >[0],
            { baseStyle, start: selection.start, end: selection.end, toggle },
          )
        ) {
          if (gridEdit) void nextTick(options.focusCellEditor);
          return;
        }
      }
    }
    options.applyCellStyle(patch);
  }

  const activeCellErrorDescription = computed(() =>
    describeCellErrorCheck(
      activeCellErrorKind.value,
      t,
      {
        trimActiveSpaces: trimActiveCellErrorSpaces,
        recalculateWorkbook: recalculateFromCellError,
        getSpillObstructingCells: () =>
          getSpillObstructingCells(options.getEvaluator(), options.getActiveAddress()),
        selectObstructingCells: (cells) => {
          if (!cells.length) return;
          const ranges = getSpillObstructingRanges(
            options.getEvaluator(),
            options.getActiveAddress(),
          );
          if (ranges.length) options.navigateToRanges(ranges);
          else options.navigateToCell(cells[0]!);
          void nextTick(options.focusCellEditor);
        },
      },
      { spillRegion: activeSpillRegion.value },
    ),
  );

  const duplicateErrorOptionsVisible = ref(false);

  function openDuplicateErrorOptions(): void {
    if (options.isBusy() || !cellEditSession.finish()) return;
    duplicateErrorOptionsVisible.value = true;
  }

  function closeDuplicateErrorOptions(): void {
    duplicateErrorOptionsVisible.value = false;
    void nextTick(options.focusCellEditor);
  }

  function confirmDuplicateErrorOptions(payload: {
    settings: ErrorCheckSettings;
    resetIgnored: boolean;
  }): void {
    duplicateErrorChecks.applySettings(payload.settings, payload.resetIgnored);
    closeDuplicateErrorOptions();
  }

  function convertCellErrorValues(scope: "cell" | "selection" | "sheet"): void {
    if (options.isBusy() || !cellEditSession.finish()) return;
    options.convertNumberType("text-to-number", scope, { allowPrecisionLoss: true });
    void nextTick(options.focusCellEditor);
  }

  function ignoreSelectedDuplicateErrors(): void {
    duplicateErrorChecks.ignoreRange(options.getSelectionRange());
    void nextTick(options.focusCellEditor);
  }

  function ignoreAllDuplicateErrors(): void {
    duplicateErrorChecks.ignoreAll(activeCellErrorKind.value);
    void nextTick(options.focusCellEditor);
  }

  function editErrorInFormulaBar(): void {
    if (!options.getActiveSheet().properties.protected) {
      void nextTick(options.focusFormulaBarOrGrid);
    }
  }

  watch([options.getWorkbookGeneration, () => options.getActiveSheet().id], () => {
    duplicateErrorOptionsVisible.value = false;
  });

  function chooseValidationValue(payload: {
    address: CellAddress;
    value: string | number | boolean;
  }): void {
    if (!cellEditSession.finish()) return;
    options.commitCellValue(payload);
    void nextTick(options.focusCellEditor);
  }

  function retryValidationInput(): void {
    options.dismissValidationInput();
    void nextTick(() =>
      cellEditSession.state.surface === "formula-bar"
        ? options.focusFormulaBarOrGrid()
        : options.focusCellEditor(),
    );
  }

  function cancelValidationInput(): void {
    options.dismissValidationInput();
    cellEditSession.cancel();
    void nextTick(options.focusCellEditor);
  }

  function handleAcceptValidationInput(): void {
    if (!options.acceptValidationInput()) return;
    cellEditSession.cancel();
    void nextTick(options.focusCellEditor);
  }

  return {
    duplicateInputError,
    modalValidationFeedback,
    duplicateErrorCells,
    duplicateCheckSettings,
    ignoredDuplicateCount,
    activeSpillSourceFormula,
    applyCellOrSelectionStyle,
    activeCellErrorDescription,
    duplicateErrorOptionsVisible,
    openDuplicateErrorOptions,
    closeDuplicateErrorOptions,
    confirmDuplicateErrorOptions,
    convertCellErrorValues,
    ignoreSelectedDuplicateErrors,
    ignoreAllDuplicateErrors,
    editErrorInFormulaBar,
    chooseValidationValue,
    retryValidationInput,
    cancelValidationInput,
    handleAcceptValidationInput,
  };
}
