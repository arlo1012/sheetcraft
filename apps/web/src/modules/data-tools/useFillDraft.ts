import { computed, shallowReactive, watch } from "vue";

export type FillDialogProps<Draft> = {
  initial: Draft;
  error?: string;
  apply: (draft: Draft) => void;
  close: () => void;
};

export function useFillDraft<Draft extends Record<string, string | number | boolean>>(
  props: FillDialogProps<Draft> & { picking?: boolean },
  isValid: (draft: Draft) => boolean = () => true,
) {
  const draft = shallowReactive({ ...props.initial });
  const canApply = computed(() => isValid(draft));

  function applyDraft() {
    if (canApply.value) props.apply({ ...draft });
  }

  watch(
    () => props.initial,
    (initial) => {
      // A range pick temporarily hides the rank dialog while its local edits stay active.
      if (!props.picking) Object.assign(draft, initial);
    },
    { deep: true },
  );
  return { draft, canApply, applyDraft };
}
