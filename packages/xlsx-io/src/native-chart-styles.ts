import { ensureChartRangeSeriesIdentity } from "@sheetcraft/core/chart-range-series";
import {
  CHART_AXIS_DISPLAY_UNITS,
  type ChartAxisDisplayUnit,
  type ChartAxisLineFormat,
  type ChartCategoryAxisFormat,
  type ChartFormatSettings,
  type ChartSeriesFormat,
  type ChartSurfaceFormat,
  type ChartTextFormat,
  type ChartValueAxisFormat,
} from "@sheetcraft/core/chart-format";
import { readNativeAxisTitle } from "./native-chart-axis-titles.js";
import {
  DEFAULT_CHART_PALETTE,
  resolveChartSeriesColors,
} from "@sheetcraft/core/chart-presentation";
import type { SheetChart } from "@sheetcraft/core/sheet-charts";
import { single } from "./chart-package-parts.js";
import { attr, nodes, type XmlNode, xml } from "./pivot-xml.js";
import {
  isNativeChartFontFamily,
  nativeChartRgb,
  nativeValueAxisNumberCode,
} from "./native-chart-style-capabilities.js";
import type { NativeChartFontTheme } from "./workbook-theme.js";
import { fromExcelNumberFormat } from "./number-format.js";
import type { CompatibilityReportBuilder } from "./report.js";

export type NativeChartSeriesColorMeta = {
  id?: string;
  colorIndex?: number;
};

export function nativeChartSeriesColors(
  chart: SheetChart,
  names: readonly string[],
  seriesMetadata?: readonly NativeChartSeriesColorMeta[],
): Array<string | undefined> {
  const palette = chart.presentation?.palette ?? DEFAULT_CHART_PALETTE;
  const byId = new Map((chart.format?.series ?? []).map((entry) => [entry.id, entry]));
  return resolveChartSeriesColors(
    names.map((name, index) => {
      const meta = seriesMetadata?.[index];
      const explicitColor = meta?.id !== undefined ? byId.get(meta.id)?.color : undefined;
      return {
        name,
        color:
          explicitColor ??
          (meta?.colorIndex !== undefined ? palette[meta.colorIndex % palette.length] : undefined),
      };
    }),
    palette,
  );
}
/** Web text is in CSS px; DrawingML sz is hundredths of a point (96px = 72pt). */
export function nativeChartTextProperties(format: ChartTextFormat, legend = false): string {
  const attributes = `${format.fontSize === undefined ? "" : ` sz="${Math.round(format.fontSize * 75)}"`}${format.bold === undefined ? "" : ` b="${Number(format.bold)}"`}${!legend || format.italic === undefined ? "" : ` i="${Number(format.italic)}"`}`;
  const color =
    format.color === undefined
      ? ""
      : `<a:solidFill><a:srgbClr val="${nativeChartRgb(format.color)!}"/></a:solidFill>`;
  const font =
    format.fontFamily === undefined
      ? Object.entries(format.scriptFonts ?? {})
          .map(([slot, choice]) => {
            const script = { latin: "latin", eastAsia: "ea", complexScript: "cs" }[slot];
            const face =
              choice.kind === "family"
                ? choice.family
                : choice.kind === "automatic"
                  ? ""
                  : `+${choice.role === "major" ? "mj" : "mn"}-${{ latin: "lt", eastAsia: "ea", complexScript: "cs" }[choice.slot]}`;
            return `<a:${script} typeface="${xml(face)}"/>`;
          })
          .join("")
      : ["latin", "ea", "cs"]
          .map((script) => `<a:${script} typeface="${xml(format.fontFamily!)}"/>`)
          .join("");
  return `<a:defRPr${attributes}>${color}${font}</a:defRPr>`;
}
export function nativeChartTextBody(
  format?: ChartTextFormat,
  legend = false,
  categoryLabelAngle?: number,
): string {
  const hasText = format && Object.keys(format).length;
  // ECharts positive rotation rises left-to-right; native bodyPr positive falls.
  // Keep explicit zero distinct from Auto (an absent sparse property).
  const rotation =
    categoryLabelAngle === undefined ? "" : ` rot="${-Math.round(categoryLabelAngle * 60000)}"`;
  return hasText || categoryLabelAngle !== undefined
    ? `<c:txPr><a:bodyPr${rotation}/><a:lstStyle/><a:p>${hasText ? `<a:pPr>${nativeChartTextProperties(format, legend)}</a:pPr>` : ""}<a:endParaRPr/></a:p></c:txPr>`
    : "";
}

/** Ordinary category rotation only. Other text-body layout is still lossy. */
function categoryLabelAngle(
  body: XmlNode | undefined,
  axis: XmlNode,
  type: SheetChart["type"],
  warn: (path: string) => void,
): number | undefined {
  if (!body || body.bodyPr === undefined) return;
  const path = "format.categoryAxis.labelAngle";
  const bodies = nodes(body.bodyPr);
  // Empty bodyPr is parsed as a string; duplicate/malformed nodes are not an angle.
  if (Array.isArray(body.bodyPr) || bodies.length > 1) {
    warn(path);
    return;
  }
  const properties = bodies[0];
  if (!properties) return;
  const fields = Object.keys(properties).filter(
    (key) => !key.startsWith("@_xmlns") && !(key === "#text" && !String(properties[key]).trim()),
  );
  if (fields.some((key) => key !== "@_rot")) warn("format.categoryAxis.text.bodyPr");
  if (properties["@_rot"] === undefined) return;
  const raw = attr(properties, "rot"),
    units = Number(raw);
  // These layout-only attributes do not alter the angle, but are NOT preserved.
  const layout = [
    "@_rot",
    "@_vert",
    "@_spcFirstLastPara",
    "@_vertOverflow",
    "@_horzOverflow",
    "@_wrap",
    "@_anchor",
    "@_anchorCtr",
    "@_lIns",
    "@_rIns",
    "@_tIns",
    "@_bIns",
    "@_rtlCol",
    "@_numCol",
    "@_spcCol",
  ];
  if (
    !/^[+-]?\d+$/.test(raw) ||
    !Number.isSafeInteger(units) ||
    Math.abs(units) > 5400000 ||
    fields.some((key) => !layout.includes(key)) ||
    (properties["@_vert"] !== undefined && attr(properties, "vert") !== "horz") ||
    attr(single(axis, "axPos"), "val") !== (type === "bar" ? "l" : "b")
  ) {
    // Includes WPS -60000000: never clamp, wrap, or interpret this sentinel as degrees.
    warn(path);
    return;
  }
  return units === 0 ? 0 : -units / 60000;
}

/** Only explicitly admitted solid/transparent surface paint; widths are CSS px to exact EMU. */
export function nativeChartSurface(surface?: ChartSurfaceFormat): string {
  if (!surface || !Object.keys(surface).length) return "";
  const paint = (value: string | undefined) =>
    value === undefined
      ? ""
      : value === "transparent"
        ? "<a:noFill/>"
        : `<a:solidFill><a:srgbClr val="${nativeChartRgb(value)!}"/></a:solidFill>`;
  // Same effective defaults as Web legend and plot rendering. Materialize only a requested border;
  // this does not mutate sparse Core settings or add a border for fill-only formatting.
  const stroke = surface.stroke ?? (surface.strokeWidth ? "#d1d5db" : "transparent");
  const width = surface.strokeWidth ?? (surface.stroke ? 1 : 0);
  const line =
    surface.stroke === undefined && surface.strokeWidth === undefined
      ? ""
      : `<a:ln w="${Math.round(width * 9525)}">${paint(stroke)}</a:ln>`;
  return `<c:spPr>${paint(surface.fill)}${line}</c:spPr>`;
}
export const nativeChartLegendSurface = nativeChartSurface;

export function nativeChartAxisLine(line?: ChartAxisLineFormat): string {
  if (!line || !Object.keys(line).length) return "";
  const width = line.strokeWidth === undefined ? "" : ` w="${Math.round(line.strokeWidth * 9525)}"`;
  const paint =
    line.stroke === undefined
      ? ""
      : line.stroke === "transparent"
        ? "<a:noFill/>"
        : `<a:solidFill><a:srgbClr val="${nativeChartRgb(line.stroke)!}"/></a:solidFill>`;
  return `<c:spPr><a:ln${width}>${paint}</a:ln></c:spPr>`;
}

type TextLeaf = "fontSize" | "bold" | "color" | "italic";
const leaves: readonly TextLeaf[] = ["fontSize", "bold", "color"];
const fontSlots = ["latin", "eastAsia", "complexScript"] as const;
type FontChoice = NonNullable<ChartTextFormat["scriptFonts"]>["latin"];
type TextChoices = Partial<Record<TextLeaf, string | number | boolean | null>> & {
  colorMaterialized?: boolean;
  latin?: FontChoice | null;
  eastAsia?: FontChoice | null;
  complexScript?: FontChoice | null;
};
function optional(parent: XmlNode, key: string): XmlNode | undefined {
  return parent[key] === undefined ? undefined : single(parent, key);
}
function rgbFill(parent: XmlNode): string | undefined {
  if (["noFill", "gradFill", "pattFill", "grpFill"].some((key) => parent[key] !== undefined))
    return;
  const fill = optional(parent, "solidFill");
  if (
    !fill ||
    Object.keys(fill).some(
      (key) => !key.startsWith("@_xmlns") && key !== "srgbClr" && key !== "#text",
    )
  )
    return;
  const rgb = optional(fill, "srgbClr");
  if (
    !rgb ||
    Object.keys(rgb).some((key) => !key.startsWith("@_xmlns") && key !== "@_val" && key !== "#text")
  )
    return;
  const value = attr(rgb, "val");
  return /^[\da-f]{6}$/i.test(value) ? `#${value.toLowerCase()}` : undefined;
}
/** Narrow WPS text profile: untransformed tx1 with the default text mapping.
 * Chart-level clrMapOvr and themeOverride relationships are rejected by the package reader.
 * Other scheme slots/transforms are deliberately unresolved, including alpha/luminance.
 */
function textColor(node: XmlNode, themeColor?: string): string | undefined {
  const rgb = rgbFill(node);
  if (rgb) return rgb;
  if (
    !themeColor ||
    ["noFill", "gradFill", "pattFill", "grpFill"].some((key) => node[key] !== undefined)
  )
    return;
  const fill = optional(node, "solidFill");
  const only = (node: XmlNode, key: string) =>
    Object.keys(node).every(
      (name) =>
        name.startsWith("@_xmlns") ||
        name === key ||
        (name === "#text" && !String(node[name]).trim()),
    );
  if (!fill || !only(fill, "schemeClr")) return;
  const scheme = optional(fill, "schemeClr");
  return scheme && only(scheme, "@_val") && attr(scheme, "val") === "tx1" ? themeColor : undefined;
}
function properties(
  node?: XmlNode,
  themeColor?: string,
  themeFonts?: NativeChartFontTheme,
): TextChoices {
  if (!node) return {};
  const out: TextChoices = {};
  if (node["@_sz"] !== undefined) {
    const n = Number(attr(node, "sz"));
    out.fontSize =
      /^\d+$/.test(attr(node, "sz")) && Number.isSafeInteger(n) && n >= 100 && n <= 19200
        ? n / 75
        : null;
  }
  if (node["@_b"] !== undefined) {
    const value = attr(node, "b");
    out.bold = ["0", "1", "false", "true"].includes(value)
      ? value === "1" || value === "true"
      : null;
  }
  if (node["@_i"] !== undefined) {
    const value = attr(node, "i");
    out.italic = ["0", "1", "false", "true"].includes(value) ? ["1", "true"].includes(value) : null;
  }
  if (
    ["solidFill", "noFill", "gradFill", "pattFill", "grpFill"].some(
      (key) => node[key] !== undefined,
    )
  ) {
    out.color = textColor(node, themeColor) ?? null;
    out.colorMaterialized = typeof out.color === "string" && !rgbFill(node);
  }
  // Preserve the established uniform concrete-family projection (legend hint
  // metadata is separately diagnosed). New script/theme bindings stay strict.
  const legacyFonts = ["latin", "ea", "cs"].map((key) => nodes(node[key]));
  const legacyFace = legacyFonts[0]?.[0] && attr(legacyFonts[0][0], "typeface");
  const legacyUniform =
    isNativeChartFontFamily(legacyFace) &&
    legacyFonts.every((fonts) => fonts.length === 1 && attr(fonts[0]!, "typeface") === legacyFace);
  for (const [index, key] of ["latin", "ea", "cs"].entries()) {
    if (node[key] === undefined) continue;
    const slot = fontSlots[index]!;
    const candidates = nodes(node[key]);
    const font = candidates.length === 1 ? candidates[0] : undefined;
    if (
      !font ||
      Object.keys(font).some(
        (key) =>
          key !== "@_typeface" &&
          !(legacyUniform && ["@_panose", "@_pitchFamily", "@_charset"].includes(key)) &&
          !key.startsWith("@_xmlns") &&
          !(key === "#text" && !String(font[key]).trim()),
      ) ||
      font["@_typeface"] === undefined
    ) {
      out[slot] = null;
      continue;
    }
    const face = attr(font, "typeface");
    if (face === "") out[slot] = { kind: "automatic" };
    else if (isNativeChartFontFamily(face)) out[slot] = { kind: "family", family: face };
    else {
      const token = /^\+(mj|mn)-(lt|ea|cs)$/.exec(face);
      const role = token?.[1] === "mj" ? "major" : "minor";
      const expected = ["lt", "ea", "cs"][index];
      out[slot] =
        token && token[2] === expected && themeFonts?.[role]?.[slot] !== undefined
          ? { kind: "theme", role, slot }
          : null;
    }
  }
  return out;
}
function bodyDefaults(
  body?: XmlNode,
  themeColor?: string,
  themeFonts?: NativeChartFontTheme,
): TextChoices {
  if (!body) return {};
  const paragraphs = nodes(body.p);
  if (paragraphs.length !== 1)
    return Object.fromEntries([...leaves, ...fontSlots].map((key) => [key, null]));
  const paragraph = paragraphs[0]!;
  return properties(optional(optional(paragraph, "pPr") ?? {}, "defRPr"), themeColor, themeFonts);
}
function uniformText(
  body: XmlNode | undefined,
  base: TextChoices,
  path: string,
  warn: (path: string) => void,
  themeColor?: string,
  themeFonts?: NativeChartFontTheme,
  includeItalic = false,
): ChartTextFormat | undefined {
  const choices: TextChoices[] = [];
  if (body) {
    for (const paragraph of nodes(body.p)) {
      const defaults = {
        ...base,
        ...properties(optional(optional(paragraph, "pPr") ?? {}, "defRPr"), themeColor, themeFonts),
      };
      const runs = nodes(paragraph.r);
      if (runs.length)
        for (const run of runs)
          choices.push({
            ...defaults,
            ...properties(optional(run, "rPr"), themeColor, themeFonts),
          });
      else choices.push(defaults);
    }
  }
  if (!choices.length) choices.push(base);
  const out: ChartTextFormat = {};
  for (const leaf of includeItalic ? [...leaves, "italic" as const] : leaves) {
    const values = choices.map((choice) => choice[leaf]);
    if (values.some((value) => value === null) || values.some((value) => value !== values[0])) {
      warn(`${path}.${leaf}`);
      continue;
    }
    const value = values[0];
    if (value === undefined) continue;
    if (leaf === "fontSize" && typeof value === "number") out.fontSize = value;
    if (leaf === "bold" && typeof value === "boolean") out.bold = value;
    if (leaf === "italic" && typeof value === "boolean") out.italic = value;
    if (leaf === "color" && typeof value === "string") {
      out.color = value;
      // Core stores explicit RGB, not a live theme reference. Disclose that loss.
      if (choices.some((choice) => choice.colorMaterialized))
        warn(`${path}.color.themeMaterialization`);
    }
  }
  const scriptFonts: NonNullable<ChartTextFormat["scriptFonts"]> = {};
  let invalidFont = false;
  for (const slot of fontSlots) {
    const values = choices.map((choice) => choice[slot]);
    if (
      values.some((value) => value === null) ||
      values.some((value) => JSON.stringify(value) !== JSON.stringify(values[0]))
    ) {
      warn(`${path}.scriptFonts.${slot}`);
      invalidFont = true;
    } else if (values[0]) scriptFonts[slot] = values[0];
  }
  const fonts = fontSlots.map((slot) => scriptFonts[slot]);
  if (
    fonts.every(
      (font) =>
        font?.kind === "family" &&
        font.family === (fonts[0]?.kind === "family" ? fonts[0].family : undefined),
    )
  )
    out.fontFamily = (fonts[0] as { kind: "family"; family: string }).family;
  else if (Object.keys(scriptFonts).length) out.scriptFonts = scriptFonts;
  if (invalidFont || (!includeItalic && !Object.keys(scriptFonts).length))
    warn(`${path}.fontFamily`);
  return Object.keys(out).length ? out : undefined;
}

function checkXmlShape(
  node: XmlNode,
  allowed: readonly string[],
  path: string,
  warn: (p: string) => void,
): boolean {
  let valid = true;
  for (const key of Object.keys(node)) {
    if (key.startsWith("@_xmlns")) continue;
    if (key === "#text" && !String(node[key]).trim()) continue;
    if (!allowed.includes(key)) {
      warn(`${path}.${key.replace(/^@_/, "")}`);
      valid = false;
    }
  }
  return valid;
}

function getShapeNode(parent: XmlNode, key: string): XmlNode | undefined {
  if (parent[key] === undefined) return;
  if (typeof parent[key] === "string" && !parent[key].trim()) return {};
  return single(parent, key);
}

function readPaintNode(node: XmlNode, path: string, warn: (p: string) => void): string | undefined {
  const keys = ["noFill", "solidFill", "gradFill", "pattFill", "grpFill"].filter(
    (key) => node[key] !== undefined,
  );
  if (!keys.length) return;
  if (keys.length !== 1) {
    warn(path);
    return;
  }
  if (keys[0] === "noFill") {
    const empty = getShapeNode(node, "noFill")!;
    if (checkXmlShape(empty, [], path, warn)) return "transparent";
    return;
  }
  const value = rgbFill(node);
  if (!value) {
    warn(path);
    return;
  }
  const fill = single(node, "solidFill"),
    rgb = single(fill, "srgbClr");
  if (checkXmlShape(fill, ["srgbClr"], path, warn) && checkXmlShape(rgb, ["@_val"], path, warn))
    return value;
}

function readSurfaceShape(
  shape: XmlNode,
  path: string,
  warn: (p: string) => void,
): ChartSurfaceFormat | undefined {
  const surface: ChartSurfaceFormat = {};
  checkXmlShape(shape, ["solidFill", "noFill", "ln"], path, warn);
  const fill = readPaintNode(shape, `${path}.fill`, warn);
  if (fill !== undefined) surface.fill = fill;
  const line = getShapeNode(shape, "ln");
  if (line) {
    checkXmlShape(line, ["@_w", "solidFill", "noFill"], `${path}.stroke`, warn);
    const stroke = readPaintNode(line, `${path}.stroke`, warn);
    if (stroke !== undefined) surface.stroke = stroke;
    if (line["@_w"] !== undefined) {
      const width = Number(attr(line, "w"));
      if (
        /^\d+$/.test(attr(line, "w")) &&
        Number.isSafeInteger(width) &&
        width > 0 &&
        width <= 304800
      )
        surface.strokeWidth = width / 9525;
      else warn(`${path}.strokeWidth`);
    }
  }
  return Object.keys(surface).length ? surface : undefined;
}

function readAxisLineShape(
  axis: XmlNode,
  path: string,
  warn: (p: string) => void,
): ChartAxisLineFormat | undefined {
  const shape = getShapeNode(axis, "spPr");
  if (!shape) return;
  checkXmlShape(shape, ["ln"], `${path}.line`, warn);
  const lineNode = getShapeNode(shape, "ln");
  if (!lineNode) return;
  checkXmlShape(lineNode, ["@_w", "solidFill", "noFill"], `${path}.line`, warn);
  const out: ChartAxisLineFormat = {};
  const stroke = readPaintNode(lineNode, `${path}.line.stroke`, warn);
  if (stroke !== undefined) out.stroke = stroke;
  if (lineNode["@_w"] !== undefined) {
    const raw = attr(lineNode, "w");
    const width = Number(raw);
    if (/^\d+$/.test(raw) && Number.isSafeInteger(width) && width >= 0 && width <= 304800)
      out.strokeWidth = width / 9525;
    else warn(`${path}.line.strokeWidth`);
  }
  return Object.keys(out).length ? out : undefined;
}

/** Legend-only reader: unsupported paint/text never disappears without a location. */
function readLegendStyle(
  legend: XmlNode,
  rootDefaults: TextChoices,
  warn: (path: string) => void,
  themeColor?: string,
  themeFonts?: NativeChartFontTheme,
): NonNullable<ChartFormatSettings["legend"]> | undefined {
  const get = getShapeNode;
  const result: NonNullable<ChartFormatSettings["legend"]> = {};
  const check = (node: XmlNode, allowed: readonly string[], path: string) =>
    checkXmlShape(node, allowed, path, warn);
  const paint = (node: XmlNode, path: string) => readPaintNode(node, path, warn);
  const shape = get(legend, "spPr");
  if (shape) {
    const surface = readSurfaceShape(shape, "format.legend.surface", warn);
    if (surface) result.surface = surface;
  }
  const body = get(legend, "txPr");
  if (body) {
    const path = "format.legend.text";
    check(body, ["bodyPr", "lstStyle", "p"], path);
    for (const key of ["bodyPr", "lstStyle"]) {
      const node = get(body, key);
      if (
        node &&
        Object.keys(node).some(
          (key) => !key.startsWith("@_xmlns") && !(key === "#text" && !String(node[key]).trim()),
        )
      )
        warn(`${path}.${key}`);
    }
    const paragraphs = nodes(body.p);
    if (paragraphs.length !== 1) warn(path);
    const paragraph = paragraphs.length === 1 ? paragraphs[0] : undefined;
    if (paragraph) {
      check(paragraph, ["pPr", "endParaRPr"], path);
      const pPr = get(paragraph, "pPr");
      if (pPr) check(pPr, ["defRPr"], path);
      const end = get(paragraph, "endParaRPr");
      if (end) check(end, ["@_lang"], path);
      const props = pPr && get(pPr, "defRPr");
      if (props) {
        check(
          props,
          ["@_sz", "@_b", "@_i", "@_lang", "solidFill", "latin", "ea", "cs", "sym"],
          path,
        );
        for (const script of ["latin", "ea", "cs", "sym"]) {
          const font = get(props, script);
          if (font) check(font, ["@_typeface"], `${path}.fontFamily`);
        }
      }
      // Rich runs/fields are not a single legend-wide text format.
      if (paragraph.r === undefined && paragraph.fld === undefined && paragraph.br === undefined) {
        const text = uniformText(body, rootDefaults, path, warn, themeColor, themeFonts) ?? {};
        const symbol = props && get(props, "sym");
        if (symbol && attr(symbol, "typeface") !== text.fontFamily) {
          delete text.fontFamily;
          delete text.scriptFonts;
          warn(`${path}.fontFamily`);
        }
        if (props?.["@_i"] !== undefined) {
          const italic = attr(props, "i");
          if (["0", "1", "false", "true"].includes(italic))
            text.italic = ["1", "true"].includes(italic);
          else warn(`${path}.italic`);
        }
        if (props && props.solidFill !== undefined) {
          const color = rgbFill(props)
            ? paint(props, `${path}.color`)
            : textColor(props, themeColor);
          if (color !== undefined && color !== "transparent") text.color = color;
          else delete text.color;
        }
        if (Object.keys(text).length) result.text = text;
      }
    }
  }
  return Object.keys(result).length ? result : undefined;
}

/** numFmt leaves are coupled: an unknown link must never activate a latent code. */
function readValueAxisNumberFormat(
  axis: XmlNode,
  field: "valueAxis" | "xValueAxis" | "secondaryValueAxis",
  warn: (path: string) => void,
): ChartValueAxisFormat {
  const numberPath = `format.${field}.numberFormat`;
  const linkPath = `format.${field}.linkedToSource`;
  if (axis.numFmt === undefined) return {};
  const entries = nodes(axis.numFmt);
  if (entries.length !== 1 || Array.isArray(axis.numFmt)) {
    warn(numberPath);
    warn(linkPath);
    return {};
  }
  const entry = entries[0]!;
  if (Object.keys(entry).some((key) => !["@_formatCode", "@_sourceLinked"].includes(key))) {
    warn(numberPath);
    warn(linkPath);
    return {};
  }
  const link = entry["@_sourceLinked"];
  if (typeof link !== "string" || !["0", "1", "false", "true"].includes(link)) {
    warn(linkPath);
    warn(numberPath);
    return {};
  }
  const linkedToSource = link === "1" || link === "true";
  const code = entry["@_formatCode"];
  const parsed = fromExcelNumberFormat(code);
  // General/1 is the historical baseline. General/0 is explicit, never inherit.
  if (code === "General") return linkedToSource ? {} : { linkedToSource: false };
  if (!parsed || nativeValueAxisNumberCode(parsed) !== code) {
    warn(numberPath);
    return { linkedToSource };
  }
  if (linkedToSource) warn(numberPath); // Preserve latent data, but export remains blocked.
  return { numberFormat: parsed, linkedToSource };
}

function readAxisFlag(axis: XmlNode, key: string): boolean | undefined {
  if (axis[key] === undefined) return;
  const val = attr(single(axis, key), "val");
  if (!["0", "1", "false", "true"].includes(val)) return;
  return val === "1" || val === "true";
}

function readAxisNumber(node: XmlNode): number | undefined {
  const raw = attr(node, "val");
  if (!raw || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) return;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function readValueAxisExtras(
  axis: XmlNode,
  field: "valueAxis" | "xValueAxis" | "secondaryValueAxis",
  percentStacked: boolean,
  warn: (path: string) => void,
): ChartValueAxisFormat {
  const out: ChartValueAxisFormat = {};
  const path = `format.${field}`;
  const scaleFactor = percentStacked ? 100 : 1;
  if (readAxisFlag(axis, "delete") === true) out.show = false;
  const scaling = optional(axis, "scaling");
  if (scaling) {
    if (
      scaling.orientation !== undefined &&
      attr(single(scaling, "orientation"), "val") === "maxMin"
    )
      out.reverse = true;
    const rawMin = scaling.min !== undefined ? readAxisNumber(single(scaling, "min")) : undefined;
    const rawMax = scaling.max !== undefined ? readAxisNumber(single(scaling, "max")) : undefined;
    if (scaling.min !== undefined && rawMin === undefined) warn(`${path}.min`);
    if (scaling.max !== undefined && rawMax === undefined) warn(`${path}.max`);
    const min = rawMin === undefined ? undefined : rawMin * scaleFactor;
    const max = rawMax === undefined ? undefined : rawMax * scaleFactor;
    if (min !== undefined && max !== undefined && min >= max) {
      warn(`${path}.min`);
      warn(`${path}.max`);
    } else {
      if (min !== undefined) out.min = min;
      if (max !== undefined) out.max = max;
    }
  }
  if (axis.majorGridlines === undefined) out.majorGridlines = false;
  if (axis.minorGridlines !== undefined) out.minorGridlines = true;
  if (axis.majorUnit !== undefined) {
    const unit = readAxisNumber(single(axis, "majorUnit"));
    if (unit !== undefined && unit > 0) out.majorUnit = unit * scaleFactor;
    else warn(`${path}.majorUnit`);
  }
  if (axis.minorUnit !== undefined) {
    const unit = readAxisNumber(single(axis, "minorUnit"));
    if (unit !== undefined && unit > 0) out.minorUnit = unit * scaleFactor;
    else warn(`${path}.minorUnit`);
  }
  if (out.majorUnit !== undefined && out.minorUnit !== undefined) {
    const split = out.majorUnit / out.minorUnit;
    if (
      !Number.isFinite(split) ||
      split < 1 ||
      split > 100 ||
      Math.abs(split - Math.round(split)) > Number.EPSILON * 16 * Math.max(1, split)
    ) {
      delete out.minorUnit;
      warn(`${path}.minorUnit`);
    }
  }
  if (axis.dispUnits !== undefined) {
    const disp = single(axis, "dispUnits");
    const builtIn =
      disp.builtInUnit !== undefined ? attr(single(disp, "builtInUnit"), "val") : undefined;
    if (
      !percentStacked &&
      builtIn !== undefined &&
      builtIn !== "none" &&
      CHART_AXIS_DISPLAY_UNITS.includes(builtIn as ChartAxisDisplayUnit)
    )
      out.displayUnit = builtIn as ChartAxisDisplayUnit;
    else warn(`${path}.displayUnit`);
  }
  const line = readAxisLineShape(axis, path, warn);
  if (line) out.line = line;
  return out;
}

export type NativeChartSeriesStyleMeta = {
  drawType: "column" | "bar" | "line" | "area" | "pie" | "doughnut" | "scatter" | "radar";
  axis: "primary" | "secondary";
  node: XmlNode;
  smooth?: true;
};

export type NativeChartReadStyleOptions = {
  orderedSeries?: readonly NativeChartSeriesStyleMeta[];
  barPlot?: XmlNode;
  categoryNames?: readonly string[];
  hasScatterLine?: boolean;
};

function readSeriesDisplayName(item: XmlNode): string {
  const tx = single(item, "tx");
  if (tx.v !== undefined && typeof tx.v === "string") return tx.v;
  const cache = single(single(tx, "strRef"), "strCache");
  return String(single(cache, "pt").v ?? "");
}

function assignSeriesFormat(
  chart: SheetChart,
  seriesIndex: number,
  settings: Omit<ChartSeriesFormat, "id">,
): void {
  if (!Object.keys(settings).length) return;
  let id: string;
  if (chart.source !== undefined) {
    id = chart.source.series[seriesIndex]!.id;
  } else {
    if (!chart.range) return;
    const axis = chart.seriesBy === "rows" ? "row" : "column";
    const first =
      chart.range.start[axis] +
      Number(chart.seriesBy === "rows" ? chart.headerRow : chart.headerColumn);
    const bound = ensureChartRangeSeriesIdentity(chart, {
      seriesBy: chart.seriesBy,
      index: first + seriesIndex,
    });
    Object.assign(chart, bound.chart);
    id = bound.id;
  }
  chart.format = {
    ...chart.format,
    series: [...(chart.format?.series ?? []), { id, ...settings }],
  };
}

function readSeriesMarkerAndStroke(
  chart: SheetChart,
  item: XmlNode,
  seriesIndex: number,
  drawType: NativeChartSeriesStyleMeta["drawType"],
  warn: (path: string) => void,
): { settings: Omit<ChartSeriesFormat, "id">; color?: string } {
  const path = `format.series[${seriesIndex}]`;
  const settings: Omit<ChartSeriesFormat, "id"> = {};
  let color: string | undefined;
  const isCombo = chart.type === "combo";
  try {
    if (drawType === "line" || drawType === "radar") {
      if (item.marker !== undefined) {
        const marker = single(item, "marker");
        const symbol = attr(single(marker, "symbol"), "val");
        if (symbol === "none") {
          settings.markers = false;
          if (marker.spPr !== undefined || marker.size !== undefined)
            warn(`${path}.markerGeometry`);
        } else if (symbol === "circle" || symbol === "square") {
          if (isCombo || drawType === "line")
            settings.markerSizePt = Number(attr(single(marker, "size"), "val"));
          if (symbol === "square") settings.markerSymbol = "square";
        }
      }
      const shape = single(item, "spPr");
      const line = single(shape, "ln");
      color = rgbFill(line);
      if (Object.hasOwn(line, "@_w")) {
        const width = Number(attr(line, "w"));
        if (
          Number.isSafeInteger(width) &&
          width > 0 &&
          width <= 32 * 9525 &&
          line.noFill === undefined
        ) {
          const px = width / 9525;
          if (px !== 3) settings.strokeWidth = px;
        } else warn(`${path}.strokeWidth`);
      }
      if (
        Object.keys(line).some(
          (key) =>
            !["@_w", "@_cap", "solidFill", "round", "prstDash"].includes(key) &&
            !key.startsWith("@_xmlns"),
        ) ||
        (line["@_cap"] !== undefined && line["@_cap"] !== "rnd")
      )
        warn(`${path}.strokeStyle`);
      if (line["@_cap"] !== undefined || line.round !== undefined || shape.sp3d !== undefined)
        warn(`${path}.strokeGeometry`);
      if (item.marker !== undefined) {
        const marker = single(item, "marker");
        const symbol = attr(single(marker, "symbol"), "val");
        if (symbol === "circle" || symbol === "square") {
          const markerShape = optional(marker, "spPr");
          if (color && markerShape && rgbFill(markerShape) === color) settings.markers = true;
          else if (!isCombo) warn(`${path}.markerPaint`);
          if (markerShape?.ln !== undefined && !isCombo) {
            // marker stroke matches line paint cleanly in our writer; keep WPS warn rule
          }
          if (
            isCombo &&
            settings.markers === undefined &&
            (symbol === "circle" || symbol === "square")
          )
            settings.markers = true;
        } else if (symbol !== "none") warn(`${path}.markers`);
      }
      if (chart.type === "line" && item.smooth !== undefined) {
        const val = attr(single(item, "smooth"), "val");
        if (val === "1" || val === "true") settings.smooth = true;
      }
    } else if (drawType === "scatter") {
      const shape = optional(item, "spPr");
      const line = shape ? optional(shape, "ln") : undefined;
      const lineColor = line ? rgbFill(line) : undefined;
      const marker = optional(item, "marker");
      const markerShape = marker ? optional(marker, "spPr") : undefined;
      color =
        lineColor ??
        (markerShape ? rgbFill(markerShape) : undefined) ??
        (shape ? rgbFill(shape) : undefined);
    } else {
      const shape = optional(item, "spPr");
      if (shape) color = rgbFill(shape);
    }
  } catch {
    warn(path);
  }
  return { settings, color };
}

/** Restore only independently representable leaves; report unresolved fonts/colors precisely. */
/** Recover only model-owned width, size and circle/square/none markers. Other
 * geometry remains a precise style loss, never an invented model setting. */
function readNativeLineSeriesStyles(
  chart: SheetChart,
  series: readonly XmlNode[],
  warn: (path: string) => void,
): void {
  if (chart.type !== "line" || (!chart.range && !chart.source)) return;
  for (const [index, item] of series.entries()) {
    const path = `format.series[${index}]`;
    const settings: Omit<ChartSeriesFormat, "id"> = {};
    try {
      const marker = single(item, "marker");
      const symbol = attr(single(marker, "symbol"), "val");
      // Explicit absence does not depend on recoverable line or marker paint.
      if (symbol === "none") {
        settings.markers = false;
        if (marker.spPr !== undefined || marker.size !== undefined) warn(`${path}.markerGeometry`);
      } else if (symbol === "circle" || symbol === "square") {
        // The reader has already proved this is one integer size in 2..72 pt.
        // Shape/size do not depend on whether the separate paint/outline is representable.
        settings.markerSizePt = Number(attr(single(marker, "size"), "val"));
        // Circle is the historical default. Do not promote every existing native
        // line workbook to a new snapshot version merely by reading that default.
        if (symbol === "square") settings.markerSymbol = "square";
      }
      const shape = single(item, "spPr");
      const line = single(shape, "ln");
      const width = Number(attr(line, "w"));
      if (Object.hasOwn(line, "@_w")) {
        if (
          Number.isSafeInteger(width) &&
          width > 0 &&
          width <= 32 * 9525 &&
          line.noFill === undefined
        )
          settings.strokeWidth = width / 9525;
        else warn(`${path}.strokeWidth`);
      }
      if (
        Object.keys(line).some(
          (key) =>
            !["@_w", "@_cap", "solidFill", "round", "prstDash"].includes(key) &&
            !key.startsWith("@_xmlns"),
        ) ||
        (line["@_cap"] !== undefined && line["@_cap"] !== "rnd")
      )
        warn(`${path}.strokeStyle`);
      // Core cannot encode native end caps/joins; the Web renderer has its own
      // defaults even when native round geometry is an ordinary valid value.
      if (line["@_cap"] !== undefined || line.round !== undefined || shape.sp3d !== undefined)
        warn(`${path}.strokeGeometry`);
      if (symbol === "circle" || symbol === "square") {
        const markerShape = optional(marker, "spPr");
        const color = rgbFill(line);
        if (color && markerShape && rgbFill(markerShape) === color) settings.markers = true;
        else warn(`${path}.markerPaint`);
        if (markerShape?.ln !== undefined) warn(`${path}.markerStroke`);
      } else if (symbol !== "none") warn(`${path}.markers`);
      if (item.smooth !== undefined && ["1", "true"].includes(attr(single(item, "smooth"), "val")))
        settings.smooth = true;
    } catch {
      warn(path);
    }
    assignSeriesFormat(chart, index, settings);
  }
}

export function readNativeChartStyles(
  chartSpace: XmlNode,
  native: XmlNode,
  plot: XmlNode,
  family: XmlNode,
  chart: SheetChart,
  chartPart: string,
  report: CompatibilityReportBuilder,
  themeColor?: string,
  themeFonts?: NativeChartFontTheme,
  options?: NativeChartReadStyleOptions,
): void {
  const warned = new Set<string>();
  const warn = (path: string) => warned.add(path);
  const seriesMeta: readonly NativeChartSeriesStyleMeta[] =
    options?.orderedSeries ??
    nodes(family.ser).map((node) => ({
      drawType: (chart.type === "bar" || chart.type === "column"
        ? chart.type
        : chart.type === "line" ||
            chart.type === "area" ||
            chart.type === "pie" ||
            chart.type === "doughnut" ||
            chart.type === "scatter" ||
            chart.type === "radar"
          ? chart.type
          : "column") as NativeChartSeriesStyleMeta["drawType"],
      axis: "primary" as const,
      node,
    }));
  if (seriesMeta.length > 16) {
    for (const [index, entry] of seriesMeta.entries())
      if (entry.smooth)
        report.add("style-omitted", "warning", `${chartPart}.format.series[${index}].smooth`);
    report.add("style-omitted", "warning", `${chartPart}.format`);
    report.add("style-omitted", "warning", `${chartPart}.presentation.palette`);
    return;
  }
  const format: ChartFormatSettings = {};
  const percentStacked = chart.presentation?.percentStacked === true;
  const rootDefaults = bodyDefaults(optional(chartSpace, "txPr"), themeColor, themeFonts);
  if (native.title !== undefined && chart.title) {
    const title = single(native, "title");
    const defaults = {
      ...rootDefaults,
      ...bodyDefaults(optional(title, "txPr"), themeColor, themeFonts),
    };
    const tx = optional(title, "tx");
    const text = uniformText(
      tx && optional(tx, "rich"),
      defaults,
      "format.title",
      warn,
      themeColor,
      themeFonts,
    );
    if (
      text &&
      !(
        Object.keys(text).length === 3 &&
        text.fontFamily === "Arial" &&
        text.fontSize === 15 &&
        text.bold === false
      )
    )
      format.title = text;
  }
  const plotShape = getShapeNode(plot, "spPr");
  if (plotShape) {
    const surface = readSurfaceShape(plotShape, "format.plot", warn);
    if (surface) format.plot = surface;
  }
  if (chart.type === "column" || chart.type === "bar" || chart.type === "combo") {
    const barPlot =
      options?.barPlot ?? (plot.barChart !== undefined ? nodes(plot.barChart)[0] : undefined);
    if (barPlot) {
      const horizontal = chart.type === "bar";
      const defaultGap = horizontal ? 140 : 150;
      const defaultOverlap = chart.stacked ? 100 : horizontal ? -40 : 0;
      const barFormat: NonNullable<ChartFormatSettings["bar"]> = {};
      if (barPlot.gapWidth !== undefined) {
        const val = Number(attr(single(barPlot, "gapWidth"), "val"));
        if (Number.isSafeInteger(val) && val >= 0 && val <= 500) {
          if (val !== defaultGap) barFormat.gapWidth = val;
        } else warn("format.bar.gapWidth");
      }
      if (barPlot.overlap !== undefined) {
        const val = Number(attr(single(barPlot, "overlap"), "val"));
        if (Number.isSafeInteger(val) && val >= -100 && val <= 100) {
          if (val !== defaultOverlap) barFormat.overlap = val;
        } else warn("format.bar.overlap");
      }
      if (Object.keys(barFormat).length) format.bar = barFormat;
    }
  }
  const readAxisTitleInto = (
    axis: XmlNode,
    field: "categoryAxis" | "valueAxis" | "xValueAxis" | "secondaryValueAxis",
  ) =>
    readNativeAxisTitle(
      axis,
      `format.${field}`,
      (path) => report.add("feature-omitted", "warning", `${chartPart}.${path}`),
      warn,
      (rich, txPr) =>
        uniformText(
          rich,
          { ...rootDefaults, ...bodyDefaults(txPr, themeColor, themeFonts) },
          `format.${field}.titleText`,
          warn,
          themeColor,
          themeFonts,
          true,
        ),
    );
  const readValueAxisBlock = (
    axis: XmlNode,
    field: "valueAxis" | "xValueAxis" | "secondaryValueAxis",
  ) => {
    const body = optional(axis, "txPr");
    const text = uniformText(
      body,
      rootDefaults,
      `format.${field}.text`,
      warn,
      themeColor,
      themeFonts,
    );
    const title = readAxisTitleInto(axis, field);
    const number = readValueAxisNumberFormat(axis, field, warn);
    const extras = readValueAxisExtras(axis, field, field !== "xValueAxis" && percentStacked, warn);
    const merged: ChartValueAxisFormat = {
      ...(text ? { text } : {}),
      ...title,
      ...number,
      ...extras,
    };
    if (Object.keys(merged).length) format[field] = merged;
  };

  if (chart.type === "scatter") {
    const valAxes = nodes(plot.valAx);
    if (valAxes[0]) readValueAxisBlock(valAxes[0], "xValueAxis");
    if (valAxes[1]) readValueAxisBlock(valAxes[1], "valueAxis");
  } else if (chart.type !== "pie" && chart.type !== "doughnut") {
    const catAxes = nodes(plot.catAx);
    const valAxes = nodes(plot.valAx);
    const primaryCat = catAxes[0];
    if (primaryCat) {
      const body = optional(primaryCat, "txPr");
      const text = uniformText(
        body,
        rootDefaults,
        "format.categoryAxis.text",
        warn,
        themeColor,
        themeFonts,
      );
      const title = readAxisTitleInto(primaryCat, "categoryAxis");
      const labelAngle = categoryLabelAngle(body, primaryCat, chart.type, warn);
      const show = readAxisFlag(primaryCat, "delete") === true ? false : undefined;
      const scaling = optional(primaryCat, "scaling");
      const reverse =
        scaling?.orientation !== undefined &&
        attr(single(scaling, "orientation"), "val") === "maxMin"
          ? true
          : undefined;
      const line = readAxisLineShape(primaryCat, "format.categoryAxis", warn);
      const cat: ChartCategoryAxisFormat = {
        ...(text ? { text } : {}),
        ...title,
        ...(labelAngle !== undefined ? { labelAngle } : {}),
        ...(show === false ? { show: false } : {}),
        ...(reverse ? { reverse: true } : {}),
        ...(line ? { line } : {}),
      };
      if (Object.keys(cat).length) format.categoryAxis = cat;
    }
    if (valAxes[0]) readValueAxisBlock(valAxes[0], "valueAxis");
    if (valAxes[1]) readValueAxisBlock(valAxes[1], "secondaryValueAxis");
  }

  if (native.legend !== undefined) {
    const legend = readLegendStyle(
      single(native, "legend"),
      rootDefaults,
      warn,
      themeColor,
      themeFonts,
    );
    if (legend) format.legend = legend;
  }
  if (Object.keys(format).length) chart.format = format;

  if (chart.type === "pie" || chart.type === "doughnut") {
    const sliceCount = options?.categoryNames?.length ?? 0;
    const points = nodes(seriesMeta[0]?.node.dPt);
    if (points.length && sliceCount > 0 && sliceCount <= 16) {
      try {
        const byIdx = new Map<number, string>();
        for (const pt of points) {
          const idx = Number(attr(single(pt, "idx"), "val"));
          const spPr = optional(pt, "spPr");
          const color = spPr ? rgbFill(spPr) : undefined;
          if (
            !Number.isSafeInteger(idx) ||
            idx < 0 ||
            idx >= sliceCount ||
            !color ||
            byIdx.has(idx)
          )
            throw new Error("Invalid pie slice paint.");
          byIdx.set(idx, color);
        }
        if (byIdx.size === sliceCount) {
          const sliceColors = Array.from({ length: sliceCount }, (_, i) => byIdx.get(i)!);
          if (
            sliceColors.some(
              (c, i) => c !== DEFAULT_CHART_PALETTE[i % DEFAULT_CHART_PALETTE.length],
            )
          ) {
            chart.presentation = { ...chart.presentation, palette: sliceColors };
          }
        }
      } catch {
        warn("presentation.palette");
      }
    }
    for (const path of warned) report.add("style-omitted", "warning", `${chartPart}.${path}`);
    return;
  }

  const series = seriesMeta.map((entry) => entry.node);
  const actualColors: string[] = [];
  const sourceNames: string[] = [];
  let canRecoverColors = true;
  const perSeriesMetaColors: Array<string | undefined> = [];
  try {
    for (const [index, entry] of seriesMeta.entries()) {
      const item = entry.node;
      sourceNames.push(readSeriesDisplayName(item));
      const { color } = readSeriesMarkerAndStroke(chart, item, index, entry.drawType, () => {});
      if (!color) throw new Error("Unresolved native series color.");
      actualColors.push(color);
      perSeriesMetaColors.push(color);
      if (chart.type === "line") {
        const marker = optional(item, "marker");
        const markerShape = marker && optional(marker, "spPr");
        if (
          markerShape &&
          (rgbFill(markerShape) !== color ||
            (markerShape.ln !== undefined && rgbFill(single(markerShape, "ln")) !== color))
        )
          throw new Error("Independent marker paint.");
      }
    }
  } catch {
    canRecoverColors = false;
  }

  let usedExplicitSeriesColors = false;
  if (canRecoverColors) {
    const palette: string[] = [];
    const names = new Map<string, string>();
    let paletteCompatible = true;
    for (let i = 0; i < sourceNames.length; i++) {
      const name = sourceNames[i]!;
      const color = actualColors[i]!;
      if (name && names.has(name)) {
        if (names.get(name) !== color) {
          paletteCompatible = false;
          break;
        }
      } else {
        palette.push(color);
        if (name) names.set(name, color);
      }
    }
    if (paletteCompatible) {
      const defaultColors = resolveChartSeriesColors(
        sourceNames.map((name) => ({ name })),
        DEFAULT_CHART_PALETTE,
      );
      if (palette.length && actualColors.some((color, index) => color !== defaultColors[index]))
        chart.presentation = { ...chart.presentation, palette };
    } else if (chart.type !== "scatter" && (chart.range !== null || chart.source !== undefined)) {
      usedExplicitSeriesColors = true;
    } else {
      warn("presentation.palette");
    }
  } else {
    warn("presentation.palette");
  }

  if (chart.type === "line") {
    readNativeLineSeriesStyles(chart, series, warn);
    for (const [index, entry] of seriesMeta.entries()) {
      const color = usedExplicitSeriesColors ? perSeriesMetaColors[index] : undefined;
      if (entry.axis !== "secondary" && !color) continue;
      let targetId: string | undefined;
      if (chart.source !== undefined) targetId = chart.source.series[index]?.id;
      else if (chart.range) {
        const axis = chart.seriesBy === "rows" ? "row" : "column";
        const first =
          chart.range.start[axis] +
          Number(chart.seriesBy === "rows" ? chart.headerRow : chart.headerColumn);
        targetId = chart.rectangleSeries?.[chart.seriesBy]?.find(
          (binding) => binding.index === first + index,
        )?.id;
      }
      const existing = targetId
        ? chart.format?.series?.find((item) => item.id === targetId)
        : undefined;
      const patch: Omit<ChartSeriesFormat, "id"> = {
        ...(entry.axis === "secondary" ? { axis: "secondary" } : {}),
        ...(color ? { color } : {}),
      };
      if (existing) Object.assign(existing, patch);
      else assignSeriesFormat(chart, index, patch);
    }
  } else {
    for (const [index, entry] of seriesMeta.entries()) {
      const settings: Omit<ChartSeriesFormat, "id"> = {};
      if (chart.type === "combo") {
        if (entry.drawType === "line") {
          settings.drawType = "line";
          if (entry.smooth) settings.smooth = true;
          const lineInfo = readSeriesMarkerAndStroke(chart, entry.node, index, "line", warn);
          Object.assign(settings, lineInfo.settings);
        }
        if (entry.axis === "secondary") settings.axis = "secondary";
      } else {
        if (entry.axis === "secondary") settings.axis = "secondary";
        if (entry.drawType === "radar") {
          const radarInfo = readSeriesMarkerAndStroke(chart, entry.node, index, "radar", warn);
          if (radarInfo.settings.strokeWidth !== undefined)
            settings.strokeWidth = radarInfo.settings.strokeWidth;
          if (radarInfo.settings.markers === false) settings.markers = false;
        }
      }
      if (usedExplicitSeriesColors && perSeriesMetaColors[index])
        settings.color = perSeriesMetaColors[index];
      assignSeriesFormat(chart, index, settings);
    }
  }
  for (const path of warned) report.add("style-omitted", "warning", `${chartPart}.${path}`);
}
