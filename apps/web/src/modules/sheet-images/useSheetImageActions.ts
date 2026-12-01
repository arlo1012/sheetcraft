import type { PictureGroupPath } from "@sheetcraft/core/picture-group";
import type { CellAddress } from "@sheetcraft/core/workbook";
import { nextTick, readonly } from "vue";
import type { MessageKey } from "../../shared/i18n";
import { prepareImageAsset } from "../../shared/image-assets/prepareImageAsset";
import type { PictureSourceReplacementSnapshot } from "./picture-source-replacement";
import {
  assetFailureFeedback,
  initialFloatingSize,
  usePictureInsertionLease,
  type ImageInsertMode,
  type ImageTarget,
  type SheetImageActionsOptions,
} from "./composables/usePictureInsertionLease";
import { usePictureBatchInsert } from "./composables/usePictureBatchInsert";
import { usePictureSourceReplace } from "./composables/usePictureSourceReplace";
import { usePictureClipboardActions } from "./composables/usePictureClipboardActions";

export type { ImageInsertMode };

export function useSheetImageActions(options: SheetImageActionsOptions) {
  const lease = usePictureInsertionLease(options);
  const replace = usePictureSourceReplace(options, lease);
  const clipboard = usePictureClipboardActions(options, lease);

  async function requestInsert(mode: ImageInsertMode): Promise<void> {
    if (lease.busy.value || lease.isDisposed()) return;
    lease.cancelPending();
    const target = lease.captureTarget(options.getAddress(), mode);
    if (!target) return;
    lease.pickerKey.value += 1;
    lease.setPending({ mode, target, pickerKey: lease.pickerKey.value });
    await nextTick();
    if (!lease.isCurrent(target, mode) || lease.getPending()?.target !== target) return;
    lease.openPicker(target, true);
  }

  async function insertFile(
    file: File,
    mode: ImageInsertMode = "floating",
    target?: ImageTarget,
    replaceId?: string,
    replaceAssetId?: string,
    replacePath?: PictureGroupPath | null,
  ): Promise<boolean> {
    if (replaceId) {
      if (lease.busy.value || lease.isDisposed()) return false;
      const sourceSheet = options.getSheet();
      const sourceWorkbook = options.getWorkbook();
      const sourceGeneration = options.getGeneration?.() ?? 0;
      let replacement: PictureSourceReplacementSnapshot;
      try {
        replacement = replace.replacementSource(replaceId, replacePath);
      } catch {
        lease.feedback.value = "picture.operationFailed";
        return false;
      }
      if (replaceAssetId !== undefined && replaceAssetId !== replacement.source.assetId) {
        return false;
      }
      target ??= lease.captureTarget(options.getAddress(), "floating", replacement.source.rootId);
      if (
        !target ||
        target.sheet !== sourceSheet ||
        target.workbook !== sourceWorkbook ||
        target.generation !== sourceGeneration
      ) {
        return false;
      }
      return replace.replaceFile(file, target, replacement);
    }

    target ??= lease.captureTarget(options.getAddress(), mode);
    if (!target || target.replacementRootId || !lease.isCurrent(target, mode) || lease.busy.value) {
      return false;
    }
    const owner = target;
    const valid = () => lease.insertionOwnerValid(owner, mode);
    if (!valid()) return false;
    lease.insertionConfirmation.value = null;
    const cellLease = mode === "cell" ? owner.initialCellLease! : undefined;
    const fileName = file.name || "";
    lease.busy.value = true;
    lease.feedback.value = undefined;
    try {
      const asset = await prepareImageAsset(file);
      if (!valid()) return false;
      const size = mode === "floating" ? initialFloatingSize(asset.width, asset.height) : undefined;
      await options.assetStore.put(asset);
      if (!valid()) return false;
      const altText = fileName;
      if (mode === "cell") {
        return await lease.commitCellImages(target, cellLease!, [{ assetId: asset.id, altText }]);
      }
      const accepted = await options.setFloatingImage(
        {
          id: lease.idFactory("image"),
          assetId: asset.id,
          altText,
          anchor: target.address,
          offsetX: 0,
          offsetY: 0,
          ...size!,
        },
        target.sheetId,
      );
      if (accepted !== true) throw new Error("Picture insertion was refused.");
      if (lease.isOwnerCurrent(target)) lease.feedback.value = "image.inserted";
      return true;
    } catch (error) {
      if (lease.isOwnerCurrent(target)) lease.feedback.value = assetFailureFeedback(error);
      return false;
    } finally {
      lease.busy.value = false;
    }
  }

  const batch = usePictureBatchInsert(options, lease, insertFile);

  function onFileChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (!input || input !== lease.fileInput.value || lease.isDisposed()) return;
    const files = Array.from(input.files ?? []);
    const file = files[0];
    const request = lease.getPending();
    if (!request || request.input !== input || request.pickerKey !== lease.pickerKey.value) return;
    if (
      !lease.isCurrent(request.target, request.mode) ||
      (request.replacement && !replace.replacementCurrent(request.target, request.replacement))
    ) {
      // This input owns only this request. A stale input was already rejected
      // above, and cannot cancel or consume a later picker operation.
      input.value = "";
      if (request.mode === "cell" && lease.isOwnerCurrent(request.target)) {
        lease.feedback.value = "image.insertTargetsChanged";
      }
      lease.cancelPending();
      return;
    }
    lease.setPending(undefined);
    input.value = "";
    if (file && request) {
      if (request.replacement) void replace.replaceFile(file, request.target, request.replacement);
      else if (files.length > 100) {
        lease.feedback.value = undefined;
        lease.feedback.value = "picture.tooMany";
      } else if (files.length > 1) {
        lease.batchInsertion.value = { files, mode: request.mode, target: request.target };
      } else {
        void batch.insertFiles(files, request.mode, request.target);
      }
    }
  }

  return {
    cancelPending: lease.cancelPending,
    dispose: lease.dispose,
    busy: readonly(lease.busy),
    insertionConfirmation: lease.insertionConfirmation,
    batchInsertion: lease.batchInsertion,
    batchError: readonly(lease.batchError),
    confirmBatchInsertion: batch.confirmBatchInsertion,
    feedback: readonly(lease.feedback),
    reportFeedback: (message: MessageKey) => {
      lease.feedback.value = message;
    },
    fileInput: lease.fileInput,
    pickerKey: readonly(lease.pickerKey),
    onFileCancel: lease.onFileCancel,
    canReplace: replace.canReplace,
    requestInsert,
    requestReplace: replace.requestReplace,
    insertFile,
    insertFiles: batch.insertFiles,
    pasteImageFile: (file: File, mode: ImageInsertMode, address?: CellAddress) =>
      insertFile(file, mode, lease.captureTarget(address, mode)),
    onFileChange,
    pasteFloatingImage: clipboard.pasteFloatingImage,
    pasteFloatingImages: clipboard.pasteFloatingImages,
    convertCellImageToFloating: clipboard.convertCellImageToFloating,
  };
}
