<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from "vue";
import { isDefinedNameValid } from "@sheetcraft/core/commands";
import { ChevronDown } from "lucide-vue-next";
import { Input as TInput } from "tdesign-vue-next/es/input";
import { useAppI18n } from "../../../shared/i18n";
import { vNativeControl } from "../../../shared/tdesign/native-control";
import { useDismissibleFloatingPanel } from "../../../shared/floating/useDismissibleFloatingPanel";
import MenuItem from "../../../shared/menu/MenuItem.vue";
import MenuSurface from "../../../shared/menu/MenuSurface.vue";

export type AddressInputDefinedName = Readonly<{
  name: string;
  reference?: string;
}>;

const props = defineProps<{
  addressLabel: string;
  selectionDimensionLabel?: string;
  definedNames?: readonly AddressInputDefinedName[];
  navigate(address: string): void;
  createDefinedName?(name: string): void;
  cancelEdit(): void;
}>();

const { t } = useAppI18n();
const addressInputId = `formula-bar-address-${useId()}`;
const rootRef = ref<HTMLFormElement | null>(null);
const menuSurfaceRef = ref<InstanceType<typeof MenuSurface> | null>(null);
const menuRef = computed<HTMLElement | null>(() => menuSurfaceRef.value?.rootElement ?? null);
const input = ref<{ blur(): void }>();
const draft = ref(props.addressLabel);
const isFocused = ref(false);
const isComposing = ref(false);
const namesOpen = ref(false);
const hasDefinedNames = computed(() => (props.definedNames?.length ?? 0) > 0);
const displayedValue = computed(() =>
  !isFocused.value && props.selectionDimensionLabel ? props.selectionDimensionLabel : draft.value,
);

const { floatingStyles } = useDismissibleFloatingPanel(rootRef, menuRef, namesOpen, {
  placement: "bottom-start",
  offset: 4,
  onDismiss: () => {
    namesOpen.value = false;
  },
});

watch(
  () => props.addressLabel,
  (address) => {
    if (!isFocused.value) {
      draft.value = address;
    }
  },
);

function reset(): void {
  draft.value = props.addressLabel;
}

function normalizeAddressDraft(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return "";
  const definedMatch = props.definedNames?.find(
    (entry) => entry.name.toLowerCase() === trimmed.toLowerCase(),
  );
  if (definedMatch) return definedMatch.name;
  // Pure A1 cell or range reference (e.g. b12, a1:c10) -> uppercase, preserving defined names
  if (
    !isDefinedNameValid(trimmed) &&
    /^\$?[A-Za-z]+\$?\d+(?::\$?[A-Za-z]+\$?\d+)?$/.test(trimmed)
  ) {
    return trimmed.toUpperCase();
  }
  // Cross-sheet reference (e.g. Sheet2!b5 or 'Sheet 2'!a1:c10) -> uppercase ref suffix
  const bangIndex = trimmed.lastIndexOf("!");
  if (bangIndex > 0) {
    const sheetPart = trimmed.slice(0, bangIndex);
    const refPart = trimmed.slice(bangIndex + 1).trim();
    if (/^\$?[A-Za-z]+\$?\d+(?::\$?[A-Za-z]+\$?\d+)?$/.test(refPart)) {
      return `${sheetPart}!${refPart.toUpperCase()}`;
    }
  }
  return trimmed;
}

function onUpdate(value: string | number): void {
  draft.value = String(value);
}

function onFocus(_value: string | number, context: { e: FocusEvent }): void {
  namesOpen.value = false;
  isFocused.value = true;
  draft.value = props.addressLabel;
  (context.e.target as HTMLInputElement).select();
}

function onBlur(): void {
  isFocused.value = false;
  isComposing.value = false;
  reset();
}

function submit(): void {
  if (isComposing.value) return;
  namesOpen.value = false;
  const normalized = normalizeAddressDraft(draft.value);
  if (normalized) {
    const isExistingDefinedName = props.definedNames?.some(
      (entry) => entry.name.toLowerCase() === normalized.toLowerCase(),
    );
    if (props.createDefinedName && !isExistingDefinedName && isDefinedNameValid(normalized)) {
      props.createDefinedName(normalized);
    } else {
      props.navigate(normalized);
    }
  }
  isFocused.value = false;
  reset();
  input.value?.blur();
}

function toggleNamesMenu(): void {
  namesOpen.value = !namesOpen.value;
  if (namesOpen.value) {
    void nextTick(() => menuSurfaceRef.value?.focusFirstItem());
  }
}

function onEnter(_value: string | number, context: { e: KeyboardEvent }): void {
  const { e: event } = context;
  if (isComposing.value || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  event.stopPropagation();
  submit();
}

function onKeydown(_value: string | number, context: { e: KeyboardEvent }): void {
  const { e: event } = context;
  if (isComposing.value || event.isComposing || event.keyCode === 229) return;
  if (event.key === "Enter") {
    event.stopPropagation();
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    namesOpen.value = false;
    reset();
    input.value?.blur();
    props.cancelEdit();
  }
}

function selectDefinedName(name: string): void {
  namesOpen.value = false;
  props.navigate(name);
  reset();
  input.value?.blur();
}
</script>

<template>
  <form
    ref="rootRef"
    class="workbook-formula-bar__address"
    :class="{ 'has-dropdown': hasDefinedNames }"
    :aria-label="t('formulaBar.goToCell')"
    @submit.prevent="submit"
  >
    <label :for="addressInputId" class="workbook-formula-bar__field">
      <span class="ui-visually-hidden">{{ t("formulaBar.cellAddress") }}</span>
      <TInput
        ref="input"
        class="workbook-formula-bar__address-input"
        :value="displayedValue"
        align="center"
        type="text"
        autocomplete="off"
        :spell-check="false"
        v-native-control="{
          attributes: {
            id: addressInputId,
            name: 'cell-address',
            'aria-label': t('formulaBar.cellAddress'),
            'data-address-input': '',
          },
        }"
        @update:value="onUpdate"
        @focus="onFocus"
        @blur="onBlur"
        @enter="onEnter"
        @keydown="onKeydown"
        @compositionstart="isComposing = true"
        @compositionend="isComposing = false"
      />
    </label>
    <button
      v-if="hasDefinedNames"
      type="button"
      class="workbook-formula-bar__address-toggle"
      tabindex="-1"
      :aria-label="t('formulaBar.goToCell')"
      :aria-expanded="namesOpen"
      data-address-names-trigger
      @mousedown.prevent
      @click="toggleNamesMenu"
    >
      <ChevronDown :size="12" aria-hidden="true" />
    </button>
    <Teleport to="body">
      <MenuSurface
        v-if="namesOpen && definedNames?.length"
        ref="menuSurfaceRef"
        class="workbook-formula-bar__address-menu"
        :style="floatingStyles"
        :label="t('formulaBar.goToCell')"
      >
        <MenuItem
          v-for="entry in definedNames"
          :key="entry.name"
          :data-address-defined-name="entry.name"
          @select="selectDefinedName(entry.name)"
        >
          <span>{{ entry.name }}</span>
          <template v-if="entry.reference" #shortcut>{{ entry.reference }}</template>
        </MenuItem>
      </MenuSurface>
    </Teleport>
  </form>
</template>

<style scoped lang="scss">
.workbook-formula-bar__address {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
  height: 100%;
  margin: 0;
}

.workbook-formula-bar__field {
  display: block;
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  margin: 0;
}

.workbook-formula-bar__address-input {
  width: 100%;
}

.workbook-formula-bar__address-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 16px;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--sheetcraft-text-secondary);
  cursor: pointer;

  &:hover {
    color: var(--sheetcraft-text-primary);
  }
}

.workbook-formula-bar__address-menu {
  min-width: 160px;
}
</style>
