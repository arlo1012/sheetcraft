import { normalizePictureEffectEdit, type PictureEffectEdit } from "./picture-effect-edit";
import { editPictureDetailedCategory } from "./picture-detailed-style-edit";
import { planPictureBatchSize } from "./picture-batch-size";
import { planPictureOriginalReset } from "./picture-original-reset";
import {
  canEditPictureRoot,
  canEditPictureSelection,
  canEditPictureForest,
} from "@sheetcraft/core/picture-protection";
import { patchPictureAppearance, resetPictureAppearance } from "./picture-appearance-edit";
import {
  arePictureObjectsEqual,
  isFramedPictureObject,
  normalizePictureObjectCollection,
} from "@sheetcraft/core/picture-object";
import { pictureFrameFromLegacy, resolvePictureFrame } from "@sheetcraft/core/picture-frame";
import { resolvePictureGroup } from "@sheetcraft/core/picture-group-layout";
import {
  traversePictureGroup,
  normalizePictureGroup,
  findPictureGroupNode,
  isGroupedPicture,
  type PictureGroupPath,
} from "@sheetcraft/core/picture-group";
import { groupPictureRoots, ungroupPictureRoot } from "@sheetcraft/core/picture-group-planning";
import type { PictureFrameLayoutContext } from "@sheetcraft/sheet-engine/picture-frame-layout";
import {
  resizePictureTo,
  pictureToolGeometryIdentity,
  type PictureSizeEdit,
} from "./picture-tool-geometry";
import { requireLegacyPictures, requireStandalonePictures } from "./picture-document-support";
import { ref, type Ref } from "vue";
import {
  createSetSheetFloatingImagesCommand,
  type WorkbookCommand,
} from "@sheetcraft/core/commands";
import { isPictureGroup } from "@sheetcraft/core/picture-group";
import { planDeletePictureGroupNodes } from "@sheetcraft/core/picture-group-delete";
import {
  normalizeImageTransform,
  areFloatingImageCollectionsEqual,
  type ImageAppearance,
  type FloatingImage,
  type Sheet,
} from "@sheetcraft/core/workbook";
import { createBrowserIdFactory } from "../../shared/runtime/browser-id-factory";
import type { MessageKey } from "../../shared/i18n";
export type PictureLayerAction = "front" | "forward" | "backward" | "back";
export type PictureAlignment =
  | "left"
  | "center"
  | "right"
  | "top"
  | "middle"
  | "both"
  | "bottom"
  | "horizontal"
  | "vertical"
  | "equal-height"
  | "equal-width"
  | "equal-size"
  | "grid";
export type PictureAlignmentReference = "selection" | "last-selected";

export function usePictureTools(options: {
  getSheet: () => Sheet;
  selectedIds: Ref<string[]>;
  isBusy: () => boolean;
  execute: (command: WorkbookCommand) => unknown;
  getFrameContext?: () => PictureFrameLayoutContext | undefined;
  getSelectedPath?: () => PictureGroupPath | null;
}) {
  const paneVisible = ref(false);
  const sizeFeedback = ref<MessageKey>();
  const operationFeedback = ref<MessageKey>();
  const idFactory = createBrowserIdFactory();
  type EditLease = {
    sheet: Sheet;
    sheetId: string;
    forest: FloatingImage[];
    selectedIds: string[];
    selectedPath: PictureGroupPath | null;
    geometryIdentity: readonly unknown[];
    context: PictureFrameLayoutContext | undefined;
    metrics: PictureFrameLayoutContext["metrics"] | undefined;
    layout: PictureFrameLayoutContext["layout"] | undefined;
  };
  function capture(): EditLease {
    const sheet = options.getSheet();
    const sheetId = sheet.id;
    const selectedIds = [...options.selectedIds.value];
    const path = options.getSelectedPath?.();
    const selectedPath = path ? [...path] : null;
    const forest = normalizePictureObjectCollection(sheet.floatingImages);
    const context = options.getFrameContext?.();
    return {
      sheet,
      sheetId,
      forest,
      selectedIds,
      selectedPath,
      geometryIdentity: pictureToolGeometryIdentity(context),
      context,
      metrics: context?.metrics,
      layout: context?.layout,
    };
  }
  function isCurrent(lease: EditLease): boolean {
    const context = options.getFrameContext?.();
    const sheet = options.getSheet();
    const selectedIds = options.selectedIds.value;
    return (
      sheet === lease.sheet &&
      sheet.id === lease.sheetId &&
      context === lease.context &&
      context?.metrics === lease.metrics &&
      context?.layout === lease.layout &&
      pictureToolGeometryIdentity(context).every(
        (value, index) => value === lease.geometryIdentity[index],
      ) &&
      selectedIds.length === lease.selectedIds.length &&
      selectedIds.every((id, index) => id === lease.selectedIds[index]) &&
      JSON.stringify(options.getSelectedPath?.() ?? null) === JSON.stringify(lease.selectedPath) &&
      areFloatingImageCollectionsEqual(sheet.floatingImages, lease.forest) &&
      !options.isBusy()
    );
  }
  function validateForest(images: readonly FloatingImage[], lease: EditLease): void {
    for (const image of images) {
      if (!lease.metrics) {
        if (isPictureGroup(image) || isFramedPictureObject(image))
          throw new Error("Current worksheet frame geometry is required.");
        continue;
      }
      if (isPictureGroup(image)) resolvePictureGroup(image, lease.metrics);
      else
        resolvePictureFrame(
          isFramedPictureObject(image) ? image.frame : pictureFrameFromLegacy(image, lease.metrics),
          lease.metrics,
        );
    }
  }
  /** One detached complete-forest plan; no selection or draft changes before acceptance. */
  function replace(images: readonly FloatingImage[], lease: EditLease): boolean {
    if (!isCurrent(lease) || !canEditPictureForest(lease.sheet, images)) return false;
    validateForest(lease.forest, lease);
    const command = createSetSheetFloatingImagesCommand(lease.sheetId, images);
    validateForest(command.images, lease);
    if (!isCurrent(lease) || !canEditPictureForest(lease.sheet, command.images)) return false;
    if (areFloatingImageCollectionsEqual(lease.forest, command.images)) return true;
    return options.execute(command) !== false;
  }
  function updateChanges(images: readonly FloatingImage[], lease: EditLease): boolean {
    const changes = new Map(images.map((image) => [image.id, image]));
    return replace(
      lease.forest.map((image) => changes.get(image.id) ?? image),
      lease,
    );
  }
  function updateMany(images: readonly FloatingImage[]): boolean {
    try {
      return updateChanges(images, capture());
    } catch {
      return false;
    }
  }
  function replaceAll(images: readonly FloatingImage[]): boolean {
    try {
      return replace(images, capture());
    } catch {
      return false;
    }
  }
  function currentSingle(source: FloatingImage): FloatingImage | undefined {
    const ids = options.selectedIds.value;
    if (ids.length !== 1 || ids[0] !== source.id) return undefined;
    const target = options.getSheet().floatingImages.find((image) => image.id === source.id);
    return target && arePictureObjectsEqual(source, target) ? target : undefined;
  }
  function resizeOne(source: FloatingImage, edit: PictureSizeEdit): boolean {
    sizeFeedback.value = undefined;
    operationFeedback.value = undefined;
    const target = currentSingle(source);
    if (!target || options.isBusy() || !canEditPictureRoot(options.getSheet(), target)) {
      sizeFeedback.value = "picture.operationFailed";
      return false;
    }
    let next: FloatingImage | null;
    let lease: EditLease;
    try {
      lease = capture();
      next = resizePictureTo(target, edit, lease.context);
    } catch (error) {
      sizeFeedback.value =
        error instanceof RangeError ? "picture.invalidSize" : "picture.operationFailed";
      return false;
    }
    try {
      if (next && updateChanges([next], lease)) return true;
    } catch {
      // A rejected or throwing command leaves the caller's source draft intact.
    }
    sizeFeedback.value = "picture.operationFailed";
    return false;
  }
  function setAspectRatio(source: FloatingImage, locked: boolean): boolean {
    operationFeedback.value = undefined;
    sizeFeedback.value = undefined;
    const target = currentSingle(source);
    if (
      !target ||
      typeof locked !== "boolean" ||
      !updateMany([{ ...target, lockAspectRatio: locked }])
    ) {
      operationFeedback.value = "picture.operationFailed";
      return false;
    }
    return true;
  }
  function deletedSelection(lease: EditLease, next: readonly FloatingImage[]): string[] {
    const rootIds = new Set(next.map((image) => image.id));
    const selected = new Set(lease.selectedIds);
    // Dissolving a selected owner selects its actual promoted survivor.
    for (const root of lease.forest) {
      if (!selected.has(root.id) || rootIds.has(root.id) || !isPictureGroup(root)) continue;
      for (const { node } of traversePictureGroup(root))
        if (rootIds.has(node.id)) selected.add(node.id);
    }
    return next.filter((root) => selected.has(root.id)).map((root) => root.id);
  }
  function remove(ids = options.selectedIds.value): boolean {
    operationFeedback.value = undefined;
    try {
      const lease = capture();
      if (!Array.isArray(ids) || (lease.metrics && ids.length > lease.forest.length))
        throw new Error("Deletion target budget exceeded.");
      const targets = [...ids];
      if (lease.metrics && new Set(targets).size !== targets.length)
        throw new Error("Duplicate deletion targets.");
      const next = lease.metrics
        ? planDeletePictureGroupNodes(
            lease.forest,
            targets.map((id) => [id]),
            lease.metrics,
          )
        : lease.forest.filter((image) => !targets.includes(image.id));
      if (replace(next, lease)) {
        options.selectedIds.value = deletedSelection(lease, next);
        return true;
      }
    } catch {
      // Missing/reparented targets and invalid hidden geometry reject the full plan.
    }
    operationFeedback.value = "picture.operationFailed";
    return false;
  }
  function deletePaths(paths: readonly PictureGroupPath[]): boolean {
    operationFeedback.value = undefined;
    try {
      const lease = capture();
      if (!lease.metrics) throw new Error("Owned deletion requires current frame geometry.");
      const next = planDeletePictureGroupNodes(lease.forest, paths, lease.metrics);
      if (replace(next, lease)) {
        options.selectedIds.value = deletedSelection(lease, next);
        return true;
      }
    } catch {
      // The planner validates the exact root/owner path before singleton dissolution.
    }
    operationFeedback.value = "picture.operationFailed";
    return false;
  }
  function deletePath(path: PictureGroupPath): boolean {
    return deletePaths([path]);
  }
  function clearFlatGroups(lease: EditLease, ids: ReadonlySet<string>): FloatingImage[] {
    const selected = requireStandalonePictures(lease.forest.filter((root) => ids.has(root.id)));
    const groups = new Set(selected.map((image) => image.groupId).filter(Boolean));
    return lease.forest.map((image) =>
      !isPictureGroup(image) && (ids.has(image.id) || (image.groupId && groups.has(image.groupId)))
        ? { ...image, groupId: undefined }
        : image,
    );
  }
  function group(ungroup = false, targetIds = options.selectedIds.value): boolean {
    operationFeedback.value = undefined;
    try {
      const lease = capture();
      if (!Array.isArray(targetIds) || targetIds.length > lease.forest.length)
        throw new Error("Grouping target budget exceeded.");
      const targets = [...targetIds];
      const ids = new Set(targets);
      if (
        ids.size !== targets.length ||
        targets.some((id) => !lease.forest.some((image) => image.id === id)) ||
        (!ungroup && ids.size < 2)
      )
        throw new Error("Grouping requires exact current root IDs.");
      if (lease.metrics) {
        let next: FloatingImage[];
        let selectedIds: string[];
        if (ungroup) {
          const selected = lease.forest.filter((root) => ids.has(root.id));
          if (!selected.length) throw new Error("Ungrouping requires current roots.");
          if (selected.every((root) => !isPictureGroup(root))) {
            // Existing flat membership remains a distinct standalone metadata operation.
            if (replace(clearFlatGroups(lease, ids), lease)) return true;
            throw new Error("Flat ungroup command was refused.");
          }
          if (selected.some((root) => !isPictureGroup(root)))
            throw new Error("Cannot mix owned and flat ungroup targets.");
          next = lease.forest;
          selectedIds = [];
          for (const root of selected) {
            if (!isPictureGroup(root)) continue;
            selectedIds.push(...root.members.map((member) => member.id));
            next = ungroupPictureRoot(next, root.id, lease.metrics);
          }
        } else {
          const id = idFactory("picture-group");
          next = groupPictureRoots(lease.forest, targets, { id, altText: "" }, lease.metrics);
          selectedIds = [id];
        }
        if (replace(next, lease)) {
          options.selectedIds.value = selectedIds;
          return true;
        }
      } else {
        if (options.getFrameContext)
          throw new Error("Current worksheet group geometry is required.");
        // Compatibility for callers that explicitly omit the prepared frame context.
        // This path never turns flat groupId membership into an owned container.
        const selected = requireLegacyPictures(lease.forest.filter((image) => ids.has(image.id)));
        const groups = new Set(selected.map((image) => image.groupId).filter(Boolean));
        const groupId = ungroup ? undefined : idFactory("picture-group");
        const next = requireLegacyPictures(lease.forest).map((image) =>
          ids.has(image.id) || (image.groupId && groups.has(image.groupId))
            ? { ...image, groupId }
            : image,
        );
        if (replace(next, lease)) return true;
      }
    } catch {
      // Geometry, stale context and command rejection all retain the exact selection.
    }
    operationFeedback.value = "picture.operationFailed";
    return false;
  }
  function layer(action: PictureLayerAction): void {
    try {
      const lease = capture();
      const images = [...lease.forest];
      if (images.length < 2) return;
      const selected = new Set(lease.selectedIds);
      if (action === "front")
        replace(
          [
            ...images.filter((image) => !selected.has(image.id)),
            ...images.filter((image) => selected.has(image.id)),
          ],
          lease,
        );
      else if (action === "back")
        replace(
          [
            ...images.filter((image) => selected.has(image.id)),
            ...images.filter((image) => !selected.has(image.id)),
          ],
          lease,
        );
      else {
        const start = action === "forward" ? images.length - 2 : 1;
        const end = action === "forward" ? -1 : images.length;
        const step = action === "forward" ? -1 : 1;
        for (let index = start; index !== end; index += step) {
          const neighbor = index - step;
          if (selected.has(images[index]!.id) && !selected.has(images[neighbor]!.id))
            [images[index], images[neighbor]] = [images[neighbor]!, images[index]!];
        }
        replace(images, lease);
      }
    } catch {
      operationFeedback.value = "picture.operationFailed";
    }
  }
  function resizeMany(value: {
    width: number;
    height: number;
    locked: boolean;
    all: boolean;
  }): boolean {
    sizeFeedback.value = undefined;
    if (options.isBusy()) {
      sizeFeedback.value = "picture.operationFailed";
      return false;
    }
    let lease: EditLease;
    let images: FloatingImage[];
    try {
      lease = capture();
      const ids = value.all ? lease.forest.map((root) => root.id) : lease.selectedIds;
      if (!canEditPictureSelection(lease.sheet, ids))
        throw new Error("Protected picture selection.");
      images = planPictureBatchSize(
        lease.forest,
        lease.selectedIds,
        lease.selectedPath,
        value,
        lease.context,
      );
    } catch (error) {
      sizeFeedback.value =
        error instanceof RangeError ? "picture.invalidSize" : "picture.operationFailed";
      return false;
    }
    if (!replace(images, lease)) {
      sizeFeedback.value = "picture.operationFailed";
      return false;
    }
    return true;
  }
  /** Apply exactly one typed category per real target, in one atomic history command. */
  function applyEffect(edit: PictureEffectEdit): boolean {
    operationFeedback.value = undefined;
    sizeFeedback.value = undefined;
    try {
      // Capture before reading the intent; reentrant selection changes cannot retarget it.
      const lease = capture();
      const choice = normalizePictureEffectEdit(edit);
      const ids = lease.selectedIds;
      if (
        !ids.length ||
        new Set(ids).size !== ids.length ||
        !canEditPictureSelection(lease.sheet, ids)
      )
        throw new Error("Invalid or protected picture effect selection.");
      const path = lease.selectedPath;
      if (path && (ids.length !== 1 || path[0] !== ids[0]))
        throw new Error("The picture effect owner changed.");
      let next: FloatingImage[];
      if (path && path.length > 1) {
        const root = lease.forest.find((image) => image.id === path[0]);
        if (!root || !isPictureGroup(root)) throw new Error("Missing effect owner.");
        const copy = normalizePictureGroup(root);
        const target = findPictureGroupNode(copy, path)?.node;
        if (!target || !isGroupedPicture(target))
          throw new Error("A picture effect requires a real source-bearing leaf.");
        const normalized = normalizeImageTransform({
          annotations: target.transform?.annotations,
          appearance: editPictureDetailedCategory(target.transform?.appearance, choice),
        });
        target.transform = normalized
          ? { annotations: normalized.annotations, appearance: normalized.appearance }
          : undefined;
        next = lease.forest.map((image) => (image.id === root.id ? copy : image));
      } else {
        const targets = lease.forest.filter((image) => ids.includes(image.id));
        if (targets.length !== ids.length || targets.some(isPictureGroup))
          throw new Error("A picture effect requires standalone pictures.");
        const changes = new Map<string, FloatingImage>(
          requireStandalonePictures(targets).map((image): [string, FloatingImage] => {
            const normalized = normalizeImageTransform({
              ...image.transform,
              appearance: editPictureDetailedCategory(image.transform?.appearance, choice),
            });
            if (isFramedPictureObject(image))
              return [
                image.id,
                {
                  ...image,
                  transform: normalized
                    ? { annotations: normalized.annotations, appearance: normalized.appearance }
                    : undefined,
                },
              ];
            return [image.id, { ...image, transform: normalized }];
          }),
        );
        next = lease.forest.map((image) => changes.get(image.id) ?? image);
      }
      const accepted = replace(next, lease);
      if (!accepted) operationFeedback.value = "picture.operationFailed";
      return accepted;
    } catch {
      operationFeedback.value = "picture.operationFailed";
      return false;
    }
  }
  function applyAppearance(patch: Partial<ImageAppearance> | undefined): boolean {
    operationFeedback.value = undefined;
    sizeFeedback.value = undefined;
    const path = options.getSelectedPath?.();
    if (path && path.length > 1) {
      try {
        const lease = capture();
        if (
          lease.selectedIds.length !== 1 ||
          path[0] !== lease.selectedIds[0] ||
          patch?.reflection === true
        )
          throw new Error("Invalid owned appearance target.");
        const root = lease.forest.find((image) => image.id === path[0]);
        if (!root || !isPictureGroup(root)) throw new Error("Missing appearance owner.");
        const copy = normalizePictureGroup(root),
          target = findPictureGroupNode(copy, path)?.node;
        if (!target || !isGroupedPicture(target))
          throw new Error("Appearance requires a real leaf.");
        const normalized = normalizeImageTransform({
          annotations: target.transform?.annotations,
          appearance: patch
            ? patchPictureAppearance(target.transform?.appearance, patch)
            : resetPictureAppearance(),
        });
        target.transform = normalized
          ? { annotations: normalized.annotations, appearance: normalized.appearance }
          : undefined;
        if (!patch) delete target.frame.cropShape;
        const accepted = replace(
          lease.forest.map((image) => (image.id === root.id ? copy : image)),
          lease,
        );
        if (!accepted) operationFeedback.value = "picture.operationFailed";
        return accepted;
      } catch {
        operationFeedback.value = "picture.operationFailed";
        return false;
      }
    }
    const ids = options.selectedIds.value;
    const targets = options.getSheet().floatingImages.filter((image) => ids.includes(image.id));
    if (
      !ids.length ||
      new Set(ids).size !== ids.length ||
      targets.length !== ids.length ||
      targets.some(isPictureGroup) ||
      (patch?.reflection === true && targets.some(isFramedPictureObject))
    ) {
      operationFeedback.value = "picture.operationFailed";
      return false;
    }
    try {
      const accepted = updateMany(
        requireStandalonePictures(targets).map((image): FloatingImage => {
          const appearance = normalizeImageTransform({
            appearance: patch
              ? patchPictureAppearance(image.transform?.appearance, patch)
              : resetPictureAppearance(),
          })?.appearance;
          if (isFramedPictureObject(image))
            return {
              ...image,
              ...(!patch ? { frame: { ...image.frame, cropShape: undefined } } : {}),
              transform: { annotations: image.transform?.annotations, appearance },
            };
          return {
            ...image,
            transform: normalizeImageTransform({ ...image.transform, appearance }),
          };
        }),
      );
      if (!accepted) operationFeedback.value = "picture.operationFailed";
      return accepted;
    } catch {
      operationFeedback.value = "picture.operationFailed";
      return false;
    }
  }
  function updateMetadata(
    source: FloatingImage,
    patch: (current: FloatingImage) => FloatingImage,
  ): boolean {
    try {
      const lease = capture();
      const target = lease.forest.find((image) => image.id === source.id);
      if (!target || !arePictureObjectsEqual(source, target)) return false;
      return updateChanges([patch(target)], lease);
    } catch {
      return false;
    }
  }
  function toggleVisibility(image: FloatingImage): boolean {
    return updateMetadata(image, (current) => ({ ...current, hidden: !current.hidden }));
  }
  function rename(image: FloatingImage, name: string): boolean {
    return updateMetadata(image, (current) => ({ ...current, altText: name }));
  }
  function clearFeedback(): void {
    sizeFeedback.value = undefined;
    operationFeedback.value = undefined;
  }
  function restoreOriginal(
    path: PictureGroupPath,
    original: { assetId: string; width: number; height: number },
  ): boolean {
    operationFeedback.value = undefined;
    try {
      const lease = capture();
      if (
        !lease.context ||
        lease.selectedIds.length !== 1 ||
        path[0] !== lease.selectedIds[0] ||
        (path.length === 1
          ? !!lease.selectedPath && lease.selectedPath.length > 1
          : JSON.stringify(path) !== JSON.stringify(lease.selectedPath))
      )
        throw new Error("The original reset target changed.");
      const accepted = replace(
        planPictureOriginalReset(lease.forest, path, original, lease.context),
        lease,
      );
      if (!accepted) operationFeedback.value = "picture.operationFailed";
      return accepted;
    } catch {
      operationFeedback.value = "picture.operationFailed";
      return false;
    }
  }
  return {
    clearFeedback,
    applyAppearance,
    applyEffect,
    paneVisible,
    updateMany,
    replaceAll,
    remove,
    deletePath,
    deletePaths,
    group,
    layer,
    toggleVisibility,
    rename,
    resizeMany,
    resizeOne,
    setAspectRatio,
    restoreOriginal,
    sizeFeedback,
    operationFeedback,
  };
}
