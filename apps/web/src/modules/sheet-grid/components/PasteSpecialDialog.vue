<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Alert as TAlert } from "tdesign-vue-next/es/alert";
import { Button as TButton } from "tdesign-vue-next/es/button";
import { Checkbox as TCheckbox } from "tdesign-vue-next/es/checkbox";
import { Dialog as TDialog } from "tdesign-vue-next/es/dialog";
import { Radio as TRadio, RadioGroup as TRadioGroup } from "tdesign-vue-next/es/radio";
import type {
  GridPasteSpecialOptions,
  PasteSpecialOperation,
  PasteSpecialWhat,
} from "@sheetcraft/core/clipboard";
import DialogFooter from "../../../shared/dialog/DialogFooter.vue";
import { useAppI18n, type MessageKey, type MessageParams } from "../../../shared/i18n";

const props = withDefaults(
  defineProps<{
    visible?: boolean;
    localCopy?: boolean;
    cutMode?: boolean;
    canLink?: boolean;
    initialOptions?: Partial<GridPasteSpecialOptions>;
  }>(),
  {
    visible: true,
    localCopy: true,
    cutMode: false,
    canLink: undefined,
    initialOptions: undefined,
  },
);

const emit = defineEmits<{
  confirm: [options: GridPasteSpecialOptions];
  cancel: [];
}>();

const { t } = useAppI18n();

function tr(key: string, params?: MessageParams): string {
  return t(key as unknown as MessageKey, params);
}

const LOCAL_ONLY_WHATS = new Set<PasteSpecialWhat>([
  "formulas",
  "formats",
  "notes",
  "validations",
  "column-widths",
  "all-except-borders",
]);

const OPERATION_ENABLED_WHATS = new Set<PasteSpecialWhat>(["all", "formulas", "values"]);

const WHAT_OPTIONS: readonly { value: PasteSpecialWhat; labelKey: string }[] = [
  { value: "all", labelKey: "pasteSpecial.whatAll" },
  { value: "formulas", labelKey: "pasteSpecial.whatFormulas" },
  { value: "values", labelKey: "pasteSpecial.whatValues" },
  { value: "formats", labelKey: "pasteSpecial.whatFormats" },
  { value: "notes", labelKey: "pasteSpecial.whatNotes" },
  { value: "validations", labelKey: "pasteSpecial.whatValidations" },
  { value: "column-widths", labelKey: "pasteSpecial.whatColumnWidths" },
  { value: "all-except-borders", labelKey: "pasteSpecial.whatAllExceptBorders" },
];

const OPERATION_OPTIONS: readonly { value: PasteSpecialOperation; labelKey: string }[] = [
  { value: "none", labelKey: "pasteSpecial.opNone" },
  { value: "add", labelKey: "pasteSpecial.opAdd" },
  { value: "subtract", labelKey: "pasteSpecial.opSubtract" },
  { value: "multiply", labelKey: "pasteSpecial.opMultiply" },
  { value: "divide", labelKey: "pasteSpecial.opDivide" },
];

const what = ref<PasteSpecialWhat>("all");
const operation = ref<PasteSpecialOperation>("none");
const skipBlanks = ref(false);
const transpose = ref(false);

const isWorkbookCopyAvailable = computed(() => props.localCopy && !props.cutMode);
const showExternalHint = computed(() => !props.localCopy || props.cutMode);
const isOperationEnabled = computed(() => OPERATION_ENABLED_WHATS.has(what.value));
const isSkipBlanksEnabled = computed(() => what.value !== "column-widths");
const isTransposeEnabled = computed(() => what.value !== "column-widths");
const isLinkEnabled = computed(() => (props.canLink ?? true) && isWorkbookCopyAvailable.value);

function resolveInitialWhat(): PasteSpecialWhat {
  const requested = props.initialOptions?.what ?? "all";
  if (!isWorkbookCopyAvailable.value && LOCAL_ONLY_WHATS.has(requested)) {
    return "values";
  }
  if (requested === "column-widths" && (props.initialOptions?.transpose ?? false)) {
    return "all";
  }
  return requested;
}

function resetState(): void {
  what.value = resolveInitialWhat();
  operation.value = props.initialOptions?.operation ?? "none";
  skipBlanks.value = props.initialOptions?.skipBlanks ?? false;
  transpose.value =
    what.value === "column-widths" ? false : (props.initialOptions?.transpose ?? false);
}

watch(
  () => [props.visible, props.localCopy, props.cutMode, props.initialOptions],
  ([isVisible]) => {
    if (isVisible) {
      resetState();
    }
  },
  { immediate: true },
);

watch(what, (nextWhat) => {
  if (nextWhat === "column-widths") {
    transpose.value = false;
  }
});

function isWhatOptionDisabled(optionValue: PasteSpecialWhat): boolean {
  if (!isWorkbookCopyAvailable.value && LOCAL_ONLY_WHATS.has(optionValue)) {
    return true;
  }
  if (optionValue === "column-widths" && transpose.value) {
    return true;
  }
  return false;
}

function handleConfirm(): void {
  const effectiveWhat = isWhatOptionDisabled(what.value) ? "values" : what.value;
  emit("confirm", {
    what: effectiveWhat,
    operation: OPERATION_ENABLED_WHATS.has(effectiveWhat) ? operation.value : "none",
    skipBlanks: effectiveWhat === "column-widths" ? false : skipBlanks.value,
    transpose: effectiveWhat === "column-widths" ? false : transpose.value,
    link: false,
  });
}

function handlePasteLink(): void {
  if (!isLinkEnabled.value) return;
  emit("confirm", {
    what: "all",
    operation: "none",
    skipBlanks: skipBlanks.value,
    transpose: transpose.value,
    link: true,
  });
}

function handleCancel(): void {
  emit("cancel");
}
</script>

<template>
  <TDialog
    :visible="visible"
    :header="tr('pasteSpecial.title')"
    :footer="false"
    width="460px"
    :close-on-overlay-click="false"
    @close="handleCancel"
  >
    <form class="paste-special-dialog" @submit.prevent="handleConfirm">
      <TAlert
        v-if="showExternalHint"
        theme="info"
        :message="tr('pasteSpecial.externalClipboardHint')"
        data-paste-special-hint
      />

      <div class="paste-special-sections">
        <section class="paste-special-section" aria-labelledby="paste-special-what-heading">
          <h3 id="paste-special-what-heading" class="paste-special-heading">
            {{ tr("pasteSpecial.pasteSection") }}
          </h3>
          <TRadioGroup
            v-model="what"
            class="paste-special-radio-group"
            data-paste-special-what-group
          >
            <TRadio
              v-for="option in WHAT_OPTIONS"
              :key="option.value"
              :value="option.value"
              :disabled="isWhatOptionDisabled(option.value)"
              :data-paste-what="option.value"
            >
              {{ tr(option.labelKey) }}
            </TRadio>
          </TRadioGroup>
        </section>

        <section class="paste-special-section" aria-labelledby="paste-special-op-heading">
          <h3 id="paste-special-op-heading" class="paste-special-heading">
            {{ tr("pasteSpecial.operationSection") }}
          </h3>
          <TRadioGroup
            v-model="operation"
            class="paste-special-radio-group"
            :disabled="!isOperationEnabled"
            data-paste-special-operation-group
          >
            <TRadio
              v-for="option in OPERATION_OPTIONS"
              :key="option.value"
              :value="option.value"
              :disabled="!isOperationEnabled"
              :data-paste-operation="option.value"
            >
              {{ tr(option.labelKey) }}
            </TRadio>
          </TRadioGroup>
        </section>
      </div>

      <div class="paste-special-flags">
        <TCheckbox
          v-model="skipBlanks"
          :disabled="!isSkipBlanksEnabled"
          data-paste-special-skip-blanks
        >
          {{ tr("pasteSpecial.skipBlanks") }}
        </TCheckbox>
        <TCheckbox v-model="transpose" :disabled="!isTransposeEnabled" data-paste-special-transpose>
          {{ tr("pasteSpecial.transpose") }}
        </TCheckbox>
      </div>

      <DialogFooter>
        <template #leading>
          <TButton
            type="button"
            theme="default"
            variant="base"
            :disabled="!isLinkEnabled"
            data-paste-special-link
            @click="handlePasteLink"
          >
            {{ tr("pasteSpecial.pasteLink") }}
          </TButton>
        </template>
        <TButton
          type="button"
          theme="default"
          variant="base"
          data-paste-special-cancel
          @click="handleCancel"
        >
          {{ tr("pasteSpecial.cancel") }}
        </TButton>
        <TButton type="submit" theme="primary" variant="base" data-paste-special-confirm>
          {{ tr("pasteSpecial.confirm") }}
        </TButton>
      </DialogFooter>
    </form>
  </TDialog>
</template>

<style scoped>
.paste-special-dialog {
  display: flex;
  flex-direction: column;
  gap: var(--sheetcraft-space-4);
}

.paste-special-sections {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sheetcraft-space-4);
}

.paste-special-section {
  display: flex;
  flex-direction: column;
  gap: var(--sheetcraft-space-2);
  padding: var(--sheetcraft-space-3);
  border: 1px solid var(--sheetcraft-border-subtle);
  border-radius: var(--sheetcraft-radius-dialog-card);
}

.paste-special-heading {
  margin: 0;
  font-size: var(--sheetcraft-font-size-body-small);
  line-height: var(--sheetcraft-line-height-body-small);
  font-weight: var(--sheetcraft-font-weight-medium);
  color: var(--sheetcraft-text-secondary);
}

.paste-special-radio-group {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--sheetcraft-space-2);
}

.paste-special-flags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sheetcraft-space-4);
  padding-top: var(--sheetcraft-space-1);
}
</style>
