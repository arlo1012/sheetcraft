import { readonly, ref } from "vue";

export function useWatchReferenceEditor(addWatch: (reference?: string) => { ok: boolean }) {
  const draft = ref("");
  const invalid = ref(false);

  function setDraft(value: string): void {
    draft.value = value;
    invalid.value = false;
  }

  function reset(): void {
    setDraft("");
  }

  function submit(): boolean {
    const { ok } = addWatch(draft.value.trim() || undefined);
    if (ok) reset();
    else invalid.value = true;
    return ok;
  }

  return { draft: readonly(draft), invalid: readonly(invalid), setDraft, reset, submit };
}

export type WatchReferenceEditor = ReturnType<typeof useWatchReferenceEditor>;
