<script setup lang="ts">
import { computed, ref } from "vue";
import { useAppI18n } from "../../../shared/i18n";
import MenuItem from "../../../shared/menu/MenuItem.vue";
import MenuSurface from "../../../shared/menu/MenuSurface.vue";
import { useDrawingContextMenus } from "../composables/useDrawingContextMenus";
import type { DrawingFragment } from "../composables/useDrawingLayerRenderPass";

type DrawingContextMenuOptions = Omit<
  Parameters<typeof useDrawingContextMenus<DrawingFragment>>[0],
  "shapeTextMenuSurface"
>;

const props = defineProps<{
  menuOptions: DrawingContextMenuOptions;
  canPasteObjects?: boolean;
}>();

const { t } = useAppI18n();
const shapeTextMenuSurface = ref<InstanceType<typeof MenuSurface> | null>(null);

const {
  shapeTextMenu,
  shapeTextMenuStyles,
  dismissShapeTextMenu,
  groupClipboardContext,
  shapeContext,
} = useDrawingContextMenus({
  ...props.menuOptions,
  shapeTextMenuSurface,
});

const menuLabel = computed(() => {
  const kind = shapeTextMenu.value?.kind;
  return t(
    kind === "control"
      ? "control.title"
      : kind === "chart"
        ? "drawing.chartActions"
        : "drawing.shapeActions",
  );
});

const nonChartFormatLabel = computed(() => {
  const kind = shapeTextMenu.value?.kind;
  return t(
    kind === "control"
      ? "control.format"
      : kind === "shapeGroup"
        ? "drawing.formatGroup"
        : kind === "shape" || kind === "textBox"
          ? "drawing.formatShape"
          : "common.edit",
  );
});

defineExpose({
  isOpen: () => Boolean(shapeTextMenu.value),
  groupClipboardContext,
  shapeContext,
  dismissShapeTextMenu,
});
</script>

<template>
  <Teleport to="body">
    <MenuSurface
      v-if="shapeTextMenu"
      ref="shapeTextMenuSurface"
      class="drawing-context-menu"
      :style="shapeTextMenuStyles"
      :label="menuLabel"
    >
      <MenuItem v-if="shapeTextMenu.actions.copy" v-on="{ select: shapeTextMenu.actions.copy }">{{
        t("cellMenu.copy")
      }}</MenuItem>
      <MenuItem v-if="shapeTextMenu.actions.cut" v-on="{ select: shapeTextMenu.actions.cut }">{{
        t("cellMenu.cut")
      }}</MenuItem>
      <MenuItem
        v-if="shapeTextMenu.actions.paste"
        :disabled="!canPasteObjects"
        v-on="{ select: shapeTextMenu.actions.paste }"
        >{{ t("cellMenu.paste") }}</MenuItem
      >
      <MenuItem
        v-if="shapeTextMenu.actions.reference"
        v-on="{ select: shapeTextMenu.actions.reference }"
        >{{ t("drawing.textBoxReferenceMenu") }}</MenuItem
      >
      <MenuItem
        v-if="shapeTextMenu.kind === 'shape' || shapeTextMenu.kind === 'textBox'"
        :disabled="!shapeTextMenu.canText"
        v-on="{ select: shapeTextMenu.actions.text }"
        >{{ t("drawing.editText") }}</MenuItem
      >
      <MenuItem
        v-if="shapeTextMenu.kind === 'shape' || shapeTextMenu.kind === 'textBox'"
        :disabled="!shapeTextMenu.canObject"
        v-on="{ select: shapeTextMenu.actions.object }"
        >{{
          t(shapeTextMenu.kind === "shape" ? "drawing.changeShape" : "drawing.objectProperties")
        }}</MenuItem
      >
      <MenuItem
        v-if="shapeTextMenu.actions.points"
        v-on="{ select: shapeTextMenu.actions.points }"
        >{{ t("drawing.editPoints") }}</MenuItem
      >
      <MenuItem
        v-if="shapeTextMenu.kind === 'chart'"
        v-on="{ select: shapeTextMenu.actions.format }"
        >{{ t("chart.formatPane") }}</MenuItem
      >
      <MenuItem
        v-if="shapeTextMenu.actions.selectData"
        v-on="{ select: shapeTextMenu.actions.selectData }"
        >{{ t("chart.selectData") }}</MenuItem
      >
      <MenuItem
        v-if="shapeTextMenu.actions.changeChartType"
        v-on="{ select: shapeTextMenu.actions.changeChartType }"
        >{{ t("chart.changeType") }}</MenuItem
      >
      <MenuItem
        v-if="shapeTextMenu.kind !== 'chart'"
        v-on="{ select: shapeTextMenu.actions.format }"
        >{{ nonChartFormatLabel }}</MenuItem
      >
      <MenuItem
        v-if="shapeTextMenu.actions.ungroup"
        v-on="{ select: shapeTextMenu.actions.ungroup }"
        >{{ t("picture.ungroup") }}</MenuItem
      >
      <MenuItem
        v-if="shapeTextMenu.actions.bringToFront"
        v-on="{ select: shapeTextMenu.actions.bringToFront }"
        >{{ t("picture.front") }}</MenuItem
      >
      <MenuItem
        v-if="shapeTextMenu.actions.bringForward"
        v-on="{ select: shapeTextMenu.actions.bringForward }"
        >{{ t("picture.forward") }}</MenuItem
      >
      <MenuItem
        v-if="shapeTextMenu.actions.sendBackward"
        v-on="{ select: shapeTextMenu.actions.sendBackward }"
        >{{ t("picture.backward") }}</MenuItem
      >
      <MenuItem
        v-if="shapeTextMenu.actions.sendToBack"
        v-on="{ select: shapeTextMenu.actions.sendToBack }"
        >{{ t("picture.back") }}</MenuItem
      >
      <MenuItem
        v-if="shapeTextMenu.actions.delete"
        v-on="{ select: shapeTextMenu.actions.delete }"
        >{{ t("common.delete") }}</MenuItem
      >
    </MenuSurface>
  </Teleport>
</template>

<style scoped lang="scss">
.drawing-context-menu {
  z-index: var(--sheetcraft-layer-context-menu);
}
</style>
