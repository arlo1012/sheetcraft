import { getCellTextGraphemes, type TextMeasurer } from "@sheetcraft/sheet-engine/text-layout";
import type { CellTextLayout } from "../../shared/cell-text/text-presentation";

// Canvas line text omits hard breaks. Soft wraps consume no source characters.
export function cellCaretAtPoint(
  text: string,
  layout: CellTextLayout,
  x: number,
  y: number,
  measurer: TextMeasurer,
): number {
  let start = 0;
  for (const [index, line] of layout.lines.entries()) {
    const next = layout.lines[index + 1];
    if (next && y >= layout.y + next.y) {
      start += line.text.length;
      if (text[start] === "\r") start++;
      if (text[start] === "\n") start++;
      continue;
    }
    const segments = line.segments ?? [
      {
        text: line.text,
        font: layout.font,
        width: measurer.measure(line.text, layout.font),
      },
    ];
    const width = segments.reduce((sum, segment) => sum + segment.width, 0);
    const spare = line.width - width;
    let cursor =
      layout.x +
      line.x +
      (line.align === "center" ? spare / 2 : line.align === "right" ? spare : 0);
    for (const segment of segments) {
      if (x <= cursor + segment.width) {
        let offset = 0;
        let previous = 0;
        for (const glyph of getCellTextGraphemes(segment.text)) {
          const end = offset + glyph.length;
          const advance = measurer.measure(segment.text.slice(0, end), segment.font);
          if (x < cursor + (previous + advance) / 2) return start + offset;
          previous = advance;
          offset = end;
        }
        return start + offset;
      }
      start += segment.text.length;
      cursor += segment.width;
    }
    return start;
  }
  return text.length;
}
