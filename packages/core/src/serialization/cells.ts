import { normalizeCellImage } from "../cell-picture-frame.js";
import {
  createFormulaError,
  isFormulaErrorCode,
  type CellContent,
  type CellImage,
} from "../formula/types.js";
import { normalizeImageTransform, type ImageTransform } from "../image-transform.js";
import { normalizePictureProperties } from "../picture-properties.js";
import { normalizeCellSparkline, type CellSparkline } from "../sparklines.js";
import { normalizeCellStyle, type CellStyle } from "../style.js";
import { normalizeCellTextFontRuns } from "../text-font-runs.js";
import {
  normalizeCellHyperlink,
  normalizeCellNamedStyleBinding,
  normalizeCellNote,
  normalizeCellThreadedComments,
  type CellHyperlink,
  type CellNamedStyleBinding,
  type CellNote,
  type CellThreadedComment,
  type CellValue,
} from "../workbook.js";
import { asRecord, failSnapshot, parseAddress, type CellSnapshot } from "./schema.js";

function parseCellValue(value: unknown, path: string): Exclude<CellValue, null> {
  if (
    (typeof value === "number" && Number.isFinite(value)) ||
    typeof value === "boolean" ||
    typeof value === "string"
  ) {
    return value;
  }
  return failSnapshot(path, "Invalid literal value.");
}

function parseStyle(value: unknown, path: string): CellStyle {
  const record = asRecord(value, path);
  try {
    const style = normalizeCellStyle(record as CellStyle);
    if (!style) {
      return failSnapshot(path, "Expected at least one supported style property.");
    }
    return style;
  } catch (error) {
    return failSnapshot(path, error instanceof Error ? error.message : "Invalid cell style.");
  }
}

function parseCellContent(value: unknown, path: string): CellContent {
  const record = asRecord(value, path);
  if (
    Object.hasOwn(record, "fontRuns") &&
    (record.kind !== "literal" || typeof record.value !== "string")
  ) {
    return failSnapshot(path, "Font runs are only supported on string literal cell content.");
  }
  if (record.kind === "literal") {
    const literalValue = parseCellValue(record.value, `${path}.value`);
    if (typeof literalValue !== "string") return { kind: "literal", value: literalValue };
    try {
      const fontRuns = normalizeCellTextFontRuns(literalValue, record.fontRuns);
      return { kind: "literal", value: literalValue, ...(fontRuns ? { fontRuns } : {}) };
    } catch (error) {
      return failSnapshot(
        `${path}.fontRuns`,
        error instanceof Error ? error.message : "Invalid font runs.",
      );
    }
  }
  if (record.kind === "error") {
    const error = asRecord(record.error, `${path}.error`);
    if (error.kind !== "formula-error" || !isFormulaErrorCode(error.code)) {
      return failSnapshot(`${path}.error`, "Expected a typed formula error with a supported code.");
    }
    return { kind: "error", error: createFormulaError(error.code) };
  }
  if (record.kind === "formula") {
    const formula = asRecord(record.formula, `${path}.formula`);
    if (typeof formula.source !== "string" || !formula.source.startsWith("=")) {
      return failSnapshot(
        `${path}.formula.source`,
        "Expected a formula source beginning with '='.",
      );
    }
    return { kind: "formula", formula: { source: formula.source } };
  }
  if (record.kind === "image") {
    const image = asRecord(record.image, `${path}.image`);
    if ("frame" in image || "lockAspectRatio" in image) {
      try {
        return { kind: "image", image: normalizeCellImage(image as CellImage) };
      } catch (error) {
        return failSnapshot(
          `${path}.image`,
          error instanceof Error ? error.message : "Invalid cell picture.",
        );
      }
    }
    if (typeof image.assetId !== "string" || !image.assetId.trim()) {
      return failSnapshot(`${path}.image.assetId`, "Expected a non-empty string.");
    }
    if (typeof image.altText !== "string") {
      return failSnapshot(`${path}.image.altText`, "Expected a string.");
    }
    let transform: ImageTransform | undefined;
    if (Object.hasOwn(image, "transform")) {
      try {
        transform = normalizeImageTransform(image.transform as ImageTransform);
      } catch (error) {
        return failSnapshot(
          `${path}.image.transform`,
          error instanceof Error ? error.message : "Invalid image transform.",
        );
      }
    }
    let properties: ReturnType<typeof normalizePictureProperties>;
    try {
      properties = normalizePictureProperties(image);
    } catch (error) {
      return failSnapshot(
        `${path}.image`,
        error instanceof Error ? error.message : "Invalid picture properties.",
      );
    }
    return {
      kind: "image",
      image: {
        assetId: image.assetId,
        altText: image.altText,
        ...properties,
        ...(transform ? { transform } : {}),
      },
    };
  }
  return failSnapshot(`${path}.kind`, "Invalid cell content kind.");
}

export function parseCell(value: unknown, path: string): CellSnapshot {
  const record = asRecord(value, path);
  if (Object.hasOwn(record, "value")) {
    return failSnapshot(path, "Cells must use content, not legacy value.");
  }
  const hasContent = Object.hasOwn(record, "content");
  const hasStyle = Object.hasOwn(record, "style");
  const hasStyleReset = Object.hasOwn(record, "styleReset");
  const hasNamedStyle = Object.hasOwn(record, "namedStyle");
  const hasHyperlink = Object.hasOwn(record, "hyperlink");
  const hasSparkline = Object.hasOwn(record, "sparkline");
  const hasNote = Object.hasOwn(record, "note");
  const hasThreadedComments = Object.hasOwn(record, "threadedComments");
  if (hasStyleReset && record.styleReset !== true) {
    return failSnapshot(`${path}.styleReset`, "Expected true when present.");
  }
  if (
    !hasContent &&
    !hasStyle &&
    !hasStyleReset &&
    !hasNamedStyle &&
    !hasHyperlink &&
    !hasNote &&
    !hasThreadedComments &&
    !hasSparkline
  ) {
    return failSnapshot(path, "Expected content or style.");
  }
  let threadedComments: CellThreadedComment[] | undefined;
  if (hasThreadedComments) {
    try {
      threadedComments = normalizeCellThreadedComments(record.threadedComments);
    } catch (error) {
      return failSnapshot(
        `${path}.threadedComments`,
        error instanceof Error ? error.message : "Invalid threaded comments.",
      );
    }
  }
  return {
    address: parseAddress(record.address, `${path}.address`),
    ...(hasContent ? { content: parseCellContent(record.content, `${path}.content`) } : {}),
    ...(hasStyle ? { style: parseStyle(record.style, `${path}.style`) } : {}),
    ...(hasStyleReset ? { styleReset: true as const } : {}),
    ...(hasNamedStyle
      ? { namedStyle: normalizeCellNamedStyleBinding(record.namedStyle as CellNamedStyleBinding) }
      : {}),
    ...(hasHyperlink
      ? { hyperlink: normalizeCellHyperlink(record.hyperlink as CellHyperlink) }
      : {}),
    ...(hasSparkline
      ? { sparkline: normalizeCellSparkline(record.sparkline as CellSparkline) }
      : {}),
    ...(hasNote ? { note: normalizeCellNote(record.note as CellNote) } : {}),
    ...(threadedComments ? { threadedComments } : {}),
  };
}
