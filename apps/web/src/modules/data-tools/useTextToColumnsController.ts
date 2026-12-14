import { computed, ref } from "vue";
import {
  createSplitColumnCommand,
  previewSplitColumn,
  suggestSplitColumnOptions,
} from "@sheetcraft/core/commands";
import type { SheetEvaluator } from "@sheetcraft/core/workbook";
import { resolveRangeReference } from "../../shared/range-reference/formatRangeReference";
import type { TextToColumnsDraft } from "./data-tools-types";
import { resolveTextToColumnsOptions } from "./text-to-columns-options";
import {
  columnName,
  type DataToolControllerOptions,
  type DataToolTarget,
  type DataToolTargetContext,
} from "./useDataToolTarget";

function splitText(value: ReturnType<SheetEvaluator["getComputedValue"]>): string {
  return value === null ? "" : typeof value === "object" ? `#${value.code}!` : String(value);
}

/** Manages Text-to-Columns source validation, live split preview, and command execution. */
export function useTextToColumnsController(
  options: DataToolControllerOptions,
  targetContext: DataToolTargetContext,
) {
  const textToColumnsVisible = ref(false);
  const textTarget = ref<DataToolTarget>();
  const splitDraft = ref<TextToColumnsDraft>();

  function resolveSplitSource(draft?: TextToColumnsDraft): DataToolTarget | undefined {
    const target = textTarget.value;
    if (!target || !targetContext.valid(target)) return undefined;
    if (draft?.source === undefined) return target;
    const source = resolveRangeReference(options.getWorkbook(), draft.source, target.sheetId);
    if (
      !source ||
      source.sheetId !== target.sheetId ||
      source.range.start.column !== source.range.end.column
    ) {
      return undefined;
    }
    return { ...target, range: source.range };
  }

  const splitSourceTarget = computed(() => resolveSplitSource(splitDraft.value));

  const splitSourceEntries = computed(() => {
    void options.getRevision?.();
    const target = splitSourceTarget.value;
    if (!target || !targetContext.valid(target)) return [];
    const evaluator = options.getSheetEvaluator();
    const entries: Array<{ row: number; text: string }> = [];
    for (const [key, cell] of targetContext.activeSheet.value.cells) {
      if (!cell.content) continue;
      const separator = key.indexOf(":");
      const row = Number(key.slice(0, separator));
      const column = Number(key.slice(separator + 1));
      if (
        column === target.range.start.column &&
        row >= target.range.start.row &&
        row <= target.range.end.row
      ) {
        entries.push({ row, text: splitText(evaluator.getComputedValue({ row, column })) });
      }
    }
    return entries.sort((left, right) => left.row - right.row);
  });

  const splitSuggestions = computed(() => {
    const entries = splitSourceEntries.value.filter(({ text }) => text.trim().length > 0);
    const count = Math.min(entries.length, 200);
    const sample = Array.from(
      { length: count },
      (_, index) =>
        entries[count === 1 ? 0 : Math.floor((index * (entries.length - 1)) / (count - 1))]!.text,
    );
    return suggestSplitColumnOptions(sample);
  });

  const splitSourceRows = computed(() => {
    void options.getRevision?.();
    const target = splitSourceTarget.value;
    if (!target || !targetContext.valid(target)) return [];
    const evaluator = options.getSheetEvaluator();
    return Array.from(
      { length: Math.min(20, target.range.end.row - target.range.start.row + 1) },
      (_, offset) => {
        const row = target.range.start.row + offset;
        const value = evaluator.getComputedValue({ row, column: target.range.start.column });
        return { row, text: splitText(value) };
      },
    );
  });

  const splitDestinationLabel = computed(() => {
    const target = splitSourceTarget.value ?? textTarget.value;
    return target ? `${columnName(target.range.start.column)}${target.range.start.row + 1}` : "";
  });

  const splitAnalysis = computed(() => {
    const draft = splitDraft.value;
    const empty = { rows: [], columnCount: 0, error: "" };
    if (!draft) return empty;
    if (!splitSourceTarget.value) {
      return { ...empty, error: targetContext.t("dataTools.textToColumns.invalidSource") };
    }
    const resolved = resolveTextToColumnsOptions(draft, splitSuggestions.value);
    if (!resolved) return empty;
    try {
      let columnCount = previewSplitColumn("", resolved).length;
      for (const { text } of splitSourceEntries.value) {
        columnCount = Math.max(columnCount, previewSplitColumn(text, resolved).length);
      }
      return {
        rows: splitSourceRows.value.map(({ row, text }) => ({
          row,
          values: previewSplitColumn(text, resolved),
        })),
        columnCount,
        error: "",
      };
    } catch {
      return { ...empty, error: targetContext.t("dataTools.textToColumns.invalidSettings") };
    }
  });

  const splitPreviewRows = computed(() => splitAnalysis.value.rows);
  const splitColumnCount = computed(() => splitAnalysis.value.columnCount);
  const splitPreviewError = computed(() => splitAnalysis.value.error);
  const splitPreview = computed(() => splitPreviewRows.value[0]?.values ?? []);

  function openTextToColumns(): void {
    const target = targetContext.capture(false);
    if (target && target.range.start.column !== target.range.end.column) {
      targetContext.error(targetContext.t("dataTools.textToColumns.selectSingleColumn"));
      return;
    }
    if (!target) return;
    textTarget.value = target;
    splitDraft.value = undefined;
    textToColumnsVisible.value = true;
  }

  function applyTextToColumns(draft: TextToColumnsDraft): void {
    splitDraft.value = draft;
    const target = resolveSplitSource(draft);
    if (!target) {
      targetContext.error(targetContext.t("dataTools.textToColumns.invalidSource"));
      return;
    }
    const resolved = resolveTextToColumnsOptions(draft, splitSuggestions.value);
    if (!resolved) {
      targetContext.error(
        targetContext.t(
          draft.mode === "auto"
            ? "dataTools.textToColumns.autoNoSuggestion"
            : "dataTools.textToColumns.invalidSettings",
        ),
      );
      return;
    }
    try {
      previewSplitColumn("", resolved);
    } catch {
      targetContext.error(targetContext.t("dataTools.textToColumns.invalidSettings"));
      return;
    }
    const sourceColumn = target.range.start.column;
    // A column-only reference keeps the source row; cell references can move the output vertically.
    const destinationText = /^[A-Z]+$/iu.test(draft.destination.trim())
      ? `${draft.destination.trim()}${target.range.start.row + 1}`
      : draft.destination;
    const destination = resolveRangeReference(
      options.getWorkbook(),
      destinationText,
      target.sheetId,
    );
    if (
      !destination ||
      destination.sheetId !== target.sheetId ||
      destination.range.start.row !== destination.range.end.row ||
      destination.range.start.column !== destination.range.end.column
    ) {
      targetContext.error(targetContext.t("dataTools.textToColumns.invalidDestination"));
      return;
    }
    if (
      targetContext.execute(target, () =>
        createSplitColumnCommand(target.sheetId, sourceColumn, target.range, {
          destinationColumn: destination.range.start.column,
          destinationRow: destination.range.start.row,
          ...resolved,
          dateOrders: draft.dateOrders,
          overwrite: draft.overwrite,
          columnTypes: draft.columnTypes,
        }),
      )
    ) {
      textToColumnsVisible.value = false;
    }
  }

  function updateTextToColumnsDraft(draft: TextToColumnsDraft): void {
    splitDraft.value = draft;
  }

  function closeTextToColumns(): void {
    textToColumnsVisible.value = false;
    textTarget.value = undefined;
    splitDraft.value = undefined;
  }

  return {
    textToColumnsVisible,
    textTarget,
    splitPreview,
    splitPreviewRows,
    splitSourceRows,
    splitSuggestions,
    splitPreviewError,
    splitColumnCount,
    splitDestinationLabel,
    openTextToColumns,
    applyTextToColumns,
    updateTextToColumnsDraft,
    closeTextToColumns,
  };
}
