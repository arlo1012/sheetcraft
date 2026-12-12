<script setup lang="ts">
import { ChevronDown, Table2 } from "lucide-vue-next";
import { CELL_FILL_MODES, type CellFillMode } from "@sheetcraft/core/cell-autofill";
import { computed, ref, useId } from "vue";
import { useMenu } from "../../../shared/menu/useMenu";
import { useAppI18n } from "../../../shared/i18n";
import MenuRadioItem from "../../../shared/menu/MenuRadioItem.vue";
import MenuSurface from "../../../shared/menu/MenuSurface.vue";

export type { CellFillMode } from "@sheetcraft/core/cell-autofill";

const props = withDefaults(
  defineProps<{
    position: { x: number; y: number };
    visible: boolean;
    currentMode: CellFillMode;
    availableModes: readonly CellFillMode[];
    scale?: number;
  }>(),
  { scale: 1 },
);
const emit = defineEmits<{
  select: [mode: CellFillMode];
}>();
const { t } = useAppI18n();
const triggerRef = ref<HTMLButtonElement | null>(null);
const menuSurfaceRef = ref<InstanceType<typeof MenuSurface> | null>(null);
const menuId = `sheet-auto-fill-options-${useId().replaceAll(":", "")}`;
const triggerStyle = computed(() => ({
  left: `${props.position.x}px`,
  top: `${props.position.y}px`,
}));
const iconSize = computed(() => 14 / props.scale);
const chevronSize = computed(() => 11 / props.scale);
const {
  open: menuOpen,
  floatingStyles: menuStyles,
  dismiss,
  toggleMenu,
  onTriggerKeydown,
} = useMenu({
  triggerRef,
  menuSurfaceRef,
  disabled: computed(() => !props.visible),
  placement: "bottom-start",
  offset: 2,
  defaultFocus: "selected",
  pointerFocus: "menu",
});

const modes = computed(() => CELL_FILL_MODES.filter((mode) => props.availableModes.includes(mode)));

function selectMode(mode: CellFillMode): void {
  if (!props.availableModes.includes(mode)) return;
  dismiss("programmatic", false);
  emit("select", mode);
}
</script>

<template>
  <button
    v-if="visible"
    ref="triggerRef"
    type="button"
    class="sheet-auto-fill-options__trigger"
    :style="triggerStyle"
    :aria-label="t('autoFill.options')"
    :aria-controls="menuOpen ? menuId : undefined"
    :aria-expanded="menuOpen"
    aria-haspopup="menu"
    :title="t('autoFill.options')"
    data-sheet-auto-fill-options-trigger
    @pointerdown.prevent.stop
    @click.stop="toggleMenu"
    @keydown.stop="onTriggerKeydown"
  >
    <Table2 :size="iconSize" aria-hidden="true" />
    <ChevronDown
      class="sheet-auto-fill-options__chevron"
      :class="{ 'is-open': menuOpen }"
      :size="chevronSize"
      aria-hidden="true"
    />
  </button>
  <Teleport to="body">
    <MenuSurface
      v-if="menuOpen"
      :id="menuId"
      ref="menuSurfaceRef"
      class="sheet-auto-fill-options__menu"
      :style="menuStyles"
      :label="t('autoFill.options')"
      tabindex="-1"
      @pointerdown.stop
      @click.stop
    >
      <MenuRadioItem
        v-for="mode in modes"
        :key="mode"
        :checked="currentMode === mode"
        :data-sheet-auto-fill-mode="mode"
        @select="selectMode(mode)"
      >
        {{ t(`autoFill.${mode}`) }}
      </MenuRadioItem>
    </MenuSurface>
  </Teleport>
</template>

<style scoped lang="scss">
.sheet-auto-fill-options {
  &__trigger {
    position: absolute;
    z-index: var(--sheetcraft-layer-toolbar);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: calc(36px / var(--sheet-scale, 1));
    height: calc(24px / var(--sheet-scale, 1));
    gap: calc(3px / var(--sheet-scale, 1));
    padding: 0;
    color: var(--sheetcraft-text-secondary);
    background: var(--sheetcraft-surface-panel);
    border: 1px solid var(--sheetcraft-border-control);
    border-radius: var(--sheetcraft-radius-default);
    box-shadow: none;
    cursor: pointer;

    &:hover,
    &[aria-expanded="true"] {
      background: var(--sheetcraft-surface-hover);
    }
  }

  &__chevron {
    &.is-open {
      transform: rotate(180deg);
    }
  }

  &__menu {
    z-index: var(--sheetcraft-layer-context-menu);
    outline: none;
  }
}
</style>
