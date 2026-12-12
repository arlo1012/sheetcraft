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
  const { editor } = picker;
  return {
    key,
    editor,
    reference: picker.reference.value,
    title,
    hint,
    editSessionId,
    confirm: () => {
      if (editor.canPickReference()) actions.confirm();
    },
    cancel: () => {
      if (editor.canPickReference()) actions.cancel();
    },
  };
}
