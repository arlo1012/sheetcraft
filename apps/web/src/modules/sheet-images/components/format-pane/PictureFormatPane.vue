<script setup lang="ts">
import type { PictureTextureId } from "../../../../shared/drawing-format/picture-texture";
import { computed, provide, ref, useId } from "vue";
import { Tabs as TTabs, TabPanel as TTabPanel } from "tdesign-vue-next/es/tabs";
import { provideNativePopupScope } from "../../../../shared/floating/useNativePopupOwnership";
import FormatPaneShell from "../../../../shared/format-pane/FormatPaneShell.vue";
import {
  type PictureFormatCapabilities,
  type PictureFormatField,
  type PictureFormatIntentHandler,
  type PictureFormatLengthUnit,
  type PictureFormatOptions,
  type PictureFormatSnapshot,
  type PictureFormatTab,
  type PictureFormatTranslate,
} from "../../picture-format-pane-model";
import type { PictureIntrinsicSizeStatus } from "../../usePictureIntrinsicSize";
import { usePictureFormatPane } from "./usePictureFormatPane";
import { pictureFormatCommonReasons } from "./picture-format-feedback";
import PictureFormatFillLine from "./PictureFormatFillLine.vue";
import PictureFormatEffects from "./PictureFormatEffects.vue";
import PictureFormatSizeProperties from "./PictureFormatSizeProperties.vue";
import PictureFormatPicture from "./PictureFormatPicture.vue";

const props = withDefaults(
  defineProps<{
    snapshot: PictureFormatSnapshot | null;
    capabilities: PictureFormatCapabilities;
    onIntent: PictureFormatIntentHandler;
    beforeInteraction?: () => boolean;
    t: PictureFormatTranslate;
    options?: PictureFormatOptions;
    loadPaintAsset?: (blob: Blob, texture?: PictureTextureId) => Promise<string | undefined>;
    initialTab?: PictureFormatTab;
    initialPaint?: "fill" | "line";
    initialUnit?: PictureFormatLengthUnit;
    intrinsicStatus?: PictureIntrinsicSizeStatus;
    retryIntrinsic?: () => void;
  }>(),
  { initialTab: "size-properties", initialUnit: "pt" },
);

const tab = ref<PictureFormatTab>(props.initialPaint ? "fill-line" : props.initialTab);

// Feedback follows the controls on the active page, including the actual
// detailed/legacy editor branch. Other pages must not suppress local reasons.
const pageFields: Record<PictureFormatTab, readonly PictureFormatField[]> = {
  "size-properties": [
    "sizeHeightPt",
    "sizeWidthPt",
    "rotationDeg",
    "scaleHeightPercent",
    "scaleWidthPercent",
    "lockAspectRatio",
    "relativeToOriginalSize",
    "anchor",
    "printObject",
    "locked",
    "altTitle",
    "altDescription",
  ],
  picture: [
    "sourceWidthPt",
    "sourceHeightPt",
    "sourceOffsetXPt",
    "sourceOffsetYPt",
    "cropWidthPt",
    "cropHeightPt",
    "cropLeftPt",
    "cropTopPt",
  ],
  "fill-line": [
    "fillMode",
    "fillColor",
    "fillTransparencyPercent",
    "fillGradientPreset",
    "lineMode",
    "lineColor",
    "lineTransparencyPercent",
    "lineWidthPt",
    "lineGradientPreset",
    "lineCompound",
    "lineDash",
    "lineCap",
    "lineJoin",
  ],
  effects: [
    "shadowPreset",
    "shadowColor",
    "shadowTransparencyPercent",
    "shadowSizePercent",
    "shadowBlurPt",
    "shadowDistancePt",
    "shadowAngleDeg",
    "reflectionPreset",
    "reflectionSizePercent",
    "reflectionTransparencyPercent",
    "reflectionBlurPt",
    "reflectionDistancePt",
    "glowPreset",
    "glowColor",
    "glowSizePt",
    "glowTransparencyPercent",
    "softEdgePreset",
    "softEdgeSizePt",
    "depthColor",
    "depthSizePt",
    "contourColor",
    "contourSizePt",
    "material",
    "lighting",
    "lightingAngleDeg",
    "rotation3dPreset",
    "rotation3dXDeg",
    "rotation3dYDeg",
    "rotation3dZDeg",
    "perspectiveDeg",
    "distanceFromGroundPt",
  ],
};

const commonReasons = computed<ReadonlySet<string>>(() => {
  const counts = new Map<string, number>();
  const detailed = props.capabilities.detailed;
  const capabilities =
    detailed && tab.value === "fill-line"
      ? [detailed.fill, detailed.line]
      : detailed && tab.value === "effects"
        ? [
            detailed.shadow,
            detailed.reflection,
            detailed.glow,
            detailed.softEdges,
            detailed.format3d,
            detailed.rotation3d,
          ]
        : pageFields[tab.value].map((field) => props.capabilities.fields[field]);
  if (tab.value === "size-properties") capabilities.push(props.capabilities.resets?.["reset-size"]);
  else if (tab.value === "picture")
    capabilities.push(
      props.capabilities.cropShape,
      props.capabilities.resets?.["reset-crop"],
      props.capabilities.resets?.["reset-picture"],
    );
  else if (tab.value === "effects" && !detailed)
    capabilities.push(
      props.capabilities.resets?.["reset-3d-format"],
      props.capabilities.resets?.["reset-3d-rotation"],
    );
  for (const capability of capabilities) {
    const reason = capability?.enabled === false ? capability.reason : undefined;
    if (reason) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, count]) => count > 1).map(([reason]) => reason));
});
provide(pictureFormatCommonReasons, commonReasons);

const emit = defineEmits<{ close: []; cancel: [] }>();
const controller = usePictureFormatPane(props);
const shellRef = ref<InstanceType<typeof FormatPaneShell>>();
const fillLineRef = ref<InstanceType<typeof PictureFormatFillLine> | null>(null);
const unit = ref<PictureFormatLengthUnit>(props.initialUnit);
const paneId = `picture-format-pane-${useId()}`;
const tabs = ["fill-line", "effects", "size-properties", "picture"] as const;

const popupScopeOwner = computed(() =>
  props.snapshot && controller.numericLease.value.ownerKey
    ? `${controller.numericLease.value.ownerKey}:${tab.value}`
    : undefined,
);
const popups = provideNativePopupScope({
  owner: () => popupScopeOwner.value,
});

const unitOptions = computed(() => [
  { value: "in" as const, label: props.t("unitIn") },
  { value: "cm" as const, label: props.t("unitCm") },
  { value: "pt" as const, label: props.t("unitPt") },
]);

function changeUnit(next: PictureFormatLengthUnit): void {
  if (controller.hasActiveNumericDraft.value) return;
  unit.value = next;
}

function close(): void {
  controller.cancel();
  emit("cancel");
  emit("close");
}

function changeTab(value: string | number): void {
  if (
    value === "fill-line" ||
    value === "effects" ||
    value === "size-properties" ||
    value === "picture"
  )
    tab.value = value;
}

defineExpose({
  cancel: controller.cancel,
  getHistoryElement: () => shellRef.value?.rootRef,
  hasActiveNumericDraft: () => controller.hasActiveNumericDraft.value,
  showEffects: () => {
    tab.value = "effects";
  },
  showPaint: (category: "fill" | "line") => {
    tab.value = "fill-line";
    fillLineRef.value?.showCategory(category);
  },
});
</script>

<template>
  <FormatPaneShell
    ref="shellRef"
    data-picture-format-pane
    class="picture-format-pane"
    :title="t('paneTitle')"
    :subtitle="snapshot?.name"
    heading-class="picture-format-pane__heading"
    :close-label="t('close')"
    :before-interaction="beforeInteraction"
    :has-units="!!snapshot"
    :show-units="
      !!snapshot &&
      (!controller.hasDetailedCapabilities.value || tab === 'size-properties' || tab === 'picture')
    "
    :unit="unit"
    :unit-label="t('units')"
    :unit-options="unitOptions"
    :unit-disabled="!snapshot || controller.hasActiveNumericDraft.value"
    unit-control-name="picture-format-units"
    :unit-popup-owner="
      snapshot && controller.numericLease.value.ownerKey
        ? `${controller.numericLease.value.ownerKey}:units`
        : undefined
    "
    :unit-popup-scope="popups"
    :unit-focus-owner="snapshot ? (controller.numericLease.value.ownerKey ?? undefined) : undefined"
    unit-popup-host-attr="picture"
    unit-select-attr="picture"
    @update:unit="changeUnit"
    @close="close"
  >
    <template #tabs="{ navigateTablist }">
      <div
        class="picture-format-pane__tabs"
        role="tablist"
        :aria-label="t('paneTitle')"
        @keydown="
          navigateTablist($event, tabs.indexOf(tab), tabs.length, (i) => {
            tab = tabs[i]!;
          })
        "
      >
        <TTabs :value="tab" class="sheetcraft-tabs--compact" @change="changeTab">
          <TTabPanel value="fill-line" :destroy-on-hide="false">
            <template #label>
              <button
                :id="`${paneId}-fill-line-tab`"
                type="button"
                role="tab"
                class="picture-format-pane__tab-label"
                :aria-controls="`${paneId}-fill-line-panel`"
                :aria-selected="tab === 'fill-line'"
                :tabindex="tab === 'fill-line' ? 0 : -1"
                :title="t('fillLineTab')"
              >
                {{ t("fillLineTab") }}
              </button>
            </template>
          </TTabPanel>
          <TTabPanel value="effects" :destroy-on-hide="false">
            <template #label>
              <button
                :id="`${paneId}-effects-tab`"
                type="button"
                role="tab"
                class="picture-format-pane__tab-label"
                :aria-controls="`${paneId}-effects-panel`"
                :aria-selected="tab === 'effects'"
                :tabindex="tab === 'effects' ? 0 : -1"
                :title="t('effectsTab')"
              >
                {{ t("effectsTab") }}
              </button>
            </template>
          </TTabPanel>
          <TTabPanel value="size-properties" :destroy-on-hide="false">
            <template #label>
              <button
                :id="`${paneId}-size-properties-tab`"
                type="button"
                role="tab"
                class="picture-format-pane__tab-label"
                :aria-controls="`${paneId}-size-properties-panel`"
                :aria-selected="tab === 'size-properties'"
                :tabindex="tab === 'size-properties' ? 0 : -1"
                :title="t('sizePropertiesTab')"
              >
                {{ t("sizePropertiesTab") }}
              </button>
            </template>
          </TTabPanel>
          <TTabPanel value="picture" :destroy-on-hide="false">
            <template #label>
              <button
                :id="`${paneId}-picture-tab`"
                type="button"
                role="tab"
                class="picture-format-pane__tab-label"
                :aria-controls="`${paneId}-picture-panel`"
                :aria-selected="tab === 'picture'"
                :tabindex="tab === 'picture' ? 0 : -1"
                :title="t('pictureTab')"
              >
                {{ t("pictureTab") }}
              </button>
            </template>
          </TTabPanel>
        </TTabs>
      </div>
    </template>
    <div v-if="snapshot && commonReasons.size" class="picture-format-pane__status" role="status">
      <p v-for="reason in commonReasons" :key="reason">{{ reason }}</p>
    </div>
    <p v-if="!snapshot" class="picture-format-pane__empty">{{ t("noSelection") }}</p>
    <template v-else>
      <div
        :id="`${paneId}-fill-line-panel`"
        v-show="tab === 'fill-line'"
        role="tabpanel"
        :aria-labelledby="`${paneId}-fill-line-tab`"
      >
        <PictureFormatFillLine
          ref="fillLineRef"
          :controller="controller"
          :unit="unit"
          :initial-paint="initialPaint"
        />
      </div>
      <div
        :id="`${paneId}-effects-panel`"
        v-show="tab === 'effects'"
        role="tabpanel"
        :aria-labelledby="`${paneId}-effects-tab`"
      >
        <PictureFormatEffects :controller="controller" :unit="unit" />
      </div>
      <div
        :id="`${paneId}-size-properties-panel`"
        v-show="tab === 'size-properties'"
        role="tabpanel"
        :aria-labelledby="`${paneId}-size-properties-tab`"
      >
        <PictureFormatSizeProperties
          :controller="controller"
          :unit="unit"
          :intrinsic-status="intrinsicStatus"
          :retry-intrinsic="retryIntrinsic"
        />
      </div>
      <div
        :id="`${paneId}-picture-panel`"
        v-show="tab === 'picture'"
        role="tabpanel"
        :aria-labelledby="`${paneId}-picture-tab`"
      >
        <PictureFormatPicture :controller="controller" :unit="unit" />
      </div>
    </template>
  </FormatPaneShell>
</template>

<style scoped lang="scss">
@use "../../../../shared/tabs/tab-label" as tabLabel;

.picture-format-pane {
  &__tabs {
    min-width: 0;
    margin: 0 12px;
  }

  &__tab-label {
    @include tabLabel.label;
  }

  &__status {
    color: var(--sheetcraft-text-secondary);
    padding: 4px 0 6px;

    p {
      margin: 0;
      line-height: 18px;
    }
  }

  &__empty {
    color: var(--sheetcraft-text-secondary);
    margin: 16px 0;
  }
}
</style>
