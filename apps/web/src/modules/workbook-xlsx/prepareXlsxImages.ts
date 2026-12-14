import {
  createPictureSheetMetrics,
  type PictureSheetMetrics,
} from "@sheetcraft/core/picture-axis-metrics";
import {
  isSupportedNativePictureFrame,
  assertNativePictureSourceOrientation,
} from "@sheetcraft/xlsx-io/picture-capabilities";
import {
  supportsNativeLineSeriesStyles,
  unsupportedNativeChartElements,
  unsupportedNativeChartStyles,
} from "@sheetcraft/xlsx-io/chart-capabilities";
import { isPictureGroup } from "@sheetcraft/core/picture-group";
import { PICTURE_PROPERTY_KEYS, type PictureProperties } from "@sheetcraft/core/picture-properties";
import { formatFormulaAddress, type CellImage } from "@sheetcraft/core/formula";
import { requireStandalonePicture } from "../sheet-images/picture-document-support";
import { isFramedPictureObject } from "@sheetcraft/core/picture-object";
import { XlsxWorkerFailure } from "./workbookXlsxWorker";
import type { SheetSnapshot, WorkbookSnapshot } from "@sheetcraft/core/serialization";
import type { SheetDrawing } from "@sheetcraft/core/sheet-drawings";
import {
  getWorkbookSheets,
  normalizeImageTransform,
  type FloatingImage,
  type ImageTransform,
  type Sheet,
  type Workbook,
} from "@sheetcraft/core/workbook";
import type { ImageAsset, ImageAssetStore } from "../image-assets/imageAssetStore";
import { paintImagePresentation } from "../../shared/images/imageAppearance";
import { getImagePresentation } from "../../shared/images/imagePresentation";
import type { XlsxWorkerImage } from "./xlsxWorkerProtocol";

const MAX_RENDER_SIDE = 4096;
const MAX_RENDER_PIXELS = 16 * 1024 * 1024;

type ImageReference = Readonly<{
  assetId: string;
  transform?: ImageTransform;
  nativeFrame?: boolean;
  nativeGeometry?: boolean;
  issueLocation?: string;
}>;
type EncodedImage = "png" | "jpeg" | "gif";

function abortError(): Error {
  const error = new Error("XLSX image preparation was cancelled.");
  error.name = "AbortError";
  return error;
}

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortError();
}

function abortable<T>(operation: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  assertNotAborted(signal);
  if (!signal) return operation;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      cleanup();
      reject(abortError());
    };
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    signal.addEventListener("abort", onAbort, { once: true });
    operation.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (cause) => {
        cleanup();
        reject(cause);
      },
    );
  });
}

function imageKey(assetId: string, transform: ImageTransform | undefined): string {
  return JSON.stringify([assetId, normalizeImageTransform(transform) ?? null]);
}

function extensionFor(mimeType: string): EncodedImage | undefined {
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/jpeg") return "jpeg";
  if (mimeType === "image/gif") return "gif";
  return undefined;
}

function assertPictureProperties(image: PictureProperties, ownerLocation: string): void {
  const field = PICTURE_PROPERTY_KEYS.find((key) => Object.hasOwn(image, key));
  if (field === undefined) return;
  const location = `${ownerLocation}.${field}`;
  throw new XlsxWorkerFailure(
    `Picture object properties are not yet supported by XLSX export at ${location}.`,
    { issues: [{ code: "feature-omitted", severity: "block", count: 1, locations: [location] }] },
  );
}

function assertPictureAppearance(
  transform: ImageTransform | undefined,
  ownerLocation: string,
): void {
  if (
    !transform?.appearance ||
    (!Object.hasOwn(transform.appearance, "suppressThemeEffects") &&
      !Object.hasOwn(transform.appearance, "detailedStyle"))
  )
    return;
  const field = Object.hasOwn(transform.appearance, "detailedStyle")
    ? "detailedStyle"
    : "suppressThemeEffects";
  const location = `${ownerLocation}.transform.appearance.${field}`;
  throw new XlsxWorkerFailure(
    `Picture ${field === "detailedStyle" ? "detailed styling" : "theme-effect suppression"} is not yet supported by XLSX export at ${location}.`,
    {
      issues: [{ code: "feature-omitted", severity: "block", count: 1, locations: [location] }],
    },
  );
}

function assertSheetDrawingsSupport(
  sheetName: string,
  drawings: readonly SheetDrawing[] | undefined,
): void {
  for (const drawing of drawings ?? []) {
    if (
      drawing.kind === "chart" &&
      Object.getOwnPropertyDescriptor(drawing.chart, "type")?.value === "combo"
    ) {
      const location = `${sheetName}.drawings[${JSON.stringify(drawing.id)}].chart.type`;
      throw new XlsxWorkerFailure("Column–Line Combo is not yet supported by XLSX export.", {
        issues: [{ code: "feature-omitted", severity: "block", count: 1, locations: [location] }],
      });
    }
    if (drawing.kind === "chart") {
      const fields = unsupportedNativeChartStyles(drawing.chart);
      if (fields.length) {
        const locations = fields.map(
          (field) => `${sheetName}.drawings[${JSON.stringify(drawing.id)}].chart.${field}`,
        );
        throw new XlsxWorkerFailure("Some chart style settings are not supported by XLSX export.", {
          issues: [
            { code: "feature-omitted", severity: "block", count: locations.length, locations },
          ],
        });
      }
    }
    if (drawing.kind === "chart" && "seriesFilter" in drawing.chart) {
      const location = `${sheetName}.drawings[${JSON.stringify(drawing.id)}].chart.seriesFilter`;
      throw new XlsxWorkerFailure("Chart series visibility is not yet supported by XLSX export.", {
        issues: [{ code: "feature-omitted", severity: "block", count: 1, locations: [location] }],
      });
    }
    if (
      drawing.kind === "chart" &&
      "rectangleSeries" in drawing.chart &&
      !supportsNativeLineSeriesStyles(drawing.chart)
    ) {
      const location = `${sheetName}.drawings[${JSON.stringify(drawing.id)}].chart.rectangleSeries`;
      throw new XlsxWorkerFailure("Range series identities are not yet supported by XLSX export.", {
        issues: [{ code: "feature-omitted", severity: "block", count: 1, locations: [location] }],
      });
    }

    if (
      drawing.kind === "chart" &&
      drawing.chart.stacked &&
      ["column", "bar", "line", "area"].includes(drawing.chart.type)
    ) {
      const field = "stacked";
      const location = `${sheetName}.drawings[${JSON.stringify(drawing.id)}].chart.${field}`;
      throw new XlsxWorkerFailure(
        "Chart subtypes and detailed presentation are not yet supported by XLSX export.",
        {
          issues: [{ code: "feature-omitted", severity: "block", count: 1, locations: [location] }],
        },
      );
    }
    if (drawing.kind === "chart" && "source" in drawing.chart) {
      const location = `${sheetName}.drawings[${JSON.stringify(drawing.id)}].chart.source`;
      throw new XlsxWorkerFailure(
        "Custom chart series sources are not yet supported by XLSX export.",
        {
          issues: [{ code: "feature-omitted", severity: "block", count: 1, locations: [location] }],
        },
      );
    }
    if (drawing.kind !== "chart") continue;
    const fields = unsupportedNativeChartElements(drawing.chart);
    if (!fields.length) continue;
    const locations = fields.map(
      (field) => `${sheetName}.drawings[${JSON.stringify(drawing.id)}].chart.${field}`,
    );
    throw new XlsxWorkerFailure("Some chart element settings are not supported by XLSX export.", {
      issues: [{ code: "feature-omitted", severity: "block", count: locations.length, locations }],
    });
  }
}

function assertSheetFloatingImagesSupport(
  sheetName: string,
  floatingImages: readonly FloatingImage[],
  getMetrics: () => PictureSheetMetrics,
): void {
  let sheetMetrics: PictureSheetMetrics | undefined;
  for (const image of floatingImages) {
    if (
      isPictureGroup(image) ||
      (isFramedPictureObject(image) &&
        !isSupportedNativePictureFrame(image, (sheetMetrics ??= getMetrics())))
    ) {
      const location = `${sheetName}.floatingImages[${JSON.stringify(image.id)}].frame`;
      throw new XlsxWorkerFailure(
        `Picture geometry or appearance is outside the supported native rectangle slice at ${location}.`,
        {
          issues: [{ code: "feature-omitted", severity: "block", count: 1, locations: [location] }],
        },
      );
    }
    assertPictureProperties(image, `${sheetName}.floatingImages[${JSON.stringify(image.id)}]`);
    if (!isFramedPictureObject(image))
      assertPictureAppearance(
        image.transform,
        `${sheetName}.floatingImages[${JSON.stringify(image.id)}]`,
      );
  }
}

function assertCellImageSupport(
  sheetName: string,
  row: number,
  column: number,
  image: CellImage,
): void {
  const address = formatFormulaAddress({ row, column });
  if (Object.hasOwn(image, "frame")) {
    const location = `${sheetName}!${address}.frame`;
    throw new XlsxWorkerFailure(
      `Frame-aware in-cell pictures are not yet supported by XLSX export at ${location}.`,
      {
        issues: [{ code: "feature-omitted", severity: "block", count: 1, locations: [location] }],
      },
    );
  }
  assertPictureProperties(image, `${sheetName}!${address}`);
  assertPictureAppearance(image.transform, `${sheetName}!${address}`);
}

function createSnapshotPictureSheetMetrics(sheet: SheetSnapshot): PictureSheetMetrics {
  return createPictureSheetMetrics({
    rowHeights: new Map((sheet.rowHeights ?? []).map(({ index, size }) => [index, size])),
    columnWidths: new Map((sheet.columnWidths ?? []).map(({ index, size }) => [index, size])),
    hiddenRows: new Set(sheet.hiddenRows),
    hiddenColumns: new Set(sheet.hiddenColumns),
    defaultRowHeight: sheet.defaultRowHeight,
    defaultColumnWidth: sheet.defaultColumnWidth,
  } as Sheet);
}

function assertSnapshotXlsxPictureGeometrySupport(snapshot: WorkbookSnapshot): void {
  for (const sheet of snapshot.sheets) {
    assertSheetDrawingsSupport(sheet.name, sheet.drawings);
    assertSheetFloatingImagesSupport(sheet.name, sheet.floatingImages, () =>
      createSnapshotPictureSheetMetrics(sheet),
    );
    for (const cell of sheet.cells) {
      if (cell.content?.kind !== "image") continue;
      assertCellImageSupport(sheet.name, cell.address.row, cell.address.column, cell.content.image);
    }
  }
}

export function assertXlsxPictureGeometrySupport(workbook: Workbook): void {
  for (const sheet of getWorkbookSheets(workbook)) {
    assertSheetDrawingsSupport(sheet.name, sheet.drawings);
    assertSheetFloatingImagesSupport(sheet.name, sheet.floatingImages, () =>
      createPictureSheetMetrics(sheet),
    );
    for (const [key, cell] of sheet.cells) {
      if (cell.content?.kind !== "image") continue;
      const [row, column] = key.split(":").map(Number);
      if (row === undefined || column === undefined) continue;
      assertCellImageSupport(sheet.name, row, column, cell.content.image);
    }
  }
}

function collectImageReferences(
  snapshot: WorkbookSnapshot,
  skipGeometrySupportCheck = false,
): readonly ImageReference[] {
  if (!skipGeometrySupportCheck) assertSnapshotXlsxPictureGeometrySupport(snapshot);
  const references: ImageReference[] = [];
  for (const sheet of snapshot.sheets) {
    if (sheet.pageDecoration?.backgroundAssetId)
      references.push({ assetId: sheet.pageDecoration.backgroundAssetId });
    for (const cell of sheet.cells) {
      if (cell.content?.kind !== "image") continue;
      references.push({
        assetId: cell.content.image.assetId,
        transform: normalizeImageTransform(cell.content.image.transform),
      });
    }
    for (const root of sheet.floatingImages) {
      const image = requireStandalonePicture(root);
      references.push({
        assetId: image.assetId,
        ...(isFramedPictureObject(image)
          ? {
              nativeFrame: true,
              nativeGeometry:
                image.frame.angleDeg !== 0 ||
                !!image.frame.flipHorizontal ||
                !!image.frame.flipVertical ||
                image.frame.source.widthRatio !== 1 ||
                image.frame.source.heightRatio !== 1 ||
                image.frame.source.offsetXRatio !== 0 ||
                image.frame.source.offsetYRatio !== 0,
              issueLocation: `${sheet.name}.floatingImages[${JSON.stringify(image.id)}]`,
            }
          : { transform: normalizeImageTransform(image.transform) }),
      });
    }
  }
  return references;
}

function renderSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(
    1,
    MAX_RENDER_SIDE / width,
    MAX_RENDER_SIDE / height,
    Math.sqrt(MAX_RENDER_PIXELS / (width * height)),
  );
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  };
}

async function loadImage(blob: Blob, signal: AbortSignal | undefined): Promise<HTMLImageElement> {
  assertNotAborted(signal);
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      let settled = false;
      const cleanup = () => {
        signal?.removeEventListener("abort", onAbort);
        image.onload = null;
        image.onerror = null;
      };
      const finish = (callback: () => void) => {
        if (settled) return;
        settled = true;
        cleanup();
        callback();
      };
      const onAbort = () =>
        finish(() => {
          image.src = "";
          reject(abortError());
        });
      image.onload = () => finish(() => resolve(image));
      image.onerror = () => finish(() => reject(new Error("Could not decode XLSX image asset.")));
      signal?.addEventListener("abort", onAbort, { once: true });
      image.src = url;
      if (signal?.aborted) onAbort();
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvasBlob(canvas: HTMLCanvasElement, signal: AbortSignal | undefined): Promise<Blob> {
  assertNotAborted(signal);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      try {
        assertNotAborted(signal);
        if (!blob) throw new Error("Could not rasterize XLSX image asset.");
        resolve(blob);
      } catch (cause) {
        reject(cause);
      }
    }, "image/png");
  });
}

async function rasterize(
  asset: ImageAsset,
  transform: ImageTransform | undefined,
  signal: AbortSignal | undefined,
): Promise<Pick<XlsxWorkerImage, "bytes" | "extension" | "width" | "height">> {
  const image = await loadImage(asset.blob, signal);
  assertNotAborted(signal);
  const sourceWidth = image.naturalWidth;
  const sourceHeight = image.naturalHeight;
  if (sourceWidth < 1 || sourceHeight < 1)
    throw new Error("XLSX image asset has invalid dimensions.");
  const normalized = normalizeImageTransform(transform);
  const presentation = getImagePresentation(normalized, sourceWidth, sourceHeight);
  const output = renderSize(presentation.width, presentation.height);
  const canvas = document.createElement("canvas");
  canvas.width = output.width;
  canvas.height = output.height;
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas rendering is unavailable for XLSX image export.");
    paintImagePresentation(
      context,
      image,
      { x: 0, y: 0, width: output.width, height: output.height },
      normalized,
    );
    const blob = await abortable(canvasBlob(canvas, signal), signal);
    return {
      bytes: await abortable(blob.arrayBuffer(), signal),
      extension: "png",
      width: output.width,
      height: output.height,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function prepareVariant(
  asset: ImageAsset,
  transform: ImageTransform | undefined,
  signal: AbortSignal | undefined,
  reference: ImageReference,
): Promise<Pick<XlsxWorkerImage, "bytes" | "extension" | "width" | "height">> {
  const extension = extensionFor(asset.mimeType);
  const unsupported = (message: string): never => {
    throw new XlsxWorkerFailure(message, {
      issues: [
        {
          code: "feature-omitted",
          severity: "block",
          count: 1,
          locations: [`${reference.issueLocation ?? reference.assetId}.source`],
        },
      ],
    });
  };
  if (reference.nativeFrame && (!extension || transform))
    unsupported("Native picture frames require original PNG, JPEG or GIF bytes.");
  if (extension && !transform) {
    assertNotAborted(signal);
    const bytes = await abortable(asset.blob.arrayBuffer(), signal);
    if (reference.nativeGeometry) {
      try {
        assertNativePictureSourceOrientation(new Uint8Array(bytes), extension);
      } catch {
        unsupported("Native picture geometry cannot verify this source's orientation metadata.");
      }
    }
    return {
      bytes,
      extension,
      width: asset.width,
      height: asset.height,
    };
  }
  return rasterize(asset, transform, signal);
}

/** Prepares the immutable snapshot's image variants for transfer to the XLSX worker. */
export async function prepareXlsxImages(
  snapshot: WorkbookSnapshot,
  assetStore: ImageAssetStore | undefined,
  signal?: AbortSignal,
  options?: { skipGeometrySupportCheck?: boolean },
): Promise<readonly XlsxWorkerImage[]> {
  assertNotAborted(signal);
  const references = collectImageReferences(snapshot, options?.skipGeometrySupportCheck ?? false);
  if (references.length === 0) return [];
  if (!assetStore) throw new Error("XLSX export cannot read image assets.");
  const variants = new Map<string, ImageReference>();
  for (const reference of references) {
    const key = imageKey(reference.assetId, reference.transform);
    const previous = variants.get(key);
    variants.set(
      key,
      previous
        ? {
            ...previous,
            nativeFrame: previous.nativeFrame || reference.nativeFrame,
            nativeGeometry: previous.nativeGeometry || reference.nativeGeometry,
            issueLocation: previous.issueLocation ?? reference.issueLocation,
          }
        : reference,
    );
  }
  const assets = new Map<string, ImageAsset>();
  const result: XlsxWorkerImage[] = [];
  for (const reference of variants.values()) {
    assertNotAborted(signal);
    let asset = assets.get(reference.assetId);
    if (!asset) {
      asset = await abortable(assetStore.get(reference.assetId), signal);
      if (!asset) throw new Error(`XLSX export is missing image asset ${reference.assetId}.`);
      assets.set(reference.assetId, asset);
    }
    const prepared = await prepareVariant(asset, reference.transform, signal, reference);
    result.push({
      assetId: reference.assetId,
      ...(reference.transform ? { transform: reference.transform } : {}),
      ...prepared,
    });
  }
  return result;
}
