import {
  normalizeSheetAttachment,
  MAX_ATTACHMENT_BYTES,
  type SheetAttachment,
} from "@sheetcraft/core/sheet-attachments";
import {
  decodeAttachmentBytes,
  encodeAttachmentBytes,
} from "../../shared/attachments/attachment-bytes";

export const ATTACHMENT_TEXT_PREVIEW_BYTES = 120000;
export async function prepareAttachment(
  file: File,
  display: SheetAttachment["display"],
): Promise<SheetAttachment> {
  if (file.size > MAX_ATTACHMENT_BYTES) throw new RangeError("Attachment is too large.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  return normalizeSheetAttachment({
    filename: file.name.replaceAll(/[\\/]/g, "_").slice(0, 255),
    mimeType:
      file.type && /^[\w.+-]+\/[\w.+-]+$/.test(file.type) ? file.type : "application/octet-stream",
    size: bytes.length,
    data: encodeAttachmentBytes(bytes),
    display,
  });
}

export function attachmentText(attachment: SheetAttachment): string | undefined {
  if (
    !(
      attachment.mimeType.startsWith("text/") ||
      /\.(txt|csv|md|json|log|xml)$/i.test(attachment.filename)
    )
  )
    return undefined;
  const bytes = decodeAttachmentBytes(
    attachment.data.slice(0, (ATTACHMENT_TEXT_PREVIEW_BYTES / 3) * 4),
  );
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? "utf-16le"
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? "utf-16be"
        : "utf-8";
  // A bounded preview must not turn a code point cut at its boundary into a replacement glyph.
  return new TextDecoder(encoding).decode(bytes, { stream: attachment.size > bytes.length });
}
