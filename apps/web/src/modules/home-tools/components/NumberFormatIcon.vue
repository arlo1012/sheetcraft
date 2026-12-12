<script setup lang="ts">
import {
  CaseSensitive,
  Hash,
  Coins,
  Calculator,
  CalendarDays,
  CalendarRange,
  Clock,
  Percent,
  Divide,
  Superscript,
  Type,
} from "lucide-vue-next";
import type { NumberFormatPresetChoice } from "../number-format-presets";
defineProps<{ choice: NumberFormatPresetChoice }>();
</script>

<template>
  <CaseSensitive v-if="choice === 'general'" />
  <Hash v-else-if="choice === 'number'" />
  <Coins v-else-if="choice === 'currency'" />
  <Calculator v-else-if="choice === 'accounting'" />
  <CalendarDays v-else-if="choice === 'shortDate'" />
  <CalendarRange v-else-if="choice === 'longDate'" />
  <Clock v-else-if="choice === 'time'" />
  <Percent v-else-if="choice === 'percent'" />
  <Divide v-else-if="choice === 'fraction'" />
  <Superscript v-else-if="choice === 'scientific'" />
  <Type v-else />
</template>
