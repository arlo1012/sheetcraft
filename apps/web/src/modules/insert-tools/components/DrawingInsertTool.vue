<script setup lang="ts" generic="Handler extends (...args: never[]) => unknown">
import { computed } from "vue";
import { useAppI18n } from "../../../shared/i18n";
import RibbonButton from "../../../shared/ribbon/RibbonButton.vue";

type DrawingKind = "shape" | "icon" | "textBox" | "wordArt" | "equation";

const props = defineProps<{
  kind: DrawingKind;
  handler?: Handler;
  disabled: boolean;
  ownerId?: string | number;
  insert: (kind: DrawingKind) => void;
}>();
defineSlots<{
  menu(props: { handler: Handler; disabled: boolean; ownerId?: string | number }): unknown;
  icon(): unknown;
}>();

const { t } = useAppI18n();
const label = computed(() => t(`drawing.${props.kind}`));
const tall = computed(() => props.kind === "shape" || props.kind === "textBox");
</script>

<template>
  <slot v-if="handler" name="menu" v-bind="{ handler, disabled, ownerId }" />
  <RibbonButton
    v-else
    :variant="tall ? 'tall' : 'compact'"
    :full-width="!tall"
    :label="label"
    :text="label"
    :disabled="disabled"
    :data-insert-tool="kind === 'textBox' ? 'text-box' : kind"
    @activate="insert(kind)"
  >
    <slot name="icon" />
  </RibbonButton>
</template>
