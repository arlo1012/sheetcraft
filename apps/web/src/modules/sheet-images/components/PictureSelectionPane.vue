<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { FloatingImage } from "@sheetcraft/core/workbook";
import { isPictureGroup, type PictureGroupNode } from "@sheetcraft/core/picture-group";
import { cloneFloatingImage } from "@sheetcraft/core/workbook";
import { useAppI18n } from "../../../shared/i18n";
import SheetObjectSelectionPane from "../../../shared/sheet-objects/SheetObjectSelectionPane.vue";
import type {
  SheetObjectSelectionLabels,
  SheetObjectSelectionRow,
} from "../../../shared/sheet-objects/selection-pane-model";

const props = defineProps<{
  images: readonly FloatingImage[];
  selectedIds: readonly string[];
  disabled: boolean;
  canEditImage?: (image: FloatingImage) => boolean;
  renameHandler?: (image: FloatingImage, name: string) => boolean;
  visibilityHandler?: (image: FloatingImage) => boolean;
  selectHandler?: (ids: string[]) => boolean;
  closeHandler?: () => boolean;
}>();

const emit = defineEmits<{
  select: [ids: string[]];
  visibility: [image: FloatingImage];
  rename: [image: FloatingImage, name: string];
  close: [];
}>();

const { t } = useAppI18n();
const ownerEpoch = ref(0);
watch(
  [
    () => props.renameHandler,
    () => props.visibilityHandler,
    () => props.selectHandler,
    () => props.closeHandler,
    () => props.canEditImage,
  ],
  () => {
    ownerEpoch.value++;
  },
  { flush: "sync" },
);

function available(image: FloatingImage): boolean {
  const current = props.images.find((entry) => entry.id === image.id);
  return !!current && props.canEditImage?.(current) !== false;
}

const rootById = computed(() => new Map(props.images.map((image) => [image.id, image])));
const selectableIds = computed(() => props.images.filter(available).map((image) => image.id));

const rows = computed<SheetObjectSelectionRow[]>(() => {
  const result: SheetObjectSelectionRow[] = [];
  function pushNode(
    node: FloatingImage | PictureGroupNode,
    path: readonly string[],
    depth: number,
    canEditRoot: boolean,
    hiddenByAncestor: boolean,
  ): void {
    const isGroup = isPictureGroup(node);
    const visible = !node.hidden;
    result.push({
      path,
      name: node.altText || node.id,
      kind: isGroup ? "pictureGroup" : "picture",
      depth,
      selected: path.length === 1 && props.selectedIds.includes(node.id),
      canEdit: canEditRoot && path.length === 1,
      visible,
      hiddenByAncestor,
      canToggleVisibility: canEditRoot && path.length === 1,
      sourceKey: JSON.stringify(node),
    });
    if (isGroup && Array.isArray(node.members)) {
      for (let i = node.members.length - 1; i >= 0; i--) {
        const child = node.members[i]!;
        pushNode(child, [...path, child.id], depth + 1, canEditRoot, hiddenByAncestor || !visible);
      }
    }
  }
  for (let i = props.images.length - 1; i >= 0; i--) {
    const image = props.images[i]!;
    pushNode(image, [image.id], 0, available(image), false);
  }
  return result;
});

const labels = computed<SheetObjectSelectionLabels>(() => ({
  selectionPane: t("picture.selectionPane"),
  close: t("common.close"),
  order: t("picture.arrange"),
  bringForward: t("picture.forward"),
  sendBackward: t("picture.backward"),
  bringFront: t("picture.front"),
  sendBack: t("picture.back"),
  showAll: t("picture.show"),
  hideAll: t("picture.hide"),
  selectAll: t("picture.selectAll"),
  selectionHint: "",
  empty: t("picture.noPictures"),
  select: t("picture.selectAll"),
  name: t("picture.name"),
  hide: t("picture.hide"),
  show: t("picture.show"),
  inheritedHidden: t("picture.hide"),
  rejected: t("picture.operationFailed"),
  selectRejected: t("picture.operationFailed"),
  renameRejected: t("picture.renameRejected"),
  nameRequired: t("picture.nameRequired"),
  visibilityRejected: t("picture.operationFailed"),
  kinds: {
    shape: t("picture.selectionPane"),
    textBox: t("picture.selectionPane"),
    equation: t("picture.selectionPane"),
    shapeGroup: t("picture.group"),
    picture: t("picture.selectionPane"),
    pictureGroup: t("picture.group"),
    chart: t("picture.selectionPane"),
    slicer: t("picture.selectionPane"),
    control: t("picture.selectionPane"),
    camera: t("picture.selectionPane"),
    attachment: t("picture.selectionPane"),
  },
}));

function handleSelect(path: readonly string[]): boolean {
  const id = path[0];
  if (!id) return false;
  const image = rootById.value.get(id);
  if (!image || !available(image)) return false;
  const groupId = isPictureGroup(image) ? undefined : image.groupId;
  const members = groupId
    ? props.images
        .filter((entry) => !isPictureGroup(entry) && entry.groupId === groupId)
        .map((entry) => entry.id)
    : [id];
  const rootIds = new Set(props.images.map((entry) => entry.id));
  const selected = props.selectedIds.filter((value) => rootIds.has(value));
  const nextIds = selected.includes(id)
    ? selected.filter((value) => !members.includes(value))
    : [...new Set([...selected, ...members])];
  if (
    nextIds.some(
      (entryId) => !rootById.value.has(entryId) || !available(rootById.value.get(entryId)!),
    )
  ) {
    return false;
  }
  if (props.selectHandler) return props.selectHandler(nextIds);
  emit("select", nextIds);
  return true;
}

function handleRename(path: readonly string[], name: string): boolean {
  const id = path[0];
  if (!id) return false;
  const image = rootById.value.get(id);
  if (!image || !available(image)) return false;
  if (props.renameHandler) return props.renameHandler(cloneFloatingImage(image), name);
  emit("rename", cloneFloatingImage(image), name);
  return true;
}

function handleVisibility(path: readonly string[]): boolean {
  const id = path[0];
  if (!id) return false;
  const image = rootById.value.get(id);
  if (!image || !available(image)) return false;
  if (props.visibilityHandler) return props.visibilityHandler(cloneFloatingImage(image));
  emit("visibility", cloneFloatingImage(image));
  return true;
}

function handleSelectAll(): boolean {
  const ids = [...selectableIds.value];
  if (!ids.length) return false;
  if (props.selectHandler) return props.selectHandler(ids);
  emit("select", ids);
  return true;
}

function handleClose(): boolean {
  if (props.closeHandler) return props.closeHandler();
  emit("close");
  return true;
}
</script>

<template>
  <SheetObjectSelectionPane
    :rows="rows"
    :owner-key="`picture-selection-pane-${ownerEpoch}`"
    :draft-owner-key="`picture-selection-pane-${ownerEpoch}`"
    :disabled="disabled"
    :labels="labels"
    :select-handler="handleSelect"
    :rename-handler="handleRename"
    :visibility-handler="handleVisibility"
    :select-all-handler="handleSelectAll"
    :can-select-all="selectableIds.length > 0"
    :close-handler="handleClose"
    show-checkboxes
    :input-name-label="t('picture.name')"
    pane-class="picture-selection-pane"
  />
</template>
