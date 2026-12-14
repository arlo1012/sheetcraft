<script setup lang="ts">
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Layers,
  LockKeyhole,
  Palette,
  Pencil,
  Pin,
  Plus,
  Trash2,
  Ungroup,
} from "lucide-vue-next";
import { computed, nextTick, ref, useId, watch, type ComponentPublicInstance } from "vue";
import type { FloatingReference } from "../../../shared/floating/useFloatingPanel";
import { useAppI18n, type MessageKey, type MessageParams } from "../../../shared/i18n";
import { useContextMenu } from "../../../shared/menu/useContextMenu";
import { useSubmenu } from "../../../shared/menu/useSubmenu";
import MenuItem from "../../../shared/menu/MenuItem.vue";
import MenuSeparator from "../../../shared/menu/MenuSeparator.vue";
import MenuSurface from "../../../shared/menu/MenuSurface.vue";
import type { Sheet } from "@sheetcraft/core/workbook";
import SheetTabColorPanel from "./SheetTabColorPanel.vue";

const { t } = useAppI18n();
function tr(key: string, params?: MessageParams): string {
  return t(key as unknown as MessageKey, params);
}
const props = defineProps<{
  sheet: Sheet;
  anchor: FloatingReference | null;
  sheetCount: number;
  sheetIndex: number;
  groupedCount?: number;
  isOpen: boolean;
  canMoveLeft?: boolean;
  canMoveRight?: boolean;
  canHide?: boolean;
  canDelete?: boolean;
  structureProtected?: boolean;
  hiddenSheets?: readonly Sheet[];
}>();
const emit = defineEmits<{
  insert: [];
  duplicate: [];
  rename: [];
  moveLeft: [];
  moveRight: [];
  delete: [];
  protect: [value: boolean];
  pin: [value: boolean];
  hide: [];
  restore: [sheetId: string];
  tabColor: [value: string | null];
  ungroup: [];
  selectAll: [];
  close: [restoreFocus: boolean];
}>();
const anchor = computed(() => props.anchor);
const menuSurfaceRef = ref<InstanceType<typeof MenuSurface> | null>(null);
const submenuSurfaceRef = ref<InstanceType<typeof MenuSurface> | null>(null);
const colorActionRef = ref<HTMLElement | null>(null);
const colorPanelOpen = ref(false);
const menuRoot = computed<HTMLElement | null>(() => menuSurfaceRef.value?.rootElement ?? null);
const menuOpen = computed(() => props.isOpen);
const dismissibleOpen = computed(() => props.isOpen && !colorPanelOpen.value);
const groupedCount = computed(() => props.groupedCount ?? 1);
const isMultiGrouped = computed(() => groupedCount.value > 1);
const canMoveLeft = computed(
  () => !isMultiGrouped.value && (props.canMoveLeft ?? props.sheetIndex > 0),
);
const canMoveRight = computed(
  () => !isMultiGrouped.value && (props.canMoveRight ?? props.sheetIndex < props.sheetCount - 1),
);
const canHide = computed(() => props.canHide ?? props.sheetCount > groupedCount.value);
const canDelete = computed(() => props.canDelete ?? props.sheetCount > groupedCount.value);
const hasHiddenSheets = computed(() => (props.hiddenSheets?.length ?? 0) > 0);
const submenuId = `workbook-sheet-unhide-${useId().replaceAll(":", "")}`;
const {
  activeSubmenu,
  submenuElement: submenuRef,
  submenuStyles,
  openSubmenu: revealSubmenu,
  onParentFocusin,
  onParentKeydown,
  onParentMouseover,
  onSubmenuKeydown: handleSubmenuKeydown,
} = useSubmenu<"unhide">({
  parentOpen: menuOpen,
  submenuSurfaceRef,
  getAnchor: () =>
    menuRoot.value?.querySelector<HTMLElement>('[data-sheet-tab-action="unhide"]') ?? null,
  placement: "right-start",
  offset: 4,
});
function submenuName(target: EventTarget | null): "unhide" | undefined {
  if (!(target instanceof HTMLElement)) return undefined;
  return target.closest<HTMLElement>("[data-sheet-tab-action]")?.dataset.sheetTabAction === "unhide"
    ? "unhide"
    : undefined;
}
function onMenuKeydown(event: KeyboardEvent): void {
  const name = submenuName(event.target);
  if (name && !props.structureProtected) onParentKeydown(event, name);
}
function onMenuFocusin(event: FocusEvent): void {
  onParentFocusin(submenuName(event.target));
}
function onMenuMouseover(event: MouseEvent): void {
  const name = submenuName(event.target);
  onParentMouseover(name && !props.structureProtected ? name : undefined);
}
function onSubmenuKeydown(event: KeyboardEvent): void {
  handleSubmenuKeydown(event, true);
}
function openUnhideSubmenu(): void {
  if (!props.structureProtected) revealSubmenu("unhide", true);
}
const { floatingStyles: menuStyle } = useContextMenu({
  anchor,
  panelRef: menuRoot,
  open: dismissibleOpen,
  focusOpen: menuOpen,
  surfaceRef: menuSurfaceRef,
  offset: 4,
  additionalInside: () => [submenuRef.value],
  onDismiss: ({ restoreFocus }) => emit("close", restoreFocus),
});

function menuId(): string {
  return `workbook-sheet-menu-${props.sheet.id}`;
}
function setColorAction(instance: Element | ComponentPublicInstance | null): void {
  if (instance instanceof HTMLElement) {
    colorActionRef.value = instance;
    return;
  }
  colorActionRef.value =
    instance && "$el" in instance && instance.$el instanceof HTMLElement ? instance.$el : null;
}
function closeAfter(action: () => void): void {
  action();
  emit("close", true);
}
function openColorPanel(): void {
  colorPanelOpen.value = true;
}
function closeColorPanel(
  reason: "escape" | "outside-pointer" | "outside-focus" | "programmatic",
  restoreFocus: boolean,
): void {
  colorPanelOpen.value = false;
  if (reason === "outside-pointer" || reason === "outside-focus") {
    emit("close", false);
    return;
  }
  if (restoreFocus) void nextTick(() => colorActionRef.value?.focus());
}
function applyTabColor(value: string | null): void {
  colorPanelOpen.value = false;
  closeAfter(() => emit("tabColor", value));
}

watch(
  () => props.isOpen,
  () => {
    colorPanelOpen.value = false;
  },
  { flush: "post", immediate: true },
);
</script>

<template>
  <Teleport to="body">
    <MenuSurface
      v-if="isOpen"
      :id="menuId()"
      ref="menuSurfaceRef"
      class="workbook-sheet-tabs__menu"
      :label="t('sheetTabs.menu', { name: sheet.name })"
      :style="menuStyle"
      @focusin="onMenuFocusin"
      @keydown="onMenuKeydown"
      @mouseover="onMenuMouseover"
    >
      <MenuItem
        data-sheet-tab-action="insert"
        :disabled="structureProtected"
        @select="closeAfter(() => emit('insert'))"
        ><template #icon><Plus :size="15" /></template>{{ t("sheetTabs.add") }}</MenuItem
      >
      <MenuItem
        data-sheet-tab-action="duplicate"
        :disabled="structureProtected || isMultiGrouped"
        @select="closeAfter(() => emit('duplicate'))"
        ><template #icon><Copy :size="15" /></template
        >{{ t("sheetTabs.duplicateAction") }}</MenuItem
      >
      <MenuItem
        data-sheet-tab-action="rename"
        :disabled="structureProtected || isMultiGrouped"
        @select="closeAfter(() => emit('rename'))"
        ><template #icon><Pencil :size="15" /></template>{{ t("sheetTabs.renameAction") }}</MenuItem
      >
      <MenuItem
        data-sheet-tab-action="protect"
        :disabled="isMultiGrouped"
        @select="closeAfter(() => emit('protect', !sheet.properties.protected))"
        ><template #icon><LockKeyhole :size="15" /></template
        >{{
          t(sheet.properties.protected ? "sheetTabs.unprotectAction" : "sheetTabs.protectAction")
        }}</MenuItem
      >
      <MenuItem :ref="setColorAction" data-sheet-tab-action="tab-color" @select="openColorPanel"
        ><template #icon><Palette :size="15" /></template
        >{{ t("sheetTabs.tabColorAction") }}</MenuItem
      >
      <MenuSeparator />
      <MenuItem
        data-sheet-tab-action="pin"
        :disabled="isMultiGrouped"
        @select="closeAfter(() => emit('pin', !sheet.properties.pinned))"
        ><template #icon><Pin :size="15" /></template
        >{{
          t(sheet.properties.pinned ? "sheetTabs.unpinAction" : "sheetTabs.pinAction")
        }}</MenuItem
      >
      <MenuItem
        data-sheet-tab-action="move-left"
        :disabled="!canMoveLeft"
        @select="closeAfter(() => emit('moveLeft'))"
        ><template #icon><ArrowLeft :size="15" /></template
        >{{ t("sheetTabs.moveLeftAction") }}</MenuItem
      >
      <MenuItem
        data-sheet-tab-action="move-right"
        :disabled="!canMoveRight"
        @select="closeAfter(() => emit('moveRight'))"
        ><template #icon><ArrowRight :size="15" /></template
        >{{ t("sheetTabs.moveRightAction") }}</MenuItem
      >
      <MenuItem
        data-sheet-tab-action="hide"
        :disabled="!canHide"
        @select="closeAfter(() => emit('hide'))"
        ><template #icon><EyeOff :size="15" /></template
        >{{
          isMultiGrouped
            ? tr("sheetTabs.hideSelected", { count: groupedCount })
            : t(sheet.properties.hidden ? "sheetTabs.restoreAction" : "sheetTabs.hideAction")
        }}</MenuItem
      >
      <MenuItem
        v-if="hasHiddenSheets"
        data-sheet-tab-action="unhide"
        :disabled="structureProtected"
        :aria-haspopup="true"
        :aria-expanded="activeSubmenu === 'unhide'"
        :aria-controls="activeSubmenu === 'unhide' ? submenuId : undefined"
        @select="openUnhideSubmenu"
        ><template #icon><Eye :size="15" /></template>{{ t("sheetTabs.restoreAction") }}
        <template #shortcut><ChevronRight :size="14" aria-hidden="true" /></template>
      </MenuItem>
      <template v-if="isMultiGrouped">
        <MenuSeparator />
        <MenuItem data-sheet-tab-action="select-all" @select="closeAfter(() => emit('selectAll'))"
          ><template #icon><Layers :size="15" /></template>{{ tr("sheetTabs.selectAll") }}</MenuItem
        >
        <MenuItem data-sheet-tab-action="ungroup" @select="closeAfter(() => emit('ungroup'))"
          ><template #icon><Ungroup :size="15" /></template>{{ tr("sheetTabs.ungroup") }}</MenuItem
        >
      </template>
      <MenuSeparator />
      <MenuItem
        danger
        data-sheet-tab-action="delete"
        :disabled="!canDelete"
        @select="closeAfter(() => emit('delete'))"
        ><template #icon><Trash2 :size="15" /></template
        >{{
          isMultiGrouped
            ? tr("sheetTabs.deleteSelected", { count: groupedCount })
            : t("sheetTabs.deleteAction")
        }}</MenuItem
      >
    </MenuSurface>
    <MenuSurface
      v-if="isOpen && hasHiddenSheets && activeSubmenu === 'unhide'"
      :id="submenuId"
      ref="submenuSurfaceRef"
      class="workbook-sheet-tabs__submenu"
      :label="t('sheetTabs.hiddenSheets')"
      :style="submenuStyles"
      @keydown="onSubmenuKeydown"
    >
      <MenuItem
        v-for="hidden in hiddenSheets"
        :key="hidden.id"
        :data-sheet-unhide-id="hidden.id"
        :disabled="structureProtected"
        @select="closeAfter(() => emit('restore', hidden.id))"
        ><template #icon><Eye :size="15" /></template>{{ hidden.name }}</MenuItem
      >
    </MenuSurface>
  </Teleport>
  <SheetTabColorPanel
    :anchor="colorActionRef"
    :open="colorPanelOpen"
    :value="sheet.properties.tabColor"
    @close="closeColorPanel"
    @apply="applyTabColor"
  />
</template>
