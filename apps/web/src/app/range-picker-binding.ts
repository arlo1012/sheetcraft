import type { useRangeReferencePicker } from "../shared/range-reference/useRangeReferencePicker";

type Picker = ReturnType<typeof useRangeReferencePicker>;
type PickerOptions = {
  title?: string;
  hint?: string;
  editSessionId?: string;
  actions?: Pick<Picker, "confirm" | "cancel">;
};

/** The grid, keyboard shortcuts and dialog must all act on the same request. */
export function bindRangePicker(key: string, picker: Picker, options: PickerOptions = {}) {
  const { title, hint, editSessionId, actions = picker } = options;
  return {
    key,
    editor: picker.editor,
    reference: picker.reference.value,
    title,
    hint,
    editSessionId,
    confirm: actions.confirm,
    cancel: actions.cancel,
  };
}
