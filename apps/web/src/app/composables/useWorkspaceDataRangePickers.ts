import { computed, onScopeDispose, reactive, shallowRef, watch, type Ref } from "vue";
import type { Sheet, Workbook } from "@sheetcraft/core/workbook";
import { useAppI18n, type MessageKey } from "../../shared/i18n";
import { bindRangePicker } from "../range-picker-binding";
import type { useDataToolsController } from "../../modules/data-tools/useDataToolsController";
import {
  useRangeReferencePicker,
  type RangeReferenceSelectionOptions,
} from "../../shared/range-reference/useRangeReferencePicker";

type DataToolsController = ReturnType<typeof useDataToolsController>;

type WorkspaceDataRangePickersOptions = {
  getWorkbook: () => Workbook;
  getActiveSheet: () => Sheet;
  getWorkbookGeneration: () => number;
  selectSheet: (sheetId: string) => void;
  editSessionId: string;
  dataTools: DataToolsController;
  duplicateErrorOptionsVisible: Ref<boolean>;
};

/** Owns the range-reference pickers and modal-open coordination for all Data Tools dialogs. */
export function useWorkspaceDataRangePickers(options: WorkspaceDataRangePickersOptions) {
  const { dataTools } = options;
  const {
    simulationDialog,
    proofreadingVisible,
    fillNumberSequenceVisible,
    fillRankVisible,
    fillSeriesVisible,
    fillBlanksVisible,
    fillTextVisible,
    fillCurrentDateVisible,
    textToColumnsVisible: dataTextToColumnsVisible,
    validationVisible: dataValidationVisible,
    advancedFilterVisible: dataAdvancedFilterVisible,
    advancedFilterDraft: dataAdvancedFilterDraft,
    duplicateValuesVisible,
    duplicateValuesDraft,
    comparisonVisible,
    comparisonDraft,
    lookupFillVisible,
    lookupFillDraft,
    dropdownListVisible,
    consolidateVisible,
    consolidateDraft,
  } = dataTools;

  const { t } = useAppI18n();
  const picker = useRangeReferencePicker(() => options.getActiveSheet().name);
  type AdvancedField = "listRange" | "criteriaRange" | "destination";
  type Dialog = Readonly<Ref<unknown>>;
  type Request = {
    owner: Dialog;
    dialog: unknown;
    key: string;
    title?: MessageKey;
    hint?: MessageKey;
    editSessionId?: string;
    field?: AdvancedField;
  };
  const pending = shallowRef<Request>();
  let sequence = 0;

  // Only one data dialog can own the grid. Close it synchronously so a
  // confirmation awaiting its microtask cannot commit into a new dialog.
  function cancel() {
    pending.value = undefined;
    picker.cancel();
  }
  watch([options.getWorkbook, options.getWorkbookGeneration], cancel, { flush: "sync" });
  watch(
    () => pending.value?.owner.value,
    (dialog) => {
      if (pending.value && pending.value.dialog !== dialog) cancel();
    },
    { flush: "sync" },
  );
  onScopeDispose(cancel);

  async function select(
    owner: Dialog,
    key: string,
    current: string,
    settings: RangeReferenceSelectionOptions & {
      restoreSheet?: boolean;
      title?: MessageKey;
      hint?: MessageKey;
      field?: AdvancedField;
      apply?: (value: string) => void;
    } = {},
  ): Promise<string | undefined> {
    if (!owner.value) return;
    const workbook = options.getWorkbook();
    const sheetId = options.getActiveSheet().id;
    const request: Request = {
      owner,
      dialog: owner.value,
      key: `${key}-${++sequence}`,
      title: settings.title,
      hint: settings.hint,
      field: settings.field,
      editSessionId:
        owner === consolidateVisible || owner === lookupFillVisible
          ? undefined
          : options.editSessionId,
    };
    pending.value = request;
    const value = await picker.selectReference(current, settings);
    if (pending.value !== request) return;
    pending.value = undefined;
    if (
      settings.restoreSheet &&
      sheetId !== options.getActiveSheet().id &&
      workbook.sheets.has(sheetId)
    )
      options.selectSheet(sheetId);
    if (value !== undefined) settings.apply?.(value);
    return value;
  }

  const activeDataRangePicker = computed(() => {
    const request = pending.value;
    if (!request || !picker.active.value) return;
    return bindRangePicker(request.key, picker, {
      title: request.title && t(request.title),
      hint: request.hint && t(request.hint),
      editSessionId: request.editSessionId,
      actions: {
        confirm: () => {
          if (pending.value === request) picker.confirm();
        },
        cancel: () => {
          if (pending.value === request) picker.cancel();
        },
      },
    });
  });

  const picking = (owner: Dialog) =>
    computed(() => pending.value?.owner === owner && picker.active.value);
  const pickers = reactive({
    pickingSimulationRange: picking(simulationDialog),
    selectSimulationReference: (
      current: string,
      selection: RangeReferenceSelectionOptions = { singleCell: true },
    ) => select(simulationDialog, "simulation", current, { ...selection, restoreSheet: true }),
    pickingProofreadingRange: picking(proofreadingVisible),
    selectProofreadingReference: (current: string) =>
      select(proofreadingVisible, "proofreading", current, { restoreSheet: true }),
    pickingSplitRange: picking(dataTextToColumnsVisible),
    selectSplitReference: (
      current: string,
      selection: RangeReferenceSelectionOptions = { singleCell: true },
    ) => select(dataTextToColumnsVisible, "split", current, { ...selection, restoreSheet: true }),
    pickingValidationRange: picking(dataValidationVisible),
    selectValidationReference: (
      current: string,
      selection: RangeReferenceSelectionOptions = { singleCell: true },
    ) =>
      select(dataValidationVisible, "validation", current, {
        ...selection,
        restoreSheet: true,
        title: selection.singleCell ? "dataTools.validation.selectCell" : undefined,
        hint: selection.singleCell ? "dataTools.validation.selectCellHint" : undefined,
      }),
    pickingDropdownRange: picking(dropdownListVisible),
    selectDropdownReference: (current: string) =>
      select(dropdownListVisible, "dropdown", current, {
        restoreSheet: true,
        title: "dataTools.dropdown.title",
      }),
    pickingFillRankRange: picking(fillRankVisible),
    selectFillRankSource: (current: string) =>
      select(fillRankVisible, "fill-rank", current, {
        restoreSheet: true,
        title: "dataTools.fill.pickRankSource",
      }),
    selectFillRankDestination: (current: string) =>
      select(fillRankVisible, "fill-rank", current, {
        restoreSheet: true,
        singleCell: true,
        title: "dataTools.fill.pickRankDestination",
      }),
    advancedRangeField: computed(() => pending.value?.field),
    async pickAdvancedFilterRange(field: AdvancedField) {
      await select(
        dataAdvancedFilterVisible,
        "advanced-filter",
        dataAdvancedFilterDraft.value[field],
        {
          field,
          apply: (value) =>
            dataTools.updateAdvancedFilterDraft({
              ...dataAdvancedFilterDraft.value,
              [field]: value,
            }),
        },
      );
    },
    pickingDuplicateRange: picking(duplicateValuesVisible),
    async pickDuplicateRange() {
      await select(duplicateValuesVisible, "duplicate", duplicateValuesDraft.value.range, {
        apply: (range) =>
          dataTools.updateDuplicateValuesDraft({ ...duplicateValuesDraft.value, range }),
      });
    },
    pickingComparisonRange: picking(comparisonVisible),
    async pickComparisonRange(field: "firstRange" | "secondRange") {
      await select(comparisonVisible, "comparison", comparisonDraft.value[field], {
        apply: (value) =>
          dataTools.updateComparisonDraft({ ...comparisonDraft.value, [field]: value }),
      });
    },
    pickingLookupFillRange: picking(lookupFillVisible),
    async pickLookupFillRange(field: "sourceRange" | "targetRange") {
      await select(lookupFillVisible, "lookup-fill", lookupFillDraft.value[field], {
        title: "dataTools.lookupFill.title",
        apply: (value) =>
          dataTools.updateLookupFillDraft({ ...lookupFillDraft.value, [field]: value }),
      });
    },
    pickingConsolidateRange: picking(consolidateVisible),
    selectConsolidateSourceReference: (current: string) =>
      select(consolidateVisible, "consolidate", current, { title: "dataTools.consolidate.title" }),
    async pickConsolidateRange() {
      await select(consolidateVisible, "consolidate", consolidateDraft.value.destination, {
        singleCell: true,
        title: "dataTools.consolidate.title",
        apply: (destination) =>
          dataTools.updateConsolidateDraft({ ...consolidateDraft.value, destination }),
      });
    },
  });

  const blocksGrid = (owner: Dialog) => Boolean(owner.value) && owner !== pending.value?.owner;
  const dataToolsModalOpen = computed(
    () =>
      blocksGrid(simulationDialog) ||
      blocksGrid(proofreadingVisible) ||
      fillNumberSequenceVisible.value ||
      blocksGrid(fillRankVisible) ||
      fillSeriesVisible.value ||
      fillBlanksVisible.value ||
      fillTextVisible.value ||
      fillCurrentDateVisible.value ||
      options.duplicateErrorOptionsVisible.value ||
      dataTools.sortVisible.value ||
      blocksGrid(dataTextToColumnsVisible) ||
      dataTools.removeDuplicatesVisible.value ||
      blocksGrid(dataValidationVisible) ||
      dataTools.subtotalVisible.value ||
      blocksGrid(dataAdvancedFilterVisible) ||
      blocksGrid(duplicateValuesVisible) ||
      blocksGrid(comparisonVisible) ||
      blocksGrid(lookupFillVisible) ||
      blocksGrid(dropdownListVisible) ||
      blocksGrid(consolidateVisible),
  );

  return { pickers, dataToolsModalOpen, activeDataRangePicker };
}
