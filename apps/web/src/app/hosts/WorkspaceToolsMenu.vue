<script setup lang="ts">
import { Files, Puzzle, Sparkles, SquareCode, Users } from "lucide-vue-next";
import { useAppI18n } from "../../shared/i18n";
import MenuItem from "../../shared/menu/MenuItem.vue";
import MenuSeparator from "../../shared/menu/MenuSeparator.vue";
import type { WorkspaceTool } from "./WorkspaceToolsHost.vue";
defineProps<{ includeDocuments: boolean }>();
const emit = defineEmits<{ open: [tool: WorkspaceTool] }>();
const { t } = useAppI18n();
</script>
<template>
  <MenuSeparator />
  <MenuItem
    v-if="includeDocuments"
    data-workspace-tool="documents"
    @select="emit('open', 'documents')"
  >
    <template #icon><Files :size="15" /></template>
    {{ t("extensions.documents") }}
  </MenuItem>
  <MenuItem data-workspace-tool="extensions" @select="emit('open', 'extensions')">
    <template #icon><Puzzle :size="15" /></template>
    {{ t("extensions.title") }}
  </MenuItem>
  <MenuItem data-workspace-tool="automation" @select="emit('open', 'automation')">
    <template #icon><SquareCode :size="15" /></template>
    {{ t("extensions.automation") }}
  </MenuItem>
  <MenuItem data-workspace-tool="assistant" @select="emit('open', 'assistant')">
    <template #icon><Sparkles :size="15" /></template>
    {{ t("extensions.assistant") }}
  </MenuItem>
  <MenuItem data-workspace-tool="collaboration" @select="emit('open', 'collaboration')">
    <template #icon><Users :size="15" /></template>
    {{ t("extensions.collaboration") }}
  </MenuItem>
</template>
