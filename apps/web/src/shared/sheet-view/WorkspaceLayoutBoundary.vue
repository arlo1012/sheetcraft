<script setup lang="ts">
import { onErrorCaptured } from "vue";
// Only an optional layout control may handle a failure here. Its host chooses the fallback.
const emit = defineEmits<{ failed: [] }>();
onErrorCaptured(() => {
  emit("failed");
  return false;
});
</script>
<template><slot /></template>
