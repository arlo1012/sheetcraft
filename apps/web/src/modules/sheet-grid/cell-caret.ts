import type { TextMeasurer } from "@sheetcraft/sheet-engine/text-layout";
import { createTextCaret } from "../../shared/cell-editing/text-caret";
import type { CellTextLayout } from "../../shared/cell-text/text-presentation";

type CellCaretGeometry = ReturnType<typeof createCellCaretGeometry>;

// The layout belongs to the current draft, its font metrics and its zoom. Weak
// keys release all associated prefix positions when that layout is replaced.
const geometryByLayout = new WeakMap<CellTextLayout, CellCaretGeometry>();

// Canvas line text omits hard breaks. Soft wraps consume no source characters.
function nextLineStart(text: string, end: number) {
  if (text[end] === "\r") end++;
  if (text[end] === "\n") end++;
  return end;
}

function createCellCaretGeometry(text: string, layout: CellTextLayout, measurer: TextMeasurer) {
  let sourceOffset = 0;
  const lines = layout.lines.map((line) => {
    const start = sourceOffset;
    const end = start + line.text.length;
    sourceOffset = nextLineStart(text, end);
    const y = layout.y + line.y;
    let atX: ((x: number) => number) | undefined;
    return {
      end,
      y,
      bottom: y + (line.height ?? layout.lineHeight),
      atX(x: number) {
        atX ??= createLineCaret(line, layout, start, measurer);
        return atX(x);
      },
    };
  });
  return { text, measurer, lines };
}

function createLineCaret(
  line: CellTextLayout["lines"][number],
  layout: CellTextLayout,
  start: number,
  measurer: TextMeasurer,
): (x: number) => number {
  const segments = line.segments ?? [
    { text: line.text, font: layout.font, width: measurer.measure(line.text, layout.font) },
  ];
  const width = segments.reduce((sum, segment) => sum + segment.width, 0);
  const spare = line.width - width;
  let cursor =
    layout.x + line.x + (line.align === "center" ? spare / 2 : line.align === "right" ? spare : 0);
  const runs = segments.map((segment) => {
    const left = cursor;
    const offset = start;
    let atX: ((x: number) => number) | undefined;
    cursor += segment.width;
    start += segment.text.length;
    return {
      right: cursor,
      atX(x: number) {
        atX ??= createTextCaret(segment.text, (value) => measurer.measure(value, segment.font));
        return offset + atX(x - left);
      },
    };
  });
  return (x) => runs.find((run) => x <= run.right)?.atX(x) ?? start;
}

function getCaretGeometry(text: string, layout: CellTextLayout, measurer: TextMeasurer) {
  const current = geometryByLayout.get(layout);
  if (current?.text === text && current.measurer === measurer) return current;
  const geometry = createCellCaretGeometry(text, layout, measurer);
  geometryByLayout.set(layout, geometry);
  return geometry;
}

export function isCellCaretVisible(
  text: string,
  layout: CellTextLayout,
  offset: number,
  width: number,
  height: number,
  measurer: TextMeasurer,
): boolean {
  const line = getCaretGeometry(text, layout, measurer).lines.find((line) => offset <= line.end);
  return !!line && line.bottom <= height && offset <= line.atX(width - 2);
}

export function cellCaretAtPoint(
  text: string,
  layout: CellTextLayout,
  x: number,
  y: number,
  measurer: TextMeasurer,
): number {
  const { lines } = getCaretGeometry(text, layout, measurer);
  const line = lines.find((_, index) => !lines[index + 1] || y < lines[index + 1]!.y);
  return line?.atX(x) ?? text.length;
}
