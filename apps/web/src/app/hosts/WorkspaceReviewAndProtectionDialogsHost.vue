<script setup lang="ts">
import ActivePanel from "../../shared/tabs/ActivePanel.vue";
import { computed, defineAsyncComponent } from "vue";
import type { Sheet } from "@sheetcraft/core/workbook";
import type { useProtectionController } from "../../modules/review-tools/useProtectionController";
import type { useTextReviewController } from "../../modules/review-tools/useTextReviewController";
import type { useWordProofreading } from "../../modules/text-proofreading/useWordProofreading";
import type { useWorkbookXlsxActions } from "../../modules/workbook-xlsx/useWorkbookXlsxActions";

const DocumentPasswordDialog = defineAsyncComponent(
  () => import("../../modules/workbook-xlsx/components/DocumentPasswordDialog.vue"),
);
const WordReviewDialog = defineAsyncComponent(
  () => import("../../modules/text-proofreading/components/WordReviewDialog.vue"),
);
const WordDictionaryDialog = defineAsyncComponent(
  () => import("../../modules/text-proofreading/components/WordDictionaryDialog.vue"),
);
const TextReviewDialog = defineAsyncComponent(
  () => import("../../modules/review-tools/components/TextReviewDialog.vue"),
);
const SheetProtectionDialog = defineAsyncComponent(
  () => import("../../modules/review-tools/components/SheetProtectionDialog.vue"),
);
const EditableRangesDialog = defineAsyncComponent(
  () => import("../../modules/review-tools/components/EditableRangesDialog.vue"),
);
const WorkbookProtectionDialog = defineAsyncComponent(
  () => import("../../modules/review-tools/components/WorkbookProtectionDialog.vue"),
);
const UnlockRangeDialog = defineAsyncComponent(
  () => import("../../modules/review-tools/components/UnlockRangeDialog.vue"),
);

const props = defineProps<{
  encryptDocumentVisible: boolean;
  xlsxBusy: boolean;
  onExportEncryptedDocument: (password: string) => void;
  onCloseEncryptDocument: () => void;
  xlsxActions: ReturnType<typeof useWorkbookXlsxActions>;
  wordProofreading: ReturnType<typeof useWordProofreading>;
  textReview?: ReturnType<typeof useTextReviewController>;
  activeSheet: Sheet;
  workbookRevision?: number;
  hasStructurePassword: boolean;
  protectionActions: ReturnType<typeof useProtectionController>;
  pickingProtectionRange: boolean;
  selectProtectionReference: (current: string) => Promise<string | undefined>;
}>();

const activeSheetProtected = computed(() => {
  void props.workbookRevision;
  return props.activeSheet.properties.protected;
});
</script>

<template>
  <DocumentPasswordDialog
    v-if="encryptDocumentVisible"
    mode="encrypt"
    :busy="xlsxBusy"
    @submit="onExportEncryptedDocument($event)"
    @close="onCloseEncryptDocument()"
  />
  <DocumentPasswordDialog
    v-if="xlsxActions.passwordRequired.value"
    mode="decrypt"
    :busy="xlsxBusy"
    :incorrect="xlsxActions.passwordError.value"
    @submit="xlsxActions.submitPassword"
    @close="xlsxActions.cancel"
  />
  <WordReviewDialog
    v-if="wordProofreading.panel.value === 'review'"
    :controller="wordProofreading"
  />
  <WordDictionaryDialog
    v-if="wordProofreading.panel.value !== undefined && wordProofreading.panel.value !== 'review'"
    :controller="wordProofreading"
  />
  <TextReviewDialog
    v-if="textReview?.mode.value === 'spelling'"
    v-model:scope="textReview.scope.value"
    v-model:language="textReview.language.value"
    :cells="textReview.cells.value"
    :result="textReview.result.value"
    :busy="textReview.busy.value"
    :error="textReview.error.value"
    :skipped="textReview.skipped.value"
    @run="textReview.run"
    @close="textReview.close"
    @replace="textReview.replace"
    @ignore="textReview.ignore"
  />
  <ActivePanel :name="protectionActions.dialog.value">
    <template #sheet>
      <SheetProtectionDialog
        :protected="activeSheetProtected"
        :configuration="protectionActions.configuration.value"
        :error="protectionActions.error.value"
        @close="protectionActions.close"
        @save="protectionActions.save"
      />
    </template>
    <template #ranges>
      <EditableRangesDialog
        :configuration="protectionActions.configuration.value"
        :suspended="pickingProtectionRange"
        :select-reference="selectProtectionReference"
        :selection="protectionActions.selection.value"
        :read-only="activeSheetProtected"
        :error="protectionActions.error.value"
        @close="protectionActions.close"
        @save="protectionActions.save"
        @protect="protectionActions.protectWithRanges"
        @unlock="protectionActions.requestRangeUnlock"
      />
    </template>
    <template #workbook>
      <WorkbookProtectionDialog
        :protected="protectionActions.structureProtected.value"
        :has-password="hasStructurePassword"
        :error="protectionActions.error.value"
        @close="protectionActions.close"
        @save="protectionActions.save(undefined, $event)"
      />
    </template>
    <template #unlock>
      <UnlockRangeDialog
        :range-name="protectionActions.unlockRangeName.value"
        :error="protectionActions.error.value"
        @close="protectionActions.close"
        @unlock="protectionActions.unlock"
      />
    </template>
  </ActivePanel>
</template>
