import { computed, onBeforeUnmount, ref, shallowRef } from "vue";
import { normalizeCellRange } from "@sheetcraft/core/coordinates";
import type { FormulaReferenceEditor } from "../formula-editing/formula-editor-contract";
import { getFormulaReferenceTokens } from "../formula-editing/formula-reference-tokens";
import { formatRangeReference } from "./formatRangeReference";

export type RangeReferenceSelectionOptions = { singleCell?: boolean };
type Selection = RangeReferenceSelectionOptions & { resolve: (value?: string) => void };

/** An independent reference draft: grid picking never changes the cell edit session. */
export function useRangeReferencePicker(
  getSheetName: () => string,
  options: RangeReferenceSelectionOptions = {},
) {
  const pending = shallowRef<Selection>();
  const active = computed(() => !!pending.value);
  const reference = ref("");
  const tokens = computed(() => getFormulaReferenceTokens(reference.value));

  function finish(value?: string): void {
    const selection = pending.value;
    pending.value = undefined;
    selection?.resolve(value);
  }

  function selectReference(
    current: string,
    { singleCell }: RangeReferenceSelectionOptions = options,
  ): Promise<string | undefined> {
    finish();
    reference.value = current;
    return new Promise((resolve) => {
      pending.value = { singleCell, resolve };
    });
  }

  // The grid retains this editor through pointer-up, even if a new request has started.
  const editor = computed<FormulaReferenceEditor>(() => {
    const selection = pending.value;
    const isCurrent = () => !!selection && pending.value === selection;
    return {
      canPickReference: isCurrent,
      pickReference(range) {
        if (!isCurrent()) return false;
        const picked = selection?.singleCell
          ? { start: range.start, end: range.start }
          : normalizeCellRange(range);
        reference.value = formatRangeReference(getSheetName(), picked);
        return true;
      },
      get referenceRange() {
        return isCurrent() ? (tokens.value[0]?.range ?? null) : null;
      },
      get referenceActive() {
        return isCurrent();
      },
      get references() {
        return isCurrent() ? tokens.value : [];
      },
      get editingFormula() {
        return isCurrent();
      },
    };
  });

  const confirm = () => finish(reference.value);
  const cancel = () => finish();
  onBeforeUnmount(cancel);
  return {
    active,
    reference,
    get editor() {
      return editor.value;
    },
    selectReference,
    confirm,
    cancel,
  };
}
