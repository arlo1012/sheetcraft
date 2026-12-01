<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from "vue";
import { loadFormulaFunctionMessages, useAppI18n, type AppLocale } from "../../../shared/i18n";
import RibbonMenuButton from "../../../shared/ribbon/RibbonMenuButton.vue";
import {
  getFormulaCatalogEntries,
  getFormulaCategoryLabel,
  type FormulaCatalogTranslator,
} from "../../../shared/formula-editing/function-catalog";
import MenuItem from "../../../shared/menu/MenuItem.vue";
import MenuSearch from "../../../shared/menu/MenuSearch.vue";
import MenuSurface from "../../../shared/menu/MenuSurface.vue";
import { useMenu } from "../../../shared/menu/useMenu";

const props = withDefaults(
  defineProps<{
    category: string;
    variant?: "compact" | "tall";
    disabled?: boolean;
    editSessionId?: string;
  }>(),
  { variant: "tall", disabled: false, editSessionId: undefined },
);
const emit = defineEmits<{ insertFunction: [name: string] }>();
const { t, locale } = useAppI18n();
const triggerRef = ref<InstanceType<typeof RibbonMenuButton> | null>(null);
const triggerElement = computed(() => triggerRef.value?.rootElement ?? null);
const menuRef = ref<InstanceType<typeof MenuSurface> | null>(null);
const searchInputRef = ref<InstanceType<typeof MenuSearch> | null>(null);
const query = ref("");
const panelId = `formula-category-${props.category.toLowerCase()}-${useId().replaceAll(":", "")}`;
const translate = ((key) => t(key)) as FormulaCatalogTranslator;
const functions = computed(() =>
  getFormulaCatalogEntries(translate).filter((entry) => entry.category === props.category),
);
const label = computed(() => getFormulaCategoryLabel(props.category, (key) => t(key)));
const hasSearch = computed(() => functions.value.length >= 8);
const matchingFunctions = computed(() => {
  const normalizedQuery = query.value.trim().toLocaleLowerCase();
  if (!normalizedQuery) return functions.value;
  return functions.value.filter((entry) =>
    `${entry.name} ${entry.description} ${entry.signature}`
      .toLocaleLowerCase()
      .includes(normalizedQuery),
  );
});
const { open, floatingStyles, dismiss, toggleMenu, onTriggerKeydown } = useMenu({
  triggerRef: triggerElement,
  menuSurfaceRef: menuRef,
  disabled: computed(() => props.disabled || !functions.value.length),
  placement: "bottom-start",
  defaultFocus: "menu",
  onOpen: () => {
    query.value = "";
    void loadFormulaFunctionMessages(locale.value as AppLocale);
  },
  onDismiss: () => {
    query.value = "";
  },
});

function choose(name: string): void {
  dismiss("programmatic", true);
  emit("insertFunction", name);
}

function toggle(event?: MouseEvent): void {
  if (props.disabled || !functions.value.length) return;
  const opening = !open.value;
  toggleMenu(event);
  if (opening && hasSearch.value) void nextTick(() => searchInputRef.value?.focus());
}

function onCategoryTriggerKeydown(event: KeyboardEvent): void {
  if (props.disabled || !functions.value.length) return;
  onTriggerKeydown(event);
}

function onSearchKeydown(event: KeyboardEvent): void {
  if (event.key === "ArrowDown" && matchingFunctions.value.length) {
    event.preventDefault();
    menuRef.value?.focusFirstItem();
  }
}

watch([open, locale], ([isOpen, currentLocale]) => {
  if (isOpen) void loadFormulaFunctionMessages(currentLocale as AppLocale);
});
</script>

<template>
  <div v-if="functions.length" class="formula-category-menu">
    <RibbonMenuButton
      ref="triggerRef"
      class="formula-category-menu__trigger"
      :variant="variant"
      :label="label"
      :text="label"
      :disabled="disabled"
      :expanded="open"
      :menu-id="panelId"
      @activate="toggle"
      @keydown="onCategoryTriggerKeydown"
    >
      <slot name="icon" />
    </RibbonMenuButton>
    <Teleport to="body">
      <MenuSurface
        v-if="open"
        :id="panelId"
        ref="menuRef"
        class="formula-category-menu__panel"
        :class="{ 'formula-category-menu__panel--searchable': hasSearch }"
        :label="label"
        :style="floatingStyles"
        :data-cell-edit-session="editSessionId"
      >
        <template #items>
          <MenuSearch
            v-if="hasSearch"
            ref="searchInputRef"
            v-model="query"
            :label="t('formulaTools.searchFunctions')"
            data-formula-category-search
            @keydown="onSearchKeydown"
          />
          <MenuItem
            v-for="entry in matchingFunctions"
            :key="entry.name"
            :data-formula-function="entry.name"
            @select="choose(entry.name)"
          >
            <span class="formula-category-menu__name">{{ entry.name }}</span>
            <span class="formula-category-menu__description">{{ entry.description }}</span>
          </MenuItem>
          <li
            v-if="matchingFunctions.length === 0"
            class="formula-category-menu__empty"
            role="presentation"
          >
            {{ t("formulaTools.noFunctions") }}
          </li>
        </template>
      </MenuSurface>
    </Teleport>
  </div>
</template>

<style scoped lang="scss">
.formula-category-menu {
  display: contents;

  &__panel {
    max-width: calc(100vw - 24px);
    max-height: min(360px, calc(100vh - 24px));

    &--searchable {
      width: min(320px, calc(100vw - var(--sheetcraft-space-4) - var(--sheetcraft-space-4)));
    }
  }

  &__empty {
    padding: 6px 14px;
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
    list-style: none;
  }

  &__name {
    display: inline;
    font-weight: 500;
  }

  &__description {
    display: inline;
    max-width: 240px;
    overflow: hidden;
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
    text-overflow: ellipsis;
    white-space: nowrap;

    &::before {
      content: " — ";
    }
  }
}
</style>
