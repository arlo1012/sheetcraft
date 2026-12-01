<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from "vue";
import { RadioGroup as TRadioGroup, RadioButton as TRadioButton } from "tdesign-vue-next/es/radio";
import { Tabs as TTabs, TabPanel as TTabPanel } from "tdesign-vue-next/es/tabs";
import { PaintBucket, Ruler, Sparkles, Type } from "lucide-vue-next";
import type { PictureFormatLengthUnit } from "../../../../shared/drawing-format/drawing-format-types";
import type { ShapeFormatMode, ShapeFormatTab } from "../../shape-format-pane-model";
import { useShapeFormatPane, type ShapeFormatPaneInput } from "./useShapeFormatPane";
import { provideNativePopupScope } from "../../../../shared/floating/useNativePopupOwnership";
import FormatPaneShell from "../../../../shared/format-pane/FormatPaneShell.vue";
import { useShapeTextFieldDraft } from "../../shape-text-field-drafts";
import ShapeFormatFillLine from "./ShapeFormatFillLine.vue";
import ShapeFormatEffects from "./ShapeFormatEffects.vue";
import ShapeFormatSizeProperties from "./ShapeFormatSizeProperties.vue";
import type { ShapeFormatPresentation } from "../../useShapeFormatPresentation";
import ShapeFormatTextBox from "./ShapeFormatTextBox.vue";

const props = withDefaults(
  defineProps<
    ShapeFormatPaneInput & {
      presentationState?: ShapeFormatPresentation;
      initialMode?: ShapeFormatMode;
      initialTab?: ShapeFormatTab;
      initialUnit?: PictureFormatLengthUnit;
      beforeInteraction?: () => boolean;
      beforeTabChange?: (tab: ShapeFormatTab) => boolean;
    }
  >(),
  { initialMode: "shape", initialTab: "size-properties", initialUnit: "pt", locale: "en-US" },
);

const emit = defineEmits<{ close: []; cancel: [] }>();
const controller = useShapeFormatPane(props);
const mode = ref<ShapeFormatMode>(
  props.initialTab.startsWith("text-") ? "text" : props.initialMode,
);
const isConnector = computed(
  () => props.snapshot?.drawing.kind === "shape" && !!props.snapshot.drawing.shapeConnector,
);
watch(
  isConnector,
  (value) => {
    if (value) mode.value = "shape";
  },
  { immediate: true },
);

const shapeTab = ref<ShapeFormatTab>(
  props.initialTab.startsWith("text-") ? "size-properties" : props.initialTab,
);
const textTab = ref<ShapeFormatTab>(
  props.initialTab.startsWith("text-") ? props.initialTab : "text-box",
);
const tab = computed({
  get: () => (mode.value === "shape" ? shapeTab.value : textTab.value),
  set: (value) => {
    if (mode.value === "shape") shapeTab.value = value;
    else textTab.value = value;
  },
});

const popupScopeOwner = computed(() =>
  props.snapshot ? `${controller.ownerKey.value}:${mode.value}:${tab.value}` : undefined,
);
const popups = provideNativePopupScope({
  owner: () => popupScopeOwner.value,
});

useShapeTextFieldDraft({
  owner: () => (props.snapshot ? `shape-pane:${props.snapshot.owner.sessionId}` : undefined),
  flush: () => true,
  focus: () => {},
  containsTarget: popups.containsTarget,
});

const unit = ref<PictureFormatLengthUnit>(props.initialUnit);
const shellRef = ref<InstanceType<typeof FormatPaneShell>>();
const paneBody = computed(() => shellRef.value?.bodyRef);
let restoredPresentation: ShapeFormatPresentation | undefined;

watch(
  () => [props.presentationState, paneBody.value] as const,
  async ([state, body]) => {
    restoredPresentation = undefined;
    await nextTick();
    if (!body || body !== paneBody.value || state !== props.presentationState) return;
    body.scrollTop = state?.scrollTop ?? 0;
    restoredPresentation = state;
  },
  { immediate: true, flush: "post" },
);

function rememberScroll(): void {
  const state = props.presentationState;
  if (state && state === restoredPresentation && paneBody.value)
    state.scrollTop = paneBody.value.scrollTop;
}

const paneId = `shape-format-pane-${useId()}`;
const shapeFillRef = ref<InstanceType<typeof ShapeFormatFillLine>>();
const textFillRef = ref<InstanceType<typeof ShapeFormatFillLine>>();

const tabs = computed<readonly ShapeFormatTab[]>(() =>
  mode.value === "shape"
    ? ["fill-line", "effects", "size-properties"]
    : ["text-fill-line", "text-effects", "text-box"],
);

const showUnits = computed(
  () =>
    (mode.value === "shape" && tab.value === "size-properties") ||
    (mode.value === "text" && tab.value === "text-box"),
);

const unitOptions = computed(() => [
  { value: "pt" as const, label: props.t("unitPt") },
  { value: "in" as const, label: props.t("unitIn") },
  { value: "cm" as const, label: props.t("unitCm") },
]);

function changeUnit(next: PictureFormatLengthUnit): void {
  if (!controller.hasActiveNumericDraft.value && next !== unit.value) {
    controller.cancel();
    unit.value = next;
  }
}

function selectTab(value: ShapeFormatTab): boolean {
  try {
    if (props.beforeTabChange?.(value) === false) return false;
  } catch {
    return false;
  }
  mode.value = value.startsWith("text-") ? "text" : "shape";
  tab.value = value;
  return true;
}

function selectMode(value: unknown, context: { e: Event }): void {
  if (
    (value === "shape" || value === "text") &&
    !selectTab(value === "shape" ? shapeTab.value : textTab.value)
  )
    context.e.preventDefault();
}

function changeTab(value: unknown): void {
  if (typeof value === "string" && tabs.value.includes(value as ShapeFormatTab))
    selectTab(value as ShapeFormatTab);
}

function close(): void {
  controller.cancel();
  emit("cancel");
  emit("close");
}

defineExpose({
  cancel: controller.cancel,
  showPaint: (target: ShapeFormatMode, category: "fill" | "line") => {
    if (isConnector.value && target === "text") return;
    mode.value = target;
    tab.value = target === "shape" ? "fill-line" : "text-fill-line";
    (target === "shape" ? shapeFillRef.value : textFillRef.value)?.showCategory(category);
  },
});
</script>

<template>
  <FormatPaneShell
    ref="shellRef"
    data-shape-format-pane
    class="shape-format-pane"
    :title="controller.s.value(controller.isGroup.value ? 'groupPaneTitle' : 'paneTitle')"
    :subtitle="snapshot?.drawing.name"
    heading-class="shape-format-pane__heading"
    :close-label="controller.s.value(controller.isGroup.value ? 'closeGroupPane' : 'closePane')"
    :before-interaction="beforeInteraction"
    exempt-selectors=".format-pane-shell__header, .shape-format-pane__modes, .format-pane-shell__tabs, .format-pane-shell__units"
    :has-units="!!snapshot"
    :show-units="!!snapshot && showUnits"
    :unit="unit"
    :unit-label="t('units')"
    :unit-options="unitOptions"
    :unit-disabled="!snapshot || controller.hasActiveNumericDraft.value"
    unit-control-name="shape-format-units"
    :unit-popup-owner="snapshot ? `${controller.ownerKey.value}:units` : undefined"
    :unit-popup-scope="popups"
    :unit-focus-owner="snapshot ? controller.ownerKey.value : undefined"
    unit-popup-host-attr="shape"
    unit-select-attr="shape"
    @update:unit="changeUnit"
    @body-scroll="rememberScroll"
    @close="close"
  >
    <template #navigation>
      <div class="shape-format-pane__modes">
        <TRadioGroup
          class="sheetcraft-radio-group--stretched"
          :value="mode"
          variant="default-filled"
          :aria-label="controller.s.value('paneTitle')"
          @change="selectMode"
        >
          <TRadioButton value="shape">{{ controller.s.value("shapeOptions") }}</TRadioButton>
          <TRadioButton v-if="!isConnector" value="text">{{
            controller.s.value("textOptions")
          }}</TRadioButton>
        </TRadioGroup>
      </div>
    </template>
    <template #tabs="{ navigateTablist }">
      <div
        class="shape-format-pane__tabs"
        role="tablist"
        :aria-label="
          mode === 'shape' ? controller.s.value('shapeOptions') : controller.s.value('textOptions')
        "
        @keydown="
          navigateTablist($event, tabs.indexOf(tab), tabs.length, (i) => selectTab(tabs[i]!))
        "
      >
        <TTabs class="sheetcraft-tabs--compact" :value="tab" @change="changeTab">
          <TTabPanel :value="tabs[0]" :destroy-on-hide="false">
            <template #label>
              <button
                :id="`${paneId}-${tabs[0]}-tab`"
                type="button"
                class="shape-format-pane__tab-label"
                role="tab"
                :aria-selected="tab === tabs[0]"
                :aria-controls="`${paneId}-${tabs[0]}-panel`"
                :tabindex="tab === tabs[0] ? 0 : -1"
              >
                <PaintBucket class="sheetcraft-action-icon" aria-hidden="true" />
                {{ mode === "shape" ? t("fillLineTab") : controller.s.value("textFillOutline") }}
              </button>
            </template>
          </TTabPanel>
          <TTabPanel :value="tabs[1]" :destroy-on-hide="false">
            <template #label>
              <button
                :id="`${paneId}-${tabs[1]}-tab`"
                type="button"
                class="shape-format-pane__tab-label"
                role="tab"
                :aria-selected="tab === tabs[1]"
                :aria-controls="`${paneId}-${tabs[1]}-panel`"
                :tabindex="tab === tabs[1] ? 0 : -1"
              >
                <Sparkles class="sheetcraft-action-icon" aria-hidden="true" />
                {{ t("effectsTab") }}
              </button>
            </template>
          </TTabPanel>
          <TTabPanel :value="tabs[2]" :destroy-on-hide="false">
            <template #label>
              <button
                :id="`${paneId}-${tabs[2]}-tab`"
                type="button"
                class="shape-format-pane__tab-label"
                role="tab"
                :aria-selected="tab === tabs[2]"
                :aria-controls="`${paneId}-${tabs[2]}-panel`"
                :tabindex="tab === tabs[2] ? 0 : -1"
              >
                <Ruler v-if="mode === 'shape'" class="sheetcraft-action-icon" aria-hidden="true" />
                <Type v-else class="sheetcraft-action-icon" aria-hidden="true" />
                {{ mode === "shape" ? t("sizePropertiesTab") : controller.s.value("textBox") }}
              </button>
            </template>
          </TTabPanel>
        </TTabs>
      </div>
    </template>
    <p v-if="!snapshot" class="shape-format-pane__hint">
      {{ controller.s.value("missingSelection") }}
    </p>
    <template v-else>
      <div
        v-if="controller.isGroup.value"
        class="shape-format-pane__scope"
        data-shape-format-group-scope
      >
        <strong>{{ controller.s.value("groupScope") }}</strong>
        <p>
          {{
            controller.s.value(
              tab === "size-properties"
                ? "groupSizeScopeHelp"
                : mode === "text"
                  ? "groupTextScopeHelp"
                  : "groupShapeScopeHelp",
            )
          }}
        </p>
        <p v-if="snapshot.scopeDescription">{{ snapshot.scopeDescription }}</p>
      </div>
      <p
        v-if="!controller.isGroup.value && snapshot.scopeDescription"
        class="shape-format-pane__hint"
      >
        {{ snapshot.scopeDescription }}
      </p>
      <p v-if="controller.error.value" class="shape-format-pane__error" role="alert">
        {{ controller.error.value }}
      </p>
      <div
        :id="`${paneId}-fill-line-panel`"
        v-show="tab === 'fill-line' && mode === 'shape'"
        role="tabpanel"
        :aria-labelledby="`${paneId}-fill-line-tab`"
      >
        <ShapeFormatFillLine ref="shapeFillRef" :controller="controller" />
      </div>
      <div
        :id="`${paneId}-effects-panel`"
        v-show="tab === 'effects' && mode === 'shape'"
        role="tabpanel"
        :aria-labelledby="`${paneId}-effects-tab`"
      >
        <ShapeFormatEffects :controller="controller" />
      </div>
      <div
        :id="`${paneId}-size-properties-panel`"
        v-show="tab === 'size-properties' && mode === 'shape'"
        role="tabpanel"
        :aria-labelledby="`${paneId}-size-properties-tab`"
      >
        <ShapeFormatSizeProperties :controller="controller" :unit="unit" />
      </div>
      <div
        v-if="!isConnector"
        :id="`${paneId}-text-fill-line-panel`"
        v-show="tab === 'text-fill-line' && mode === 'text'"
        role="tabpanel"
        :aria-labelledby="`${paneId}-text-fill-line-tab`"
      >
        <ShapeFormatFillLine ref="textFillRef" :controller="controller" target="text" />
      </div>
      <div
        v-if="!isConnector"
        :id="`${paneId}-text-effects-panel`"
        v-show="tab === 'text-effects' && mode === 'text'"
        role="tabpanel"
        :aria-labelledby="`${paneId}-text-effects-tab`"
      >
        <ShapeFormatEffects :controller="controller" target="text" />
      </div>
      <div
        v-if="!isConnector"
        :id="`${paneId}-text-box-panel`"
        v-show="tab === 'text-box' && mode === 'text'"
        role="tabpanel"
        :aria-labelledby="`${paneId}-text-box-tab`"
      >
        <ShapeFormatTextBox
          :controller="controller"
          :unit="unit"
          :presentation-state="presentationState"
        />
      </div>
    </template>
  </FormatPaneShell>
</template>

<style scoped lang="scss">
@use "../../../../shared/tabs/tab-label";

.shape-format-pane {
  &__modes {
    padding: 0 12px 6px;
  }

  &__tabs {
    margin: 0 12px;
  }

  &__tab-label {
    @include tab-label.label($with-icon: true);
  }

  &__hint,
  &__error {
    color: var(--sheetcraft-text-secondary);
    margin: 8px 0;
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);
    overflow-wrap: anywhere;
  }

  &__scope {
    margin: 8px 0;
    padding: 8px 10px;
    border-radius: var(--sheetcraft-radius-floating-item);
    background: var(--sheetcraft-surface-dialog-card);
    color: var(--sheetcraft-text-secondary);
    font-size: var(--sheetcraft-font-size-body-small);
    line-height: var(--sheetcraft-line-height-body-small);

    strong {
      color: var(--sheetcraft-text-primary);
      font-weight: var(--sheetcraft-font-weight-medium);
    }

    p {
      margin: 3px 0 0;
    }
  }

  &__error {
    color: var(--sheetcraft-status-error);
  }
}
</style>
