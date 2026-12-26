/** Portable embedded files; no browser or storage dependencies. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_SHEET_ATTACHMENT_BYTES = 50 * 1024 * 1024;
export const MAX_ATTACHMENT_ASSET_ID_LENGTH = 256;

export type SheetInlineAttachment = {
  filename: string;
  mimeType: string;
  size: number;
  data: string;
  display: "icon" | "document";
};

export type SheetStoredAttachment = {
  filename: string;
  mimeType: string;
  size: number;
  assetId: string;
  contentSha256?: string;
  display: "icon" | "document";
};

export type SheetAttachment = SheetInlineAttachment | SheetStoredAttachment;

export function isStoredSheetAttachment(value: SheetAttachment): value is SheetStoredAttachment {
  return "assetId" in value && typeof value.assetId === "string";
}

export function isInlineSheetAttachment(value: SheetAttachment): value is SheetInlineAttachment {
  return "data" in value && typeof value.data === "string";
}

export function collectSheetAttachmentAssetIds(
  drawings: readonly { kind: string; attachment?: SheetAttachment }[] | undefined,
): Set<string> {
  const ids = new Set<string>();
  for (const drawing of drawings ?? []) {
    if (
      drawing.kind === "attachment" &&
      drawing.attachment &&
      isStoredSheetAttachment(drawing.attachment)
    ) {
      ids.add(drawing.attachment.assetId);
    }
  }
  return ids;
}

export function collectWorkbookAttachmentAssetIds(workbook: {
  sheets: ReadonlyMap<
    string,
    { drawings?: readonly { kind: string; attachment?: SheetAttachment }[] }
  >;
}): Set<string> {
  const ids = new Set<string>();
  for (const sheet of workbook.sheets.values()) {
    for (const id of collectSheetAttachmentAssetIds(sheet.drawings)) {
      ids.add(id);
    }
  }
  return ids;
}

export function normalizeSheetAttachment(value: SheetAttachment): SheetAttachment {
  if (
    !value ||
    typeof value.filename !== "string" ||
    !value.filename.trim() ||
    value.filename.length > 255 ||
    Array.from(value.filename).some((char) => char.charCodeAt(0) < 32) ||
    /[/\\]/.test(value.filename) ||
    typeof value.mimeType !== "string" ||
    value.mimeType.length > 255 ||
    !/^[\w.+-]+\/[\w.+-]+$/.test(value.mimeType) ||
    !Number.isInteger(value.size) ||
    value.size < 0 ||
    value.size > MAX_ATTACHMENT_BYTES ||
    (value.display !== "icon" && value.display !== "document")
  )
    throw new RangeError("Invalid embedded file.");

  const hasData = "data" in value && value.data !== undefined;
  const hasAssetId = "assetId" in value && value.assetId !== undefined;
  if (hasData === hasAssetId) throw new RangeError("Invalid embedded file.");

  if (hasAssetId) {
    const stored = value as SheetStoredAttachment;
    const assetId = stored.assetId;
    const contentSha256 = stored.contentSha256;
    if (
      typeof assetId !== "string" ||
      assetId.length < 1 ||
      assetId.length > MAX_ATTACHMENT_ASSET_ID_LENGTH ||
      !/^[^\s:/\\?#]+$/u.test(assetId) ||
      (contentSha256 !== undefined &&
        (typeof contentSha256 !== "string" || !/^[0-9a-f]{64}$/.test(contentSha256)))
    )
      throw new RangeError("Invalid embedded file.");
    return {
      filename: value.filename,
      mimeType: value.mimeType,
      size: value.size,
      assetId,
      ...(contentSha256 !== undefined ? { contentSha256 } : {}),
      display: value.display,
    };
  }

  const data = (value as SheetInlineAttachment).data;
  if (
    typeof data !== "string" ||
    data.length !== Math.ceil(value.size / 3) * 4 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(data) ||
    (data.length
      ? (data.length * 3) / 4 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0)
      : 0) !== value.size
  )
    throw new RangeError("Invalid embedded file.");
  return {
    filename: value.filename,
    mimeType: value.mimeType,
    size: value.size,
    data,
    display: value.display,
  };
}
