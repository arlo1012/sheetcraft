<script setup lang="ts" generic="T extends { dialogId: string | number }">
defineProps<{ session: T | undefined | null }>();
defineSlots<{ default(props: { session: T; key: T["dialogId"] }): unknown }>();
</script>

<template>
  <slot v-if="session" :key="session.dialogId" :session="session" />
</template>
