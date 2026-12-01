<script setup lang="ts">
import { computed } from "vue";
import SheetObjectSelectionPane from "../../../shared/sheet-objects/SheetObjectSelectionPane.vue";
import type { SheetObjectSelectionLabels } from "../../../shared/sheet-objects/selection-pane-model";
import {
  shapeObjectControlsLabels,
  type ShapeObjectControlsLocale,
  type ShapeObjectOrderAction,
  type ShapeSelectionPaneRow,
} from "../shape-object-controls-contract";

const props = withDefaults(
  defineProps<{
    rows: readonly ShapeSelectionPaneRow[];
    ownerKey: string;
    draftOwnerKey?: string;
    disabled: boolean;
    locale?: ShapeObjectControlsLocale;
    selectHandler: (path: readonly string[], additive: boolean) => boolean;
    renameHandler: (path: readonly string[], name: string) => boolean;
    visibilityHandler?: (path: readonly string[], hidden: boolean) => boolean;
    allVisibilityHandler?: (hidden: boolean) => boolean;
    canToggleAllVisibility?: boolean;
    orderHandler: (action: ShapeObjectOrderAction) => boolean;
    closeHandler: () => boolean;
  }>(),
  { locale: "en-US" },
);

const labels = computed<SheetObjectSelectionLabels>(() => {
  const base = shapeObjectControlsLabels(props.locale);
  return {
    selectionPane: base.selectionPane,
    close: base.close,
    order: base.order,
    bringForward: base.bringForward,
    sendBackward: base.sendBackward,
    bringFront: base.bringFront,
    sendBack: base.sendBack,
    showAll: base.showAll,
    hideAll: base.hideAll,
    selectionHint: base.selectionHint,
    empty: base.empty,
    select: base.select,
    name: base.name,
    hide: base.hide,
    show: base.show,
    inheritedHidden: base.inheritedHidden,
    rejected: base.rejected,
    selectRejected: base.selectRejected,
    renameRejected: base.renameRejected,
    nameRequired: base.nameRequired,
    visibilityRejected: base.visibilityRejected,
    kinds: {
      shape: base.shape,
      textBox: base.textBox,
      equation: base.equation,
      shapeGroup: base.shapeGroup,
      picture: base.shape,
      pictureGroup: base.shapeGroup,
      chart: base.shape,
      slicer: base.shape,
      control: base.shape,
      camera: base.shape,
      attachment: base.shape,
    },
  };
});
</script>

<template>
  <SheetObjectSelectionPane
    :rows="rows"
    :owner-key="ownerKey"
    :draft-owner-key="draftOwnerKey"
    :disabled="disabled"
    :labels="labels"
    :select-handler="selectHandler"
    :rename-handler="renameHandler"
    :visibility-handler="visibilityHandler"
    :all-visibility-handler="allVisibilityHandler"
    :can-toggle-all-visibility="canToggleAllVisibility"
    :order-handler="orderHandler"
    :close-handler="closeHandler"
    shape-dom-hooks
    pane-class="shape-selection-pane"
  />
</template>
