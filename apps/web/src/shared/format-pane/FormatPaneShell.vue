<script setup lang="ts">
import { computed, nextTick, ref, useId, type ComponentPublicInstance } from "vue";
import { Button as TButton } from "tdesign-vue-next/es/button";
import { Select as TSelect } from "tdesign-vue-next/es/select";
import { X } from "lucide-vue-next";
import {
  useNativePopupOwnership,
  type NativePopupScope,
} from "../floating/useNativePopupOwnership";
import { vNativeControl } from "../tdesign/native-control";
import FormatField from "./FormatField.vue";

export type FormatPaneLengthUnit = "in" | "cm" | "pt";

export interface FormatPaneUnitOption {
  value: FormatPaneLengthUnit;
  label: string;
}

const props = withDefaults(
  defineProps<{
    title: string;
    subtitle?: string;
    closeLabel: string;
    beforeInteraction?: () => boolean;
    closeOnEscape?: boolean;
    hasUnits?: boolean;
    showUnits?: boolean;
    unit?: FormatPaneLengthUnit;
    unitLabel?: string;
    unitOptions?: readonly FormatPaneUnitOption[];
    unitDisabled?: boolean;
    unitControlName?: string;
    unitPopupOwner?: string;
    unitPopupScope?: NativePopupScope;
    unitFocusOwner?: string;
    unitPopupHostAttr?: string;
    unitSelectAttr?: string;
    exemptSelectors?: string;
    headingClass?: string;
  }>(),
  {
    closeOnEscape: true,
    hasUnits: false,
    showUnits: false,
    unit: "pt",
    unitDisabled: false,
    unitControlName: "format-pane-units",
    exemptSelectors:
      ".format-pane-shell__header, .format-pane-shell__tabs, .format-pane-shell__units",
  },
);

const emit = defineEmits<{
  close: [];
  "update:unit": [unit: FormatPaneLengthUnit];
  bodyScroll: [event: Event];
}>();

const rootRef = ref<HTMLElement>();
const bodyRef = ref<HTMLElement>();
const shellId = `format-pane-${useId()}`;
const unitsInputId = `${shellId}-units`;

const unitsPopup = useNativePopupOwnership({
  owner: () => (props.hasUnits ? props.unitPopupOwner : undefined),
  disabled: () => !props.hasUnits || props.unitDisabled,
  root: () => rootRef.value,
  scope: props.unitPopupScope,
  focus: {
    owner: () => props.unitFocusOwner,
    input: () => rootRef.value?.querySelector<HTMLInputElement>(`input[id="${unitsInputId}"]`),
  },
});

function setUnitsPopupHost(element: Element | ComponentPublicInstance | null): void {
  unitsPopup.host.value = element instanceof HTMLElement ? element : undefined;
}

const unitsNativeControl = computed(() => ({
  attributes: {
    id: unitsInputId,
    name: props.unitControlName,
    role: "combobox",
    "aria-label": props.unitLabel ?? "",
    "aria-expanded": String(unitsPopup.visible.value),
    "data-format-pane-history-control": "readonly-combobox",
  },
}));

const unitChangeAction = computed(() => {
  const capturedOwner = props.unitPopupOwner;
  const capturedFocusOwner = props.unitFocusOwner;
  return (value: unknown) => {
    if (
      !props.hasUnits ||
      props.unitDisabled ||
      capturedOwner !== props.unitPopupOwner ||
      capturedFocusOwner !== props.unitFocusOwner ||
      (value !== "in" && value !== "cm" && value !== "pt")
    ) {
      return;
    }
    unitsPopup.acceptChoice(() => {
      emit("update:unit", value);
      return true;
    });
  };
});

let blockedInteraction = false;

function handleBeforeInteraction(event: Event): void {
  if (!props.beforeInteraction) return;
  if (!(event.target instanceof Element)) return;
  if (event.target.closest(props.exemptSelectors)) return;
  if (
    !event.target.closest(
      "input, textarea, button, [role=combobox], [role=checkbox], [role=switch]",
    )
  ) {
    return;
  }
  let accepted = false;
  try {
    accepted = props.beforeInteraction() !== false;
  } catch {
    /* Host gate retains its unresolved edit. */
  }
  blockedInteraction = !accepted;
  if (!accepted) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "focusin" && event.target instanceof HTMLElement) event.target.blur();
  }
}

function handleClickCapture(event: MouseEvent): void {
  if (!blockedInteraction) return;
  blockedInteraction = false;
  event.preventDefault();
  event.stopImmediatePropagation();
}

function handleKeydown(event: KeyboardEvent): void {
  if (props.closeOnEscape && event.key === "Escape" && !event.defaultPrevented) {
    event.preventDefault();
    emit("close");
  }
}

/**
 * Shared roving keyboard navigation for format-pane tablists.
 * Consumers call this from their `@keydown` handler on `[role="tablist"]`.
 */
async function navigateTablist(
  event: KeyboardEvent,
  currentIndex: number,
  count: number,
  activate: (index: number) => boolean | void,
): Promise<void> {
  if (
    event.isComposing ||
    event.keyCode === 229 ||
    count <= 0 ||
    !(event.target instanceof Element) ||
    !event.target.closest('[role="tab"]')
  ) {
    return;
  }
  const tablist = event.currentTarget;
  if (!(tablist instanceof HTMLElement)) return;
  let next: number | undefined;
  if (event.key === "ArrowRight") next = (currentIndex + 1) % count;
  else if (event.key === "ArrowLeft") next = (currentIndex + count - 1) % count;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = count - 1;
  if (next === undefined) return;
  event.preventDefault();
  if (activate(next) === false) return;
  await nextTick();
  tablist.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
}

defineExpose({
  rootRef,
  bodyRef,
  navigateTablist,
});
</script>

<template>
  <aside
    ref="rootRef"
    class="format-pane-shell"
    :aria-label="title"
    @keydown="handleKeydown"
    @pointerdown.capture="handleBeforeInteraction"
    @focusin.capture="handleBeforeInteraction"
    @click.capture="handleClickCapture"
  >
    <header class="format-pane-shell__header">
      <slot name="icon" />
      <div class="format-pane-shell__heading" :class="headingClass">
        <strong>{{ title }}</strong>
        <span v-if="subtitle" :title="subtitle">{{ subtitle }}</span>
      </div>
      <TButton
        variant="text"
        shape="square"
        size="small"
        :aria-label="closeLabel"
        @click="emit('close')"
      >
        <template #icon><X class="sheetcraft-action-icon" aria-hidden="true" /></template>
      </TButton>
    </header>
    <slot name="navigation" />
    <div v-if="$slots.tabs" class="format-pane-shell__tabs">
      <slot name="tabs" :navigate-tablist="navigateTablist" />
    </div>
    <Teleport v-if="hasUnits" to="body">
      <div
        :ref="setUnitsPopupHost"
        :data-picture-format-units-popup="unitPopupHostAttr === 'picture' ? '' : undefined"
        :data-shape-format-units-popup="unitPopupHostAttr === 'shape' ? '' : undefined"
      />
    </Teleport>
    <div ref="bodyRef" class="format-pane-shell__body" @scroll="emit('bodyScroll', $event)">
      <div v-if="hasUnits" v-show="showUnits" class="format-pane-shell__units">
        <FormatField :label="unitLabel ?? ''">
          <TSelect
            v-native-control="unitsNativeControl"
            :popup-visible="unitsPopup.visible.value"
            :popup-props="unitsPopup.popupProps"
            @popup-visible-change="unitsPopup.onVisibleChange.value"
            :model-value="unit"
            :options="(unitOptions ?? []) as { value: string; label: string }[]"
            :disabled="unitDisabled"
            :aria-label="unitLabel ?? ''"
            size="small"
            :data-picture-format-units="unitSelectAttr === 'picture' ? '' : undefined"
            :data-shape-format-units="unitSelectAttr === 'shape' ? '' : undefined"
            :onChange="unitChangeAction"
          />
        </FormatField>
      </div>
      <slot />
    </div>
  </aside>
</template>

<style scoped lang="scss">
@use "./side-pane" as sidePane;

.format-pane-shell {
  @include sidePane.shell;
  @include sidePane.mobile-width;

  &__header {
    @include sidePane.header;
  }

  &__heading {
    @include sidePane.heading;
  }

  &__tabs {
    min-width: 0;
  }

  &__units {
    @include sidePane.units-bar;
  }

  &__body {
    @include sidePane.body;
  }
}
</style>
