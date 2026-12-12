import { normalizeSheetAttachment, type SheetAttachment } from "@sheetcraft/core/sheet-attachments";

export function encodeAttachmentBytes(bytes: Uint8Array): string {
  let raw = "";
  for (let i = 0; i < bytes.length; i += 16384)
    raw += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(raw);
}
export function decodeAttachmentBytes(data: string) {
  return Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
}
export function attachmentBlob(attachment: SheetAttachment): Blob {
  const value = normalizeSheetAttachment(attachment);
  return new Blob([decodeAttachmentBytes(value.data)], { type: value.mimeType });
}
