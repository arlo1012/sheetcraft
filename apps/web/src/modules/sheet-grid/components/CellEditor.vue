<script setup lang="ts">
import { computed, nextTick, ref, useId, watch, type CSSProperties } from "vue";
import type { CellTextLayout } from "../../../shared/cell-text/text-presentation";
import {
  browserCellTextMeasurer,
  cellTextFontRevision,
} from "../../../shared/cell-text/text-metrics";
import { cellTextFormatShortcut } from "../../../shared/cell-editing/cell-text-format-shortcut";
import { createTextCaret } from "../../../shared/cell-editing/text-caret";
import { cellCaretAtPoint } from "../cell-caret";
import { useAppI18n } from "../../../shared/i18n";
import { insertTextAtSelection } from "../../../shared/forms/text-selection";
import FormulaInputAssist from "../../../shared/formula-editing/FormulaInputAssist.vue";
import FormulaTextOverlay from "../../../shared/formula-editing/FormulaTextOverlay.vue";
import { getFormulaReferenceTokens } from "../../../shared/formula-editing/formula-reference-tokens";
import type { FormulaReferenceEditor } from "../../../shared/formula-editing/formula-editor-contract";
import type { CellEditSession } from "../../../shared/cell-editing/useCellEditSession";
import CellTextInput from "../../../shared/cell-editing/CellTextInput.vue";
import type { CellStyle } from "@sheetcraft/core/style";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import type { Rect, Size } from "@sheetcraft/sheet-engine/geometry";

const { t } = useAppI18n();
const editorId = `cell-editor-${useId()}`;

const props = defineProps<{
  modelValue: string;
  addressLabel: string;
  displayValue: string;
  editing: boolean;
  composing: boolean;
  wrapText: boolean;
  cellRect: Rect;
  viewportSize: Size;
  style?: CSSProperties;
  frameStyle?: CSSProperties;
  baseStyle?: Readonly<CellStyle>;
  theme?: WorkbookTheme;
  editSession?: CellEditSession;
  scale?: number;
  gridLineWidth?: number;
  draftLayout?: CellTextLayout;
  nativeDraft?: boolean;
  definedNames?: readonly string[];
  tableNames?: readonly string[];
}>();

const emit = defineEmits<{
  clipboardCopy: [];
  "update:modelValue": [value: string];
  keydown: [event: KeyboardEvent];
  blur: [event: FocusEvent];
  compositionStart: [event: CompositionEvent];
  compositionEnd: [value: string, event: CompositionEvent];
  copy: [event: ClipboardEvent];
  cut: [event: ClipboardEvent];
  paste: [event: ClipboardEvent];
}>();

const inputRef = ref<HTMLTextAreaElement | null>(null);
const richInputRef = ref<InstanceType<typeof CellTextInput>>();
const useRichText = computed(
  () =>
    props.editing &&
    props.editSession?.state.richTextMode &&
    (!props.modelValue.startsWith("=") || props.editSession.state.asText),
);
const formulaAssistRef = ref<
  | (FormulaReferenceEditor & {
      handleKeydown: (event: KeyboardEvent) => boolean;
      inputAria: Readonly<Record<string, string | boolean | undefined>>;
    })
  | null
>(null);
const measuredWidth = ref(0);
const measuredHeight = ref(0);
const edge = computed(() => props.gridLineWidth ?? 1);
const EDITOR_TRAILING_SAFETY_SPACE = 6;
let measurementSequence = 0;
let caretMeasureContext: CanvasRenderingContext2D | null | undefined;
let nativeCaret:
  | {
      value: string;
      line: number;
      font: string;
      scale: number;
      fontRevision: number;
      atX: ReturnType<typeof createTextCaret>;
    }
  | undefined;

const minimumFrameSize = computed(() => ({
  width: props.cellRect.width + edge.value,
  height: props.cellRect.height + edge.value,
}));
const maximumFrameSize = computed(() => ({
  width: Math.max(
    minimumFrameSize.value.width,
    props.viewportSize.width - props.cellRect.x + edge.value,
  ),
  height: Math.max(
    minimumFrameSize.value.height,
    props.viewportSize.height - props.cellRect.y + edge.value,
  ),
}));
const canvasText = computed(() => Boolean(props.draftLayout && !props.nativeDraft));
const expanded = computed(
  () =>
    props.editing &&
    !props.draftLayout &&
    (measuredWidth.value > minimumFrameSize.value.width ||
      measuredHeight.value > minimumFrameSize.value.height),
);
const editorFrameStyle = computed<CSSProperties>(() => ({
  ...(expanded.value
    ? props.frameStyle
    : props.editing
      ? { alignItems: props.frameStyle?.alignItems }
      : {}),
  left: `-${edge.value}px`,
  top: `-${edge.value}px`,
  "--editor-edge": `${edge.value}px`,
  width: `${props.editing ? measuredWidth.value : minimumFrameSize.value.width}px`,
  height: `${props.editing ? measuredHeight.value : minimumFrameSize.value.height}px`,
}));
const accessibleLabel = computed(() => {
  if (props.editing) {
    return t("cell.edit", { address: props.addressLabel });
  }

  return t("cell.value", {
    address: props.addressLabel,
    value: props.displayValue || t("cell.blank"),
  });
});
const formulaInputAria = computed(() => formulaAssistRef.value?.inputAria ?? {});
const showFormulaColors = computed(
  () =>
    props.editing &&
    !props.composing &&
    !props.editSession?.state.asText &&
    props.modelValue.startsWith("="),
);
const coloredReferences = computed(() =>
  showFormulaColors.value ? getFormulaReferenceTokens(props.modelValue) : [],
);
const formulaAssistActive = computed(
  () =>
    props.editing &&
    !props.editSession?.state.asText &&
    (!props.editSession || props.editSession.state.surface === "grid"),
);

async function measureEditor(): Promise<void> {
  const sequence = ++measurementSequence;
  if (!props.editing) nativeCaret = undefined;
  // A DOM scrollWidth rounded differently must not expand a draft that fits the grid.
  if (!props.editing || props.draftLayout) {
    measuredWidth.value = minimumFrameSize.value.width;
    measuredHeight.value = minimumFrameSize.value.height;
    return;
  }

  await nextTick();
  const input = useRichText.value ? richInputRef.value?.element : inputRef.value;
  if (!input || sequence !== measurementSequence || !props.editing) {
    return;
  }

  // Temporarily probe at minimum size within the same microtask so shrinking
  // on backspace measures accurately without a shrink-then-grow paint flicker.
  const borderSize = 2 * edge.value;
  const prevWidth = input.style.width;
  const prevHeight = input.style.height;
  if (!props.wrapText && measuredWidth.value > minimumFrameSize.value.width) {
    input.style.width = `${Math.max(1, minimumFrameSize.value.width - borderSize)}px`;
  }
  if (measuredHeight.value > minimumFrameSize.value.height) {
    input.style.height = `${Math.max(1, minimumFrameSize.value.height - borderSize)}px`;
  }
  const scrollWidth = input.scrollWidth;
  const clientWidth = input.clientWidth;
  const scrollHeight = input.scrollHeight;
  const clientHeight = input.clientHeight;
  input.style.width = prevWidth;
  input.style.height = prevHeight;

  const contentWidth =
    !props.wrapText && scrollWidth > clientWidth
      ? scrollWidth + borderSize + EDITOR_TRAILING_SAFETY_SPACE
      : minimumFrameSize.value.width;
  const contentHeight =
    scrollHeight > clientHeight ? scrollHeight + borderSize : minimumFrameSize.value.height;
  measuredWidth.value = Math.min(
    maximumFrameSize.value.width,
    Math.max(minimumFrameSize.value.width, contentWidth),
  );
  measuredHeight.value = Math.min(
    maximumFrameSize.value.height,
    Math.max(minimumFrameSize.value.height, contentHeight),
  );
}

watch(
  () => [
    props.modelValue,
    props.editing,
    props.wrapText,
    props.draftLayout,
    edge.value,
    props.cellRect.x,
    props.cellRect.y,
    props.cellRect.width,
    props.cellRect.height,
    props.viewportSize.width,
    props.viewportSize.height,
    props.style,
    props.editSession?.state.draftFontRuns,
  ],
  () => void measureEditor(),
  { immediate: true, flush: "post" },
);

function readInputValue(event: Event): string {
  return (event.target as HTMLTextAreaElement).value;
}

function getCaretMeasureContext(): CanvasRenderingContext2D | null {
  if (caretMeasureContext === undefined) {
    caretMeasureContext =
      typeof document !== "undefined" && typeof CanvasRenderingContext2D !== "undefined"
        ? document.createElement("canvas").getContext("2d")
        : null;
  }
  return caretMeasureContext;
}

function getCaretIndex(clientX: number, clientY?: number): number {
  const input = inputRef.value;
  if (!input || typeof document === "undefined") {
    return 0;
  }

  const context = getCaretMeasureContext();
  if (!context) {
    return input.value.length;
  }

  const style = getComputedStyle(input);
  context.font = style.font || `${style.fontSize} ${style.fontFamily}`;
  const bounds = input.getBoundingClientRect();
  const scale = props.scale ?? 1;
  let contentX =
    (clientX - bounds.left) / scale -
    input.clientLeft -
    (parseFloat(style.paddingLeft) || 0) +
    input.scrollLeft;

  const lines = input.value.split("\n");
  let targetLineIndex = 0;
  if (clientY !== undefined && lines.length > 1) {
    const fontSize = parseFloat(style.fontSize) || 13;
    const parsedLineHeight = parseFloat(style.lineHeight);
    const lineHeight = Number.isFinite(parsedLineHeight) ? parsedLineHeight : fontSize * 1.25;
    const contentY =
      (clientY - bounds.top) / scale -
      input.clientTop -
      (parseFloat(style.paddingTop) || 0) +
      input.scrollTop;
    targetLineIndex = Math.max(0, Math.min(lines.length - 1, Math.floor(contentY / lineHeight)));
  }

  let lineStartOffset = 0;
  for (let i = 0; i < targetLineIndex; i += 1) {
    lineStartOffset += (lines[i]?.length ?? 0) + 1;
  }
  const line = lines[targetLineIndex] ?? "";
  const freeWidth = Math.max(
    0,
    input.clientWidth -
      (parseFloat(style.paddingLeft) || 0) -
      (parseFloat(style.paddingRight) || 0) -
      context.measureText(line).width,
  );
  if (style.textAlign === "right") contentX -= freeWidth;
  if (style.textAlign === "center") contentX -= freeWidth / 2;
  const fontRevision = cellTextFontRevision.value;
  if (
    !nativeCaret ||
    nativeCaret.value !== input.value ||
    nativeCaret.line !== targetLineIndex ||
    nativeCaret.font !== context.font ||
    nativeCaret.scale !== scale ||
    nativeCaret.fontRevision !== fontRevision
  ) {
    nativeCaret = {
      value: input.value,
      line: targetLineIndex,
      font: context.font,
      scale,
      fontRevision,
      atX: createTextCaret(line, (text) => context.measureText(text).width),
    };
  }
  return lineStartOffset + nativeCaret.atX(contentX);
}

function focus(options?: {
  selectAll?: boolean;
  clientX?: number;
  clientY?: number;
  selection?: {
    start: number;
    end: number;
    direction: "none" | "forward" | "backward";
  };
}): void {
  if (
    props.draftLayout &&
    options?.clientX !== undefined &&
    options.clientY !== undefined &&
    !options.selectAll &&
    !options.selection
  ) {
    const element = useRichText.value ? richInputRef.value?.element : inputRef.value;
    const anchor = element?.closest("[data-cell-editor-anchor]")?.getBoundingClientRect();
    if (anchor) {
      const scale = props.scale ?? 1;
      const offset = cellCaretAtPoint(
        props.modelValue,
        props.draftLayout,
        (options.clientX - anchor.left) / scale,
        (options.clientY - anchor.top) / scale,
        browserCellTextMeasurer,
      );
      props.editSession?.setCaret(offset);
      options = {
        selection: props.editSession?.state.selection ?? {
          start: offset,
          end: offset,
          direction: "none",
        },
      };
    }
  }
  if (useRichText.value) {
    richInputRef.value?.focus(options);
    return;
  }
  const input = inputRef.value;
  if (!input) {
    return;
  }

  input.focus({ preventScroll: true });
  if (options?.selectAll) {
    input.select();
    return;
  }
  if (options?.selection) {
    input.setSelectionRange(
      options.selection.start,
      options.selection.end,
      options.selection.direction,
    );
    return;
  }

  const caretIndex =
    options?.clientX === undefined
      ? input.value.length
      : getCaretIndex(options.clientX, options.clientY);
  input.setSelectionRange(caretIndex, caretIndex);
}

function insertText(text: string): void {
  if (!text) return;
  if (useRichText.value) {
    if (text === "\n") {
      richInputRef.value?.insertLineBreak();
    }
    return;
  }
  const input = inputRef.value;
  if (!input) {
    return;
  }
  const insertion = insertTextAtSelection(
    props.modelValue,
    input.selectionStart,
    input.selectionEnd,
    text,
  );
  emit("update:modelValue", insertion.value);
  void nextTick(() => {
    input.setSelectionRange(insertion.caret, insertion.caret);
  });
}

function insertLineBreak(): void {
  insertText("\n");
}

function onFrameMousedown(event: MouseEvent): void {
  if (!props.editing || event.target !== event.currentTarget) {
    return;
  }
  event.preventDefault();
  focus({ clientX: event.clientX, clientY: event.clientY });
}

function onFormulaTextEdit(payload: { value: string; caret: number }): void {
  emit("update:modelValue", payload.value);
  props.editSession?.setSelection(payload.caret, payload.caret);
  void nextTick(() => {
    const input = inputRef.value;
    if (input) {
      input.setSelectionRange(payload.caret, payload.caret);
      captureSelection();
    }
  });
}

function captureSelection(): void {
  const input = inputRef.value;
  if (!input || !props.editSession?.state.active || props.editSession.state.surface !== "grid")
    return;
  props.editSession.setSelection(
    input.selectionStart,
    input.selectionEnd,
    input.selectionDirection ?? "none",
  );
}

function onFocus(): void {
  if (props.editSession?.state.active) props.editSession.activateSurface("grid");
}

// Enter ends the session synchronously. The reused textarea can still receive
// its native line break before Vue updates the editing prop or after navigation.
function isIdleLineBreak(event: Event): boolean {
  if (props.editSession?.state.active ?? props.editing) return false;
  if (event instanceof InputEvent) {
    if (event.isComposing) return false;
    if (event.inputType === "insertLineBreak" || event.inputType === "insertParagraph") return true;
    if (event.inputType && event.inputType !== "insertText") return false;
    if (event.data != null)
      return event.data === "\n" || event.data === "\r" || event.data === "\r\n";
  }
  return event.type === "input" && readInputValue(event) === "\n";
}

let completedComposition: string | undefined;
function onCompositionEnd(event: CompositionEvent): void {
  emit("compositionEnd", readInputValue(event), event);
  // A deferred click can finish the edit synchronously inside compositionEnd.
  completedComposition =
    props.editSession?.state.active === false && event.data ? event.data : undefined;
  if (props.editSession?.state.active === false) {
    (event.target as HTMLTextAreaElement).value = "";
  }
}

function onInput(event: Event): void {
  const repeatedComposition =
    completedComposition !== undefined &&
    !props.editSession?.state.active &&
    event instanceof InputEvent &&
    (event.inputType === "insertFromComposition" || event.inputType === "insertCompositionText") &&
    event.data === completedComposition;
  completedComposition = undefined;
  if (repeatedComposition || isIdleLineBreak(event)) {
    (event.target as HTMLTextAreaElement).value = "";
    return;
  }
  if (props.editSession?.state.active === false && event instanceof InputEvent && event.isComposing)
    return;
  if (props.editing && event instanceof InputEvent && event.inputType === "insertFromPaste")
    props.editSession?.markPasted();
  emit("update:modelValue", readInputValue(event));
  // A denied edit leaves the model unchanged, so Vue has no new value to render.
  if (props.editSession?.state.active === false) {
    (event.target as HTMLTextAreaElement).value = "";
    return;
  }
  void nextTick(captureSelection);
}

function onBeforeInput(event: Event): void {
  if (isIdleLineBreak(event)) {
    event.preventDefault();
    return;
  }
  if (!(event instanceof InputEvent) || !props.editing) return;
  if (
    props.editSession &&
    (event.inputType === "historyUndo" || event.inputType === "historyRedo")
  ) {
    const handled =
      event.inputType === "historyUndo"
        ? props.editSession.undoDraft()
        : props.editSession.redoDraft();
    if (handled) {
      event.preventDefault();
      void nextTick(() => focus({ selection: props.editSession!.state.selection }));
    }
    return;
  }
  const input = inputRef.value;
  if (input)
    props.editSession?.prepareInput(input.selectionStart, input.selectionEnd, event.inputType);
}

function onPaste(event: ClipboardEvent): void {
  if (props.editing) props.editSession?.markPasted();
  emit("paste", event);
}

function onBlur(event: FocusEvent): void {
  // Replacing the idle textarea with the rich editor also fires a native blur.
  if (useRichText.value) return;
  captureSelection();
  emit("blur", event);
}

function onKeydown(event: KeyboardEvent): void {
  const patch = cellTextFormatShortcut(event);
  if (patch && props.editing && !props.composing && !useRichText.value && props.editSession) {
    captureSelection();
    if (
      props.editSession.applySelectionFormat(patch, { toggle: true, baseStyle: props.baseStyle })
    ) {
      event.preventDefault();
      event.stopPropagation();
      void nextTick(() => richInputRef.value?.focus());
      return;
    }
  }
  if (formulaAssistRef.value?.handleKeydown(event)) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  emit("keydown", event);
}

function setSelectionRange(start: number, end: number): void {
  const input = inputRef.value;
  if (!input) return;
  input.setSelectionRange(start, end, "forward");
  captureSelection();
}

defineExpose({
  focus,
  setSelectionRange,
  insertLineBreak,
  insertText,
  get formulaReferenceEditor() {
    return formulaAssistRef.value;
  },
});
</script>

<template>
  <div
    class="cell-editor-frame"
    :class="{ 'is-editing': editing, 'is-expanded': expanded }"
    :style="editorFrameStyle"
    data-cell-editor-frame
    @mousedown.stop="onFrameMousedown"
    @dblclick.stop
  >
    <CellTextInput
      @clipboard-copy="emit('clipboardCopy')"
      v-if="useRichText && editSession"
      ref="richInputRef"
      class="cell-editor is-editing"
      :class="{ 'is-wrapped': wrapText, 'has-canvas-text': canvasText }"
      :model-value="modelValue"
      :font-runs="editSession.state.draftFontRuns"
      :base-style="baseStyle"
      :theme="theme"
      :edit-session="editSession"
      surface="grid"
      :label="accessibleLabel"
      :wrap="wrapText"
      :hide-decorations="canvasText"
      :style="{ ...style, textDecoration: undefined }"
      :data-cell-editor="addressLabel"
      @update:model-value="emit('update:modelValue', $event)"
      @focus="onFocus"
      @keydown="onKeydown"
      @blur="emit('blur', $event)"
      @composition-start="emit('compositionStart', $event)"
      @composition-end="(value, event) => emit('compositionEnd', value, event)"
    />
    <textarea
      v-else
      :id="editorId"
      name="cell-editor"
      ref="inputRef"
      class="cell-editor"
      :class="{
        'is-editing': editing,
        'is-wrapped': wrapText,
        'has-formula-colors': showFormulaColors,
        'has-canvas-text': canvasText,
      }"
      :value="modelValue"
      rows="1"
      :wrap="wrapText ? 'soft' : 'off'"
      autocomplete="off"
      :spellcheck="false"
      :aria-label="accessibleLabel"
      v-bind="formulaInputAria"
      aria-keyshortcuts="Alt+Enter Control+F2 F2 F4"
      :data-cell-editor="addressLabel"
      :data-cell-edit-session="editSession?.id"
      data-cell-edit-surface="grid"
      :style="editing ? (canvasText ? { ...style, textDecoration: undefined } : style) : undefined"
      @input="onInput"
      @beforeinput="onBeforeInput"
      @focus="onFocus"
      @mousedown.stop
      @dblclick.stop
      @select="captureSelection"
      @mouseup="captureSelection"
      @keyup="captureSelection"
      @click="captureSelection"
      @keydown="onKeydown"
      @blur="onBlur"
      @compositionstart="emit('compositionStart', $event)"
      @compositionend="onCompositionEnd"
      @copy="emit('copy', $event)"
      @cut="emit('cut', $event)"
      @paste="onPaste"
    />
    <FormulaTextOverlay
      :input="inputRef"
      :value="modelValue"
      :references="coloredReferences"
      :active="showFormulaColors"
    />
    <FormulaInputAssist
      ref="formulaAssistRef"
      :value="modelValue"
      :input="inputRef"
      :active="formulaAssistActive"
      :composing="composing"
      :defined-names="definedNames"
      :table-names="tableNames"
      @text-edit="onFormulaTextEdit"
    />
  </div>
</template>

<style scoped lang="scss">
.cell-editor-frame {
  position: absolute;
  z-index: 3;
  display: flex;
  background: transparent;
  box-sizing: border-box;
  padding: var(--editor-edge);
  pointer-events: none;

  &.is-editing {
    z-index: 5;
    pointer-events: auto;
  }

  // The canvas keeps the cell fill and selection until the draft needs more space.
  &.is-expanded {
    background: var(--sheetcraft-surface-panel);
    // CSS borders round down at fractional densities. Keep the full grid stroke.
    box-shadow:
      inset 0 0 0 var(--editor-edge) var(--sheetcraft-action-primary),
      inset 0 0 0 100vmax color-mix(in srgb, var(--sheetcraft-action-primary) 8%, transparent);
  }
}

.cell-editor {
  width: 100%;
  height: 100%;
  min-width: 0;
  margin: 0;
  padding: 0 4px;
  overflow: hidden;
  background: transparent;
  border: 0;
  border-radius: 0;
  outline: none;
  color: transparent;
  caret-color: transparent;
  font-size: 13px;
  line-height: 1;
  pointer-events: none;
  resize: none;
  white-space: pre;

  &.is-editing {
    min-height: calc(1em + 2px);
    box-sizing: border-box;
    // Canvas text uses the cell bounds minus one logical pixel at right and bottom.
    padding: 2px max(0px, 6px - var(--editor-edge)) max(0px, 3px - var(--editor-edge)) 5px;
    // The frame's flex alignment positions the natural text block like the canvas.
    height: auto;
    max-height: 100%;
    field-sizing: content;
    overflow: auto;
    scrollbar-width: none;
    color: var(--sheetcraft-text-primary);
    caret-color: var(--sheetcraft-text-primary);
    line-height: 1.25;
    pointer-events: auto;

    &::-webkit-scrollbar {
      display: none;
      width: 0;
      height: 0;
    }
  }

  &.is-wrapped {
    overflow-x: hidden;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  &.has-canvas-text,
  &.has-formula-colors {
    -webkit-text-fill-color: transparent;
  }
}
</style>
