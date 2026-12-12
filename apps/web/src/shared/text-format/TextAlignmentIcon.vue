<script setup lang="ts">
import type { TextAlignmentIconKind } from "./TextAlignmentToggleGroup.vue";

defineProps<{ alignment: TextAlignmentIconKind }>();

const paths: Record<TextAlignmentIconKind, string> = {
  left: "M3 3h18M3 9h12M3 15h18M3 21h12",
  center: "M3 3h18M6 9h12M3 15h18M6 21h12",
  right: "M3 3h18M9 9h12M3 15h18M9 21h12",
  justify: "M3 3h18M3 9h18M3 15h18M3 21h9",
  distributed: "M3 3h18M3 9h18M3 15h18M3 21h18",
  top: "M3 3h18M3 8h18M3 13h18",
  middle: "M3 7h18M3 12h18M3 17h18",
  bottom: "M3 11h18M3 16h18M3 21h18",
};
</script>

<template>
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-linecap="round"
    style="stroke-width: var(--sheetcraft-icon-stroke-width)"
    aria-hidden="true"
    focusable="false"
  >
    <path :d="paths[alignment]" />
  </svg>
</template>
