import type { FloatingImageResizeDirection } from "@sheetcraft/sheet-engine/floating-image-layout";

export type FloatingObjectResizeCursor = "ew-resize" | "nwse-resize" | "ns-resize" | "nesw-resize";

const DIRECTION_ANGLES: Record<FloatingImageResizeDirection, number> = {
  e: 0,
  se: 45,
  s: 90,
  sw: 135,
  w: 180,
  nw: 225,
  n: 270,
  ne: 315,
};

const SECTOR_CURSORS: readonly FloatingObjectResizeCursor[] = [
  "ew-resize",
  "nwse-resize",
  "ns-resize",
  "nesw-resize",
];

/** Compute a rotation-aware directional resize cursor for any 8-way resize handle. */
export function directionalResizeCursor(
  direction: FloatingImageResizeDirection,
  angleDeg = 0,
): FloatingObjectResizeCursor {
  const sector = ((Math.round((DIRECTION_ANGLES[direction] + angleDeg) / 45) % 4) + 4) % 4;
  return SECTOR_CURSORS[sector]!;
}

/** Parse keyboard arrow rotation nudge in degrees (+/-1°, or +/-15° when Shift is held). */
export function nudgeRotationFromKey(event: KeyboardEvent): number | undefined {
  if (
    event.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    (event.key !== "ArrowLeft" &&
      event.key !== "ArrowRight" &&
      event.key !== "ArrowUp" &&
      event.key !== "ArrowDown")
  ) {
    return undefined;
  }
  const sign = event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 1;
  return sign * (event.shiftKey ? 15 : 1);
}
