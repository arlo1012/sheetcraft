import type { init as echartsInit } from "echarts/core";

export type ChartInitFn = typeof echartsInit;
export type ChartMeasureTextFn = (text: string, font: string) => number;

export const chartRuntimeBridge: {
  init: ChartInitFn | undefined;
  measureText: ChartMeasureTextFn | undefined;
} = {
  init: undefined,
  measureText: undefined,
};

export function registerChartRuntimeInit(initFn: ChartInitFn): void {
  chartRuntimeBridge.init = initFn;
}

export function registerChartRuntimeMeasureText(measureTextFn: ChartMeasureTextFn): void {
  chartRuntimeBridge.measureText = measureTextFn;
}
