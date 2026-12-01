<script setup lang="ts">
import { ref } from "vue";
import DialogFooter from "../../../shared/dialog/DialogFooter.vue";
import { Button } from "tdesign-vue-next/es/button";
import { Checkbox } from "tdesign-vue-next/es/checkbox";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Form, FormItem } from "tdesign-vue-next/es/form";
import { Select } from "tdesign-vue-next/es/select";
import type { SheetChartDrawing } from "@sheetcraft/core/sheet-drawings";
import type { Sheet, SheetEvaluator, Workbook } from "@sheetcraft/core/workbook";
import { useAppI18n } from "../../../shared/i18n";
import { vNativeControl } from "../../../shared/tdesign/native-control";
import RangeReferenceInput from "../../../shared/range-reference/RangeReferenceInput.vue";
import type {
  ChartSourceReferencePicker,
  ChartSourceVisibilityProof,
} from "../chart-source-editor";
import { useChartSourceDialogSession } from "../composables/useChartSourceDialogSession";
import ChartContent from "./ChartContent.vue";
import ChartSeriesDialog from "./ChartSeriesDialog.vue";
import ChartCategoriesDialog from "./ChartCategoriesDialog.vue";
import ChartSourceSeriesPanel from "./ChartSourceSeriesPanel.vue";
import ChartSourceCategoriesPanel from "./ChartSourceCategoriesPanel.vue";

const props = withDefaults(
  defineProps<{
    drawing: SheetChartDrawing;
    sheet: Sheet;
    workbook: Workbook;
    evaluator: SheetEvaluator;
    revision: number;
    disabled: boolean;
    error?: boolean;
    suspended?: boolean;
    ownerValid?: () => boolean;
    commit: (drawing: SheetChartDrawing, proof?: ChartSourceVisibilityProof) => boolean;
    selectReference?: ChartSourceReferencePicker;
  }>(),
  { error: false, suspended: false },
);

const emit = defineEmits<{ close: [] }>();
const { t } = useAppI18n();
const root = ref<HTMLElement>();
const session = useChartSourceDialogSession(props, root, () => emit("close"));
</script>

<template>
  <Dialog
    role="dialog"
    aria-modal="true"
    :aria-label="t('chart.selectData')"
    :visible="!suspended && !session.nested.value"
    :header="t('chart.selectData')"
    width="min(840px, calc(100vw - 32px))"
    placement="center"
    dialog-class-name="chart-source-dialog-frame"
    :dialog-style="{
      display: 'flex',
      flexDirection: 'column',
      maxHeight: 'calc(100dvh - 96px)',
    }"
    :close-on-overlay-click="false"
    @close="session.close"
  >
    <div
      ref="root"
      class="chart-source-editor"
      data-chart-source-dialog
      @compositionstart.capture="session.compositionStart"
      @compositionend.capture="session.compositionEnd"
      @keydown.capture="session.keydown"
    >
      <p
        v-if="session.applicability.value !== 'editable'"
        class="chart-source-editor__hint"
        role="status"
      >
        {{
          t(
            session.applicability.value === "pivot"
              ? "chart.sourcePivotUnavailable"
              : session.applicability.value === "cached"
                ? "chart.sourceCachedUnavailable"
                : session.applicability.value === "broken-range"
                  ? "chart.sourceBrokenUnavailable"
                  : "chart.sourceTypeUnavailable",
          )
        }}
      </p>
      <Form label-align="top" :prevent-submit-default="true">
        <FormItem :label="t('chart.sourceChartRange')" data-chart-source-range>
          <div class="chart-source-editor__range">
            <div class="chart-source-editor__range-row">
              <label class="chart-source-editor__range-input" @blur.capture="session.syncInput">
                <span class="ui-visually-hidden">{{ t("chart.sourceChartRange") }}</span>
                <RangeReferenceInput
                  v-model="session.sourceText.value"
                  :disabled="session.blocked.value"
                  :label="t('chart.sourceChartRange')"
                  :pick-label="t('chart.sourcePickRange')"
                  :placeholder="
                    session.customSource.value ? t('chart.sourceComplexPlaceholder') : undefined
                  "
                  :show-picker="!!selectReference"
                  :select-reference="session.pickSourceReference"
                  @enter="session.resetRange"
                />
              </label>
              <Button
                :disabled="session.blocked.value"
                data-reset-chart-range
                @click="session.resetRange"
              >
                {{ t("chart.sourceResetRange") }}
              </Button>
            </div>
            <p class="chart-source-editor__hint">
              {{
                t(session.customSource.value ? "chart.sourceComplexHint" : "chart.sourceResetHint")
              }}
            </p>
          </div>
        </FormItem>
        <template v-if="!session.customSource.value">
          <FormItem :label="t('chart.sourceDirection')">
            <Select
              :value="session.draft.value.chart.seriesBy"
              :options="session.directionOptions.value"
              :popup-props="{ overlayClassName: 'chart-source-options-popup' }"
              :disabled="session.blocked.value"
              v-native-control="{ attributes: { 'aria-label': t('chart.sourceDirection') } }"
              @change="session.changeLayout('seriesBy', $event)"
            />
          </FormItem>
          <FormItem>
            <div class="chart-source-editor__headers">
              <Checkbox
                :checked="session.draft.value.chart.headerRow"
                :disabled="session.blocked.value"
                @change="session.changeLayout('headerRow', $event)"
                >{{
                  t(
                    session.draft.value.chart.seriesBy === "rows"
                      ? "chart.headerRowCategories"
                      : "chart.headerRow",
                  )
                }}</Checkbox
              >
              <Checkbox
                :checked="session.draft.value.chart.headerColumn"
                :disabled="session.blocked.value"
                @change="session.changeLayout('headerColumn', $event)"
                >{{
                  t(
                    session.draft.value.chart.seriesBy === "rows"
                      ? "chart.headerColumnSeries"
                      : "chart.headerColumn",
                  )
                }}</Checkbox
              >
            </div>
          </FormItem>
        </template>
      </Form>
      <div class="chart-source-editor__columns">
        <ChartSourceSeriesPanel
          :series="session.orderedSeries.value"
          :selected-id="session.selectedId.value"
          :selected-index="session.selectedIndex.value"
          :blocked="session.blocked.value"
          @add="session.openSeries(true)"
          @edit="session.openSeries(false)"
          @remove="session.remove()"
          @move="session.move($event)"
          @select="session.select($event)"
          @toggle-visibility="(target, visible) => session.changeVisibility(target, visible)"
        />
        <ChartSourceCategoriesPanel
          :categories="session.preview.value.data.categories"
          :blocked="session.blocked.value"
          @edit="session.openCategories()"
        />
      </div>
      <Checkbox
        :checked="session.draft.value.chart.showHidden"
        :disabled="session.blocked.value"
        @change="session.changeHidden($event)"
      >
        {{ t("chart.showHidden") }}
      </Checkbox>
      <div class="chart-source-editor__preview" :aria-label="t('chart.sourcePreview')">
        <ChartContent
          :drawing="session.previewDrawing.value"
          :theme="workbook.theme"
          :sheet="sheet"
          :evaluator="evaluator"
          :revision="revision"
          :resolve-sheet="(id) => workbook.sheets.get(id)"
        />
      </div>
    </div>
    <template #footer>
      <DialogFooter
        :status="session.footerAlert.value?.message"
        :theme="session.footerAlert.value?.theme"
        status-role="alert"
      >
        <Button theme="default" variant="base" @click="session.close">{{
          t("picture.cancel")
        }}</Button>
        <Button
          theme="primary"
          variant="base"
          :disabled="session.blocked.value"
          @click="session.confirm"
          >{{ t("picture.confirm") }}</Button
        >
      </DialogFooter>
    </template>
  </Dialog>
  <ChartSeriesDialog
    v-if="session.nested.value?.kind === 'series'"
    :key="session.nested.value.token"
    :entry="session.nested.value.entry"
    :adding="session.nested.value.adding"
    :chart="session.draft.value.chart"
    :sheet="sheet"
    :workbook="workbook"
    :evaluator="evaluator"
    :revision="revision"
    :disabled="session.blocked.value"
    :suspended="suspended"
    :owner-valid="session.nested.value.valid"
    :apply="session.nested.value.apply"
    :select-reference="selectReference"
    @close="session.nested.value.close"
  />
  <ChartCategoriesDialog
    v-if="session.nested.value?.kind === 'categories'"
    :key="session.nested.value.token"
    :categories="session.nested.value.categories"
    :chart="session.draft.value.chart"
    :sheet="sheet"
    :workbook="workbook"
    :evaluator="evaluator"
    :revision="revision"
    :disabled="session.blocked.value"
    :suspended="suspended"
    :owner-valid="session.nested.value.valid"
    :apply="session.nested.value.apply"
    :select-reference="selectReference"
    @close="session.nested.value.close"
  />
</template>

<style scoped lang="scss">
.chart-source-editor {
  display: grid;
  gap: 16px;
  min-width: 0;

  &__range {
    display: grid;
    gap: 8px;
    width: 100%;
    min-width: 0;
  }

  &__range-input {
    display: block;
    min-width: 0;
  }

  &__range-row {
    display: flex;
    gap: 8px;
    align-items: center;

    > :first-child {
      flex: 1;
      min-width: 0;
    }
  }

  &__headers {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 20px;
  }

  &__columns {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 20px;
  }

  &__hint {
    margin: 0;
    color: var(--sheetcraft-text-secondary);
    font-size: 12px;
    line-height: 18px;
  }

  &__preview {
    height: 250px;
    min-height: 0;
    overflow: hidden;
    border: 1px solid var(--sheetcraft-border-subtle);
  }
}

@media (max-width: 600px) {
  .chart-source-editor {
    &__columns {
      grid-template-columns: minmax(0, 1fr);
      gap: 16px;
    }

    &__range-row {
      flex-wrap: wrap;

      > :first-child {
        flex-basis: 100%;
      }
    }
  }
}
</style>
