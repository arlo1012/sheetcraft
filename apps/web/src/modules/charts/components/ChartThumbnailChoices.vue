<script setup lang="ts" generic="Variant extends string">
import { computed } from "vue";
import { useAppI18n } from "../../../shared/i18n";

const props = defineProps<{
  variants: readonly Variant[];
  selected: Variant;
  disabled: boolean;
  itemDataAttribute: `data-${string}`;
  variantLabel: (variant: Variant) => string;
}>();
const emit = defineEmits<{ select: [variant: Variant] }>();
defineSlots<{ thumbnail(props: { variant: Variant }): unknown }>();
const { t } = useAppI18n();
const choices = computed(() =>
  props.variants.map((variant) => ({ variant, label: props.variantLabel(variant) })),
);

function select(variant: Variant): void {
  if (!props.disabled) emit("select", variant);
}
</script>

<template>
  <div class="scatter-variants" role="group" :aria-label="t('chart.subtypes')">
    <button
      v-for="{ variant, label } in choices"
      :key="variant"
      type="button"
      :disabled="disabled"
      :aria-pressed="selected === variant"
      :[itemDataAttribute]="variant"
      :aria-label="label"
      :title="label"
      @click="select(variant)"
    >
      <slot name="thumbnail" :variant="variant" />
    </button>
  </div>
</template>

<style scoped lang="scss">
.scatter-variants {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;

  button {
    width: 56px;
    padding: 3px;
    background: transparent;
    border: 1px solid var(--sheetcraft-border-subtle);
    border-radius: var(--sheetcraft-radius-default);
    cursor: pointer;

    &[aria-pressed="true"] {
      background: var(--sheetcraft-action-primary-subtle);
      border-color: var(--sheetcraft-action-primary);
    }
  }

  :deep(svg) {
    display: block;
    width: 100%;
  }
}
</style>
