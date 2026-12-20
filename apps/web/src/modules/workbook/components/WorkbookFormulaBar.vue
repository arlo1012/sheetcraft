<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, ref, useId, watch } from "vue";
import { ChevronDown, Eye, Pencil, Search } from "lucide-vue-next";
import { Textarea } from "tdesign-vue-next/es/textarea";
import { vNativeControl } from "../../../shared/tdesign/native-control";
import { useAppI18n } from "../../../shared/i18n";
import { insertTextAtSelection } from "../../../shared/forms/text-selection";
import { isCellEditSessionTarget } from "../../../shared/cell-editing/cell-edit-focus";
import type { CellAddress, CellRange, SheetEvaluator, Workbook } from "@sheetcraft/core/workbook";
import { evaluateFormulaSelection, type CellContent } from "@sheetcraft/core/formula";
import { getCellAddressLabel } from "@sheetcraft/core/coordinates";
import FormulaInputAssist from "../../../shared/formula-editing/FormulaInputAssist.vue";
import FormulaTextOverlay from "../../../shared/formula-editing/FormulaTextOverlay.vue";
import { getFormulaReferenceTokens } from "../../../shared/formula-editing/formula-reference-tokens";
import {
  isExplicitWarningConfirmationKey,
  useCellEditSession,
  type CellEditSession,
  type CellEditCommit,
} from "../../../shared/cell-editing/useCellEditSession";
import WorkbookFormulaBarAddressInput, {
  type AddressInputDefinedName,
} from "./WorkbookFormulaBarAddressInput.vue";
import CellTextInput from "../../../shared/cell-editing/CellTextInput.vue";
import { getInputFontRuns } from "../../../shared/cell-editing/input-font-runs";
import { isComposingKeyboardEvent } from "../../../shared/keyboard/shortcut-dispatcher";
import {
  getWorkbookHistoryShortcut,
  type WorkbookHistoryShortcut,
} from "../../../shared/keyboard/workbook-history-shortcuts";

const props = defineProps<{
  address: CellAddress;
  addressLabel: string;
  selectionDimensionLabel?: string;
  definedNames?: readonly AddressInputDefinedName[];
  tableNames?: readonly string[];
  inputValue: string;
  content?: CellContent | null;
  asText?: boolean;
  searchOpen?: boolean;
  previewing?: boolean;
  previewValue?: string;
  formulaEditorDisabled?: boolean;
  sheetId?: string;
  sheetName?: string;
  workbook?: Workbook;
  evaluator?: SheetEvaluator;
  editTargetSheetName?: string;
  editSession?: CellEditSession;
  spillFormula?: string;
  handleReferenceKeydown?: (event: KeyboardEvent) => boolean;
  onCreateDefinedName?: (name: string) => void;
  readOnly?: boolean;
}>();

const emit = defineEmits<{
  clipboardCopy: [];
  navigate: [address: string];
  createName: [name: string];
  commitCell: [payload: CellEditCommit];
  fillSelection: [payload: CellEditCommit];
  traverse: [
    payload: {
      address: CellAddress;
      direction: "up" | "down" | "left" | "right";
      sheetId?: string;
    },
  ];
  openSearch: [];
  openFormulaEditor: [];
  openInsertFunction: [];
  updatePreviewing: [previewing: boolean];
  cancelEdit: [sheetId: string | undefined];
}>();

const { t } = useAppI18n();
const instance = getCurrentInstance();
const formulaInputId = `formula-bar-input-${useId()}`;
const formulaInput = ref<HTMLTextAreaElement>();
const richInputRef = ref<InstanceType<typeof CellTextInput>>();
const formulaBarRoot = ref<HTMLDivElement>();
const expanded = ref(false);

function navigate(address: string): void {
  emit("navigate", address);
}

function getCreateDefinedNameHandler(): ((name: string) => void) | undefined {
  const hasCreateNameEmit = Boolean(instance?.vnode.props?.onCreateName);
  if (!props.onCreateDefinedName && !hasCreateNameEmit) return undefined;
  return (name: string) => {
    props.onCreateDefinedName?.(name);
    if (hasCreateNameEmit) emit("createName", name);
  };
}

function cancelAddressEdit(): void {
  emit("cancelEdit", props.sheetId);
}

function togglePreview(): void {
  if (!isComposing.value) emit("updatePreviewing", !props.previewing);
}

function openInsertFunction(): void {
  if (!formulaToolsDisabled.value) {
    emit("openInsertFunction");
  }
}

function openFormulaEditor(): void {
  if (!formulaToolsDisabled.value) {
    emit("openFormulaEditor");
  }
}

function setFormulaInput(element: HTMLInputElement | HTMLTextAreaElement | null): void {
  formulaInput.value = element instanceof HTMLTextAreaElement ? element : undefined;
}
const formulaAssistRef = ref<InstanceType<typeof FormulaInputAssist> | null>(null);
const formulaFocused = ref(false);
const editSession =
  props.editSession ??
  useCellEditSession({
    onCommit: ({ fillSelection, ...payload }) => {
      if (fillSelection) emit("fillSelection", payload);
      else emit("commitCell", payload);
    },
  });
const editingThisSheet = computed(
  () => editSession.state.active && editSession.state.owner?.sheetId === props.sheetId,
);
const editingFormulaSession = computed(
  () =>
    editSession.state.active &&
    !editSession.state.asText &&
    editSession.state.draft.startsWith("="),
);
const showsSessionDraft = computed(() => editingThisSheet.value || editingFormulaSession.value);
const editingThisCell = computed(
  () =>
    editingThisSheet.value &&
    editSession.state.owner?.address.row === props.address.row &&
    editSession.state.owner?.address.column === props.address.column,
);
const formulaOwnsSession = computed(
  () =>
    formulaFocused.value && editSession.state.active && editSession.state.surface === "formula-bar",
);
const formulaDraft = computed(() =>
  showsSessionDraft.value ? editSession.state.draft : props.inputValue,
);
const showSpillGhost = computed(
  () =>
    !props.previewing &&
    !showsSessionDraft.value &&
    !formulaDraft.value &&
    Boolean(props.spillFormula),
);
const formulaFontRuns = computed(() =>
  showsSessionDraft.value
    ? editSession.state.draftFontRuns
    : getInputFontRuns(props.inputValue, props.content),
);
const useRichText = computed(
  () =>
    !props.previewing &&
    (!formulaDraft.value.startsWith("=") || editSession.state.asText) &&
    (showsSessionDraft.value
      ? editSession.state.richTextMode
      : Boolean(formulaFontRuns.value?.length)),
);
const formulaTarget = computed(() => editSession.state.owner?.address ?? props.address);
const formulaTargetSheetId = computed(() => editSession.state.owner?.sheetId);
const formulaTargetLabel = computed(() =>
  showsSessionDraft.value
    ? `${!editingThisSheet.value && props.editTargetSheetName ? `${props.editTargetSheetName}!` : ""}${getCellAddressLabel(formulaTarget.value)}`
    : props.addressLabel,
);
const currentEditorAddress = computed(() =>
  formulaFocused.value ? formulaTargetLabel.value : props.addressLabel,
);
const editorLabel = computed(() => t("formulaBar.editor", { address: currentEditorAddress.value }));
const textareaLabel = computed(() =>
  props.previewing
    ? t("formulaBar.previewValue", { address: currentEditorAddress.value })
    : editorLabel.value,
);
const isComposing = computed(() => showsSessionDraft.value && editSession.state.composing);
const formulaToolsDisabled = computed(
  () => props.readOnly || props.formulaEditorDisabled || isComposing.value,
);
const showFormulaColors = computed(
  () =>
    !props.previewing &&
    !editSession.state.asText &&
    showsSessionDraft.value &&
    !isComposing.value &&
    formulaDraft.value.startsWith("="),
);
const coloredReferences = computed(() =>
  showFormulaColors.value ? getFormulaReferenceTokens(formulaDraft.value) : [],
);
let finishAfterComposition = false;
let compositionStartedHere = false;

watch(
  () => props.readOnly,
  (readOnly) => {
    if (!readOnly) return;
    editSession.cancel();
    formulaFocused.value = false;
    finishAfterComposition = false;
    compositionStartedHere = false;
  },
);

function readInputValue(event: Event): string {
  return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
}

function context() {
  return {
    address: { ...props.address },
    input: props.inputValue,
    content: props.content,
    asText: props.asText,
    ...(props.sheetId === undefined ? {} : { sheetId: props.sheetId }),
  };
}

function deferGridCompositionFocus(event: MouseEvent): void {
  if (
    event.button !== 0 ||
    props.readOnly ||
    props.previewing ||
    !isComposing.value ||
    editSession.state.surface !== "grid" ||
    !(event.target instanceof Element) ||
    !event.target.closest("[data-formula-input]")
  )
    return;
  const source = document.activeElement;
  if (!isCellEditSessionTarget(source, editSession.id)) return;
  // Moving focus now makes the browser commit the unfinished preedit text.
  event.preventDefault();
  const generation = editSession.state.generation;
  editSession.deferUntilCompositionEnd(() => {
    void nextTick(() => {
      if (
        document.activeElement === source &&
        editSession.state.active &&
        editSession.state.generation === generation &&
        !editSession.state.composing &&
        !props.readOnly &&
        !props.previewing
      )
        focus({ preserveSelection: true });
    });
  });
}

function onFormulaFocus(): void {
  if (props.readOnly || props.previewing) return;
  formulaFocused.value = true;
  finishAfterComposition = false;
  if (!formulaOwnsSession.value && !editingThisCell.value && !editingFormulaSession.value) {
    editSession.begin(context(), { surface: "formula-bar", mode: "append" });
  }
  if (editingThisCell.value || editingFormulaSession.value)
    editSession.activateSurface("formula-bar");
}

function ignoreLateCompositionInput(event: Event): void {
  if (
    formulaOwnsSession.value ||
    !(event instanceof InputEvent) ||
    !(event.target instanceof HTMLTextAreaElement) ||
    (event.inputType !== "insertFromComposition" && event.inputType !== "insertCompositionText")
  )
    return;
  // A deferred grid click can finish the draft before the browser's last input event.
  // Prevent the native textarea wrapper from adopting that discarded value.
  event.stopPropagation();
  event.target.value = showSpillGhost.value ? (props.spillFormula ?? "") : formulaDraft.value;
}

function onFormulaInput(event: Event): void {
  if (props.readOnly || props.previewing) {
    if (formulaInput.value)
      formulaInput.value.value = props.previewing ? (props.previewValue ?? "") : props.inputValue;
    return;
  }
  const value = readInputValue(event);
  const startsFormula = editSession.state.draft === "" && value.startsWith("=");
  if (
    !formulaOwnsSession.value &&
    !editSession.begin(context(), {
      surface: "formula-bar",
      mode: "replace",
      initialValue: value,
    })
  )
    return;
  editSession.activateSurface("formula-bar");
  if (event instanceof InputEvent && event.inputType === "insertFromPaste")
    editSession.markPasted();
  editSession.setDraft(value);
  if (startsFormula) editSession.setMode("point");
  void nextTick(captureSelection);
}

function onFormulaBeforeInput(event: Event): void {
  if (!(event instanceof InputEvent) || props.readOnly || props.previewing) return;
  if (event.inputType === "historyUndo" || event.inputType === "historyRedo") {
    if (applyFormulaDraftHistory(event.inputType === "historyUndo" ? "undo" : "redo"))
      event.preventDefault();
    return;
  }
  const input = formulaInput.value;
  if (input) editSession.prepareInput(input.selectionStart, input.selectionEnd, event.inputType);
}

function applyFormulaDraftHistory(action: WorkbookHistoryShortcut): boolean {
  const handled = action === "undo" ? editSession.undoDraft() : editSession.redoDraft();
  if (!handled) return false;
  void nextTick(() => {
    const selection = editSession.state.selection;
    formulaInput.value?.setSelectionRange(selection.start, selection.end, selection.direction);
  });
  return true;
}

function flushPendingEdit(): boolean {
  if (props.readOnly) return true;
  return editSession.flush();
}

function hasPendingEdit(): boolean {
  return !props.readOnly && editSession.hasPendingEdit();
}

function captureSelection(): void {
  if (useRichText.value) return;
  const input = formulaInput.value;
  if (!input || !formulaOwnsSession.value || props.previewing) return;
  editSession.setSelection(
    input.selectionStart,
    input.selectionEnd,
    input.selectionDirection ?? "none",
  );
}

function insertFormulaLineBreak(): void {
  if (props.readOnly || !formulaOwnsSession.value) return;
  if (useRichText.value) {
    richInputRef.value?.insertLineBreak();
    return;
  }
  const input = formulaInput.value;
  if (!input) {
    return;
  }
  const insertion = insertTextAtSelection(
    formulaDraft.value,
    input.selectionStart,
    input.selectionEnd,
    "\n",
  );
  applyFormulaTextEdit(insertion);
}

function applyFormulaTextEdit(edit: { value: string; caret: number; selectionEnd?: number }): void {
  if (props.readOnly || !formulaOwnsSession.value) return;
  const end = edit.selectionEnd ?? edit.caret;
  const input = formulaInput.value;
  editSession.setDraft(edit.value);
  if (!input) return;
  input.value = edit.value;
  input.setSelectionRange(edit.caret, end);
  editSession.setSelection(edit.caret, end);
  void nextTick(() => {
    input.setSelectionRange(edit.caret, end);
  });
}

function tryEvaluateFormulaSelection(): boolean {
  const source = formulaDraft.value;
  if (!source.startsWith("=") || editSession.state.asText || props.asText) return false;
  const workbook = props.workbook;
  const owner = editSession.state.owner;
  const targetSheetId = owner?.sheetId ?? props.sheetId ?? workbook?.activeSheetId;
  const targetAddress = owner?.address ?? props.address;
  if (!workbook || !targetSheetId) return false;
  const input = formulaInput.value;
  const selStart = input ? input.selectionStart : editSession.state.selection.start;
  const selEnd = input ? input.selectionEnd : editSession.state.selection.end;
  const resolvedEvaluator =
    props.evaluator?.forSheet?.(targetSheetId) ??
    (props.evaluator && workbook.activeSheetId === targetSheetId ? props.evaluator : undefined);
  const result = evaluateFormulaSelection(
    workbook,
    targetSheetId,
    targetAddress,
    source,
    selStart,
    selEnd,
    resolvedEvaluator,
  );
  if (!result.ok) return false;
  const nextValue = `${source.slice(0, result.start)}${result.replacementText}${source.slice(result.end)}`;
  const nextEnd = result.start + result.replacementText.length;
  applyFormulaTextEdit({ value: nextValue, caret: result.start, selectionEnd: nextEnd });
  return true;
}

function onFormulaKeydown(event: KeyboardEvent): void {
  if (props.readOnly || props.previewing || isComposingKeyboardEvent(event, isComposing.value))
    return;
  if (formulaAssistRef.value?.handleKeydown(event)) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  if (props.handleReferenceKeydown?.(event)) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  if (!formulaOwnsSession.value) return;
  const history = getWorkbookHistoryShortcut(event, { allowEditableTarget: true });
  if (history && !event.altKey) {
    event.preventDefault();
    event.stopPropagation();
    applyFormulaDraftHistory(history);
    return;
  }
  if (
    event.key === "F9" &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    formulaDraft.value.startsWith("=") &&
    !editSession.state.asText &&
    !props.asText
  ) {
    event.preventDefault();
    event.stopPropagation();
    tryEvaluateFormulaSelection();
    return;
  }
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    if (!editSession.finish({ complete: true, fillSelection: true })) return;
    formulaFocused.value = false;
    blurFormulaInput();
  } else if (event.key === "Enter" && event.altKey) {
    event.preventDefault();
    insertFormulaLineBreak();
  } else if (event.key === "Enter" || event.key === "Tab") {
    event.preventDefault();
    const owner = editSession.state.owner;
    if (
      !owner ||
      !editSession.finish({
        complete: true,
        confirmPendingWarning: isExplicitWarningConfirmationKey(event),
      })
    )
      return;
    emit("traverse", {
      address: { ...owner.address },
      ...(owner.sheetId === undefined ? {} : { sheetId: owner.sheetId }),
      direction:
        event.key === "Tab" ? (event.shiftKey ? "left" : "right") : event.shiftKey ? "up" : "down",
    });
    formulaFocused.value = false;
    blurFormulaInput();
  } else if (event.key === "Escape") {
    event.preventDefault();
    const ownerSheetId = editSession.state.owner?.sheetId;
    editSession.cancel();
    compositionStartedHere = false;
    finishAfterComposition = false;
    formulaFocused.value = false;
    blurFormulaInput();
    emit("cancelEdit", ownerSheetId);
  }
}

function onFormulaBlur(event: FocusEvent): void {
  if (props.readOnly) {
    formulaFocused.value = false;
    return;
  }
  captureSelection();
  const ownedBeforeBlur = formulaOwnsSession.value;
  formulaFocused.value = false;
  const next = event.relatedTarget;
  if (isCellEditSessionTarget(next, editSession.id)) return;
  if (!ownedBeforeBlur) return;
  if (isComposing.value) {
    finishAfterComposition = true;
    return;
  }
  editSession.finish();
}

function onFormulaCompositionStart(): void {
  if (props.readOnly || props.previewing) return;
  if (
    !formulaOwnsSession.value &&
    !editSession.begin(context(), {
      surface: "formula-bar",
      mode: "replace",
      initialValue: "",
    })
  ) {
    compositionStartedHere = false;
    return;
  }
  compositionStartedHere = formulaOwnsSession.value;
  if (!compositionStartedHere) return;
  editSession.activateSurface("formula-bar");
  editSession.startComposition();
  finishAfterComposition = false;
}

function onFormulaCompositionEnd(event: CompositionEvent): void {
  if (props.readOnly) return;
  if (!compositionStartedHere) return;
  compositionStartedHere = false;
  captureSelection();
  editSession.endComposition(readInputValue(event));
  if (finishAfterComposition) {
    finishAfterComposition = false;
    editSession.finish();
  }
}

function onRichCompositionEnd(value: string, _event: CompositionEvent): void {
  if (props.readOnly || !compositionStartedHere) return;
  compositionStartedHere = false;
  editSession.endComposition(value);
  if (finishAfterComposition) {
    finishAfterComposition = false;
    editSession.finish();
  }
}

function blurFormulaInput(): void {
  richInputRef.value?.element?.blur();
  formulaInput.value?.blur();
}

function focus(options: { preserveSelection?: boolean } = {}): void {
  if (props.previewing) {
    emit("updatePreviewing", false);
    void nextTick(() => focusInput(options));
    return;
  }
  focusInput(options);
}

function focusInput(options: { preserveSelection?: boolean }): void {
  if (useRichText.value) {
    richInputRef.value?.focus({
      selection:
        options.preserveSelection && showsSessionDraft.value
          ? editSession.state.selection
          : { start: formulaDraft.value.length, end: formulaDraft.value.length, direction: "none" },
    });
    return;
  }
  const input = formulaInput.value;
  if (!input) return;
  input.focus({ preventScroll: true });
  const selection =
    options.preserveSelection && showsSessionDraft.value
      ? editSession.state.selection
      : {
          start: input.value.length,
          end: input.value.length,
          direction: "none" as const,
        };
  input.setSelectionRange(selection.start, selection.end, selection.direction);
}

defineExpose({
  focusSearch: () =>
    formulaBarRoot.value?.querySelector<SVGSVGElement>("[data-search-trigger]")?.focus(),
  flushPendingEdit,
  hasPendingEdit,
  focus,
  get references() {
    return (formulaAssistRef.value?.references ?? []).filter((reference) =>
      reference.sheetName
        ? reference.sheetName.toLowerCase() === props.sheetName?.toLowerCase()
        : formulaTargetSheetId.value === props.sheetId,
    );
  },
  get editingFormula() {
    return formulaAssistRef.value?.editingFormula ?? false;
  },
  canPickReference: () => formulaAssistRef.value?.canPickReference() ?? false,
  pickReference: (
    range: CellRange,
    phase: "start" | "update" | "end",
    rangeKind?: "row-axis" | "column-axis" | "cells",
  ) => formulaAssistRef.value?.pickReference(range, phase, rangeKind) ?? false,
  get referenceActive() {
    return formulaFocused.value && (formulaAssistRef.value?.referenceActive ?? false);
  },
  get referenceRange() {
    return formulaAssistRef.value?.referenceRange ?? null;
  },
});
</script>

<template>
  <div
    ref="formulaBarRoot"
    class="workbook-formula-bar"
    role="group"
    :aria-label="t('formulaBar.label')"
    data-formula-bar
  >
    <WorkbookFormulaBarAddressInput
      :address-label="addressLabel"
      :selection-dimension-label="selectionDimensionLabel"
      :defined-names="definedNames"
      :navigate="navigate"
      :create-defined-name="getCreateDefinedNameHandler()"
      :cancel-edit="cancelAddressEdit"
    />

    <div class="workbook-formula-bar__editor" :class="{ 'is-expanded': expanded }">
      <div class="workbook-formula-bar__leading-actions" :data-cell-edit-session="editSession.id">
        <slot
          name="formula-controls"
          :previewing="previewing ?? false"
          :composing="isComposing"
          :disabled="formulaToolsDisabled"
          :preview="togglePreview"
          :insert="openInsertFunction"
        >
          <Eye
            class="workbook-formula-bar__action"
            :size="15"
            role="button"
            :tabindex="isComposing ? -1 : 0"
            :aria-label="t(previewing ? 'formulaBar.showFormula' : 'formulaBar.previewResult')"
            :title="t(previewing ? 'formulaBar.showFormula' : 'formulaBar.previewResult')"
            :aria-pressed="previewing ?? false"
            :aria-disabled="isComposing"
            data-formula-preview-trigger
            @mousedown.prevent
            @click="togglePreview"
            @keydown.enter.prevent="togglePreview"
            @keydown.space.prevent="togglePreview"
          />
          <span
            class="workbook-formula-bar__action workbook-formula-bar__fx"
            role="button"
            :tabindex="formulaToolsDisabled ? -1 : 0"
            :aria-label="t('formulaTools.insertFunction')"
            :title="t('formulaTools.insertFunction')"
            :aria-disabled="formulaToolsDisabled"
            aria-haspopup="dialog"
            data-formula-insert-trigger
            @click="openInsertFunction"
            @keydown.enter.prevent="openInsertFunction"
            @keydown.space.prevent="openInsertFunction"
            >fx</span
          >
        </slot>
      </div>
      <div class="workbook-formula-bar__formula" @mousedown.capture="deferGridCompositionFocus">
        <template v-if="useRichText">
          <span class="ui-visually-hidden">{{ editorLabel }}</span>
          <CellTextInput
            @clipboard-copy="emit('clipboardCopy')"
            ref="richInputRef"
            class="workbook-formula-bar__rich-input"
            :class="{ 'is-expanded': expanded }"
            :model-value="formulaDraft"
            :font-runs="formulaFontRuns"
            :edit-session="editSession"
            surface="formula-bar"
            :label="editorLabel"
            :read-only="readOnly || previewing"
            :wrap="expanded"
            :placeholder="t('formulaBar.placeholder')"
            data-formula-input
            @update:model-value="editSession.setDraft"
            @focus="onFormulaFocus"
            @blur="onFormulaBlur"
            @keydown="onFormulaKeydown"
            @composition-start="onFormulaCompositionStart"
            @composition-end="onRichCompositionEnd"
          />
        </template>
        <template v-else>
          <label :for="formulaInputId" class="ui-visually-hidden">{{ editorLabel }}</label>
          <Textarea
            v-native-control="{
              onElement: setFormulaInput,
              attributes: {
                id: formulaInputId,
                name: 'formula-bar-input',
                ...formulaAssistRef?.inputAria,
                'aria-label': textareaLabel,
                'aria-readonly': readOnly || previewing ? true : undefined,
                'aria-keyshortcuts': 'Alt+Enter Control+F2 F2 F4',
                'data-formula-input': '',
                'data-cell-edit-session': editSession.id,
                'data-cell-edit-surface': 'formula-bar',
                rows: expanded ? 5 : 1,
                wrap: expanded ? 'soft' : 'off',
                autocomplete: 'off',
                spellcheck: false,
              },
            }"
            class="sheetcraft-formula-textarea"
            :class="{
              'has-formula-colors': showFormulaColors,
              'is-expanded': expanded,
              'is-spill-ghost': showSpillGhost,
            }"
            :value="
              previewing
                ? (previewValue ?? '')
                : showSpillGhost
                  ? (spillFormula ?? '')
                  : formulaDraft
            "
            :readonly="readOnly || previewing"
            :placeholder="t('formulaBar.placeholder')"
            @input.capture="ignoreLateCompositionInput"
            @input="onFormulaInput"
            @beforeinput.capture="onFormulaBeforeInput"
            @paste.capture="editSession.markPasted()"
            @focus="onFormulaFocus"
            @blur="(_value, { e }) => onFormulaBlur(e)"
            @keydown="(_value, { e }) => onFormulaKeydown(e)"
            @select="captureSelection"
            @keyup="captureSelection"
            @click="captureSelection"
            @compositionstart="onFormulaCompositionStart"
            @compositionend="onFormulaCompositionEnd"
          />
        </template>
        <FormulaTextOverlay
          :input="formulaInput"
          :value="formulaDraft"
          :references="coloredReferences"
          :active="showFormulaColors"
        />
        <FormulaInputAssist
          ref="formulaAssistRef"
          :value="formulaDraft"
          :input="formulaInput"
          :active="
            !readOnly &&
            !useRichText &&
            !previewing &&
            formulaFocused &&
            formulaOwnsSession &&
            !editSession.state.asText &&
            editSession.state.surface === 'formula-bar'
          "
          :composing="isComposing"
          :reference-sheet-name="formulaTargetSheetId !== sheetId ? sheetName : undefined"
          :defined-names="definedNames?.map((item) => item.name)"
          :table-names="tableNames"
          @text-edit="applyFormulaTextEdit"
        />
      </div>
      <ChevronDown
        class="workbook-formula-bar__action workbook-formula-bar__expand-trigger"
        :class="{ 'is-expanded': expanded }"
        :size="15"
        role="button"
        tabindex="0"
        :aria-label="t(expanded ? 'formulaBar.collapse' : 'formulaBar.expand')"
        :title="t(expanded ? 'formulaBar.collapse' : 'formulaBar.expand')"
        :aria-expanded="expanded"
        :data-cell-edit-session="editSession.id"
        data-formula-expand-trigger
        @mousedown.prevent
        @click="expanded = !expanded"
        @keydown.enter.prevent="expanded = !expanded"
        @keydown.space.prevent="expanded = !expanded"
      />
      <Pencil
        class="workbook-formula-bar__action workbook-formula-bar__editor-trigger"
        :size="15"
        role="button"
        :tabindex="formulaToolsDisabled ? -1 : 0"
        :aria-label="t('formulaBar.openEditor')"
        :title="t('formulaBar.openEditor')"
        :aria-disabled="formulaToolsDisabled"
        :data-cell-edit-session="editSession.id"
        aria-haspopup="dialog"
        data-formula-editor-trigger
        @click="openFormulaEditor"
        @keydown.enter.prevent="openFormulaEditor"
        @keydown.space.prevent="openFormulaEditor"
      />
    </div>
    <span class="workbook-formula-bar__search-divider" aria-hidden="true" />
    <Search
      class="workbook-formula-bar__action workbook-formula-bar__search-trigger"
      :size="15"
      role="button"
      tabindex="0"
      :aria-label="t('navigation.findInSheet')"
      :title="t('navigation.findInSheet')"
      aria-haspopup="dialog"
      :aria-expanded="searchOpen ?? false"
      data-search-trigger
      @click="emit('openSearch')"
      @keydown.enter.prevent="emit('openSearch')"
      @keydown.space.prevent="emit('openSearch')"
    />
  </div>
</template>

<style scoped lang="scss">
.workbook-formula-bar {
  --formula-bar-action-size: var(--sheetcraft-control-height-m);
  --formula-bar-action-gap: var(--sheetcraft-space-2);

  display: grid;
  grid-template-columns: minmax(96px, 128px) minmax(0, 1fr) 1px var(--formula-bar-action-size);
  gap: var(--formula-bar-action-gap);
  align-items: center;
  min-width: 0;
  padding: var(--sheetcraft-space-2) var(--sheetcraft-space-4);
  background: var(--sheetcraft-surface-secondary);
  border-bottom: 1px solid var(--sheetcraft-border-control);

  &__editor {
    display: grid;
    grid-template-columns:
      calc(2 * var(--formula-bar-action-size) + var(--formula-bar-action-gap))
      minmax(0, 1fr) repeat(2, var(--formula-bar-action-size));
    gap: var(--formula-bar-action-gap);
    align-items: center;
    min-width: 0;

    &.is-expanded {
      .workbook-formula-bar__formula {
        z-index: 30;
      }
    }
  }

  &__formula {
    position: relative;
    min-width: 0;
    height: var(--sheetcraft-control-height-m);

    :deep(.sheetcraft-formula-textarea.is-spill-ghost textarea) {
      color: var(--sheetcraft-text-muted);
      font-style: italic;
    }
  }

  &__rich-input {
    box-sizing: border-box;
    width: 100%;
    height: var(--formula-bar-action-size);
    padding: 5px 8px;
    border: 1px solid var(--sheetcraft-border-control);
    border-radius: var(--sheetcraft-radius-default);
    background: var(--sheetcraft-surface-panel);
    font-size: 13px;
    line-height: 20px;
    &:focus {
      border-color: var(--sheetcraft-action-primary);
    }
    &.is-expanded {
      height: 112px;
    }
  }

  &__leading-actions {
    display: grid;
    grid-template-columns: repeat(2, var(--formula-bar-action-size));
    gap: var(--formula-bar-action-gap);
    align-items: center;
    height: var(--formula-bar-action-size);
    color: var(--sheetcraft-text-secondary);
  }

  &__action {
    box-sizing: border-box;
    width: var(--formula-bar-action-size);
    height: var(--formula-bar-action-size);
    padding: calc((var(--formula-bar-action-size) - 15px) / 2);
    flex: none;
    cursor: pointer;
    color: var(--sheetcraft-text-secondary);
    outline: none;

    &:hover,
    &[aria-pressed="true"] {
      color: var(--sheetcraft-text-primary);
    }

    &[aria-disabled="true"] {
      cursor: default;
      opacity: 0.4;
    }
  }

  &__fx {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    font-family: Georgia, serif;
    font-size: 14px;
    font-style: italic;
  }

  &__expand-trigger {
    &.is-expanded {
      transform: rotate(180deg);
    }
  }

  &__search-divider {
    align-self: center;
    height: 16px;
    background: var(--sheetcraft-border-control);
  }

  @media (max-width: 520px) {
    grid-template-columns: minmax(84px, 108px) minmax(0, 1fr) 1px var(--formula-bar-action-size);
    padding-inline: var(--sheetcraft-space-2);
  }
}
</style>
