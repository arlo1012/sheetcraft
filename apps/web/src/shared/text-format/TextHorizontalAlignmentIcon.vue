<script setup lang="ts">
import TextAlignmentIcon from "./TextAlignmentIcon.vue";

defineProps<{ alignment: "left" | "center" | "right" | "justify" | "distributed" }>();
</script>

<template>
  <TextAlignmentIcon :alignment="alignment" />
</template>
