import { canEditPictureSelection } from "@sheetcraft/core/picture-protection";
import {
  areCellImagesEqual,
  cloneCellImage,
  type CellImage,
} from "@sheetcraft/core/cell-picture-frame";
import type { PictureGroupPath } from "@sheetcraft/core/picture-group";
import type { PictureFrameLayoutContext } from "@sheetcraft/sheet-engine/picture-frame-layout";
import { getCurrentScope, onScopeDispose, ref, shallowRef } from "vue";
import {
  MIN_FLOATING_IMAGE_SIZE,
  MAX_FLOATING_IMAGE_SIZE,
  getCellContent,
  type CellAddress,
  type CellRange,
  type FloatingImage,
  type Sheet,
  type Workbook,
} from "@sheetcraft/core/workbook";
import { createBatchSetCellContentsCommand, type WorkbookCommand } from "@sheetcraft/core/commands";
import { canUseSheetPermission, canEditRange } from "@sheetcraft/core/protection";
import {
  getMergedCellAnchor,
  expandSelectionToMergedCellRanges,
} from "@sheetcraft/core/merged-cells";
import { createBrowserIdFactory } from "../../../shared/runtime/browser-id-factory";
import type { MessageKey } from "../../../shared/i18n";
import type { ImageAssetStore } from "../../../shared/image-assets/imageAssetStore";
import { imageAssetFeedback } from "../../../shared/image-assets/imageAssetFeedback";
import type { PictureSourceReplacementSnapshot } from "../picture-source-replacement";
import {
  capturePictureCellInsertionTargets,
  isPictureCellInsertionTargetsCurrent,
  type PictureCellInsertionTargetLease,
} from "../picture-cell-insertion-targets";
import type { PictureCellOverwriteConfirmation } from "../picture-cell-overwrite-confirmation";

export type ImageInsertMode = "cell" | "floating";

export type ImageTarget = {
  workbook: Workbook;
  sheet: Sheet;
  sheetId: string;
  address: CellAddress;
  generation: number;
  operation: number;
  selectionRange: CellRange;
  cellRange?: CellRange;
  initialCellLease?: PictureCellInsertionTargetLease;
  replacementRootId?: string;
};

export type PendingImagePickerRequest = {
  mode: ImageInsertMode;
  target: ImageTarget;
  replacement?: PictureSourceReplacementSnapshot;
  input?: HTMLInputElement;
  pickerKey: number;
};

export interface SheetImageActionsOptions {
  assetStore: ImageAssetStore;
  execute?: (command: WorkbookCommand) => unknown;
  getWorkbook: () => Workbook;
  getSheet: () => Sheet;
  getGeneration?: () => number;
  getSelectedPath?: () => PictureGroupPath | null;
  getSelectedIds?: () => readonly string[];
  getFrameContext?: () => PictureFrameLayoutContext | undefined;
  getAddress: () => CellAddress;
  getRange?: () => CellRange;
  flushPendingEdits: () => boolean;
  setCellImage: (
    payload: CellImage & {
      sheetId: string;
      address: CellAddress;
    },
  ) => unknown;
  setFloatingImage: (image: FloatingImage, sheetId: string) => unknown;
  convertCellImageToFloating: (payload: {
    sheetId: string;
    address: CellAddress;
    imageId: string;
    size: { width: number; height: number };
  }) => boolean;
}

export class ImagePlacementError extends Error {}

export function initialFloatingSize(
  width: number,
  height: number,
): { width: number; height: number } {
  const scale = Math.max(
    MIN_FLOATING_IMAGE_SIZE / Math.min(width, height),
    Math.min(1, 400 / width, 300 / height),
  );
  const size = { width: width * scale, height: height * scale };
  if (
    !Number.isFinite(size.width) ||
    !Number.isFinite(size.height) ||
    size.width < MIN_FLOATING_IMAGE_SIZE ||
    size.height < MIN_FLOATING_IMAGE_SIZE ||
    size.width > MAX_FLOATING_IMAGE_SIZE ||
    size.height > MAX_FLOATING_IMAGE_SIZE
  ) {
    throw new ImagePlacementError("Picture aspect ratio cannot fit the floating frame limits.");
  }
  return size;
}

export function cellImageMatches(sheet: Sheet, address: CellAddress, image: CellImage): boolean {
  const content = getCellContent(sheet, address);
  return content?.kind === "image" && areCellImagesEqual(content.image, image);
}

export function assetFailureFeedback(error: unknown): MessageKey {
  if (error instanceof ImagePlacementError) return "image.placementFailed";
  return imageAssetFeedback(error) ?? "image.insertionFailed";
}

/** Shared target lease, cancellation generation, file picker state, and overwrite confirmation. */
export function usePictureInsertionLease(options: SheetImageActionsOptions) {
  const busy = ref(false);
  const insertionConfirmation = shallowRef<PictureCellOverwriteConfirmation | null>(null);
  const batchInsertion = shallowRef<{
    files: readonly File[];
    mode: ImageInsertMode;
    target: ImageTarget;
  } | null>(null);
  const feedback = ref<MessageKey>();
  const batchError = ref<MessageKey>();
  const fileInput = ref<HTMLInputElement | null>(null);
  const pickerKey = ref(0);
  const idFactory = createBrowserIdFactory();

  let confirmationKey = 0;
  let operation = 0;
  let disposed = false;
  let pending: PendingImagePickerRequest | undefined;

  function cancelPending(): void {
    operation += 1;
    pending = undefined;
    insertionConfirmation.value = null;
    batchInsertion.value = null;
    batchError.value = undefined;
  }

  function dispose(): void {
    disposed = true;
    cancelPending();
  }

  if (getCurrentScope()) onScopeDispose(dispose);

  function captureTarget(
    address = options.getAddress(),
    mode: ImageInsertMode = "floating",
    replacementRootId?: string,
  ): ImageTarget | undefined {
    if (disposed) return;
    const canPlace = (sheet: Sheet) =>
      mode === "floating"
        ? replacementRootId
          ? canEditPictureSelection(sheet, [replacementRootId])
          : canUseSheetPermission(sheet, "editObjects")
        : canEditRange(
            sheet,
            expandSelectionToMergedCellRanges({ start: address, end: address }, sheet.mergedCells),
          );
    if (!canPlace(options.getSheet())) return;
    if (!options.flushPendingEdits()) return;
    const sheet = options.getSheet();
    if (!canPlace(sheet)) return;
    let initialCellLease: PictureCellInsertionTargetLease | undefined;
    if (mode === "cell") {
      try {
        initialCellLease = capturePictureCellInsertionTargets(sheet, [address]);
      } catch {
        return;
      }
    }
    const selected = options.getRange?.() ?? { start: address, end: address };
    return {
      selectionRange: { start: { ...selected.start }, end: { ...selected.end } },
      workbook: options.getWorkbook(),
      sheet,
      sheetId: sheet.id,
      generation: options.getGeneration?.() ?? 0,
      operation,
      ...(mode === "cell"
        ? {
            initialCellLease,
            cellRange: expandSelectionToMergedCellRanges(
              { start: address, end: address },
              sheet.mergedCells,
            ),
          }
        : {}),
      ...(replacementRootId ? { replacementRootId } : {}),
      address: {
        ...(getMergedCellAnchor(sheet.mergedCells, address) ?? address),
      },
    };
  }

  function isOwnerCurrent(target: ImageTarget): boolean {
    const sheet = target.workbook.sheets.get(target.sheetId);
    return (
      options.getWorkbook() === target.workbook &&
      !disposed &&
      operation === target.operation &&
      (options.getGeneration?.() ?? 0) === target.generation &&
      options.getSheet() === target.sheet &&
      sheet === target.sheet
    );
  }

  function isCellTargetCurrent(target: ImageTarget): boolean {
    const range = expandSelectionToMergedCellRanges(
      { start: target.address, end: target.address },
      target.sheet.mergedCells,
    );
    const captured = target.cellRange;
    const anchor = getMergedCellAnchor(target.sheet.mergedCells, target.address) ?? target.address;
    return (
      !!captured &&
      anchor.row === target.address.row &&
      anchor.column === target.address.column &&
      range.start.row === captured.start.row &&
      range.start.column === captured.start.column &&
      range.end.row === captured.end.row &&
      range.end.column === captured.end.column &&
      canEditRange(target.sheet, range) &&
      !!target.initialCellLease &&
      isPictureCellInsertionTargetsCurrent(target.sheet, target.initialCellLease)
    );
  }

  function isCurrent(target: ImageTarget, mode: ImageInsertMode = "floating"): boolean {
    const sheet = target.sheet;
    return (
      isOwnerCurrent(target) &&
      (mode === "floating"
        ? target.replacementRootId
          ? canEditPictureSelection(sheet, [target.replacementRootId])
          : canUseSheetPermission(sheet, "editObjects")
        : isCellTargetCurrent(target))
    );
  }

  function insertionOwnerValid(target: ImageTarget, mode: ImageInsertMode): boolean {
    const valid = isCurrent(target, mode);
    if (!valid && mode === "cell" && isOwnerCurrent(target)) {
      feedback.value = "image.insertTargetsChanged";
    }
    return valid;
  }

  async function confirmImageInsertion(
    target: ImageTarget,
    leases: readonly PictureCellInsertionTargetLease[],
    valid: () => boolean,
    apply: () => Promise<boolean>,
  ): Promise<boolean> {
    const occupiedAddresses = leases.flatMap((lease) => [...lease.occupiedAddresses]);
    const ranges = leases.flatMap((lease) => [...lease.ranges]);
    if (!occupiedAddresses.length) {
      insertionConfirmation.value = null;
      return apply();
    }
    let committing = false;
    const current: PictureCellOverwriteConfirmation = {
      key: ++confirmationKey,
      address: { ...target.address },
      sheetName: target.sheet.name,
      insertionTargets: ranges.map((range) => ({
        start: { ...range.start },
        end: { ...range.end },
      })),
      occupiedTargetCount: occupiedAddresses.length,
      error: false,
      confirm: async () => {
        if (insertionConfirmation.value?.key !== current.key || committing || busy.value) {
          return false;
        }
        committing = true;
        busy.value = true;
        insertionConfirmation.value = { ...current, busy: true };
        try {
          const accepted = await apply();
          if (insertionConfirmation.value?.key === current.key) {
            insertionConfirmation.value = accepted
              ? null
              : { ...current, error: true, errorReason: valid() ? "command" : "targets" };
          }
          return accepted;
        } finally {
          committing = false;
          busy.value = false;
        }
      },
      cancel: () => {
        if (!committing && insertionConfirmation.value?.key === current.key) {
          insertionConfirmation.value = null;
        }
      },
    };
    insertionConfirmation.value = current;
    return false;
  }

  async function commitCellImages(
    target: ImageTarget,
    lease: PictureCellInsertionTargetLease,
    images: readonly CellImage[],
  ): Promise<boolean> {
    const valid = () =>
      insertionOwnerValid(target, "cell") &&
      isPictureCellInsertionTargetsCurrent(target.sheet, lease);
    if (!valid()) {
      if (isOwnerCurrent(target)) feedback.value = "image.insertTargetsChanged";
      return false;
    }
    if (
      images.every((image, index) => cellImageMatches(target.sheet, lease.addresses[index]!, image))
    ) {
      feedback.value = "image.unchanged";
      return true;
    }
    const captured = images.map(cloneCellImage);
    const apply = async (): Promise<boolean> => {
      if (!valid()) {
        if (isOwnerCurrent(target)) feedback.value = "image.insertTargetsChanged";
        return false;
      }
      let accepted: unknown;
      try {
        accepted =
          captured.length === 1
            ? await options.setCellImage({
                ...cloneCellImage(captured[0]!),
                sheetId: target.sheetId,
                address: { ...lease.addresses[0]! },
              })
            : await options.execute!(
                createBatchSetCellContentsCommand(
                  captured.map((image, index) => ({
                    sheetId: target.sheetId,
                    address: { ...lease.addresses[index]! },
                    content: { kind: "image", image: cloneCellImage(image) },
                  })),
                ),
              );
      } catch {
        accepted = false;
      }
      if (isOwnerCurrent(target)) {
        feedback.value = accepted === true ? "image.inserted" : "image.insertionFailed";
      }
      return accepted === true;
    };
    return confirmImageInsertion(target, [lease], valid, apply);
  }

  function openPicker(target: ImageTarget, multiple: boolean): void {
    try {
      if (!fileInput.value) throw new Error("Picture file picker unavailable.");
      if (pending?.target !== target || pending.pickerKey !== pickerKey.value) return;
      pending.input = fileInput.value;
      fileInput.value.multiple = multiple;
      fileInput.value.value = "";
      fileInput.value.click();
    } catch {
      if (isOwnerCurrent(target)) {
        cancelPending();
        feedback.value = "image.insertionFailed";
      }
    }
  }

  function onFileCancel(event: Event): void {
    if (
      event.target === fileInput.value &&
      pending?.input === event.target &&
      pending.pickerKey === pickerKey.value
    ) {
      cancelPending();
    }
  }

  return {
    busy,
    insertionConfirmation,
    batchInsertion,
    feedback,
    batchError,
    fileInput,
    pickerKey,
    idFactory,
    isDisposed: () => disposed,
    getPending: () => pending,
    setPending: (next: PendingImagePickerRequest | undefined) => {
      pending = next;
    },
    cancelPending,
    dispose,
    captureTarget,
    isOwnerCurrent,
    isCurrent,
    insertionOwnerValid,
    confirmImageInsertion,
    commitCellImages,
    openPicker,
    onFileCancel,
  };
}

export type PictureInsertionLease = ReturnType<typeof usePictureInsertionLease>;
