import { canEditPictureSelection } from "@sheetcraft/core/picture-protection";
import type { PictureGroupPath } from "@sheetcraft/core/picture-group";
import { areFloatingImageCollectionsEqual } from "@sheetcraft/core/workbook";
import { createSetSheetFloatingImagesCommand } from "@sheetcraft/core/commands";
import { nextTick } from "vue";
import { prepareImageAsset } from "../../../shared/image-assets/prepareImageAsset";
import {
  capturePictureSourceReplacement,
  isPictureSourceReplacementCurrent,
  planPictureSourceReplacement,
  type PictureSourceReplacementSnapshot,
} from "../picture-source-replacement";
import {
  assetFailureFeedback,
  type ImageTarget,
  type PictureInsertionLease,
  type SheetImageActionsOptions,
} from "./usePictureInsertionLease";

/** Handles replacing the backing asset of an existing standalone or grouped picture. */
export function usePictureSourceReplace(
  options: SheetImageActionsOptions,
  lease: PictureInsertionLease,
) {
  function selectionMatches(path: PictureGroupPath): boolean {
    const ids = options.getSelectedIds?.();
    if (ids && (ids.length !== 1 || ids[0] !== path[0])) return false;
    if (options.getSelectedPath) {
      const selected = options.getSelectedPath();
      if (path.length === 1) {
        return selected == null || (selected.length === 1 && selected[0] === path[0]);
      }
      return (
        !!selected &&
        selected.length === path.length &&
        selected.every((id, index) => id === path[index])
      );
    }
    return true;
  }

  function replacementSource(imageId: string, path?: PictureGroupPath | null) {
    const snapshot = capturePictureSourceReplacement(
      options.getSheet().floatingImages,
      imageId,
      path === undefined ? options.getSelectedPath?.() : path,
      options.getFrameContext?.(),
    );
    if (
      !selectionMatches(snapshot.source.path) ||
      (snapshot.source.kind !== "legacy" && !options.execute)
    ) {
      throw new Error("Picture replacement requires its exact supported selection.");
    }
    return snapshot;
  }

  function canReplace(imageId: string, path?: PictureGroupPath | null): boolean {
    if (lease.isDisposed() || lease.busy.value) return false;
    try {
      const replacement = replacementSource(imageId, path);
      return canEditPictureSelection(options.getSheet(), [replacement.source.rootId]);
    } catch {
      return false;
    }
  }

  function replacementCurrent(
    target: ImageTarget,
    snapshot: PictureSourceReplacementSnapshot,
  ): boolean {
    return (
      target.replacementRootId === snapshot.source.rootId &&
      lease.isCurrent(target) &&
      selectionMatches(snapshot.source.path) &&
      isPictureSourceReplacementCurrent(
        snapshot,
        target.sheet.floatingImages,
        options.getFrameContext?.(),
      )
    );
  }

  async function requestReplace(imageId: string, path?: PictureGroupPath | null): Promise<void> {
    if (lease.busy.value || lease.isDisposed()) return;
    const sourceSheet = options.getSheet();
    const sourceWorkbook = options.getWorkbook();
    const sourceGeneration = options.getGeneration?.() ?? 0;
    let replacement: PictureSourceReplacementSnapshot;
    try {
      replacement = replacementSource(imageId, path);
    } catch {
      lease.feedback.value = "picture.operationFailed";
      return;
    }
    lease.cancelPending();
    const target = lease.captureTarget(options.getAddress(), "floating", replacement.source.rootId);
    if (!target) return;
    // Flushing an editor may itself change the requested source. Never recapture a
    // different source under the already-approved picker request.
    if (
      target.sheet !== sourceSheet ||
      target.workbook !== sourceWorkbook ||
      target.generation !== sourceGeneration ||
      !replacementCurrent(target, replacement)
    ) {
      return;
    }
    lease.pickerKey.value += 1;
    const key = lease.pickerKey.value;
    lease.setPending({ mode: "floating", target, replacement, pickerKey: key });
    await nextTick();
    const active = lease.getPending();
    if (
      !replacementCurrent(target, replacement) ||
      active?.target !== target ||
      active.pickerKey !== key
    ) {
      return;
    }
    lease.openPicker(target, false);
  }

  async function replaceFile(
    file: File,
    target: ImageTarget,
    replacement: PictureSourceReplacementSnapshot,
  ): Promise<boolean> {
    const valid = () => replacementCurrent(target, replacement);
    if (lease.busy.value || !valid()) return false;
    lease.busy.value = true;
    lease.feedback.value = undefined;
    try {
      const asset = await prepareImageAsset(file);
      if (!valid()) return false;
      // Preflight the replacement geometry before creating a stored resource.
      planPictureSourceReplacement(
        replacement,
        target.sheet.floatingImages,
        options.getFrameContext?.(),
        asset,
      );
      await options.assetStore.put(asset);
      if (!valid()) return false;
      const next = planPictureSourceReplacement(
        replacement,
        target.sheet.floatingImages,
        options.getFrameContext?.(),
        asset,
      );
      if (areFloatingImageCollectionsEqual(target.sheet.floatingImages, next)) {
        lease.feedback.value = "image.unchanged";
        return true;
      }
      const accepted =
        replacement.source.kind === "legacy"
          ? await options.setFloatingImage(
              next.find((entry) => entry.id === replacement.source.rootId)!,
              target.sheetId,
            )
          : await options.execute!(createSetSheetFloatingImagesCommand(target.sheetId, next));
      if (accepted !== true) throw new Error("Picture replacement was refused.");
      if (lease.isOwnerCurrent(target)) lease.feedback.value = "image.inserted";
      return true;
    } catch (error) {
      if (lease.isOwnerCurrent(target)) lease.feedback.value = assetFailureFeedback(error);
      return false;
    } finally {
      lease.busy.value = false;
    }
  }

  return {
    replacementSource,
    canReplace,
    replacementCurrent,
    requestReplace,
    replaceFile,
  };
}
