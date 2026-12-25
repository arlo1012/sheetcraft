<script setup lang="ts">
import DialogSession from "../../shared/dialog/DialogSession.vue";
import { computed, defineAsyncComponent, type ComponentPublicInstance } from "vue";
import type {
  CellAddress,
  CellRange,
  Sheet,
  SheetEvaluator,
  Workbook,
} from "@sheetcraft/core/workbook";
import type { SheetPageSetup } from "@sheetcraft/core/page-setup";
import type { SheetWatermark } from "@sheetcraft/core/page-decoration";
import type { CellFormatChange } from "@sheetcraft/core/commands";
import type { SheetSearchFormat } from "@sheetcraft/core/search";
import type { CellStyleDefinition } from "@sheetcraft/core/cell-styles";
import type { PivotTableStyleDefinition } from "@sheetcraft/core/pivot-table-styles";
import type { TableStyleDefinition } from "@sheetcraft/core/table-styles";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import type { CellFormatTab } from "../../modules/cell-format/components/CellFormatDialog.vue";
import { formatConditionalFormatRanges } from "../../modules/conditional-formatting/conditional-formatting-ui";
import type { ConditionalFormatQuickRule } from "../../modules/conditional-formatting/components/ConditionalFormattingMenu.vue";
import type {
  ConditionalFormatManagerSheet,
  ConditionalFormatSheetChange,
} from "../../modules/conditional-formatting/conditional-format-manager-types";
import type { SheetConditionalFormatRule } from "@sheetcraft/core/conditional-formatting";
import type { useFormulaToolsController } from "../../modules/formula-tools/useFormulaToolsController";
import type { useFormulaEditorController } from "../../modules/formula-tools/useFormulaEditorController";
import type { useHyperlinksController } from "../../modules/hyperlinks/useHyperlinksController";
import type { useCellStylesController } from "../../modules/cell-styles/useCellStylesController";
import type { useTableStylesController } from "../../modules/table-styles/useTableStylesController";
import type { PageSetupTab } from "../../modules/page-layout/page-toolbar-actions";
import type { HeaderFooterEditTarget } from "../../modules/page-layout/header-footer-editor";
import type { TextBoxReferenceResolver } from "../../modules/sheet-drawings/textbox-reference-display";
import type WorkbookFindDialogType from "../../modules/workbook/components/WorkbookFindDialog.vue";
import type {
  WorkbookFindFormatMode,
  WorkbookFindMode,
  WorkbookFindNavigationActions,
  WorkbookFindOptions,
  WorkbookFindResult,
} from "../../modules/workbook/workbook-find-types";
import type { useWorkbookGoToController } from "../../modules/workbook/composables/useWorkbookGoToController";
import type {
  CellFormatSelection,
  ConditionalFormattingSelection,
} from "../composables/useSpreadsheetWorkspaceController";

const NamedRangesDialog = defineAsyncComponent(
  () => import("../../modules/formula-tools/components/NamedRangesDialog.vue"),
);
const CellFormatDialog = defineAsyncComponent(
  () => import("../../modules/cell-format/components/CellFormatDialog.vue"),
);
const CreateTableDialog = defineAsyncComponent(
  () => import("../../modules/table-styles/components/CreateTableDialog.vue"),
);
const TableSettingsDialog = defineAsyncComponent(
  () => import("../../modules/table-styles/components/TableSettingsDialog.vue"),
);
const ResizeTableDialog = defineAsyncComponent(
  () => import("../../modules/table-styles/components/ResizeTableDialog.vue"),
);
const CalculatedColumnDialog = defineAsyncComponent(
  () => import("../../modules/table-styles/components/CalculatedColumnDialog.vue"),
);
const HyperlinkDialog = defineAsyncComponent(
  () => import("../../modules/hyperlinks/components/HyperlinkDialog.vue"),
);
const NewCellStyleDialog = defineAsyncComponent(
  () => import("../../modules/cell-styles/components/NewCellStyleDialog.vue"),
);
const MergeCellStylesDialog = defineAsyncComponent(
  () => import("../../modules/cell-styles/components/MergeCellStylesDialog.vue"),
);
const NewTableStyleDialog = defineAsyncComponent(
  () => import("../../modules/table-styles/components/NewTableStyleDialog.vue"),
);
const ConditionalFormatManagerDialog = defineAsyncComponent(
  () =>
    import("../../modules/conditional-formatting/components/ConditionalFormatManagerDialog.vue"),
);
const FormulaFunctionBrowser = defineAsyncComponent(
  () => import("../../modules/formula-tools/components/FormulaFunctionBrowser.vue"),
);
const FormulaEditorDialog = defineAsyncComponent(
  () => import("../../modules/formula-tools/components/FormulaEditorDialog.vue"),
);
const EvaluateFormulaDialog = defineAsyncComponent(
  () => import("../../modules/formula-tools/components/EvaluateFormulaDialog.vue"),
);
const WorkbookFindDialog = defineAsyncComponent(
  () => import("../../modules/workbook/components/WorkbookFindDialog.vue"),
);
const PagePrintPreview = defineAsyncComponent(
  () => import("../../modules/page-layout/components/PagePrintPreview.vue"),
);
const WatermarkDialog = defineAsyncComponent(
  () => import("../../modules/page-decorations/components/WatermarkDialog.vue"),
);
const PageSetupDialog = defineAsyncComponent(
  () => import("../../modules/page-layout/components/PageSetupDialog.vue"),
);

type PrintSheetEntry = {
  sheet: Sheet;
  evaluator: SheetEvaluator;
  setup: SheetPageSetup;
};

type FindFormatDraft = {
  state: NonNullable<CellFormatSelection>["state"];
  borderState: NonNullable<CellFormatSelection>["borderState"];
};

const props = defineProps<{
  workbook: Workbook;
  activeSheet: Sheet;
  sheets: Sheet[];
  activeAddress: CellAddress;
  activeSelectionRange: CellRange;
  activeSheetEvaluator: SheetEvaluator;
  workbookRevision: number;
  workbookTheme: WorkbookTheme;
  locale: string;
  editSessionId: string;
  imageAssetUrls: ReadonlyMap<string, string>;
  decorationBusy: boolean;
  formulaTools: ReturnType<typeof useFormulaToolsController>;
  pickingNameRange: boolean;
  selectNameReference: (current: string) => Promise<string | undefined>;
  formulaInsertVisible: boolean;
  onInsertFunctionFromBar: (name: string) => void;
  onCloseFormulaInsert: () => void;
  formulaEditor: ReturnType<typeof useFormulaEditorController>;
  cellFormatSelection?: CellFormatSelection;
  cellFormatInitialTab: CellFormatTab;
  onConfirmCellFormat: (change: CellFormatChange) => void;
  onCloseCellFormat: () => void;
  tableActions: ReturnType<typeof useTableStylesController>;
  pickingTableRange: boolean;
  selectTableReference: (current: string) => Promise<string | undefined>;
  hyperlinkActions: ReturnType<typeof useHyperlinksController>;
  cellStyleActions: ReturnType<typeof useCellStylesController>;
  conditionalFormattingSelection?: ConditionalFormattingSelection;
  conditionalFormattingSheets: readonly ConditionalFormatManagerSheet[];
  conditionalFormatQuickRule?: ConditionalFormatQuickRule;
  selectConditionalFormatReference: (current: string) => Promise<string | undefined>;
  selectConditionalFormatValueReference: (current: string) => Promise<string | undefined>;
  onSaveConditionalFormats: (rules: SheetConditionalFormatRule[]) => void;
  onSaveConditionalFormatSheets: (changes: ConditionalFormatSheetChange[]) => void;
  onCloseConditionalFormatting: () => void;
  find: {
    mounted: boolean;
    visible: boolean;
    mode: WorkbookFindMode;
    replacement: string;
    replacementFormat?: SheetSearchFormat;
    replacementFormatSummary: string;
    query: string;
    history: readonly string[];
    options: WorkbookFindOptions;
    optionsExpanded: boolean;
    results: readonly WorkbookFindResult[];
    resultCount: number;
    hasSearchedAll: boolean;
    canSelectAll?: boolean;
    status: string;
    format?: SheetSearchFormat;
    formatSummary: string;
    formatDraft?: FindFormatDraft;
    formatTarget: "find" | "replace";
    pickingFormat: boolean;
    workbookGoTo: ReturnType<typeof useWorkbookGoToController>;
    setDialogRef: (el: Element | ComponentPublicInstance | null) => void;
    onUpdateQuery: (query: string) => void;
    onUpdateMode: (mode: WorkbookFindMode) => void;
    onUpdateReplacement: (replacement: string) => void;
    onUpdateOptions: (patch: Partial<WorkbookFindOptions>) => void;
    onUpdateExpanded: (expanded: boolean) => void;
    onFind: (direction: "forward" | "backward") => void;
    onFindAll: () => void;
    onReplace: () => void;
    onReplaceAll: () => void;
    onGoTo: WorkbookFindNavigationActions["locate"];
    onSelectGoToResult: WorkbookFindNavigationActions["selectGoToResult"];
    onSelectResult: WorkbookFindNavigationActions["selectFindResult"];
    onSelectAll?: () => void;
    onSelectAllGoTo?: () => void;
    onPickFormat: (mode: WorkbookFindFormatMode, target?: "find" | "replace") => void;
    onConfigureFormat: (target?: "find" | "replace") => void;
    onClearReplacementFormat: () => void;
    onClearFormat: () => void;
    onConfirmFormat: (change: CellFormatChange) => void;
    onCancelFormat: () => void;
    onClose: () => void;
    onClosed: () => void;
  };
  pageLayout: {
    printPreviewVisible: boolean;
    returnToPrintPreview: boolean;
    watermarkVisible: boolean;
    pageSetupVisible: boolean;
    displayedNoteKeys: ReadonlySet<string>;
    workbookPrintSheets: readonly PrintSheetEntry[];
    chartPrintSheetResolver?: (sheetId: string) => Sheet | undefined;
    textBoxReferenceResolver: TextBoxReferenceResolver;
    activePageSetup: SheetPageSetup;
    pageSetupTab: PageSetupTab;
    headerFooterTarget?: HeaderFooterEditTarget;
    pickingPageSetupRange: boolean;
    watermarkDialogValue?: SheetWatermark;
    selectPageSetupReference: (
      current: string,
      field: "printArea" | "titleColumns" | "bottomTitleRows" | "titleRows",
    ) => Promise<string | undefined>;
    onUpdatePrintPreviewVisible: (visible: boolean) => void;
    closeWatermark: () => void;
    closePageSetup: () => void;
    onOpenPrintPageSetup: () => void;
    onSaveCustomWatermark: (
      watermark: SheetWatermark,
      scope: "sheet" | "workbook",
      file?: File,
    ) => void;
    onSavePageSetup: (setup: SheetPageSetup) => void;
  };
}>();

const activeSheetName = computed(() => {
  void props.workbookRevision;
  return props.activeSheet.name;
});
const activeSheetProtected = computed(() => {
  void props.workbookRevision;
  return props.activeSheet.properties.protected;
});
const workbookDateSystem = computed(() => {
  void props.workbookRevision;
  return props.workbook.dateSystem;
});
const visibleHyperlinkSheets = computed(() => {
  void props.workbookRevision;
  return props.sheets
    .filter((sheet) => !sheet.properties.hidden)
    .map((sheet) => ({ id: sheet.id, name: sheet.name }));
});

export type { WorkbookFindDialogType };
</script>

<template>
  <NamedRangesDialog
    v-if="formulaTools.namesVisible.value"
    :edit-session-id="editSessionId"
    :suspended="pickingNameRange"
    :select-reference="selectNameReference"
    :ranges="formulaTools.namedRanges.value"
    :sheets="sheets"
    :active-sheet-id="activeSheet.id"
    :selection-reference="formulaTools.nameSelectionReference.value"
    @close="formulaTools.closeNames"
    @save="formulaTools.saveName"
    @delete="formulaTools.deleteName"
    @reorder="formulaTools.reorderNames"
  />
  <CellFormatDialog
    v-if="cellFormatSelection"
    :state="cellFormatSelection.state"
    :border-state="cellFormatSelection.borderState"
    :border-capabilities="cellFormatSelection.borderCapabilities"
    :merge-state="cellFormatSelection.mergeState"
    :sample-value="cellFormatSelection.sampleValue"
    :date-system="cellFormatSelection.dateSystem"
    :initial-tab="cellFormatInitialTab"
    @confirm="onConfirmCellFormat($event)"
    @cancel="onCloseCellFormat()"
  />
  <DialogSession :session="tableActions.createTarget.value" v-slot="{ session }">
    <CreateTableDialog
      v-if="tableActions.createInitial.value"
      :initial="tableActions.createInitial.value"
      :intent="session.intent"
      :error="tableActions.error.value"
      :suspended="pickingTableRange"
      :select-reference="selectTableReference"
      @confirm="session.confirm"
      @cancel="session.cancel"
    />
  </DialogSession>
  <DialogSession :session="tableActions.settingsTarget.value" v-slot="{ session }">
    <TableSettingsDialog
      :initial="session.initial"
      :error="tableActions.error.value"
      :suspended="pickingTableRange"
      :select-reference="selectTableReference"
      @confirm="session.confirm"
      @convert="session.convert"
      @cancel="session.cancel"
    />
  </DialogSession>
  <DialogSession :session="tableActions.resizeTarget.value" v-slot="{ session }">
    <ResizeTableDialog
      :initial="session.range"
      :error="tableActions.error.value"
      :suspended="pickingTableRange"
      :select-reference="selectTableReference"
      @confirm="session.confirm"
      @cancel="session.cancel"
    />
  </DialogSession>
  <DialogSession :session="tableActions.calculatedColumnTarget.value" v-slot="{ session }">
    <CalculatedColumnDialog
      :initial="session.initial"
      :table-name="session.tableName"
      :column-name="session.columnName"
      :range-label="session.rangeLabel"
      :anchor-label="session.anchorLabel"
      :error="tableActions.error.value"
      @confirm="session.confirm"
      @cancel="session.cancel"
    />
  </DialogSession>
  <DialogSession :session="hyperlinkActions.dialog.value" v-slot="{ session }">
    <HyperlinkDialog
      :draft="session.initial"
      :error="hyperlinkActions.error.value"
      :names="hyperlinkActions.names.value"
      :recent-emails="hyperlinkActions.recentEmails.value"
      :current-sheet-name="activeSheetName"
      :sheets="visibleHyperlinkSheets"
      @confirm="session.confirm"
      @remove="session.remove"
      @cancel="session.cancel"
    />
  </DialogSession>
  <NewCellStyleDialog
    v-if="cellStyleActions.styleDraft.value"
    :style-definition="cellStyleActions.styleDraft.value.style"
    :initial-style="cellStyleActions.styleDraft.value.initialStyle"
    :error="cellStyleActions.error.value"
    :existing-names="
      cellStyleActions.customStyles.value.map((style: CellStyleDefinition) => style.name)
    "
    :date-system="workbookDateSystem"
    @confirm="cellStyleActions.saveStyle"
    @cancel="cellStyleActions.close"
  />
  <MergeCellStylesDialog
    v-if="cellStyleActions.mergeOpen.value"
    :styles="cellStyleActions.importedStyles.value"
    :loading="cellStyleActions.mergeLoading.value"
    :error="cellStyleActions.error.value"
    @select-file="cellStyleActions.importMergeFile"
    @confirm="cellStyleActions.mergeStyles"
    @cancel="cellStyleActions.close"
  />
  <NewTableStyleDialog
    v-if="tableActions.styleDraft.value"
    :style-definition="tableActions.styleDraft.value.style"
    :existing-names="
      tableActions.customStyles.value.map((style: TableStyleDefinition) => style.name)
    "
    :default-style-id="tableActions.defaultStyleId.value"
    :date-system="workbookDateSystem"
    @confirm="tableActions.confirmStyle"
    @cancel="tableActions.close"
  />
  <NewTableStyleDialog
    v-if="tableActions.pivotStyleDraft.value"
    kind="pivot"
    :style-definition="tableActions.pivotStyleDraft.value.style"
    :existing-names="
      tableActions.customPivotStyles.value.map((style: PivotTableStyleDefinition) => style.name)
    "
    :default-style-id="tableActions.defaultPivotStyleId.value"
    :date-system="workbookDateSystem"
    @confirm-pivot="tableActions.confirmPivotStyle"
    @cancel="tableActions.close"
  />
  <ConditionalFormatManagerDialog
    v-if="conditionalFormattingSelection"
    :rules="conditionalFormattingSelection.rules"
    :selection-ranges="formatConditionalFormatRanges([conditionalFormattingSelection.range])"
    :sheets="conditionalFormattingSheets"
    :sheet-id="conditionalFormattingSelection.sheetId"
    :create-kind="conditionalFormatQuickRule"
    :sample-value="conditionalFormattingSelection.sampleValue"
    :date-system="workbookDateSystem"
    :select-reference="selectConditionalFormatReference"
    :select-value-reference="selectConditionalFormatValueReference"
    @save="onSaveConditionalFormats($event)"
    @save-sheets="onSaveConditionalFormatSheets($event)"
    @close="onCloseConditionalFormatting()"
  />
  <FormulaFunctionBrowser
    v-if="formulaInsertVisible"
    :recent-functions="formulaTools.recentFunctions.value"
    :edit-session-id="editSessionId"
    @insert-function="onInsertFunctionFromBar($event)"
    @close="onCloseFormulaInsert()"
  />
  <FormulaEditorDialog
    v-if="formulaEditor.visible.value"
    :value="formulaEditor.value.value"
    :target-label="formulaEditor.targetLabel.value"
    :preview-value="formulaEditor.previewValue.value"
    :edit-session-id="editSessionId"
    :recent-functions="formulaTools.recentFunctions.value"
    :error="formulaEditor.error.value"
    @change="formulaEditor.change"
    @composing="formulaEditor.composing"
    @confirm="formulaEditor.confirm"
    @close="formulaEditor.close"
  />
  <WorkbookFindDialog
    v-if="find.mounted"
    :ref="find.setDialogRef"
    :mode="find.mode"
    :replacement="find.replacement"
    :replacement-format="find.replacementFormat"
    :replacement-format-summary="find.replacementFormatSummary"
    :go-to-results="find.workbookGoTo.results.value"
    :go-to-result-count="find.workbookGoTo.resultCount.value"
    :go-to-can-select-all="find.workbookGoTo.canSelectAll.value"
    :go-to-status="find.workbookGoTo.status.value"
    :visible="find.visible"
    :query="find.query"
    :navigation-actions="{
      locate: find.onGoTo,
      selectFindResult: find.onSelectResult,
      selectGoToResult: find.onSelectGoToResult,
      selectAllFindResults: find.onSelectAll,
      selectAllGoToResults: find.onSelectAllGoTo,
    }"
    :history="find.history"
    :options="find.options"
    :expanded="find.optionsExpanded"
    :results="find.results"
    :has-searched-all="find.hasSearchedAll"
    :can-select-all="find.canSelectAll"
    :result-count="find.resultCount"
    :status="find.status"
    :format-summary="find.formatSummary"
    :format="find.format"
    @update-query="find.onUpdateQuery"
    @update-mode="find.onUpdateMode"
    @update-replacement="find.onUpdateReplacement"
    @update-options="find.onUpdateOptions"
    @update-expanded="find.onUpdateExpanded"
    @find="find.onFind($event)"
    @find-all="find.onFindAll"
    @select-all="find.onSelectAll?.()"
    @select-all-go-to="find.onSelectAllGoTo?.()"
    @replace="find.onReplace"
    @replace-all="find.onReplaceAll"
    @pick-format="find.onPickFormat($event, 'find')"
    @configure-format="find.onConfigureFormat()"
    @configure-replacement-format="find.onConfigureFormat('replace')"
    @pick-replacement-format="find.onPickFormat($event, 'replace')"
    @clear-replacement-format="find.onClearReplacementFormat()"
    @clear-format="find.onClearFormat()"
    @close="find.onClose()"
    @closed="find.onClosed()"
  />
  <CellFormatDialog
    v-if="find.formatDraft"
    :state="find.formatDraft.state"
    :border-state="find.formatDraft.borderState"
    :border-capabilities="{ innerHorizontal: false, innerVertical: false }"
    :sample-value="(find.formatTarget === 'replace' ? find.replacement : find.query) || 'Aa'"
    initial-tab="font"
    @confirm="find.onConfirmFormat($event)"
    @cancel="find.onCancelFormat()"
  />
  <PagePrintPreview
    v-if="pageLayout.printPreviewVisible || pageLayout.returnToPrintPreview"
    :visible="pageLayout.printPreviewVisible"
    @update:visible="pageLayout.onUpdatePrintPreviewVisible($event)"
    :displayed-note-keys="pageLayout.displayedNoteKeys"
    :workbook-sheets="pageLayout.workbookPrintSheets"
    :selection="activeSelectionRange"
    :setup-disabled="activeSheetProtected"
    @page-setup="pageLayout.onOpenPrintPageSetup()"
    :theme="workbookTheme"
    :sheet="activeSheet"
    :evaluator="activeSheetEvaluator"
    :resolve-chart-sheet="pageLayout.chartPrintSheetResolver"
    :workbook="workbook"
    :text-box-reference-resolver="pageLayout.textBoxReferenceResolver"
    :setup="pageLayout.activePageSetup"
    :workbook-revision="workbookRevision"
    :image-asset-urls="imageAssetUrls"
    :locale="locale"
    :date-system="workbookDateSystem"
    file-name="workbook.xlsx"
  />
  <WatermarkDialog
    v-if="pageLayout.watermarkVisible"
    :close="pageLayout.closeWatermark"
    :watermark="pageLayout.watermarkDialogValue"
    :image-asset-urls="imageAssetUrls"
    :busy="decorationBusy"
    @save="pageLayout.onSaveCustomWatermark"
  />
  <PageSetupDialog
    v-if="pageLayout.pageSetupVisible"
    :close="pageLayout.closePageSetup"
    :setup="pageLayout.activePageSetup"
    :initial-tab="pageLayout.pageSetupTab"
    :header-footer-target="pageLayout.headerFooterTarget"
    :sheet-name="activeSheetName"
    file-name="workbook.xlsx"
    :suspended="pageLayout.pickingPageSetupRange"
    :select-reference="pageLayout.selectPageSetupReference"
    @confirm="pageLayout.onSavePageSetup"
  />
  <EvaluateFormulaDialog
    v-if="formulaTools.evaluateDialogVisible.value"
    :visible="formulaTools.evaluateDialogVisible.value"
    :workbook="workbook"
    :sheet-id="activeSheet.id"
    :address="activeAddress"
    :revision="workbookRevision"
    :evaluator="activeSheetEvaluator"
    :edit-session-id="editSessionId"
    @close="formulaTools.closeEvaluateFormula()"
  />
</template>
