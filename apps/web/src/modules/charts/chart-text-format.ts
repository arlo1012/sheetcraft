import { chartRuntimeBridge } from "./chart-runtime-bridge";

let cachedContext: CanvasRenderingContext2D | null | undefined;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (cachedContext !== undefined) return cachedContext;
  if (typeof document === "undefined") {
    cachedContext = null;
    return null;
  }
  try {
    cachedContext = document.createElement("canvas").getContext("2d");
  } catch {
    cachedContext = null;
  }
  return cachedContext;
}

function estimateFontSize(font: string): number {
  const match = font.match(/(\d+(?:\.\d+)?)px/);
  if (!match) return 12;
  const parsed = Number.parseFloat(match[1]!);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 12;
}

export function measureChartTextWidth(text: string, font: string): number {
  if (chartRuntimeBridge.measureText) {
    return chartRuntimeBridge.measureText(text, font);
  }
  const lines = String(text ?? "").split("\n");
  const context = getMeasureContext();
  if (context) {
    context.font = font;
    let maxWidth = 0;
    for (const line of lines) {
      const width = context.measureText(line).width;
      if (width > maxWidth) maxWidth = width;
    }
    return maxWidth;
  }
  const fontSize = estimateFontSize(font);
  let maxLength = 0;
  for (const line of lines) {
    if (line.length > maxLength) maxLength = line.length;
  }
  return maxLength * fontSize * 0.6;
}

export function formatChartCommas(value: string | number): string {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "-";
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || !Number.isFinite(Number(trimmed))) return value;
  } else {
    return "-";
  }
  const parts = String(value).split(".");
  return `${parts[0]!.replace(/(\d{1,3})(?=(?:\d{3})+(?!\d))/g, "$1,")}${
    parts.length > 1 ? `.${parts[1]}` : ""
  }`;
}
