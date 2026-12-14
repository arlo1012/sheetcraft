import { computed, type ComputedRef, type Ref } from "vue";
import { canEditCell, canEditRange, canUseSheetPermission } from "@sheetcraft/core/protection";
import { canEditPictureRoot, canEditPictureSelection } from "@sheetcraft/core/picture-protection";
import { getSelectionRanges, type CellSelection } from "@sheetcraft/sheet-engine/selection";
import type {
  CellAddress,
  CellRange,
  FloatingImage,
  Sheet,
  SheetDimensionAxis,
} from "@sheetcraft/core/workbook";

export type UseSheetGridPermissionsOptions = {
  getSheet: () => Sheet;
  getReadOnly: () => boolean;
  getWorkbookRevision: () => number | undefined;
  activeCell: ComputedRef<CellAddress>;
  selectedRange: ComputedRef<CellRange>;
  selection?: Ref<CellSelection>;
  selectedRanges?: ComputedRef<readonly CellRange[]>;
  selectedImageIds: Ref<string[]>;
};

/**
 * Centralizes read-only and sheet-protection permission derivations for SheetGrid
 * so cell, range, axis, filter, drawing, and picture checks share one source of truth.
 */
export function useSheetGridPermissions(options: UseSheetGridPermissionsOptions) {
  const objectsReadOnly = computed(() => {
    void options.getWorkbookRevision();
    const sheet = options.getSheet();
    return (
      options.getReadOnly() &&
      (!sheet.properties.protected || !canUseSheetPermission(sheet, "editObjects"))
    );
  });

  const pictureLayerReadOnly = computed(() => {
    void options.getWorkbookRevision();
    return options.getReadOnly() && !options.getSheet().properties.protected;
  });

  function pictureRootAvailable(root: FloatingImage): boolean {
    void options.getWorkbookRevision();
    const sheet = options.getSheet();
    const live = sheet.floatingImages.find((image) => image.id === root.id);
    return !!live && canEditPictureRoot(sheet, live);
  }

  const pictureSelectionReadOnly = computed(() => {
    void options.getWorkbookRevision();
    return (
      pictureLayerReadOnly.value ||
      !canEditPictureSelection(options.getSheet(), options.selectedImageIds.value)
    );
  });

  const filterReadOnly = computed(() => {
    void options.getWorkbookRevision();
    const sheet = options.getSheet();
    return (
      options.getReadOnly() &&
      (!sheet.properties.protected || !canUseSheetPermission(sheet, "autoFilter"))
    );
  });

  const cellReadOnly = computed(() => {
    void options.getWorkbookRevision();
    const sheet = options.getSheet();
    return (
      options.getReadOnly() &&
      (!sheet.properties.protected || !canEditCell(sheet, options.activeCell.value))
    );
  });

  const selectionReadOnly = computed(() => {
    void options.getWorkbookRevision();
    const sheet = options.getSheet();
    if (!options.getReadOnly()) return false;
    if (!sheet.properties.protected) return true;
    const ranges = options.selectedRanges
      ? options.selectedRanges.value
      : options.selection
        ? getSelectionRanges(options.selection.value)
        : [options.selectedRange.value];
    const effective = ranges.length > 0 ? ranges : [options.selectedRange.value];
    return effective.some((range) => !canEditRange(sheet, range));
  });

  function axisOperationReadOnly(
    axis: SheetDimensionAxis,
    operation: "insert" | "delete",
  ): boolean {
    const sheet = options.getSheet();
    const permission =
      operation === "insert"
        ? axis === "row"
          ? "insertRows"
          : "insertColumns"
        : axis === "row"
          ? "deleteRows"
          : "deleteColumns";
    return (
      options.getReadOnly() &&
      (!sheet.properties.protected || !canUseSheetPermission(sheet, permission))
    );
  }

  function dimensionReadOnly(axis: SheetDimensionAxis): boolean {
    const sheet = options.getSheet();
    return (
      options.getReadOnly() &&
      (!sheet.properties.protected ||
        !(axis === "row" ? sheet.protection?.formatRows : sheet.protection?.formatColumns))
    );
  }

  return {
    objectsReadOnly,
    pictureLayerReadOnly,
    pictureRootAvailable,
    pictureSelectionReadOnly,
    filterReadOnly,
    cellReadOnly,
    selectionReadOnly,
    axisOperationReadOnly,
    dimensionReadOnly,
  };
}
