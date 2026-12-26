import { evaluateFormulaSelection } from "@sheetcraft/core/formula";
import {
  getCellContent,
  getCellHyperlink,
  type CellAddress,
  type CellRange,
  type Sheet,
  type SheetDimensionAxis,
  type SheetEvaluator,
  type Workbook,
} from "@sheetcraft/core/workbook";
import type { FillDirection } from "@sheetcraft/sheet-engine/fill-selection";
import {
  getSelectionMode,
  getSelectionRange,
  getSelectionRanges,
  type CellSelection,
} from "@sheetcraft/sheet-engine/selection";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import {
  isExplicitWarningConfirmationKey,
  type CellEditFinishOptions,
  type CellEditSession,
} from "../../shared/cell-editing/useCellEditSession";
import { completeFormulaForCommit } from "../../shared/formula-editing/formula-commit";
import {
  createShortcutDispatcher,
  isComposingKeyboardEvent,
} from "../../shared/keyboard/shortcut-dispatcher";
import type { SheetRenderFrame } from "../sheet-rendering/sheet-render-frame";

export type SheetGridEditorKeydownOptions = {
  rowHeaderWidth: number | (() => number);
  getSheet: () => Sheet;
  getSelection: () => CellSelection;
  getSelectedRange: () => CellRange;
  getActiveCell: () => CellAddress;
  getLayout: () => SheetViewportLayout;
  getRenderFrame: () => SheetRenderFrame;
  getRootElement: () => HTMLElement | null | undefined;
  getScale: () => number;
  isEditing: () => boolean;
  getEditEntryMode?: () => "enter" | "edit";
  setEditEntryMode?: (mode: "enter" | "edit") => void;
  isComposing: () => boolean;
  isReadOnly: () => boolean;
  isCellReadOnly: () => boolean;
  isSelectionReadOnly: () => boolean;
  isFormatPainterActive: () => boolean;
  isFlashFillBlocked: () => boolean;
  editSession: CellEditSession;
  getEditingValue: () => string;
  setEditingValue: (value: string) => void;
  insertEditorLineBreak: () => void;
  insertEditorText?: (text: string) => void;
  handleHistoryShortcut: (event: KeyboardEvent) => boolean;
  handleReferenceKeydown: (event: KeyboardEvent) => boolean;
  openActiveCellContextMenu: () => void;
  openAxisContextMenu: (
    axis: SheetDimensionAxis,
    index: number,
    clientX: number,
    clientY: number,
    trigger: HTMLElement,
  ) => void;
  beginEdit: (mode: "replace" | "append", initialText?: string) => void;
  cancelEdit: () => void;
  traverseSelection: (
    key: "Enter" | "Tab",
    reverse: boolean,
    commitEdit: boolean,
    finishOptions?: CellEditFinishOptions,
  ) => void;
  moveSelection: (
    delta: { rows?: number; columns?: number },
    commitEdit: boolean,
    extend?: boolean,
    finishOptions?: CellEditFinishOptions,
  ) => void;
  moveToDataEdge?: (delta: { rows?: number; columns?: number }, extend?: boolean) => void;
  moveToSheetEdge?: (kind: "row-start" | "sheet-start" | "sheet-end", extend?: boolean) => void;
  moveByPage?: (axis: "vertical" | "horizontal", direction: -1 | 1, extend?: boolean) => void;
  smartSelectAll?: () => void;
  selectAxisSpan?: (mode: "rows" | "columns") => void;
  selectAxis: (
    mode: "rows" | "columns" | "all",
    address: CellAddress,
    shiftKey: boolean,
    restoreFocus?: boolean,
  ) => void;
  fillSelection: (direction: FillDirection) => void;
  clearPendingClipboard: () => void;
  hasPendingClipboardRange?: () => boolean;
  onPastePendingClipboard?: () => void;
  onOpenHyperlink: (address: CellAddress) => void;
  onChooseFromColumn: (range: CellRange) => void;
  hasValidationDropdown?: () => boolean;
  openValidationDropdown?: () => boolean;
  openFilterDropdownAtActiveCell?: () => boolean;
  onFormatPainterTarget: (range: CellRange) => void;
  onUnlockRange: (range: CellRange) => void;
  onFlashFill: () => void;
  onClearCells: (range: CellRange) => void;
  getSelectionRanges?: () => readonly CellRange[];
  onClearSelections?: (ranges: readonly CellRange[]) => void;
  onEditNote: (address: CellAddress) => void;
  onFillSelectionRange?: () => void;
  onInsertDateTime?: (kind: "date" | "time") => void;
  onAutoSum?: () => void;
  onToggleStyle?: (style: "bold" | "italic" | "underline" | "strikethrough") => void;
  onToggleFilter?: () => void;
  onPasteValues?: () => void;
  onOpenPasteSpecial?: () => void;
  onRecalculate?: () => void;
  onToggleShowFormulas?: () => void;
  getWorkbook?: () => Workbook;
  getSheetEvaluator?: () => SheetEvaluator;
  setEditorSelection?: (start: number, end: number) => void;
  onInsertSheet?: () => void;
  onSwitchSheet?: (direction: -1 | 1) => void;
  onRepeatLastAction?: () => void;
};

const NAVIGATION_DELTAS: Record<string, { rows?: number; columns?: number }> = {
  ArrowUp: { rows: -1 },
  ArrowDown: { rows: 1 },
  ArrowLeft: { columns: -1 },
  ArrowRight: { columns: 1 },
};

export function formatShortcutDateTime(kind: "date" | "time", now = new Date()): string {
  if (kind === "date") {
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  const hours = String(now.getHours()).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

/** Handles keyboard navigation, editing commits, shortcuts, and context menus via Chain of Responsibility. */
export function createSheetGridEditorKeydownHandler(options: SheetGridEditorKeydownOptions) {
  const dispatcher = createShortcutDispatcher({ isComposing: options.isComposing });

  // 1. IME composition boundary (highest priority)
  dispatcher.register({
    id: "ime-guard",
    layer: "modal-guard",
    allowRepeat: true,
    allowComposing: true,
    when: (event) => isComposingKeyboardEvent(event, options.isComposing()),
    handle: () => true,
  });

  // 2. Active in-cell editing session
  dispatcher.register({
    id: "active-cell-edit",
    layer: "edit-session",
    allowRepeat: true,
    when: () => options.isEditing(),
    handle: (event) => {
      if (options.handleReferenceKeydown(event)) return true;
      if (options.handleHistoryShortcut(event)) return true;

      const ctrlOrMeta = event.ctrlKey || event.metaKey;
      if (event.key === "Escape") {
        event.preventDefault();
        options.cancelEdit();
        return true;
      }

      if (event.key === "F2" && !ctrlOrMeta && !event.altKey && !event.shiftKey) {
        const current = options.getEditEntryMode?.() ?? "edit";
        options.setEditEntryMode?.(current === "enter" ? "edit" : "enter");
        event.preventDefault();
        return true;
      }

      if (
        event.key === "F9" &&
        !ctrlOrMeta &&
        !event.altKey &&
        !event.shiftKey &&
        !options.isComposing()
      ) {
        const source = options.getEditingValue();
        const workbook = options.getWorkbook?.();
        if (workbook && source.startsWith("=") && !options.editSession.state.asText) {
          const owner = options.editSession.state.owner;
          const targetSheetId = owner?.sheetId ?? options.getSheet().id;
          const targetAddress = owner?.address ?? options.getActiveCell();
          const targetElement =
            event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement
              ? event.target
              : null;
          const selStart =
            targetElement?.selectionStart ?? options.editSession.state.selection.start;
          const selEnd = targetElement?.selectionEnd ?? options.editSession.state.selection.end;
          const baseEvaluator = options.getSheetEvaluator?.();
          const sheetEvaluator =
            baseEvaluator?.forSheet?.(targetSheetId) ??
            (baseEvaluator && workbook.activeSheetId === targetSheetId ? baseEvaluator : undefined);
          const result = evaluateFormulaSelection(
            workbook,
            targetSheetId,
            targetAddress,
            source,
            selStart,
            selEnd,
            sheetEvaluator,
          );
          if (result.ok) {
            const nextValue = `${source.slice(0, result.start)}${result.replacementText}${source.slice(result.end)}`;
            const nextEnd = result.start + result.replacementText.length;
            options.setEditingValue(nextValue);
            options.editSession.setSelection(result.start, nextEnd);
            options.setEditorSelection?.(result.start, nextEnd);
            if (targetElement) {
              targetElement.value = nextValue;
              targetElement.setSelectionRange(result.start, nextEnd);
              queueMicrotask(() => {
                targetElement.setSelectionRange(result.start, nextEnd);
              });
            }
          }
          event.preventDefault();
          event.stopPropagation();
          return true;
        }
      }

      if (ctrlOrMeta && !event.altKey && (event.key === ";" || event.key === ":")) {
        const kind = event.shiftKey || event.key === ":" ? "time" : "date";
        const text = formatShortcutDateTime(kind);
        if (options.insertEditorText) {
          options.insertEditorText(text);
        } else {
          options.setEditingValue(`${options.getEditingValue()}${text}`);
        }
        event.preventDefault();
        return true;
      }

      if (event.key === "Enter") {
        event.preventDefault();
        if (event.altKey) {
          options.insertEditorLineBreak();
          return true;
        }
        if (!options.editSession.state.asText) {
          options.setEditingValue(completeFormulaForCommit(options.getEditingValue()));
        }
        if (ctrlOrMeta && options.onFillSelectionRange) {
          options.onFillSelectionRange();
          return true;
        }
        options.traverseSelection("Enter", event.shiftKey, true, {
          confirmPendingWarning: isExplicitWarningConfirmationKey(event),
        });
        return true;
      }

      if (event.key === "Tab") {
        event.preventDefault();
        if (!options.editSession.state.asText) {
          options.setEditingValue(completeFormulaForCommit(options.getEditingValue()));
        }
        options.traverseSelection("Tab", event.shiftKey, true);
        return true;
      }

      const delta = NAVIGATION_DELTAS[event.key];
      if (
        delta &&
        !ctrlOrMeta &&
        !event.altKey &&
        !event.shiftKey &&
        options.getEditEntryMode?.() === "enter"
      ) {
        event.preventDefault();
        if (!options.editSession.state.asText) {
          options.setEditingValue(completeFormulaForCommit(options.getEditingValue()));
        }
        options.moveSelection(delta, true);
        return true;
      }

      return true;
    },
  });

  // 3. Ready-mode grid shortcuts & navigation
  dispatcher.register({
    id: "grid-ready",
    layer: "grid",
    allowRepeat: true,
    when: () => !options.isEditing(),
    handle: (event) => {
      const selection = options.getSelection();
      const activeCell = options.getActiveCell();
      const readOnly = options.isReadOnly();
      const ctrlOrMeta = event.ctrlKey || event.metaKey;
      const lowerKey = event.key.toLowerCase();

      if (
        event.altKey &&
        !ctrlOrMeta &&
        event.key === "Enter" &&
        getSelectionMode(selection) === "cells" &&
        getCellHyperlink(options.getSheet(), activeCell)
      ) {
        event.preventDefault();
        options.onOpenHyperlink(activeCell);
        return true;
      }

      if (
        event.altKey &&
        !ctrlOrMeta &&
        event.key === "ArrowDown" &&
        !readOnly &&
        getSelectionMode(selection) === "cells"
      ) {
        event.preventDefault();
        if (options.hasValidationDropdown?.() && options.openValidationDropdown?.()) return true;
        if (options.openFilterDropdownAtActiveCell?.()) return true;
        options.onChooseFromColumn(getSelectionRange(selection));
        return true;
      }

      if (options.isFormatPainterActive() && !readOnly && event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        options.onFormatPainterTarget(getSelectionRange(selection));
        return true;
      }

      if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
        const mode = getSelectionMode(selection);
        if (mode === "cells") {
          options.openActiveCellContextMenu();
        } else if (mode === "rows" || mode === "columns") {
          const axis = mode === "rows" ? "row" : "column";
          const index = axis === "row" ? activeCell.row : activeCell.column;
          const frame = options.getRenderFrame();
          const item = (axis === "row" ? frame.rowHeaders : frame.columnHeaders)
            .flatMap((pane) => pane.items)
            .find((candidate) => candidate.index === index);
          const bounds = options.getRootElement()!.getBoundingClientRect();
          const headerWidth =
            typeof options.rowHeaderWidth === "function"
              ? options.rowHeaderWidth()
              : options.rowHeaderWidth;
          const x =
            axis === "row"
              ? frame.headerSize.width - headerWidth / 2
              : (item?.offset ?? frame.body.x) + (item?.size ?? 0) / 2;
          const y =
            axis === "column"
              ? frame.headerSize.height / 2
              : (item?.offset ?? frame.body.y) + (item?.size ?? 0) / 2;
          const scale = options.getScale();
          options.openAxisContextMenu(
            axis,
            index,
            bounds.left + x * scale,
            bounds.top + y * scale,
            event.currentTarget as HTMLElement,
          );
        } else {
          return false;
        }
        event.preventDefault();
        event.stopPropagation();
        return true;
      }

      if (options.handleHistoryShortcut(event)) {
        return true;
      }

      // Sheet switching & global calculation / insertion hooks
      if (
        ctrlOrMeta &&
        !event.altKey &&
        !event.shiftKey &&
        (event.key === "PageUp" || event.key === "PageDown")
      ) {
        if (options.onSwitchSheet) {
          event.preventDefault();
          options.onSwitchSheet(event.key === "PageUp" ? -1 : 1);
          return true;
        }
      }

      if (event.key === "F9" && !ctrlOrMeta && !event.altKey && !event.shiftKey) {
        if (options.onRecalculate) {
          event.preventDefault();
          options.onRecalculate();
          return true;
        }
      }

      if (
        ctrlOrMeta &&
        !event.altKey &&
        !event.shiftKey &&
        (event.key === "`" || event.code === "Backquote")
      ) {
        if (options.onToggleShowFormulas) {
          event.preventDefault();
          options.onToggleShowFormulas();
          return true;
        }
      }

      if (event.key === "F11" && event.shiftKey && !ctrlOrMeta && !event.altKey) {
        if (options.onInsertSheet) {
          event.preventDefault();
          options.onInsertSheet();
          return true;
        }
      }

      if (event.key === "F4" && !ctrlOrMeta && !event.altKey && !event.shiftKey) {
        if (options.onRepeatLastAction) {
          event.preventDefault();
          options.onRepeatLastAction();
          return true;
        }
      }

      // Selection shortcuts (must run before locked-cell mutation guard!)
      if (ctrlOrMeta && !event.altKey && lowerKey === "a") {
        event.preventDefault();
        if (options.smartSelectAll) options.smartSelectAll();
        else options.selectAxis("all", { row: 0, column: 0 }, false);
        return true;
      }

      if (event.key === " " || event.key === "Spacebar") {
        if (event.shiftKey && !ctrlOrMeta && !event.altKey) {
          event.preventDefault();
          if (options.selectAxisSpan) options.selectAxisSpan("rows");
          else options.selectAxis("rows", activeCell, false);
          return true;
        }
        if (ctrlOrMeta && !event.shiftKey && !event.altKey) {
          event.preventDefault();
          if (options.selectAxisSpan) options.selectAxisSpan("columns");
          else options.selectAxis("columns", activeCell, false);
          return true;
        }
      }

      // Locked cell protection guard (only block mutation triggers, never modifier shortcuts!)
      if (options.isCellReadOnly()) {
        const isPlainPrintable = event.key.length === 1 && !ctrlOrMeta && !event.altKey;
        const isUnmodifiedEditKey =
          !ctrlOrMeta &&
          !event.altKey &&
          (event.key === "Delete" || event.key === "Backspace" || event.key === "F2");
        if (isUnmodifiedEditKey || isPlainPrintable) {
          options.onUnlockRange(options.getSelectedRange());
          event.preventDefault();
          return true;
        }
      }

      const selectionReadOnly = options.isSelectionReadOnly();

      if (
        !selectionReadOnly &&
        event.altKey &&
        !ctrlOrMeta &&
        (event.key === "=" || event.key === "+")
      ) {
        if (options.onAutoSum) {
          event.preventDefault();
          options.onAutoSum();
          return true;
        }
      }

      if (!selectionReadOnly && ctrlOrMeta && !event.altKey && !event.shiftKey) {
        if (lowerKey === "b" || lowerKey === "i" || lowerKey === "u" || event.key === "5") {
          if (options.onToggleStyle) {
            event.preventDefault();
            options.onToggleStyle(
              lowerKey === "b"
                ? "bold"
                : lowerKey === "i"
                  ? "italic"
                  : lowerKey === "u"
                    ? "underline"
                    : "strikethrough",
            );
            return true;
          }
        }
      }

      if (!selectionReadOnly && ctrlOrMeta && !event.altKey && event.shiftKey && lowerKey === "l") {
        if (options.onToggleFilter) {
          event.preventDefault();
          options.onToggleFilter();
          return true;
        }
      }

      if (!selectionReadOnly && ctrlOrMeta && !event.altKey && event.shiftKey && lowerKey === "v") {
        if (options.onPasteValues) {
          event.preventDefault();
          options.onPasteValues();
          return true;
        }
      }
      if (!selectionReadOnly && ctrlOrMeta && event.altKey && !event.shiftKey && lowerKey === "v") {
        if (options.onOpenPasteSpecial) {
          event.preventDefault();
          options.onOpenPasteSpecial();
          return true;
        }
      }

      if (
        !selectionReadOnly &&
        ctrlOrMeta &&
        !event.altKey &&
        (event.key === ";" || event.key === ":")
      ) {
        const kind = event.shiftKey || event.key === ":" ? "time" : "date";
        if (options.onInsertDateTime) {
          event.preventDefault();
          options.onInsertDateTime(kind);
          return true;
        }
      }

      if (
        !selectionReadOnly &&
        ctrlOrMeta &&
        !event.altKey &&
        !event.shiftKey &&
        lowerKey === "e" &&
        !options.isFlashFillBlocked() &&
        getSelectionMode(selection) === "cells"
      ) {
        event.preventDefault();
        event.stopPropagation();
        options.onFlashFill();
        return true;
      }

      if (
        !selectionReadOnly &&
        ctrlOrMeta &&
        !event.altKey &&
        !event.shiftKey &&
        (lowerKey === "d" || lowerKey === "r")
      ) {
        event.preventDefault();
        options.fillSelection(lowerKey === "d" ? "down" : "right");
        return true;
      }

      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        options.clearPendingClipboard();
        if (event.key === "Backspace") {
          if (!selectionReadOnly && !options.isCellReadOnly()) {
            if (getCellContent(options.getSheet(), activeCell)?.kind === "image") {
              options.onClearCells({ start: { ...activeCell }, end: { ...activeCell } });
            } else {
              options.beginEdit("replace", "");
            }
          }
          return true;
        }
        if (!selectionReadOnly) {
          const overrideRanges = options.getSelectionRanges?.();
          const ranges =
            overrideRanges && overrideRanges.length > 0
              ? overrideRanges
              : getSelectionRanges(selection);
          if (options.onClearSelections) {
            options.onClearSelections(ranges);
          } else {
            for (const range of ranges) {
              options.onClearCells(range);
            }
          }
        }
        return true;
      }

      const delta = NAVIGATION_DELTAS[event.key];
      if (delta && !event.altKey) {
        event.preventDefault();
        if (ctrlOrMeta && options.moveToDataEdge) {
          options.moveToDataEdge(delta, event.shiftKey);
        } else {
          options.moveSelection(delta, false, event.shiftKey);
        }
        return true;
      }

      if (event.key === "Home" && !event.altKey && options.moveToSheetEdge) {
        event.preventDefault();
        options.moveToSheetEdge(ctrlOrMeta ? "sheet-start" : "row-start", event.shiftKey);
        return true;
      }

      if (event.key === "End" && ctrlOrMeta && !event.altKey && options.moveToSheetEdge) {
        event.preventDefault();
        options.moveToSheetEdge("sheet-end", event.shiftKey);
        return true;
      }

      if (
        (event.key === "PageUp" || event.key === "PageDown") &&
        !ctrlOrMeta &&
        options.moveByPage
      ) {
        event.preventDefault();
        options.moveByPage(
          event.altKey ? "horizontal" : "vertical",
          event.key === "PageUp" ? -1 : 1,
          event.shiftKey,
        );
        return true;
      }

      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        // Only an active edit owns a draft. Filling with the idle editor's empty
        // string would erase the selection, including on a repeated keydown.
        if (event.key === "Enter" && ctrlOrMeta && !event.altKey) return true;
        if (
          event.key === "Enter" &&
          !event.shiftKey &&
          !ctrlOrMeta &&
          !event.altKey &&
          !selectionReadOnly &&
          options.hasPendingClipboardRange?.() &&
          options.onPastePendingClipboard
        ) {
          options.onPastePendingClipboard();
          return true;
        }
        options.traverseSelection(event.key, event.shiftKey, false);
        return true;
      }

      if (
        event.key === "F2" &&
        event.shiftKey &&
        !ctrlOrMeta &&
        !event.altKey &&
        getSelectionMode(selection) === "cells"
      ) {
        event.preventDefault();
        options.onEditNote(options.getLayout().getAnchorForAddress(activeCell));
        return true;
      }

      if (event.key === "F2" && !ctrlOrMeta && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        if (getCellContent(options.getSheet(), activeCell)?.kind !== "image") {
          options.beginEdit("append");
        }
        return true;
      }

      if (event.key.length === 1 && !ctrlOrMeta && !event.altKey) {
        event.preventDefault();
        options.beginEdit("replace", event.key);
        return true;
      }

      return false;
    },
  });

  return function onEditorKeydown(event: KeyboardEvent): void {
    dispatcher.dispatch(event);
  };
}
