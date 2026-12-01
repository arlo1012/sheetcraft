<script setup lang="ts">
import { Input as TInput } from "tdesign-vue-next/es/input";
import { nextTick, ref, useId } from "vue";
import { useAppI18n } from "../i18n";
import { SquareMousePointer } from "lucide-vue-next";
import { vIconAction } from "../focus/icon-action";
import { vNativeControl } from "../tdesign/native-control";

const props = withDefaults(
  defineProps<{
    disabled?: boolean;
    clearable?: boolean;
    label?: string;
    placeholder?: string;
    pickLabel?: string;
    showPicker?: boolean;
    insertReference?: boolean;
    selectReference?: (current: string) => Promise<string | undefined>;
  }>(),
  { showPicker: true },
);
const reference = defineModel<string>({ required: true });
const emit = defineEmits<{ enter: [] }>();
const { t } = useAppI18n();
const inputId = `range-reference-${useId()}`;
const root = ref<HTMLElement>();
const control = ref<{ focus(): void }>();
defineExpose({ focus: () => control.value?.focus() });
let selection: { start: number; end: number } | undefined;

function input(): HTMLInputElement | undefined {
  return root.value?.querySelector("input") ?? undefined;
}

function saveSelection(): void {
  const element = input();
  if (!element) return;
  selection = {
    start: element.selectionStart ?? element.value.length,
    end: element.selectionEnd ?? element.selectionStart ?? element.value.length,
  };
}

async function restoreSelection(start: number, end = start): Promise<void> {
  await nextTick();
  const element = input();
  if (!element) return;
  element.focus();
  element.setSelectionRange(start, end);
}

function insertSelectedReference(selected: string): number {
  const insertion = selected.replace(/^=/, "");
  if (!reference.value.trim()) {
    reference.value = `=${insertion}`;
    return reference.value.length;
  }
  const start = Math.max(
    0,
    Math.min(selection?.start ?? reference.value.length, reference.value.length),
  );
  const end = Math.max(start, Math.min(selection?.end ?? start, reference.value.length));
  const prefix = start === 0 && end > 0 && reference.value.startsWith("=") ? "=" : "";
  reference.value = `${reference.value.slice(0, start)}${prefix}${insertion}${reference.value.slice(end)}`;
  return start + prefix.length + insertion.length;
}

async function pickReference(): Promise<void> {
  if (props.disabled || !props.selectReference) return;
  saveSelection();
  const savedSelection = selection;
  const current = reference.value;
  const selected = await props.selectReference?.(current);
  if (selected === undefined || (props.insertReference && selected === current)) {
    if (savedSelection) await restoreSelection(savedSelection.start, savedSelection.end);
    return;
  }
  if (!props.insertReference) {
    reference.value = selected;
    return;
  }
  const caret = insertSelectedReference(selected);
  await restoreSelection(caret);
}
</script>

<template>
  <div ref="root" class="sheetcraft-range-reference-input">
    <TInput
      ref="control"
      v-native-control="{
        attributes: {
          id: inputId,
          name: inputId,
          'aria-label': label ?? t('formulaTools.reference'),
        },
      }"
      v-model="reference"
      :disabled="disabled"
      :clearable="clearable"
      :placeholder="placeholder"
      autocomplete="off"
      @enter="
        (_value, context) => {
          context.e.preventDefault();
          context.e.stopPropagation();
          emit('enter');
        }
      "
    >
      <template #suffixIcon>
        <SquareMousePointer
          v-if="showPicker !== false"
          v-icon-action="disabled || !selectReference"
          class="sheetcraft-input-action-icon"
          :aria-label="pickLabel ?? t('formulaTools.selectRange')"
          data-select-formula-reference
          @click.stop="pickReference"
        />
      </template>
    </TInput>
  </div>
</template>
<style scoped lang="scss">
.sheetcraft-range-reference-input {
  min-width: 0;
}
</style>
