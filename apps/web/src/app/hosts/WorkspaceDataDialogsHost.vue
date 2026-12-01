<script setup lang="ts">
import { defineAsyncComponent } from "vue";
import type { ExcelDateSystem } from "@sheetcraft/core/formula";
import type { CellAddress, CellRange, Sheet, SheetEvaluator } from "@sheetcraft/core/workbook";
import type { useDataToolsController } from "../../modules/data-tools/useDataToolsController";
import type { ErrorCheckSettings } from "../../modules/data-tools/duplicate-error-preferences";
import type { FilterValueKey } from "../../modules/home-tools/components/data-tool-state";
import type { SheetContextMenuState } from "../../modules/sheet-grid/context-menu-contracts";
import type { DataValidationFeedback } from "../../modules/data-tools/useDataValidationInput";
import type { RangeReferenceSelectionOptions } from "../../shared/range-reference/useRangeReferencePicker";

const DataToolsDialogs = defineAsyncComponent(
  () => import("../../modules/data-tools/components/DataToolsDialogs.vue"),
);
const DuplicateErrorCheckOptionsDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/DuplicateErrorCheckOptionsDialog.vue"),
);
const ConsolidateDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/ConsolidateDialog.vue"),
);
const FillNumberSequenceDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/FillNumberSequenceDialog.vue"),
);
const FillRankDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/FillRankDialog.vue"),
);
const FillSeriesDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/FillSeriesDialog.vue"),
);
const FillBlanksDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/FillBlanksDialog.vue"),
);
const FillTextDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/FillTextDialog.vue"),
);
const FillCurrentDateDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/FillCurrentDateDialog.vue"),
);
const DropdownListDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/DropdownListDialog.vue"),
);
const LookupFillDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/LookupFillDialog.vue"),
);
const DataComparisonDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/DataComparisonDialog.vue"),
);
const DataTableDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/DataTableDialog.vue"),
);
const GoalSeekDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/GoalSeekDialog.vue"),
);
const PlanningSolverDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/PlanningSolverDialog.vue"),
);
const DataProofreadingDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/DataProofreadingDialog.vue"),
);
const DuplicateValuesDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/DuplicateValuesDialog.vue"),
);
const AdvancedFilterDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/AdvancedFilterDialog.vue"),
);
const FilterColumnPanel = defineAsyncComponent(
  () => import("../../modules/data-tools/components/FilterColumnPanel.vue"),
);
const DataValidationFeedbackDialog = defineAsyncComponent(
  () => import("../../modules/data-tools/components/DataValidationFeedbackDialog.vue"),
);
const SheetColumnStatisticsDialog = defineAsyncComponent(
  () => import("../../modules/sheet-grid/components/SheetColumnStatisticsDialog.vue"),
);
const SheetColumnChoiceDialog = defineAsyncComponent(
  () => import("../../modules/sheet-grid/components/SheetColumnChoiceDialog.vue"),
);
const SheetContextFilterDialog = defineAsyncComponent(
  () => import("../../modules/sheet-grid/components/SheetContextFilterDialog.vue"),
);

defineProps<{
  busy: boolean;
  locale: string;
  dateSystem: ExcelDateSystem;
  activeSheet: Sheet;
  activeSheetEvaluator: SheetEvaluator;
  dataTools: ReturnType<typeof useDataToolsController>;
  duplicateErrorOptionsVisible: boolean;
  duplicateCheckSettings: ErrorCheckSettings;
  ignoredDuplicateCount: number;
  onConfirmDuplicateErrorOptions: (payload: {
    settings: ErrorCheckSettings;
    resetIgnored: boolean;
  }) => void;
  onCloseDuplicateErrorOptions: () => void;
  modalValidationFeedback?: DataValidationFeedback;
  onRetryValidationInput: () => void;
  onAcceptValidationInput: () => void;
  onCancelValidationInput: () => void;
  statisticsRange?: CellRange;
  choiceAddress?: CellAddress;
  contextFilterState?: SheetContextMenuState["data"]["filter"];
  onChooseContextValue: (value: string) => void;
  onConfirmContextFilter: (keys: FilterValueKey[]) => void;
  onCloseContextPanels: () => void;
  pickers: {
    pickingSplitRange: boolean;
    selectSplitReference: (
      current: string,
      options?: RangeReferenceSelectionOptions,
    ) => Promise<string | undefined>;
    pickingValidationRange: boolean;
    selectValidationReference: (
      current: string,
      options?: RangeReferenceSelectionOptions,
    ) => Promise<string | undefined>;
    pickingConsolidateRange: boolean;
    selectConsolidateSourceReference: (current: string) => Promise<string | undefined>;
    pickConsolidateRange: () => Promise<void>;
    pickingFillRankRange: boolean;
    selectFillRankSource: (current: string) => Promise<string | undefined>;
    selectFillRankDestination: (current: string) => Promise<string | undefined>;
    pickingDropdownRange: boolean;
    selectDropdownReference: (current: string) => Promise<string | undefined>;
    pickingLookupFillRange: boolean;
    pickLookupFillRange: (field: "sourceRange" | "targetRange") => Promise<void>;
    pickingComparisonRange: boolean;
    pickComparisonRange: (field: "firstRange" | "secondRange") => Promise<void>;
    pickingSimulationRange: boolean;
    selectSimulationReference: (current: string) => Promise<string | undefined>;
    pickingProofreadingRange: boolean;
    selectProofreadingReference: (current: string) => Promise<string | undefined>;
    pickingDuplicateRange: boolean;
    pickDuplicateRange: () => Promise<void>;
    advancedRangeField?: "listRange" | "criteriaRange" | "destination";
    pickAdvancedFilterRange: (
      field: "listRange" | "criteriaRange" | "destination",
    ) => Promise<void>;
  };
}>();
</script>

<template>
  <DataToolsDialogs
    v-if="
      dataTools.sortVisible.value ||
      dataTools.textToColumnsVisible.value ||
      dataTools.removeDuplicatesVisible.value ||
      dataTools.validationVisible.value ||
      dataTools.subtotalVisible.value
    "
    :sort-visible="dataTools.sortVisible.value"
    :text-to-columns-visible="dataTools.textToColumnsVisible.value"
    :remove-duplicates-visible="dataTools.removeDuplicatesVisible.value"
    :validation-visible="dataTools.validationVisible.value"
    :subtotal-visible="dataTools.subtotalVisible.value"
    :columns="dataTools.columns.value"
    :sort-initial="dataTools.sortInitial.value"
    :sort-color-columns="dataTools.sortColorColumns.value"
    :sort-icon-columns="dataTools.sortIconColumns.value"
    :date-system="dateSystem"
    :range-label="dataTools.rangeLabel.value"
    :split-preview="dataTools.splitPreview.value"
    :split-column-count="dataTools.splitColumnCount.value"
    :split-preview-rows="dataTools.splitPreviewRows.value"
    :split-source-rows="dataTools.splitSourceRows.value"
    :split-suggestions="dataTools.splitSuggestions.value"
    :split-preview-error="dataTools.splitPreviewError.value"
    :split-destination-label="dataTools.splitDestinationLabel.value"
    :split-picking="pickers.pickingSplitRange"
    :select-split-reference="pickers.selectSplitReference"
    :duplicate-count="dataTools.duplicateCount.value"
    :remove-duplicates-initial="dataTools.removeDuplicatesInitial.value"
    :remove-duplicates-is-table="dataTools.removeDuplicatesIsTable.value"
    :validation-initial="dataTools.validationInitial.value"
    :validation-suspended="pickers.pickingValidationRange"
    :select-validation-reference="pickers.selectValidationReference"
    :has-subtotals="dataTools.hasSubtotals.value"
    @close-sort="dataTools.closeSort"
    @sort="dataTools.applySort"
    @close-text-to-columns="dataTools.closeTextToColumns"
    @text-to-columns="dataTools.applyTextToColumns"
    @text-to-columns-draft-change="dataTools.updateTextToColumnsDraft"
    @close-remove-duplicates="dataTools.closeRemoveDuplicates"
    @remove-duplicates="dataTools.applyRemoveDuplicates"
    @remove-duplicates-draft-change="dataTools.updateRemoveDuplicatesDraft"
    @close-validation="dataTools.closeValidation"
    @validation="dataTools.applyValidation"
    @clear-validation="dataTools.clearValidation"
    @close-subtotal="dataTools.closeSubtotal"
    @subtotal="dataTools.applySubtotal"
    @remove-subtotals="dataTools.removeSubtotals"
  />
  <DuplicateErrorCheckOptionsDialog
    v-if="duplicateErrorOptionsVisible"
    :visible="true"
    :settings="duplicateCheckSettings"
    :ignored-count="ignoredDuplicateCount"
    @confirm="onConfirmDuplicateErrorOptions($event)"
    @close="onCloseDuplicateErrorOptions()"
  />
  <ConsolidateDialog
    v-if="dataTools.consolidateVisible.value"
    :visible="true"
    :initial="dataTools.consolidateDraft.value"
    :error="dataTools.consolidateError.value"
    :preview="dataTools.consolidatePreview.value"
    :busy="busy"
    :picking="pickers.pickingConsolidateRange"
    :select-source-reference="pickers.selectConsolidateSourceReference"
    @close="dataTools.closeConsolidate"
    @apply="dataTools.applyConsolidate"
    @draft-change="dataTools.updateConsolidateDraft"
    @pick-range="pickers.pickConsolidateRange()"
  />
  <FillNumberSequenceDialog
    v-if="dataTools.fillNumberSequenceVisible.value"
    :visible="true"
    :initial="dataTools.fillNumberSequenceInitial.value"
    :error="dataTools.fillError.value"
    @close="dataTools.closeFillTool"
    @apply="dataTools.applyFillNumberSequence"
  />
  <FillRankDialog
    v-if="dataTools.fillRankVisible.value"
    :visible="true"
    :initial="dataTools.fillRankInitial.value"
    :error="dataTools.fillError.value"
    :picking="pickers.pickingFillRankRange"
    :select-source-reference="pickers.selectFillRankSource"
    :select-destination-reference="pickers.selectFillRankDestination"
    @close="dataTools.closeFillTool"
    @apply="dataTools.applyFillRank"
  />
  <FillSeriesDialog
    v-if="dataTools.fillSeriesVisible.value"
    :visible="true"
    :initial="dataTools.fillSeriesInitial.value"
    :error="dataTools.fillError.value"
    @close="dataTools.closeFillTool"
    @apply="dataTools.applyFillSeries"
  />
  <FillBlanksDialog
    v-if="dataTools.fillBlanksVisible.value"
    :visible="true"
    :initial="dataTools.fillBlanksInitial.value"
    :error="dataTools.fillError.value"
    @close="dataTools.closeFillTool"
    @apply="dataTools.applyFillBlanks"
  />
  <FillTextDialog
    v-if="dataTools.fillTextVisible.value"
    :visible="true"
    :initial="dataTools.fillTextInitial.value"
    :error="dataTools.fillError.value"
    @close="dataTools.closeFillTool"
    @apply="dataTools.applyFillText"
  />
  <FillCurrentDateDialog
    v-if="dataTools.fillCurrentDateVisible.value"
    :visible="true"
    :initial="dataTools.fillCurrentDateInitial.value"
    :error="dataTools.fillError.value"
    :range-label="dataTools.fillRangeLabel.value"
    @close="dataTools.closeFillTool"
    @apply="dataTools.applyFillCurrentDate"
  />
  <DropdownListDialog
    v-if="dataTools.dropdownListVisible.value"
    :visible="true"
    :initial="dataTools.dropdownListInitial.value"
    :error="dataTools.dropdownListError.value"
    :suspended="pickers.pickingDropdownRange"
    :select-reference="pickers.selectDropdownReference"
    @close="dataTools.closeDropdownList"
    @apply="dataTools.applyDropdownList"
  />
  <LookupFillDialog
    v-if="dataTools.lookupFillVisible.value"
    :visible="true"
    :initial="dataTools.lookupFillDraft.value"
    :error="dataTools.lookupFillError.value"
    :preview="dataTools.lookupFillPreview.value"
    :source-columns="dataTools.sourceColumns.value"
    :target-columns="dataTools.targetColumns.value"
    :busy="busy"
    :picking="pickers.pickingLookupFillRange"
    @close="dataTools.closeLookupFill"
    @apply="dataTools.applyLookupFill"
    @draft-change="dataTools.updateLookupFillDraft"
    @pick-range="pickers.pickLookupFillRange($event)"
  />
  <DataComparisonDialog
    v-if="dataTools.comparisonVisible.value"
    :visible="true"
    :action="dataTools.comparisonAction.value"
    :initial="dataTools.comparisonDraft.value"
    :columns="dataTools.comparisonColumns.value"
    :error="dataTools.comparisonError.value"
    :busy="busy"
    :picking="pickers.pickingComparisonRange"
    @close="dataTools.closeComparison"
    @apply="dataTools.applyComparison"
    @draft-change="dataTools.updateComparisonDraft"
    @pick-range="pickers.pickComparisonRange($event)"
  />
  <DataTableDialog
    v-if="dataTools.simulationDialog.value === 'dataTable'"
    :visible="true"
    :initial="dataTools.dataTableDraft.value"
    :busy="dataTools.simulationBusy.value"
    :error="dataTools.simulationError.value"
    :result="dataTools.dataTablePreview.value"
    :suspended="pickers.pickingSimulationRange"
    :select-reference="pickers.selectSimulationReference"
    @close="dataTools.closeSimulation"
    @solve="dataTools.solveDataTable"
    @apply="dataTools.applyDataTable"
    @draft-change="dataTools.updateDataTableDraft"
  />
  <GoalSeekDialog
    v-if="dataTools.simulationDialog.value === 'goalSeek'"
    :visible="true"
    :initial="dataTools.goalSeekDraft.value"
    :busy="dataTools.simulationBusy.value"
    :error="dataTools.simulationError.value"
    :result="dataTools.simulationResult.value"
    :suspended="pickers.pickingSimulationRange"
    :select-reference="pickers.selectSimulationReference"
    @close="dataTools.closeSimulation"
    @solve="dataTools.solveGoalSeek"
    @apply="dataTools.applySimulation"
    @draft-change="dataTools.updateGoalSeekDraft"
  />
  <PlanningSolverDialog
    v-if="dataTools.simulationDialog.value === 'planning'"
    :visible="true"
    :initial="dataTools.planningDraft.value"
    :busy="dataTools.simulationBusy.value"
    :error="dataTools.simulationError.value"
    :result="dataTools.simulationResult.value"
    :suspended="pickers.pickingSimulationRange"
    :select-reference="pickers.selectSimulationReference"
    @close="dataTools.closeSimulation"
    @solve="dataTools.solvePlanning"
    @apply="dataTools.applySimulation"
    @draft-change="dataTools.updatePlanningDraft"
  />
  <DataProofreadingDialog
    v-if="dataTools.proofreadingVisible.value"
    :visible="true"
    :has-scanned="dataTools.proofreadingHasScanned.value"
    :draft="dataTools.proofreadingDraft.value"
    :issues="dataTools.proofreadingIssues.value"
    :selected-ids="dataTools.selectedProofreadingIssueIds.value"
    :busy="dataTools.proofreadingBusy.value"
    :error="dataTools.proofreadingError.value"
    :picking="pickers.pickingProofreadingRange"
    :select-reference="pickers.selectProofreadingReference"
    @close="dataTools.closeDataProofreading"
    @draft-change="dataTools.updateDataProofreadingDraft"
    @scan="dataTools.scanDataProofreadingResults"
    @selection-change="dataTools.setSelectedProofreadingIssueIds"
    @select-issue="dataTools.selectDataProofreadingIssue"
    @apply-issue="dataTools.applyDataProofreadingIssue"
    @apply-type="dataTools.applyDataProofreadingType"
    @apply-selected="dataTools.applySelectedDataProofreadingIssues"
    @ignore-issue="dataTools.ignoreDataProofreadingIssue"
    @ignore-type="dataTools.ignoreDataProofreadingType"
  />
  <DuplicateValuesDialog
    v-if="dataTools.duplicateValuesVisible.value"
    :visible="true"
    :mode="dataTools.duplicateValuesMode.value"
    :initial="dataTools.duplicateValuesDraft.value"
    :error="dataTools.duplicateValuesError.value"
    :busy="busy"
    :picking="pickers.pickingDuplicateRange"
    @close="dataTools.closeDuplicateValues"
    @apply="dataTools.applyDuplicateValues"
    @draft-change="dataTools.updateDuplicateValuesDraft"
    @pick-range="pickers.pickDuplicateRange()"
  />
  <AdvancedFilterDialog
    v-if="dataTools.advancedFilterVisible.value"
    :visible="true"
    :initial="dataTools.advancedFilterDraft.value"
    :error="dataTools.advancedFilterError.value"
    :busy="busy"
    :picking="pickers.advancedRangeField"
    @close="dataTools.closeAdvancedFilter"
    @apply="dataTools.applyAdvancedFilter"
    @draft-change="dataTools.updateAdvancedFilterDraft"
    @pick-range="pickers.pickAdvancedFilterRange($event)"
  />
  <FilterColumnPanel
    v-if="dataTools.filterState.value"
    v-bind="dataTools.filterState.value"
    :date-system="dateSystem"
    @sort="dataTools.sortFilterColumn"
    @sort-color="dataTools.sortFilterColumnColor"
    @open-sort="dataTools.openFilterSort"
    @apply="dataTools.applyColumnFilter"
    @clear="dataTools.clearColumnFilter"
    @update:settings="dataTools.updateFilterPanelSettings"
    @close="dataTools.closeColumnFilter"
  />
  <DataValidationFeedbackDialog
    v-if="modalValidationFeedback"
    :feedback="modalValidationFeedback"
    @retry="onRetryValidationInput()"
    @accept="onAcceptValidationInput()"
    @cancel="onCancelValidationInput()"
  />
  <SheetColumnStatisticsDialog
    v-if="statisticsRange"
    :sheet="activeSheet"
    :evaluator="activeSheetEvaluator"
    :range="statisticsRange"
    :locale="locale"
    @close="onCloseContextPanels()"
  />
  <SheetColumnChoiceDialog
    v-if="choiceAddress"
    :sheet="activeSheet"
    :evaluator="activeSheetEvaluator"
    :address="choiceAddress"
    :read-only="activeSheet.properties.protected"
    @choose="onChooseContextValue($event)"
    @close="onCloseContextPanels()"
  />
  <SheetContextFilterDialog
    v-if="contextFilterState"
    :options="contextFilterState.options"
    :applied-keys="contextFilterState.appliedKeys"
    :disabled="activeSheet.properties.protected"
    @apply="onConfirmContextFilter($event)"
    @close="onCloseContextPanels()"
  />
</template>
