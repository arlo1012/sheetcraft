import type { PictureGroupPath } from "@sheetcraft/core/picture-group";
import { getCellContent, getDefaultRowHeight } from "@sheetcraft/core/workbook";
import { createInsertPictureBatchCommand } from "@sheetcraft/core/commands";
import { canUseSheetPermission } from "@sheetcraft/core/protection";
import { prepareImageAsset } from "../../../shared/image-assets/prepareImageAsset";
import {
  capturePictureCellInsertionTargets,
  isPictureCellInsertionTargetsCurrent,
  type PictureCellInsertionTargetLease,
} from "../picture-cell-insertion-targets";
import {
  getPictureBatchCellLayout,
  getPictureBatchCellFrames,
  getPictureBatchFloatingOffsets,
  type PictureBatchArrangement,
  type PictureBatchInsertion,
} from "../picture-batch-layout";
import { analyzePictureNameMatches } from "../picture-name-matching";
import {
  assetFailureFeedback,
  cellImageMatches,
  initialFloatingSize,
  type ImageInsertMode,
  type ImageTarget,
  type PictureInsertionLease,
  type SheetImageActionsOptions,
} from "./usePictureInsertionLease";

/** Handles multi-file picture batch placement (cascade, grid, name-matched) and confirmation. */
export function usePictureBatchInsert(
  options: SheetImageActionsOptions,
  lease: PictureInsertionLease,
  insertFile: (
    file: File,
    mode?: ImageInsertMode,
    target?: ImageTarget,
    replaceId?: string,
    replaceAssetId?: string,
    replacePath?: PictureGroupPath | null,
  ) => Promise<boolean>,
) {
  async function insertFiles(
    files: readonly File[],
    mode: ImageInsertMode,
    target = lease.captureTarget(options.getAddress(), mode),
    arrangement: PictureBatchArrangement = mode === "cell" ? "vertical" : "cascade",
    wrapAfter?: number,
    layoutOptions: Pick<PictureBatchInsertion, "namePlacement" | "rowHeight" | "nameMatch"> = {},
  ): Promise<void> {
    files = files.slice();
    if (
      files.length === 1 &&
      !layoutOptions.namePlacement &&
      !layoutOptions.nameMatch &&
      layoutOptions.rowHeight === undefined
    ) {
      await insertFile(files[0]!, mode, target);
      return;
    }
    if (
      !files.length ||
      !target ||
      target.replacementRootId ||
      lease.busy.value ||
      !options.execute ||
      !(layoutOptions.nameMatch ? lease.isOwnerCurrent(target) : lease.isCurrent(target, mode))
    ) {
      return;
    }
    lease.feedback.value = undefined;
    if (files.length > 100) {
      lease.feedback.value = "picture.tooMany";
      return;
    }
    lease.busy.value = true;
    lease.feedback.value = undefined;
    try {
      const sheet = target.workbook.sheets.get(target.sheetId)!;
      const requestedNames = files.map((file) => file.name);
      const matchSource = layoutOptions.nameMatch;
      const readMatches = () => {
        if (!matchSource || arrangement === "cascade") return undefined;
        return analyzePictureNameMatches(
          target.workbook,
          target.sheetId,
          requestedNames,
          matchSource.range,
          arrangement,
          layoutOptions.namePlacement ?? "before",
        );
      };
      const matches = readMatches();
      if (
        matchSource &&
        (!matches ||
          matches.hasConflicts ||
          !matches.matches.length ||
          matches.fingerprint !== matchSource.fingerprint)
      ) {
        lease.feedback.value = "image.batchMatchChanged";
        return;
      }
      if (matches) files = matches.matches.map((match) => files[match.fileIndex]!);
      const gridLayout =
        !!matches ||
        mode === "cell" ||
        (arrangement !== "cascade" &&
          (layoutOptions.namePlacement !== undefined || layoutOptions.rowHeight !== undefined));
      const layout = matches
        ? { pictures: matches.matches.map((match) => match.pictureAddress), names: [] }
        : gridLayout
          ? getPictureBatchCellLayout(
              sheet,
              target.address,
              files.length,
              arrangement,
              wrapAfter,
              layoutOptions.namePlacement,
            )
          : { pictures: [], names: [] };
      lease.insertionConfirmation.value = null;
      const cellLease =
        mode === "cell" ? capturePictureCellInsertionTargets(sheet, layout.pictures) : undefined;
      const nameLease = layout.names.length
        ? capturePictureCellInsertionTargets(sheet, layout.names)
        : undefined;
      const leases = [cellLease, nameLease].filter(
        (item): item is PictureCellInsertionTargetLease => !!item,
      );
      const rowHeight = arrangement === "cascade" ? undefined : layoutOptions.rowHeight;
      const geometry = () =>
        JSON.stringify([
          [...sheet.rowHeights],
          [...sheet.columnWidths],
          [...(sheet.hiddenRows ?? [])],
          [...(sheet.hiddenColumns ?? [])],
          sheet.defaultRowHeight,
          sheet.defaultColumnWidth,
          sheet.mergedCells,
        ]);
      const originalGeometry = gridLayout ? geometry() : "";
      const valid = () => {
        if (
          matchSource
            ? !lease.isOwnerCurrent(target) ||
              (mode === "floating" && !canUseSheetPermission(sheet, "editObjects"))
            : !lease.insertionOwnerValid(target, mode)
        ) {
          return false;
        }
        if (matchSource && readMatches()?.fingerprint !== matchSource.fingerprint) {
          lease.feedback.value = "image.batchMatchChanged";
          return false;
        }
        if (
          leases.some((item) => !isPictureCellInsertionTargetsCurrent(sheet, item)) ||
          (gridLayout && geometry() !== originalGeometry)
        ) {
          lease.feedback.value = "image.insertTargetsChanged";
          return false;
        }
        return true;
      };
      if (!valid()) return;
      const assets = [];
      for (const file of files) {
        assets.push(await prepareImageAsset(file));
        if (!valid()) return;
      }
      const sizes =
        mode === "floating"
          ? assets.map((asset) => initialFloatingSize(asset.width, asset.height))
          : [];
      const offsets = getPictureBatchFloatingOffsets(sizes, arrangement, wrapAfter);
      const frames =
        mode === "floating" && gridLayout
          ? getPictureBatchCellFrames(sheet, layout.pictures, assets, rowHeight)
          : [];
      for (const asset of assets) {
        await options.assetStore.put(asset);
        if (!valid()) return;
      }
      if (mode === "cell" && !nameLease && !matchSource && rowHeight === undefined) {
        await lease.commitCellImages(
          target,
          cellLease!,
          assets.map((asset, index) => ({
            assetId: asset.id,
            altText: files[index]!.name,
          })),
        );
        return;
      }
      const cells = [
        ...(mode === "cell"
          ? assets.map((asset, index) => ({
              sheetId: sheet.id,
              address: layout.pictures[index]!,
              content: {
                kind: "image" as const,
                image: { assetId: asset.id, altText: files[index]!.name },
              },
            }))
          : []),
        ...layout.names.map((address, index) => ({
          sheetId: sheet.id,
          address,
          content: { kind: "literal" as const, value: files[index]!.name.replace(/\.[^.]+$/, "") },
        })),
      ];
      const images =
        mode === "floating"
          ? assets.map((asset, index) => ({
              id: lease.idFactory("image"),
              assetId: asset.id,
              altText: files[index]!.name,
              ...(gridLayout
                ? frames[index]!
                : { anchor: { ...target.address }, ...offsets[index]!, ...sizes[index]! }),
            }))
          : [];
      const rowHeights =
        rowHeight === undefined
          ? []
          : [...new Set(layout.pictures.map((address) => address.row))].map((index) => ({
              index,
              size: rowHeight,
            }));
      if (
        !images.length &&
        cells.every(({ address, content }) =>
          content.kind === "image"
            ? cellImageMatches(sheet, address, content.image)
            : JSON.stringify(getCellContent(sheet, address)) === JSON.stringify(content),
        ) &&
        rowHeights.every(
          ({ index, size }) => (sheet.rowHeights.get(index) ?? getDefaultRowHeight(sheet)) === size,
        )
      ) {
        lease.feedback.value = "image.unchanged";
        return;
      }
      const apply = async (): Promise<boolean> => {
        if (!valid()) return false;
        let accepted: unknown;
        try {
          accepted = await options.execute!(
            createInsertPictureBatchCommand(sheet.id, { cells, rowHeights, images }),
          );
        } catch {
          accepted = false;
        }
        if (lease.isOwnerCurrent(target)) {
          lease.feedback.value = accepted === true ? "image.inserted" : "image.insertionFailed";
        }
        return accepted === true;
      };
      await lease.confirmImageInsertion(target, leases, valid, apply);
    } catch (error) {
      if (lease.isOwnerCurrent(target)) lease.feedback.value = assetFailureFeedback(error);
    } finally {
      lease.busy.value = false;
    }
  }

  async function confirmBatchInsertion(payload: PictureBatchInsertion): Promise<void> {
    const batch = lease.batchInsertion.value;
    if (!batch || lease.busy.value) return;
    if (
      !payload.order.length ||
      new Set(payload.order).size !== payload.order.length ||
      payload.order.some(
        (index) => !Number.isInteger(index) || index < 0 || index >= batch.files.length,
      )
    ) {
      return;
    }
    if (
      payload.nameMatch
        ? !lease.isOwnerCurrent(batch.target)
        : !lease.isCurrent(batch.target, batch.mode)
    ) {
      lease.cancelPending();
      lease.feedback.value = "image.insertTargetsChanged";
      return;
    }
    if (payload.nameMatch) {
      try {
        if (payload.arrangement === "cascade") return;
        const current = analyzePictureNameMatches(
          batch.target.workbook,
          batch.target.sheetId,
          payload.order.map((index) => batch.files[index]!.name),
          payload.nameMatch.range,
          payload.arrangement,
          payload.namePlacement ?? "before",
        );
        if (
          current.hasConflicts ||
          !current.matches.length ||
          current.fingerprint !== payload.nameMatch.fingerprint
        ) {
          lease.batchError.value = "image.batchMatchChanged";
          return;
        }
      } catch {
        lease.batchError.value = "image.batchMatchChanged";
        return;
      }
    }
    lease.batchError.value = undefined;
    lease.batchInsertion.value = null;
    await insertFiles(
      payload.order.map((index) => batch.files[index]!),
      batch.mode,
      batch.target,
      payload.arrangement,
      payload.wrapAfter,
      {
        namePlacement: payload.namePlacement,
        rowHeight: payload.rowHeight,
        nameMatch: payload.nameMatch,
      },
    );
  }

  return {
    insertFiles,
    confirmBatchInsertion,
  };
}
