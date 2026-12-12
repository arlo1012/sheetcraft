<script setup lang="ts">
import { Info } from "lucide-vue-next";
import { Alert as TAlert } from "tdesign-vue-next/es/alert";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Form as TForm, FormItem as TFormItem } from "tdesign-vue-next/es/form";
import { Input as TInput } from "tdesign-vue-next/es/input";
import { InputNumber as TInputNumber } from "tdesign-vue-next/es/input-number";
import { Radio as TRadio, RadioGroup as TRadioGroup } from "tdesign-vue-next/es/radio";
import { useAppI18n } from "../../../shared/i18n";
import { useFillDraft, type FillDialogProps } from "../useFillDraft";
import type { FillTextDraft } from "../fill-tool-types";

const props = defineProps<FillDialogProps<FillTextDraft>>();
const { t } = useAppI18n();
const { draft, canApply, applyDraft } = useFillDraft(props, ({ text }) => Boolean(text));
</script>

<template>
  <Dialog
    visible
    :header="t('dataTools.fill.insertTextTitle')"
    width="min(440px, calc(100vw - 32px))"
    placement="center"
    :confirm-btn="{ content: t('dataTools.fill.apply'), disabled: !canApply }"
    :cancel-btn="t('dataTools.fill.cancel')"
    :close-on-overlay-click="false"
    :confirm-on-enter="false"
    @close="close()"
    @confirm="applyDraft"
  >
    <div class="fill-text-dialog">
      <p class="fill-text-dialog__hint">
        <Info :size="14" aria-hidden="true" />
        <span>{{ t("dataTools.fill.textHint") }}</span>
      </p>
      <TForm class="fill-text-dialog__form sheetcraft-form-grid" :data="draft" label-align="top">
        <TFormItem name="text" :label="t('dataTools.fill.text')">
          <TInput v-model="draft.text" :aria-label="t('dataTools.fill.text')" autofocus />
        </TFormItem>
        <TFormItem name="position" :label="t('dataTools.fill.insertPosition')">
          <TRadioGroup
            v-model="draft.position"
            direction="vertical"
            class="fill-text-dialog__choices"
            :aria-label="t('dataTools.fill.insertPosition')"
          >
            <TRadio value="start">{{ t("dataTools.fill.insertAtStart") }}</TRadio>
            <TRadio value="end">{{ t("dataTools.fill.insertAtEnd") }}</TRadio>
            <TRadio value="index">{{ t("dataTools.fill.insertAtIndex") }}</TRadio>
          </TRadioGroup>
        </TFormItem>
        <div v-if="draft.position === 'index'" class="fill-text-dialog__row">
          <TFormItem name="from" :label="t('dataTools.fill.countDirection')">
            <TRadioGroup
              v-model="draft.from"
              class="fill-text-dialog__direction"
              :aria-label="t('dataTools.fill.countDirection')"
            >
              <TRadio value="left">{{ t("dataTools.fill.fromLeft") }}</TRadio>
              <TRadio value="right">{{ t("dataTools.fill.fromRight") }}</TRadio>
            </TRadioGroup>
          </TFormItem>
          <TFormItem name="index" :label="t('dataTools.fill.index')">
            <TInputNumber
              v-model="draft.index"
              :min="0"
              :decimal-places="0"
              theme="column"
              class="sheetcraft-input-number--persistent-controls"
              :aria-label="t('dataTools.fill.index')"
            />
          </TFormItem>
        </div>
      </TForm>
      <TAlert v-if="error" theme="error" :message="error" role="alert" />
    </div>
  </Dialog>
</template>
<style scoped lang="scss">
@use "./fill-dialog";

.fill-text-dialog {
  display: grid;
  gap: 12px;

  &__form {
    display: grid;
    gap: 12px;
  }

  &__choices {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    padding-top: 2px;
  }

  &__direction {
    display: flex;
    align-items: center;
    min-height: 30px;
  }

  &__row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 128px;
    gap: 12px;
    min-width: 0;
    padding-top: 10px;
    border-top: 1px solid var(--sheetcraft-border-divider);
  }

  &__hint,
  &__error {
    @include fill-dialog.auxiliary-text;
  }

  &__hint {
    @include fill-dialog.subdued-text;
    display: flex;
    align-items: flex-start;
    gap: var(--sheetcraft-space-2);

    > svg {
      flex: none;
      margin-top: var(--sheetcraft-space-1);
    }
  }

  &__error {
    color: var(--sheetcraft-status-error);
  }
}
</style>
