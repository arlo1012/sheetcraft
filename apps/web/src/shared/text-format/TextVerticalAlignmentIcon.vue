<script setup lang="ts">
import TextAlignmentIcon from "./TextAlignmentIcon.vue";

defineProps<{ alignment: "top" | "middle" | "bottom" }>();
</script>

<template>
  <TextAlignmentIcon :alignment="alignment" />
</template>
