<script setup lang="ts">
import { ConfigProvider } from "tdesign-vue-next/es/config-provider";
import type { GlobalConfigProvider } from "tdesign-vue-next/es/config-provider/type";
import enUS from "tdesign-vue-next/es/locale/en_US";
import { defineAsyncComponent, shallowRef, watch } from "vue";
import { fontSettingsVisible } from "../shared/cell-text/font-settings";
import { useAppI18n } from "../shared/i18n";
import SpreadsheetWorkspace from "./SpreadsheetWorkspace.vue";

const FontSettingsDialog = defineAsyncComponent(
  () => import("../shared/cell-text/FontSettingsDialog.vue"),
);

const { locale, t } = useAppI18n();
const tdesignLocale = shallowRef<GlobalConfigProvider>(enUS as unknown as GlobalConfigProvider);

watch(
  locale,
  async (nextLocale) => {
    if (nextLocale === "zh-CN") {
      const mod = await import("tdesign-vue-next/es/locale/zh_CN");
      if (locale.value === "zh-CN") {
        tdesignLocale.value = mod.default as unknown as GlobalConfigProvider;
      }
      return;
    }
    tdesignLocale.value = enUS as unknown as GlobalConfigProvider;
  },
  { immediate: true },
);
</script>

<template>
  <ConfigProvider :global-config="tdesignLocale">
    <main data-app-root :aria-label="t('app.workspace')" class="app-workspace">
      <SpreadsheetWorkspace />
      <FontSettingsDialog v-if="fontSettingsVisible" />
    </main>
  </ConfigProvider>
</template>

<style scoped lang="scss">
.app-workspace {
  width: 100%;
  min-height: 100dvh;
  background: var(--sheetcraft-surface-canvas);
  color: var(--sheetcraft-text-primary);
  isolation: isolate;
}
</style>
