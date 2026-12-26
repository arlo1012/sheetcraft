import { getSheetDefaultsConfig } from "../../shared/workbook/sheet-defaults";
import { computed, ref, watch, type ComputedRef, type Ref } from "vue";
import {
  createAddSheetCommand,
  createBatchDeleteSheetsCommand,
  createBatchSetSheetPropertiesCommand,
  createDeleteSheetAxisCommand,
  createDeleteSheetCommand,
  createDuplicateSheetCommand,
  createInsertSheetAxisCommand,
  createMoveSheetAxisCommand,
  createMoveSheetCommand,
  createRenameSheetCommand,
  createResizeSheetDimensionCommand,
  createResizeSheetDimensionsCommand,
  createSetSheetDimensionSizesCommand,
  createSetSheetPropertiesCommand,
  type WorkbookCommand,
  type WorkbookOperation,
} from "@sheetcraft/core/commands";
import type { WorkbookSession } from "@sheetcraft/core/history";
import {
  setActiveSheet,
  type Sheet,
  type SheetDimensionAxis,
  type SheetProperties,
} from "@sheetcraft/core/workbook";
import type { AxisMovePayload } from "../../modules/sheet-grid/composables/useAxisMoveDrag";
import { getVisibleSheets } from "../../modules/workbook/sheet-navigation";
import type { MessageKey, MessageParams } from "../../shared/i18n";
import type { TypedEventBus } from "../../shared/runtime/typed-event-bus";
import type { WorkspaceEvents } from "../../shared/runtime/workspace-runtime";

type FeedbackState = {
  key: MessageKey;
  params?: MessageParams;
};

type WorkspaceControllerSheetsOptions = {
  session: WorkbookSession;
  activeSheet: ComputedRef<Sheet>;
  sheets: ComputedRef<Sheet[]>;
  workbookVersion: Ref<number>;
  events?: TypedEventBus<WorkspaceEvents>;
  execute: (command: WorkbookCommand, operation?: WorkbookOperation) => boolean;
  executeFeature: (
    createCommand: () => WorkbookCommand,
    operation: WorkbookOperation,
    unavailableKey: MessageKey,
  ) => boolean;
  cancelFormatPainter: () => void;
  showWorkspaceStatus: (status: FeedbackState) => void;
  clearWorkspaceStatus: () => void;
};

/** Owns worksheet lifecycle (add/duplicate/rename/delete/move/properties/select) and row/column axis structure commands. */
export function useWorkspaceControllerSheets(options: WorkspaceControllerSheetsOptions) {
  const { session, activeSheet, sheets, workbookVersion } = options;
  const groupedSheetIds = ref<string[]>([]);
  const sheetGroupAnchorId = ref<string | null>(null);
  const isGrouped = computed(() => groupedSheetIds.value.length > 1);

  function reconcileSheetGroup(): void {
    if (groupedSheetIds.value.length === 0) {
      sheetGroupAnchorId.value = null;
      return;
    }
    const visibleIds = new Set(getVisibleSheets(sheets.value).map((sheet) => sheet.id));
    const filtered = groupedSheetIds.value.filter((id) => visibleIds.has(id));
    const activeId = activeSheet.value.id;
    if (filtered.length === 0 || !filtered.includes(activeId)) {
      groupedSheetIds.value = [];
      sheetGroupAnchorId.value = null;
      return;
    }
    if (filtered.length !== groupedSheetIds.value.length) {
      groupedSheetIds.value = filtered;
    }
    if (sheetGroupAnchorId.value && !filtered.includes(sheetGroupAnchorId.value)) {
      sheetGroupAnchorId.value = activeId;
    }
  }

  watch(
    () => [
      sheets.value
        .map((sheet) => `${sheet.id}:${sheet.properties.hidden}:${sheet.properties.pinned}`)
        .join("|"),
      activeSheet.value.id,
    ],
    reconcileSheetGroup,
    { flush: "sync" },
  );

  function resizeDimension(payload: {
    axis: SheetDimensionAxis;
    index: number;
    indexes?: number[];
    size: number;
  }): void {
    const uniqueIndexes = payload.indexes?.length
      ? Array.from(new Set(payload.indexes)).sort((left, right) => left - right)
      : [payload.index];
    options.execute(
      uniqueIndexes.length > 1
        ? createResizeSheetDimensionsCommand(
            activeSheet.value.id,
            payload.axis,
            uniqueIndexes,
            payload.size,
          )
        : createResizeSheetDimensionCommand(
            activeSheet.value.id,
            payload.axis,
            uniqueIndexes[0]!,
            payload.size,
          ),
      "dimensions.resize",
    );
  }

  function setDimensionSizes(payload: {
    axis: SheetDimensionAxis;
    changes: Array<{ index: number; size: number }>;
  }): void {
    if (payload.changes.length === 0) return;
    if (payload.changes.length === 1) {
      const only = payload.changes[0]!;
      resizeDimension({ axis: payload.axis, index: only.index, size: only.size });
      return;
    }
    options.execute(
      createSetSheetDimensionSizesCommand(activeSheet.value.id, payload.axis, payload.changes),
      "dimensions.resize",
    );
  }

  function insertAxis(payload: { axis: SheetDimensionAxis; index: number; count: number }): void {
    options.execute(
      createInsertSheetAxisCommand(
        activeSheet.value.id,
        payload.axis,
        payload.index,
        payload.count,
      ),
      "structure.insert",
    );
  }

  function deleteAxis(payload: { axis: SheetDimensionAxis; index: number; count: number }): void {
    options.execute(
      createDeleteSheetAxisCommand(
        activeSheet.value.id,
        payload.axis,
        payload.index,
        payload.count,
      ),
      "structure.delete",
    );
  }

  function moveAxis(payload: AxisMovePayload): boolean {
    return options.executeFeature(
      () =>
        createMoveSheetAxisCommand(
          activeSheet.value.id,
          payload.axis,
          payload.index,
          payload.count,
          payload.toIndex,
        ),
      "structure.move",
      "grid.axisMoveUnavailable",
    );
  }

  function activateSheet(sheetId: string): boolean {
    const previousSheetId = session.workbook.activeSheetId;
    if (!setActiveSheet(session.workbook, sheetId)) return false;
    workbookVersion.value += 1;
    options.events?.emit("sheet:switched", { previousSheetId, sheetId });
    return true;
  }

  function selectSheet(sheetId: string): void {
    if (!session.workbook.sheets.has(sheetId)) return;
    if (groupedSheetIds.value.length > 1) {
      if (!groupedSheetIds.value.includes(sheetId)) {
        groupedSheetIds.value = [sheetId];
        sheetGroupAnchorId.value = sheetId;
      }
    } else if (groupedSheetIds.value.length > 0) {
      groupedSheetIds.value = [sheetId];
      sheetGroupAnchorId.value = sheetId;
    }
    activateSheet(sheetId);
    options.clearWorkspaceStatus();
  }

  function selectSheetGroup(
    sheetId: string,
    modifiers?: { ctrlKey?: boolean; shiftKey?: boolean },
  ): void {
    const visible = getVisibleSheets(sheets.value);
    if (!visible.some((sheet) => sheet.id === sheetId)) return;
    const ctrlKey = Boolean(modifiers?.ctrlKey);
    const shiftKey = Boolean(modifiers?.shiftKey);

    if (!ctrlKey && !shiftKey) {
      if (groupedSheetIds.value.length > 1 && groupedSheetIds.value.includes(sheetId)) {
        sheetGroupAnchorId.value = sheetId;
        activateSheet(sheetId);
      } else {
        groupedSheetIds.value = [sheetId];
        sheetGroupAnchorId.value = sheetId;
        activateSheet(sheetId);
      }
      options.clearWorkspaceStatus();
      return;
    }

    if (shiftKey) {
      const anchorId =
        sheetGroupAnchorId.value && visible.some((sheet) => sheet.id === sheetGroupAnchorId.value)
          ? sheetGroupAnchorId.value
          : activeSheet.value.id;
      sheetGroupAnchorId.value = anchorId;
      const anchorIndex = visible.findIndex((sheet) => sheet.id === anchorId);
      const targetIndex = visible.findIndex((sheet) => sheet.id === sheetId);
      if (anchorIndex >= 0 && targetIndex >= 0) {
        const start = Math.min(anchorIndex, targetIndex);
        const end = Math.max(anchorIndex, targetIndex);
        const rangeIds = visible.slice(start, end + 1).map((sheet) => sheet.id);
        let nextIds = rangeIds;
        if (ctrlKey) {
          const base =
            groupedSheetIds.value.length > 0 ? groupedSheetIds.value : [activeSheet.value.id];
          const combined = new Set([...base, ...rangeIds]);
          nextIds = visible.filter((sheet) => combined.has(sheet.id)).map((sheet) => sheet.id);
        }
        groupedSheetIds.value = nextIds;
        if (!nextIds.includes(activeSheet.value.id)) {
          activateSheet(sheetId);
        }
      }
      options.clearWorkspaceStatus();
      return;
    }

    const base =
      groupedSheetIds.value.length > 0
        ? groupedSheetIds.value.filter((id) => visible.some((sheet) => sheet.id === id))
        : [activeSheet.value.id];
    const baseSet = new Set(base.length > 0 ? base : [activeSheet.value.id]);

    if (baseSet.has(sheetId)) {
      if (baseSet.size <= 1) {
        groupedSheetIds.value = [sheetId];
        sheetGroupAnchorId.value = sheetId;
        options.clearWorkspaceStatus();
        return;
      }
      baseSet.delete(sheetId);
      const nextIds = visible.filter((sheet) => baseSet.has(sheet.id)).map((sheet) => sheet.id);
      groupedSheetIds.value = nextIds;
      if (sheetGroupAnchorId.value === sheetId || !baseSet.has(sheetGroupAnchorId.value ?? "")) {
        sheetGroupAnchorId.value = nextIds[0] ?? null;
      }
      if (activeSheet.value.id === sheetId && nextIds[0]) {
        activateSheet(nextIds[0]);
      }
    } else {
      baseSet.add(sheetId);
      groupedSheetIds.value = visible
        .filter((sheet) => baseSet.has(sheet.id))
        .map((sheet) => sheet.id);
      sheetGroupAnchorId.value = sheetId;
    }
    options.clearWorkspaceStatus();
  }

  function selectAllVisibleSheets(): void {
    const visible = getVisibleSheets(sheets.value);
    if (visible.length === 0) return;
    const nextIds = visible.map((sheet) => sheet.id);
    groupedSheetIds.value = nextIds;
    if (!nextIds.includes(activeSheet.value.id)) {
      activateSheet(nextIds[0]!);
    }
    sheetGroupAnchorId.value = activeSheet.value.id;
    options.clearWorkspaceStatus();
  }

  function ungroupSheets(): void {
    groupedSheetIds.value = [];
    sheetGroupAnchorId.value = null;
  }

  function uniqueExistingSheetIds(ids: readonly string[]): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const id of ids) {
      if (!seen.has(id) && session.workbook.sheets.has(id)) {
        seen.add(id);
        result.push(id);
      }
    }
    return result;
  }

  function hideGroupedSheets(ids: readonly string[]): boolean {
    const targetIds = uniqueExistingSheetIds(ids).filter(
      (id) => !session.workbook.sheets.get(id)?.properties.hidden,
    );
    if (targetIds.length === 0) return false;
    const visibleCount = sheets.value.filter((sheet) => !sheet.properties.hidden).length;
    if (visibleCount - targetIds.length < 1) return false;
    const previousSheetId = session.workbook.activeSheetId;
    const changed = options.execute(
      createBatchSetSheetPropertiesCommand(
        targetIds.map((sheetId) => ({ sheetId, patch: { hidden: true } })),
      ),
    );
    if (changed) {
      if (previousSheetId !== session.workbook.activeSheetId) {
        options.events?.emit("sheet:switched", {
          previousSheetId,
          sheetId: session.workbook.activeSheetId,
        });
      }
      reconcileSheetGroup();
      options.clearWorkspaceStatus();
    }
    return changed;
  }

  function deleteGroupedSheets(ids: readonly string[]): boolean {
    const targetIds = uniqueExistingSheetIds(ids);
    if (targetIds.length === 0) return false;
    const deleteSet = new Set(targetIds);
    const survivingVisible = sheets.value.filter(
      (sheet) => !deleteSet.has(sheet.id) && !sheet.properties.hidden,
    ).length;
    if (survivingVisible < 1) return false;
    const previousSheetId = session.workbook.activeSheetId;
    const changed = options.execute(createBatchDeleteSheetsCommand(targetIds), "sheets.delete");
    if (changed) {
      if (previousSheetId !== session.workbook.activeSheetId) {
        options.events?.emit("sheet:switched", {
          previousSheetId,
          sheetId: session.workbook.activeSheetId,
        });
      }
      reconcileSheetGroup();
      options.clearWorkspaceStatus();
    }
    return changed;
  }

  function colorGroupedSheets(
    ids: readonly string[],
    tabColor: string | null | undefined,
  ): boolean {
    const targetIds = uniqueExistingSheetIds(ids);
    if (targetIds.length === 0) return false;
    const normalizedColor = tabColor ? tabColor.toUpperCase() : undefined;
    const changed = options.execute(
      createBatchSetSheetPropertiesCommand(
        targetIds.map((sheetId) =>
          normalizedColor === undefined
            ? { sheetId, patch: {}, clearTabColor: true }
            : { sheetId, patch: { tabColor: normalizedColor } },
        ),
      ),
    );
    if (changed) {
      options.clearWorkspaceStatus();
    }
    return changed;
  }

  function unhideSelectedSheets(ids: readonly string[]): boolean {
    const targetIds = uniqueExistingSheetIds(ids).filter(
      (id) => session.workbook.sheets.get(id)?.properties.hidden,
    );
    if (targetIds.length === 0) return false;
    const previousSheetId = session.workbook.activeSheetId;
    const changed = options.execute(
      createBatchSetSheetPropertiesCommand(
        targetIds.map((sheetId) => ({ sheetId, patch: { hidden: false } })),
        targetIds[0],
      ),
    );
    if (changed) {
      if (previousSheetId !== session.workbook.activeSheetId) {
        options.events?.emit("sheet:switched", {
          previousSheetId,
          sheetId: session.workbook.activeSheetId,
        });
      }
      reconcileSheetGroup();
      options.clearWorkspaceStatus();
    }
    return changed;
  }

  function updateSheetProperties(payload: {
    sheetId: string;
    patch: Partial<SheetProperties>;
  }): void {
    if (!session.workbook.sheets.has(payload.sheetId)) return;
    options.execute(
      createSetSheetPropertiesCommand(session.workbook, payload.sheetId, payload.patch),
    );
    if (activeSheet.value.properties.protected) options.cancelFormatPainter();
    options.clearWorkspaceStatus();
  }

  function restoreSheet(sheetId: string): void {
    updateSheetProperties({ sheetId, patch: { hidden: false } });
    selectSheet(sheetId);
  }

  function addSheet(): void {
    const defaults = getSheetDefaultsConfig();
    options.execute(
      createAddSheetCommand(session.workbook, {
        idFactory: session.idFactory,
        defaultRowHeight: defaults.defaultRowHeight,
        defaultColumnWidth: defaults.defaultColumnWidth,
      }),
      "sheets.add",
    );
    options.clearWorkspaceStatus();
  }

  function duplicateSheet(sheetId: string, index?: number): void {
    const command = createDuplicateSheetCommand(session.workbook, sheetId, {
      idFactory: session.idFactory,
      ...(index === undefined ? {} : { index }),
    });
    if (options.execute(command, "sheets.add")) {
      options.showWorkspaceStatus({
        key: "workspace.sheetDuplicated",
        params: { name: command.sheet.name },
      });
      return;
    }
    options.clearWorkspaceStatus();
  }

  function renameSheet(payload: { sheetId: string; name: string }): void {
    const normalizedName = payload.name.trim();
    if (!normalizedName) {
      options.showWorkspaceStatus({ key: "workspace.sheetNameEmpty" });
      return;
    }

    const duplicate = sheets.value.some(
      (sheet) =>
        sheet.id !== payload.sheetId && sheet.name.toLowerCase() === normalizedName.toLowerCase(),
    );
    if (duplicate) {
      options.showWorkspaceStatus({
        key: "workspace.sheetNameDuplicate",
        params: { name: normalizedName },
      });
      return;
    }

    try {
      options.execute(createRenameSheetCommand(payload.sheetId, payload.name), "sheets.rename");
      options.clearWorkspaceStatus();
    } catch {
      options.showWorkspaceStatus({ key: "workspace.renameFailed" });
    }
  }

  function deleteSheet(sheetId: string): void {
    options.execute(createDeleteSheetCommand(session.workbook, sheetId), "sheets.delete");
    options.clearWorkspaceStatus();
  }

  function moveSheet(payload: { sheetId: string; toIndex: number }): void {
    const sheet = session.workbook.sheets.get(payload.sheetId);
    if (!sheet) {
      return;
    }
    if (
      options.execute(createMoveSheetCommand(session.workbook, payload.sheetId, payload.toIndex))
    ) {
      options.showWorkspaceStatus({
        key: "workspace.sheetMoved",
        params: { name: sheet.name, position: payload.toIndex + 1 },
      });
      return;
    }
    options.clearWorkspaceStatus();
  }

  return {
    resizeDimension,
    setDimensionSizes,
    insertAxis,
    deleteAxis,
    moveAxis,
    groupedSheetIds,
    sheetGroupAnchorId,
    isGrouped,
    selectSheet,
    selectSheetGroup,
    selectAllVisibleSheets,
    ungroupSheets,
    hideGroupedSheets,
    deleteGroupedSheets,
    colorGroupedSheets,
    unhideSelectedSheets,
    updateSheetProperties,
    restoreSheet,
    addSheet,
    duplicateSheet,
    renameSheet,
    deleteSheet,
    moveSheet,
  };
}
