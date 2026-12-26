<script setup lang="ts">
import {
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  LockKeyhole,
  Pin,
  Plus,
} from "lucide-vue-next";
import {
  computed,
  getCurrentInstance,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type ComponentPublicInstance,
} from "vue";
import { useAppI18n, type MessageKey, type MessageParams } from "../../../shared/i18n";
import { vIconAction } from "../../../shared/focus/icon-action";
import type { FloatingReference } from "../../../shared/floating/useFloatingPanel";
import { createContextMenuPoint } from "../../../shared/menu/useContextMenu";
import type { Sheet, SheetProperties } from "@sheetcraft/core/workbook";
import { getVisibleSheets } from "../sheet-navigation";
import type { SheetTabActions } from "../workbook-status-bar-actions";
import { getSheetTabColorStyles } from "../sheet-tab-color";
import SheetTabMenu from "./SheetTabMenu.vue";
import WorkbookSheetNavigator from "./WorkbookSheetNavigator.vue";

export type SheetTabGroupActions = {
  selectGroup(sheetId: string, modifiers?: { ctrlKey?: boolean; shiftKey?: boolean }): void;
  selectAll(): void;
  ungroup(): void;
  hideMany(sheetIds: readonly string[]): void;
  deleteMany(sheetIds: readonly string[]): void;
  colorMany(sheetIds: readonly string[], tabColor: string | null): void;
};

const { t } = useAppI18n();
function tr(key: string, params?: MessageParams): string {
  return t(key as unknown as MessageKey, params);
}
const instance = getCurrentInstance();

const props = defineProps<{
  sheets: readonly Sheet[];
  activeSheetId: string;
  groupedSheetIds?: readonly string[];
  structureProtected?: boolean;
  compact?: boolean;
  actions: SheetTabActions & Partial<SheetTabGroupActions>;
}>();

const emit = defineEmits<{
  contentWidth: [width: number];
  selectGroup: [payload: { sheetId: string; ctrlKey: boolean; shiftKey: boolean }];
  selectAll: [];
  ungroup: [];
  hideMany: [sheetIds: string[]];
  deleteMany: [sheetIds: string[]];
  colorMany: [payload: { sheetIds: string[]; tabColor: string | null }];
}>();

const visibleSheets = computed(() => getVisibleSheets(props.sheets));
const hiddenSheets = computed(() => props.sheets.filter((sheet) => sheet.properties.hidden));
const activeSheetIndex = computed(() =>
  visibleSheets.value.findIndex((sheet) => sheet.id === props.activeSheetId),
);
const activeSheet = computed(() => visibleSheets.value[activeSheetIndex.value]);
const previousSheet = computed(() => visibleSheets.value[activeSheetIndex.value - 1]);
const nextSheet = computed(() =>
  activeSheet.value ? visibleSheets.value[activeSheetIndex.value + 1] : undefined,
);
const localGroupedSheetIds = ref<string[]>([]);
const localGroupAnchorId = ref<string | null>(null);
const effectiveGroupedIds = computed<string[]>(() => {
  const visibleIds = new Set(visibleSheets.value.map((sheet) => sheet.id));
  const raw = props.groupedSheetIds ?? localGroupedSheetIds.value;
  return raw.filter((id) => visibleIds.has(id));
});
const groupedSet = computed(() => new Set(effectiveGroupedIds.value));
const isMultiGrouped = computed(() => effectiveGroupedIds.value.length > 1);

function isSheetGrouped(sheetId: string): boolean {
  return isMultiGrouped.value && groupedSet.value.has(sheetId);
}

watch(
  () => [visibleSheets.value.map((sheet) => sheet.id).join("|"), props.activeSheetId],
  () => {
    if (props.groupedSheetIds !== undefined || localGroupedSheetIds.value.length === 0) {
      return;
    }
    const visibleIds = new Set(visibleSheets.value.map((sheet) => sheet.id));
    const filtered = localGroupedSheetIds.value.filter((id) => visibleIds.has(id));
    if (filtered.length === 0 || !filtered.includes(props.activeSheetId)) {
      localGroupedSheetIds.value = [];
      localGroupAnchorId.value = null;
    } else if (filtered.length !== localGroupedSheetIds.value.length) {
      localGroupedSheetIds.value = filtered;
    }
  },
  { flush: "sync" },
);

function moveTarget(sheet: Sheet, direction: -1 | 1): Sheet | undefined {
  if (props.structureProtected) return;
  const group = visibleSheets.value.filter(
    (entry) => entry.properties.pinned === sheet.properties.pinned,
  );
  return group[group.findIndex((entry) => entry.id === sheet.id) + direction];
}

function updatePropertiesFromMenu(sheet: Sheet, patch: Partial<SheetProperties>): void {
  closeMenu();
  props.actions.updateProperties({ sheetId: sheet.id, patch });
  void nextTick(() => tabButtons.get(patch.hidden ? props.activeSheetId : sheet.id)?.focus());
}

function setTabColor(sheet: Sheet, color: string | null): void {
  const normalized = color?.toUpperCase() ?? null;
  if (menuGroupedSheetIds.value.length > 1) {
    const ids = [...menuGroupedSheetIds.value];
    closeMenu();
    if (props.actions.colorMany) {
      props.actions.colorMany(ids, normalized);
    } else {
      emit("colorMany", { sheetIds: ids, tabColor: normalized });
    }
    void nextTick(() => tabButtons.get(sheet.id)?.focus());
    return;
  }
  updatePropertiesFromMenu(sheet, { tabColor: normalized ?? undefined });
}

const renamingSheetId = ref<string>();
const renderedSheets = computed(() => {
  if (!props.compact) return visibleSheets.value;
  // Keep the keyed input mounted when switching layouts while renaming another sheet.
  const sheet =
    visibleSheets.value.find((sheet) => sheet.id === renamingSheetId.value) ?? activeSheet.value;
  return sheet ? [sheet] : [];
});
const renameValue = ref("");
const renameInput = ref<HTMLInputElement>();
const isRenameComposing = ref(false);
const tabButtons = new Map<string, HTMLButtonElement>();
const tabList = ref<HTMLDivElement>();
const navigation = ref<HTMLDivElement>();
const addButton = ref<HTMLElement>();
const overflowButton = ref<HTMLElement>();
const compactMenuButton = ref<HTMLElement>();
const groupBadge = ref<HTMLElement>();
const hasOverflow = ref(false);
const canScrollLeft = ref(false);
const canScrollRight = ref(false);
let resizeObserver: ResizeObserver | undefined;
const openMenuSheetId = ref<string>();
const menuSheet = computed(() => props.sheets.find((sheet) => sheet.id === openMenuSheetId.value));
const menuGroupedSheetIds = computed(() => {
  const target = menuSheet.value;
  if (!target) return [];
  return isMultiGrouped.value && groupedSet.value.has(target.id)
    ? effectiveGroupedIds.value
    : [target.id];
});
const menuAnchor = ref<FloatingReference | null>(null);
const draggedSheetId = ref<string>();
const dropTarget = ref<{ sheetId: string; side: "before" | "after" }>();
let suppressNextTabClick = false;
let suppressClickTimer: ReturnType<typeof setTimeout> | undefined;

function setRenameInput(input: Element | ComponentPublicInstance | null): void {
  renameInput.value = input instanceof HTMLInputElement ? input : undefined;
}

function setTabButton(sheetId: string, element: Element | ComponentPublicInstance | null): void {
  if (element instanceof HTMLButtonElement) {
    tabButtons.set(sheetId, element);
  } else {
    tabButtons.delete(sheetId);
  }
}

function startRename(sheet: Sheet): void {
  if (props.structureProtected) return;
  closeMenu();
  renamingSheetId.value = sheet.id;
  renameValue.value = sheet.name;
  isRenameComposing.value = false;
  void nextTick(() => {
    renameInput.value?.focus();
    renameInput.value?.select();
  });
}

function commitRename(sheet: Sheet): void {
  if (renamingSheetId.value !== sheet.id || isRenameComposing.value) return;
  const name = renameValue.value.trim();
  renamingSheetId.value = undefined;
  if (!props.structureProtected && name !== sheet.name) {
    props.actions.rename({ sheetId: sheet.id, name });
  }
  void nextTick(() => tabButtons.get(sheet.id)?.focus());
}

function cancelRename(): void {
  const sheetId = renamingSheetId.value;
  renamingSheetId.value = undefined;
  isRenameComposing.value = false;
  if (sheetId) {
    void nextTick(() => tabButtons.get(sheetId)?.focus());
  }
}

function onRenameKeydown(sheet: Sheet, event: KeyboardEvent): void {
  if (isRenameComposing.value || event.isComposing || event.keyCode === 229) return;
  if (event.key === "Enter") {
    event.preventDefault();
    commitRename(sheet);
  } else if (event.key === "Escape") {
    event.preventDefault();
    cancelRename();
  }
}

function closeMenu(restoreFocus = false): void {
  const sheetId = openMenuSheetId.value;
  const trigger = menuAnchor.value === compactMenuButton.value ? compactMenuButton.value : null;
  openMenuSheetId.value = undefined;
  menuAnchor.value = null;
  if (restoreFocus && sheetId) {
    void nextTick(() => (trigger ?? tabButtons.get(sheetId))?.focus());
  }
}

function openMenu(sheet: Sheet, pointer?: { clientX: number; clientY: number }): void {
  const trigger = tabButtons.get(sheet.id) ?? null;
  menuAnchor.value = pointer ? createContextMenuPoint(pointer, trigger) : trigger;
  openMenuSheetId.value = sheet.id;
}

function openCompactMenu(): void {
  if (!activeSheet.value || !compactMenuButton.value) return;
  if (
    openMenuSheetId.value === activeSheet.value.id &&
    menuAnchor.value === compactMenuButton.value
  ) {
    closeMenu(true);
    return;
  }
  menuAnchor.value = compactMenuButton.value;
  openMenuSheetId.value = activeSheet.value.id;
}

function renameFromMenu(sheet: Sheet): void {
  closeMenu();
  startRename(sheet);
}

function duplicateFromMenu(sheet: Sheet): void {
  if (props.structureProtected) return;
  closeMenu();
  props.actions.duplicate(sheet.id);
  void nextTick(() => tabButtons.get(props.activeSheetId)?.focus());
}

function moveFromMenu(sheet: Sheet, direction: -1 | 1): void {
  const target = moveTarget(sheet, direction);
  if (!target) return;
  const toIndex = props.sheets.indexOf(target);
  closeMenu();
  props.actions.move({ sheetId: sheet.id, toIndex });
  void nextTick(() => tabButtons.get(sheet.id)?.focus());
}

function deleteFromMenu(sheet: Sheet): void {
  if (props.structureProtected) return;
  if (menuGroupedSheetIds.value.length > 1) {
    const ids = [...menuGroupedSheetIds.value];
    if (visibleSheets.value.length - ids.length < 1) return;
    closeMenu();
    if (props.actions.deleteMany) {
      props.actions.deleteMany(ids);
    } else {
      emit("deleteMany", ids);
    }
    return;
  }
  if (visibleSheets.value.length <= 1) {
    return;
  }
  closeMenu();
  props.actions.delete(sheet.id);
}

function hideFromMenu(sheet: Sheet): void {
  if (props.structureProtected) return;
  if (menuGroupedSheetIds.value.length > 1) {
    const ids = [...menuGroupedSheetIds.value];
    if (visibleSheets.value.length - ids.length < 1) return;
    closeMenu();
    if (props.actions.hideMany) {
      props.actions.hideMany(ids);
    } else {
      emit("hideMany", ids);
    }
    void nextTick(() => tabButtons.get(props.activeSheetId)?.focus());
    return;
  }
  updatePropertiesFromMenu(sheet, { hidden: true });
}

function ungroupFromMenu(): void {
  closeMenu(true);
  if (props.actions.ungroup) {
    props.actions.ungroup();
  } else {
    if (props.groupedSheetIds === undefined) {
      localGroupedSheetIds.value = [];
      localGroupAnchorId.value = null;
    }
    emit("ungroup");
  }
}

function selectAllFromMenu(): void {
  closeMenu(true);
  if (props.actions.selectAll) {
    props.actions.selectAll();
  } else {
    if (props.groupedSheetIds === undefined) {
      localGroupedSheetIds.value = visibleSheets.value.map((sheet) => sheet.id);
      localGroupAnchorId.value = props.activeSheetId;
    }
    emit("selectAll");
  }
}

function selectSheet(sheetId: string): void {
  closeMenu();
  props.actions.select(sheetId);
}

function restoreSheet(sheetId: string): void {
  if (!props.structureProtected) props.actions.restore(sheetId);
}

function addSheet(): void {
  if (props.structureProtected) return;
  closeMenu();
  props.actions.add();
}

function updateScrollState(): void {
  const list = tabList.value;
  if (!list || props.compact) return;
  if (navigation.value && addButton.value) {
    const navigationMargin = Number.parseFloat(getComputedStyle(navigation.value).marginRight) || 0;
    emit(
      "contentWidth",
      Math.ceil(
        navigation.value.getBoundingClientRect().width +
          navigationMargin +
          list.scrollWidth +
          addButton.value.getBoundingClientRect().width +
          (groupBadge.value?.getBoundingClientRect().width ?? 0),
      ),
    );
  }
  // Exclude the overflow entry's own space so it disappears once all tabs fit.
  const contentWidth = list.firstElementChild?.scrollWidth || list.scrollWidth;
  const availableWidth = list.clientWidth + (overflowButton.value?.offsetWidth ?? 0);
  hasOverflow.value = contentWidth > availableWidth + 1;
  canScrollLeft.value = list.scrollLeft > 1;
  canScrollRight.value = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
}

function revealActiveSheet(): void {
  const list = tabList.value;
  if (!list || props.compact) return;
  const item = tabButtons.get(props.activeSheetId)?.parentElement;
  if (!item) return;
  const viewport = list.getBoundingClientRect();
  const tab = item.getBoundingClientRect();
  if (tab.left < viewport.left) {
    list.scrollLeft += tab.left - viewport.left;
  } else if (tab.right > viewport.right) {
    list.scrollLeft += tab.right - viewport.right;
  }
  updateScrollState();
}

function navigateTabs(direction: -1 | 1): void {
  if (props.compact) {
    const sheet = direction < 0 ? previousSheet.value : nextSheet.value;
    if (sheet) selectSheet(sheet.id);
    return;
  }
  const list = tabList.value;
  if (!list) return;
  closeMenu();
  list.scrollLeft += direction * Math.max(80, list.clientWidth * 0.7);
  updateScrollState();
}

function scrollTabsToEdge(direction: -1 | 1): void {
  const list = tabList.value;
  if (!list) return;
  closeMenu();
  list.scrollLeft = direction === -1 ? 0 : Math.max(0, list.scrollWidth - list.clientWidth);
  updateScrollState();
}

function onTabWheel(event: WheelEvent): void {
  const list = tabList.value;
  if (!list || props.compact || !hasOverflow.value || event.ctrlKey || event.deltaX !== 0) return;
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? list.clientWidth : 1;
  const previous = list.scrollLeft;
  list.scrollLeft += event.deltaY * unit;
  if (list.scrollLeft !== previous) {
    event.preventDefault();
    closeMenu();
    updateScrollState();
  }
}

watch(
  () => [
    props.activeSheetId,
    ...visibleSheets.value.map(
      (sheet) =>
        `${sheet.id}:${sheet.name}:${sheet.properties.pinned}:${sheet.properties.protected}`,
    ),
  ],
  () => {
    if (
      openMenuSheetId.value &&
      !renderedSheets.value.some((sheet) => sheet.id === openMenuSheetId.value)
    )
      closeMenu();
    void nextTick(revealActiveSheet);
  },
  { flush: "post" },
);

watch(
  () => props.compact,
  () => {
    closeMenu();
    clearDragState();
    void nextTick(revealActiveSheet);
  },
);

onMounted(() => {
  if (typeof ResizeObserver !== "undefined" && tabList.value) {
    resizeObserver = new ResizeObserver(revealActiveSheet);
    resizeObserver.observe(tabList.value);
    if (tabList.value.firstElementChild) {
      resizeObserver.observe(tabList.value.firstElementChild);
    }
  }
  revealActiveSheet();
});

function applyLocalGroupSelection(
  sheetId: string,
  modifiers: { ctrlKey: boolean; shiftKey: boolean },
): void {
  const visible = visibleSheets.value;
  if (!visible.some((sheet) => sheet.id === sheetId)) return;

  if (!modifiers.ctrlKey && !modifiers.shiftKey) {
    if (localGroupedSheetIds.value.length > 1 && localGroupedSheetIds.value.includes(sheetId)) {
      localGroupAnchorId.value = sheetId;
      selectSheet(sheetId);
    } else {
      localGroupedSheetIds.value = [sheetId];
      localGroupAnchorId.value = sheetId;
      selectSheet(sheetId);
    }
    return;
  }

  closeMenu();
  if (modifiers.shiftKey) {
    const anchorId =
      localGroupAnchorId.value && visible.some((sheet) => sheet.id === localGroupAnchorId.value)
        ? localGroupAnchorId.value
        : props.activeSheetId;
    localGroupAnchorId.value = anchorId;
    const anchorIndex = visible.findIndex((sheet) => sheet.id === anchorId);
    const targetIndex = visible.findIndex((sheet) => sheet.id === sheetId);
    if (anchorIndex >= 0 && targetIndex >= 0) {
      const start = Math.min(anchorIndex, targetIndex);
      const end = Math.max(anchorIndex, targetIndex);
      const rangeIds = visible.slice(start, end + 1).map((sheet) => sheet.id);
      let nextIds = rangeIds;
      if (modifiers.ctrlKey) {
        const base =
          localGroupedSheetIds.value.length > 0
            ? localGroupedSheetIds.value
            : [props.activeSheetId];
        const combined = new Set([...base, ...rangeIds]);
        nextIds = visible.filter((sheet) => combined.has(sheet.id)).map((sheet) => sheet.id);
      }
      localGroupedSheetIds.value = nextIds;
      if (!nextIds.includes(props.activeSheetId)) {
        props.actions.select(sheetId);
      }
    }
    return;
  }

  const base =
    localGroupedSheetIds.value.length > 0
      ? localGroupedSheetIds.value.filter((id) => visible.some((sheet) => sheet.id === id))
      : [props.activeSheetId];
  const baseSet = new Set(base.length > 0 ? base : [props.activeSheetId]);
  if (baseSet.has(sheetId)) {
    if (baseSet.size <= 1) {
      localGroupedSheetIds.value = [sheetId];
      localGroupAnchorId.value = sheetId;
      return;
    }
    baseSet.delete(sheetId);
    const nextIds = visible.filter((sheet) => baseSet.has(sheet.id)).map((sheet) => sheet.id);
    localGroupedSheetIds.value = nextIds;
    if (localGroupAnchorId.value === sheetId || !baseSet.has(localGroupAnchorId.value ?? "")) {
      localGroupAnchorId.value = nextIds[0] ?? null;
    }
    if (props.activeSheetId === sheetId && nextIds[0]) {
      props.actions.select(nextIds[0]);
    }
  } else {
    baseSet.add(sheetId);
    localGroupedSheetIds.value = visible
      .filter((sheet) => baseSet.has(sheet.id))
      .map((sheet) => sheet.id);
    localGroupAnchorId.value = sheetId;
  }
}

function selectWithModifiers(sheetId: string, event: MouseEvent | KeyboardEvent): void {
  const ctrlKey = event.ctrlKey || event.metaKey;
  const shiftKey = event.shiftKey;
  if (props.actions.selectGroup) {
    closeMenu();
    props.actions.selectGroup(sheetId, { ctrlKey, shiftKey });
    return;
  }
  if (instance?.vnode.props?.onSelectGroup) {
    closeMenu();
    emit("selectGroup", { sheetId, ctrlKey, shiftKey });
    return;
  }
  if (props.groupedSheetIds !== undefined) {
    closeMenu();
    emit("selectGroup", { sheetId, ctrlKey, shiftKey });
    if (!ctrlKey && !shiftKey) {
      props.actions.select(sheetId);
    }
    return;
  }
  applyLocalGroupSelection(sheetId, { ctrlKey, shiftKey });
  emit("selectGroup", { sheetId, ctrlKey, shiftKey });
}

function onTabClick(sheetId: string, event: MouseEvent): void {
  if (suppressNextTabClick) {
    suppressNextTabClick = false;
    return;
  }
  selectWithModifiers(sheetId, event);
}

function onSheetContextMenu(sheet: Sheet, event: MouseEvent): void {
  if (draggedSheetId.value) {
    return;
  }
  event.preventDefault();
  openMenu(sheet, event);
}

function getDragSide(event: DragEvent): "before" | "after" {
  const target = event.currentTarget;
  if (!(target instanceof HTMLElement)) {
    return "after";
  }
  const rect = target.getBoundingClientRect();
  return event.clientX < rect.left + rect.width / 2 ? "before" : "after";
}

function getDropIndex(targetSheetId: string, side: "before" | "after"): number | undefined {
  const sourceSheetId = draggedSheetId.value;
  if (!sourceSheetId || sourceSheetId === targetSheetId) {
    return undefined;
  }
  const sourceIndex = props.sheets.findIndex((sheet) => sheet.id === sourceSheetId);
  const targetIndex = props.sheets.findIndex((sheet) => sheet.id === targetSheetId);
  if (sourceIndex < 0 || targetIndex < 0) {
    return undefined;
  }
  if (props.sheets[sourceIndex]?.properties.pinned !== props.sheets[targetIndex]?.properties.pinned)
    return undefined;
  const insertionIndex = targetIndex + (side === "after" ? 1 : 0);
  return Math.max(
    0,
    Math.min(props.sheets.length - 1, insertionIndex - (sourceIndex < insertionIndex ? 1 : 0)),
  );
}

function clearDragState(): void {
  draggedSheetId.value = undefined;
  dropTarget.value = undefined;
}

function suppressTabClick(): void {
  suppressNextTabClick = true;
  if (suppressClickTimer !== undefined) {
    clearTimeout(suppressClickTimer);
  }
  suppressClickTimer = setTimeout(() => {
    suppressNextTabClick = false;
    suppressClickTimer = undefined;
  });
}

function onTabDragStart(sheetId: string, event: DragEvent): void {
  if (props.compact || props.structureProtected || renamingSheetId.value === sheetId) {
    event.preventDefault();
    return;
  }
  closeMenu();
  draggedSheetId.value = sheetId;
  event.dataTransfer?.setData("text/plain", sheetId);
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "copyMove";
  }
}

function onTabDragOver(sheet: Sheet, event: DragEvent): void {
  const sourceSheetId = draggedSheetId.value;
  const isCopy = Boolean(event.ctrlKey || event.metaKey);
  const side = getDragSide(event);
  if (!sourceSheetId) {
    dropTarget.value = undefined;
    return;
  }
  const source = props.sheets.find((entry) => entry.id === sourceSheetId);
  const samePinGroup = source?.properties.pinned === sheet.properties.pinned;
  if (
    !samePinGroup ||
    (!isCopy && (sheet.id === sourceSheetId || getDropIndex(sheet.id, side) === undefined))
  ) {
    dropTarget.value = undefined;
    return;
  }
  event.preventDefault();
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = isCopy ? "copy" : "move";
  }
  dropTarget.value = { sheetId: sheet.id, side };
}

function onTabDrop(sheet: Sheet, event: DragEvent): void {
  event.preventDefault();
  const side = getDragSide(event);
  const isCopy = Boolean(event.ctrlKey || event.metaKey);
  const sourceSheetId = draggedSheetId.value;
  const targetIndex = props.sheets.findIndex((entry) => entry.id === sheet.id);
  const toIndex = getDropIndex(sheet.id, side);
  suppressTabClick();
  clearDragState();
  if (!sourceSheetId || targetIndex < 0) {
    return;
  }
  if (isCopy) {
    const source = props.sheets.find((entry) => entry.id === sourceSheetId);
    if (source?.properties.pinned !== sheet.properties.pinned) return;
    const insertionIndex = targetIndex + (side === "after" ? 1 : 0);
    props.actions.duplicate(sourceSheetId, insertionIndex);
    return;
  }
  if (toIndex === undefined) {
    return;
  }
  props.actions.move({ sheetId: sourceSheetId, toIndex });
  void nextTick(() => tabButtons.get(sourceSheetId)?.focus());
}

function onTabDragEnd(): void {
  if (draggedSheetId.value) {
    suppressTabClick();
  }
  clearDragState();
}

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  if (suppressClickTimer !== undefined) {
    clearTimeout(suppressClickTimer);
  }
});

function onTabKeydown(sheetId: string, event: KeyboardEvent): void {
  const index = visibleSheets.value.findIndex((sheet) => sheet.id === sheetId);
  if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
    event.preventDefault();
    const sheet = visibleSheets.value[index];
    if (sheet) openMenu(sheet);
    return;
  }
  if (event.altKey && event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    event.preventDefault();
    const sheet = visibleSheets.value[index];
    if (sheet) moveFromMenu(sheet, event.key === "ArrowLeft" ? -1 : 1);
    return;
  }
  let nextIndex: number;
  if (event.key === "ArrowLeft") {
    nextIndex = (index - 1 + visibleSheets.value.length) % visibleSheets.value.length;
  } else if (event.key === "ArrowRight") {
    nextIndex = (index + 1) % visibleSheets.value.length;
  } else if (event.key === "Home") {
    nextIndex = 0;
  } else if (event.key === "End") {
    nextIndex = visibleSheets.value.length - 1;
  } else {
    return;
  }

  const sheet = visibleSheets.value[nextIndex];
  if (!sheet) {
    return;
  }
  event.preventDefault();
  closeMenu();
  props.actions.select(sheet.id);
  void nextTick(() => tabButtons.get(sheet.id)?.focus());
}
</script>

<template>
  <div class="workbook-sheet-tabs" :class="{ 'workbook-sheet-tabs--compact': compact }">
    <div ref="navigation" class="workbook-sheet-tabs__navigation">
      <WorkbookSheetNavigator
        :sheets="sheets"
        :active-sheet-id="activeSheetId"
        :grouped-sheet-ids="compact ? effectiveGroupedIds : undefined"
        @select="selectSheet"
        @select-group="selectWithModifiers"
        :structure-protected="structureProtected"
        @restore="restoreSheet"
        @open="closeMenu()"
      />
      <span
        v-if="!compact"
        v-icon-action="!canScrollLeft"
        class="workbook-sheet-tabs__scroll"
        :aria-label="t('sheetTabs.scrollFirst')"
        :title="t('sheetTabs.scrollFirst')"
        @click="scrollTabsToEdge(-1)"
      >
        <ChevronFirst :size="12" aria-hidden="true" />
      </span>
      <span
        v-icon-action="compact ? !previousSheet : !canScrollLeft"
        class="workbook-sheet-tabs__scroll"
        :aria-label="t(compact ? 'sheetTabs.previousSheet' : 'sheetTabs.scrollLeft')"
        :title="t(compact ? 'sheetTabs.previousSheet' : 'sheetTabs.scrollLeft')"
        @click="navigateTabs(-1)"
      >
        <ChevronLeft :size="12" aria-hidden="true" />
      </span>
      <span
        v-icon-action="compact ? !nextSheet : !canScrollRight"
        class="workbook-sheet-tabs__scroll"
        :aria-label="t(compact ? 'sheetTabs.nextSheet' : 'sheetTabs.scrollRight')"
        :title="t(compact ? 'sheetTabs.nextSheet' : 'sheetTabs.scrollRight')"
        @click="navigateTabs(1)"
      >
        <ChevronRight :size="12" aria-hidden="true" />
      </span>
      <span
        v-if="!compact"
        v-icon-action="!canScrollRight"
        class="workbook-sheet-tabs__scroll"
        :aria-label="t('sheetTabs.scrollLast')"
        :title="t('sheetTabs.scrollLast')"
        @click="scrollTabsToEdge(1)"
      >
        <ChevronLast :size="12" aria-hidden="true" />
      </span>
    </div>
    <div
      ref="tabList"
      class="workbook-sheet-tabs__viewport"
      @scroll="updateScrollState"
      @wheel="onTabWheel"
    >
      <div class="workbook-sheet-tabs__list" role="tablist" :aria-label="t('sheetTabs.list')">
        <div
          v-for="sheet in renderedSheets"
          :key="sheet.id"
          class="workbook-sheet-tabs__item"
          :class="{
            'is-active': sheet.id === props.activeSheetId,
            'is-grouped': isSheetGrouped(sheet.id),
            'has-tab-color': !!sheet.properties.tabColor,
            'is-menu-open': openMenuSheetId === sheet.id,
            'is-dragging': draggedSheetId === sheet.id,
            'is-drop-before': dropTarget?.sheetId === sheet.id && dropTarget.side === 'before',
            'is-drop-after': dropTarget?.sheetId === sheet.id && dropTarget.side === 'after',
          }"
          :style="getSheetTabColorStyles(sheet.properties.tabColor)"
          @contextmenu="onSheetContextMenu(sheet, $event)"
          @dragover="onTabDragOver(sheet, $event)"
          @drop="onTabDrop(sheet, $event)"
        >
          <input
            v-if="renamingSheetId === sheet.id"
            :id="`sheet-tab-rename-${sheet.id}`"
            name="sheet-tab-rename"
            :ref="setRenameInput"
            v-model="renameValue"
            class="workbook-sheet-tabs__rename-input"
            :aria-label="t('sheetTabs.rename', { name: sheet.name })"
            @blur="
              isRenameComposing = false;
              commitRename(sheet);
            "
            @compositionstart="isRenameComposing = true"
            @compositionend="isRenameComposing = false"
            @keydown="onRenameKeydown(sheet, $event)"
          />
          <button
            v-else
            :ref="(element) => setTabButton(sheet.id, element)"
            class="workbook-sheet-tabs__tab"
            :class="{
              'is-active': sheet.id === props.activeSheetId,
              'is-grouped': isSheetGrouped(sheet.id),
            }"
            type="button"
            role="tab"
            :aria-selected="sheet.id === props.activeSheetId"
            :data-sheet-grouped="isSheetGrouped(sheet.id) ? 'true' : undefined"
            aria-haspopup="menu"
            :aria-expanded="openMenuSheetId === sheet.id"
            :aria-controls="
              openMenuSheetId === sheet.id ? `workbook-sheet-menu-${sheet.id}` : undefined
            "
            aria-keyshortcuts="Shift+F10 Alt+Shift+ArrowLeft Alt+Shift+ArrowRight"
            :tabindex="sheet.id === props.activeSheetId ? 0 : -1"
            :title="t('sheetTabs.renameHint', { name: sheet.name })"
            :draggable="!compact && !structureProtected && renamingSheetId !== sheet.id"
            @click="onTabClick(sheet.id, $event)"
            @dblclick="startRename(sheet)"
            @dragstart="onTabDragStart(sheet.id, $event)"
            @dragend="onTabDragEnd"
            @keydown="onTabKeydown(sheet.id, $event)"
          >
            <Pin
              v-if="sheet.properties.pinned"
              class="workbook-sheet-tabs__state-icon"
              :size="12"
              :aria-label="t('sheetTabs.pinnedHint')"
            />
            <LockKeyhole
              v-if="sheet.properties.protected"
              class="workbook-sheet-tabs__state-icon"
              :size="12"
              :aria-label="t('sheetTabs.protectedHint')"
            />
            <span class="workbook-sheet-tabs__name">{{ sheet.name }}</span>
          </button>
        </div>
      </div>
    </div>
    <div v-if="!compact && hasOverflow" ref="overflowButton" class="workbook-sheet-tabs__overflow">
      <WorkbookSheetNavigator
        variant="overflow"
        :sheets="sheets"
        :active-sheet-id="activeSheetId"
        :structure-protected="structureProtected"
        @select="selectSheet"
        @restore="restoreSheet"
        @open="closeMenu()"
      />
    </div>
    <span
      v-if="compact && activeSheet"
      ref="compactMenuButton"
      v-icon-action
      class="workbook-sheet-tabs__menu-trigger"
      :aria-label="t('sheetTabs.menu', { name: activeSheet.name })"
      :title="t('sheetTabs.menu', { name: activeSheet.name })"
      aria-haspopup="menu"
      :aria-expanded="openMenuSheetId === activeSheet.id"
      :aria-controls="
        openMenuSheetId === activeSheet.id ? `workbook-sheet-menu-${activeSheet.id}` : undefined
      "
      @click="openCompactMenu"
    >
      <Ellipsis :size="16" aria-hidden="true" />
    </span>
    <span
      ref="addButton"
      v-icon-action="structureProtected"
      class="workbook-sheet-tabs__add"
      :aria-label="t('sheetTabs.add')"
      :title="t('sheetTabs.add')"
      @click="addSheet"
    >
      <Plus :size="16" aria-hidden="true" />
    </span>
    <span
      v-if="isMultiGrouped"
      ref="groupBadge"
      class="workbook-sheet-tabs__group-badge"
      data-sheet-group-badge
    >
      {{ tr("sheetTabs.groupBadge", { count: effectiveGroupedIds.length }) }}
    </span>
    <SheetTabMenu
      v-if="menuSheet"
      :sheet="menuSheet"
      :anchor="menuAnchor"
      :sheet-count="visibleSheets.length"
      :grouped-count="menuGroupedSheetIds.length"
      :structure-protected="structureProtected"
      :hidden-sheets="hiddenSheets"
      :sheet-index="visibleSheets.indexOf(menuSheet)"
      :can-move-left="!!moveTarget(menuSheet, -1)"
      :can-move-right="!!moveTarget(menuSheet, 1)"
      :can-hide="!structureProtected && visibleSheets.length > menuGroupedSheetIds.length"
      :can-delete="!structureProtected && visibleSheets.length > menuGroupedSheetIds.length"
      :is-open="true"
      @insert="addSheet"
      @duplicate="duplicateFromMenu(menuSheet)"
      @rename="renameFromMenu(menuSheet)"
      @move-left="moveFromMenu(menuSheet, -1)"
      @move-right="moveFromMenu(menuSheet, 1)"
      @delete="deleteFromMenu(menuSheet)"
      @protect="updatePropertiesFromMenu(menuSheet, { protected: $event })"
      @pin="updatePropertiesFromMenu(menuSheet, { pinned: $event })"
      @hide="hideFromMenu(menuSheet)"
      @restore="restoreSheet"
      @tab-color="setTabColor(menuSheet, $event)"
      @ungroup="ungroupFromMenu"
      @select-all="selectAllFromMenu"
      @close="closeMenu"
    />
  </div>
</template>

<style scoped lang="scss">
.workbook-sheet-tabs {
  display: flex;
  flex: 1 1 auto;
  align-items: stretch;
  height: 26px;
  min-width: 0;
  font-size: var(--sheetcraft-font-size-body-medium);
  line-height: var(--sheetcraft-line-height-body-medium);

  &__navigation {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    margin-right: 2px;
    border-right: 1px solid var(--sheetcraft-sheet-bar-border);
  }

  &__viewport {
    display: flex;
    flex: 0 1 auto;
    height: 26px;
    min-width: 0;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  }

  &__list {
    display: flex;
    flex: 0 0 auto;
    align-items: stretch;
    height: 26px;
    gap: 1px;
  }

  &__item {
    position: relative;
    display: flex;
    flex: 0 0 auto;
    align-items: stretch;
    height: 24px;
    max-width: min(204px, 100%);
    margin-bottom: 2px;
    overflow: hidden;
    background: transparent;
    border-top: 2px solid transparent;
    border-radius: 0 0 6px 6px;
    color: var(--sheetcraft-text-secondary);

    &:hover,
    &:focus-within,
    &.is-menu-open {
      background: color-mix(
        in srgb,
        var(--sheetcraft-sheet-bar-surface),
        var(--sheetcraft-text-primary) 8%
      );
    }

    &.is-active {
      background: var(--sheetcraft-surface-panel);
      color: var(--sheetcraft-action-primary);

      &:hover {
        background: var(--sheetcraft-surface-hover);
      }
    }

    &.is-grouped {
      box-shadow: inset 0 -2px 0 var(--sheetcraft-action-primary);

      &:not(.is-active):not(.has-tab-color) {
        background: var(--sheetcraft-surface-panel);
        color: var(--sheetcraft-text-primary);
      }
    }

    &.has-tab-color {
      border-top-color: var(--sheet-tab-color);

      &:not(.is-active) {
        background: var(--sheet-tab-color);
        color: var(--sheet-tab-contrast-color);

        &:hover,
        &:focus-within,
        &.is-menu-open {
          background: var(--sheet-tab-hover-color);
          border-top-color: var(--sheet-tab-hover-color);
          color: var(--sheet-tab-hover-contrast-color);
        }
      }
    }

    &.is-dragging {
      opacity: 0.48;
    }

    &.is-drop-before::before,
    &.is-drop-after::after {
      position: absolute;
      z-index: 1;
      top: 3px;
      bottom: 3px;
      width: 2px;
      background: var(--sheetcraft-action-primary);
      content: "";
      pointer-events: none;
    }

    &.is-drop-before::before {
      left: 0;
    }

    &.is-drop-after::after {
      right: 0;
    }
  }

  &__tab,
  &__rename-input {
    height: 22px;
    min-width: 60px;
    max-width: 180px;
    padding: 0 12px;
    overflow: hidden;
    background: transparent;
    border: 0;
    color: inherit;
    font: inherit;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__tab {
    display: flex;
    align-items: center;
    gap: 4px;
    cursor: pointer;

    &.is-active {
      font-weight: var(--sheetcraft-font-weight-medium);
    }
  }

  &__name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__state-icon {
    flex: 0 0 auto;
    color: inherit;
  }

  &__rename-input {
    width: 132px;
    background: var(--sheetcraft-surface-panel);
    color: var(--sheetcraft-text-primary);
    outline: 1px solid var(--sheetcraft-action-primary);
    outline-offset: -2px;
  }

  &__add,
  &__scroll,
  &__menu-trigger {
    display: inline-grid;
    flex: 0 0 auto;
    align-self: center;
    width: 26px;
    height: 26px;
    place-items: center;
    padding: 0;
    background: transparent;
    border: 0;
    border-radius: 3px;
    color: var(--sheetcraft-text-secondary);
    cursor: pointer;

    &[aria-disabled="true"] {
      color: var(--sheetcraft-text-disabled);
      cursor: default;
    }
  }

  &__add {
    flex: 0 0 26px;
    align-self: stretch;
    width: 26px;
    height: 26px;
    border-radius: 0;
  }

  &__overflow {
    display: flex;
    flex: 0 0 auto;
    align-items: stretch;
  }

  &__scroll {
    width: 18px;
    color: var(--sheetcraft-text-muted);
  }

  &__group-badge {
    align-self: center;
    flex: 0 0 auto;
    margin-left: 4px;
    padding: 1px 6px;
    border-radius: var(--sheetcraft-radius-small);
    background: var(--sheetcraft-action-primary-subtle);
    color: var(--sheetcraft-action-primary);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
    font-weight: var(--sheetcraft-font-weight-medium);
    white-space: nowrap;
  }

  &--compact {
    .workbook-sheet-tabs__viewport {
      overflow-x: hidden;
    }

    .workbook-sheet-tabs__list,
    .workbook-sheet-tabs__item,
    .workbook-sheet-tabs__tab,
    .workbook-sheet-tabs__rename-input {
      flex: 0 1 auto;
      min-width: 0;
    }

    .workbook-sheet-tabs__group-badge {
      flex-shrink: 1;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  }
}
</style>
