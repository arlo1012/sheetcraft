<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useFloatingPanel } from "../floating/useFloatingPanel";
import { loadFormulaFunctionMessages, useAppI18n, type AppLocale } from "../i18n";
import type { CellRange } from "@sheetcraft/core/workbook";
import {
  applyFormulaCompletionCandidate,
  cycleFormulaReferenceAbsoluteMarkers,
  getFormulaCompletionContext,
  getFormulaArgumentContext,
  getFormulaReferenceEditContext,
  getSupportedFormulaFunction,
  getSupportedFormulaCandidates,
  replaceFormulaReference,
  splitFormulaSignature,
  type FormulaCompletionCandidate,
  type FormulaReferenceEditContext,
} from "./formula-input-lexical";
import type { FormulaReferenceEditor, FormulaReferencePickPhase } from "./formula-editor-contract";
import {
  getFormulaReferenceTokens,
  type FormulaReferenceRangeKind,
} from "./formula-reference-tokens";

const props = defineProps<{
  value: string;
  input: HTMLTextAreaElement | null | undefined;
  active: boolean;
  composing: boolean;
  referenceSheetName?: string;
  definedNames?: readonly string[];
  tableNames?: readonly string[];
  zIndex?: number;
}>();

const emit = defineEmits<{
  textEdit: [payload: { value: string; caret: number }];
}>();

const { locale, t } = useAppI18n();
const listboxRef = ref<HTMLElement | null>(null);
const listId = `formula-suggestions-${Math.random().toString(36).slice(2)}`;
const activeIndex = ref(0);
const selectionVersion = ref(0);
const formulaCatalogRevision = ref(0);
const dismissedKey = ref<string | null>(null);
const referenceRangeState = ref<CellRange | null>(null);
const referenceActiveState = ref(false);
let referenceContext: FormulaReferenceEditContext | null = null;
let expectedReferenceValue: string | null = null;
let observedInput: HTMLTextAreaElement | null = null;

const inputReference = computed(() => props.input ?? null);
const editingFormula = computed(() => props.active && props.value.startsWith("="));
const references = computed(() =>
  editingFormula.value && !props.composing ? getFormulaReferenceTokens(props.value) : [],
);
const completionContext = computed(() => {
  void selectionVersion.value;
  return props.active && !props.composing && props.input
    ? getFormulaCompletionContext(props.value, props.input.selectionStart, props.input.selectionEnd)
    : null;
});
const candidates = computed(() =>
  getSupportedFormulaCandidates(completionContext.value, {
    definedNames: props.definedNames,
    tableNames: props.tableNames,
  }),
);
const completionKey = computed(() => {
  const context = completionContext.value;
  return context ? `${props.value}:${context.replaceStart}:${context.replaceEnd}` : null;
});
const isOpen = computed(
  () =>
    candidates.value.length > 0 &&
    completionKey.value !== null &&
    dismissedKey.value !== completionKey.value,
);
const activeCandidate = computed(() => candidates.value[activeIndex.value] ?? null);
const activeArgument = computed(() => {
  void selectionVersion.value;
  if (!props.active || !props.input || !props.value.startsWith("=")) return null;
  return getFormulaArgumentContext(props.value, props.input.selectionStart ?? props.value.length);
});
const helpCandidate = computed(() => {
  const argument = activeArgument.value;
  if (argument) return getSupportedFormulaFunction(argument.functionName) ?? null;
  return activeCandidate.value?.kind === "function" || !activeCandidate.value?.kind
    ? activeCandidate.value
    : null;
});
const helpSignatureParts = computed(() => {
  void formulaCatalogRevision.value;
  if (!helpCandidate.value) return null;
  const signature = t(`formulaFunctions.${helpCandidate.value.name}.signature`);
  return splitFormulaSignature(signature);
});
const highlightedParamIndex = computed(() => {
  const parts = helpSignatureParts.value;
  const argument = activeArgument.value;
  if (!parts || !argument || !helpCandidate.value) return -1;
  if (argument.functionName !== helpCandidate.value.name || parts.params.length === 0) return -1;
  return Math.min(argument.index, parts.params.length - 1);
});
const activeId = computed(() =>
  activeCandidate.value ? `${listId}-${activeCandidate.value.id}` : undefined,
);
const inputAria = computed<Record<string, string | boolean | undefined>>(() => ({
  role: "combobox",
  "aria-autocomplete": "list",
  "aria-expanded": isOpen.value,
  "aria-controls": isOpen.value ? listId : undefined,
  "aria-activedescendant": isOpen.value ? activeId.value : undefined,
  "aria-describedby": argumentHint.value ? `${listId}-help` : undefined,
}));
const argumentHint = computed(() => {
  void formulaCatalogRevision.value;
  if (!props.active || props.composing || !props.value.startsWith("=")) return "";
  const argument = activeArgument.value;
  if (!argument) return "";
  const candidate = getSupportedFormulaFunction(argument.functionName);
  const metadata =
    candidate?.arguments[Math.min(argument.index, (candidate.arguments.length || 1) - 1)] ??
    (candidate ? { name: candidate.name === "SUM" ? "number" : "value" } : undefined);
  if (!candidate || !metadata) return "";
  return t("formulaAssist.argument", {
    function: candidate.name,
    index: argument.index + 1,
    name: t(`formulaArguments.${metadata.name}`),
  });
});
const visible = computed(() => isOpen.value || Boolean(argumentHint.value));
const { floatingStyles } = useFloatingPanel(inputReference, listboxRef, visible, { offset: 4 });

watch(
  [editingFormula, locale],
  ([editing, currentLocale]) => {
    if (!editing) return;
    void loadFormulaFunctionMessages(currentLocale as AppLocale).then(() => {
      formulaCatalogRevision.value += 1;
    });
  },
  { immediate: true },
);

watch(completionKey, () => {
  activeIndex.value = 0;
  if (completionKey.value !== dismissedKey.value) dismissedKey.value = null;
});
watch(
  () => props.value,
  (value) => {
    if (expectedReferenceValue === value) {
      expectedReferenceValue = null;
      return;
    }
    expectedReferenceValue = null;
    clearReferenceCapture();
  },
  { flush: "post" },
);
watch(
  () => props.input,
  (input, previous) => {
    detachInputListeners(previous ?? observedInput);
    observedInput = input ?? null;
    attachInputListeners(observedInput);
  },
  { immediate: true },
);
watch(
  () => props.composing,
  (composing) => {
    if (composing) dismissedKey.value = completionKey.value;
  },
);
watch(
  () => props.active,
  (active) => {
    if (!active) clearReferenceCapture();
  },
);

function syncSelection(): void {
  selectionVersion.value += 1;
  if (!referenceContext || !props.input) return;
  const caret = props.input.selectionStart ?? 0;
  if (caret !== referenceContext.replaceEnd) clearReferenceCapture();
}

function attachInputListeners(input: HTMLTextAreaElement | null): void {
  input?.addEventListener("select", syncSelection);
  input?.addEventListener("keyup", syncSelection);
  input?.addEventListener("click", syncSelection);
}

function detachInputListeners(input: HTMLTextAreaElement | null): void {
  input?.removeEventListener("select", syncSelection);
  input?.removeEventListener("keyup", syncSelection);
  input?.removeEventListener("click", syncSelection);
}

function emitTextEdit(value: string, caret: number, keepReference = false): void {
  expectedReferenceValue = keepReference ? value : null;
  emit("textEdit", { value, caret });
  void nextTick(() => {
    const input = props.input;
    if (input && document.activeElement === input) input.setSelectionRange(caret, caret);
  });
}

function chooseCandidate(
  candidate = activeCandidate.value,
  context = completionContext.value,
): boolean {
  if (!context || !candidate || props.composing) return false;
  const edit = applyFormulaCompletionCandidate(props.value, context, candidate);
  dismissedKey.value = completionKey.value;
  emitTextEdit(edit.value, edit.caret);
  return true;
}

function candidateDescription(candidate: FormulaCompletionCandidate): string {
  void formulaCatalogRevision.value;
  if (candidate.kind === "defined-name") return t("navigation.findResultName");
  if (candidate.kind === "table") return t("tables.slicerTable");
  return t(`formulaFunctions.${candidate.name}.description`);
}

function handleKeydown(event: KeyboardEvent): boolean {
  if (props.composing || event.isComposing) return false;
  if (event.key === "F4" && !event.altKey && !event.ctrlKey && !event.metaKey) {
    const context =
      referenceContext ??
      getFormulaReferenceEditContext(
        props.value,
        props.input?.selectionStart ?? null,
        props.input?.selectionEnd ?? null,
      );
    const edit = context && cycleFormulaReferenceAbsoluteMarkers(props.value, context);
    if (!edit) return false;
    referenceContext = edit.context;
    referenceActiveState.value = true;
    emitTextEdit(edit.value, edit.caret, true);
    return handleEvent(event);
  }
  if (!isOpen.value || event.altKey || event.ctrlKey || event.metaKey) return false;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    const length = candidates.value.length;
    activeIndex.value = (activeIndex.value + (event.key === "ArrowDown" ? 1 : length - 1)) % length;
    void nextTick(() =>
      document.getElementById(activeId.value ?? "")?.scrollIntoView({ block: "nearest" }),
    );
    return handleEvent(event);
  }
  if (event.key === "Enter" || event.key === "Tab") {
    return chooseCandidate() ? handleEvent(event) : false;
  }
  if (event.key === "Escape") {
    dismissedKey.value = completionKey.value;
    return handleEvent(event);
  }
  return false;
}

function handleEvent(event: KeyboardEvent): true {
  event.preventDefault();
  event.stopPropagation();
  return true;
}

function canPickReference(): boolean {
  void selectionVersion.value;
  if (!props.active || props.composing || !props.input) return false;
  return (
    referenceActiveState.value ||
    Boolean(
      getFormulaReferenceEditContext(
        props.value,
        props.input.selectionStart,
        props.input.selectionEnd,
      ),
    )
  );
}

function pickReference(
  range: CellRange,
  phase: FormulaReferencePickPhase,
  rangeKind?: Exclude<FormulaReferenceRangeKind, "spill">,
): boolean {
  if (phase === "start") {
    if (!canPickReference()) return false;
    referenceContext =
      referenceContext ??
      getFormulaReferenceEditContext(
        props.value,
        props.input?.selectionStart ?? null,
        props.input?.selectionEnd ?? null,
      );
    if (!referenceContext) return false;
  }
  if (!referenceContext) return false;
  const source = expectedReferenceValue ?? props.value;
  const edit = replaceFormulaReference(
    source,
    referenceContext,
    range,
    props.referenceSheetName,
    rangeKind,
  );
  referenceContext = edit.context;
  referenceRangeState.value = { start: { ...range.start }, end: { ...range.end } };
  referenceActiveState.value = true;
  emitTextEdit(edit.value, edit.caret, true);
  return true;
}

function clearReferenceCapture(): void {
  referenceContext = null;
  referenceRangeState.value = null;
  referenceActiveState.value = false;
}

function onOptionPointerDown(event: PointerEvent, candidate: FormulaCompletionCandidate): void {
  event.preventDefault();
  chooseCandidate(candidate);
  props.input?.focus({ preventScroll: true });
}

onBeforeUnmount(() => detachInputListeners(observedInput));

defineExpose<
  FormulaReferenceEditor & {
    handleKeydown: (event: KeyboardEvent) => boolean;
    inputAria: Readonly<Record<string, string | boolean | undefined>>;
    listId: string;
    activeId: string | undefined;
  }
>({
  handleKeydown,
  canPickReference,
  pickReference,
  get references() {
    return references.value;
  },
  get editingFormula() {
    return editingFormula.value;
  },
  get referenceRange() {
    return referenceRangeState.value;
  },
  get referenceActive() {
    return referenceActiveState.value;
  },
  get inputAria() {
    return inputAria.value;
  },
  listId,
  get activeId() {
    return activeId.value;
  },
});
</script>

<template>
  <Teleport to="body">
    <section
      v-if="visible"
      :id="listId"
      ref="listboxRef"
      class="formula-input-assist"
      :class="{ 'is-help-only': !isOpen }"
      :style="[floatingStyles, { zIndex: zIndex ?? 30 }]"
      :role="isOpen ? 'listbox' : undefined"
      :aria-label="isOpen ? t('formulaAssist.listLabel') : undefined"
      @pointerdown.prevent
    >
      <button
        v-for="(candidate, index) in isOpen ? candidates : []"
        :id="`${listId}-${candidate.id}`"
        :key="candidate.id"
        class="formula-input-assist__option"
        type="button"
        tabindex="-1"
        role="option"
        :aria-selected="index === activeIndex"
        :data-formula-suggestion="candidate.name"
        @pointerdown="onOptionPointerDown($event, candidate)"
      >
        <strong>{{ candidate.name }}</strong>
        <span>{{ candidateDescription(candidate) }}</span>
      </button>
      <p :id="`${listId}-help`" class="formula-input-assist__help" data-formula-help>
        <code v-if="helpCandidate">
          <template v-if="helpSignatureParts">
            <span>{{ helpSignatureParts.prefix }}</span>
            <template v-for="(param, paramIndex) in helpSignatureParts.params" :key="paramIndex">
              <span v-if="paramIndex > 0">, </span>
              <strong v-if="paramIndex === highlightedParamIndex" data-active-formula-param>{{
                param
              }}</strong>
              <span v-else>{{ param }}</span>
            </template>
            <span>{{ helpSignatureParts.suffix }}</span>
          </template>
          <template v-else>{{ t(`formulaFunctions.${helpCandidate.name}.signature`) }}</template>
        </code>
        <span v-if="argumentHint">{{ argumentHint }}</span>
      </p>
    </section>
  </Teleport>
</template>

<style scoped lang="scss">
@use "../option-list/option-list";

.formula-input-assist {
  @include option-list.surface;
  min-width: 210px;
  max-width: min(480px, calc(100vw - 24px));
  max-height: min(360px, calc(100vh - 40px));
  padding: var(--sheetcraft-menu-inset);
  background: var(--sheetcraft-surface-panel);
  border: 1px solid var(--sheetcraft-border-floating);
  border-radius: var(--sheetcraft-radius-floating);
  box-shadow: var(--sheetcraft-shadow-menu);

  // Argument help may overlap the grid but must not intercept reference picks.
  &.is-help-only {
    pointer-events: none;
  }

  &__option {
    @include option-list.item;
    display: grid;
    grid-template-columns: 100px minmax(0, 1fr);
    align-items: center;
    min-height: 26px;
    gap: var(--sheetcraft-space-2);
    padding: 2px 9px;
    border-radius: var(--sheetcraft-radius-menu-item);

    strong {
      font-weight: var(--sheetcraft-font-weight-medium);
    }

    span {
      overflow: hidden;
      color: var(--sheetcraft-text-secondary);
      font-size: var(--sheetcraft-font-size-body-small);
      line-height: var(--sheetcraft-line-height-body-small);
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  &__help {
    display: grid;
    gap: 3px;
    margin: 4px 0 0;
    padding: 8px;
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
    border-top: 1px solid var(--sheetcraft-border-subtle);

    code {
      font-size: inherit;
    }
  }
}
</style>
