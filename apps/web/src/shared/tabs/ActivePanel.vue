<script setup lang="ts" generic="Name extends string">
defineProps<{ name: Name | undefined | null }>();
defineSlots<{ [Key in Name]: () => unknown }>();
</script>

<template>
  <slot v-if="name != null" :name="name" />
</template>
