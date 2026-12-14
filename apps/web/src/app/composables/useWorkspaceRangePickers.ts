import { computed, watch, type ComputedRef, type Ref } from "vue";
import { formatCellAddress } from "@sheetcraft/core/coordinates";
import type { Sheet, Workbook } from "@sheetcraft/core/workbook";
import type { useDataToolsController } from "../../modules/data-tools/useDataToolsController";
import type { useProtectionController } from "../../modules/review-tools/useProtectionController";
import type { MessageKey } from "../../shared/i18n";
import { resolveRangeReference } from "../../shared/range-reference/formatRangeReference";
import { useRangeReferencePicker } from "../../shared/range-reference/useRangeReferencePicker";
import { bindRangePicker } from "../range-picker-binding";
import type { useWorkspaceCharts } from "./useWorkspaceCharts";
import type { useWorkspaceCellFormatting } from "./useWorkspaceCellFormatting";
import { useWorkspaceDataRangePickers } from "./useWorkspaceDataRangePickers";
import type { useWorkspaceFindAndGoTo } from "./useWorkspaceFindAndGoTo";
import type { useWorkspacePageLayout } from "./useWorkspacePageLayout";
import type { useWorkspacePivotAndObjects } from "./useWorkspacePivotAndObjects";
import type { useWorkspaceShapeFormat } from "./useWorkspaceShapeFormat";

type WorkspaceRangePickersOptions = {
  getWorkbook: () => Workbook;
  getActiveSheet: () => Sheet;
  getWorkbookGeneration: () => number;
  editSessionId: string;
  selectSheet: (sheetId: string) => void;
  tableModalOpen: Ref<boolean>;
  protectionDialog: ReturnType<typeof useProtectionController>["dialog"];
  namesVisible: Ref<boolean>;
  duplicateErrorOptionsVisible: Ref<boolean>;
  dataTools: ReturnType<typeof useDataToolsController>;
  pivotAndObjects: ReturnType<typeof useWorkspacePivotAndObjects>;
  charts: ReturnType<typeof useWorkspaceCharts>;
  shapeFormat: ReturnType<typeof useWorkspaceShapeFormat>;
  textBoxReferencePickerCallbacks: ReturnType<
    typeof useWorkspaceShapeFormat
  >["textBoxReferencePickerCallbacks"];
  pageLayout: ReturnType<typeof useWorkspacePageLayout>;
  findAndGoTo: ReturnType<typeof useWorkspaceFindAndGoTo>;
  cellFormatting: ReturnType<typeof useWorkspaceCellFormatting>;
  t: (key: MessageKey) => string;
};

/** Owns workspace-wide range-reference pickers and resolves priority for the active picker overlay. */
export function useWorkspaceRangePickers(options: WorkspaceRangePickersOptions) {
  const {
    editSessionId,
    pivotAndObjects,
    charts,
    shapeFormat,
    pageLayout,
    findAndGoTo,
    cellFormatting,
    t,
  } = options;

  const tableRangePicker = useRangeReferencePicker(() => options.getActiveSheet().name);
  const { active: pickingTableRange } = tableRangePicker;
  watch(options.tableModalOpen, (open) => {
    if (!open) tableRangePicker.cancel();
  });

  const protectionRangePicker = useRangeReferencePicker(() => options.getActiveSheet().name);
  const { active: pickingProtectionRange } = protectionRangePicker;

  async function selectProtectionReference(current: string): Promise<string | undefined> {
    const workbook = options.getWorkbook();
    const sheetId = options.getActiveSheet().id;
    const selected = await protectionRangePicker.selectReference(current);
    if (
      selected === undefined ||
      options.getWorkbook() !== workbook ||
      options.protectionDialog.value !== "ranges"
    )
      return undefined;
    const resolved = resolveRangeReference(workbook, selected, sheetId);
    if (!resolved || resolved.sheetId !== sheetId) return undefined;
    return `${formatCellAddress(resolved.range.start)}:${formatCellAddress(resolved.range.end)}`;
  }

  watch(options.protectionDialog, (dialog) => {
    if (dialog !== "ranges") protectionRangePicker.cancel();
  });

  const nameRangePicker = useRangeReferencePicker(() => options.getActiveSheet().name);
  const { active: pickingNameRange } = nameRangePicker;
  watch(options.namesVisible, (visible) => {
    if (!visible) nameRangePicker.cancel();
  });

  const {
    pickers: dataRangePickers,
    dataToolsModalOpen,
    activeDataRangePicker,
  } = useWorkspaceDataRangePickers({
    getWorkbook: options.getWorkbook,
    getActiveSheet: options.getActiveSheet,
    getWorkbookGeneration: options.getWorkbookGeneration,
    editSessionId,
    selectSheet: options.selectSheet,
    dataTools: options.dataTools,
    duplicateErrorOptionsVisible: options.duplicateErrorOptionsVisible,
  });

  // Resolve priority once for grid reference editing, keyboard actions and the dialog.
  const activeRangePicker: ComputedRef<ReturnType<typeof bindRangePicker> | undefined> = computed(
    () => {
      if (pivotAndObjects.pickingDashboardRange.value)
        return bindRangePicker("dashboard", pivotAndObjects.dashboards.picker, {
          title: t("dashboard.pick"),
          hint: t("dashboard.pickHint"),
          editSessionId,
        });
      if (shapeFormat.pickingTextBoxReference.value)
        return bindRangePicker("textbox", shapeFormat.textBoxReferencePicker, {
          title: t("drawing.textBoxReferenceSource"),
          hint: t("drawing.textBoxReferenceHint"),
          actions: options.textBoxReferencePickerCallbacks.value,
        });
      if (pickingProtectionRange.value) return bindRangePicker("protection", protectionRangePicker);
      if (pickingTableRange.value)
        return bindRangePicker("table", tableRangePicker, {
          title: t("tables.selectRange"),
          editSessionId,
        });
      if (pivotAndObjects.pickingPivotRange.value)
        return bindRangePicker("pivot", pivotAndObjects.pivotRangePicker, { editSessionId });
      if (pivotAndObjects.pickingControlRange.value)
        return bindRangePicker("control", pivotAndObjects.controlRangePicker, { editSessionId });
      if (pivotAndObjects.pickingCameraRange.value)
        return bindRangePicker("camera", pivotAndObjects.cameraRangePicker, { editSessionId });
      if (charts.pickingChartRange.value && charts.chartPicker.value)
        return bindRangePicker(`chart-${charts.chartPicker.value.id}`, charts.chartRangePicker, {
          editSessionId,
          actions: charts.chartPicker.value,
        });
      if (pivotAndObjects.pickingSparklineRange.value && pivotAndObjects.sparklinePicker.value)
        return bindRangePicker(
          `sparkline-${pivotAndObjects.sparklinePicker.value.id}`,
          pivotAndObjects.sparklineRangePicker,
          {
            editSessionId,
            actions: pivotAndObjects.sparklinePicker.value,
          },
        );
      if (pageLayout.pickingPageSetupRange.value)
        return bindRangePicker("page-setup", pageLayout.pageSetupRangePicker, {
          title: t(
            pageLayout.pageSetupRangeField.value === "printArea"
              ? "pageLayout.printArea"
              : pageLayout.pageSetupRangeField.value === "titleColumns"
                ? "pageLayout.titleColumns"
                : pageLayout.pageSetupRangeField.value === "bottomTitleRows"
                  ? "pageLayout.bottomTitleRows"
                  : "pageLayout.titleRows",
          ),
        });
      if (findAndGoTo.pickingFindFormat.value)
        return bindRangePicker("find-format", findAndGoTo.findFormatPicker, {
          title: t("navigation.findPickFormat"),
          hint: t("navigation.findPickFormatHint"),
          editSessionId,
        });
      if (activeDataRangePicker.value) return activeDataRangePicker.value;
      if (cellFormatting.pickingConditionalFormatRange.value)
        return bindRangePicker("conditional-format", cellFormatting.conditionalFormatRangePicker, {
          title: t(
            cellFormatting.conditionalFormatPickingValue.value
              ? "conditionalFormatting.value"
              : "conditionalFormatting.appliesTo",
          ),
          editSessionId,
        });
      if (pickingNameRange.value)
        return bindRangePicker("named-range", nameRangePicker, { editSessionId });
      return undefined;
    },
  );

  const pickingReferenceRange = computed(() => activeRangePicker.value !== undefined);

  const sheetTabsDisabled = computed(
    () =>
      pickingTableRange.value ||
      (charts.pickingChartRange.value && !charts.chartSourceDialog.value) ||
      (pivotAndObjects.pickingSparklineRange.value &&
        !pivotAndObjects.sparklineDates.picking.value &&
        !pivotAndObjects.sparklineActions.pickerOwner.value) ||
      pivotAndObjects.pickingCameraRange.value,
  );

  return {
    tableRangePicker,
    pickingTableRange,
    protectionRangePicker,
    pickingProtectionRange,
    selectProtectionReference,
    nameRangePicker,
    pickingNameRange,
    dataRangePickers,
    dataToolsModalOpen,
    activeRangePicker,
    pickingReferenceRange,
    sheetTabsDisabled,
  };
}
