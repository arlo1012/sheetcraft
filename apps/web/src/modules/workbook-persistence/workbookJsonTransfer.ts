import {
  collectWorkbookAttachmentAssetIds,
  isStoredSheetAttachment,
  MAX_ATTACHMENT_BYTES,
  normalizeSheetAttachment,
  type SheetStoredAttachment,
} from "@sheetcraft/core/sheet-attachments";
import {
  AttachmentAssetError,
  markImportedAttachmentsReferenced,
  prepareStoredAttachmentAsset,
  readStoredAttachmentBytes,
  stageAttachmentAssetImport,
  type AttachmentAsset,
  type AttachmentAssetStore,
} from "../../shared/attachments/attachmentAssetStore";
import {
  decodeAttachmentBytes,
  encodeAttachmentBytes,
} from "../../shared/attachments/attachment-bytes";
import { isPictureGroup, traversePictureGroup } from "@sheetcraft/core/picture-group";
import { ImageAssetBatchError, stageImageAssetImport } from "../image-assets/storeImageAssetBatch";
import type { PictureDetailedStyle } from "@sheetcraft/core/picture-detailed-style";
import {
  assertWorkbookShapeSupport,
  UnsupportedShapeFrameDocumentError,
} from "../sheet-drawings/shape-document-support";
import {
  assertExternalPictureGroupSupport,
  UnsupportedPictureDocumentError,
} from "../sheet-images/picture-document-support";
import { deserializeWorkbook, serializeWorkbook } from "@sheetcraft/core/serialization";
import type { Workbook } from "@sheetcraft/core/workbook";
import { isShapeGroupDrawing, traverseShapeGroup } from "@sheetcraft/core/shape-group";
import { prepareImageAsset, MAX_IMAGE_BYTES } from "../image-assets/prepareImageAsset";
import { collectWorkbookImageAssetIds } from "../image-assets/useImageAssetUrls";
import type { ImageAsset, ImageAssetStore } from "../image-assets/imageAssetStore";
import { readStoredImageSource } from "../image-assets/readEncodedImageSource";
import type { inspectPendingWorkbookImages } from "./pendingWorkbookImageReport";

export type WorkbookFileErrorCode =
  | "invalid-json"
  | "invalid-snapshot"
  | "unsupported-picture-frame"
  | "unsupported-shape-frame"
  | "read-failed"
  | "invalid-images"
  | "missing-image"
  | "image-storage-unavailable"
  | "image-read-failed"
  | "invalid-attachments"
  | "missing-attachment"
  | "attachment-storage-unavailable"
  | "attachment-read-failed"
  | "download-failed";

export class WorkbookFileError extends Error {
  readonly code: WorkbookFileErrorCode;
  constructor(code: WorkbookFileErrorCode, options?: ErrorOptions) {
    super(`Workbook file: ${code}`, options);
    this.name = "WorkbookFileError";
    this.code = code;
  }
}

export function parseWorkbookJson(text: string): Workbook {
  return deserializeSupportedWorkbook(parseJson(text));
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new WorkbookFileError("invalid-json", { cause: error });
  }
}

function deserializeSupportedWorkbook(value: unknown): Workbook {
  try {
    const workbook = deserializeWorkbook(value);
    assertWorkbookShapeSupport(workbook);
    assertExternalPictureGroupSupport(workbook);
    return workbook;
  } catch (error) {
    throw new WorkbookFileError(
      error instanceof UnsupportedShapeFrameDocumentError
        ? "unsupported-shape-frame"
        : error instanceof UnsupportedPictureDocumentError
          ? "unsupported-picture-frame"
          : "invalid-snapshot",
      { cause: error },
    );
  }
}

export async function readWorkbookFile(file: Pick<File, "text">): Promise<Workbook> {
  return parseWorkbookJson(await readFileText(file));
}

async function readFileText(file: Pick<File, "text">): Promise<string> {
  try {
    return await file.text();
  } catch (error) {
    throw new WorkbookFileError("read-failed", { cause: error });
  }
}

type PortableImage = {
  id: string;
  mimeType: string;
  width: number;
  height: number;
  data: string;
};
type PortableAttachment = {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  contentSha256?: string;
  data: string;
};
type PortableEnvelope = {
  format: "sheetcraft-workbook";
  version: 1;
  snapshot: unknown;
  images: PortableImage[];
  attachments?: PortableAttachment[];
};

function toBase64(bytes: Uint8Array): string {
  let result = "";
  for (const byte of bytes) result += String.fromCharCode(byte);
  return btoa(result);
}
function fromBase64(data: string): Uint8Array {
  // Reject oversized encoded payloads before atob makes a second large allocation.
  if (data.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4)
    throw new WorkbookFileError("invalid-images");
  try {
    const raw = atob(data);
    const bytes = Uint8Array.from(raw, (char) => char.charCodeAt(0));
    if (bytes.byteLength < 1 || bytes.byteLength > MAX_IMAGE_BYTES)
      throw new WorkbookFileError("invalid-images");
    return bytes;
  } catch (error) {
    if (error instanceof WorkbookFileError) throw error;
    throw new WorkbookFileError("invalid-images", { cause: error });
  }
}
function isEnvelope(value: unknown): value is PortableEnvelope {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (value as { format?: unknown }).format === "sheetcraft-workbook"
  );
}

function rewriteImageReferences(workbook: Workbook, ids: ReadonlyMap<string, string>): void {
  function rewriteStyle(style: Pick<PictureDetailedStyle, "fill" | "line"> | undefined): void {
    const fill = style?.fill;
    if (fill?.kind === "value" && fill.value.kind === "picture")
      fill.value.assetId = ids.get(fill.value.assetId) ?? fill.value.assetId;
    const line = style?.line;
    if (line?.kind === "value" && line.value.paint.kind === "picture")
      line.value.paint.assetId = ids.get(line.value.paint.assetId) ?? line.value.paint.assetId;
  }
  for (const preset of workbook.watermarkPresets ?? []) {
    const image = preset.watermark.image;
    if (image) image.assetId = ids.get(image.assetId) ?? image.assetId;
  }
  for (const sheet of workbook.sheets.values()) {
    if (sheet.pageDecoration?.backgroundAssetId)
      sheet.pageDecoration.backgroundAssetId =
        ids.get(sheet.pageDecoration.backgroundAssetId) ?? sheet.pageDecoration.backgroundAssetId;
    const watermarkImage = sheet.pageDecoration?.watermark?.image;
    if (watermarkImage)
      watermarkImage.assetId = ids.get(watermarkImage.assetId) ?? watermarkImage.assetId;
    // Shape paint owns validated image assets just as cell and floating pictures do.
    for (const root of sheet.drawings ?? []) {
      const leaves = isShapeGroupDrawing(root)
        ? traverseShapeGroup(root).map(({ node }) => node)
        : [root];
      for (const drawing of leaves) {
        if (drawing.kind !== "shape" && drawing.kind !== "textBox") continue;
        rewriteStyle(drawing.shapeStyle);
        rewriteStyle(drawing.shapeText?.style);
        for (const run of drawing.shapeText?.characterRuns ?? []) rewriteStyle(run);
      }
    }
    for (const cell of sheet.cells.values()) {
      if (cell.content?.kind === "image") {
        cell.content.image.assetId =
          ids.get(cell.content.image.assetId) ?? cell.content.image.assetId;
        rewriteStyle(cell.content.image.transform?.appearance?.detailedStyle);
      }
    }
    for (const root of sheet.floatingImages) {
      const leaves = isPictureGroup(root)
        ? traversePictureGroup(root).flatMap(({ node }) =>
            node.kind === "grouped-picture-v1" ? [node] : [],
          )
        : [root];
      for (const image of leaves) {
        image.assetId = ids.get(image.assetId) ?? image.assetId;
        rewriteStyle(image.transform?.appearance?.detailedStyle);
      }
    }
  }
}

function rewriteAttachmentReferences(
  workbook: Workbook,
  ids: ReadonlyMap<string, { id: string; contentSha256?: string }>,
): void {
  for (const sheet of workbook.sheets.values()) {
    for (const drawing of sheet.drawings ?? []) {
      if (drawing.kind !== "attachment" || !isStoredSheetAttachment(drawing.attachment)) continue;
      const replacement = ids.get(drawing.attachment.assetId);
      if (!replacement) continue;
      drawing.attachment.assetId = replacement.id;
      if (replacement.contentSha256 !== undefined) {
        drawing.attachment.contentSha256 = replacement.contentSha256;
      } else {
        delete drawing.attachment.contentSha256;
      }
    }
  }
}

export type PreparedWorkbookBundle = {
  workbook: Workbook;
  assets: readonly ImageAsset[];
  attachmentAssets?: readonly AttachmentAsset[];
};

export async function prepareWorkbookBundleFile(
  file: Pick<File, "text">,
  signal?: AbortSignal,
): Promise<PreparedWorkbookBundle> {
  const text = await readFileText(file);
  signal?.throwIfAborted();
  const value = parseJson(text);
  if (!isEnvelope(value)) {
    const workbook = deserializeSupportedWorkbook(value);
    if (collectWorkbookImageAssetIds(workbook).size) throw new WorkbookFileError("missing-image");
    if (collectWorkbookAttachmentAssetIds(workbook).size)
      throw new WorkbookFileError("missing-attachment");
    return { workbook, assets: [], attachmentAssets: [] };
  }
  if (value.version !== 1 || !Array.isArray(value.images))
    throw new WorkbookFileError("invalid-images");
  if (value.attachments !== undefined && !Array.isArray(value.attachments))
    throw new WorkbookFileError("invalid-attachments");
  const workbook = deserializeSupportedWorkbook(value.snapshot);
  const referencedIds = collectWorkbookImageAssetIds(workbook);
  const referencedAttachmentIds = collectWorkbookAttachmentAssetIds(workbook);
  const provided = new Map<string, PortableImage>();
  for (const image of value.images) {
    if (
      !image ||
      typeof image.id !== "string" ||
      !image.id ||
      typeof image.mimeType !== "string" ||
      !Number.isSafeInteger(image.width) ||
      image.width < 1 ||
      !Number.isSafeInteger(image.height) ||
      image.height < 1 ||
      typeof image.data !== "string" ||
      provided.has(image.id)
    )
      throw new WorkbookFileError("invalid-images");
    provided.set(image.id, image);
  }
  if ([...referencedIds].some((id) => !provided.has(id)))
    throw new WorkbookFileError("missing-image");
  const providedAttachments = new Map<string, PortableAttachment>();
  const maxAttachmentBase64 = Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4 + 4;
  for (const item of value.attachments ?? []) {
    if (
      !item ||
      typeof item.id !== "string" ||
      !item.id ||
      typeof item.filename !== "string" ||
      typeof item.mimeType !== "string" ||
      !Number.isSafeInteger(item.size) ||
      item.size < 0 ||
      item.size > MAX_ATTACHMENT_BYTES ||
      (item.contentSha256 !== undefined &&
        (typeof item.contentSha256 !== "string" || !/^[0-9a-f]{64}$/.test(item.contentSha256))) ||
      typeof item.data !== "string" ||
      item.data.length > maxAttachmentBase64 ||
      providedAttachments.has(item.id)
    )
      throw new WorkbookFileError("invalid-attachments");
    providedAttachments.set(item.id, item);
  }
  if ([...referencedAttachmentIds].some((id) => !providedAttachments.has(id)))
    throw new WorkbookFileError("missing-attachment");
  const assets = new Map<string, ImageAsset>();
  try {
    // Bound peak decoder memory while retaining the original encoded bytes.
    for (const image of provided.values()) {
      // Envelope MIME and dimensions are descriptive only. The bytes determine the asset.
      const asset = await prepareImageAsset(
        new Blob([fromBase64(image.data).buffer as ArrayBuffer]),
        signal,
      );
      if (referencedIds.has(image.id)) assets.set(image.id, asset);
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof WorkbookFileError) throw error;
    throw new WorkbookFileError("invalid-images", { cause: error });
  }
  const attachmentAssets = new Map<string, AttachmentAsset>();
  const attachmentReplacements = new Map<string, { id: string; contentSha256?: string }>();
  try {
    for (const id of referencedAttachmentIds) {
      const item = providedAttachments.get(id)!;
      const bytes = decodeAttachmentBytes(item.data);
      if (bytes.length !== item.size) throw new WorkbookFileError("invalid-attachments");
      const prepared = await prepareStoredAttachmentAsset(
        new Blob([bytes], { type: item.mimeType }),
        { filename: item.filename, mimeType: item.mimeType, display: "icon" },
        signal,
      );
      if (
        item.contentSha256 !== undefined &&
        prepared.asset.contentSha256 !== undefined &&
        item.contentSha256 !== prepared.asset.contentSha256
      )
        throw new WorkbookFileError("invalid-attachments");
      attachmentAssets.set(prepared.asset.id, prepared.asset);
      attachmentReplacements.set(id, {
        id: prepared.asset.id,
        contentSha256: prepared.asset.contentSha256,
      });
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof WorkbookFileError) throw error;
    throw new WorkbookFileError("invalid-attachments", { cause: error });
  }
  const replacements = new Map(Array.from(assets, ([sourceId, asset]) => [sourceId, asset.id]));
  rewriteImageReferences(workbook, replacements);
  rewriteAttachmentReferences(workbook, attachmentReplacements);
  assertWorkbookShapeSupport(workbook);
  assertExternalPictureGroupSupport(workbook);
  const bundleAssets = Array.from(assets.values());
  const importedIds = new Set(bundleAssets.map((asset) => asset.id));
  if ([...collectWorkbookImageAssetIds(workbook)].some((id) => !importedIds.has(id)))
    throw new WorkbookFileError("missing-image");
  const bundleAttachments = Array.from(attachmentAssets.values());
  const importedAttachmentIds = new Set(bundleAttachments.map((asset) => asset.id));
  if ([...collectWorkbookAttachmentAssetIds(workbook)].some((id) => !importedAttachmentIds.has(id)))
    throw new WorkbookFileError("missing-attachment");
  return { workbook, assets: bundleAssets, attachmentAssets: bundleAttachments };
}

export async function stageWorkbookBundleImages(
  assets: readonly ImageAsset[],
  assetStore?: ImageAssetStore,
  signal?: AbortSignal,
): Promise<void> {
  try {
    await stageImageAssetImport(assets, assetStore, signal);
  } catch (error) {
    signal?.throwIfAborted();
    throw new WorkbookFileError(
      error instanceof ImageAssetBatchError && error.code === "invalid"
        ? "invalid-images"
        : "image-storage-unavailable",
      { cause: error },
    );
  }
}

export async function stageWorkbookBundleAttachments(
  assets: readonly AttachmentAsset[],
  attachmentAssetStore?: AttachmentAssetStore,
  signal?: AbortSignal,
): Promise<void> {
  try {
    await stageAttachmentAssetImport(assets, attachmentAssetStore, signal);
  } catch (error) {
    signal?.throwIfAborted();
    throw new WorkbookFileError(
      error instanceof AttachmentAssetError &&
        (error.code === "invalid" || error.code === "too-large" || error.code === "corrupted")
        ? "invalid-attachments"
        : "attachment-storage-unavailable",
      { cause: error },
    );
  }
}

export { markImportedAttachmentsReferenced };

function downloadJsonBlob(blob: Blob, name = "sheetcraft-workbook.json"): void {
  let url: string | undefined;
  let anchor: HTMLAnchorElement | undefined;
  try {
    url = URL.createObjectURL(blob);
    anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.style.display = "none";
    document.body.append(anchor);
    anchor.click();
  } catch (error) {
    throw new WorkbookFileError("download-failed", { cause: error });
  } finally {
    anchor?.remove();
    if (url !== undefined) {
      const downloadUrl = url;
      setTimeout(() => URL.revokeObjectURL(downloadUrl), 0);
    }
  }
}

export function downloadRecoverySnapshot(snapshot: unknown): void {
  // Do not parse, repair or upgrade the only remaining copy of a damaged document.
  const raw = typeof snapshot === "string" ? snapshot : JSON.stringify(snapshot);
  if (raw === undefined) throw new WorkbookFileError("invalid-snapshot");
  downloadJsonBlob(new Blob([raw], { type: "application/json" }), "sheetcraft-recovery.json");
}

export function downloadPendingImageReport(
  report: Awaited<ReturnType<typeof inspectPendingWorkbookImages>>,
): void {
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
  downloadJsonBlob(blob, "sheetcraft-pending-images.json");
}

export function downloadWorkbookJson(workbook: Workbook): void {
  assertWorkbookShapeSupport(workbook);
  assertExternalPictureGroupSupport(workbook);
  const blob = new Blob([JSON.stringify(serializeWorkbook(workbook), null, 2)], {
    type: "application/json",
  });
  downloadJsonBlob(blob);
}

export async function downloadWorkbookBundle(
  workbook: Workbook,
  assetStore?: ImageAssetStore,
  attachmentAssetStore?: AttachmentAssetStore,
): Promise<void> {
  assertWorkbookShapeSupport(workbook);
  assertExternalPictureGroupSupport(workbook);
  // Snapshot first so async asset reads cannot combine a later document with earlier asset IDs.
  const snapshot = serializeWorkbook(workbook);
  const parsed = deserializeWorkbook(snapshot);
  const ids = collectWorkbookImageAssetIds(parsed);
  const storedAttachments = new Map<string, SheetStoredAttachment>();
  for (const sheet of parsed.sheets.values()) {
    for (const drawing of sheet.drawings ?? []) {
      if (drawing.kind !== "attachment" || !isStoredSheetAttachment(drawing.attachment)) continue;
      if (!storedAttachments.has(drawing.attachment.assetId)) {
        storedAttachments.set(
          drawing.attachment.assetId,
          normalizeSheetAttachment(drawing.attachment) as SheetStoredAttachment,
        );
      }
    }
  }
  if (ids.size === 0 && storedAttachments.size === 0) return downloadWorkbookJson(workbook);
  const images: PortableImage[] = [];
  if (ids.size > 0) {
    if (!assetStore) throw new WorkbookFileError("image-storage-unavailable");
    for (const id of ids) {
      let asset: ImageAsset | undefined;
      try {
        asset = await assetStore.get(id);
      } catch (error) {
        throw new WorkbookFileError("image-storage-unavailable", { cause: error });
      }
      if (!asset) throw new WorkbookFileError("missing-image");
      let source: Awaited<ReturnType<typeof readStoredImageSource>>;
      try {
        source = await readStoredImageSource(id, asset, { verifyContentId: true });
      } catch (error) {
        throw new WorkbookFileError("image-read-failed", { cause: error });
      }
      images.push({
        id,
        mimeType: source.header.mimeType,
        width: asset.width,
        height: asset.height,
        data: toBase64(source.originalBytes),
      });
    }
  }
  const attachments: PortableAttachment[] = [];
  if (storedAttachments.size > 0) {
    if (!attachmentAssetStore) throw new WorkbookFileError("attachment-storage-unavailable");
    for (const [id, attachment] of storedAttachments) {
      let bytes: Uint8Array<ArrayBuffer>;
      try {
        bytes = await readStoredAttachmentBytes(attachment, attachmentAssetStore, {
          verifyHash: true,
        });
      } catch (error) {
        if (error instanceof AttachmentAssetError) {
          throw new WorkbookFileError(
            error.code === "missing"
              ? "missing-attachment"
              : error.code === "storage-unavailable"
                ? "attachment-storage-unavailable"
                : "attachment-read-failed",
            { cause: error },
          );
        }
        throw new WorkbookFileError("attachment-storage-unavailable", { cause: error });
      }
      attachments.push({
        id,
        filename: attachment.filename,
        mimeType: attachment.mimeType,
        size: attachment.size,
        ...(attachment.contentSha256 !== undefined
          ? { contentSha256: attachment.contentSha256 }
          : {}),
        data: encodeAttachmentBytes(bytes),
      });
    }
  }
  const envelope: PortableEnvelope = {
    format: "sheetcraft-workbook",
    version: 1,
    snapshot,
    images,
    ...(attachments.length ? { attachments } : {}),
  };
  const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: "application/json" });
  downloadJsonBlob(blob);
}
