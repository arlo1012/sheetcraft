import { attribute } from "./xml-text.js";

const DEFAULT_THEME = [
  "FFFFFF",
  "000000",
  "EEECE1",
  "1F497D",
  "4F81BD",
  "C0504D",
  "9BBB59",
  "8064A2",
  "4BACC6",
  "F79646",
  "0000FF",
  "800080",
] as const;

const THEME_SLOTS = [
  "lt1",
  "dk1",
  "lt2",
  "dk2",
  "accent1",
  "accent2",
  "accent3",
  "accent4",
  "accent5",
  "accent6",
  "hlink",
  "folHlink",
] as const;

const INDEXED_COLORS = [
  "000000",
  "FFFFFF",
  "FF0000",
  "00FF00",
  "0000FF",
  "FFFF00",
  "FF00FF",
  "00FFFF",
  "000000",
  "FFFFFF",
  "FF0000",
  "00FF00",
  "0000FF",
  "FFFF00",
  "FF00FF",
  "00FFFF",
  "800000",
  "008000",
  "000080",
  "808000",
  "800080",
  "008080",
  "C0C0C0",
  "808080",
  "9999FF",
  "993366",
  "FFFFCC",
  "CCFFFF",
  "660066",
  "FF8080",
  "0066CC",
  "CCCCFF",
  "000080",
  "FF00FF",
  "FFFF00",
  "00FFFF",
  "800080",
  "800000",
  "008080",
  "0000FF",
  "00CCFF",
  "CCFFFF",
  "CCFFCC",
  "FFFF99",
  "99CCFF",
  "FF99CC",
  "CC99FF",
  "FFCC99",
  "3366FF",
  "33CCCC",
  "99CC00",
  "FFCC00",
  "FF9900",
  "FF6600",
  "666699",
  "969696",
  "003366",
  "339966",
  "003300",
  "333300",
  "993300",
  "993366",
  "333399",
  "333333",
] as const;

export type XlsxColorPalette = Readonly<{
  theme: readonly (string | undefined)[];
  indexed: readonly (string | undefined)[];
}>;

const DEFAULT_COLOR_PALETTE: XlsxColorPalette = {
  theme: DEFAULT_THEME,
  indexed: INDEXED_COLORS,
};

function themeColors(themeXml: string | undefined): readonly (string | undefined)[] {
  if (!themeXml) return DEFAULT_THEME;
  const schemeMatch =
    /<(?:[a-z_][\w.-]*:)?clrScheme\b[^>]*(?:\/>|>([\s\S]*?)<\/(?:[a-z_][\w.-]*:)?clrScheme>)/i.exec(
      themeXml,
    );
  if (!schemeMatch) return DEFAULT_THEME;
  const scheme = schemeMatch[1] ?? "";
  return THEME_SLOTS.map((name) => {
    const body = new RegExp(
      `<(?:[a-z_][\\w.-]*:)?${name}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-z_][\\w.-]*:)?${name}>`,
      "i",
    ).exec(scheme)?.[1];
    if (!body) return undefined;
    const srgb = /<(?:[a-z_][\w.-]*:)?srgbClr\b([^>]*)/i.exec(body)?.[1];
    const sys = /<(?:[a-z_][\w.-]*:)?sysClr\b([^>]*)/i.exec(body)?.[1];
    const hex = srgb ? attribute(srgb, "val") : sys ? attribute(sys, "lastClr") : undefined;
    return hex && /^[0-9a-f]{6}$/i.test(hex) ? hex.toUpperCase() : undefined;
  });
}

function indexedColors(stylesXml: string | undefined): readonly (string | undefined)[] {
  if (!stylesXml) return INDEXED_COLORS;
  const container =
    /<(?:[a-z_][\w.-]*:)?colors\b[^>]*>[\s\S]*?<(?:[a-z_][\w.-]*:)?indexedColors\b[^>]*>([\s\S]*?)<\/(?:[a-z_][\w.-]*:)?indexedColors>[\s\S]*?<\/(?:[a-z_][\w.-]*:)?colors>/i.exec(
      stylesXml,
    )?.[1];
  if (!container) return INDEXED_COLORS;
  const colors = [...container.matchAll(/<(?:[a-z_][\w.-]*:)?rgbColor\b([^>]*)\/?\s*>/gi)].map(
    (match) => {
      const value = attribute(match[1] ?? "", "rgb");
      return value && /^(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)
        ? value.slice(-6).toUpperCase()
        : undefined;
    },
  );
  return colors.length ? colors : INDEXED_COLORS;
}

export function createXlsxColorPalette(themeXml?: string, stylesXml?: string): XlsxColorPalette {
  return {
    theme: themeColors(themeXml),
    indexed: indexedColors(stylesXml),
  };
}

function numericAttribute(attributes: string, name: string): number | undefined {
  const raw = attribute(attributes, name);
  if (raw === undefined || raw.trim() === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

export function resolveXlsxColorAttributes(
  attributes: string,
  palette: XlsxColorPalette = DEFAULT_COLOR_PALETTE,
): string | undefined {
  if (!attributes || /^(1|true)$/i.test((attribute(attributes, "auto") ?? "").trim()))
    return undefined;
  const rgbValue = attribute(attributes, "rgb");
  const direct =
    rgbValue && /^(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(rgbValue)
      ? rgbValue.slice(-6).toUpperCase()
      : undefined;
  if (direct) return `#${direct}`;
  const themeIndex = numericAttribute(attributes, "theme");
  const indexedIndex = numericAttribute(attributes, "indexed");
  const base =
    (themeIndex !== undefined &&
    Number.isInteger(themeIndex) &&
    themeIndex >= 0 &&
    themeIndex < palette.theme.length
      ? palette.theme[themeIndex]
      : undefined) ??
    (indexedIndex !== undefined &&
    Number.isInteger(indexedIndex) &&
    indexedIndex >= 0 &&
    indexedIndex < palette.indexed.length
      ? palette.indexed[indexedIndex]
      : undefined);
  if (!base) return undefined;
  return `#${tint(base, numericAttribute(attributes, "tint")).toUpperCase()}`;
}

export function tint(color: string, amount: number | undefined): string {
  if (amount === undefined || !Number.isFinite(amount) || amount === 0) return color;
  const factor = Math.max(-1, Math.min(1, amount));
  const rgb = [0, 2, 4].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16) / 255);
  const maximum = Math.max(...rgb);
  const minimum = Math.min(...rgb);
  let hue = 0;
  const lightness = (maximum + minimum) / 2;
  const delta = maximum - minimum;
  let saturation = 0;
  if (delta) {
    saturation = lightness > 0.5 ? delta / (2 - maximum - minimum) : delta / (maximum + minimum);
    if (maximum === rgb[0]) hue = (rgb[1]! - rgb[2]!) / delta + (rgb[1]! < rgb[2]! ? 6 : 0);
    else if (maximum === rgb[1]) hue = (rgb[2]! - rgb[0]!) / delta + 2;
    else hue = (rgb[0]! - rgb[1]!) / delta + 4;
    hue /= 6;
  }
  const adjusted = factor < 0 ? lightness * (1 + factor) : lightness + (1 - lightness) * factor;
  const upper =
    adjusted < 0.5 ? adjusted * (1 + saturation) : adjusted + saturation - adjusted * saturation;
  const lower = 2 * adjusted - upper;
  const hueValue = (part: number) => {
    let value = part;
    if (value < 0) value += 1;
    if (value > 1) value -= 1;
    if (value < 1 / 6) return lower + (upper - lower) * 6 * value;
    if (value < 1 / 2) return upper;
    if (value < 2 / 3) return lower + (upper - lower) * (2 / 3 - value) * 6;
    return lower;
  };
  const values =
    saturation === 0
      ? [adjusted, adjusted, adjusted]
      : [hueValue(hue + 1 / 3), hueValue(hue), hueValue(hue - 1 / 3)];
  return values
    .map((value) =>
      Math.round(value * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase();
}

/** Materialize XLSX theme/indexed colors into portable RGB before Core reads them. */
export function materializeXlsxStyleColors(stylesXml: string, themeXml?: string): string {
  const palette = createXlsxColorPalette(themeXml, stylesXml);
  return stylesXml.replace(/<(?:color|fgColor|bgColor)\b([^>]*)\/?\s*>/gi, (tag, attrs: string) => {
    if (attribute(attrs, "rgb")) return tag;
    const resolved = resolveXlsxColorAttributes(attrs, palette);
    if (!resolved) return tag;
    return tag.replace(/\/?\s*>$/, ` rgb="FF${resolved.slice(1)}"/>`);
  });
}
