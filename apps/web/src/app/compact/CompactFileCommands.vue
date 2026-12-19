<script setup lang="ts">
import { Save, FileDown, FileUp, FolderOpen } from "lucide-vue-next";
import MenuItem from "../../shared/menu/MenuItem.vue";
import MenuSeparator from "../../shared/menu/MenuSeparator.vue";
import { useAppI18n } from "../../shared/i18n";
const emit = defineEmits<{ save: []; open: []; backup: []; documents: [] }>();
const { t } = useAppI18n();
</script>
<template>
  <MenuItem data-workbook-file="save" data-compact-file @select="emit('save')">
    <template #icon><Save :size="15" /></template>{{ t("persistence.save") }}
  </MenuItem>
  <MenuItem data-workspace-tool="documents" @select="emit('documents')">
    <template #icon><FolderOpen :size="15" /></template>{{ t("extensions.documents") }}
  </MenuItem>
  <MenuSeparator />
  <MenuItem data-workbook-file="import" @select="emit('open')">
    <template #icon><FileUp :size="15" /></template>{{ t("persistence.importJson") }}
  </MenuItem>
  <MenuItem data-workbook-file="export" @select="emit('backup')">
    <template #icon><FileDown :size="15" /></template>{{ t("persistence.exportJson") }}
  </MenuItem>
</template>
