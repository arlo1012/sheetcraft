import { getCellTextGraphemes } from "@sheetcraft/sheet-engine/text-layout";

/** Reuse exact shaped prefixes across hits on the same text and font. */
export function createTextCaret(text: string, measure: (value: string) => number) {
  const offsets = [0];
  for (const grapheme of getCellTextGraphemes(text)) {
    offsets.push(offsets[offsets.length - 1]! + grapheme.length);
  }
  const midpoints: number[] = [];
  let previousWidth = 0;
  return (x: number): number => {
    // Prefix widths may be nonmonotonic because shaping can change as text is
    // appended. The running maximum preserves the first midpoint past x.
    let low = 0;
    let high = midpoints.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (x < midpoints[middle]!) high = middle;
      else low = middle + 1;
    }
    if (low < midpoints.length) return offsets[low]!;

    for (let index = low; index + 1 < offsets.length; index += 1) {
      const width = measure(text.slice(0, offsets[index + 1]));
      const midpoint = (previousWidth + width) / 2;
      midpoints.push(Math.max(midpoint, midpoints[index - 1] ?? -Infinity));
      previousWidth = width;
      if (x < midpoint) return offsets[index]!;
    }
    return text.length;
  };
}
