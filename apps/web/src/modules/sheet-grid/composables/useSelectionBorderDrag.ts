import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  type CellAddress,
  type CellRange,
} from "@sheetcraft/core/workbook";
import type { Point, Rect } from "@sheetcraft/sheet-engine/geometry";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { computed, onScopeDispose, ref, shallowRef } from "vue";
import {
  startPointerSession,
  type GestureEvent,
  type PointerSession,
} from "../../../shared/sheet-input/pointer-session";
import type { SheetRenderFrame } from "../../sheet-rendering/sheet-render-frame";

const BORDER_HIT_TOLERANCE = 5;
const FILL_HANDLE_EXCLUDE_SIZE = 9;
const DRAG_THRESHOLD_PX = 4;

type BorderDragSession = {
  source: CellRange;
  grabAddress: CellAddress;
  startX: number;
  startY: number;
  moved: boolean;
  copy: boolean;
  insert: boolean;
};

function isPointOnRectPerimeter(point: Point, rect: Rect, skipBottomRight: boolean): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  const inOuterX =
    point.x >= rect.x - BORDER_HIT_TOLERANCE &&
    point.x <= rect.x + rect.width + BORDER_HIT_TOLERANCE;
  const inOuterY =
    point.y >= rect.y - BORDER_HIT_TOLERANCE &&
    point.y <= rect.y + rect.height + BORDER_HIT_TOLERANCE;
  if (!inOuterX || !inOuterY) return false;
  if (
    skipBottomRight &&
    point.x >= rect.x + rect.width - FILL_HANDLE_EXCLUDE_SIZE &&
    point.y >= rect.y + rect.height - FILL_HANDLE_EXCLUDE_SIZE
  ) {
    return false;
  }
  const nearLeft = Math.abs(point.x - rect.x) <= BORDER_HIT_TOLERANCE;
  const nearRight = Math.abs(point.x - (rect.x + rect.width)) <= BORDER_HIT_TOLERANCE;
  const nearTop = Math.abs(point.y - rect.y) <= BORDER_HIT_TOLERANCE;
  const nearBottom = Math.abs(point.y - (rect.y + rect.height)) <= BORDER_HIT_TOLERANCE;
  return nearLeft || nearRight || nearTop || nearBottom;
}

function clampShiftedRange(source: CellRange, rowDelta: number, columnDelta: number): CellRange {
  const rowSpan = source.end.row - source.start.row;
  const columnSpan = source.end.column - source.start.column;
  const startRow = Math.min(Math.max(0, source.start.row + rowDelta), MAX_SHEET_ROWS - 1 - rowSpan);
  const startColumn = Math.min(
    Math.max(0, source.start.column + columnDelta),
    MAX_SHEET_COLUMNS - 1 - columnSpan,
  );
  return {
    start: { row: startRow, column: startColumn },
    end: { row: startRow + rowSpan, column: startColumn + columnSpan },
  };
}

/**
 * Handles dragging the outer border of the current selection to move (or Ctrl+drag to copy)
 * cells across the grid.
 */
export function useSelectionBorderDrag(options: {
  getFrame: () => SheetRenderFrame;
  getLayout: () => SheetViewportLayout;
  getSelectionRange: () => CellRange;
  getCellAtClientPoint: (clientX: number, clientY: number) => CellAddress | null;
  canMoveSelection: () => boolean;
  hasFillHandle?: () => boolean;
  onBeforeStart?: () => void;
  onCommit: (payload: {
    source: CellRange;
    target: CellRange;
    copy: boolean;
    insert?: boolean;
  }) => void;
}) {
  const hoveringBorder = ref(false);
  const dragging = ref(false);
  const copyMode = ref(false);
  const insertMode = ref(false);
  const previewRange = shallowRef<CellRange>();
  let drag: BorderDragSession | undefined;
  let session: PointerSession | undefined;
  let modifiersAttached = false;

  const cursor = computed<"copy" | "grabbing" | "grab" | undefined>(() => {
    if (dragging.value) return copyMode.value ? "copy" : "grabbing";
    if (hoveringBorder.value) return "grab";
    return undefined;
  });

  function isPointOnSelectionBorder(point: Point): boolean {
    if (!options.canMoveSelection()) return false;
    const frame = options.getFrame();
    if (point.x < frame.body.x || point.y < frame.body.y) return false;
    const bodyPoint = {
      x: point.x - frame.body.x,
      y: point.y - frame.body.y,
    };
    const fragments = options.getLayout().getRangeFragments(options.getSelectionRange());
    const skipFillCorner = options.hasFillHandle?.() ?? true;
    return fragments.some((fragment) =>
      isPointOnRectPerimeter(bodyPoint, fragment.rect, skipFillCorner),
    );
  }

  function hoverBorder(point: Point): boolean {
    if (dragging.value) return true;
    const hit = isPointOnSelectionBorder(point);
    hoveringBorder.value = hit;
    return hit;
  }

  function clearHover(): void {
    hoveringBorder.value = false;
  }

  function onModifierChange(event: KeyboardEvent): void {
    if (!drag) return;
    if (event.key === "Control") {
      drag.copy = event.type === "keydown";
      copyMode.value = drag.copy;
      if (drag.copy) {
        drag.insert = false;
        insertMode.value = false;
      }
    } else if (event.key === "Shift") {
      drag.insert = !drag.copy && event.type === "keydown";
      insertMode.value = drag.insert;
    }
  }

  function detachModifiers(): void {
    if (!modifiersAttached) return;
    window.removeEventListener("keydown", onModifierChange, true);
    window.removeEventListener("keyup", onModifierChange, true);
    modifiersAttached = false;
  }

  function reset(): void {
    drag = undefined;
    dragging.value = false;
    copyMode.value = false;
    insertMode.value = false;
    previewRange.value = undefined;
  }

  function stop(): void {
    session?.cancel();
    session = undefined;
    detachModifiers();
    reset();
  }

  function updatePreview(event: GestureEvent): void {
    if (!drag) return;
    drag.copy = event.ctrlKey;
    copyMode.value = drag.copy;
    drag.insert = !drag.copy && event.shiftKey;
    insertMode.value = drag.insert;
    if (
      !drag.moved &&
      Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >= DRAG_THRESHOLD_PX
    ) {
      drag.moved = true;
      dragging.value = true;
    }
    if (!drag.moved) return;
    const current = options.getCellAtClientPoint(event.clientX, event.clientY);
    if (!current) return;
    previewRange.value = clampShiftedRange(
      drag.source,
      current.row - drag.grabAddress.row,
      current.column - drag.grabAddress.column,
    );
  }

  function onPointerDown(point: Point, event: PointerEvent): boolean {
    if (event.button !== 0 || !isPointOnSelectionBorder(point)) return false;
    const grabAddress = options.getCellAtClientPoint(event.clientX, event.clientY);
    const source = options.getSelectionRange();
    if (!grabAddress) return false;
    options.onBeforeStart?.();
    stop();
    event.preventDefault();
    drag = {
      source,
      grabAddress,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      copy: event.ctrlKey,
      insert: !event.ctrlKey && event.shiftKey,
    };
    copyMode.value = event.ctrlKey;
    insertMode.value = !event.ctrlKey && event.shiftKey;
    window.addEventListener("keydown", onModifierChange, true);
    window.addEventListener("keyup", onModifierChange, true);
    modifiersAttached = true;
    session = startPointerSession({
      event,
      captureTarget: event.currentTarget as HTMLElement | null,
      onMove: (moveEvent) => {
        if ((moveEvent.buttons & 1) === 0) {
          stop();
          return;
        }
        updatePreview(moveEvent);
      },
      onEnd: (endEvent) => {
        updatePreview(endEvent);
        const committed = drag?.moved ? previewRange.value : undefined;
        const sourceRange = drag?.source;
        const copy = drag?.copy ?? endEvent.ctrlKey;
        const insert = drag?.insert ?? (!copy && endEvent.shiftKey);
        session = undefined;
        detachModifiers();
        reset();
        if (
          committed &&
          sourceRange &&
          (committed.start.row !== sourceRange.start.row ||
            committed.start.column !== sourceRange.start.column)
        ) {
          options.onCommit({
            source: sourceRange,
            target: committed,
            copy,
            ...(insert ? { insert: true } : {}),
          });
        }
      },
      onCancel: () => {
        session = undefined;
        detachModifiers();
        reset();
      },
    });
    return true;
  }

  onScopeDispose(stop);

  return {
    cursor,
    dragging,
    copyMode,
    insertMode,
    previewRange,
    hoverBorder,
    clearHover,
    onPointerDown,
    stop,
  };
}
