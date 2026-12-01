import { readPictureDataArray } from "./picture-data-array.js";
import type { ShapeConnector } from "./shape-connector.js";
import { MAX_SHAPE_GROUP_DEPTH, MAX_SHAPE_GROUP_NODES } from "./shape-group-limits.js";
import type { ShapeGroupChild, ShapeGroupPath, SheetGroupedGraphicDrawing } from "./shape-group.js";
import { isShapeLinePreset } from "./shape-line-ends.js";
import { SHAPE_PRESET_CONNECTION_SITE_COUNTS } from "./shape-presets/connection-site-counts.js";
import type { ShapePresetParameters } from "./shape-presets/types.js";
import type {
  SheetDrawing,
  SheetFramedGraphicDrawing,
  SheetGraphicDrawing,
} from "./sheet-drawings.js";

/** Character limits count UTF-16 code units. No feature means legacy admission is unchanged. */
export const SHAPE_CONNECTOR_LAYOUT_LIMITS = Object.freeze({
  nodes: MAX_SHAPE_GROUP_NODES,
  depth: MAX_SHAPE_GROUP_DEPTH,
  identityLength: 512,
  identityCharacters: 1_000_000,
  // At most 8 MiB of UTF-16 content across all returned resolution strings.
  resolutionCharacters: 4_194_304,
});

export type ConnectorNodeSource = SheetDrawing | ShapeGroupChild;
export type ConnectorGraphicSource =
  | SheetGraphicDrawing
  | SheetFramedGraphicDrawing
  | SheetGroupedGraphicDrawing;
export type IndexedConnectorSource = {
  node: ConnectorNodeSource;
  rootId: string;
  path: ShapeGroupPath;
  parentPath: ShapeGroupPath | null;
};

export function connectorGraphic(node: ConnectorNodeSource): ConnectorGraphicSource | undefined {
  return node.kind === "shape" || node.kind === "textBox"
    ? (node as ConnectorGraphicSource)
    : undefined;
}

export function connectorRelation(node: ConnectorNodeSource): ShapeConnector | undefined {
  return node.kind === "shape" ? connectorGraphic(node)?.shapeConnector : undefined;
}

export function connectorTargetGeometry(
  node: ConnectorNodeSource,
): ShapePresetParameters | undefined {
  const value = connectorGraphic(node);
  return value?.kind === "shape" &&
    value.shapeGeometry &&
    !value.shapePath &&
    !value.shapeConnector &&
    !isShapeLinePreset(value.shapeGeometry.preset)
    ? value.shapeGeometry
    : undefined;
}

/** Only traversal/relations: admission may call this after local normalization. */
export function indexNormalizedConnectorForest(
  values: readonly SheetDrawing[],
): Map<string, IndexedConnectorSource> {
  const roots = readPictureDataArray(values, "connector drawing forest", MAX_SHAPE_GROUP_NODES);
  const index = new Map<string, IndexedConnectorSource>();
  const seen = new WeakSet<object>();
  let identityCharacters = 0;
  const countIdentity = (value: string) => {
    identityCharacters += value.length;
    if (identityCharacters > SHAPE_CONNECTOR_LAYOUT_LIMITS.identityCharacters)
      throw new RangeError("Connector forest exceeds its aggregate identity-character budget.");
  };
  const visit = (
    node: ConnectorNodeSource,
    rootId: string,
    parentPath: ShapeGroupPath | null,
    depth: number,
  ) => {
    if (depth > MAX_SHAPE_GROUP_DEPTH)
      throw new RangeError("Connector ownership depth budget exceeded.");
    if (!node || typeof node !== "object" || seen.has(node))
      throw new TypeError("Connector forest requires distinct, acyclic normalized drawing nodes.");
    seen.add(node);
    if (typeof node.id !== "string" || !node.id.trim())
      throw new TypeError("Connector forest requires non-empty node IDs.");
    if (node.id.length > SHAPE_CONNECTOR_LAYOUT_LIMITS.identityLength)
      throw new RangeError("Connector forest node IDs must be at most 512 UTF-16 characters.");
    if (index.has(node.id)) throw new TypeError(`Duplicate connector forest node ID: ${node.id}.`);
    const path = [...(parentPath ?? []), node.id];
    for (const id of [node.id, rootId, ...path, ...(parentPath ?? [])]) countIdentity(id);
    const relation = connectorRelation(node);
    if (relation)
      for (const endpoint of [relation.begin, relation.end]) {
        if (endpoint.kind !== "site") continue;
        if (endpoint.targetId.length > SHAPE_CONNECTOR_LAYOUT_LIMITS.identityLength)
          throw new RangeError(
            `Connector ${node.id} target IDs must be at most 512 UTF-16 characters.`,
          );
        countIdentity(endpoint.targetId);
      }
    index.set(node.id, { node, rootId, path, parentPath });
    if (index.size > MAX_SHAPE_GROUP_NODES)
      throw new RangeError("Connector forest node budget exceeded.");
    if (node.kind === "shapeGroup")
      for (const child of readPictureDataArray(
        node.members,
        "connector owner members",
        MAX_SHAPE_GROUP_NODES,
      ))
        visit(child, rootId, path, depth + 1);
  };
  for (const root of roots) visit(root, root.id, null, 0);
  return index;
}

export function validateIndexedConnectorReferences(
  index: ReadonlyMap<string, IndexedConnectorSource>,
): void {
  for (const { node } of index.values()) {
    const relation = connectorRelation(node);
    if (!relation) continue;
    for (const endName of ["begin", "end"] as const) {
      const end = relation[endName];
      if (end.kind !== "site") continue;
      const label = `Connector ${node.id} ${endName} target ${end.targetId}`;
      const target = index.get(end.targetId);
      if (!target) throw new TypeError(`${label} is missing from the sheet drawing forest.`);
      const geometry = connectorTargetGeometry(target.node);
      if (!geometry)
        throw new TypeError(`${label} is not an eligible explicit standard non-line shape.`);
      if (geometry.preset !== end.preset)
        throw new TypeError(`${label} has a different preset (${geometry.preset}).`);
      if (
        !Number.isInteger(end.siteIndex) ||
        end.siteIndex < 0 ||
        end.siteIndex >= SHAPE_PRESET_CONNECTION_SITE_COUNTS[geometry.preset]
      )
        throw new RangeError(`${label} has no ordered site ${end.siteIndex}.`);
    }
  }
}

/**
 * Validate references in an already locally normalized, complete sheet forest.
 * Never invokes a drawing normalizer: normalizeSheetDrawings/admission may call
 * it without recursive normalization or any worksheet/display metrics.
 */
export function validateShapeConnectorReferences(forest: readonly SheetDrawing[]): void {
  // Normal drawing admission historically has its own budgets. Build the
  // bounded relation index only when this new feature is actually present.
  const hasConnector = (node: ConnectorNodeSource): boolean =>
    Boolean(connectorRelation(node)) ||
    (node.kind === "shapeGroup" && node.members.some(hasConnector));
  if (forest.some(hasConnector))
    validateIndexedConnectorReferences(indexNormalizedConnectorForest(forest));
}
