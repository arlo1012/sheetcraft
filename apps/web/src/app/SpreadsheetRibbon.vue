<script setup lang="ts">
import { onBeforeUpdate, ref, useTemplateRef } from "vue";
import { useAppI18n } from "../shared/i18n";
import LocaleSwitcher from "./LocaleSwitcher.vue";
import RibbonTab from "./RibbonTab.vue";
import {
  useRibbonNavigation,
  type RibbonCategory,
  type RibbonNavigationProps,
} from "./composables/useRibbonNavigation";

const props = defineProps<
  RibbonNavigationProps & {
    editSessionId?: string;
    prefetchFormulas?: () => void;
  }
>();

const { t } = useAppI18n();
const {
  tabId,
  activeCategory,
  openProofreading,
  closeProofreading,
  openDataTools,
  onCategoryKeydown,
} = useRibbonNavigation(props, useTemplateRef<HTMLElement>("tabList"));

type PanelSlots = {
  [Name in RibbonCategory as `${Name}-tools`]?: (navigation: {
    openDataTools: () => void;
    openProofreading: () => void;
    close: () => void;
  }) => unknown;
};

const slots = defineSlots<
  PanelSlots & {
    "file-actions"?: () => unknown;
    "quick-actions"?: () => unknown;
    recovery?: () => unknown;
  }
>();
const expanded = ref(false);
onBeforeUpdate(() => {
  if (!slots["quick-actions"]) expanded.value = false;
});
</script>

<template>
  <header
    data-workbook-history-surface="ribbon"
    class="spreadsheet-ribbon"
    :aria-label="t('ribbon.label')"
  >
    <div class="spreadsheet-ribbon__categories">
      <nav class="spreadsheet-ribbon__category-list" :aria-label="t('ribbon.categories')">
        <button
          v-if="$slots['quick-actions']"
          type="button"
          class="spreadsheet-ribbon__toggle"
          data-ribbon-expand
          :data-cell-edit-session="editSessionId"
          :aria-expanded="expanded"
          :aria-controls="expanded ? `${tabId}-panel` : undefined"
          @click="expanded = !expanded"
        >
          {{ t(expanded ? "extensions.lessTools" : "extensions.moreTools") }}
        </button>
        <slot v-if="$slots['quick-actions'] && !expanded" name="quick-actions" />
        <div
          v-else
          ref="tabList"
          class="spreadsheet-ribbon__tabs"
          role="tablist"
          :aria-label="t('ribbon.categories')"
          :data-cell-edit-session="editSessionId"
          @keydown="onCategoryKeydown"
        >
          <RibbonTab value="home">{{ t("ribbon.home") }}</RibbonTab>
          <RibbonTab value="insert">{{ t("ribbon.insert") }}</RibbonTab>
          <RibbonTab value="page">{{ t("pageTools.tab") }}</RibbonTab>
          <RibbonTab value="formulas" @pointerenter.once="prefetchFormulas?.()">{{
            t("ribbon.formulas")
          }}</RibbonTab>
          <RibbonTab value="data">{{ t("ribbon.data") }}</RibbonTab>
          <RibbonTab value="review">{{ t("review.title") }}</RibbonTab>
          <RibbonTab value="view">{{ t("ribbon.view") }}</RibbonTab>

          <RibbonTab value="pivot-analysis" contextual>{{ t("pivot.analysis") }}</RibbonTab>
          <RibbonTab value="pivot-design" contextual>{{ t("pivot.design") }}</RibbonTab>
          <RibbonTab value="chart" contextual>{{ t("chart.contextTools") }}</RibbonTab>
          <RibbonTab value="slicer" contextual>{{ t("tables.slicerTools") }}</RibbonTab>
          <RibbonTab value="sparkline" contextual>{{ t("sparkline.tools") }}</RibbonTab>
          <RibbonTab value="equation" contextual>{{ t("equation.tools") }}</RibbonTab>
          <RibbonTab value="shape" contextual :data-shape-text-edit-session="shapeTextSessionId">{{
            t("common.drawingTools")
          }}</RibbonTab>
          <RibbonTab
            value="shape-text"
            contextual
            :data-shape-text-edit-session="shapeTextSessionId"
            >{{ t("common.textTools") }}</RibbonTab
          >
          <RibbonTab value="image" contextual>{{ t("image.tools") }}</RibbonTab>
          <RibbonTab value="table" contextual>{{ t("tables.tools") }}</RibbonTab>
          <RibbonTab value="proofreading" contextual>{{ t("wordProof.title") }}</RibbonTab>
        </div>
        <slot name="file-actions" />
      </nav>
      <slot name="recovery" />
      <LocaleSwitcher />
    </div>
    <section
      v-if="!$slots['quick-actions'] || expanded"
      :id="`${tabId}-panel`"
      class="spreadsheet-ribbon__panel"
      role="tabpanel"
      :aria-labelledby="`${tabId}-${activeCategory}`"
    >
      <slot
        :name="`${activeCategory}-tools`"
        :open-data-tools="openDataTools"
        :open-proofreading="openProofreading"
        :close="closeProofreading"
      />
    </section>
  </header>
</template>

<style scoped lang="scss">
@use "./compact/controls";

.spreadsheet-ribbon {
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: var(--sheetcraft-surface-canvas);
  border-bottom: 1px solid var(--sheetcraft-border-control);

  &__categories {
    display: flex;
    flex: 0 0 30px;
    align-items: stretch;
    justify-content: space-between;
    min-width: 0;
    border-bottom: 1px solid var(--sheetcraft-border-subtle);
  }

  &__category-list {
    display: flex;
    min-width: 0;
    padding-left: 4px;
  }

  &__toggle {
    @include controls.action;
    flex: none;
    align-self: center;
    font-size: var(--sheetcraft-font-size-body-small);
    color: var(--sheetcraft-text-secondary);
  }

  &__tabs {
    display: flex;
    align-items: stretch;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }

  @media (max-width: 620px) {
    &__categories:has([data-workspace-restore]) {
      flex: none;
      flex-wrap: wrap;
      .spreadsheet-ribbon__category-list {
        flex: 0 0 100%;
        height: 30px;
        box-sizing: border-box;
        border-bottom: 1px solid var(--sheetcraft-border-subtle);
      }
    }
  }

  &__panel {
    flex: 0 0 var(--sheetcraft-ribbon-toolbar-height);
    min-width: 0;
    margin: 0 8px;
    overflow: hidden;
    background: var(--sheetcraft-surface-panel);
    border-radius: 6px;
  }
}
</style>
