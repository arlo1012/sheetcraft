import {
  computed,
  effectScope,
  nextTick,
  onScopeDispose,
  readonly,
  ref,
  shallowRef,
  type EffectScope,
} from "vue";
import type { TextReviewOptions, useTextReviewController } from "./useTextReviewController";

type Controller = ReturnType<typeof useTextReviewController>;

/** The ribbon owns one action. Workers and watchers live only in the activated instance. */
export function useTextReviewExtension(options: TextReviewOptions & { focus: () => void }) {
  const active = shallowRef<Controller>();
  const mode = computed(() => active.value?.mode.value);
  let scope: EffectScope | undefined;
  let generation = 0;
  const enabled = ref(true);
  let disposed = false;

  async function open(...args: Parameters<Controller["open"]>) {
    if (disposed || !enabled.value || options.isBusy()) return;
    if (active.value) return active.value.open(...args);
    const request = ++generation;
    const sheet = options.getSheet();
    const workbook = options.getGeneration();
    const revision = options.getRevision();
    const selection = options.getSelection();
    try {
      const { useTextReviewController } = await import("./useTextReviewController");
      if (request !== generation || options.isBusy()) return;
      const current = options.getSelection();
      if (
        workbook !== options.getGeneration() ||
        sheet !== options.getSheet() ||
        revision !== options.getRevision() ||
        selection.start.row !== current.start.row ||
        selection.start.column !== current.start.column ||
        selection.end.row !== current.end.row ||
        selection.end.column !== current.end.column
      )
        return;
      scope = effectScope(true);
      active.value = scope.run(() => useTextReviewController(options));
      active.value?.open(...args);
    } catch {
      if (request !== generation) return;
      release();
      options.notifyError(options.t("review.textReviewFailed"));
    }
  }

  function release() {
    generation++;
    scope?.stop();
    scope = undefined;
    active.value = undefined;
  }

  function setEnabled(next: boolean) {
    if (disposed || next === enabled.value) return;
    enabled.value = next;
    if (next) return;
    const restoreFocus = mode.value === "spelling";
    release();
    if (restoreFocus)
      void nextTick(() => {
        if (!disposed && !active.value) options.focus();
      });
  }

  onScopeDispose(() => {
    disposed = true;
    release();
  });
  return { open, active, mode, enabled: readonly(enabled), setEnabled };
}
