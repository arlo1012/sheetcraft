import { attr, parseXml, relationshipPath, REL_NS, type XmlNode } from "./pivot-xml.js";
import { XlsxCompatibilityError, type XlsxImportedImage } from "./types.js";

export type ImportedCellImageEntry = Readonly<{ assetId: string; altText: string }>;

export type NativeCellImagesPackage = Readonly<{
  byValueMetadataIndex: ReadonlyMap<number, ImportedCellImageEntry>;
  byDispimgId: ReadonlyMap<string, ImportedCellImageEntry>;
}>;

export const EMPTY_CELL_IMAGES_PACKAGE: NativeCellImagesPackage = {
  byValueMetadataIndex: new Map(),
  byDispimgId: new Map(),
};

export type CellImageCollectionContext = Readonly<{
  entries: Record<string, Uint8Array>;
  archiveNames: readonly string[];
  workbookRels: ReadonlyMap<string, Readonly<{ target: string; type: string }>>;
  read: (part: string) => Promise<Uint8Array>;
  readOptional: (part: string) => Promise<Uint8Array | undefined>;
  rels: (part: string) => Promise<ReadonlyMap<string, Readonly<{ target: string; type: string }>>>;
  readImage: (part: string) => Promise<XlsxImportedImage>;
  textOf: (part: string, bytes: Uint8Array) => string;
  parts: Set<string>;
  consumedImageRelationships: Set<string>;
  consumedRichRelationships: Set<string>;
}>;

const SHEET_METADATA_REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/sheetMetadata";
const RD_RICH_VALUE_REL = "http://schemas.microsoft.com/office/2017/06/relationships/rdRichValue";
const RD_RICH_VALUE_STRUCTURE_REL =
  "http://schemas.microsoft.com/office/2017/06/relationships/rdRichValueStructure";
const RD_RICH_VALUE_TYPES_REL =
  "http://schemas.microsoft.com/office/2017/06/relationships/rdRichValueTypes";
const RICH_VALUE_REL = "http://schemas.microsoft.com/office/2022/10/relationships/richValueRel";
const XLRD_RVB_EXTENSION_URI = "{3e2802c4-a4d2-4d8b-9148-e3be6c30e623}";

export function parseWpsDispimgFormula(
  formula: string | undefined,
): { id: string; mode: number } | null {
  if (typeof formula !== "string") return null;
  const trimmed = formula.trim();
  const source = (trimmed.startsWith("=") ? trimmed.slice(1) : trimmed).trim();
  const match = /^(?:_xlfn\.)?DISPIMG\(\s*"([^"]+)"\s*,\s*(\d+)\s*\)$/i.exec(source);
  if (!match) return null;
  const mode = Number(match[2]);
  if (!Number.isSafeInteger(mode)) return null;
  return { id: match[1]!, mode };
}

function parseNonNegativeInt(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

function elementNodes(raw: unknown): XmlNode[] | null {
  if (raw === undefined) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  const result: XmlNode[] = [];
  for (const item of list) {
    if (item === "") {
      result.push({});
      continue;
    }
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    result.push(item as XmlNode);
  }
  return result;
}

function singleRoot(doc: XmlNode, expectedName: string): XmlNode | null {
  const roots = Object.keys(doc).filter((key) => !key.startsWith("?") && !key.startsWith("@_"));
  if (roots.length !== 1 || roots[0] !== expectedName) return null;
  const list = elementNodes(doc[expectedName]);
  return list && list.length === 1 ? list[0]! : null;
}

function singleElement(node: XmlNode, key: string): XmlNode | null {
  const list = elementNodes(node[key]);
  return list && list.length === 1 ? list[0]! : null;
}

function hasOnlyAllowedChildren(node: XmlNode, allowedChildren: readonly string[]): boolean {
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith("@_")) continue;
    if (key === "#text") {
      if (String(value).trim() !== "") return false;
      continue;
    }
    if (!allowedChildren.includes(key)) return false;
  }
  return true;
}

function readScalarTagText(item: unknown): string | null {
  if (typeof item === "string" || typeof item === "number") return String(item);
  if (item && typeof item === "object" && !Array.isArray(item)) {
    const record = item as XmlNode;
    for (const key of Object.keys(record)) {
      if (key !== "#text" && !key.startsWith("@_")) return null;
    }
    const text = record["#text"];
    if (text === undefined) return "";
    if (typeof text === "string" || typeof text === "number") return String(text);
  }
  return null;
}

function extractRichValueFields(raw: unknown): string[] | null {
  if (raw === undefined) return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const result: string[] = [];
  for (const item of items) {
    const value = readScalarTagText(item);
    if (value === null) return null;
    result.push(value);
  }
  return result;
}

type RichValueStructureSpec = Readonly<{
  keyCount: number;
  imageRelKeyIndex: number;
  textKeyIndex?: number;
}>;

export async function collectExcel365CellImages(
  ctx: CellImageCollectionContext,
): Promise<ReadonlyMap<number, ImportedCellImageEntry> | null> {
  const workbookRelsPath = relationshipPath("xl/workbook.xml").toLowerCase();
  const sheetMetadataRels = [...ctx.workbookRels.entries()].filter(
    ([, rel]) => rel.type === SHEET_METADATA_REL,
  );
  const rdRichValueRels = [...ctx.workbookRels.entries()].filter(
    ([, rel]) => rel.type === RD_RICH_VALUE_REL,
  );
  const rdRichValueStructureRels = [...ctx.workbookRels.entries()].filter(
    ([, rel]) => rel.type === RD_RICH_VALUE_STRUCTURE_REL,
  );
  const rdRichValueTypesRels = [...ctx.workbookRels.entries()].filter(
    ([, rel]) => rel.type === RD_RICH_VALUE_TYPES_REL,
  );
  const richValueRelRels = [...ctx.workbookRels.entries()].filter(
    ([, rel]) => rel.type === RICH_VALUE_REL,
  );

  const richDataParts = ctx.archiveNames.filter(
    (name) => !name.endsWith("/") && /^xl\/richdata\//i.test(name),
  );
  const metadataArchivePart = ctx.archiveNames.find(
    (name) => !name.endsWith("/") && /^xl\/metadata\.xml$/i.test(name),
  );
  const hasRichWorkbookRels =
    rdRichValueRels.length > 0 ||
    rdRichValueStructureRels.length > 0 ||
    rdRichValueTypesRels.length > 0 ||
    richValueRelRels.length > 0;

  let metaPart: string | undefined;
  let metaBytes: Uint8Array | undefined;
  if (sheetMetadataRels.length === 1) {
    metaPart = sheetMetadataRels[0]![1].target;
    metaBytes = ctx.entries[metaPart] ?? (await ctx.readOptional(metaPart));
  } else if (sheetMetadataRels.length === 0 && metadataArchivePart) {
    metaPart = metadataArchivePart;
    metaBytes = ctx.entries[metaPart] ?? (await ctx.readOptional(metaPart));
  }

  let metaParsed: XmlNode | undefined;
  let hasRichValueMetadata = false;
  if (metaPart && metaBytes) {
    const metaText = ctx.textOf(metaPart, metaBytes);
    try {
      metaParsed = parseXml(metaText);
      const metaRoot = singleRoot(metaParsed, "metadata");
      if (metaRoot) {
        const typesNode = singleElement(metaRoot, "metadataTypes");
        const typeList = typesNode ? elementNodes(typesNode.metadataType) : null;
        const hasType = Boolean(typeList?.some((t) => attr(t, "name") === "XLRICHVALUE"));
        const futureList = elementNodes(metaRoot.futureMetadata);
        const hasFuture = Boolean(futureList?.some((f) => attr(f, "name") === "XLRICHVALUE"));
        hasRichValueMetadata = hasType || hasFuture || metaRoot.valueMetadata !== undefined;
      } else if (/\bXLRICHVALUE\b|<(?:\w+:)?valueMetadata\b/i.test(metaText)) {
        hasRichValueMetadata = true;
      }
    } catch {
      if (
        richDataParts.length > 0 ||
        hasRichWorkbookRels ||
        /\bXLRICHVALUE\b|<(?:\w+:)?valueMetadata\b/i.test(metaText)
      ) {
        return null;
      }
    }
  }

  if (!hasRichValueMetadata && richDataParts.length === 0 && !hasRichWorkbookRels) {
    return new Map();
  }

  try {
    if (sheetMetadataRels.length > 1) return null;
    if (
      sheetMetadataRels.length === 1 &&
      metadataArchivePart &&
      sheetMetadataRels[0]![1].target.toLowerCase() !== metadataArchivePart.toLowerCase()
    ) {
      return null;
    }
    if (!metaPart || !metaBytes || !metaParsed) return null;
    if ((await ctx.rels(metaPart)).size > 0) return null;
    if (
      rdRichValueRels.length !== 1 ||
      rdRichValueStructureRels.length !== 1 ||
      richValueRelRels.length !== 1 ||
      rdRichValueTypesRels.length > 1
    ) {
      return null;
    }

    const metaRoot = singleRoot(metaParsed, "metadata");
    if (
      !metaRoot ||
      !hasOnlyAllowedChildren(metaRoot, [
        "metadataTypes",
        "futureMetadata",
        "cellMetadata",
        "valueMetadata",
      ])
    ) {
      return null;
    }

    const metadataTypesNode = singleElement(metaRoot, "metadataTypes");
    if (!metadataTypesNode || !hasOnlyAllowedChildren(metadataTypesNode, ["metadataType"])) {
      return null;
    }
    const metadataTypes = elementNodes(metadataTypesNode.metadataType);
    if (!metadataTypes) return null;
    let xlRichValueTypeIndex: number | undefined;
    for (const [index, typeNode] of metadataTypes.entries()) {
      if (attr(typeNode, "name") === "XLRICHVALUE") {
        if (xlRichValueTypeIndex !== undefined) return null;
        xlRichValueTypeIndex = index + 1;
      }
    }
    if (xlRichValueTypeIndex === undefined) return null;

    const futureMetadatas = elementNodes(metaRoot.futureMetadata);
    if (!futureMetadatas) return null;
    const xlRichValueFutures = futureMetadatas.filter((fm) => attr(fm, "name") === "XLRICHVALUE");
    if (xlRichValueFutures.length !== 1) return null;
    const xlRichValueFuture = xlRichValueFutures[0]!;
    if (!hasOnlyAllowedChildren(xlRichValueFuture, ["bk"])) return null;
    const futureBks = elementNodes(xlRichValueFuture.bk);
    if (!futureBks) return null;
    const futureRvbIndices: number[] = [];
    for (const bk of futureBks) {
      if (!hasOnlyAllowedChildren(bk, ["extLst"])) return null;
      const extLst = singleElement(bk, "extLst");
      if (!extLst || !hasOnlyAllowedChildren(extLst, ["ext"])) return null;
      const ext = singleElement(extLst, "ext");
      if (!ext || !hasOnlyAllowedChildren(ext, ["rvb"])) return null;
      const uri = attr(ext, "uri");
      if (uri && uri.toLowerCase() !== XLRD_RVB_EXTENSION_URI) return null;
      const rvb = singleElement(ext, "rvb");
      if (!rvb || !hasOnlyAllowedChildren(rvb, [])) return null;
      const rvIndex = parseNonNegativeInt(attr(rvb, "i"));
      if (rvIndex === null) return null;
      futureRvbIndices.push(rvIndex);
    }

    const valueMetadataNode = singleElement(metaRoot, "valueMetadata");
    if (!valueMetadataNode || !hasOnlyAllowedChildren(valueMetadataNode, ["bk"])) return null;
    const valueBks = elementNodes(valueMetadataNode.bk);
    if (!valueBks) return null;
    const vmToRvIndex = new Map<number, number>();
    for (const [bkIndex, bk] of valueBks.entries()) {
      if (!hasOnlyAllowedChildren(bk, ["rc"])) return null;
      const rc = singleElement(bk, "rc");
      if (!rc || !hasOnlyAllowedChildren(rc, [])) return null;
      const tVal = parseNonNegativeInt(attr(rc, "t"));
      const vVal = parseNonNegativeInt(attr(rc, "v"));
      if (tVal === null || vVal === null || tVal !== xlRichValueTypeIndex) return null;
      if (vVal >= futureRvbIndices.length) return null;
      vmToRvIndex.set(bkIndex + 1, futureRvbIndices[vVal]!);
    }

    // 2. Parse rdrichvaluestructure.xml: every structure MUST be _localImage.
    const [structureRelId, structureRel] = rdRichValueStructureRels[0]!;
    const structureBytes = await ctx.read(structureRel.target);
    if ((await ctx.rels(structureRel.target)).size > 0) return null;
    const structureParsed = parseXml(ctx.textOf(structureRel.target, structureBytes));
    const rvStructures = singleRoot(structureParsed, "rvStructures");
    if (!rvStructures || !hasOnlyAllowedChildren(rvStructures, ["s"])) return null;
    const structureNodes = elementNodes(rvStructures.s);
    if (!structureNodes || structureNodes.length === 0) return null;
    const structures: RichValueStructureSpec[] = [];
    for (const sNode of structureNodes) {
      if (attr(sNode, "t") !== "_localImage" || !hasOnlyAllowedChildren(sNode, ["k"])) {
        return null;
      }
      const keyNodes = elementNodes(sNode.k);
      if (!keyNodes) return null;
      const seenKeys = new Set<string>();
      let imageRelKeyIndex: number | undefined;
      let textKeyIndex: number | undefined;
      for (const [keyIndex, kNode] of keyNodes.entries()) {
        if (!hasOnlyAllowedChildren(kNode, [])) return null;
        const keyName = attr(kNode, "n");
        const keyType = attr(kNode, "t");
        if (!keyName || seenKeys.has(keyName)) return null;
        seenKeys.add(keyName);
        if (keyName === "_rvRel:LocalImageIdentifier") {
          if (keyType && keyType !== "i") return null;
          imageRelKeyIndex = keyIndex;
        } else if (keyName === "Text") {
          if (keyType && keyType !== "s") return null;
          textKeyIndex = keyIndex;
        }
      }
      if (imageRelKeyIndex === undefined) return null;
      structures.push({
        keyCount: keyNodes.length,
        imageRelKeyIndex,
        ...(textKeyIndex === undefined ? {} : { textKeyIndex }),
      });
    }

    // 3. Parse optional rdRichValueTypes.xml if present.
    let consumedTypesTarget: string | undefined;
    let consumedTypesRelId: string | undefined;
    if (rdRichValueTypesRels.length === 1) {
      const [typesRelId, typesRel] = rdRichValueTypesRels[0]!;
      const typesBytes = await ctx.read(typesRel.target);
      if ((await ctx.rels(typesRel.target)).size > 0) return null;
      const typesParsed = parseXml(ctx.textOf(typesRel.target, typesBytes));
      if (!singleRoot(typesParsed, "rvTypesInfo")) return null;
      consumedTypesTarget = typesRel.target;
      consumedTypesRelId = typesRelId;
    }

    // 4. Parse richValueRel.xml and resolve media via readImage.
    const [richValueRelId, richValueRel] = richValueRelRels[0]!;
    const richValueRelPart = richValueRel.target;
    const richValueRelBytes = await ctx.read(richValueRelPart);
    const richValueRelParsed = parseXml(ctx.textOf(richValueRelPart, richValueRelBytes));
    const richValueRelsRoot = singleRoot(richValueRelParsed, "richValueRels");
    if (!richValueRelsRoot || !hasOnlyAllowedChildren(richValueRelsRoot, ["rel"])) return null;
    const relNodes = elementNodes(richValueRelsRoot.rel);
    if (!relNodes) return null;
    const richValueRelRelsPath = relationshipPath(richValueRelPart).toLowerCase();
    const richValueMediaRels = await ctx.rels(richValueRelPart);
    for (const rel of richValueMediaRels.values()) {
      if (rel.type !== `${REL_NS}/image`) return null;
    }
    const relSlotImages: XlsxImportedImage[] = [];
    const consumedRelKeys: string[] = [];
    for (const relNode of relNodes) {
      if (!hasOnlyAllowedChildren(relNode, [])) return null;
      const rId = attr(relNode, "id");
      if (!rId) return null;
      const mediaRel = richValueMediaRels.get(rId);
      if (!mediaRel || mediaRel.type !== `${REL_NS}/image`) return null;
      const image = await ctx.readImage(mediaRel.target);
      relSlotImages.push(image);
      consumedRelKeys.push(`${richValueRelRelsPath}#${rId}`);
    }

    // 5. Parse rdrichvalue.xml (primitive <v> children, NEVER nodes(rv.v)!).
    const [rvRelId, rvRel] = rdRichValueRels[0]!;
    const rvBytes = await ctx.read(rvRel.target);
    if ((await ctx.rels(rvRel.target)).size > 0) return null;
    const rvParsed = parseXml(ctx.textOf(rvRel.target, rvBytes));
    const rvData = singleRoot(rvParsed, "rvData");
    if (!rvData || !hasOnlyAllowedChildren(rvData, ["rv"])) return null;
    const rvNodes = elementNodes(rvData.rv);
    if (!rvNodes) return null;
    const richValues: ImportedCellImageEntry[] = [];
    for (const rvNode of rvNodes) {
      if (!hasOnlyAllowedChildren(rvNode, ["v"])) return null;
      const structureIndex = parseNonNegativeInt(attr(rvNode, "s"));
      if (structureIndex === null) return null;
      const structure = structures[structureIndex];
      if (!structure) return null;
      const fields = extractRichValueFields(rvNode.v);
      if (!fields || fields.length > structure.keyCount) return null;
      if (structure.imageRelKeyIndex >= fields.length) return null;
      const slotIndex = parseNonNegativeInt(fields[structure.imageRelKeyIndex]!);
      if (slotIndex === null || slotIndex >= relSlotImages.length) return null;
      const slotImage = relSlotImages[slotIndex]!;
      const altText =
        structure.textKeyIndex !== undefined && structure.textKeyIndex < fields.length
          ? fields[structure.textKeyIndex]!
          : "";
      richValues.push({ assetId: slotImage.assetId, altText });
    }

    for (const rvIndex of futureRvbIndices) {
      if (rvIndex < 0 || rvIndex >= richValues.length) return null;
    }

    const byValueMetadataIndex = new Map<number, ImportedCellImageEntry>();
    for (const [vmIndex, rvIndex] of vmToRvIndex) {
      const entry = richValues[rvIndex];
      if (!entry) return null;
      byValueMetadataIndex.set(vmIndex, entry);
    }

    // Commit consumed parts & relationships only after complete validation succeeds.
    ctx.parts.add(metaPart.toLowerCase());
    ctx.parts.add(structureRel.target.toLowerCase());
    ctx.parts.add(rvRel.target.toLowerCase());
    ctx.parts.add(richValueRelPart.toLowerCase());
    if (ctx.entries[relationshipPath(richValueRelPart)]) {
      ctx.parts.add(richValueRelRelsPath);
    }
    if (consumedTypesTarget && consumedTypesRelId) {
      ctx.parts.add(consumedTypesTarget.toLowerCase());
      ctx.consumedRichRelationships.add(`${workbookRelsPath}#${consumedTypesRelId}`);
    }
    for (const key of consumedRelKeys) ctx.consumedImageRelationships.add(key);
    ctx.consumedRichRelationships.add(`${workbookRelsPath}#${structureRelId}`);
    ctx.consumedRichRelationships.add(`${workbookRelsPath}#${rvRelId}`);
    ctx.consumedRichRelationships.add(`${workbookRelsPath}#${richValueRelId}`);
    if (sheetMetadataRels.length === 1) {
      ctx.consumedRichRelationships.add(`${workbookRelsPath}#${sheetMetadataRels[0]![0]}`);
    }
    return byValueMetadataIndex;
  } catch (error) {
    if (error instanceof XlsxCompatibilityError) throw error;
    return null;
  }
}

export async function collectWpsCellImages(
  ctx: CellImageCollectionContext,
): Promise<ReadonlyMap<string, ImportedCellImageEntry> | null> {
  const workbookRelsPath = relationshipPath("xl/workbook.xml").toLowerCase();
  const cellImageRels = [...ctx.workbookRels.entries()].filter(
    ([, rel]) => /cellimage/i.test(rel.type) || /(?:^|\/)cellimages\.xml$/i.test(rel.target),
  );
  if (cellImageRels.length > 1) return null;

  const archiveCellImages = ctx.archiveNames.find(
    (name) => !name.endsWith("/") && /^xl\/cellimages\.xml$/i.test(name),
  );

  let cellImagesPart: string;
  if (cellImageRels.length === 1) {
    const [, rel] = cellImageRels[0]!;
    if (archiveCellImages && rel.target.toLowerCase() !== archiveCellImages.toLowerCase()) {
      return null;
    }
    cellImagesPart = rel.target;
  } else {
    if (!archiveCellImages) return new Map();
    cellImagesPart = archiveCellImages;
  }

  try {
    const bytes = await ctx.read(cellImagesPart);
    const parsed = parseXml(ctx.textOf(cellImagesPart, bytes));
    const root = singleRoot(parsed, "cellImages");
    if (!root || !hasOnlyAllowedChildren(root, ["cellImage"])) return null;
    const imageNodes = elementNodes(root.cellImage);
    if (!imageNodes) return null;

    const relsPath = relationshipPath(cellImagesPart);
    const relsPathLower = relsPath.toLowerCase();
    const mediaRels = await ctx.rels(cellImagesPart);
    for (const rel of mediaRels.values()) {
      if (rel.type !== `${REL_NS}/image`) return null;
    }

    const byDispimgId = new Map<string, ImportedCellImageEntry>();
    const consumedRelKeys: string[] = [];
    for (const imageNode of imageNodes) {
      if (!hasOnlyAllowedChildren(imageNode, ["pic"])) return null;
      const pic = singleElement(imageNode, "pic");
      if (!pic || !hasOnlyAllowedChildren(pic, ["nvPicPr", "blipFill", "spPr", "style"])) {
        return null;
      }
      const nvPicPr = singleElement(pic, "nvPicPr");
      if (!nvPicPr) return null;
      const cNvPr = singleElement(nvPicPr, "cNvPr");
      if (!cNvPr) return null;
      const id = attr(cNvPr, "name");
      if (!id || byDispimgId.has(id)) return null;
      const altText = attr(cNvPr, "descr");

      const blipFill = singleElement(pic, "blipFill");
      if (!blipFill) return null;
      const blip = singleElement(blipFill, "blip");
      if (!blip) return null;
      const rId = attr(blip, "embed");
      if (!rId) return null;
      const mediaRel = mediaRels.get(rId);
      if (!mediaRel || mediaRel.type !== `${REL_NS}/image`) return null;

      const image = await ctx.readImage(mediaRel.target);
      consumedRelKeys.push(`${relsPathLower}#${rId}`);
      byDispimgId.set(id, { assetId: image.assetId, altText });
    }

    ctx.parts.add(cellImagesPart.toLowerCase());
    if (ctx.entries[relsPath]) ctx.parts.add(relsPathLower);
    for (const key of consumedRelKeys) ctx.consumedImageRelationships.add(key);
    if (cellImageRels.length === 1) {
      ctx.consumedRichRelationships.add(`${workbookRelsPath}#${cellImageRels[0]![0]}`);
    }
    return byDispimgId;
  } catch (error) {
    if (error instanceof XlsxCompatibilityError) throw error;
    return null;
  }
}

export function isUnsupportedOrphanRichPart(name: string): boolean {
  return (
    !name.endsWith("/") &&
    (/^xl\/richdata\//i.test(name) || /^xl\/(?:_rels\/)?cellimages\.xml(?:\.rels)?$/i.test(name))
  );
}

export function isRichRelationshipType(type: string): boolean {
  return /(?:richValue|rdRichValue|cellImage)/i.test(type);
}
