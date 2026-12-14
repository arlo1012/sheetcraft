<script setup lang="ts">
import { Download, Upload } from "lucide-vue-next";
import { ref, useId } from "vue";
import { useAppI18n, type MessageKey, type MessageParams } from "../../../shared/i18n";
import MenuItem from "../../../shared/menu/MenuItem.vue";
import MenuSeparator from "../../../shared/menu/MenuSeparator.vue";

const props = defineProps<{ busy: boolean; disabled: boolean }>();
const emit = defineEmits<{
  close: [];
  importCsv: [file: File];
  exportCsv: [];
  exportTsv: [];
}>();
const { t } = useAppI18n();
const fileInputId = `csv-file-input-${useId()}`;
const input = ref<HTMLInputElement>();

function tr(key: string, params?: MessageParams): string {
  return t(key as unknown as MessageKey, params);
}

function onFileChange(event: Event): void {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  target.value = "";
  if (file) emit("importCsv", file);
}

function chooseFile(): void {
  if (props.disabled || props.busy) return;
  emit("close");
  input.value?.click();
}

function exportFile(format: "csv" | "tsv"): void {
  if (props.disabled || props.busy) return;
  emit("close");
  if (format === "tsv") emit("exportTsv");
  else emit("exportCsv");
}
</script>

<template>
  <li hidden role="none">
    <input
      :id="fileInputId"
      ref="input"
      name="workbook-import-csv"
      type="file"
      accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
      hidden
      tabindex="-1"
      :aria-label="tr('csv.actions.import')"
      data-csv-file-input
      @change="onFileChange"
    />
  </li>
  <MenuSeparator data-csv-actions />
  <MenuItem :disabled="disabled || busy" data-csv-import @select="chooseFile">
    <template #icon><Upload :size="15" /></template>
    {{ tr("csv.actions.import") }}
  </MenuItem>
  <MenuItem :disabled="disabled || busy" data-csv-export-csv @select="exportFile('csv')">
    <template #icon><Download :size="15" /></template>
    {{ tr("csv.actions.exportCsv") }}
  </MenuItem>
  <MenuItem :disabled="disabled || busy" data-csv-export-tsv @select="exportFile('tsv')">
    <template #icon><Download :size="15" /></template>
    {{ tr("csv.actions.exportTsv") }}
  </MenuItem>
</template>
