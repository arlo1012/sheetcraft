import { normalizeEquationFlipState } from "@sheetcraft/core/equation-flip";
import { normalizeEquationDocument } from "@sheetcraft/core/equation-document";
import type { SheetDrawing } from "@sheetcraft/core/sheet-drawings";
import { traverseShapeGroup, type ShapeGroupChild } from "@sheetcraft/core/shape-group";

export type EquationSourceCarrier = SheetDrawing | ShapeGroupChild;

/** Generic geometry/collection preparation cannot perform the Equation editor's
 * deliberate source conversion or replace its authoritative mathematical tree. */
export function assertEquationSourcePreserved(
  before: EquationSourceCarrier,
  after: EquationSourceCarrier,
): void {
  if (before.kind !== "equation") return;
  if (after.kind !== "equation")
    throw new TypeError("An equation operation must retain its source kind.");
  const sourceTree = before.equationDocument
    ? normalizeEquationDocument(before.equationDocument)
    : null;
  const nextTree = after.equationDocument
    ? normalizeEquationDocument(after.equationDocument)
    : null;
  if (after.text !== before.text || JSON.stringify(nextTree) !== JSON.stringify(sourceTree))
    throw new TypeError("An equation geometry view must preserve its exact mathematical source.");
}

function collectEquationForest(forest: readonly SheetDrawing[]): {
  ids: Set<string>;
  equations: EquationSourceCarrier[];
} {
  const ids = new Set<string>();
  const equations: EquationSourceCarrier[] = [];
  for (const root of forest) {
    if (root.kind === "shapeGroup") {
      for (const { node } of traverseShapeGroup(root)) {
        if (ids.has(node.id)) throw new TypeError("Duplicate drawing identity.");
        ids.add(node.id);
        if (node.kind === "equation") equations.push(node);
      }
      continue;
    }
    if (ids.has(root.id)) throw new TypeError("Duplicate drawing identity.");
    ids.add(root.id);
    if (root.kind === "equation") equations.push(root);
  }
  return { ids, equations };
}

function equationForestNodes(forest: readonly SheetDrawing[]) {
  const result = new Map<string, EquationSourceCarrier>();
  for (const root of forest) {
    if (root.kind === "shapeGroup") {
      for (const { node } of traverseShapeGroup(root)) {
        if (result.has(node.id)) throw new TypeError("Duplicate drawing identity.");
        result.set(node.id, node);
      }
      continue;
    }
    if (result.has(root.id)) throw new TypeError("Duplicate drawing identity.");
    result.set(root.id, root);
  }
  return result;
}

/** Ownership may change during group/release without changing mathematical source.
 * Inspect the complete forests, never just matching worksheet-root IDs. */
export function assertEquationForestSourcesPreserved(
  before: readonly SheetDrawing[],
  after: readonly SheetDrawing[],
  deliberateSourceOwner?: EquationSourceCarrier,
): void {
  const { equations } = collectEquationForest(before);
  if (equations.length === 0) {
    collectEquationForest(after);
    return;
  }
  const next = equationForestNodes(after);
  for (const source of equations) {
    const current = next.get(source.id);
    if (current && source !== deliberateSourceOwner) assertEquationSourcePreserved(source, current);
  }
}

/** Geometry views carry existing math flip identity; only the explicit flip planner changes it. */
export function assertEquationGeometryPreserved(
  before: EquationSourceCarrier,
  after: EquationSourceCarrier,
): void {
  assertEquationSourcePreserved(before, after);
  if (before.kind !== "equation") return;
  if (
    JSON.stringify(normalizeEquationFlipState(before)) !==
    JSON.stringify(normalizeEquationFlipState(after))
  )
    throw new TypeError("An equation geometry view must preserve its math flip identity.");
}

/** Consumer preparation cannot alter retained flip identity after the deliberate proposal. */
export function assertEquationForestGeometryPreserved(
  before: readonly SheetDrawing[],
  after: readonly SheetDrawing[],
): void {
  const { equations } = collectEquationForest(before);
  if (equations.length === 0) {
    collectEquationForest(after);
    return;
  }
  const next = equationForestNodes(after);
  for (const source of equations) {
    const current = next.get(source.id);
    if (current) assertEquationGeometryPreserved(source, current);
  }
}
