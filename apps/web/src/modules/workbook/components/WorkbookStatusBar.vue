<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from "vue";
import { useAppI18n } from "../../../shared/i18n";
import type { SelectionSummary } from "@sheetcraft/core/selection-summary";
import type { Sheet } from "@sheetcraft/core/workbook";
import { useStatusBarSettings } from "../composables/useStatusBarSettings";
import { useSheetTabsWidth } from "../composables/useSheetTabsWidth";
import { formatStatusBarNumber } from "../status-bar-number-format";
import type {
  SheetTabActions,
  WorkbookViewActions,
  WorkbookViewMode,
} from "../workbook-status-bar-actions";
import WorkspaceLayoutBoundary from "../../../shared/sheet-view/WorkspaceLayoutBoundary.vue";
import SheetHighlightControl from "../../../shared/sheet-view/SheetHighlightControl.vue";
import WorkbookDisplaySettings from "./WorkbookDisplaySettings.vue";
import WorkbookStatusBarSettings from "./WorkbookStatusBarSettings.vue";
import WorkbookSheetTabs, { type SheetTabGroupActions } from "./WorkbookSheetTabs.vue";
import WorkbookViewControls from "./WorkbookViewControls.vue";
import CompactSelectionStatistics from "./CompactSelectionStatistics.vue";

const props = withDefaults(
  defineProps<{
    sheets: readonly Sheet[];
    sheetActions: SheetTabActions & Partial<SheetTabGroupActions>;
    viewActions: WorkbookViewActions;
    groupedSheetIds?: readonly string[];
    sheetTabsDisabled?: boolean;
    compactSheetTabs?: boolean;
    structureProtected?: boolean;
    activeSheetId: string;
    editSessionId?: string;
    selectionSummary: SelectionSummary;
    zoom?: number;
    viewMode?: WorkbookViewMode;
    eyeComfortEnabled?: boolean;
    fullscreen?: boolean;
    fullscreenAvailable?: boolean;
  }>(),
  {
    zoom: 100,
    viewMode: "normal",
    eyeComfortEnabled: false,
    fullscreen: false,
    fullscreenAvailable: false,
  },
);

const showHeaders = defineModel<boolean>("showHeaders", { default: true });
const showGridLines = defineModel<boolean>("showGridLines", { default: true });
const showAxisQuickTools = defineModel<boolean>("showAxisQuickTools", { default: false });
const highlightEnabled = defineModel<boolean>("highlightEnabled", { default: false });
const highlightColor = defineModel<string>("highlightColor", { default: "#22a06b" });

const { locale, t } = useAppI18n();
const settings = useStatusBarSettings();
const compactUnavailable = ref(false);
watch(
  () => settings.value.compact,
  () => {
    compactUnavailable.value = false;
  },
);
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
function formatNumber(value: number): string {
  return formatStatusBarNumber(value, locale.value, settings.value.numberFormat);
}

const copiedStatKey = ref<string | null>(null);
let copyResetTimer: ReturnType<typeof setTimeout> | undefined;

const visibleStats = computed(() => {
  const items: Array<{ key: string; label: string; value: string }> = [];
  const summary = props.selectionSummary;
  if (summary.selectedCellCount <= 1 || summary.count <= 0) return items;
  function append(key: "count" | "average" | "numericCount" | "minimum" | "maximum" | "sum") {
    if (settings.value[key])
      items.push({
        key,
        label: t(`statusBar.${key}`),
        value: formatNumber(summary[key]),
      });
  }
  append("count");
  if (summary.numericCount > 0) append("average");
  append("numericCount");
  if (summary.numericCount > 0) {
    append("minimum");
    append("maximum");
    append("sum");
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
        :class="{ 'workbook-status-bar__sheets--compact': compactSheetTabs }"
        :inert="sheetTabsDisabled"
        :data-cell-edit-session="editSessionId"
      >
        <WorkbookSheetTabs
          :sheets="sheets"
          :structure-protected="structureProtected"
          :active-sheet-id="activeSheetId"
          :grouped-sheet-ids="groupedSheetIds"
          :compact="compactSheetTabs"
          @content-width="sheetsContentWidth = $event"
          :actions="sheetActions"
        />
      </div>
      <div
        v-if="!compactSheetTabs"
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
        <slot
          v-if="visibleStats.length"
          name="selection-summary"
          :statistics="visibleStats"
          :copied-key="copiedStatKey"
          :copy="copyStat"
        >
          <WorkspaceLayoutBoundary
            v-if="settings.compact && !compactUnavailable"
            @failed="compactUnavailable = true"
          >
            <CompactSelectionStatistics
              :statistics="visibleStats"
              :copied-key="copiedStatKey"
              @copy="copyStat"
            />
          </WorkspaceLayoutBoundary>
          <dl
            v-else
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
        </slot>
        <slot
          name="view-controls"
          :zoom="zoom"
          :set-zoom="viewActions.setZoom"
          :grid-lines="showGridLines"
          :toggle-grid="() => (showGridLines = !showGridLines)"
        >
          <WorkbookViewControls
            class="workbook-status-bar__view-controls"
            :zoom="zoom"
            :view-mode="viewMode"
            :eye-comfort-enabled="eyeComfortEnabled"
            :fullscreen="fullscreen"
            :fullscreen-available="fullscreenAvailable"
            :actions="viewActions"
          >
            <template #display-settings>
              <WorkbookDisplaySettings
                v-model:show-headers="showHeaders"
                v-model:show-grid-lines="showGridLines"
                v-model:show-axis-quick-tools="showAxisQuickTools"
              />
            </template>
            <template #highlight>
              <SheetHighlightControl
                v-model:highlight-enabled="highlightEnabled"
                v-model:highlight-color="highlightColor"
              />
            </template>
          </WorkbookViewControls>
        </slot>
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

    &--compact {
      flex: 0 1 auto;
      max-width: 75%;
      border-right: 1px solid var(--sheetcraft-sheet-bar-border);
    }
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
