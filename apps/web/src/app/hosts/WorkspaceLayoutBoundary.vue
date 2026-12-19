<script setup lang="ts">
import { onErrorCaptured } from "vue";
const emit = defineEmits<{ failed: [] }>();
onErrorCaptured(() => {
  emit("failed");
  return false;
});
</script>
<template><slot /></template>
