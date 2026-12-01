<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId } from "vue";
import { useAppI18n } from "../../../shared/i18n";
import type { SelectionSummary } from "@sheetcraft/core/selection-summary";
import type { Sheet, SheetProperties } from "@sheetcraft/core/workbook";
import { useStatusBarSettings } from "../composables/useStatusBarSettings";
import { useSheetTabsWidth } from "../composables/useSheetTabsWidth";
import { formatStatusBarNumber } from "../status-bar-number-format";
import WorkbookStatusBarSettings from "./WorkbookStatusBarSettings.vue";
import WorkbookSheetTabs from "./WorkbookSheetTabs.vue";
import WorkbookViewControls from "./WorkbookViewControls.vue";

const props = withDefaults(
  defineProps<{
    sheets: readonly Sheet[];
    sheetTabsDisabled?: boolean;
    structureProtected?: boolean;
    activeSheetId: string;
    editSessionId?: string;
    selectionSummary: SelectionSummary;
    zoom?: number;
    viewMode?: "normal" | "page-break-preview" | "page-layout";
    showHeaders?: boolean;
    showGridLines?: boolean;
    showAxisQuickTools?: boolean;
    eyeComfortEnabled?: boolean;
    highlightEnabled?: boolean;
    highlightColor?: string;
    fullscreen?: boolean;
    fullscreenAvailable?: boolean;
  }>(),
  {
    zoom: 100,
    viewMode: "normal",
    showHeaders: true,
    showGridLines: true,
    showAxisQuickTools: false,
    eyeComfortEnabled: false,
    highlightEnabled: false,
    highlightColor: "#22a06b",
    fullscreen: false,
    fullscreenAvailable: false,
  },
);

const emit = defineEmits<{
  select: [sheetId: string];
  add: [];
  duplicate: [sheetId: string];
  rename: [payload: { sheetId: string; name: string }];
  move: [payload: { sheetId: string; toIndex: number }];
  delete: [sheetId: string];
  updateProperties: [payload: { sheetId: string; patch: Partial<SheetProperties> }];
  restore: [sheetId: string];
  "update:zoom": [value: number];
  "update:viewMode": [value: "normal" | "page-break-preview" | "page-layout"];
  "update:showHeaders": [value: boolean];
  "update:showGridLines": [value: boolean];
  "update:showAxisQuickTools": [value: boolean];
  "update:eyeComfortEnabled": [value: boolean];
  "update:highlightEnabled": [value: boolean];
  "update:highlightColor": [value: string];
  toggleFullscreen: [];
  fitSelection: [];
}>();

const { locale, t } = useAppI18n();
const settings = useStatusBarSettings();
const topRowRef = ref<HTMLDivElement | null>(null);
const sheetsContentWidth = ref(0);
const sheetsRegionId = `workbook-sheet-tabs-${useId().replaceAll(":", "")}`;
const {
  width: sheetsWidth,
  minimum: minimumSheetsWidth,
  maximum: maximumSheetsWidth,
  resizing,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onKeydown,
} = useSheetTabsWidth(topRowRef, sheetsContentWidth);
const shouldShowSummary = computed(
  () =>
    props.selectionSummary.selectedCellCount > 1 &&
    props.selectionSummary.count > 0 &&
    (settings.value.count ||
      settings.value.numericCount ||
      (props.selectionSummary.numericCount > 0 &&
        (settings.value.average ||
          settings.value.minimum ||
          settings.value.maximum ||
          settings.value.sum))),
);

function formatNumber(value: number): string {
  return formatStatusBarNumber(value, locale.value, settings.value.numberFormat);
}

const copiedStatKey = ref<string | null>(null);
let copyResetTimer: ReturnType<typeof setTimeout> | undefined;

const visibleStats = computed(() => {
  const items: Array<{ key: string; label: string; value: string }> = [];
  if (settings.value.count) {
    items.push({
      key: "count",
      label: t("statusBar.count"),
      value: formatNumber(props.selectionSummary.count),
    });
  }
  if (settings.value.average && props.selectionSummary.numericCount > 0) {
    items.push({
      key: "average",
      label: t("statusBar.average"),
      value: formatNumber(props.selectionSummary.average),
    });
  }
  if (settings.value.numericCount) {
    items.push({
      key: "numericCount",
      label: t("statusBar.numericCount"),
      value: formatNumber(props.selectionSummary.numericCount),
    });
  }
  if (settings.value.minimum && props.selectionSummary.numericCount > 0) {
    items.push({
      key: "minimum",
      label: t("statusBar.minimum"),
      value: formatNumber(props.selectionSummary.minimum),
    });
  }
  if (settings.value.maximum && props.selectionSummary.numericCount > 0) {
    items.push({
      key: "maximum",
      label: t("statusBar.maximum"),
      value: formatNumber(props.selectionSummary.maximum),
    });
  }
  if (settings.value.sum && props.selectionSummary.numericCount > 0) {
    items.push({
      key: "sum",
      label: t("statusBar.sum"),
      value: formatNumber(props.selectionSummary.sum),
    });
  }
  return items;
});

function copyStat(key: string, value: string): void {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(value).catch(() => {});
  }
  copiedStatKey.value = key;
  if (copyResetTimer !== undefined) {
    clearTimeout(copyResetTimer);
  }
  copyResetTimer = setTimeout(() => {
    copiedStatKey.value = null;
    copyResetTimer = undefined;
  }, 1200);
}

onBeforeUnmount(() => {
  if (copyResetTimer !== undefined) {
    clearTimeout(copyResetTimer);
  }
});
</script>

<template>
  <footer class="workbook-status-bar" :aria-label="t('statusBar.label')">
    <div
      ref="topRowRef"
      class="workbook-status-bar__top-row"
      :style="{ '--sheet-tabs-width': `${sheetsWidth}px` }"
    >
      <div
        :id="sheetsRegionId"
        class="workbook-status-bar__sheets"
        :inert="sheetTabsDisabled"
        :data-cell-edit-session="editSessionId"
      >
        <WorkbookSheetTabs
          :sheets="sheets"
          :structure-protected="structureProtected"
          :active-sheet-id="activeSheetId"
          @content-width="sheetsContentWidth = $event"
          @select="emit('select', $event)"
          @add="emit('add')"
          @duplicate="emit('duplicate', $event)"
          @rename="emit('rename', $event)"
          @move="emit('move', $event)"
          @delete="emit('delete', $event)"
          @update-properties="emit('updateProperties', $event)"
          @restore="emit('restore', $event)"
        />
      </div>
      <div
        class="workbook-status-bar__splitter"
        :class="{ 'is-resizing': resizing }"
        role="separator"
        aria-orientation="vertical"
        :aria-label="t('statusBar.resizeSheetTabs')"
        :title="t('statusBar.resizeSheetTabs')"
        :aria-controls="sheetsRegionId"
        :aria-valuemin="minimumSheetsWidth"
        :aria-valuemax="maximumSheetsWidth"
        :aria-valuenow="sheetsWidth"
        :aria-disabled="maximumSheetsWidth <= minimumSheetsWidth"
        :tabindex="maximumSheetsWidth > minimumSheetsWidth ? 0 : -1"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerCancel"
        @lostpointercapture="onPointerUp"
        @keydown="onKeydown"
      />
      <div class="workbook-status-bar__horizontal-scrollbar">
        <slot name="horizontal-scrollbar" />
      </div>
    </div>
    <div class="workbook-status-bar__bottom-row">
      <WorkbookStatusBarSettings v-model="settings" />
      <div class="workbook-status-bar__metrics">
        <dl
          v-if="shouldShowSummary"
          class="workbook-status-bar__summary"
          :aria-label="t('statusBar.selectionSummary')"
          data-selection-summary
        >
          <div
            v-for="stat in visibleStats"
            :key="stat.key"
            class="workbook-status-bar__stat"
            :class="{ 'is-copied': copiedStatKey === stat.key }"
            :data-stat-key="stat.key"
            :data-copied="copiedStatKey === stat.key ? 'true' : undefined"
            role="button"
            tabindex="0"
            :title="stat.value"
            @click="copyStat(stat.key, stat.value)"
            @keydown.enter.prevent="copyStat(stat.key, stat.value)"
            @keydown.space.prevent="copyStat(stat.key, stat.value)"
          >
            <dt>{{ stat.label }}</dt>
            <dd>{{ stat.value }}</dd>
          </div>
        </dl>
        <WorkbookViewControls
          class="workbook-status-bar__view-controls"
          :zoom="zoom"
          :view-mode="viewMode"
          :show-headers="showHeaders"
          :show-grid-lines="showGridLines"
          :show-axis-quick-tools="showAxisQuickTools"
          :eye-comfort-enabled="eyeComfortEnabled"
          @update:show-headers="emit('update:showHeaders', $event)"
          @update:show-grid-lines="emit('update:showGridLines', $event)"
          @update:show-axis-quick-tools="emit('update:showAxisQuickTools', $event)"
          @update:eye-comfort-enabled="emit('update:eyeComfortEnabled', $event)"
          :highlight-enabled="highlightEnabled"
          :highlight-color="highlightColor"
          :fullscreen="fullscreen"
          :fullscreen-available="fullscreenAvailable"
          @update:zoom="emit('update:zoom', $event)"
          @update:view-mode="emit('update:viewMode', $event)"
          @fit-selection="emit('fitSelection')"
          @update:highlight-enabled="emit('update:highlightEnabled', $event)"
          @update:highlight-color="emit('update:highlightColor', $event)"
          @toggle-fullscreen="emit('toggleFullscreen')"
        />
      </div>
    </div>
  </footer>
</template>

<style scoped lang="scss">
.workbook-status-bar {
  display: grid;
  grid-template-rows: 26px 22px;
  min-width: 0;
  min-height: 48px;
  background: var(--sheetcraft-sheet-bar-surface);
  color: var(--sheetcraft-text-secondary);
  font-size: var(--sheetcraft-font-size-body-small);
  line-height: var(--sheetcraft-line-height-body-small);

  &__top-row,
  &__bottom-row {
    min-width: 0;
  }

  &__top-row {
    display: flex;
    align-items: stretch;
    overflow: hidden;
    background: var(--sheetcraft-sheet-bar-surface);
  }

  &__sheets {
    display: flex;
    flex: 0 0 var(--sheet-tabs-width);
    min-width: 0;
    overflow: hidden;
  }

  &__splitter {
    position: relative;
    flex: 0 0 8px;
    cursor: col-resize;
    touch-action: none;
    user-select: none;

    &::after {
      position: absolute;
      top: 50%;
      left: 3px;
      width: 2px;
      height: 8px;
      border-radius: 1px;
      background: var(--sheetcraft-sheet-bar-thumb);
      transform: translateY(-50%);
      content: "";
    }

    &:hover,
    &:focus-visible,
    &.is-resizing {
      outline: none;

      &::after {
        height: 12px;
        background: var(--sheetcraft-sheet-bar-thumb-hover);
      }
    }

    &:focus-visible::after {
      background: var(--sheetcraft-action-primary);
    }
  }

  &__horizontal-scrollbar {
    display: flex;
    flex: 1 1 auto;
    align-items: center;
    min-width: 0;
    padding: 0 5px 0 2px;
    overflow: hidden;
  }

  &__bottom-row {
    display: grid;
    grid-template-columns: 30px minmax(0, 1fr);
    align-items: center;
    border-top: 1px solid var(--sheetcraft-sheet-bar-border);
  }

  &__metrics {
    display: flex;
    align-items: center;
    min-width: 0;
    height: 100%;
  }

  &__summary {
    display: flex;
    flex: 0 1 auto;
    align-items: center;
    gap: 16px;
    min-width: 0;
    overflow: hidden;
    margin: 0;
    padding: 0 12px;
    font-variant-numeric: tabular-nums;
  }

  &__stat {
    display: inline-flex;
    align-items: baseline;
    gap: 0;
    min-width: 0;
    padding: 0 4px;
    border-radius: var(--sheetcraft-radius-small);
    white-space: nowrap;
    cursor: pointer;

    &:hover {
      background: var(--sheetcraft-surface-hover);
    }

    &.is-copied dd {
      color: var(--sheetcraft-action-primary);
    }

    dt {
      flex: 0 0 auto;
    }

    dd {
      min-width: 0;
      margin: 0;
      overflow: hidden;
      color: var(--sheetcraft-text-primary);
      text-overflow: ellipsis;
    }
  }

  &__view-controls {
    flex: 0 0 auto;
    margin-left: auto;
    border-left: 1px solid var(--sheetcraft-border-subtle);
  }

  @media (max-width: 480px) {
    &__summary {
      gap: 10px;
      padding: 0 8px;
    }
  }
}
</style>
