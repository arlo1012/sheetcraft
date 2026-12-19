<script setup lang="ts">
import { Download, FileSearch, Upload } from "lucide-vue-next";
import { defineAsyncComponent, ref, useId } from "vue";
import { useAppI18n } from "../../../shared/i18n";
import MenuItem from "../../../shared/menu/MenuItem.vue";
import MenuSeparator from "../../../shared/menu/MenuSeparator.vue";
import { useXlsmInspectionMessages } from "../xlsm-inspection-messages";

const XlsmInspectionDialog = defineAsyncComponent(() => import("./XlsmInspectionDialog.vue"));

const props = defineProps<{ busy: boolean; disabled: boolean }>();
const emit = defineEmits<{
  close: [];
  importXlsx: [file: File];
  exportXlsx: [];
}>();
const { t } = useAppI18n();
const inspectionMessages = useXlsmInspectionMessages();
const fileInputId = `xlsx-file-input-${useId()}`;
const input = ref<HTMLInputElement>();
const inspectionVisible = ref(false);

function onFileChange(event: Event): void {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  target.value = "";
  if (file) emit("importXlsx", file);
}

function chooseFile(): void {
  if (props.disabled || props.busy) return;
  emit("close");
  input.value?.click();
}

function exportFile(): void {
  if (props.disabled || props.busy) return;
  emit("close");
  emit("exportXlsx");
}

function inspectFile(): void {
  if (props.disabled || props.busy) return;
  emit("close");
  inspectionVisible.value = true;
}
</script>

<template>
  <li hidden role="none">
    <input
      :id="fileInputId"
      name="workbook-import-xlsx"
      ref="input"
      type="file"
      accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      hidden
      tabindex="-1"
      :aria-label="t('xlsx.actions.selectFile')"
      data-xlsx-file-input
      @change="onFileChange"
    />
  </li>
  <MenuSeparator data-xlsx-actions />
  <MenuItem :disabled="disabled || busy" data-xlsx-import @select="chooseFile">
    <template #icon><Upload :size="15" /></template>
    {{ t("xlsx.actions.import") }}
  </MenuItem>
  <MenuItem :disabled="disabled || busy" data-xlsm-inspect @select="inspectFile">
    <template #icon><FileSearch :size="15" /></template>
    {{ inspectionMessages.open }}
  </MenuItem>
  <MenuItem :disabled="disabled || busy" data-xlsx-export @select="exportFile">
    <template #icon><Download :size="15" /></template>
    {{ t("xlsx.actions.export") }}
  </MenuItem>
  <XlsmInspectionDialog v-if="inspectionVisible" v-model:visible="inspectionVisible" />
</template>
