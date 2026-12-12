<script setup lang="ts">
import {
  ChartColumn,
  ChartLine,
  ChartPie,
  CircleDot,
  ChartBar,
  ChartArea,
  ChartScatter,
  ChartCandlestick,
  Bubbles,
  ChartNetwork,
  LayoutGrid,
  Layers,
  Waves,
  Type,
} from "lucide-vue-next";
import type { ChartType } from "@sheetcraft/core/sheet-charts";

defineProps<{ type: ChartType }>();
</script>

<template>
  <ChartColumn v-if="type === 'column'" aria-hidden="true" />
  <ChartLine v-else-if="type === 'line'" aria-hidden="true" />
  <ChartPie v-else-if="type === 'pie'" aria-hidden="true" />
  <CircleDot v-else-if="type === 'doughnut'" aria-hidden="true" />
  <ChartBar v-else-if="type === 'bar'" aria-hidden="true" />
  <ChartArea v-else-if="type === 'area'" aria-hidden="true" />
  <ChartScatter v-else-if="type === 'scatter'" aria-hidden="true" />
  <Bubbles v-else-if="type === 'bubble'" aria-hidden="true" />
  <ChartCandlestick v-else-if="type === 'stock'" aria-hidden="true" />
  <ChartNetwork v-else-if="type === 'radar' || type === 'sankey'" aria-hidden="true" />
  <LayoutGrid v-else-if="type === 'treemap'" aria-hidden="true" />
  <Layers v-else-if="type === 'combo'" aria-hidden="true" />
  <Waves v-else-if="type === 'river'" aria-hidden="true" />
  <Type v-else-if="type === 'wordCloud'" aria-hidden="true" />
</template>
