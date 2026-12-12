import type { FloatingImage } from "@sheetcraft/core/workbook";

export const SHEETCRAFT_CLIPBOARD_TYPE = "application/x-sheetcraft-cells";
export const WEB_SHEETCRAFT_CLIPBOARD_TYPE = `web ${SHEETCRAFT_CLIPBOARD_TYPE}`;

/** Cell and picture sessions share the same local token and browser clipboard. */
export type GridClipboardWrite = {
  text: string;
  localToken: string;
  floatingImage?: FloatingImage;
  floatingImages?: readonly FloatingImage[];
};

export type GridClipboardTransfer = Partial<GridClipboardWrite> & {
  imageFile?: File;
  invalidFloatingImage?: boolean;
  unsupportedFloatingImage?: boolean;
};

export type GridClipboardPort = {
  write: (transfer: GridClipboardWrite) => Promise<{ localTokenWritten: boolean }>;
  /** Add an Async Clipboard custom format after a native copy/cut, without text-only fallback. */
  writeNativeRich?: (transfer: GridClipboardWrite) => Promise<void>;
  read: (options?: { preferAsync?: boolean }) => Promise<GridClipboardTransfer>;
};

export function areGridClipboardTextsEqual(
  left: string | undefined,
  right: string | undefined,
): boolean {
  return (
    left !== undefined &&
    right !== undefined &&
    left.replace(/\r\n?/g, "\n") === right.replace(/\r\n?/g, "\n")
  );
}

export function readGridClipboardLocalToken(
  data: Pick<DataTransfer, "getData">,
): string | undefined {
  return (
    data.getData(SHEETCRAFT_CLIPBOARD_TYPE) ||
    data.getData(WEB_SHEETCRAFT_CLIPBOARD_TYPE) ||
    undefined
  );
}
