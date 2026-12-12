<script setup lang="ts">
import { computed } from "vue";
import { Alert as TAlert } from "tdesign-vue-next/es/alert";
import { Dialog } from "tdesign-vue-next/es/dialog";
import OptionList from "../../../shared/option-list/OptionList.vue";
import { useAppI18n } from "../../../shared/i18n";
import { fillDateFormats, formatFillDateSample } from "../fill-date-formats";
import { useFillDraft, type FillDialogProps } from "../useFillDraft";
import type { FillCurrentDateDraft } from "../fill-tool-types";

const props = defineProps<FillDialogProps<FillCurrentDateDraft> & { rangeLabel?: string }>();
const { t } = useAppI18n();
const { draft, applyDraft } = useFillDraft(props);
const formatOptions = computed<Array<{ value: string; label: string }>>(() =>
  fillDateFormats.map((value) => ({ value, label: formatFillDateSample(value, draft) })),
);
const sample = computed(() => formatFillDateSample(draft.format, draft));
</script>

<template>
  <Dialog
    visible
    :header="t('dataTools.fill.currentDateTitle')"
    width="min(400px, calc(100vw - 32px))"
    :confirm-btn="t('dataTools.fill.apply')"
    :cancel-btn="t('dataTools.fill.cancel')"
    :close-on-overlay-click="false"
    :confirm-on-enter="false"
    @close="close()"
    @confirm="applyDraft"
  >
    <div class="fill-dialog">
      <p v-if="rangeLabel" class="fill-dialog__range">
        {{ t("dataTools.fill.range", { range: rangeLabel }) }}
      </p>
      <p class="fill-dialog__hint">{{ t("dataTools.fill.staticDate") }}</p>
      <div class="fill-dialog__group">
        <span>{{ t("dataTools.fill.dateFormat") }}</span
        ><OptionList
          :model-value="draft.format"
          :options="formatOptions"
          :label="t('dataTools.fill.dateFormat')"
          @select="draft.format = $event"
        />
      </div>
      <p class="fill-dialog__sample">{{ t("dataTools.fill.dateSample", { date: sample }) }}</p>
      <TAlert v-if="error" theme="error" :message="error" role="alert" />
    </div>
  </Dialog>
</template>
<style scoped lang="scss">
@use "./fill-dialog";

.fill-dialog {
  @include fill-dialog.surface;
}
.fill-dialog__range,
.fill-dialog__hint,
.fill-dialog__sample,
.fill-dialog__error {
  @include fill-dialog.auxiliary-text;
}
.fill-dialog__range,
.fill-dialog__hint {
  @include fill-dialog.subdued-text;
}
.fill-dialog__error {
  color: var(--sheetcraft-status-error);
}
.fill-dialog__group {
  @include fill-dialog.group;
}
</style>
