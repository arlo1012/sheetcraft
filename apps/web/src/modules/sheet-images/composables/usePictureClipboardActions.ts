import { normalizePictureProperties } from "@sheetcraft/core/picture-properties";
import {
  cloneCellImage,
  isFramedCellImage,
  type CellImage,
} from "@sheetcraft/core/cell-picture-frame";
import { isLegacyPictureObject } from "@sheetcraft/core/picture-object";
import {
  MIN_FLOATING_IMAGE_SIZE,
  MAX_FLOATING_IMAGE_SIZE,
  getCellContent,
  cloneFloatingImage,
  type CellAddress,
  type FloatingImage,
} from "@sheetcraft/core/workbook";
import { createSetSheetFloatingImagesCommand } from "@sheetcraft/core/commands";
import { normalizeClipboardImageGroup } from "../imageClipboard";
import {
  ImagePlacementError,
  cellImageMatches,
  initialFloatingSize,
  type ImageInsertMode,
  type PictureInsertionLease,
  type SheetImageActionsOptions,
} from "./usePictureInsertionLease";

/** Handles floating/grouped picture clipboard paste and cell-image-to-floating conversion. */
export function usePictureClipboardActions(
  options: SheetImageActionsOptions,
  lease: PictureInsertionLease,
) {
  async function pasteFloatingImage(
    image: FloatingImage,
    mode: ImageInsertMode = "floating",
    address = options.getAddress(),
  ): Promise<void> {
    if (!isLegacyPictureObject(image)) {
      lease.feedback.value = "clipboard.pasteRejected";
      return;
    }
    image = cloneFloatingImage(image);
    const target = lease.captureTarget(address, mode);
    if (!target || lease.busy.value) return;
    lease.busy.value = true;
    lease.feedback.value = undefined;
    try {
      const asset = await options.assetStore.get(image.assetId);
      if (!lease.isCurrent(target, mode)) return;
      if (!asset) {
        lease.feedback.value = "image.assetUnavailable";
        return;
      }
      if (mode === "cell") {
        const cellImage: CellImage = {
          assetId: image.assetId,
          altText: image.altText,
          ...normalizePictureProperties(image),
          ...(image.transform ? { transform: image.transform } : {}),
        };
        if (cellImageMatches(target.sheet, target.address, cellImage)) {
          lease.feedback.value = "image.unchanged";
          return;
        }
        const accepted = await options.setCellImage({
          sheetId: target.sheetId,
          address: target.address,
          assetId: image.assetId,
          altText: image.altText,
          ...normalizePictureProperties(image),
          ...(image.transform ? { transform: image.transform } : {}),
        });
        if (accepted !== true) throw new Error("Cell image paste was refused.");
      } else {
        const accepted = await options.setFloatingImage(
          {
            ...image,
            groupId: undefined,
            id: lease.idFactory("image"),
            anchor: target.address,
            offsetX: 12,
            offsetY: 12,
          },
          target.sheetId,
        );
        if (accepted !== true) throw new Error("Picture paste was refused.");
      }
      if (lease.isOwnerCurrent(target)) lease.feedback.value = "image.inserted";
    } catch {
      if (lease.isOwnerCurrent(target)) lease.feedback.value = "image.insertionFailed";
    } finally {
      lease.busy.value = false;
    }
  }

  async function pasteFloatingImages(
    images: readonly FloatingImage[],
    address: CellAddress,
  ): Promise<void> {
    if (images.some((image) => !isLegacyPictureObject(image))) {
      lease.feedback.value = "clipboard.pasteRejected";
      return;
    }
    const target = lease.captureTarget(address);
    if (
      !target ||
      lease.busy.value ||
      !options.execute ||
      images.length < 2 ||
      images.length > 100
    ) {
      return;
    }
    lease.busy.value = true;
    lease.feedback.value = undefined;
    try {
      const captured = normalizeClipboardImageGroup(images);
      for (const image of captured) {
        if (!(await options.assetStore.get(image.assetId))) {
          throw new Error("Missing picture asset.");
        }
      }
      if (!lease.isCurrent(target)) return;
      const groups = new Map<string, string>();
      const next = captured.map((image) => {
        if (image.groupId && !groups.has(image.groupId)) {
          groups.set(image.groupId, lease.idFactory("picture-group"));
        }
        return {
          ...image,
          id: lease.idFactory("image"),
          groupId: image.groupId ? groups.get(image.groupId) : undefined,
          anchor: { ...target.address },
          offsetX: image.offsetX + 12,
          offsetY: image.offsetY + 12,
        };
      });
      const accepted = await options.execute(
        createSetSheetFloatingImagesCommand(target.sheetId, [
          ...target.workbook.sheets.get(target.sheetId)!.floatingImages,
          ...next,
        ]),
      );
      if (accepted !== true) throw new Error("Picture group paste was refused.");
      if (lease.isOwnerCurrent(target)) lease.feedback.value = "image.inserted";
    } catch {
      if (lease.isOwnerCurrent(target)) lease.feedback.value = "image.insertionFailed";
    } finally {
      lease.busy.value = false;
    }
  }

  async function convertCellImageToFloating(address: CellAddress): Promise<void> {
    const target = lease.captureTarget(address, "cell");
    if (!target || lease.busy.value) return;
    const content = getCellContent(target.sheet, target.address);
    if (content?.kind !== "image") return;
    const image = cloneCellImage(content.image);
    const valid = () =>
      lease.isCurrent(target, "cell") && cellImageMatches(target.sheet, target.address, image);
    lease.busy.value = true;
    lease.feedback.value = undefined;
    try {
      const asset = await options.assetStore.get(image.assetId);
      if (!valid()) return;
      if (!asset) {
        lease.feedback.value = "image.assetUnavailable";
        return;
      }
      let size: { width: number; height: number };
      if (isFramedCellImage(image)) {
        const reference = image.frame.size;
        // Core restores framed geometry from the complete cell source. The
        // command's legacy size field still has a manual-size budget, so use
        // a valid placeholder for derived references outside that budget.
        size = [reference.width, reference.height].every(
          (value) => value >= MIN_FLOATING_IMAGE_SIZE && value <= MAX_FLOATING_IMAGE_SIZE,
        )
          ? { ...reference }
          : { width: MIN_FLOATING_IMAGE_SIZE, height: MIN_FLOATING_IMAGE_SIZE };
      } else {
        const crop = image.transform?.crop;
        let width = asset.width * (crop?.width ?? 1);
        let height = asset.height * (crop?.height ?? 1);
        if (image.transform?.rotation === 90 || image.transform?.rotation === 270) {
          [width, height] = [height, width];
        }
        size = initialFloatingSize(width, height);
      }
      // This callback is a synchronous Core commit. All asynchronous resource
      // work and source/owner checks must finish before it can change the cell.
      const accepted = options.convertCellImageToFloating({
        sheetId: target.sheetId,
        address: target.address,
        imageId: lease.idFactory("image"),
        size,
      });
      if (accepted !== true) throw new Error("Picture conversion was refused.");
      if (lease.isOwnerCurrent(target)) lease.feedback.value = "image.convertedToFloating";
    } catch (error) {
      if (lease.isOwnerCurrent(target)) {
        lease.feedback.value =
          error instanceof ImagePlacementError ? "image.placementFailed" : "image.convertFailed";
      }
    } finally {
      lease.busy.value = false;
    }
  }

  return {
    pasteFloatingImage,
    pasteFloatingImages,
    convertCellImageToFloating,
  };
}
