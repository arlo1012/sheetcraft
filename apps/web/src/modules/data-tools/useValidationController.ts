import { ref } from "vue";
import {
  createClearSheetDataValidationsCommand,
  createSetSheetDataValidationsCommand,
  subtractSheetDataValidation,
} from "@sheetcraft/core/commands";
import { rebaseDataValidation } from "@sheetcraft/core/data-validation";
import type { SheetDataValidation } from "@sheetcraft/core/workbook";
import type { DataValidationDraft, DataValidationInitial } from "./data-tools-types";
import type {
  DataToolControllerOptions,
  DataToolTarget,
  DataToolTargetContext,
} from "./useDataToolTarget";
import { isValidationDraftComplete, validationListItems } from "./validation-draft";

/** Manages Data Validation rule inspection, draft initialization, and rule updates. */
export function useValidationController(
  options: DataToolControllerOptions,
  targetContext: DataToolTargetContext,
) {
  const validationVisible = ref(false);
  const validationTarget = ref<DataToolTarget>();
  const validationInitial = ref<DataValidationInitial>();

  function openValidation(): void {
    const target = targetContext.capture(false);
    if (!target) return;
    validationTarget.value = target;
    const existing = targetContext.activeSheet.value.dataValidations?.find(
      (rule) =>
        rule.range.start.row <= target.range.start.row &&
        rule.range.end.row >= target.range.end.row &&
        rule.range.start.column <= target.range.start.column &&
        rule.range.end.column >= target.range.end.column,
    );
    validationInitial.value = existing ? rebaseDataValidation(existing, target.range) : undefined;
    validationVisible.value = true;
  }

  function clearValidation(): void {
    if (
      targetContext.execute(validationTarget.value, () =>
        createClearSheetDataValidationsCommand(
          validationTarget.value!.sheetId,
          validationTarget.value!.range,
        ),
      )
    ) {
      validationVisible.value = false;
    }
  }

  function applyValidation(draft: DataValidationDraft): void {
    const target = validationTarget.value;
    if (!target || !isValidationDraftComplete(draft, options.getWorkbook().dateSystem)) return;
    if (draft.type === "any") {
      clearValidation();
      return;
    }
    const type = draft.type === "text-length" ? "textLength" : draft.type;
    const list =
      type === "list"
        ? validationListItems(draft.source, validationInitial.value?.list)
        : undefined;
    const rule: SheetDataValidation = {
      id: targetContext.createId("validation"),
      range: target.range,
      type,
      allowBlank: draft.ignoreBlank,
      showInput: draft.showInputMessage,
      showError: draft.showErrorAlert,
      showDropdown: draft.showDropdown,
      promptTitle: draft.inputTitle,
      prompt: draft.inputMessage,
      errorTitle: draft.errorTitle,
      error: draft.errorMessage,
      errorStyle: draft.errorStyle,
      ...(list
        ? { list }
        : {
            formula1:
              draft.type === "list" || draft.type === "custom" ? draft.source : draft.minimum,
            ...(draft.maximum ? { formula2: draft.maximum } : {}),
            ...(draft.type === "custom" || draft.type === "list"
              ? {}
              : { operator: draft.operator }),
          }),
    };
    const rules = targetContext.activeSheet.value.dataValidations ?? [];
    const ids = new Set([...rules.map((item) => item.id), rule.id]);
    const existing = rules.flatMap((item) => subtractSheetDataValidation(item, target.range, ids));
    if (
      targetContext.execute(target, () =>
        createSetSheetDataValidationsCommand(target.sheetId, [...existing, rule]),
      )
    ) {
      validationVisible.value = false;
    }
  }

  function closeValidation(): void {
    validationVisible.value = false;
    validationTarget.value = undefined;
    validationInitial.value = undefined;
  }

  return {
    validationVisible,
    validationTarget,
    validationInitial,
    openValidation,
    applyValidation,
    clearValidation,
    closeValidation,
  };
}
