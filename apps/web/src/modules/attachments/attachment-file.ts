import {
  isInlineSheetAttachment,
  normalizeSheetAttachment,
  MAX_ATTACHMENT_BYTES,
  type SheetAttachment,
  type SheetInlineAttachment,
} from "@sheetcraft/core/sheet-attachments";
import {
  decodeAttachmentBytes,
  encodeAttachmentBytes,
} from "../../shared/attachments/attachment-bytes";

export const ATTACHMENT_TEXT_PREVIEW_BYTES = 120000;

export function isTextAttachment(attachment: SheetAttachment): boolean {
  return (
    attachment.mimeType.startsWith("text/") ||
    /\.(txt|csv|md|json|log|xml)$/i.test(attachment.filename)
  );
}

export async function prepareAttachment(
  file: File,
  display: SheetAttachment["display"],
): Promise<SheetInlineAttachment> {
  if (file.size > MAX_ATTACHMENT_BYTES) throw new RangeError("Attachment is too large.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  return normalizeSheetAttachment({
    filename: file.name.replaceAll(/[\\/]/g, "_").slice(0, 255),
    mimeType:
      file.type && /^[\w.+-]+\/[\w.+-]+$/.test(file.type) ? file.type : "application/octet-stream",
    size: bytes.length,
    data: encodeAttachmentBytes(bytes),
    display,
  }) as SheetInlineAttachment;
}

export function attachmentTextFromBytes(bytes: Uint8Array, totalSize = bytes.length): string {
  const slice =
    bytes.length > ATTACHMENT_TEXT_PREVIEW_BYTES
      ? bytes.subarray(0, ATTACHMENT_TEXT_PREVIEW_BYTES)
      : bytes;
  const encoding =
    slice[0] === 0xff && slice[1] === 0xfe
      ? "utf-16le"
      : slice[0] === 0xfe && slice[1] === 0xff
        ? "utf-16be"
        : "utf-8";
  // A bounded preview must not turn a code point cut at its boundary into a replacement glyph.
  return new TextDecoder(encoding).decode(slice, { stream: totalSize > slice.length });
}

export function attachmentText(
  attachment: SheetAttachment,
  resolvedBytes?: Uint8Array,
): string | undefined {
  if (!isTextAttachment(attachment)) return undefined;
  if (resolvedBytes !== undefined) return attachmentTextFromBytes(resolvedBytes, attachment.size);
  if (!isInlineSheetAttachment(attachment)) return undefined;
  const bytes = decodeAttachmentBytes(
    attachment.data.slice(0, (ATTACHMENT_TEXT_PREVIEW_BYTES / 3) * 4),
  );
  return attachmentTextFromBytes(bytes, attachment.size);
}
