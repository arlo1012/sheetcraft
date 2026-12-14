<script setup lang="ts">
import type { CellFillMode } from "@sheetcraft/core/cell-autofill";
import {
  Calendar,
  CalendarDays,
  Copy,
  FileSpreadsheet,
  ListOrdered,
  Paintbrush,
  Sparkles,
  TrendingUp,
} from "lucide-vue-next";
import { computed, ref } from "vue";
import type { FloatingReference } from "../../../shared/floating/useFloatingPanel";
import { useAppI18n, type MessageKey, type MessageParams } from "../../../shared/i18n";
import { createContextMenuPoint, useContextMenu } from "../../../shared/menu/useContextMenu";
import MenuItem from "../../../shared/menu/MenuItem.vue";
import MenuSeparator from "../../../shared/menu/MenuSeparator.vue";
import MenuSurface from "../../../shared/menu/MenuSurface.vue";

const props = withDefaults(
  defineProps<{
    open?: boolean;
    clientX: number;
    clientY: number;
    availableModes: readonly CellFillMode[];
    linearTrendAvailable?: boolean;
    growthTrendAvailable?: boolean;
    flashFillAvailable?: boolean;
  }>(),
  {
    open: true,
    linearTrendAvailable: false,
    growthTrendAvailable: false,
    flashFillAvailable: false,
  },
);

const emit = defineEmits<{
  selectMode: [mode: CellFillMode];
  selectTrend: [trend: "linear" | "growth"];
  selectFlashFill: [];
  close: [restoreFocus: boolean];
}>();

const { t } = useAppI18n();
function tr(key: string, params?: MessageParams): string {
  return t(key as unknown as MessageKey, params);
}

const DATE_MODES: readonly {
  mode: Extract<CellFillMode, "dateDay" | "dateWeekday" | "dateMonth" | "dateYear">;
  action: string;
  key: string;
}[] = [
  { mode: "dateDay", action: "date-day", key: "fillDragMenu.dateDay" },
  { mode: "dateWeekday", action: "date-weekday", key: "fillDragMenu.dateWeekday" },
  { mode: "dateMonth", action: "date-month", key: "fillDragMenu.dateMonth" },
  { mode: "dateYear", action: "date-year", key: "fillDragMenu.dateYear" },
];

const menuSurfaceRef = ref<InstanceType<typeof MenuSurface> | null>(null);
const menuRef = computed<HTMLElement | null>(() => menuSurfaceRef.value?.rootElement ?? null);
const isOpen = computed(() => props.open);
const anchor = computed<FloatingReference>(() =>
  createContextMenuPoint({ clientX: props.clientX, clientY: props.clientY }),
);
const visibleDateModes = computed(() =>
  DATE_MODES.filter((entry) => props.availableModes.includes(entry.mode)),
);

const { floatingStyles } = useContextMenu({
  anchor,
  panelRef: menuRef,
  open: isOpen,
  surfaceRef: menuSurfaceRef,
  offset: 4,
  onDismiss: ({ restoreFocus }) => emit("close", restoreFocus),
});

function chooseMode(mode: CellFillMode): void {
  if (!props.availableModes.includes(mode)) return;
  emit("selectMode", mode);
  emit("close", true);
}

function chooseTrend(trend: "linear" | "growth"): void {
  if (trend === "linear" && !props.linearTrendAvailable) return;
  if (trend === "growth" && !props.growthTrendAvailable) return;
  emit("selectTrend", trend);
  emit("close", true);
}

function chooseFlashFill(): void {
  if (!props.flashFillAvailable) return;
  emit("selectFlashFill");
  emit("close", true);
}
</script>

<template>
  <Teleport to="body">
    <MenuSurface
      v-if="isOpen"
      ref="menuSurfaceRef"
      class="sheet-fill-drag-context-menu"
      :style="floatingStyles"
      :label="t('autoFill.options')"
      data-fill-drag-context-menu
      @pointerdown.stop
      @click.stop
    >
      <MenuItem
        data-fill-drag-action="copy"
        :disabled="!availableModes.includes('copy')"
        @select="chooseMode('copy')"
      >
        <template #icon><Copy :size="15" /></template>{{ tr("fillDragMenu.copy") }}
      </MenuItem>
      <MenuItem
        data-fill-drag-action="series"
        :disabled="!availableModes.includes('series')"
        @select="chooseMode('series')"
      >
        <template #icon><ListOrdered :size="15" /></template>{{ tr("fillDragMenu.series") }}
      </MenuItem>
      <MenuItem
        data-fill-drag-action="fill-formats-only"
        :disabled="!availableModes.includes('fillFormatsOnly')"
        @select="chooseMode('fillFormatsOnly')"
      >
        <template #icon><Paintbrush :size="15" /></template>{{ tr("fillDragMenu.formatsOnly") }}
      </MenuItem>
      <MenuItem
        data-fill-drag-action="fill-without-formatting"
        :disabled="!availableModes.includes('fillWithoutFormatting')"
        @select="chooseMode('fillWithoutFormatting')"
      >
        <template #icon><FileSpreadsheet :size="15" /></template
        >{{ tr("fillDragMenu.withoutFormatting") }}
      </MenuItem>
      <template v-if="visibleDateModes.length > 0">
        <MenuSeparator />
        <MenuItem
          v-for="entry in visibleDateModes"
          :key="entry.mode"
          :data-fill-drag-action="entry.action"
          @select="chooseMode(entry.mode)"
        >
          <template #icon>
            <CalendarDays v-if="entry.mode === 'dateDay'" :size="15" />
            <Calendar v-else :size="15" />
          </template>
          {{ tr(entry.key) }}
        </MenuItem>
      </template>
      <MenuSeparator />
      <MenuItem
        data-fill-drag-action="linear-trend"
        :disabled="!linearTrendAvailable"
        @select="chooseTrend('linear')"
      >
        <template #icon><TrendingUp :size="15" /></template>{{ tr("fillDragMenu.linearTrend") }}
      </MenuItem>
      <MenuItem
        data-fill-drag-action="growth-trend"
        :disabled="!growthTrendAvailable"
        @select="chooseTrend('growth')"
      >
        <template #icon><TrendingUp :size="15" /></template>{{ tr("fillDragMenu.growthTrend") }}
      </MenuItem>
      <template v-if="flashFillAvailable">
        <MenuSeparator />
        <MenuItem data-fill-drag-action="flash-fill" @select="chooseFlashFill">
          <template #icon><Sparkles :size="15" /></template>{{ tr("fillDragMenu.flashFill") }}
        </MenuItem>
      </template>
    </MenuSurface>
  </Teleport>
</template>

<style scoped lang="scss">
.sheet-fill-drag-context-menu {
  z-index: var(--sheetcraft-layer-context-menu);
  width: max-content;
  outline: none;
}
</style>
