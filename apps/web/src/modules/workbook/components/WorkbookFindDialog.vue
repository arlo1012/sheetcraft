<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { Button } from "tdesign-vue-next/es/button";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Input } from "tdesign-vue-next/es/input";
import { TabPanel, Tabs } from "tdesign-vue-next/es/tabs";
import type { SheetSearchFormat } from "@sheetcraft/core/search";
import WorkbookFindFormatControl from "./WorkbookFindFormatControl.vue";
import WorkbookFindCriteria from "./WorkbookFindCriteria.vue";
import WorkbookGoToPanel from "./WorkbookGoToPanel.vue";
import WorkbookFindResults from "./WorkbookFindResults.vue";
import { useAppI18n } from "../../../shared/i18n";
import { vNativeControl } from "../../../shared/tdesign/native-control";
import {
  DEFAULT_WORKBOOK_FIND_OPTIONS,
  type WorkbookFindCriteriaActions,
  type WorkbookFindCriteriaState,
  type WorkbookFindDirection,
  type WorkbookFindFormatActions,
  type WorkbookFindFormatMode,
  type WorkbookFindNavigationActions,
  type WorkbookFindOptions,
  type WorkbookFindResult,
  type WorkbookFindMode,
} from "../workbook-find-types";
const props = withDefaults(
  defineProps<{
    visible: boolean;
    query: string;
    navigationActions: WorkbookFindNavigationActions & {
      selectAllFindResults?: () => void;
      selectAllGoToResults?: () => void;
    };
    mode?: WorkbookFindMode;
    replacement?: string;
    replacementFormat?: SheetSearchFormat;
    replacementFormatSummary?: string;
    goToStatus?: string;
    goToResults?: readonly WorkbookFindResult[];
    goToResultCount?: number;
    goToCanSelectAll?: boolean;
    history?: readonly string[];
    options?: WorkbookFindOptions;
    expanded?: boolean;
    results?: readonly WorkbookFindResult[];
    hasSearchedAll?: boolean;
    canSelectAll?: boolean;
    resultCount?: number;
    status?: string;
    formatSummary?: string;
    format?: SheetSearchFormat;
    pickingFormat?: boolean;
  }>(),
  {
    options: () => ({ ...DEFAULT_WORKBOOK_FIND_OPTIONS }),
    mode: "find",
    replacement: "",
    goToStatus: "",
    goToResults: () => [],
    goToResultCount: 0,
    expanded: false,
    results: () => [],
    history: () => [],
    hasSearchedAll: false,
    resultCount: 0,
    status: "",
    formatSummary: "",
    pickingFormat: false,
  },
);
const emit = defineEmits<{
  updateQuery: [query: string];
  updateMode: [mode: WorkbookFindMode];
  updateReplacement: [text: string];
  configureReplacementFormat: [];
  pickReplacementFormat: [mode: WorkbookFindFormatMode];
  clearReplacementFormat: [];
  replace: [];
  replaceAll: [];
  find: [direction: WorkbookFindDirection];
  close: [];
  closed: [];
  updateOptions: [options: Partial<WorkbookFindOptions>];
  updateExpanded: [expanded: boolean];
  findAll: [];
  selectAll: [];
  selectAllGoTo: [];
  pickFormat: [mode: WorkbookFindFormatMode];
  clearFormat: [];
  configureFormat: [];
  cancelFormatPick: [];
}>();

const { t } = useAppI18n();
const criteriaInput = ref<InstanceType<typeof WorkbookFindCriteria>>();
const replaceCriteriaInput = ref<InstanceType<typeof WorkbookFindCriteria>>();
const goToPanel = ref<InstanceType<typeof WorkbookGoToPanel>>();
const canFind = computed(() => Boolean(props.query || (props.expanded && props.formatSummary)));
const criteria = computed<WorkbookFindCriteriaState>(() => ({
  query: props.query,
  history: props.history,
  options: props.options,
  expanded: props.expanded,
  format: props.format,
  formatSummary: props.formatSummary,
}));
const criteriaActions: WorkbookFindCriteriaActions = {
  updateQuery: (query) => emit("updateQuery", query),
  find,
  updateOptions: (options) => emit("updateOptions", options),
  updateExpanded: (expanded) => emit("updateExpanded", expanded),
  format: {
    pick: (mode) => emit("pickFormat", mode),
    configure: () => emit("configureFormat"),
    clear: () => emit("clearFormat"),
  },
};
const replacementFormatActions: WorkbookFindFormatActions = {
  pick: (mode) => emit("pickReplacementFormat", mode),
  configure: () => emit("configureReplacementFormat"),
  clear: () => emit("clearReplacementFormat"),
};

function find(direction: WorkbookFindDirection): void {
  if (canFind.value) emit("find", direction);
}
function focusQuery(): void {
  if (props.mode === "goto") goToPanel.value?.focus();
  else (props.mode === "replace" ? replaceCriteriaInput.value : criteriaInput.value)?.focusQuery();
}
function changeMode(value: string | number): void {
  if (value !== "find" && value !== "replace" && value !== "goto") return;
  emit("updateMode", value);
  void nextTick(focusQuery);
}
function close(): void {
  if (props.pickingFormat) emit("cancelFormatPick");
  else emit("close");
}
function selectAllFindResults(): void {
  props.navigationActions.selectAllFindResults?.();
  emit("selectAll");
}
function selectAllGoToResults(): void {
  props.navigationActions.selectAllGoToResults?.();
  emit("selectAllGoTo");
}
defineExpose({ focusQuery });
</script>
<template>
  <Dialog
    :visible="visible"
    :header="
      t(
        mode === 'goto'
          ? 'navigation.goToTab'
          : mode === 'replace'
            ? 'navigation.replaceTab'
            : 'navigation.findPlaceholder',
      )
    "
    mode="modeless"
    dialog-class-name="workbook-find-dialog-frame"
    draggable
    top="160px"
    width="min(520px, calc(100vw - 32px))"
    :show-overlay="false"
    :prevent-scroll-through="false"
    :close-on-overlay-click="false"
    :confirm-on-enter="false"
    :footer="false"
    @opened="focusQuery"
    @close="close"
    @closed="emit('closed')"
  >
    <div class="workbook-find-dialog">
      <Tabs class="sheetcraft-tabs--fixed-height" :value="mode" @change="changeMode">
        <TabPanel value="find" :label="t('navigation.findTab')" destroy-on-hide>
          <div class="workbook-find-dialog__pane">
            <WorkbookFindCriteria
              ref="criteriaInput"
              :criteria="criteria"
              :actions="criteriaActions"
            />
            <div class="workbook-find-dialog__actions">
              <Button
                class="workbook-find-dialog__close"
                theme="default"
                variant="base"
                @click="close"
                >{{ t("navigation.findClose") }}</Button
              >
              <Button
                theme="default"
                variant="base"
                :disabled="!canFind"
                @click="emit('findAll')"
                >{{ t("navigation.findAll") }}</Button
              >
              <Button
                theme="default"
                variant="base"
                :disabled="!canFind"
                @click="find('backward')"
                >{{ t("navigation.findPrevious") }}</Button
              >
              <Button theme="primary" :disabled="!canFind" @click="find('forward')">{{
                t("navigation.findNext")
              }}</Button>
            </div>
            <WorkbookFindResults
              v-if="hasSearchedAll"
              :results="results"
              :result-count="resultCount"
              :can-select-all="canSelectAll ?? (hasSearchedAll && resultCount > 0)"
              :select-result="navigationActions.selectFindResult"
              :select-all="selectAllFindResults"
            />
            <p
              v-else-if="status || pickingFormat"
              class="workbook-find-dialog__status"
              role="status"
            >
              {{ pickingFormat ? t("navigation.findPickFormatHint") : status }}
            </p>
          </div>
        </TabPanel>
        <TabPanel value="replace" :label="t('navigation.replaceTab')" destroy-on-hide>
          <div class="workbook-find-dialog__pane">
            <WorkbookFindCriteria
              ref="replaceCriteriaInput"
              :criteria="criteria"
              :actions="criteriaActions"
            >
              <template #after-query>
                <div class="workbook-find-dialog__replacement" :class="{ 'is-expanded': expanded }">
                  <span>{{ t("navigation.replaceWith") }}</span>
                  <Input
                    class="workbook-find-dialog__replacement-input"
                    :value="replacement"
                    v-native-control="{ attributes: { 'aria-label': t('navigation.replaceWith') } }"
                    @change="emit('updateReplacement', String($event))"
                    @enter="canFind && emit('replace')"
                  />
                  <WorkbookFindFormatControl
                    v-if="expanded"
                    :format="replacementFormat"
                    :summary="replacementFormatSummary"
                    :actions="replacementFormatActions"
                  />
                </div>
              </template>
            </WorkbookFindCriteria>
            <p v-if="status" class="workbook-find-dialog__status" role="status">{{ status }}</p>
            <div class="workbook-find-dialog__actions">
              <Button
                class="workbook-find-dialog__close"
                theme="default"
                variant="base"
                @click="close"
                >{{ t("navigation.findClose") }}</Button
              >
              <Button
                theme="default"
                variant="base"
                :disabled="!canFind"
                @click="emit('replace')"
                >{{ t("navigation.replace") }}</Button
              >
              <Button
                theme="default"
                variant="base"
                :disabled="!canFind"
                @click="find('forward')"
                >{{ t("navigation.findNext") }}</Button
              >
              <Button theme="primary" :disabled="!canFind" @click="emit('replaceAll')">{{
                t("navigation.replaceAll")
              }}</Button>
            </div>
          </div>
        </TabPanel>
        <TabPanel value="goto" :label="t('navigation.goToTab')">
          <div class="workbook-find-dialog__pane">
            <WorkbookGoToPanel ref="goToPanel" :locate="navigationActions.locate" :close="close" />
            <p v-if="goToStatus" class="workbook-find-dialog__status" role="status">
              {{ goToStatus }}
            </p>
            <template v-if="goToResults.length">
              <p class="workbook-find-dialog__status">{{ t("navigation.goToResultHint") }}</p>
              <WorkbookFindResults
                :results="goToResults"
                :result-count="goToResultCount"
                :can-select-all="
                  goToCanSelectAll ??
                  Boolean(navigationActions.selectAllGoToResults && goToResultCount > 0)
                "
                :select-result="navigationActions.selectGoToResult"
                :select-all="selectAllGoToResults"
              />
            </template>
          </div>
        </TabPanel>
      </Tabs>
    </div>
  </Dialog>
</template>
<style scoped lang="scss">
.workbook-find-dialog {
  min-width: 0;
  &__pane {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 240px;
    padding-top: var(--sheetcraft-space-5);
    min-width: 0;
  }
  &__replacement {
    display: grid;
    grid-template-columns: 5.5em minmax(0, 1fr);
    &.is-expanded {
      grid-template-columns: 5.5em minmax(0, 1fr) 108px auto;
    }
    align-items: center;
    gap: var(--sheetcraft-space-3);

    > span {
      color: var(--sheetcraft-text-secondary);
      text-align: left;
    }
  }
  &__actions {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sheetcraft-space-3);
    margin-top: auto;
    padding-top: 6px;
  }
  &__close {
    margin-right: auto;
  }
  &__status {
    margin: 0;
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
    overflow-wrap: anywhere;
  }
}
@media (max-width: 520px) {
  .workbook-find-dialog__replacement,
  .workbook-find-dialog__replacement.is-expanded {
    grid-template-columns: minmax(0, 1fr) auto;
    > span,
    > .workbook-find-dialog__replacement-input {
      grid-column: 1 / -1;
    }
  }
}
</style>
