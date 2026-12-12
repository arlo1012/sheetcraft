<script
  setup
  lang="ts"
  generic="Category extends Exclude<ShapeFormatStyleCategory, 'fill' | 'line'>"
>
import { computed } from "vue";
import FormatSection from "../../../../shared/format-pane/FormatSection.vue";
import type { ShapeFormatMode, ShapeFormatStyleCategory } from "../../shape-format-pane-model";
import ShapeFormatMixedEffect from "./ShapeFormatMixedEffect.vue";
import type { ShapeFormatController } from "./useShapeFormatPane";

const props = defineProps<{
  controller: ShapeFormatController;
  target: ShapeFormatMode;
  category: Category;
  availableOnly?: boolean;
  initiallyOpen?: boolean;
}>();
const capability = computed(() => props.controller.styleCapability(props.target, props.category));
const binding = computed(() => props.controller.styleBinding(props.target, props.category));

defineSlots<{
  editor(props: { binding: typeof binding.value }): unknown;
  help?(): unknown;
  footer?(): unknown;
}>();
</script>

<template>
  <FormatSection
    v-if="!availableOnly || capability.enabled"
    :title="controller.props.t(`${category}Section`)"
    :initially-open="initiallyOpen"
  >
    <ShapeFormatMixedEffect
      v-if="controller.isMixedStyle(target, category)"
      :controller="controller"
      :target="target"
      :category="category"
    />
    <slot v-else name="editor" :binding="binding" />
    <slot name="help" />
    <p v-if="capability.reason" class="shape-format-effects__reason">{{ capability.reason }}</p>
    <slot name="footer" />
  </FormatSection>
</template>
