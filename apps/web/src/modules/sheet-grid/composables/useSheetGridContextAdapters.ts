import { computed, type ComputedRef, type Ref } from "vue";
import type { ExcelDateSystem } from "@sheetcraft/core/formula";
import { getCellAddressLabel } from "@sheetcraft/core/coordinates";
import { expandSelectionToMergedCellRanges } from "@sheetcraft/core/merged-cells";
import { canEditRange, canUseSheetPermission } from "@sheetcraft/core/protection";
import {
  getCellContent,
  getCellHyperlink,
  type CellAddress,
  type CellRange,
  type Sheet,
  type SheetEvaluator,
  type Workbook,
} from "@sheetcraft/core/workbook";
import type { SheetGeometry, Size } from "@sheetcraft/sheet-engine/geometry";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { isCellTextWrapped } from "../../../shared/cell-text/text-presentation";
import type { FormulaReferenceEditor } from "../../../shared/formula-editing/formula-editor-contract";
import type { FormulaReferenceToken } from "../../../shared/formula-editing/formula-reference-tokens";
import type { MessageKey } from "../../../shared/i18n";
import { formatCellValueForGrid } from "../../sheet-rendering/cell-value-presentation";
import type { SheetDisplaySnapshot } from "../../sheet-rendering/canvas/sheet-display-snapshot";
import type { SheetRenderFrame } from "../../sheet-rendering/sheet-render-frame";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import { resolveCellStyleWithTheme } from "../../../shared/cell-text/font-presentation";
import { getCellEditorFrameStyle, getCellEditorStyle } from "../cell-presentation";
import type { SheetFilterControl } from "../components/SheetDataControls.vue";
import type { FormulaReferenceOverlay as FormulaReferenceOverlayGroup } from "../rendering/overlay-types";
import type { CellEditorHandle } from "./useCellEditing";
import type { CellContextMenuState } from "./useSheetGridContextMenus";

export type SheetGridContextAdapterProps = {
  readonly sheet: Sheet;
  readonly theme?: WorkbookTheme;
  readonly workbook?: Workbook;
  readonly workbookRevision?: number;
  readonly readOnly: boolean;
  readonly dateSystem: ExcelDateSystem;
  readonly definedNames?: readonly string[];
  readonly tableNames?: readonly string[];
  readonly referenceEditor?: FormulaReferenceEditor | null;
  readonly commentAnchorAddress?: CellAddress;
  readonly errorCells?: Pick<ReadonlySet<string>, "has">;
};

export type UseSheetGridContextAdaptersOptions = {
  props: SheetGridContextAdapterProps;
  locale: Ref<string>;
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
  activeCell: ComputedRef<CellAddress>;
  selectedRanges: ComputedRef<readonly CellRange[]>;
  layout: ComputedRef<SheetViewportLayout>;
  geometry: ComputedRef<SheetGeometry>;
  renderFrame: ComputedRef<SheetRenderFrame>;
  scale: ComputedRef<number>;
  viewportSize: Size;
  sheetEvaluator: ComputedRef<SheetEvaluator>;
  display: ComputedRef<SheetDisplaySnapshot>;
  editorRef: Ref<CellEditorHandle | null>;
  isEditing: ComputedRef<boolean>;
  editingValue: Ref<string>;
  pictureLayerReadOnly: ComputedRef<boolean>;
  cellContextMenu: Ref<CellContextMenuState | undefined>;
  closeCellContextMenu: (restoreFocus: boolean) => void;
  onCommentAction: (action: "new" | "reply" | "resolve" | "delete", address: CellAddress) => void;
};

function isActiveFormulaReference(
  editor: FormulaReferenceEditor,
  token: FormulaReferenceToken,
): boolean {
  const range = editor.referenceRange;
  if (!editor.referenceActive || !range) return false;
  return (
    Math.min(range.start.row, range.end.row) ===
      Math.min(token.range.start.row, token.range.end.row) &&
    Math.max(range.start.row, range.end.row) ===
      Math.max(token.range.start.row, token.range.end.row) &&
    Math.min(range.start.column, range.end.column) ===
      Math.min(token.range.start.column, token.range.end.column) &&
    Math.max(range.start.column, range.end.column) ===
      Math.max(token.range.start.column, token.range.end.column)
  );
}

/**
 * Computes active-cell editor presentation, formula-reference overlay groups,
 * sheet metadata slices, and context-menu / comment overlay adapters for SheetGrid.
 */
export function useSheetGridContextAdapters(options: UseSheetGridContextAdaptersOptions) {
  const { props } = options;

  const subtotalSummaryBelow = computed(() => {
    void props.workbookRevision;
    return Object.fromEntries(
      (props.sheet.subtotalMetadata ?? []).map((metadata) => [
        metadata.id,
        metadata.summaryBelow !== false,
      ]),
    );
  });

  const tableFilters = computed<SheetFilterControl[]>(() => {
    void props.workbookRevision;
    return (props.sheet.tables ?? [])
      .filter((table) => table.headerRow && table.filterButton)
      .map((table) => ({
        tableId: table.id,
        range: table.filter?.range ?? {
          start: table.range.start,
          end: {
            ...table.range.end,
            row: table.range.end.row - (table.totalRow ? 1 : 0),
          },
        },
        filteredColumns: table.filter?.columns.map((entry) => entry.column),
      }));
  });

  const activeCellRect = computed(
    () =>
      options.layout.value.getCellViewportRect(options.activeCell.value) ?? {
        x: 0,
        y: 0,
        width: 0,
        height: 0,
      },
  );
  const selectedRangeRects = computed(() =>
    options.selectedRanges.value.flatMap((range) => options.layout.value.getRangeFragments(range)),
  );

  const referenceEditor = computed<FormulaReferenceEditor | null>(() => {
    if (props.referenceEditor?.editingFormula) return props.referenceEditor;
    return options.editorRef.value?.formulaReferenceEditor ?? null;
  });

  function getReferenceEditor(): FormulaReferenceEditor | null {
    return referenceEditor.value?.canPickReference() ? referenceEditor.value : null;
  }

  const formulaReferenceGroups = computed<readonly FormulaReferenceOverlayGroup[]>(() => {
    const editor = referenceEditor.value;
    if (!editor?.editingFormula) return [];
    const sheetNameLower = props.sheet.name.toLowerCase();
    const groups = new Map<string, { token: FormulaReferenceToken; active: boolean }>();
    for (const token of editor.references) {
      if (token.sheetName && token.sheetName.toLowerCase() !== sheetNameLower) continue;
      if (groups.has(token.key)) continue;
      groups.set(token.key, {
        token,
        active: isActiveFormulaReference(editor, token),
      });
    }
    return [...groups.values()].map(({ token, active }) => ({
      key: token.key,
      colorIndex: token.colorIndex,
      rects: options.layout.value.getRangeFragments({
        start: token.range.start,
        end: {
          row: Math.min(token.range.end.row, options.geometry.value.rowCount - 1),
          column: Math.min(token.range.end.column, options.geometry.value.columnCount - 1),
        },
      }),
      active,
    }));
  });

  const activeCellOutlineRects = computed(() =>
    options.layout.value.getRangeFragments(
      options.layout.value.getMergedRangeAt(options.activeCell.value) ?? {
        start: options.activeCell.value,
        end: options.activeCell.value,
      },
    ),
  );
  const activeCellLabel = computed(() => getCellAddressLabel(options.activeCell.value));
  const activeCellDisplayValue = computed(() => {
    void props.workbookRevision;
    const cell = options.activeCell.value;
    return getCellContent(props.sheet, cell)?.kind === "image"
      ? options.t("image.cellAlt")
      : formatCellValueForGrid(
          options.sheetEvaluator.value.getComputedValue(cell),
          options.display.value.getCellStyle(cell),
          options.locale.value,
          props.dateSystem,
        );
  });
  const activeCellEditorStyle = computed(() => {
    void props.workbookRevision;
    const cell = options.activeCell.value;
    return getCellEditorStyle(
      resolveCellStyleWithTheme(options.display.value.getCellStyle(cell), props.theme),
      options.sheetEvaluator.value.getComputedValue(cell),
      options.isEditing.value ? options.editingValue.value : activeCellDisplayValue.value,
    );
  });
  const activeCellEditorFrameStyle = computed(() => {
    void props.workbookRevision;
    return getCellEditorFrameStyle(options.display.value.getCellStyle(options.activeCell.value));
  });
  const activeCellWrapText = computed(() => {
    void props.workbookRevision;
    return isCellTextWrapped(options.display.value.getCellStyle(options.activeCell.value));
  });

  const editorDefinedNames = computed(() => {
    void props.workbookRevision;
    return (
      props.definedNames ??
      [...(props.workbook?.definedNames.values() ?? [])].map((definition) => definition.name)
    );
  });
  const editorTableNames = computed(() => {
    void props.workbookRevision;
    return props.tableNames ?? (props.sheet.tables ?? []).map((t) => t.name);
  });
  const sheetName = computed(() => {
    void props.workbookRevision;
    return props.sheet.name;
  });
  const sheetPageDecoration = computed(() => {
    void props.workbookRevision;
    return props.sheet.pageDecoration;
  });
  const sheetPivotTables = computed(() => {
    void props.workbookRevision;
    return props.sheet.pivotTables;
  });
  const pivotFiltersDisabled = computed(() => {
    void props.workbookRevision;
    return Boolean(
      props.readOnly &&
      (!props.sheet.properties.protected || !canUseSheetPermission(props.sheet, "pivotTables")),
    );
  });
  const sheetFilter = computed(() => {
    void props.workbookRevision;
    return props.sheet.filter;
  });
  const sheetOutlineGroups = computed(() => {
    void props.workbookRevision;
    return props.sheet.outlineGroups ?? [];
  });

  const contextMenuHasHyperlink = computed(() => {
    void props.workbookRevision;
    return Boolean(
      options.cellContextMenu.value &&
      getCellHyperlink(props.sheet, options.cellContextMenu.value.address),
    );
  });
  const contextMenuHasNote = computed(() => {
    void props.workbookRevision;
    const menu = options.cellContextMenu.value;
    if (!menu) return false;
    return Boolean(props.sheet.cells.get(`${menu.address.row}:${menu.address.column}`)?.note);
  });
  const contextMenuComments = computed(() => {
    void props.workbookRevision;
    const menu = options.cellContextMenu.value;
    if (!menu) return undefined;
    return props.sheet.cells.get(`${menu.address.row}:${menu.address.column}`)?.threadedComments;
  });
  const contextMenuHasComment = computed(() => Boolean(contextMenuComments.value?.length));
  const contextMenuCommentResolved = computed(() => {
    const comments = contextMenuComments.value;
    if (!comments?.length) return false;
    const root = comments.find((comment) => !comment.parentId) ?? comments[0];
    return Boolean(root?.done);
  });

  function requestCellComment(action: "new" | "reply" | "resolve" | "delete"): void {
    const address = options.cellContextMenu.value?.address;
    if (!address) return;
    options.closeCellContextMenu(false);
    options.onCommentAction(action, { ...address });
  }

  const commentAnchorRect = computed(() => {
    if (!props.commentAnchorAddress) return undefined;
    const address = options.renderFrame.value.layout.getAnchorForAddress(
      props.commentAnchorAddress,
    );
    const cellRect = options.renderFrame.value.layout.getCellViewportRect(address);
    if (!cellRect) return undefined;
    return {
      x: (options.renderFrame.value.body.x + cellRect.x) * options.scale.value,
      y: (options.renderFrame.value.body.y + cellRect.y) * options.scale.value,
      width: cellRect.width * options.scale.value,
      height: cellRect.height * options.scale.value,
    };
  });
  const commentAnchorStyle = computed(() => {
    const rect = commentAnchorRect.value;
    if (!rect) return undefined;
    const maxWidth = Math.max(360, options.viewportSize.width * options.scale.value);
    const left = Math.max(8, Math.min(rect.x + rect.width + 8, maxWidth - 348));
    const top = Math.max(8, rect.y);
    return {
      position: "absolute" as const,
      left: `${left}px`,
      top: `${top}px`,
      zIndex: 45,
    };
  });
  const contextMenuImageConversionDisabled = computed(() => {
    void props.workbookRevision;
    const imageAddress = options.cellContextMenu.value?.imageAddress;
    return (
      options.pictureLayerReadOnly.value ||
      !imageAddress ||
      !canEditRange(
        props.sheet,
        expandSelectionToMergedCellRanges(
          { start: imageAddress, end: imageAddress },
          props.sheet.mergedCells,
        ),
      )
    );
  });

  const errorMenuVisible = computed(() => {
    const cell = options.activeCell.value;
    return (
      !options.isEditing.value &&
      !referenceEditor.value?.editingFormula &&
      Boolean(props.errorCells?.has(`${cell.row}:${cell.column}`))
    );
  });

  return {
    subtotalSummaryBelow,
    tableFilters,
    activeCellRect,
    selectedRangeRects,
    getReferenceEditor,
    formulaReferenceGroups,
    activeCellOutlineRects,
    activeCellLabel,
    activeCellDisplayValue,
    activeCellEditorStyle,
    activeCellEditorFrameStyle,
    activeCellWrapText,
    editorDefinedNames,
    editorTableNames,
    sheetName,
    sheetPageDecoration,
    sheetPivotTables,
    pivotFiltersDisabled,
    sheetFilter,
    sheetOutlineGroups,
    contextMenuHasHyperlink,
    contextMenuHasNote,
    contextMenuHasComment,
    contextMenuCommentResolved,
    requestCellComment,
    commentAnchorRect,
    commentAnchorStyle,
    contextMenuImageConversionDisabled,
    errorMenuVisible,
  };
}
