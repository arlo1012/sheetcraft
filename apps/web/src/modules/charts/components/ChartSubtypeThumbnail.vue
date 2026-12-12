<script setup lang="ts">
import type { ChartVariant, CommonChartType } from "../chart-design-intents";

defineProps<{ type: CommonChartType; variant: ChartVariant }>();
</script>

<template>
  <svg viewBox="0 0 80 48" aria-hidden="true">
    <path d="M8 5v35h66" fill="none" stroke="currentColor" opacity=".4" />
    <template v-if="type === 'line'">
      <template v-if="variant === 'standard'">
        <path
          d="M12 33l18-18 18 8 20-15M12 36l18-9 18 8 20-15"
          fill="none"
          stroke="#5470c6"
          stroke-width="3"
        />
      </template>
      <template v-else-if="variant === 'stacked'">
        <path d="M12 32l18-11 18 6 20-10" fill="none" stroke="#5470c6" stroke-width="3" />
        <path d="M12 22l18-11 18 7 20-12" fill="none" stroke="#91cc75" stroke-width="3" />
      </template>
      <template v-else-if="variant === 'percentStacked'">
        <path d="M12 25l18-7 18 9 20-9" fill="none" stroke="#5470c6" stroke-width="3" />
        <path d="M12 8h56" stroke="#91cc75" stroke-width="3" />
      </template>
      <template v-else-if="variant === 'standardMarkers'">
        <path d="M12 33l18-18 18 8 20-15" fill="none" stroke="#5470c6" stroke-width="3" />
        <g fill="#5470c6">
          <circle cx="12" cy="33" r="3" />
          <circle cx="30" cy="15" r="3" />
          <circle cx="48" cy="23" r="3" />
          <circle cx="68" cy="8" r="3" />
        </g>
      </template>
      <template v-else-if="variant === 'stackedMarkers'">
        <path d="M12 32l18-11 18 6 20-10" fill="none" stroke="#5470c6" stroke-width="3" />
        <path d="M12 22l18-11 18 7 20-12" fill="none" stroke="#91cc75" stroke-width="3" />
        <g fill="#5470c6">
          <circle cx="12" cy="32" r="3" />
          <circle cx="30" cy="21" r="3" />
          <circle cx="48" cy="27" r="3" />
          <circle cx="68" cy="17" r="3" />
        </g>
        <g fill="#91cc75">
          <circle cx="12" cy="22" r="3" />
          <circle cx="30" cy="11" r="3" />
          <circle cx="48" cy="18" r="3" />
          <circle cx="68" cy="6" r="3" />
        </g>
      </template>
      <template v-else-if="variant === 'percentStackedMarkers'">
        <path d="M12 25l18-7 18 9 20-9" fill="none" stroke="#5470c6" stroke-width="3" />
        <path d="M12 8h56" stroke="#91cc75" stroke-width="3" />
        <g fill="#5470c6">
          <circle cx="12" cy="25" r="3" />
          <circle cx="30" cy="18" r="3" />
          <circle cx="48" cy="27" r="3" />
          <circle cx="68" cy="18" r="3" />
        </g>
        <g fill="#91cc75">
          <circle cx="12" cy="8" r="3" />
          <circle cx="30" cy="8" r="3" />
          <circle cx="48" cy="8" r="3" />
          <circle cx="68" cy="8" r="3" />
        </g>
      </template>
    </template>
    <template v-else-if="type === 'area'">
      <template v-if="variant === 'standard'">
        <path d="M12 36l18-20 18 9 20-17v31H12Z" fill="#5470c6" />
        <path d="M12 37l18-8 18 6 20-14v18H12Z" fill="#91cc75" />
      </template>
      <template v-else-if="variant === 'stacked'">
        <path d="M12 39V22l18-11 18 7 20-12v33Z" fill="#91cc75" />
        <path d="M12 39v-7l18-11 18 6 20-10v22Z" fill="#5470c6" />
      </template>
      <template v-else-if="variant === 'percentStacked'">
        <path d="M12 8h56v31H12Z" fill="#91cc75" />
        <path d="M12 39V25l18-7 18 9 20-9v21Z" fill="#5470c6" />
      </template>
    </template>
    <template v-else-if="type === 'bar'">
      <template v-if="variant === 'standard'">
        <path d="M12 10h38v6H12zm0 9h24v6H12zm0 9h49v6H12Z" fill="#5470c6" />
        <path d="M12 16h23v3H12zm0 9h42v3H12zm0 9h31v3H12Z" fill="#91cc75" />
      </template>
      <template v-else-if="variant === 'stacked'">
        <path d="M12 9h28v7H12zm0 12h38v7H12zm0 12h20v7H12Z" fill="#5470c6" />
        <path d="M40 9h20v7H40zm10 12h18v7H50zm-18 12h19v7H32Z" fill="#91cc75" />
      </template>
      <template v-else-if="variant === 'percentStacked'">
        <path d="M12 9h56v7H12zm0 12h56v7H12zm0 12h56v7H12Z" fill="#91cc75" />
        <path d="M12 9h25v7H12zm0 12h38v7H12zm0 12h17v7H12Z" fill="#5470c6" />
      </template>
    </template>
    <template v-else-if="type === 'column'">
      <template v-if="variant === 'standard'">
        <path d="M15 20h7v19h-7zm20-9h7v28h-7zm20 7h7v21h-7Z" fill="#5470c6" />
        <path d="M23 28h7v11h-7zm20-8h7v19h-7zm20-3h7v22h-7Z" fill="#91cc75" />
      </template>
      <template v-else-if="variant === 'stacked'">
        <path d="M16 26h12v13H16zm22-7h12v20H38zm22 8h12v12H60Z" fill="#5470c6" />
        <path d="M16 16h12v10H16zm22-12h12v15H38zm22 10h12v17H60Z" fill="#91cc75" />
      </template>
      <template v-else-if="variant === 'percentStacked'">
        <path d="M16 7h12v32H16zm22 0h12v32H38zm22 0h12v32H60Z" fill="#91cc75" />
        <path d="M16 24h12v15H16zm22-10h12v25H38zm22 12h12v13H60Z" fill="#5470c6" />
      </template>
    </template>
  </svg>
</template>
