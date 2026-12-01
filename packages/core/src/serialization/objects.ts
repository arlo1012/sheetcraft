import { readChartComboFeature } from "../chart-combo.js";
import { WorkbookDomainError } from "../errors.js";
import { normalizeImageTransform, type ImageTransform } from "../image-transform.js";
import { readPictureDataArray } from "../picture-data-array.js";
import { isPictureGroup } from "../picture-group.js";
import { normalizePictureObject, type PictureObject } from "../picture-object.js";
import { normalizePictureProperties } from "../picture-properties.js";
import {
  MAX_SHAPE_GROUP_DEPTH,
  MAX_SHAPE_GROUP_NODES,
  normalizeShapeGroup3d,
  normalizeShapeGroupEffects,
  type ShapeGroupDrawing,
} from "../shape-group.js";
import { SHAPE_TEXT_CHARACTER_LIMITS } from "../shape-text-character-runs.js";
import { normalizeSheetDrawings, type SheetDrawing } from "../sheet-drawings.js";
import type { FloatingImage } from "../workbook.js";
import { asRecord, failSnapshot, parseAddress, type UnknownRecord } from "./schema.js";

function assertOwnDataField(
  object: UnknownRecord,
  key: string,
  path: string,
  reason: string,
): PropertyDescriptor | undefined {
  if (!(key in object)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (!descriptor || !("value" in descriptor)) {
    return failSnapshot(path, reason);
  }
  return descriptor;
}

function isShapeGroupTag(value: UnknownRecord, path: string): boolean {
  const field = Object.getOwnPropertyDescriptor(value, "kind");
  if (field && !("value" in field)) {
    return failSnapshot(`${path}.kind`, "Drawing kind must be an own data field, not an accessor.");
  }
  if (!field && "kind" in value) {
    return failSnapshot(`${path}.kind`, "Drawing kind must be an own data field.");
  }
  return field?.value === "shapeGroup";
}

function validateDrawingNode(value: unknown, path: string): void {
  const seen = new Set<object>();
  const pending: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  let count = 0;

  try {
    while (pending.length > 0) {
      const entry = pending.pop()!;
      if (entry.depth > MAX_SHAPE_GROUP_DEPTH) {
        throw new RangeError("Shape group nesting budget exceeded.");
      }
      if (!entry.value || typeof entry.value !== "object") {
        throw new TypeError("Invalid shape group node.");
      }
      if (seen.has(entry.value)) {
        throw new TypeError("Cyclic or shared shape group ownership.");
      }
      seen.add(entry.value);
      count += 1;
      if (count > MAX_SHAPE_GROUP_NODES) {
        throw new RangeError("Shape group ownership budget exceeded.");
      }

      const node = entry.value as UnknownRecord;
      const kindField = assertOwnDataField(
        node,
        "kind",
        `${path}.kind`,
        "Drawing kind must be an own data field, not an accessor.",
      );
      const drawingKind = kindField?.value;

      if ("chart" in node) {
        const chartField = assertOwnDataField(
          node,
          "chart",
          `${path}.chart`,
          "Chart payloads must be own data fields, not accessors.",
        );
        if (chartField?.value && typeof chartField.value === "object") {
          const chart = chartField.value as UnknownRecord;
          for (const key of ["format", "source", "elements"] as const) {
            if (key in chart) {
              if (drawingKind !== "chart") {
                return failSnapshot(
                  `${path}.chart.${key}`,
                  `Chart ${key} requires an own chart drawing kind.`,
                );
              }
              assertOwnDataField(
                chart,
                key,
                `${path}.chart.${key}`,
                `Chart ${key} must be an own data field.`,
              );
            }
          }
          readChartComboFeature(chart);
          if ("seriesFilter" in chart && ("dataCache" in chart || "pivotTableId" in chart)) {
            return failSnapshot(
              `${path}.chart.seriesFilter`,
              "Chart series filters reject competing PivotTable or cache source ownership.",
            );
          }
        }
      }

      for (const key of ["equationFlipX", "equationFlipY"] as const) {
        if (!(key in node)) continue;
        const field = assertOwnDataField(
          node,
          key,
          `${path}.${key}`,
          "Equation flips require Equation-only sparse true data fields.",
        );
        if (field?.value !== true || drawingKind !== "equation") {
          return failSnapshot(
            `${path}.${key}`,
            "Equation flips require Equation-only sparse true data fields.",
          );
        }
      }

      if (drawingKind === "equation") {
        for (const key of ["shapeFrame", "shapeProperties"] as const) {
          assertOwnDataField(
            node,
            key,
            `${path}.${key}`,
            "Equation placement must use own data fields.",
          );
        }
      }

      assertOwnDataField(
        node,
        "equationDocument",
        `${path}.equationDocument`,
        "Equation documents must be own data fields.",
      );
      assertOwnDataField(
        node,
        "textReference",
        `${path}.textReference`,
        "Text box references must be own data fields.",
      );

      const textField = Object.getOwnPropertyDescriptor(node, "shapeText");
      const textModel = textField && "value" in textField ? textField.value : undefined;
      if (textModel && typeof textModel === "object") {
        const runsField = Object.getOwnPropertyDescriptor(textModel, "characterRuns");
        const rawRuns = runsField && "value" in runsField ? runsField.value : undefined;
        if (Array.isArray(rawRuns)) {
          readPictureDataArray(
            rawRuns,
            "snapshot shape character runs",
            SHAPE_TEXT_CHARACTER_LIMITS.runs,
          );
        }
      }

      if ("group3d" in node) {
        const group3dField = assertOwnDataField(
          node,
          "group3d",
          path,
          "Shape group 3D must be an own data field, not an accessor.",
        );
        if (!isShapeGroupTag(node, path)) {
          return failSnapshot(path, "Shape group 3D requires a genuine group owner.");
        }
        normalizeShapeGroup3d(group3dField?.value);
      }

      if ("shapeStyle" in node && !kindField) {
        return failSnapshot(path, "Shape body styles require an own data drawing kind.");
      }
      if (drawingKind === "textBox") {
        assertOwnDataField(
          node,
          "shapeStyle",
          path,
          "Text box body styles must be own data fields.",
        );
      }

      if (!isShapeGroupTag(node, path)) continue;
      if ("groupEffects" in node) {
        const effectsField = assertOwnDataField(
          node,
          "groupEffects",
          `${path}.groupEffects`,
          "Shape group effects must be an own data field, not an accessor.",
        );
        normalizeShapeGroupEffects(effectsField?.value);
      }

      const membersField = assertOwnDataField(
        node,
        "members",
        path,
        "Shape group members must be own data fields, not accessors.",
      );
      if (!membersField) {
        throw new TypeError("Shape group members must be an array.");
      }
      const children = readPictureDataArray(
        membersField.value as readonly unknown[],
        "snapshot shape group members",
        MAX_SHAPE_GROUP_NODES,
      );
      if (seen.has(membersField.value as object)) {
        throw new TypeError("Cyclic or shared shape group ownership.");
      }
      seen.add(membersField.value as object);
      if (count + pending.length + children.length > MAX_SHAPE_GROUP_NODES) {
        throw new RangeError("Shape group ownership budget exceeded.");
      }
      for (const child of children) {
        pending.push({ value: child, depth: entry.depth + 1 });
      }
    }
  } catch (error) {
    if (error instanceof WorkbookDomainError) throw error;
    return failSnapshot(path, error instanceof Error ? error.message : "Invalid drawing object.");
  }
}

export function parseDrawingsSnapshot(rawDrawings: unknown[], path: string): SheetDrawing[] {
  for (const [index, drawing] of rawDrawings.entries()) {
    validateDrawingNode(asRecord(drawing, `${path}[${index}]`), `${path}[${index}]`);
  }
  try {
    return normalizeSheetDrawings(rawDrawings as SheetDrawing[]);
  } catch (error) {
    if (error instanceof WorkbookDomainError) throw error;
    return failSnapshot(path, error instanceof Error ? error.message : "Invalid drawings.");
  }
}

export function parseShapeGroupEffectsSnapshot(
  drawing: ShapeGroupDrawing,
  path: string,
): ShapeGroupDrawing["groupEffects"] {
  try {
    return normalizeShapeGroupEffects(drawing.groupEffects);
  } catch (error) {
    return failSnapshot(
      path,
      error instanceof Error ? error.message : "Invalid shape group effects.",
    );
  }
}

export function parseFloatingImage(value: unknown, path: string): FloatingImage {
  const record = asRecord(value, path);
  if (isPictureGroup(record)) {
    try {
      return normalizePictureObject(record);
    } catch (error) {
      return failSnapshot(
        path,
        error instanceof Error ? error.message : "Invalid owned picture group.",
      );
    }
  }
  if ("frame" in record) {
    const frameField = assertOwnDataField(
      record,
      "frame",
      `${path}.frame`,
      "Picture frame must be an own data field, not an accessor.",
    );
    if (frameField?.value && typeof frameField.value === "object") {
      assertOwnDataField(
        frameField.value as UnknownRecord,
        "anchor",
        `${path}.frame.anchor`,
        "Picture anchor must be an own data field, not an accessor.",
      );
    }
    try {
      return normalizePictureObject(record as unknown as PictureObject);
    } catch (error) {
      return failSnapshot(path, error instanceof Error ? error.message : "Invalid framed picture.");
    }
  }
  if (typeof record.id !== "string" || !record.id.trim()) {
    return failSnapshot(`${path}.id`, "Expected a non-empty string.");
  }
  if (typeof record.assetId !== "string" || !record.assetId.trim()) {
    return failSnapshot(`${path}.assetId`, "Expected a non-empty string.");
  }
  if (typeof record.altText !== "string") {
    return failSnapshot(`${path}.altText`, "Expected a string.");
  }
  const finite = (candidate: unknown, field: string): number => {
    if (typeof candidate !== "number" || !Number.isFinite(candidate)) {
      return failSnapshot(`${path}.${field}`, "Expected a finite number.");
    }
    return candidate;
  };
  let transform: ImageTransform | undefined;
  if (Object.hasOwn(record, "transform")) {
    try {
      transform = normalizeImageTransform(record.transform as ImageTransform);
    } catch (error) {
      return failSnapshot(
        `${path}.transform`,
        error instanceof Error ? error.message : "Invalid image transform.",
      );
    }
  }
  let properties: ReturnType<typeof normalizePictureProperties>;
  try {
    properties = normalizePictureProperties(record);
  } catch (error) {
    return failSnapshot(
      path,
      error instanceof Error ? error.message : "Invalid picture properties.",
    );
  }
  return {
    id: record.id,
    assetId: record.assetId,
    altText: record.altText,
    ...properties,
    anchor: parseAddress(record.anchor, `${path}.anchor`),
    offsetX: finite(record.offsetX, "offsetX"),
    offsetY: finite(record.offsetY, "offsetY"),
    width: finite(record.width, "width"),
    height: finite(record.height, "height"),
    ...(transform ? { transform } : {}),
    ...(record.hidden !== undefined ? { hidden: record.hidden as boolean } : {}),
    ...(record.groupId !== undefined ? { groupId: record.groupId as string } : {}),
    ...(record.lockAspectRatio !== undefined
      ? { lockAspectRatio: record.lockAspectRatio as boolean }
      : {}),
  };
}
