import { computed, getCurrentScope } from "vue";
import type { RangeReferenceSelectionOptions } from "../../shared/range-reference/useRangeReferencePicker";

export type SelectDataReference = (
  current: string,
  options?: RangeReferenceSelectionOptions,
) => Promise<string | undefined>;

export function useDataReferencePicker(
  props: { selectReference?: SelectDataReference },
  options?: RangeReferenceSelectionOptions,
) {
  const scope = getCurrentScope();
  return computed(() => {
    const select = props.selectReference;
    if (!select) return undefined;
    return async (current: string) => {
      const result = options ? await select(current, options) : await select(current);
      // Picking hides the dialog. Closing it disposes the draft that requested the selection.
      return scope?.active ? result : undefined;
    };
  });
}
