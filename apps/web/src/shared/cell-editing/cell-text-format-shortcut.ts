import type { CellTextRunFormatPatch } from "./useCellEditSession";

export function cellTextFormatShortcut(event: KeyboardEvent): CellTextRunFormatPatch | undefined {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.isComposing)
    return;
  switch (event.key.toLowerCase()) {
    case "b":
      return { bold: true };
    case "i":
      return { italic: true };
    case "u":
      return { underline: true };
    case "5":
      return { strikethrough: true };
  }
}
