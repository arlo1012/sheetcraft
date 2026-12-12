<script setup lang="ts">
import { computed } from "vue";
import FormatSection from "../../../../shared/format-pane/FormatSection.vue";
import PictureShadowEditor from "../../../../shared/drawing-format/PictureShadowEditor.vue";
import PictureReflectionEditor from "../../../../shared/drawing-format/PictureReflectionEditor.vue";
import PictureGlowEditor from "../../../../shared/drawing-format/PictureGlowEditor.vue";
import PictureSoftEdgesEditor from "../../../../shared/drawing-format/PictureSoftEdgesEditor.vue";
import PictureFormat3dEditor from "../../../../shared/drawing-format/PictureFormat3dEditor.vue";
import PictureRotation3dEditor from "../../../../shared/drawing-format/PictureRotation3dEditor.vue";
import ShapeFormatCheckbox from "./ShapeFormatCheckbox.vue";
import WordArtTransformGallery from "../WordArtTransformGallery.vue";
import { WORDART_TRANSFORM_GALLERY_LABELS } from "../../wordart-transform-presets";
import ShapeEffectSection from "./ShapeEffectSection.vue";
import type { ShapeFormatMode } from "../../shape-format-pane-model";
import type { ShapeFormatController } from "./useShapeFormatPane";
const props = withDefaults(
  defineProps<{
    controller: ShapeFormatController;
    target?: ShapeFormatMode;
    availableOnly?: boolean;
  }>(),
  { target: "shape" },
);
const textWarp = computed(() => props.controller.textWarpBinding());
const transformTitle = computed(
  () => WORDART_TRANSFORM_GALLERY_LABELS[props.controller.props.locale ?? "en-US"].gallery,
);
const transformScope = computed(() => {
  const scope = props.controller.props.snapshot?.textWarpScope;
  if (!scope || props.controller.props.snapshot?.drawing.kind !== "shapeGroup") return;
  return props.controller.s
    .value("transformGroupScope")
    .replace("{eligible}", String(scope.eligibleCount))
    .replace("{total}", String(scope.descendantCount));
});
const isConnector = computed(
  () =>
    props.controller.props.snapshot?.drawing.kind === "shape" &&
    !!props.controller.props.snapshot.drawing.shapeConnector,
);
</script>
<template>
  <div class="shape-format-effects">
    <ShapeEffectSection
      :controller="controller"
      :target="target"
      category="shadow"
      :available-only="availableOnly"
      initially-open
    >
      <template #editor="{ binding }"><PictureShadowEditor v-bind="binding" /></template>
    </ShapeEffectSection>
    <ShapeEffectSection
      :controller="controller"
      :target="target"
      category="reflection"
      :available-only="availableOnly"
    >
      <template #editor="{ binding }"><PictureReflectionEditor v-bind="binding" /></template>
    </ShapeEffectSection>
    <ShapeEffectSection
      :controller="controller"
      :target="target"
      category="glow"
      :available-only="availableOnly"
    >
      <template #editor="{ binding }"><PictureGlowEditor v-bind="binding" /></template>
    </ShapeEffectSection>
    <ShapeEffectSection
      :controller="controller"
      :target="target"
      category="softEdges"
      :available-only="availableOnly"
    >
      <template #editor="{ binding }"><PictureSoftEdgesEditor v-bind="binding" /></template>
      <template v-if="target === 'text'" #help>
        <p class="shape-format-effects__reason">
          {{ controller.s.value("textSoftEdgesHelp") }}
        </p>
      </template>
    </ShapeEffectSection>
    <template v-if="!isConnector">
      <ShapeEffectSection
        :controller="controller"
        :target="target"
        category="format3d"
        :available-only="availableOnly"
      >
        <template #editor="{ binding }"><PictureFormat3dEditor v-bind="binding" /></template>
      </ShapeEffectSection>
      <ShapeEffectSection
        :controller="controller"
        :target="target"
        category="rotation3d"
        :available-only="availableOnly"
      >
        <template #editor="{ binding }"><PictureRotation3dEditor v-bind="binding" /></template>
        <template v-if="target === 'text'" #help>
          <p class="shape-format-effects__reason">
            {{ controller.s.value("textCameraSharedHelp") }}
          </p>
          <p
            v-if="controller.props.snapshot?.independentTextCameraCount"
            class="shape-format-effects__reason"
            data-independent-text-camera
          >
            {{ controller.s.value("textCameraLegacyHelp") }} ({{
              controller.props.snapshot.independentTextCameraCount
            }})
          </p>
        </template>
        <template #footer>
          <ShapeFormatCheckbox :controller="controller" field="shapeKeepTextFlat" />
        </template>
      </ShapeEffectSection>
    </template>
    <FormatSection
      v-if="target === 'text' && (!availableOnly || controller.textWarpCapability().enabled)"
      :title="transformTitle"
      data-text-transform-section
    >
      <p v-if="transformScope" class="shape-format-effects__reason" data-text-transform-scope>
        {{ transformScope }}
      </p>
      <WordArtTransformGallery v-bind="textWarp" inline />
    </FormatSection>
  </div>
</template>
<style scoped lang="scss">
.shape-format-effects :deep(.shape-format-effects__reason) {
  margin: 0;
  color: var(--sheetcraft-text-secondary);
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
</style>
