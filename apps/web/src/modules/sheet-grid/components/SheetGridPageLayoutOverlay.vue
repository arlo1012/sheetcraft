<script setup lang="ts">
import { defineAsyncComponent } from "vue";
import type { CellRange } from "@sheetcraft/core/workbook";
import type { SheetPageSetup } from "@sheetcraft/core/page-setup";
import type { SheetViewMode, SheetPageMargin } from "@sheetcraft/sheet-engine/page-layout";
import type { HeaderFooterEditTarget } from "../../page-layout/header-footer-editor";
import type { PageLayoutRulerUnit } from "../../page-layout/page-layout-ruler";
import type { PageMarginDragStart } from "../../page-layout/usePageMarginDrag";
import type { PageViewPaintState } from "../../sheet-rendering/page-view-types";
import type { SheetRenderFrame } from "../../sheet-rendering/sheet-render-frame";

const PageHeaderFooterOverlay = defineAsyncComponent(
  () => import("../../page-layout/components/PageHeaderFooterOverlay.vue"),
);
const PageLayoutRulers = defineAsyncComponent(
  () => import("../../page-layout/components/PageLayoutRulers.vue"),
);
const PageLayoutMargins = defineAsyncComponent(
  () => import("../../page-layout/components/PageLayoutMargins.vue"),
);
const PageWhiteSpaceControls = defineAsyncComponent(
  () => import("../../page-layout/components/PageWhiteSpaceControls.vue"),
);

defineProps<{
  viewMode: SheetViewMode;
  pageView?: PageViewPaintState;
  renderFrame: SheetRenderFrame;
  pageSetup: SheetPageSetup;
  sheetName: string;
  readOnly: boolean;
  pageCount: number;
  fileName: string;
  showPageWhiteSpace: boolean;
  showPageRulers: boolean;
  showPageMargins: boolean;
  pageRulerUnit: PageLayoutRulerUnit;
  selectedRange: CellRange;
  activeMargin?: SheetPageMargin;
  dragPoint?: { x: number; y: number };
  pageUiScale: number;
  rulersLabel: string;
}>();

const emit = defineEmits<{
  openHeaderFooter: [target: HeaderFooterEditTarget];
  marginStart: [payload: PageMarginDragStart];
  marginAdjust: [payload: { margin: SheetPageMargin; valueMm: number }];
  toggleWhiteSpace: [];
}>();
</script>

<template>
  <template v-if="viewMode === 'page-layout' && pageView">
    <PageHeaderFooterOverlay
      v-if="showPageWhiteSpace"
      :state="pageView"
      :frame="renderFrame"
      :setup="pageSetup"
      :sheet-name="sheetName"
      :disabled="readOnly"
      :page-count="pageCount"
      :file-name="fileName"
      @open="emit('openHeaderFooter', $event)"
    />
    <PageLayoutRulers
      v-if="showPageRulers"
      :state="pageView"
      :frame="renderFrame"
      :unit="pageRulerUnit"
      :setup="pageSetup"
      :selection="selectedRange"
      :active-margin="activeMargin"
      :drag-point="dragPoint"
      :disabled="readOnly"
      :print-scale="pageUiScale"
      :label="rulersLabel"
      @margin-start="emit('marginStart', $event)"
      @margin-adjust="emit('marginAdjust', $event)"
    />
    <PageLayoutMargins
      v-if="showPageMargins || activeMargin"
      :state="pageView"
      :frame="renderFrame"
      :setup="pageSetup"
      :disabled="readOnly"
      :active-margin="activeMargin"
      :drag-point="dragPoint"
      :unit="pageRulerUnit"
      :show-handles="showPageMargins"
      :show-drag-value="!showPageRulers"
      @start="emit('marginStart', $event)"
      @adjust="emit('marginAdjust', $event)"
    />
    <PageWhiteSpaceControls
      :state="pageView"
      :frame="renderFrame"
      @toggle="emit('toggleWhiteSpace')"
    />
  </template>
</template>
