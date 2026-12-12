<script setup lang="ts">
import { Info } from "lucide-vue-next";
import { Alert as TAlert } from "tdesign-vue-next/es/alert";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Input as TInput } from "tdesign-vue-next/es/input";
import { Radio as TRadio, RadioGroup as TRadioGroup } from "tdesign-vue-next/es/radio";
import { useAppI18n } from "../../../shared/i18n";
import { useFillDraft, type FillDialogProps } from "../useFillDraft";
import type { FillBlanksDraft } from "../fill-tool-types";

const props = defineProps<FillDialogProps<FillBlanksDraft>>();
const { t } = useAppI18n();
const { draft, canApply, applyDraft } = useFillDraft(
  props,
  ({ mode, value }) => mode !== "value" || Boolean(value),
);
</script>

<template>
  <Dialog
    visible
    :header="t('dataTools.fill.blanksTitle')"
    width="min(440px, calc(100vw - 32px))"
    :confirm-btn="{ content: t('dataTools.fill.apply'), disabled: !canApply }"
    :cancel-btn="t('dataTools.fill.cancel')"
    :close-on-overlay-click="false"
    :confirm-on-enter="false"
    @close="close()"
    @confirm="applyDraft"
  >
    <div class="fill-blanks-dialog">
      <p class="fill-blanks-dialog__hint">
        <Info :size="14" aria-hidden="true" />
        <span>{{ t("dataTools.fill.blanksHint") }}</span>
      </p>
      <div class="fill-blanks-dialog__options">
        <TRadioGroup
          v-model="draft.mode"
          direction="vertical"
          :aria-label="t('dataTools.fill.blanksTitle')"
        >
          <TRadio value="up">{{ t("dataTools.fill.fillFromUp") }}</TRadio>
          <TRadio value="down">{{ t("dataTools.fill.fillFromDown") }}</TRadio>
          <TRadio value="left">{{ t("dataTools.fill.fillFromLeft") }}</TRadio>
          <TRadio value="right">{{ t("dataTools.fill.fillFromRight") }}</TRadio>
          <TRadio value="value">{{ t("dataTools.fill.fillWithValue") }}</TRadio>
        </TRadioGroup>
        <div v-if="draft.mode === 'value'" class="fill-blanks-dialog__value">
          <TInput v-model="draft.value" :aria-label="t('dataTools.fill.value')" autofocus />
        </div>
      </div>
      <TAlert v-if="error" theme="error" :message="error" role="alert" />
    </div>
  </Dialog>
</template>
<style scoped lang="scss">
@use "./fill-dialog";

.fill-blanks-dialog {
  display: grid;
  gap: var(--sheetcraft-space-5);

  &__options {
    @include fill-dialog.group;
  }

  &__hint,
  &__error {
    @include fill-dialog.auxiliary-text;
  }

  &__hint {
    @include fill-dialog.subdued-text;
  }

  &__hint {
    display: flex;
    align-items: flex-start;
    gap: var(--sheetcraft-space-2);

    > svg {
      flex: none;
      margin-top: var(--sheetcraft-space-1);
    }
  }

  &__value {
    padding-inline-start: calc(16px + var(--sheetcraft-space-4));
  }

  &__error {
    color: var(--sheetcraft-status-error);
  }
}
</style>
