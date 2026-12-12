<script setup lang="ts">
import { Bold, Italic, Strikethrough, Underline } from "lucide-vue-next";
import type { TextStyleToggleKey } from "./TextStyleToggleGroup.vue";

defineProps<{ styleKey: TextStyleToggleKey }>();
</script>

<template>
  <Bold v-if="styleKey === 'bold'" aria-hidden="true" />
  <Italic v-else-if="styleKey === 'italic'" aria-hidden="true" />
  <Underline v-else-if="styleKey === 'underline'" aria-hidden="true" />
  <Strikethrough v-else aria-hidden="true" />
</template>
