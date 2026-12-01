import { format, init, use, type EChartsType } from "echarts/core";
import { registerChartRuntimeInit, registerChartRuntimeMeasureText } from "./chart-runtime-bridge";
import {
  CustomChart,
  FunnelChart,
  GaugeChart,
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  RadarChart,
  TreemapChart,
  SankeyChart,
  ThemeRiverChart,
} from "echarts/charts";
import {
  TitleComponent,
  TooltipComponent,
  LegendComponent,
  GridComponent,
  RadarComponent,
  SingleAxisComponent,
  GraphicComponent,
} from "echarts/components";
import { SVGRenderer } from "echarts/renderers";
use([
  CustomChart,
  FunnelChart,
  GaugeChart,
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  RadarChart,
  TreemapChart,
  SankeyChart,
  ThemeRiverChart,
  TitleComponent,
  TooltipComponent,
  LegendComponent,
  GridComponent,
  RadarComponent,
  SingleAxisComponent,
  GraphicComponent,
  SVGRenderer,
]);
registerChartRuntimeInit(init);
registerChartRuntimeMeasureText((text, font) => format.getTextRect(text, font).width);
export { init, type EChartsType };
