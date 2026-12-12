<script setup lang="ts">
import { useHomeToolActions } from "../home-tool-actions";
import { Database, LockKeyhole, Sigma } from "lucide-vue-next";
import { useAppI18n } from "../../../shared/i18n";
import type { HomeDataToolState } from "./data-tool-state";
import FilterValueMenu from "./FilterValueMenu.vue";
import SheetFreezeMenu from "../../../shared/sheet-view/SheetFreezeMenu.vue";
import RibbonButton from "../../../shared/ribbon/RibbonButton.vue";
import SortMenu from "./SortMenu.vue";

defineProps<{
  state: HomeDataToolState;
  openDataTools: () => void;
  readOnly?: boolean;
  editSessionId?: string;
}>();

const { t } = useAppI18n();

const { data } = useHomeToolActions();
</script>

<template>
  <section
    class="home-data-group"
    data-ribbon-group="data"
    role="group"
    :aria-label="t('ribbon.dataTools')"
  >
    <FilterValueMenu
      :disabled="readOnly || !state.filterEnabled"
      :active="state.filter.active"
      :options="state.filter.options"
      :applied-keys="state.filter.appliedKeys"
      data-ribbon-layout="tall"
      data-ribbon-span="2"
      @apply="data.applyFilter"
      @clear-filter="data.clearFilter"
    />

    <div class="home-data-group__stack" data-ribbon-stack="freeze-sort">
      <SheetFreezeMenu
        :disabled="readOnly || !state.freezeEnabled"
        :active-cell="state.activeCell"
        :freeze="state.freeze"
        data-ribbon-row="1"
        @freeze="data.freeze"
        @unfreeze="data.unfreeze"
      />
      <SortMenu
        :disabled="readOnly || !state.sortEnabled"
        data-ribbon-row="2"
        @sort="data.sortSelection"
      />
    </div>

    <div class="home-data-group__stack" data-ribbon-stack="sum-data">
      <RibbonButton
        :label="t('ribbon.autoSum')"
        :text="t('ribbon.autoSum')"
        data-ribbon-action="auto-sum"
        :data-cell-edit-session="editSessionId"
        :disabled="readOnly"
        data-ribbon-row="1"
        @activate="data.autoSum"
      >
        <Sigma aria-hidden="true" />
      </RibbonButton>
      <RibbonButton
        :label="t('ribbon.data')"
        :text="t('ribbon.data')"
        data-ribbon-action="open-data-tools"
        data-ribbon-row="2"
        @activate="openDataTools"
      >
        <Database aria-hidden="true" />
      </RibbonButton>
    </div>

    <RibbonButton
      variant="tall"
      :label="readOnly ? t('sheetTabs.unprotectAction') : t('sheetTabs.protectAction')"
      :text="readOnly ? t('sheetTabs.unprotectAction') : t('ribbon.protect')"
      :pressed="readOnly"
      data-ribbon-layout="tall"
      data-ribbon-action="protect"
      data-ribbon-span="2"
      @activate="data.toggleProtection"
    >
      <LockKeyhole aria-hidden="true" />
    </RibbonButton>
  </section>
</template>

<style scoped lang="scss">
@use "../../../shared/ribbon/ribbon-layout" as ribbon;

.home-data-group {
  @include ribbon.columns;

  &__stack {
    @include ribbon.stack;
  }
}
</style>
