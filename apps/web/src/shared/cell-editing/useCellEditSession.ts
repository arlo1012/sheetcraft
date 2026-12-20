import type { CellAddress } from "@sheetcraft/core/workbook";
import type { CellContent, CellTextFontRun, CellTextRunStyle } from "@sheetcraft/core/formula";
import type { CellStyle } from "@sheetcraft/core/style";
import { formatCellContentForInput } from "@sheetcraft/core/input";
import {
  areCellTextFontRunsEqual,
  cloneCellTextFontRuns,
  getCellTextRunStyleOverride,
  getCellTextStyleSegments,
  isCellTextBoundary,
  normalizeCellTextFontRuns,
  normalizeCellTextRunStyle,
  replaceCellTextByDiff,
  replaceCellTextRange,
  type CellTextDocument,
} from "@sheetcraft/core/text-font-runs";
import { reactive, readonly } from "vue";
import { getCellTextGraphemes } from "@sheetcraft/sheet-engine/text-layout";
import { completeFormulaForCommit } from "../formula-editing/formula-commit";
import { getInputFontRuns } from "./input-font-runs";

export type CellEditSurface = "grid" | "formula-bar";

export type CellEditTarget = {
  sheetId?: string;
  address: CellAddress;
};

export type CellEditContext = CellEditTarget & {
  input: string;
  content?: CellContent | null;
  /** Optional cell-level style for inherited formatting state and toggles. */
  baseStyle?: Readonly<CellStyle>;
  /** Matches the owner's existing Text number-format input contract. */
  asText?: boolean;
};

export type CellTextRunFormatPatch = Partial<{
  [Key in keyof CellTextRunStyle]: CellTextRunStyle[Key] | null;
}>;

export type CellEditSelectionFormatState = Readonly<{
  canFormat: boolean;
  style: CellTextRunStyle;
  mixed: Partial<Record<keyof CellTextRunStyle, true>>;
}>;

export type CellEditCommit = CellEditTarget & {
  input: string;
  /** Apply this draft to the selection in one command, including the owner. */
  fillSelection?: boolean;
  /** UTF-16 ranges over input, including any literal escape prefix. */
  inputFontRuns?: CellTextFontRun[];
  /** Native editor paste stays target-only even when committed later with Enter. */
  inputOrigin?: "paste";
  /** A second explicit Enter that may confirm an already displayed warning. */
  confirmPendingWarning?: boolean;
};

export type CellEditFinishOptions = {
  complete?: boolean;
  fillSelection?: boolean;
  confirmPendingWarning?: boolean;
};

export type CellTextReplacementOptions = {
  /** Symbols and font-bearing literal clipboard text must remain string literals on commit. */
  preserveLiteral?: boolean;
  /** Keep Symbol's chosen font local to its inserted text, retaining the prior typing font. */
  preserveTypingFont?: boolean;
};

/** Only an unmodified, non-repeating Enter may confirm a pending warning. */
export function isExplicitWarningConfirmationKey(event: KeyboardEvent): boolean {
  return (
    event.key === "Enter" &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.repeat &&
    !event.isComposing
  );
}

type CellEditSelection = {
  start: number;
  end: number;
  direction: "none" | "forward" | "backward";
};

type CellEditState = {
  active: boolean;
  owner: CellEditTarget | null;
  source: string;
  draft: string;
  sourceFontRuns?: CellTextFontRun[];
  draftFontRuns?: CellTextFontRun[];
  richTextMode: boolean;
  asText: boolean;
  generation: number;
  revision: number;
  surface: CellEditSurface;
  selection: CellEditSelection;
  composing: boolean;
  mode: "edit" | "point";
};

export type CellEditSession = ReturnType<typeof useCellEditSession>;
let sessionSequence = 0;

function copyTarget(target: CellEditTarget): CellEditTarget {
  return target.sheetId === undefined
    ? { address: { ...target.address } }
    : { sheetId: target.sheetId, address: { ...target.address } };
}

function areTargetsEqual(left: CellEditTarget, right: CellEditTarget): boolean {
  return (
    left.sheetId === right.sheetId &&
    left.address.row === right.address.row &&
    left.address.column === right.address.column
  );
}

function clampSelectionOffset(offset: number, length: number): number {
  if (!Number.isFinite(offset)) return 0;
  return Math.max(0, Math.min(Math.trunc(offset), length));
}

function cloneRunStyle(style: CellTextRunStyle | undefined): CellTextRunStyle | undefined {
  if (!style) return undefined;
  return normalizeCellTextRunStyle({
    ...(style.fontFamily !== undefined ? { fontFamily: style.fontFamily } : {}),
    ...(style.fontTheme !== undefined ? { fontTheme: style.fontTheme } : {}),
    ...(style.fontSize !== undefined ? { fontSize: style.fontSize } : {}),
    ...(style.bold !== undefined ? { bold: style.bold } : {}),
    ...(style.italic !== undefined ? { italic: style.italic } : {}),
    ...(style.underline !== undefined ? { underline: style.underline } : {}),
    ...(style.strikethrough !== undefined ? { strikethrough: style.strikethrough } : {}),
    ...(style.fontScript !== undefined ? { fontScript: style.fontScript } : {}),
    ...(style.textColor !== undefined ? { textColor: style.textColor } : {}),
    ...(style.textColorTheme !== undefined ? { textColorTheme: { ...style.textColorTheme } } : {}),
  });
}

type MutableRunStyle = { -readonly [K in keyof CellTextRunStyle]?: CellTextRunStyle[K] };

function effectiveStyleAtSegment(
  runStyle: CellTextRunStyle | undefined,
  baseStyle?: Readonly<CellStyle>,
): MutableRunStyle {
  const effective: MutableRunStyle = {};
  const fontFamily = runStyle?.fontFamily ?? baseStyle?.fontFamily;
  if (fontFamily !== undefined) effective.fontFamily = fontFamily;
  const fontTheme =
    runStyle?.fontFamily !== undefined ? undefined : (runStyle?.fontTheme ?? baseStyle?.fontTheme);
  if (fontTheme !== undefined) effective.fontTheme = fontTheme;
  const fontSize = runStyle?.fontSize ?? baseStyle?.fontSize;
  if (fontSize !== undefined) effective.fontSize = fontSize;
  const bold = runStyle?.bold !== undefined ? runStyle.bold : baseStyle?.bold;
  if (bold !== undefined) effective.bold = bold;
  const italic = runStyle?.italic !== undefined ? runStyle.italic : baseStyle?.italic;
  if (italic !== undefined) effective.italic = italic;
  const underline =
    runStyle?.underline === false ? false : (runStyle?.underline ?? baseStyle?.underline);
  if (underline !== undefined) effective.underline = underline;
  const strikethrough =
    runStyle?.strikethrough !== undefined ? runStyle.strikethrough : baseStyle?.strikethrough;
  if (strikethrough !== undefined) effective.strikethrough = strikethrough;
  const fontScript =
    runStyle?.fontScript === false ? false : (runStyle?.fontScript ?? baseStyle?.fontScript);
  if (fontScript !== undefined) effective.fontScript = fontScript;
  const textColor = runStyle?.textColor ?? baseStyle?.textColor;
  if (textColor !== undefined) effective.textColor = textColor;
  const textColorTheme =
    runStyle?.textColor !== undefined
      ? undefined
      : (runStyle?.textColorTheme ?? baseStyle?.textColorTheme);
  if (textColorTheme !== undefined) effective.textColorTheme = { ...textColorTheme };
  return effective;
}

function areEffectiveFieldValuesEqual(
  key: keyof CellTextRunStyle,
  left: CellTextRunStyle[keyof CellTextRunStyle],
  right: CellTextRunStyle[keyof CellTextRunStyle],
): boolean {
  if (key === "textColorTheme") {
    const l = left as CellTextRunStyle["textColorTheme"];
    const r = right as CellTextRunStyle["textColorTheme"];
    return l?.slot === r?.slot && l?.tint === r?.tint;
  }
  return left === right;
}

function mergeRunStyleWithPatch(
  existing: CellTextRunStyle | undefined,
  patch: CellTextRunFormatPatch,
  baseStyle?: Readonly<CellStyle>,
): CellTextRunStyle | undefined {
  const next: MutableRunStyle = cloneRunStyle(existing) ?? {};
  if (patch.fontFamily !== undefined) {
    if (patch.fontFamily === null) delete next.fontFamily;
    else {
      next.fontFamily = patch.fontFamily;
      delete next.fontTheme;
    }
  }
  if (patch.fontTheme !== undefined) {
    if (patch.fontTheme === null) delete next.fontTheme;
    else {
      next.fontTheme = patch.fontTheme;
      delete next.fontFamily;
    }
  }
  if (patch.fontSize !== undefined) {
    if (patch.fontSize === null) delete next.fontSize;
    else next.fontSize = patch.fontSize;
  }
  if (patch.bold !== undefined) {
    if (patch.bold === null || (baseStyle !== undefined && !baseStyle.bold && patch.bold === false))
      delete next.bold;
    else next.bold = patch.bold;
  }
  if (patch.italic !== undefined) {
    if (
      patch.italic === null ||
      (baseStyle !== undefined && !baseStyle.italic && patch.italic === false)
    )
      delete next.italic;
    else next.italic = patch.italic;
  }
  if (patch.underline !== undefined) {
    if (
      patch.underline === null ||
      (baseStyle !== undefined && !baseStyle.underline && patch.underline === false)
    ) {
      delete next.underline;
    } else next.underline = patch.underline;
  }
  if (patch.strikethrough !== undefined) {
    if (
      patch.strikethrough === null ||
      (baseStyle !== undefined && !baseStyle.strikethrough && patch.strikethrough === false)
    ) {
      delete next.strikethrough;
    } else next.strikethrough = patch.strikethrough;
  }
  if (patch.fontScript !== undefined) {
    if (
      patch.fontScript === null ||
      (baseStyle !== undefined && !baseStyle.fontScript && patch.fontScript === false)
    ) {
      delete next.fontScript;
    } else next.fontScript = patch.fontScript;
  }
  if (patch.textColor !== undefined) {
    if (patch.textColor === null) delete next.textColor;
    else {
      next.textColor = patch.textColor;
      delete next.textColorTheme;
    }
  }
  if (patch.textColorTheme !== undefined) {
    if (patch.textColorTheme === null) delete next.textColorTheme;
    else {
      next.textColorTheme = { ...patch.textColorTheme };
      delete next.textColor;
    }
  }
  const normalized = normalizeCellTextRunStyle(next);
  return Object.keys(normalized).length ? normalized : undefined;
}

export function useCellEditSession(options: {
  canBegin?: (context: CellEditContext) => boolean;
  onCommit: (payload: CellEditCommit) => void | boolean | Promise<boolean>;
}) {
  const id = `cell-edit-${++sessionSequence}`;
  const mutableState = reactive<CellEditState>({
    active: false,
    owner: null,
    source: "",
    draft: "",
    richTextMode: false,
    asText: false,
    generation: 0,
    revision: 0,
    surface: "grid",
    selection: { start: 0, end: 0, direction: "none" },
    composing: false,
    mode: "edit",
  });
  const state = readonly(mutableState);
  // Presence matters: an absent style explicitly means the inherited cell style.
  type TypingFontAffinity = { caret: number; surface: CellEditSurface; style?: CellTextRunStyle };
  type DraftSnapshot = CellTextDocument & {
    selection: CellEditSelection;
    pasted: boolean;
    typingFontAffinity?: TypingFontAffinity;
  };
  type DraftEdit = CellTextDocument & { typingFontAffinity?: TypingFontAffinity };
  let typingFontAffinity: TypingFontAffinity | undefined;
  let sessionBaseStyle: CellStyle | undefined;
  let compositionStart: DraftSnapshot | undefined;
  let compositionEndAction: (() => void) | undefined;
  let pendingInput: DraftSnapshot | undefined;
  const undoDrafts: DraftSnapshot[] = [];
  const redoDrafts: DraftSnapshot[] = [];
  let pastedDraft = false;
  let rejectedFillRevision: number | undefined;
  let pendingCommit: Promise<boolean> | undefined;
  let compositionRevision = 0;
  let nextInputPlain = false;
  let pendingInputPlain = false;
  let compositionPlain = false;
  let boundaryText = "";
  let boundaries = [0];

  function graphemeBoundaries(): number[] {
    if (boundaryText !== mutableState.draft) {
      boundaryText = mutableState.draft;
      boundaries = [0];
      for (const grapheme of getCellTextGraphemes(boundaryText))
        boundaries.push(boundaries[boundaries.length - 1]! + grapheme.length);
    }
    return boundaries;
  }

  function previousBoundary(offset: number, inclusive = false): number {
    let previous = 0;
    for (const boundary of graphemeBoundaries()) {
      if (inclusive ? boundary > offset : boundary >= offset) break;
      previous = boundary;
    }
    return previous;
  }

  function wordBoundary(offset: number, direction: "backward" | "forward"): number {
    const text = mutableState.draft;
    const words =
      typeof Intl.Segmenter === "function"
        ? [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)]
        : [...text.matchAll(/\s+|[\p{L}\p{N}\p{M}_]+|[^\s\p{L}\p{N}\p{M}_]/gu)].map((match) => ({
            index: match.index,
            segment: match[0],
          }));
    if (direction === "backward") {
      let boundary = offset;
      for (let index = words.length - 1; index >= 0; index--) {
        const word = words[index]!;
        if (word.index >= offset) continue;
        boundary = word.index;
        if (!/^\s+$/u.test(word.segment)) break;
      }
      return boundary;
    }
    let boundary = offset;
    for (const word of words) {
      if (word.index + word.segment.length <= offset) continue;
      boundary = word.index + word.segment.length;
      if (!/^\s+$/u.test(word.segment)) break;
    }
    return boundary;
  }

  function snapshot(): DraftSnapshot {
    return {
      text: mutableState.draft,
      pasted: pastedDraft,
      ...(mutableState.draftFontRuns
        ? { fontRuns: cloneCellTextFontRuns(mutableState.draftFontRuns) }
        : {}),
      // Native deletion temporarily expands its caret into a range; history keeps the caret.
      selection:
        typingFontAffinity && mutableState.selection.start !== mutableState.selection.end
          ? { start: typingFontAffinity.caret, end: typingFontAffinity.caret, direction: "none" }
          : { ...mutableState.selection },
      typingFontAffinity: typingFontAffinity
        ? {
            caret: typingFontAffinity.caret,
            surface: typingFontAffinity.surface,
            ...(typingFontAffinity.style ? { style: cloneRunStyle(typingFontAffinity.style) } : {}),
          }
        : undefined,
    };
  }

  function applyDocument(document: CellTextDocument, record = true): boolean {
    const normalizedRuns = normalizeCellTextFontRuns(document.text, document.fontRuns);
    // Formula source has no character-font metadata; escaped literals still do.
    const fontRuns =
      document.text.startsWith("=") && !mutableState.asText ? undefined : normalizedRuns;
    if (
      document.text === mutableState.draft &&
      areCellTextFontRunsEqual(fontRuns, mutableState.draftFontRuns)
    )
      return false;
    if (record && !mutableState.composing) {
      undoDrafts.push(snapshot());
      if (undoDrafts.length > 200) undoDrafts.shift();
      redoDrafts.length = 0;
    }
    mutableState.draft = document.text;
    mutableState.draftFontRuns = fontRuns;
    if (fontRuns?.length) mutableState.richTextMode = true;
    mutableState.revision++;
    setSelection(
      mutableState.selection.start,
      mutableState.selection.end,
      mutableState.selection.direction,
    );
    return true;
  }

  function editedDocument(
    before: DraftSnapshot,
    value: string,
    plainInsertion: boolean,
  ): DraftEdit {
    const { start, end } = before.selection;
    const insertionLength = value.length - before.text.length + end - start;
    if (
      insertionLength >= 0 &&
      value.slice(0, start) === before.text.slice(0, start) &&
      value.slice(start + insertionLength) === before.text.slice(end)
    ) {
      const preservedAffinity =
        !plainInsertion &&
        before.typingFontAffinity?.surface === mutableState.surface &&
        (start === end
          ? before.typingFontAffinity.caret === start
          : insertionLength === 0 &&
            (before.typingFontAffinity.caret === start || before.typingFontAffinity.caret === end))
          ? before.typingFontAffinity
          : undefined;
      const document = replaceCellTextRange(
        before,
        start,
        end,
        value.slice(start, start + insertionLength),
        plainInsertion
          ? undefined
          : preservedAffinity
            ? preservedAffinity.style
            : getCellTextRunStyleOverride(before, start, start === end ? "backward" : "forward"),
      );
      return {
        ...document,
        ...(preservedAffinity
          ? { typingFontAffinity: { ...preservedAffinity, caret: document.caret } }
          : {}),
      };
    }
    // Non-native callers (formula assistance, replacement dialogs) provide no input range.
    return replaceCellTextByDiff(before, value);
  }

  function applyDraftEdit(document: DraftEdit, pasted: boolean): void {
    if (applyDocument(document) && pasted) pastedDraft = true;
    typingFontAffinity = undefined;
    if (document.typingFontAffinity) {
      setCaret(document.typingFontAffinity.caret);
      typingFontAffinity = {
        ...document.typingFontAffinity,
        caret: mutableState.selection.start,
      };
    }
  }

  function reset(): void {
    pendingCommit = undefined;
    mutableState.active = false;
    mutableState.owner = null;
    mutableState.source = "";
    mutableState.draft = "";
    mutableState.sourceFontRuns = undefined;
    mutableState.draftFontRuns = undefined;
    mutableState.richTextMode = false;
    mutableState.asText = false;
    mutableState.generation++;
    mutableState.revision = 0;
    rejectedFillRevision = undefined;
    mutableState.surface = "grid";
    mutableState.selection = { start: 0, end: 0, direction: "none" };
    mutableState.composing = false;
    mutableState.mode = "edit";
    compositionStart = undefined;
    compositionEndAction = undefined;
    pendingInput = undefined;
    typingFontAffinity = undefined;
    sessionBaseStyle = undefined;
    undoDrafts.length = 0;
    redoDrafts.length = 0;
    pastedDraft = false;
    nextInputPlain = false;
    pendingInputPlain = false;
    compositionPlain = false;
  }

  function begin(
    context: CellEditContext,
    beginOptions: { surface: CellEditSurface; mode: "append" | "replace"; initialValue?: string },
  ): boolean {
    if (mutableState.active) {
      if (!mutableState.owner || !areTargetsEqual(mutableState.owner, context)) return false;
      if (context.asText !== undefined) mutableState.asText = context.asText;
      if (context.baseStyle !== undefined) sessionBaseStyle = { ...context.baseStyle };
      activateSurface(beginOptions.surface);
      return true;
    }
    if (options.canBegin?.(context) === false) return false;

    const draft =
      beginOptions.mode === "append" ? context.input : (beginOptions.initialValue ?? "");
    const sourceFontRuns = getInputFontRuns(context.input, context.content);
    sessionBaseStyle = context.baseStyle ? { ...context.baseStyle } : undefined;
    mutableState.active = true;
    mutableState.asText = context.asText === true;
    pastedDraft = false;
    mutableState.owner = copyTarget(context);
    mutableState.source = context.input;
    mutableState.draft = draft;
    mutableState.sourceFontRuns = sourceFontRuns;
    mutableState.draftFontRuns =
      beginOptions.mode === "append"
        ? cloneCellTextFontRuns(mutableState.sourceFontRuns)
        : undefined;
    mutableState.richTextMode = Boolean(mutableState.draftFontRuns?.length);
    mutableState.generation++;
    mutableState.revision = 0;
    mutableState.surface = beginOptions.surface;
    mutableState.selection = { start: draft.length, end: draft.length, direction: "none" };
    mutableState.composing = false;
    mutableState.mode = beginOptions.mode === "replace" ? "point" : "edit";
    return true;
  }

  function activateSurface(surface: CellEditSurface): void {
    if (!mutableState.active) return;
    if (surface !== mutableState.surface) typingFontAffinity = undefined;
    mutableState.surface = surface;
  }

  function setDraft(value: string): void {
    if (!mutableState.active) return;
    const before = compositionStart ?? pendingInput ?? snapshot();
    const pasted = mutableState.composing ? compositionPlain : pendingInputPlain || nextInputPlain;
    applyDraftEdit(editedDocument(before, value, pasted), pasted);
    pendingInput = undefined;
    pendingInputPlain = false;
    nextInputPlain = false;
  }

  /** Captured before a native edit; protects repeated text and character-font identities. */
  function prepareInput(start: number, end: number, inputType?: string): void {
    if (!mutableState.active || mutableState.composing) return;
    const backwardDelete =
      inputType === "deleteContentBackward" || inputType === "deleteWordBackward";
    const forwardDelete = inputType === "deleteContentForward" || inputType === "deleteWordForward";
    const nativeRange =
      start !== end &&
      mutableState.selection.start === mutableState.selection.end &&
      typingFontAffinity?.caret === mutableState.selection.start &&
      ((backwardDelete && end === typingFontAffinity.caret) ||
        (forwardDelete && start === typingFontAffinity.caret));
    const affinity =
      typingFontAffinity && ((start === end && typingFontAffinity.caret === start) || nativeRange)
        ? typingFontAffinity
        : undefined;
    let nativeDeletion = Boolean(nativeRange);
    if (start === end) {
      if (inputType === "deleteContentBackward") {
        start = previousBoundary(start);
        nativeDeletion = true;
      } else if (inputType === "deleteContentForward") {
        end = graphemeBoundaries().find((offset) => offset > end) ?? mutableState.draft.length;
        nativeDeletion = true;
      } else if (inputType === "deleteWordBackward") {
        start = wordBoundary(start, "backward");
        nativeDeletion = true;
      } else if (inputType === "deleteWordForward") {
        end = wordBoundary(end, "forward");
        nativeDeletion = true;
      }
    }
    setSelection(start, end);
    if (nativeDeletion && affinity) typingFontAffinity = { ...affinity };
    pendingInput = { ...snapshot(), selection: { ...mutableState.selection } };
    pendingInputPlain = nextInputPlain || inputType === "insertFromPaste";
    nextInputPlain = false;
  }

  function replaceSelection(
    text: string,
    runStyle?: string | CellTextRunStyle,
    replacementOptions: CellTextReplacementOptions = {},
  ): boolean {
    if (!mutableState.active || mutableState.composing) return false;
    return replaceSelectionDocument(
      replaceCellTextRange({ text: "" }, 0, 0, text, runStyle),
      replacementOptions,
    );
  }

  /** Paste is one draft-history transaction, including inherited gaps and all font intervals. */
  function replaceSelectionDocument(
    document: CellTextDocument,
    replacementOptions: CellTextReplacementOptions = {},
  ): boolean {
    if (!mutableState.active || mutableState.composing) return false;
    const insertedRuns = normalizeCellTextFontRuns(document.text, document.fontRuns);
    // The editor's first apostrophe is a projection token, never part of an existing literal.
    // Inserted payload text, including its own apostrophes, remains real literal content.
    const prefix = replacementOptions.preserveLiteral && mutableState.draft.startsWith("'") ? 1 : 0;
    const before = snapshot();
    const source = prefix ? replaceCellTextRange(before, 0, prefix, "") : before;
    const start = Math.max(0, mutableState.selection.start - prefix);
    const end = Math.max(0, mutableState.selection.end - prefix);
    const result = replaceCellTextRange(source, start, end, document.text);
    let fontRuns = [
      ...(result.fontRuns ?? []),
      ...(insertedRuns ?? []).map((run) => ({
        ...run,
        start: run.start + start,
        end: run.end + start,
      })),
    ].sort((left, right) => left.start - right.start);
    let { text, caret } = result;
    if (replacementOptions.preserveLiteral) {
      const input = formatCellContentForInput({ kind: "literal", value: text });
      const inputPrefix = input.length - text.length;
      fontRuns = fontRuns.map((run) => ({
        ...run,
        start: run.start + inputPrefix,
        end: run.end + inputPrefix,
      }));
      caret += inputPrefix;
      text = input;
    }
    if (applyDocument({ text, fontRuns }) && (pendingInputPlain || nextInputPlain))
      pastedDraft = true;
    setCaret(caret);
    typingFontAffinity = replacementOptions.preserveTypingFont
      ? {
          caret: mutableState.selection.start,
          surface: mutableState.surface,
          style: before.typingFontAffinity
            ? cloneRunStyle(before.typingFontAffinity.style)
            : getCellTextRunStyleOverride(
                before,
                before.selection.start,
                before.selection.start === before.selection.end ? "backward" : "forward",
              ),
        }
      : undefined;
    pendingInput = undefined;
    pendingInputPlain = false;
    nextInputPlain = false;
    return true;
  }

  function restoreDraft(document: CellTextDocument): void {
    if (!mutableState.active || mutableState.composing) return;
    applyDocument(document);
    typingFontAffinity = undefined;
  }

  function moveDraftHistory(from: DraftSnapshot[], to: DraftSnapshot[]): boolean {
    if (!mutableState.active || mutableState.composing) return false;
    const previous = from.pop();
    if (!previous) return false;
    to.push(snapshot());
    applyDocument(previous, false);
    pastedDraft = previous.pasted;
    typingFontAffinity =
      previous.typingFontAffinity?.surface === mutableState.surface
        ? {
            caret: previous.typingFontAffinity.caret,
            surface: previous.typingFontAffinity.surface,
            ...(previous.typingFontAffinity.style
              ? { style: cloneRunStyle(previous.typingFontAffinity.style) }
              : {}),
          }
        : undefined;
    setSelection(previous.selection.start, previous.selection.end, previous.selection.direction);
    pendingInput = undefined;
    pendingInputPlain = false;
    nextInputPlain = false;
    return true;
  }
  function undoDraft(): boolean {
    return moveDraftHistory(undoDrafts, redoDrafts);
  }
  function redoDraft(): boolean {
    return moveDraftHistory(redoDrafts, undoDrafts);
  }

  function markPasted(): void {
    if (mutableState.active) nextInputPlain = true;
  }

  function setSelection(
    start: number,
    end: number,
    direction: CellEditSelection["direction"] = "none",
  ): void {
    if (!mutableState.active) return;
    let clampedStart = clampSelectionOffset(start, mutableState.draft.length);
    let clampedEnd = clampSelectionOffset(end, mutableState.draft.length);
    if (!isCellTextBoundary(mutableState.draft, clampedStart)) clampedStart--;
    if (!isCellTextBoundary(mutableState.draft, clampedEnd)) clampedEnd++;
    const graphemes = graphemeBoundaries();
    clampedStart = previousBoundary(clampedStart, true);
    clampedEnd = graphemes.find((offset) => offset >= clampedEnd) ?? mutableState.draft.length;
    mutableState.selection = {
      start: Math.min(clampedStart, clampedEnd),
      end: Math.max(clampedStart, clampedEnd),
      direction,
    };
    if (
      typingFontAffinity &&
      (mutableState.selection.start !== typingFontAffinity.caret ||
        mutableState.selection.end !== typingFontAffinity.caret)
    )
      typingFontAffinity = undefined;
  }

  /** A newly joined grapheme must not turn a post-insertion caret into a selection. */
  function setCaret(offset: number, affinity: "forward" | "backward" = "forward"): void {
    if (!mutableState.active) return;
    const clamped = clampSelectionOffset(offset, mutableState.draft.length);
    const caret =
      affinity === "backward"
        ? previousBoundary(clamped, true)
        : (graphemeBoundaries().find((boundary) => boundary >= clamped) ??
          mutableState.draft.length);
    mutableState.selection = { start: caret, end: caret, direction: "none" };
    if (typingFontAffinity?.caret !== caret) typingFontAffinity = undefined;
  }

  function setMode(mode: "edit" | "point"): void {
    if (mutableState.active) mutableState.mode = mode;
  }

  function flush(flushOptions: CellEditFinishOptions & { end?: boolean } = {}): boolean {
    if (!mutableState.active) return true;
    if (pendingCommit || mutableState.composing || !mutableState.owner) return false;

    if (flushOptions.complete) {
      if (!mutableState.asText) setDraft(completeFormulaForCommit(mutableState.draft));
      setSelection(
        mutableState.selection.start,
        mutableState.selection.end,
        mutableState.selection.direction,
      );
    }
    // Blur or save must not retry a rejected batch as a single-cell edit.
    if (!flushOptions.fillSelection && rejectedFillRevision === mutableState.revision) return false;
    if (
      mutableState.draft !== mutableState.source ||
      !areCellTextFontRunsEqual(mutableState.draftFontRuns, mutableState.sourceFontRuns) ||
      (flushOptions.fillSelection && mutableState.draft !== "") ||
      flushOptions.confirmPendingWarning
    ) {
      const commit: CellEditCommit = {
        ...copyTarget(mutableState.owner),
        input: mutableState.draft,
        ...(flushOptions.fillSelection ? { fillSelection: true } : {}),
        ...(mutableState.draftFontRuns?.length
          ? { inputFontRuns: cloneCellTextFontRuns(mutableState.draftFontRuns) }
          : {}),
        ...(pastedDraft ? { inputOrigin: "paste" } : {}),
        ...(flushOptions.confirmPendingWarning ? { confirmPendingWarning: true } : {}),
      };
      const { generation, revision } = mutableState;
      const startedComposition = compositionRevision;
      let accepted: ReturnType<typeof options.onCommit>;
      try {
        accepted = options.onCommit(commit);
      } catch {
        accepted = false;
      }
      if (
        typeof accepted === "object" &&
        accepted !== null &&
        typeof accepted.then === "function"
      ) {
        const settle = (saved: boolean): boolean => {
          if (pendingCommit !== attempt) return false;
          pendingCommit = undefined;
          if (
            generation !== mutableState.generation ||
            !mutableState.owner ||
            !areTargetsEqual(mutableState.owner, commit)
          )
            return false;

          const currentDraft =
            revision === mutableState.revision && startedComposition === compositionRevision;
          if (!saved) {
            if (revision === mutableState.revision && flushOptions.fillSelection) {
              rejectedFillRevision = revision;
            }
            return false;
          }
          // A newer draft still needs to compare against the value that reached storage.
          rejectedFillRevision = undefined;
          mutableState.source = commit.input;
          mutableState.sourceFontRuns = cloneCellTextFontRuns(commit.inputFontRuns);
          if (!currentDraft) return false;
          clearDraftHistory();
          if (flushOptions.end) reset();
          return true;
        };
        const attempt: Promise<boolean> = Promise.resolve(accepted).then(settle, () =>
          settle(false),
        );
        pendingCommit = attempt;
        return false;
      }
      if (accepted === false) {
        if (flushOptions.fillSelection) rejectedFillRevision = mutableState.revision;
        return false;
      }
      rejectedFillRevision = undefined;
      mutableState.source = mutableState.draft;
      mutableState.sourceFontRuns = cloneCellTextFontRuns(mutableState.draftFontRuns);
      clearDraftHistory();
    }
    if (flushOptions.end) reset();
    return true;
  }

  function clearDraftHistory(): void {
    undoDrafts.length = 0;
    redoDrafts.length = 0;
    pastedDraft = false;
  }

  function finish(finishOptions: CellEditFinishOptions = {}): boolean {
    return flush({ ...finishOptions, end: true });
  }

  function cancel(): void {
    reset();
  }

  function startComposition(): void {
    if (!mutableState.active) return;
    compositionRevision++;
    compositionStart = snapshot();
    compositionPlain = nextInputPlain;
    nextInputPlain = false;
    pendingInput = undefined;
    mutableState.composing = true;
  }

  function deferUntilCompositionEnd(action: () => void): boolean {
    if (!mutableState.composing) return false;
    compositionEndAction = action;
    return true;
  }

  function endComposition(value: string): void {
    if (!mutableState.active) return;
    const before = compositionStart ?? snapshot();
    const selectionAfter = { ...mutableState.selection };
    const document = editedDocument(before, value, compositionPlain);
    mutableState.composing = false;
    // Intermediate IME input is one undoable edit, including its metadata.
    mutableState.draft = before.text;
    mutableState.draftFontRuns = cloneCellTextFontRuns(before.fontRuns);
    mutableState.selection = { ...before.selection };
    pastedDraft = before.pasted;
    typingFontAffinity = before.typingFontAffinity ? { ...before.typingFontAffinity } : undefined;
    applyDraftEdit(document, compositionPlain);
    compositionStart = undefined;
    compositionPlain = false;
    if (!document.typingFontAffinity) {
      if (selectionAfter.start === selectionAfter.end) setCaret(selectionAfter.start);
      else setSelection(selectionAfter.start, selectionAfter.end, selectionAfter.direction);
    }
    const action = compositionEndAction;
    compositionEndAction = undefined;
    action?.();
  }

  function hasPendingEdit(): boolean {
    return (
      mutableState.active &&
      (mutableState.composing ||
        mutableState.draft !== mutableState.source ||
        !areCellTextFontRunsEqual(mutableState.draftFontRuns, mutableState.sourceFontRuns))
    );
  }

  function canFormatRichText(): boolean {
    return (
      mutableState.active &&
      !mutableState.composing &&
      (!mutableState.draft.startsWith("=") || mutableState.asText)
    );
  }

  function resolveFormatRange(start?: number, end?: number): CellEditSelection {
    const rawStart = start ?? mutableState.selection.start;
    const rawEnd = end ?? mutableState.selection.end;
    let clampedStart = clampSelectionOffset(rawStart, mutableState.draft.length);
    let clampedEnd = clampSelectionOffset(rawEnd, mutableState.draft.length);
    if (!isCellTextBoundary(mutableState.draft, clampedStart)) clampedStart--;
    if (!isCellTextBoundary(mutableState.draft, clampedEnd)) clampedEnd++;
    const graphemes = graphemeBoundaries();
    clampedStart = previousBoundary(clampedStart, true);
    clampedEnd = graphemes.find((offset) => offset >= clampedEnd) ?? mutableState.draft.length;
    return {
      start: Math.min(clampedStart, clampedEnd),
      end: Math.max(clampedStart, clampedEnd),
      direction: mutableState.selection.direction,
    };
  }

  function getSelectionFormatState(
    baseStyle: Readonly<CellStyle> | undefined = sessionBaseStyle,
    rangeOverride?: { start?: number; end?: number },
  ): CellEditSelectionFormatState {
    const canFormat = canFormatRichText();
    if (!canFormat) return { canFormat: false, style: {}, mixed: {} };
    const { start, end } = resolveFormatRange(rangeOverride?.start, rangeOverride?.end);
    const document: CellTextDocument = {
      text: mutableState.draft,
      ...(mutableState.draftFontRuns ? { fontRuns: mutableState.draftFontRuns } : {}),
    };
    if (start === end) {
      const affinityStyle =
        typingFontAffinity?.surface === mutableState.surface && typingFontAffinity.caret === start
          ? typingFontAffinity.style
          : getCellTextRunStyleOverride(document, start, "backward");
      return {
        canFormat: true,
        style: effectiveStyleAtSegment(affinityStyle, baseStyle),
        mixed: {},
      };
    }
    const overlapping = getCellTextStyleSegments(document).filter(
      (segment) => segment.start < end && segment.end > start,
    );
    if (!overlapping.length) {
      return { canFormat: true, style: effectiveStyleAtSegment(undefined, baseStyle), mixed: {} };
    }
    const first = effectiveStyleAtSegment(overlapping[0], baseStyle);
    const mixed: Partial<Record<keyof CellTextRunStyle, true>> = {};
    const keys: (keyof CellTextRunStyle)[] = [
      "fontFamily",
      "fontTheme",
      "fontSize",
      "bold",
      "italic",
      "underline",
      "strikethrough",
      "fontScript",
      "textColor",
      "textColorTheme",
    ];
    for (const key of keys) {
      for (let index = 1; index < overlapping.length; index++) {
        const current = effectiveStyleAtSegment(overlapping[index], baseStyle);
        if (!areEffectiveFieldValuesEqual(key, first[key], current[key])) {
          mixed[key] = true;
          delete first[key];
          break;
        }
      }
    }
    return { canFormat: true, style: first, mixed };
  }

  function applySelectionFormat(
    patch: CellTextRunFormatPatch,
    formatOptions: {
      start?: number;
      end?: number;
      baseStyle?: Readonly<CellStyle>;
      toggle?: boolean;
    } = {},
  ): boolean {
    if (!canFormatRichText()) return false;
    const baseStyle = formatOptions.baseStyle ?? sessionBaseStyle;
    const { start, end } = resolveFormatRange(formatOptions.start, formatOptions.end);
    const document: CellTextDocument = {
      text: mutableState.draft,
      ...(mutableState.draftFontRuns ? { fontRuns: mutableState.draftFontRuns } : {}),
    };

    const resolvePatchForState = (state: CellEditSelectionFormatState): CellTextRunFormatPatch => {
      if (!formatOptions.toggle) return patch;
      const resolved: { -readonly [K in keyof CellTextRunFormatPatch]: CellTextRunFormatPatch[K] } =
        {
          ...patch,
        };
      if (patch.bold === true) {
        const active = !state.mixed.bold && state.style.bold === true;
        resolved.bold = active ? (baseStyle?.bold ? false : null) : baseStyle?.bold ? null : true;
      }
      if (patch.italic === true) {
        const active = !state.mixed.italic && state.style.italic === true;
        resolved.italic = active
          ? baseStyle?.italic
            ? false
            : null
          : baseStyle?.italic
            ? null
            : true;
      }
      if (patch.strikethrough === true) {
        const active = !state.mixed.strikethrough && state.style.strikethrough === true;
        resolved.strikethrough = active
          ? baseStyle?.strikethrough
            ? false
            : null
          : baseStyle?.strikethrough
            ? null
            : true;
      }
      if (patch.underline !== undefined && patch.underline !== null && patch.underline !== false) {
        const active = !state.mixed.underline && state.style.underline === patch.underline;
        resolved.underline = active
          ? baseStyle?.underline
            ? false
            : null
          : baseStyle?.underline === patch.underline
            ? null
            : patch.underline;
      }
      if (
        patch.fontScript !== undefined &&
        patch.fontScript !== null &&
        patch.fontScript !== false
      ) {
        const active = !state.mixed.fontScript && state.style.fontScript === patch.fontScript;
        resolved.fontScript = active
          ? baseStyle?.fontScript
            ? false
            : null
          : baseStyle?.fontScript === patch.fontScript
            ? null
            : patch.fontScript;
      }
      return resolved;
    };

    if (start === end) {
      const state = getSelectionFormatState(baseStyle, { start, end });
      const resolvedPatch = resolvePatchForState(state);
      const currentStyle =
        typingFontAffinity?.surface === mutableState.surface && typingFontAffinity.caret === start
          ? typingFontAffinity.style
          : getCellTextRunStyleOverride(document, start, "backward");
      const nextStyle = mergeRunStyleWithPatch(currentStyle, resolvedPatch, baseStyle);
      typingFontAffinity = {
        caret: start,
        surface: mutableState.surface,
        ...(nextStyle ? { style: nextStyle } : {}),
      };
      mutableState.richTextMode = true;
      mutableState.revision++;
      return true;
    }

    const selectionState = getSelectionFormatState(baseStyle, { start, end });
    const resolvedPatch = resolvePatchForState(selectionState);
    const segments = getCellTextStyleSegments(document);
    const nextRuns: CellTextFontRun[] = [];
    for (const segment of segments) {
      const segmentStyle = cloneRunStyle(segment);
      if (segment.end <= start || segment.start >= end) {
        if (segmentStyle) {
          nextRuns.push({ start: segment.start, end: segment.end, ...segmentStyle });
        }
        continue;
      }
      if (segment.start < start && segmentStyle) {
        nextRuns.push({ start: segment.start, end: start, ...segmentStyle });
      }
      const overlapStart = Math.max(start, segment.start);
      const overlapEnd = Math.min(end, segment.end);
      const patched = mergeRunStyleWithPatch(segmentStyle, resolvedPatch, baseStyle);
      if (patched) {
        nextRuns.push({ start: overlapStart, end: overlapEnd, ...patched });
      }
      if (segment.end > end && segmentStyle) {
        nextRuns.push({ start: end, end: segment.end, ...segmentStyle });
      }
    }
    const previousSelection = { ...mutableState.selection };
    const normalizedRuns = normalizeCellTextFontRuns(mutableState.draft, nextRuns);
    applyDocument({
      text: mutableState.draft,
      ...(normalizedRuns ? { fontRuns: normalizedRuns } : {}),
    });
    setSelection(previousSelection.start, previousSelection.end, previousSelection.direction);
    pendingInput = undefined;
    pendingInputPlain = false;
    nextInputPlain = false;
    return true;
  }

  return {
    id,
    state,
    get pendingCommit(): Promise<boolean> | undefined {
      return pendingCommit;
    },
    begin,
    activateSurface,
    setDraft,
    prepareInput,
    replaceSelection,
    replaceSelectionDocument,
    applySelectionFormat,
    getSelectionFormatState,
    restoreDraft,
    undoDraft,
    redoDraft,
    markPasted,
    setSelection,
    setCaret,
    setMode,
    flush,
    finish,
    cancel,
    startComposition,
    endComposition,
    deferUntilCompositionEnd,
    hasPendingEdit,
  };
}
