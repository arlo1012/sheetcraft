<script setup lang="ts">
import { computed, nextTick, ref, useId } from "vue";
import { Eraser, Plus, Settings2, TableProperties } from "lucide-vue-next";
import { Switch } from "tdesign-vue-next/es/switch";
import {
  createBuiltinTableStyles,
  createThemedTableStyles,
  type TableStyleDefinition,
} from "@sheetcraft/core/table-styles";
import type { PivotTableStyleDefinition } from "@sheetcraft/core/pivot-table-styles";
import GallerySection from "../../../shared/gallery/GallerySection.vue";
import { useAppI18n } from "../../../shared/i18n";
import MenuItem from "../../../shared/menu/MenuItem.vue";
import MenuSeparator from "../../../shared/menu/MenuSeparator.vue";
import MenuSurface from "../../../shared/menu/MenuSurface.vue";
import { useMenu } from "../../../shared/menu/useMenu";
import RibbonMenuButton from "../../../shared/ribbon/RibbonMenuButton.vue";
import { TABLE_STYLE_THEME_COLORS } from "../table-style-presentation";
import type { TableStylesMenuActions } from "../table-ui-types";
import TableStyleGallery from "./TableStyleGallery.vue";

const props = withDefaults(
  defineProps<{
    actions: TableStylesMenuActions;
    variant?: "compact" | "tall";
    label?: string;
    customStyles?: readonly TableStyleDefinition[];
    customPivotStyles?: readonly PivotTableStyleDefinition[];
    selectedStyleId?: string;
    selectedAccentColor?: string;
    /** Current document theme's primary accent for quick table styles. */
    themeAccentColor?: string;
    hasTable?: boolean;
    disabled?: boolean;
    editSessionId?: string;
  }>(),
  {
    customStyles: () => [],
    customPivotStyles: () => [],
    selectedStyleId: undefined,
    hasTable: false,
    disabled: false,
    editSessionId: undefined,
  },
);
const { t } = useAppI18n();
const accentColor = ref<string>(props.themeAccentColor ?? TABLE_STYLE_THEME_COLORS[1]);
const expanded = ref(false);
const maxMenuHeight = ref("calc(100vh - 32px)");
const triggerRef = ref<InstanceType<typeof RibbonMenuButton> | null>(null);
const surfaceRef = ref<InstanceType<typeof MenuSurface> | null>(null);
const triggerElement = computed(() => triggerRef.value?.rootElement ?? null);
const panelId = `table-styles-menu-${useId().replaceAll(":", "")}`;
const galleryRef = ref<{ contextMenuElement: () => HTMLElement | null } | null>(null);
const pivotGalleryRef = ref<{ contextMenuElement: () => HTMLElement | null } | null>(null);
const styles = computed(() => [...createBuiltinTableStyles(), ...props.customStyles]);
const visibleStyles = computed(() =>
  expanded.value
    ? styles.value
    : [...createThemedTableStyles(accentColor.value), ...props.customStyles],
);
const selectedStyleId = computed(() =>
  !expanded.value &&
  props.selectedStyleId?.startsWith("table-wps-") &&
  props.selectedAccentColor !== accentColor.value
    ? undefined
    : props.selectedStyleId,
);
function selectTheme(color: string): void {
  accentColor.value = color;
  expanded.value = false;
}
function updateMenuHeight(): void {
  const trigger = triggerElement.value;
  if (!trigger || typeof window === "undefined") return;
  const rect = trigger.getBoundingClientRect();
  maxMenuHeight.value = `${Math.max(160, Math.max(window.innerHeight - rect.bottom - 16, rect.top - 16))}px`;
}
const { open, floatingStyles, dismiss, toggleMenu, onTriggerKeydown } = useMenu({
  triggerRef: triggerElement,
  menuSurfaceRef: surfaceRef,
  disabled: computed(() => props.disabled),
  placement: "bottom-start",
  additionalInside: () => [
    galleryRef.value?.contextMenuElement(),
    pivotGalleryRef.value?.contextMenuElement(),
  ],
  onDismiss: () => {
    expanded.value = false;
  },
  onOpen: () => {
    accentColor.value =
      props.selectedAccentColor ?? props.themeAccentColor ?? TABLE_STYLE_THEME_COLORS[1];
    void nextTick(updateMenuHeight);
  },
});

function dismissAndRun(action: () => void): void {
  dismiss("programmatic", true);
  action();
}
</script>

<template>
  <div class="table-styles-menu">
    <RibbonMenuButton
      ref="triggerRef"
      data-ribbon-action="table-styles"
      :label="label ?? t('ribbon.tableStyles')"
      :text="label ?? t('ribbon.tableStyles')"
      :variant="variant"
      :disabled="disabled"
      :expanded="open"
      :menu-id="panelId"
      full-width
      @activate="toggleMenu"
      @keydown="onTriggerKeydown"
      ><TableProperties aria-hidden="true"
    /></RibbonMenuButton>
    <Teleport to="body">
      <MenuSurface
        v-if="open"
        :id="panelId"
        ref="surfaceRef"
        class="table-styles-menu__surface"
        :class="{ 'table-styles-menu__surface--expanded': expanded }"
        :style="[floatingStyles, { maxHeight: maxMenuHeight }]"
        :label="t('tableStyles.title')"
        :data-cell-edit-session="editSessionId"
      >
        <template #header>
          <div class="table-styles-menu__header">
            <span>{{ t("tableStyles.allStyles") }}</span>
            <div class="table-styles-menu__view">
              <span>{{ t("tableStyles.themeStyles") }}</span>
              <Switch
                :model-value="!expanded"
                size="small"
                role="switch"
                :tabindex="0"
                :aria-checked="!expanded"
                :aria-label="t('tableStyles.themeStyles')"
                @change="expanded = !$event"
                @keydown.space.stop.prevent="expanded = !expanded"
                @keydown.enter.stop.prevent="expanded = !expanded"
              />
            </div>
          </div>
          <section
            v-if="!expanded"
            class="table-styles-menu__theme"
            :aria-label="t('tableStyles.themeColors')"
          >
            <span>{{ t("tableStyles.themeColors") }}</span>
            <div role="radiogroup" :aria-label="t('tableStyles.themeColors')">
              <button
                v-for="color in TABLE_STYLE_THEME_COLORS"
                :key="color"
                type="button"
                class="table-styles-menu__color"
                :class="{ 'is-selected': !expanded && accentColor === color }"
                :style="{ backgroundColor: color }"
                role="radio"
                :aria-checked="!expanded && accentColor === color"
                :aria-label="color"
                @click="selectTheme(color)"
              />
            </div>
          </section>
        </template>
        <template #body>
          <div class="table-styles-menu__galleries">
            <TableStyleGallery
              ref="galleryRef"
              class="table-styles-menu__gallery"
              :styles="visibleStyles"
              :selected-style-id="selectedStyleId"
              show-categories
              :columns="expanded ? 7 : 4"
              :compact="expanded"
              @select="dismissAndRun(() => actions.applyStyle($event as TableStyleDefinition))"
              @edit="dismissAndRun(() => actions.openStyle($event as TableStyleDefinition))"
              @delete="dismissAndRun(() => actions.deleteStyle($event as TableStyleDefinition))"
            />
            <GallerySection
              v-if="customPivotStyles.length"
              :title="t('tableStyles.pivotStyles')"
              :content-inset="false"
            >
              <TableStyleGallery
                ref="pivotGalleryRef"
                kind="pivot"
                :styles="customPivotStyles"
                show-categories
                compact
                :columns="4"
                @select="
                  dismissAndRun(() => actions.openPivotStyle($event as PivotTableStyleDefinition))
                "
                @edit="
                  dismissAndRun(() => actions.openPivotStyle($event as PivotTableStyleDefinition))
                "
                @delete="
                  dismissAndRun(() => actions.deletePivotStyle($event as PivotTableStyleDefinition))
                "
              />
            </GallerySection>
          </div>
        </template>
        <template #footer>
          <MenuSeparator />
          <MenuItem @select="dismissAndRun(() => actions.openStyle())"
            ><template #icon><Plus /></template>{{ t("tableStyles.newStyle") }}</MenuItem
          >
          <MenuItem @select="dismissAndRun(() => actions.openPivotStyle())"
            ><template #icon><Plus /></template>{{ t("tableStyles.newPivotStyle") }}</MenuItem
          >
          <MenuItem v-if="hasTable" @select="dismissAndRun(() => actions.openSettings())"
            ><template #icon><Settings2 /></template>{{ t("tables.settings") }}</MenuItem
          >
          <MenuItem v-if="hasTable" @select="dismissAndRun(() => actions.clearStyle())"
            ><template #icon><Eraser /></template>{{ t("tableStyles.clearStyle") }}</MenuItem
          >
        </template>
      </MenuSurface>
    </Teleport>
  </div>
</template>

<style scoped lang="scss">
@use "../../../shared/gallery/gallery-choice";

.table-styles-menu {
  display: contents;

  &__surface {
    width: 400px;

    &--expanded {
      width: 520px;
    }
  }

  &__galleries {
    padding-bottom: 4px;

    > * + * {
      margin-top: 8px;
    }
  }

  &__theme {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 2px var(--sheetcraft-space-5) 8px;
    color: var(--sheetcraft-text-primary);

    > div {
      display: flex;
      gap: 6px;
    }
  }

  &__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sheetcraft-space-3);
    padding: 2px var(--sheetcraft-space-5) 8px;
    color: var(--sheetcraft-text-primary);
  }

  &__view {
    display: flex;
    align-items: center;
    gap: var(--sheetcraft-space-2);
    color: var(--sheetcraft-text-secondary);
    white-space: nowrap;
  }

  &__color {
    @include gallery-choice.choice(0);

    width: 18px;
    height: 18px;
    border: 1px solid var(--sheetcraft-border-control);
    border-radius: var(--sheetcraft-radius-circle);

    &.is-selected {
      background: inherit;
      outline: 2px solid var(--sheetcraft-action-primary);
      outline-offset: 2px;
    }
  }
}
</style>
