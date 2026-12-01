export type RgbaColor = readonly [r: number, g: number, b: number, a: number];

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function clampAlpha(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function parseCssColor(input: string): RgbaColor | undefined {
  const value = input.trim();
  if (value.startsWith("#")) {
    const hex = value.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(hex[0]! + hex[0]!, 16);
      const g = Number.parseInt(hex[1]! + hex[1]!, 16);
      const b = Number.parseInt(hex[2]! + hex[2]!, 16);
      const a = hex.length === 4 ? Number.parseInt(hex[3]! + hex[3]!, 16) / 255 : 1;
      return [r, g, b, a].some(Number.isNaN) ? undefined : [r, g, b, a];
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
      return [r, g, b, a].some(Number.isNaN) ? undefined : [r, g, b, a];
    }
    return undefined;
  }
  const match = /^rgba?\(\s*([^)]+)\s*\)$/i.exec(value);
  if (!match) return undefined;
  const parts = match[1]!.split(/\s*,\s*/);
  if (parts.length !== 3 && parts.length !== 4) return undefined;
  const r = Number.parseFloat(parts[0]!);
  const g = Number.parseFloat(parts[1]!);
  const b = Number.parseFloat(parts[2]!);
  const a = parts.length === 4 ? Number.parseFloat(parts[3]!) : 1;
  if ([r, g, b, a].some(Number.isNaN)) return undefined;
  return [clampByte(r), clampByte(g), clampByte(b), clampAlpha(a)];
}

export function formatCssColor(rgba: RgbaColor): string {
  const r = clampByte(rgba[0]);
  const g = clampByte(rgba[1]);
  const b = clampByte(rgba[2]);
  const a = clampAlpha(rgba[3]);
  if (a >= 1) {
    return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
  }
  return `rgba(${r},${g},${b},${Number(a.toFixed(4))})`;
}

export function lerpCssColor(ratio: number, colors: readonly [string, string]): string | undefined {
  const left = parseCssColor(colors[0]);
  const right = parseCssColor(colors[1]);
  if (!left || !right) return undefined;
  const t = Math.max(0, Math.min(1, ratio));
  return formatCssColor([
    left[0] + (right[0] - left[0]) * t,
    left[1] + (right[1] - left[1]) * t,
    left[2] + (right[2] - left[2]) * t,
    left[3] + (right[3] - left[3]) * t,
  ]);
}
