<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Alert as TAlert } from "tdesign-vue-next/es/alert";
import { Checkbox as TCheckbox } from "tdesign-vue-next/es/checkbox";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Form as TForm, FormItem as TFormItem } from "tdesign-vue-next/es/form";
import { Radio as TRadio, RadioGroup as TRadioGroup } from "tdesign-vue-next/es/radio";
import RangeReferenceInput from "../../../shared/range-reference/RangeReferenceInput.vue";
import { useAppI18n } from "../../../shared/i18n";
import type { AdvancedFilterDraft } from "../data-tools-types";
const props = withDefaults(
  defineProps<{
    visible: boolean;
    initial: AdvancedFilterDraft;
    busy?: boolean;
    error?: string;
    picking?: "listRange" | "criteriaRange" | "destination";
  }>(),
  { busy: false, error: "", picking: undefined },
);
const emit = defineEmits<{
  apply: [draft: AdvancedFilterDraft];
  close: [];
  pickRange: [field: "listRange" | "criteriaRange" | "destination"];
  draftChange: [draft: AdvancedFilterDraft];
}>();
const { t } = useAppI18n();
const draft = ref<AdvancedFilterDraft>({ ...props.initial });
watch(
  () => props.visible,
  (visible) => {
    if (visible && !props.picking) draft.value = { ...props.initial };
  },
);
watch(
  () => props.initial,
  (initial) => {
    if (props.visible) draft.value = { ...initial };
  },
  { deep: true },
);
watch(
  draft,
  (value) => {
    if (JSON.stringify(value) !== JSON.stringify(props.initial)) emit("draftChange", { ...value });
  },
  { deep: true },
);
const canApply = computed(() =>
  Boolean(
    draft.value.listRange.trim() &&
    (draft.value.mode === "inPlace" || draft.value.destination.trim()),
  ),
);
function pickField(field: "listRange" | "criteriaRange" | "destination") {
  return async () => {
    emit("pickRange", field);
    return undefined;
  };
}
</script>
<template>
  <Dialog
    v-if="visible"
    role="dialog"
    aria-modal="true"
    :aria-label="t('dataTools.advanced.title')"
    width="min(460px, calc(100vw - 32px))"
    :visible="visible && !picking"
    :header="t('dataTools.advanced.title')"
    :confirm-btn="{ content: t('dataTools.advanced.apply'), disabled: busy || !canApply }"
    :cancel-btn="t('dataTools.common.cancel')"
    :close-btn="!busy"
    :close-on-overlay-click="false"
    :confirm-on-enter="false"
    @close="emit('close')"
    @confirm="!busy && canApply && emit('apply', { ...draft })"
  >
    <div class="advanced-filter-dialog">
      <TForm
        class="advanced-filter-dialog__form sheetcraft-form-grid"
        :data="draft"
        label-align="top"
      >
        <TRadioGroup v-model="draft.mode" class="advanced-filter-dialog__modes" :disabled="busy">
          <TRadio value="inPlace">{{ t("dataTools.advanced.inPlace") }}</TRadio>
          <TRadio value="copy">{{ t("dataTools.advanced.copy") }}</TRadio>
        </TRadioGroup>
        <TFormItem name="listRange" :label="t('dataTools.advanced.listRange')">
          <RangeReferenceInput
            v-model="draft.listRange"
            :disabled="busy"
            :label="t('dataTools.advanced.listRange')"
            :pick-label="`${t('dataTools.advanced.pickRange')}: ${t('dataTools.advanced.listRange')}`"
            :select-reference="pickField('listRange')"
            placeholder="A1:C10"
          />
        </TFormItem>
        <TFormItem name="criteriaRange" :label="t('dataTools.advanced.criteriaRange')">
          <RangeReferenceInput
            v-model="draft.criteriaRange"
            :disabled="busy"
            :label="t('dataTools.advanced.criteriaRange')"
            :pick-label="`${t('dataTools.advanced.pickRange')}: ${t('dataTools.advanced.criteriaRange')}`"
            :select-reference="pickField('criteriaRange')"
            placeholder="E1:F3"
          />
        </TFormItem>
        <TFormItem name="destination" :label="t('dataTools.advanced.copyTo')">
          <RangeReferenceInput
            v-model="draft.destination"
            :disabled="busy || draft.mode === 'inPlace'"
            :label="t('dataTools.advanced.copyTo')"
            :pick-label="`${t('dataTools.advanced.pickRange')}: ${t('dataTools.advanced.copyTo')}`"
            :select-reference="pickField('destination')"
            placeholder="H1"
          />
        </TFormItem>
        <TCheckbox v-model="draft.uniqueOnly" :disabled="busy">{{
          t("dataTools.advanced.uniqueOnly")
        }}</TCheckbox>
        <TCheckbox v-model="draft.overwrite" :disabled="busy || draft.mode === 'inPlace'">{{
          t("dataTools.advanced.overwrite")
        }}</TCheckbox>
        <p v-if="draft.mode === 'copy'" class="advanced-filter-dialog__hint">
          {{ t("dataTools.advanced.copyHint") }}
        </p>
      </TForm>
      <TAlert v-if="error" theme="error" :message="error" role="alert" />
    </div>
  </Dialog>
</template>
<style scoped lang="scss">
.advanced-filter-dialog {
  display: grid;
  gap: var(--sheetcraft-space-3);
  &__form {
    display: grid;
    gap: var(--sheetcraft-space-3);
  }
  &__modes {
    display: grid;
    justify-items: start;
    gap: var(--sheetcraft-space-2);
  }
  &__hint {
    margin: 0;
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
  }
}
</style>
