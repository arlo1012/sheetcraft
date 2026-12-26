import {
  isInlineSheetAttachment,
  normalizeSheetAttachment,
  type SheetAttachment,
} from "@sheetcraft/core/sheet-attachments";
import {
  AttachmentAssetError,
  readStoredAttachmentBytes,
  type AttachmentAssetStore,
} from "./attachmentAssetStore";

export function encodeAttachmentBytes(bytes: Uint8Array): string {
  let raw = "";
  for (let i = 0; i < bytes.length; i += 16384)
    raw += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(raw);
}
export function decodeAttachmentBytes(data: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
}
export function attachmentBlob(attachment: SheetAttachment): Blob {
  const value = normalizeSheetAttachment(attachment);
  if (!isInlineSheetAttachment(value))
    throw new RangeError("Attachment bytes are stored externally.");
  return new Blob([decodeAttachmentBytes(value.data)], { type: value.mimeType });
}
export async function resolveAttachmentBytes(
  attachment: SheetAttachment,
  store?: AttachmentAssetStore,
): Promise<Uint8Array<ArrayBuffer>> {
  const value = normalizeSheetAttachment(attachment);
  if (isInlineSheetAttachment(value)) return decodeAttachmentBytes(value.data);
  if (!store) throw new AttachmentAssetError("storage-unavailable");
  return readStoredAttachmentBytes(value, store);
}
export async function resolveAttachmentBlob(
  attachment: SheetAttachment,
  store?: AttachmentAssetStore,
): Promise<Blob> {
  const value = normalizeSheetAttachment(attachment);
  if (isInlineSheetAttachment(value))
    return new Blob([decodeAttachmentBytes(value.data)], { type: value.mimeType });
  if (!store) throw new AttachmentAssetError("storage-unavailable");
  const bytes = await readStoredAttachmentBytes(value, store);
  return new Blob([bytes], { type: value.mimeType });
}
