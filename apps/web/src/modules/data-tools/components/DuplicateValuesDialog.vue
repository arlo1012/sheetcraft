<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Alert as TAlert } from "tdesign-vue-next/es/alert";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Form as TForm, FormItem as TFormItem } from "tdesign-vue-next/es/form";
import { Radio as TRadio, RadioGroup as TRadioGroup } from "tdesign-vue-next/es/radio";
import RangeReferenceInput from "../../../shared/range-reference/RangeReferenceInput.vue";
import { useAppI18n } from "../../../shared/i18n";
import type { DuplicateToolDraft, DuplicateToolMode } from "../duplicate-tools-types";

const props = withDefaults(
  defineProps<{
    visible: boolean;
    mode: DuplicateToolMode;
    initial: DuplicateToolDraft;
    error?: string;
    busy?: boolean;
    picking?: boolean;
  }>(),
  { error: "", busy: false, picking: false },
);
const emit = defineEmits<{
  apply: [draft: DuplicateToolDraft];
  close: [];
  pickRange: [];
  draftChange: [draft: DuplicateToolDraft];
}>();
const { t } = useAppI18n();
const draft = ref<DuplicateToolDraft>({ ...props.initial });
const colors = [
  { value: "#ffc7ce", label: "lightRed" },
  { value: "#ffeb9c", label: "yellow" },
  { value: "#c6efce", label: "green" },
] as const;
const title = computed(() => t(`dataTools.duplicates.${props.mode}Title`));
const canApply = computed(() => Boolean(draft.value.range.trim()));
async function pickRange() {
  emit("pickRange");
  return undefined;
}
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
</script>
<template>
  <Dialog
    v-if="visible"
    role="dialog"
    aria-modal="true"
    :aria-label="title"
    width="min(420px, calc(100vw - 32px))"
    placement="center"
    :visible="visible && !picking"
    :header="title"
    :confirm-btn="{
      content: t('dataTools.duplicates.apply'),
      disabled: busy || !canApply,
    }"
    :cancel-btn="t('dataTools.common.cancel')"
    :close-btn="!busy"
    :close-on-overlay-click="false"
    :confirm-on-enter="false"
    @close="emit('close')"
    @confirm="!busy && canApply && emit('apply', { ...draft })"
  >
    <div class="duplicate-values-dialog">
      <TForm
        class="duplicate-values-dialog__form sheetcraft-form-grid"
        :data="draft"
        label-align="top"
      >
        <TFormItem name="range" :label="t('dataTools.duplicates.range')">
          <RangeReferenceInput
            v-model="draft.range"
            :disabled="busy"
            :label="t('dataTools.duplicates.range')"
            :pick-label="`${t('dataTools.duplicates.pickRange')}: ${t('dataTools.duplicates.range')}`"
            :select-reference="pickRange"
            placeholder="A1:A10"
          />
        </TFormItem>
        <TFormItem
          v-if="mode === 'highlight'"
          name="fillColor"
          :label="t('dataTools.duplicates.fillColor')"
        >
          <TRadioGroup
            v-model="draft.fillColor"
            direction="horizontal"
            :disabled="busy"
            :aria-label="t('dataTools.duplicates.fillColor')"
          >
            <TRadio v-for="color in colors" :key="color.value" :value="color.value"
              ><span class="duplicate-values-dialog__color-label"
                ><span
                  class="duplicate-values-dialog__swatch"
                  :style="{ backgroundColor: color.value }"
                  aria-hidden="true"
                />{{ t(`dataTools.duplicates.colors.${color.label}`) }}</span
              ></TRadio
            >
          </TRadioGroup>
        </TFormItem>
      </TForm>
      <TAlert v-if="error" theme="error" :message="error" role="alert" />
    </div>
  </Dialog>
</template>
<style scoped lang="scss">
.duplicate-values-dialog {
  display: grid;
  gap: 12px;
  &__form {
    display: grid;
    gap: 12px;
  }
  &__color-label {
    display: inline-flex;
    align-items: center;
    gap: var(--sheetcraft-space-1);
    vertical-align: top;
  }
  &__swatch {
    flex: none;
    width: 14px;
    height: 14px;
    border: 1px solid var(--sheetcraft-border-subtle);
    border-radius: 2px;
  }
}
</style>
