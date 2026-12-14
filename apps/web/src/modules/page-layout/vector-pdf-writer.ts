import { zlibSync } from "fflate";

const textEncoder = new TextEncoder();

export type PdfLineCap = "butt" | "round" | "square";

export type PdfTextAlign = "left" | "center" | "right";

export type PdfImageInput =
  | {
      kind: "jpeg";
      width: number;
      height: number;
      data: Uint8Array;
      colorSpace?: "DeviceRGB" | "DeviceGray";
    }
  | {
      kind: "rgb";
      width: number;
      height: number;
      data: Uint8Array;
    }
  | {
      kind: "rgba";
      width: number;
      height: number;
      data: Uint8Array;
    };

export type PdfDrawTextOptions = {
  text: string;
  /** X anchor in PDF points (origin at bottom-left, increasing right). */
  x: number;
  /** Baseline Y in PDF points (origin at bottom-left, increasing up). */
  y: number;
  fontSize: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  align?: PdfTextAlign;
  /** Visual clockwise rotation in degrees (matches Canvas2D rotate direction). */
  angleDeg?: number;
  /** Optional total text width in PDF points for right/center alignment. */
  measuredWidthPt?: number;
  /** Optional text measurement callback in PDF points for mixed-script run advances. */
  measureRunPt?: (
    text: string,
    font: { bold: boolean; italic: boolean; fontSize: number },
  ) => number;
  /** Fill opacity in [0, 1]. */
  opacity?: number;
};

export type PdfStrokeOptions = {
  color: string;
  lineWidth: number;
  dashArray?: readonly number[];
  lineCap?: PdfLineCap;
  opacity?: number;
};

export type PdfPageOptions = {
  widthPt: number;
  heightPt: number;
};

export type PdfWriterOptions = {
  title?: string;
  producer?: string;
  /**
   * Whether to zlib-compress page content streams. Defaults to false so generated
   * PDF vector operators remain lightweight and directly inspectable; raster image
   * streams always use FlateDecode or DCTDecode.
   */
  compressContentStreams?: boolean;
};

type StandardFontResourceKey = "F1" | "F2" | "F3" | "F4";
type FontResourceKey = StandardFontResourceKey | "FC1";

type RegisteredImage = {
  resourceName: string;
  objectId: number;
};

// Standard Helvetica AFM advance widths for ASCII 0x20..0x7E in 1/1000 em units.
const HELVETICA_ASCII_WIDTHS: readonly number[] = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
  611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
  222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

// Unicode -> WinAnsi byte mapping for Windows-1252 extensions in 0x80..0x9F.
const WIN_ANSI_EXTRA_MAP: Readonly<Record<number, number>> = {
  0x20ac: 0x80,
  0x201a: 0x82,
  0x0192: 0x83,
  0x201e: 0x84,
  0x2026: 0x85,
  0x2020: 0x86,
  0x2021: 0x87,
  0x02c6: 0x88,
  0x2030: 0x89,
  0x0160: 0x8a,
  0x2039: 0x8b,
  0x0152: 0x8c,
  0x017d: 0x8e,
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95,
  0x2013: 0x96,
  0x2014: 0x97,
  0x02dc: 0x98,
  0x2122: 0x99,
  0x0161: 0x9a,
  0x203a: 0x9b,
  0x0153: 0x9c,
  0x017e: 0x9e,
  0x0178: 0x9f,
};

function getWinAnsiByte(codePoint: number): number | undefined {
  if (codePoint >= 0x20 && codePoint <= 0x7e) return codePoint;
  if (codePoint >= 0xa0 && codePoint <= 0xff) return codePoint;
  return WIN_ANSI_EXTRA_MAP[codePoint];
}

function isWideGlyphCode(codePoint: number): boolean {
  return (
    (codePoint >= 0x2e80 && codePoint <= 0x9fff) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7af) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xff00 && codePoint <= 0xffef) ||
    codePoint > 0xffff
  );
}

/** Estimates text width in PDF points using Standard Helvetica metrics + 1em CJK advances. */
export function estimatePdfTextWidthPt(text: string, fontSize: number, bold = false): number {
  const scale = bold ? 1.04 : 1;
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x20 && code <= 0x7e) {
      units += (HELVETICA_ASCII_WIDTHS[code - 0x20] ?? 556) * scale;
    } else if (isWideGlyphCode(code)) {
      units += 1000;
    } else {
      units += 556 * scale;
    }
  }
  return (units / 1000) * fontSize;
}

/** Formats a finite number into clean PDF decimal syntax without scientific notation. */
export function formatPdfNumber(value: number): string {
  if (!Number.isFinite(value) || Math.abs(value) < 0.00005) return "0";
  const fixed = value.toFixed(4);
  if (!fixed.includes(".")) return fixed;
  const trimmed = fixed.replace(/\.?0+$/u, "");
  return trimmed === "-0" ? "0" : trimmed;
}

/** Encodes a WinAnsi-compatible string into a 7-bit-safe PDF literal string. */
export function encodePdfWinAnsiLiteral(text: string): string {
  let out = "(";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 32;
    const byte = getWinAnsiByte(code) ?? 32;
    if (byte === 0x28 || byte === 0x29 || byte === 0x5c) {
      out += `\\${String.fromCharCode(byte)}`;
    } else if (byte >= 0x20 && byte <= 0x7e) {
      out += String.fromCharCode(byte);
    } else {
      out += `\\${byte.toString(8).padStart(3, "0")}`;
    }
  }
  out += ")";
  return out;
}

/** Encodes arbitrary Unicode text into uppercase PDF UTF-16BE hex string syntax (`<...>`). */
export function encodePdfUtf16BeHex(text: string, includeBom = false): string {
  let hex = includeBom ? "FEFF" : "";
  for (let i = 0; i < text.length; i += 1) {
    hex += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
  }
  return `<${hex}>`;
}

function encodePdfTextDictValue(text: string): string {
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (getWinAnsiByte(code) === undefined) {
      return encodePdfUtf16BeHex(text, true);
    }
  }
  return encodePdfWinAnsiLiteral(text);
}

type EncodedTextRun = {
  kind: "winansi" | "utf16be";
  text: string;
};

function splitTextEncodingRuns(text: string): EncodedTextRun[] {
  const chars = Array.from(text);
  const kinds = chars.map((ch) => {
    const code = ch.codePointAt(0) ?? 32;
    return getWinAnsiByte(code) !== undefined ? ("winansi" as const) : ("utf16be" as const);
  });
  const runs: EncodedTextRun[] = [];
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i]!;
    let kind = kinds[i]!;
    if (
      ch === " " &&
      runs.at(-1)?.kind === "utf16be" &&
      i + 1 < chars.length &&
      kinds[i + 1] === "utf16be"
    ) {
      kind = "utf16be";
    }
    const last = runs.at(-1);
    if (last && last.kind === kind) {
      last.text += ch;
    } else {
      runs.push({ kind, text: ch });
    }
  }
  return runs;
}

export type ParsedPdfColor = Readonly<{
  r: number;
  g: number;
  b: number;
  a: number;
}>;

/** Parses CSS hex (`#rgb`, `#rrggbb`, `#rrggbbaa`) or `rgb()`/`rgba()` strings into `[0, 1]` channels. */
export function parsePdfColor(color: string): ParsedPdfColor {
  const normalized = color.trim().toLowerCase();
  if (!normalized || normalized === "transparent" || normalized === "none") {
    return { r: 0, g: 0, b: 0, a: 0 };
  }
  if (normalized === "white") return { r: 1, g: 1, b: 1, a: 1 };
  if (normalized === "black") return { r: 0, g: 0, b: 0, a: 1 };
  const hex6 = /^#([0-9a-f]{6})([0-9a-f]{2})?$/u.exec(normalized);
  if (hex6) {
    const hex = hex6[1]!;
    const alphaHex = hex6[2];
    return {
      r: parseInt(hex.slice(0, 2), 16) / 255,
      g: parseInt(hex.slice(2, 4), 16) / 255,
      b: parseInt(hex.slice(4, 6), 16) / 255,
      a: alphaHex ? parseInt(alphaHex, 16) / 255 : 1,
    };
  }
  const hex3 = /^#([0-9a-f]{3})([0-9a-f])?$/u.exec(normalized);
  if (hex3) {
    const h = hex3[1]!;
    const a = hex3[2];
    return {
      r: parseInt(h[0]! + h[0]!, 16) / 255,
      g: parseInt(h[1]! + h[1]!, 16) / 255,
      b: parseInt(h[2]! + h[2]!, 16) / 255,
      a: a ? parseInt(a + a, 16) / 255 : 1,
    };
  }
  const rgbMatch =
    /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/u.exec(
      normalized,
    );
  if (rgbMatch) {
    const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
    const alphaRaw = rgbMatch[4];
    const alpha = alphaRaw
      ? alphaRaw.endsWith("%")
        ? parseFloat(alphaRaw) / 100
        : parseFloat(alphaRaw)
      : 1;
    return {
      r: clamp01(parseFloat(rgbMatch[1]!) / 255),
      g: clamp01(parseFloat(rgbMatch[2]!) / 255),
      b: clamp01(parseFloat(rgbMatch[3]!) / 255),
      a: clamp01(alpha),
    };
  }
  return { r: 0, g: 0, b: 0, a: 1 };
}

class ByteBuilder {
  private readonly chunks: Uint8Array[] = [];
  private length = 0;

  get byteLength(): number {
    return this.length;
  }

  pushBytes(bytes: Uint8Array): void {
    if (bytes.byteLength === 0) return;
    this.chunks.push(bytes);
    this.length += bytes.byteLength;
  }

  pushAscii(text: string): void {
    if (!text) return;
    this.pushBytes(textEncoder.encode(text));
  }

  toUint8Array(): Uint8Array {
    const output = new Uint8Array(this.length);
    let offset = 0;
    for (const chunk of this.chunks) {
      output.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return output;
  }
}

type PdfIndirectObject =
  | { kind: "body"; body: string }
  | { kind: "stream"; dictEntries: string; data: Uint8Array };

function fastDataHash(data: Uint8Array): string {
  let hash = 2166136261;
  const step = Math.max(1, Math.floor(data.byteLength / 64));
  for (let i = 0; i < data.byteLength; i += step) {
    hash ^= data[i]!;
    hash = Math.imul(hash, 16777619);
  }
  return `${data.byteLength}:${hash >>> 0}`;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a === b) return true;
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export class VectorPdfPage {
  readonly widthPt: number;
  readonly heightPt: number;
  private readonly ops: string[] = [];
  private readonly usedFonts = new Set<FontResourceKey>();
  private readonly usedExtGStates = new Map<string, string>();
  private readonly usedImages = new Map<string, number>();
  private stateDepth = 0;
  private readonly document: VectorPdfDocument;

  constructor(document: VectorPdfDocument, options: PdfPageOptions) {
    if (
      !Number.isFinite(options.widthPt) ||
      !Number.isFinite(options.heightPt) ||
      options.widthPt <= 0 ||
      options.heightPt <= 0
    ) {
      throw new RangeError("PDF page dimensions must be positive finite numbers.");
    }
    this.document = document;
    this.widthPt = options.widthPt;
    this.heightPt = options.heightPt;
  }

  saveState(): void {
    this.ops.push("q");
    this.stateDepth += 1;
  }

  restoreState(): void {
    if (this.stateDepth <= 0) {
      throw new Error(
        "Unbalanced PDF graphics state: restoreState() without matching saveState().",
      );
    }
    this.ops.push("Q");
    this.stateDepth -= 1;
  }

  clipRect(x: number, y: number, width: number, height: number): void {
    const w = Math.max(0, width);
    const h = Math.max(0, height);
    this.ops.push(
      `${formatPdfNumber(x)} ${formatPdfNumber(y)} ${formatPdfNumber(w)} ${formatPdfNumber(h)} re W n`,
    );
  }

  setOpacity(opacity: number): void {
    const clamped = Math.max(0, Math.min(1, opacity));
    if (clamped >= 0.9999) return;
    const key = formatPdfNumber(clamped);
    let name = this.usedExtGStates.get(key);
    if (!name) {
      name = this.document.registerExtGState(key);
      this.usedExtGStates.set(key, name);
    }
    this.ops.push(`/${name} gs`);
  }

  fillRect(x: number, y: number, width: number, height: number, color: string, opacity = 1): void {
    if (width <= 0 || height <= 0) return;
    const parsed = parsePdfColor(color);
    const effectiveOpacity = opacity * parsed.a;
    if (effectiveOpacity <= 0) return;
    const needsState = effectiveOpacity < 0.9999;
    if (needsState) {
      this.saveState();
      this.setOpacity(effectiveOpacity);
    }
    this.ops.push(
      `${formatPdfNumber(parsed.r)} ${formatPdfNumber(parsed.g)} ${formatPdfNumber(parsed.b)} rg`,
    );
    this.ops.push(
      `${formatPdfNumber(x)} ${formatPdfNumber(y)} ${formatPdfNumber(width)} ${formatPdfNumber(height)} re f`,
    );
    if (needsState) this.restoreState();
  }

  fillPolygon(points: ReadonlyArray<{ x: number; y: number }>, color: string, opacity = 1): void {
    if (points.length < 3) return;
    const parsed = parsePdfColor(color);
    const effectiveOpacity = opacity * parsed.a;
    if (effectiveOpacity <= 0) return;
    const needsState = effectiveOpacity < 0.9999;
    if (needsState) {
      this.saveState();
      this.setOpacity(effectiveOpacity);
    }
    this.ops.push(
      `${formatPdfNumber(parsed.r)} ${formatPdfNumber(parsed.g)} ${formatPdfNumber(parsed.b)} rg`,
    );
    const first = points[0]!;
    this.ops.push(`${formatPdfNumber(first.x)} ${formatPdfNumber(first.y)} m`);
    for (let i = 1; i < points.length; i += 1) {
      const point = points[i]!;
      this.ops.push(`${formatPdfNumber(point.x)} ${formatPdfNumber(point.y)} l`);
    }
    this.ops.push("h f");
    if (needsState) this.restoreState();
  }

  fillCircle(cx: number, cy: number, radius: number, color: string, opacity = 1): void {
    if (radius <= 0) return;
    const parsed = parsePdfColor(color);
    const effectiveOpacity = opacity * parsed.a;
    if (effectiveOpacity <= 0) return;
    const needsState = effectiveOpacity < 0.9999;
    if (needsState) {
      this.saveState();
      this.setOpacity(effectiveOpacity);
    }
    const k = 0.5522847498 * radius;
    this.ops.push(
      `${formatPdfNumber(parsed.r)} ${formatPdfNumber(parsed.g)} ${formatPdfNumber(parsed.b)} rg`,
    );
    this.ops.push(`${formatPdfNumber(cx + radius)} ${formatPdfNumber(cy)} m`);
    this.ops.push(
      `${formatPdfNumber(cx + radius)} ${formatPdfNumber(cy + k)} ${formatPdfNumber(cx + k)} ${formatPdfNumber(cy + radius)} ${formatPdfNumber(cx)} ${formatPdfNumber(cy + radius)} c`,
    );
    this.ops.push(
      `${formatPdfNumber(cx - k)} ${formatPdfNumber(cy + radius)} ${formatPdfNumber(cx - radius)} ${formatPdfNumber(cy + k)} ${formatPdfNumber(cx - radius)} ${formatPdfNumber(cy)} c`,
    );
    this.ops.push(
      `${formatPdfNumber(cx - radius)} ${formatPdfNumber(cy - k)} ${formatPdfNumber(cx - k)} ${formatPdfNumber(cy - radius)} ${formatPdfNumber(cx)} ${formatPdfNumber(cy - radius)} c`,
    );
    this.ops.push(
      `${formatPdfNumber(cx + k)} ${formatPdfNumber(cy - radius)} ${formatPdfNumber(cx + radius)} ${formatPdfNumber(cy - k)} ${formatPdfNumber(cx + radius)} ${formatPdfNumber(cy)} c`,
    );
    this.ops.push("h f");
    if (needsState) this.restoreState();
  }

  private applyStrokeStyle(options: PdfStrokeOptions): ParsedPdfColor | undefined {
    const parsed = parsePdfColor(options.color);
    const effectiveOpacity = (options.opacity ?? 1) * parsed.a;
    if (effectiveOpacity <= 0 || options.lineWidth <= 0) return undefined;
    if (effectiveOpacity < 0.9999) this.setOpacity(effectiveOpacity);
    this.ops.push(`${formatPdfNumber(options.lineWidth)} w`);
    const capCode = options.lineCap === "round" ? 1 : options.lineCap === "square" ? 2 : 0;
    this.ops.push(`${capCode} J`);
    if (options.dashArray && options.dashArray.length > 0) {
      // PDF does not allow all-zero dash patterns or zero-length visible dashes with butt cap.
      const normalized = options.dashArray.map((v, idx) =>
        v === 0 && idx % 2 === 0 && options.lineCap === "round" ? 0.001 : Math.max(0, v),
      );
      this.ops.push(`[${normalized.map(formatPdfNumber).join(" ")}] 0 d`);
    } else {
      this.ops.push("[] 0 d");
    }
    this.ops.push(
      `${formatPdfNumber(parsed.r)} ${formatPdfNumber(parsed.g)} ${formatPdfNumber(parsed.b)} RG`,
    );
    return parsed;
  }

  strokeRect(x: number, y: number, width: number, height: number, options: PdfStrokeOptions): void {
    if (width < 0 || height < 0) return;
    this.saveState();
    try {
      if (!this.applyStrokeStyle(options)) return;
      this.ops.push(
        `${formatPdfNumber(x)} ${formatPdfNumber(y)} ${formatPdfNumber(width)} ${formatPdfNumber(height)} re S`,
      );
    } finally {
      this.restoreState();
    }
  }

  strokeLine(x1: number, y1: number, x2: number, y2: number, options: PdfStrokeOptions): void {
    this.strokeLines([{ x1, y1, x2, y2 }], options);
  }

  strokeLines(
    segments: ReadonlyArray<{ x1: number; y1: number; x2: number; y2: number }>,
    options: PdfStrokeOptions,
  ): void {
    if (segments.length === 0) return;
    this.saveState();
    try {
      if (!this.applyStrokeStyle(options)) return;
      for (const segment of segments) {
        this.ops.push(
          `${formatPdfNumber(segment.x1)} ${formatPdfNumber(segment.y1)} m ${formatPdfNumber(segment.x2)} ${formatPdfNumber(segment.y2)} l`,
        );
      }
      this.ops.push("S");
    } finally {
      this.restoreState();
    }
  }

  strokePolyline(points: ReadonlyArray<{ x: number; y: number }>, options: PdfStrokeOptions): void {
    if (points.length < 2) return;
    this.saveState();
    try {
      if (!this.applyStrokeStyle(options)) return;
      const first = points[0]!;
      this.ops.push(`${formatPdfNumber(first.x)} ${formatPdfNumber(first.y)} m`);
      for (let i = 1; i < points.length; i += 1) {
        const point = points[i]!;
        this.ops.push(`${formatPdfNumber(point.x)} ${formatPdfNumber(point.y)} l`);
      }
      this.ops.push("S");
    } finally {
      this.restoreState();
    }
  }

  drawText(options: PdfDrawTextOptions): void {
    if (!options.text || !Number.isFinite(options.fontSize) || options.fontSize <= 0) return;
    const parsed = parsePdfColor(options.color ?? "#000000");
    const effectiveOpacity = (options.opacity ?? 1) * parsed.a;
    if (effectiveOpacity <= 0) return;

    const bold = Boolean(options.bold);
    const italic = Boolean(options.italic);
    const standardFont: StandardFontResourceKey =
      bold && italic ? "F4" : bold ? "F2" : italic ? "F3" : "F1";
    const runs = splitTextEncodingRuns(options.text);
    if (runs.length === 0) return;

    const rawWidths = runs.map((run) =>
      options.measureRunPt
        ? options.measureRunPt(run.text, { bold, italic, fontSize: options.fontSize })
        : estimatePdfTextWidthPt(run.text, options.fontSize, bold),
    );
    const rawTotal = rawWidths.reduce((sum, w) => sum + w, 0);
    const totalWidthPt = options.measuredWidthPt ?? rawTotal;
    const advanceScale =
      options.measuredWidthPt !== undefined && rawTotal > 0
        ? options.measuredWidthPt / rawTotal
        : 1;

    const alignOffset =
      options.align === "right"
        ? -totalWidthPt
        : options.align === "center"
          ? -totalWidthPt / 2
          : 0;

    const angleRad = ((options.angleDeg ?? 0) * Math.PI) / 180;
    const cosA = Math.cos(angleRad);
    const sinA = Math.sin(angleRad);
    const aStr = formatPdfNumber(cosA);
    const bStr = formatPdfNumber(-sinA);
    const cStr = formatPdfNumber(sinA);
    const dStr = formatPdfNumber(cosA);

    const needsState = effectiveOpacity < 0.9999;
    if (needsState) {
      this.saveState();
      this.setOpacity(effectiveOpacity);
    }

    this.ops.push(
      `${formatPdfNumber(parsed.r)} ${formatPdfNumber(parsed.g)} ${formatPdfNumber(parsed.b)} rg`,
    );
    this.ops.push("BT");

    let cursor = alignOffset;
    for (let i = 0; i < runs.length; i += 1) {
      const run = runs[i]!;
      const fontKey: FontResourceKey = run.kind === "winansi" ? standardFont : "FC1";
      this.usedFonts.add(fontKey);
      this.document.markFontUsed(fontKey);

      const tx = options.x + cursor * cosA;
      const ty = options.y - cursor * sinA;
      const encoded =
        run.kind === "winansi" ? encodePdfWinAnsiLiteral(run.text) : encodePdfUtf16BeHex(run.text);

      this.ops.push(`/${fontKey} ${formatPdfNumber(options.fontSize)} Tf`);
      this.ops.push(
        `${aStr} ${bStr} ${cStr} ${dStr} ${formatPdfNumber(tx)} ${formatPdfNumber(ty)} Tm`,
      );
      this.ops.push(`${encoded} Tj`);

      cursor += (rawWidths[i] ?? 0) * advanceScale;
    }

    this.ops.push("ET");
    if (needsState) this.restoreState();
  }

  drawImage(
    image: PdfImageInput,
    x: number,
    y: number,
    width: number,
    height: number,
    opacity = 1,
  ): void {
    if (width <= 0 || height <= 0 || opacity <= 0) return;
    const registered = this.document.registerImage(image);
    this.usedImages.set(registered.resourceName, registered.objectId);
    this.saveState();
    try {
      if (opacity < 0.9999) this.setOpacity(opacity);
      this.ops.push(
        `${formatPdfNumber(width)} 0 0 ${formatPdfNumber(height)} ${formatPdfNumber(x)} ${formatPdfNumber(y)} cm`,
      );
      this.ops.push(`/${registered.resourceName} Do`);
    } finally {
      this.restoreState();
    }
  }

  /** @internal */
  buildContentAndResources(
    fontObjectIds: ReadonlyMap<FontResourceKey, number>,
    extGStateObjectIds: ReadonlyMap<string, number>,
  ): { contentBytes: Uint8Array; resourcesDict: string } {
    while (this.stateDepth > 0) {
      this.ops.push("Q");
      this.stateDepth -= 1;
    }
    const contentString = this.ops.join("\n");
    const rawBytes = textEncoder.encode(contentString);
    const contentBytes = this.document.compressContentStreams ? zlibSync(rawBytes) : rawBytes;

    const resourceEntries: string[] = [];
    if (this.usedFonts.size > 0) {
      const fontPairs = [...this.usedFonts]
        .sort()
        .map((key) => `/${key} ${fontObjectIds.get(key)!} 0 R`)
        .join(" ");
      resourceEntries.push(`/Font << ${fontPairs} >>`);
    }
    if (this.usedExtGStates.size > 0) {
      const gsPairs = [...this.usedExtGStates.values()]
        .sort()
        .map((name) => `/${name} ${extGStateObjectIds.get(name)!} 0 R`)
        .join(" ");
      resourceEntries.push(`/ExtGState << ${gsPairs} >>`);
    }
    if (this.usedImages.size > 0) {
      const imPairs = [...this.usedImages.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, id]) => `/${name} ${id} 0 R`)
        .join(" ");
      resourceEntries.push(`/XObject << ${imPairs} >>`);
    }

    return {
      contentBytes,
      resourcesDict: `<< ${resourceEntries.join(" ")} >>`,
    };
  }
}

export class VectorPdfDocument {
  readonly compressContentStreams: boolean;
  private readonly title?: string;
  private readonly producer: string;
  private readonly pages: VectorPdfPage[] = [];
  private readonly objects: PdfIndirectObject[] = [
    { kind: "body", body: "" },
    { kind: "body", body: "" },
  ];
  private readonly usedFonts = new Set<FontResourceKey>();
  private readonly extGStates = new Map<string, { name: string; objectId: number }>();
  private readonly registeredImages: Array<{
    keyHash: string;
    kind: PdfImageInput["kind"];
    width: number;
    height: number;
    data: Uint8Array;
    registered: RegisteredImage;
  }> = [];

  constructor(options: PdfWriterOptions = {}) {
    this.compressContentStreams = Boolean(options.compressContentStreams);
    this.title = options.title;
    this.producer = options.producer ?? "SheetCraft Vector PDF Writer";
  }

  addPage(options: PdfPageOptions): VectorPdfPage {
    const page = new VectorPdfPage(this, options);
    this.pages.push(page);
    return page;
  }

  get pageCount(): number {
    return this.pages.length;
  }

  /** @internal */
  markFontUsed(key: FontResourceKey): void {
    this.usedFonts.add(key);
  }

  /** @internal */
  registerExtGState(opacityKey: string): string {
    const existing = this.extGStates.get(opacityKey);
    if (existing) return existing.name;
    const name = `GS${this.extGStates.size + 1}`;
    const objectId = this.allocateObject({
      kind: "body",
      body: `<< /Type /ExtGState /ca ${opacityKey} /CA ${opacityKey} >>`,
    });
    this.extGStates.set(opacityKey, { name, objectId });
    return name;
  }

  /** @internal */
  registerImage(image: PdfImageInput): RegisteredImage {
    if (
      !Number.isInteger(image.width) ||
      !Number.isInteger(image.height) ||
      image.width <= 0 ||
      image.height <= 0
    ) {
      throw new RangeError("PDF image dimensions must be positive integers.");
    }
    const keyHash = fastDataHash(image.data);
    const existing = this.registeredImages.find(
      (entry) =>
        entry.kind === image.kind &&
        entry.width === image.width &&
        entry.height === image.height &&
        entry.keyHash === keyHash &&
        bytesEqual(entry.data, image.data),
    );
    if (existing) return existing.registered;

    const resourceName = `Im${this.registeredImages.length + 1}`;
    let objectId: number;

    if (image.kind === "jpeg") {
      if (image.data.byteLength === 0) {
        throw new RangeError("PDF JPEG image payload cannot be empty.");
      }
      const colorSpace = image.colorSpace ?? "DeviceRGB";
      objectId = this.allocateObject({
        kind: "stream",
        dictEntries: `/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /${colorSpace} /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.data.byteLength}`,
        data: image.data,
      });
    } else if (image.kind === "rgb") {
      const expected = image.width * image.height * 3;
      if (image.data.byteLength !== expected) {
        throw new RangeError(`Expected ${expected} RGB bytes, received ${image.data.byteLength}.`);
      }
      const compressed = zlibSync(image.data);
      objectId = this.allocateObject({
        kind: "stream",
        dictEntries: `/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.byteLength}`,
        data: compressed,
      });
    } else {
      const pixelCount = image.width * image.height;
      const expected = pixelCount * 4;
      if (image.data.byteLength !== expected) {
        throw new RangeError(`Expected ${expected} RGBA bytes, received ${image.data.byteLength}.`);
      }
      const rgb = new Uint8Array(pixelCount * 3);
      const alpha = new Uint8Array(pixelCount);
      let hasTransparency = false;
      for (let i = 0; i < pixelCount; i += 1) {
        const src = i * 4;
        const dst = i * 3;
        rgb[dst] = image.data[src]!;
        rgb[dst + 1] = image.data[src + 1]!;
        rgb[dst + 2] = image.data[src + 2]!;
        const a = image.data[src + 3]!;
        alpha[i] = a;
        if (a < 255) hasTransparency = true;
      }
      const compressedRgb = zlibSync(rgb);
      let smaskRef = "";
      if (hasTransparency) {
        const compressedAlpha = zlibSync(alpha);
        const smaskId = this.allocateObject({
          kind: "stream",
          dictEntries: `/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressedAlpha.byteLength}`,
          data: compressedAlpha,
        });
        smaskRef = ` /SMask ${smaskId} 0 R`;
      }
      objectId = this.allocateObject({
        kind: "stream",
        dictEntries: `/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode${smaskRef} /Length ${compressedRgb.byteLength}`,
        data: compressedRgb,
      });
    }

    const registered = { resourceName, objectId };
    this.registeredImages.push({
      keyHash,
      kind: image.kind,
      width: image.width,
      height: image.height,
      data: image.data,
      registered,
    });
    return registered;
  }

  private allocateObject(obj: PdfIndirectObject): number {
    this.objects.push(obj);
    return this.objects.length;
  }

  private allocateFontObjects(targetObjects: PdfIndirectObject[]): Map<FontResourceKey, number> {
    const push = (obj: PdfIndirectObject): number => {
      targetObjects.push(obj);
      return targetObjects.length;
    };
    const ids = new Map<FontResourceKey, number>();
    const standardNames: Record<StandardFontResourceKey, string> = {
      F1: "Helvetica",
      F2: "Helvetica-Bold",
      F3: "Helvetica-Oblique",
      F4: "Helvetica-BoldOblique",
    };
    for (const key of ["F1", "F2", "F3", "F4"] as const) {
      if (!this.usedFonts.has(key)) continue;
      ids.set(
        key,
        push({
          kind: "body",
          body: `<< /Type /Font /Subtype /Type1 /BaseFont /${standardNames[key]} /Encoding /WinAnsiEncoding >>`,
        }),
      );
    }
    if (this.usedFonts.has("FC1")) {
      const descriptorId = push({
        kind: "body",
        body: "<< /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [-250 -143 600 857] /ItalicAngle 0 /Ascent 857 /Descent -143 /CapHeight 857 /StemV 80 >>",
      });
      const cidFontId = push({
        kind: "body",
        body: `<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /FontDescriptor ${descriptorId} 0 R /DW 1000 >>`,
      });
      const type0Id = push({
        kind: "body",
        body: `<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UTF16-H /DescendantFonts [${cidFontId} 0 R] >>`,
      });
      ids.set("FC1", type0Id);
    }
    return ids;
  }

  finalize(): Uint8Array {
    if (this.pages.length === 0) {
      throw new Error("Cannot generate a PDF document with zero pages.");
    }

    // Start from Catalog (1), Pages (2), and registered resources without mutating them.
    const finalObjects: PdfIndirectObject[] = [...this.objects];
    const catalogId = 1;
    const pagesId = 2;

    const extGStateIds = new Map<string, number>();
    for (const entry of this.extGStates.values()) {
      extGStateIds.set(entry.name, entry.objectId);
    }

    const fontObjectIds = this.allocateFontObjects(finalObjects);

    const pageObjectIds: number[] = [];
    for (const page of this.pages) {
      const { contentBytes, resourcesDict } = page.buildContentAndResources(
        fontObjectIds,
        extGStateIds,
      );
      const filterEntry = this.compressContentStreams ? " /Filter /FlateDecode" : "";
      finalObjects.push({
        kind: "stream",
        dictEntries: `/Length ${contentBytes.byteLength}${filterEntry}`,
        data: contentBytes,
      });
      const contentId = finalObjects.length;

      finalObjects.push({
        kind: "body",
        body: `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${formatPdfNumber(page.widthPt)} ${formatPdfNumber(page.heightPt)}] /Resources ${resourcesDict} /Contents ${contentId} 0 R >>`,
      });
      pageObjectIds.push(finalObjects.length);
    }

    let infoId: number | undefined;
    if (this.title || this.producer) {
      const infoParts: string[] = [];
      if (this.title) infoParts.push(`/Title ${encodePdfTextDictValue(this.title)}`);
      if (this.producer) infoParts.push(`/Producer ${encodePdfTextDictValue(this.producer)}`);
      finalObjects.push({
        kind: "body",
        body: `<< ${infoParts.join(" ")} >>`,
      });
      infoId = finalObjects.length;
    }

    finalObjects[catalogId - 1] = {
      kind: "body",
      body: `<< /Type /Catalog /Pages ${pagesId} 0 R >>`,
    };
    finalObjects[pagesId - 1] = {
      kind: "body",
      body: `<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageObjectIds.length} >>`,
    };

    const builder = new ByteBuilder();
    builder.pushAscii("%PDF-1.4\n");
    builder.pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    const offsets: number[] = Array.from({ length: finalObjects.length + 1 }, () => 0);
    for (let i = 0; i < finalObjects.length; i += 1) {
      const id = i + 1;
      const obj = finalObjects[i]!;
      offsets[id] = builder.byteLength;
      builder.pushAscii(`${id} 0 obj\n`);
      if (obj.kind === "body") {
        builder.pushAscii(obj.body);
      } else {
        builder.pushAscii(`<< ${obj.dictEntries} >>\nstream\n`);
        builder.pushBytes(obj.data);
        builder.pushAscii("\nendstream");
      }
      builder.pushAscii("\nendobj\n");
    }

    const xrefOffset = builder.byteLength;
    builder.pushAscii(`xref\n0 ${finalObjects.length + 1}\n`);
    builder.pushAscii("0000000000 65535 f \n");
    for (let id = 1; id <= finalObjects.length; id += 1) {
      builder.pushAscii(`${String(offsets[id]!).padStart(10, "0")} 00000 n \n`);
    }

    builder.pushAscii(
      `trailer\n<< /Size ${finalObjects.length + 1} /Root ${catalogId} 0 R${infoId ? ` /Info ${infoId} 0 R` : ""} >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
    );

    return builder.toUint8Array();
  }
}

export function createVectorPdfWriter(options?: PdfWriterOptions): VectorPdfDocument {
  return new VectorPdfDocument(options);
}
