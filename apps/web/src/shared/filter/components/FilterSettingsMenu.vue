<script setup lang="ts">
import { computed, ref, useId } from "vue";
import { ListFilter } from "lucide-vue-next";
import MenuItem from "../../../shared/menu/MenuItem.vue";
import MenuSeparator from "../../../shared/menu/MenuSeparator.vue";
import MenuSurface from "../../../shared/menu/MenuSurface.vue";
import { useMenu } from "../../../shared/menu/useMenu";
import { useAppI18n } from "../../../shared/i18n";
import { vIconAction } from "../../../shared/focus/icon-action";
import type { FilterPanelSettings } from "../filter-panel-settings";

const props = withDefaults(
  defineProps<{
    settings: FilterPanelSettings;
    disabled?: boolean;
    mergedCellSettings?: boolean;
  }>(),
  { mergedCellSettings: true },
);
const emit = defineEmits<{ change: [settings: FilterPanelSettings] }>();
const { t } = useAppI18n();
const buttonRef = ref<HTMLElement | null>(null);
const triggerRef = computed<HTMLElement | null>(() => buttonRef.value);
const surfaceRef = ref<InstanceType<typeof MenuSurface> | null>(null);
const menuId = `filter-settings-${useId().replaceAll(":", "")}`;
const { open, floatingStyles, dismiss, toggleMenu, onTriggerKeydown } = useMenu({
  triggerRef,
  menuSurfaceRef: surfaceRef,
  disabled: computed(() => Boolean(props.disabled)),
  placement: "bottom-end",
});
defineExpose({ rootElement: computed(() => surfaceRef.value?.rootElement ?? null) });

function toggle(
  key: "showItemCount" | "showTotalCount" | "showCriteria" | "checkedFirst" | "allowMergedCells",
): void {
  emit("change", { ...props.settings, [key]: !props.settings[key] });
}

function sort(sortField: "name" | "count", sortDirection: "ascending" | "descending"): void {
  emit("change", { ...props.settings, sortField, sortDirection });
  dismiss("programmatic", true);
}

function isSelectedSort(
  sortField: "name" | "count",
  sortDirection: "ascending" | "descending",
): boolean {
  return props.settings.sortField === sortField && props.settings.sortDirection === sortDirection;
}
</script>

<template>
  <span
    ref="buttonRef"
    v-icon-action="disabled"
    class="filter-settings-menu__trigger"
    :aria-label="t('dataTools.filter.settings')"
    :title="t('dataTools.filter.settings')"
    aria-haspopup="menu"
    :aria-expanded="open"
    :aria-controls="menuId"
    @click="toggleMenu"
    @keydown="onTriggerKeydown"
  >
    <ListFilter class="sheetcraft-action-icon" aria-hidden="true" />
  </span>
  <Teleport to="body">
    <MenuSurface
      v-if="open"
      :id="menuId"
      ref="surfaceRef"
      class="filter-settings-menu"
      :label="t('dataTools.filter.settings')"
      :style="floatingStyles"
      @keydown.esc.stop.prevent="dismiss('escape', true)"
    >
      <MenuItem
        role="menuitemcheckbox"
        :checked="settings.showItemCount"
        @select="toggle('showItemCount')"
      >
        {{ t("dataTools.filter.showItemCount") }}
      </MenuItem>
      <MenuItem
        role="menuitemcheckbox"
        :checked="settings.showTotalCount"
        @select="toggle('showTotalCount')"
      >
        {{ t("dataTools.filter.showTotalCount") }}
      </MenuItem>
      <MenuItem
        role="menuitemcheckbox"
        :checked="settings.showCriteria"
        @select="toggle('showCriteria')"
      >
        {{ t("dataTools.filter.showCriteria") }}
      </MenuItem>
      <MenuItem
        role="menuitemcheckbox"
        :checked="settings.checkedFirst"
        @select="toggle('checkedFirst')"
      >
        {{ t("dataTools.filter.checkedFirst") }}
      </MenuItem>
      <template v-if="mergedCellSettings">
        <MenuSeparator />
        <MenuItem
          role="menuitemcheckbox"
          :checked="settings.allowMergedCells"
          @select="toggle('allowMergedCells')"
        >
          {{ t("dataTools.filter.allowMergedCells") }}
        </MenuItem>
      </template>
      <MenuSeparator />
      <MenuItem
        role="menuitemradio"
        :checked="isSelectedSort('count', 'descending')"
        @select="sort('count', 'descending')"
      >
        {{ t("dataTools.filter.sortCountDescending") }}
      </MenuItem>
      <MenuItem
        role="menuitemradio"
        :checked="isSelectedSort('name', 'ascending')"
        @select="sort('name', 'ascending')"
      >
        {{ t("dataTools.filter.sortNameAscending") }}
      </MenuItem>
    </MenuSurface>
  </Teleport>
</template>

<style scoped lang="scss">
.filter-settings-menu {
  z-index: var(--sheetcraft-layer-popover-submenu);

  &__trigger {
    width: 24px;
    height: 24px;
  }
}
</style>
