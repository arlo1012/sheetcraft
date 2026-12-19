import { XMLValidator } from "fast-xml-parser";
import {
  parseXmlRoots,
  splitXmlName,
  worksheetXmlAttribute as attribute,
  worksheetXmlChildren as children,
  type WorksheetXmlElement,
} from "./native/worksheet-xml.js";
import { MAIN_NS, PACKAGE_NS, REL_NS, relationshipPath, resolvePart } from "./pivot-xml.js";
import { XlsxCompatibilityError, type AbortSignalLike } from "./types.js";
import { openZipMetadata } from "./zip-preflight.js";

const contentTypesPart = "[Content_Types].xml";
const contentTypesNamespace = "http://schemas.openxmlformats.org/package/2006/content-types";
const strictMainNamespace = "http://purl.oclc.org/ooxml/spreadsheetml/main";
const strictRelationshipNamespace = "http://purl.oclc.org/ooxml/officeDocument/relationships";
const microsoftRelationshipNamespace = "http://schemas.microsoft.com/office/2006/relationships";
const relationshipContentType = "application/vnd.openxmlformats-package.relationships+xml";
const macroWorkbookContentType = "application/vnd.ms-excel.sheet.macroenabled.main+xml";
const vbaProjectContentType = "application/vnd.ms-office.vbaproject";
const signatureRelationshipNames = new Set([
  "vbaProjectSignature",
  "vbaProjectSignatureAgile",
  "vbaProjectSignatureV3",
]);

type MetadataArchive = ReturnType<typeof openZipMetadata>;
type PartRelationship = { id: string; type: string; target?: string };
type SheetVisibility = "visible" | "hidden" | "veryHidden";

export type XlsmInspection = Readonly<{
  worksheets: readonly Readonly<{ name: string; visibility: SheetVisibility }>[];
  macroProject: "present" | "absent" | "incomplete";
  signaturePart: "present" | "absent" | "unknown";
  macroSheetCount: number;
  canSaveMacroEnabled: false;
}>;

function invalidMetadata(part: string): never {
  throw new XlsxCompatibilityError("This file cannot be inspected as an XLSM workbook.", {
    issues: [{ code: "archive-invalid", severity: "block", count: 1, locations: [part] }],
  });
}

async function metadataRoot(
  archive: MetadataArchive,
  part: string,
  name: string,
  namespaces: readonly string[],
): Promise<WorksheetXmlElement> {
  const xml = await archive.readXmlPart(part);
  if (!xml || XMLValidator.validate(xml) !== true) invalidMetadata(part);
  const roots = parseXmlRoots(xml);
  const root = roots[0];
  if (roots.length !== 1 || root?.name !== name || !namespaces.includes(root.namespace ?? ""))
    invalidMetadata(part);
  return root;
}

async function readContentTypes(archive: MetadataArchive) {
  const root = await metadataRoot(archive, contentTypesPart, "Types", [contentTypesNamespace]);
  const overrides = new Map<string, string>();
  const defaults = new Map<string, string>();
  for (const entry of children(root)) {
    if (entry.namespace !== contentTypesNamespace) continue;
    const type = attribute(entry, "ContentType")?.toLowerCase();
    if (entry.name === "Override") {
      const path = attribute(entry, "PartName");
      if (!type || !path?.startsWith("/") || overrides.has(path.slice(1)))
        invalidMetadata(contentTypesPart);
      overrides.set(path.slice(1), type);
    } else if (entry.name === "Default") {
      const extension = attribute(entry, "Extension")?.toLowerCase();
      if (!type || !extension || defaults.has(extension)) invalidMetadata(contentTypesPart);
      defaults.set(extension, type);
    }
  }
  return (part: string) =>
    overrides.get(part) ?? defaults.get(part.split(".").at(-1)?.toLowerCase() ?? "");
}

async function readRelationships(
  archive: MetadataArchive,
  getContentType: (part: string) => string | undefined,
  owner: string,
): Promise<readonly PartRelationship[]> {
  const path = relationshipPath(owner);
  if (getContentType(path) !== relationshipContentType) invalidMetadata(path);
  const root = await metadataRoot(archive, path, "Relationships", [PACKAGE_NS]);
  const ids = new Set<string>();
  const relationships: PartRelationship[] = [];
  for (const entry of children(root)) {
    if (entry.name !== "Relationship" || entry.namespace !== PACKAGE_NS) continue;
    const id = attribute(entry, "Id");
    const type = attribute(entry, "Type");
    const target = attribute(entry, "Target");
    const mode = attribute(entry, "TargetMode");
    if (
      !id ||
      !type ||
      !target ||
      ids.has(id) ||
      (mode && !["Internal", "External"].includes(mode))
    )
      invalidMetadata(path);
    ids.add(id);
    if (mode === "External") {
      relationships.push({ id, type });
    } else {
      try {
        relationships.push({ id, type, target: resolvePart(owner, target) });
      } catch {
        invalidMetadata(path);
      }
    }
  }
  return relationships;
}

function workbookRelationship(type: string, name: string): boolean {
  return type === `${REL_NS}/${name}` || type === `${strictRelationshipNamespace}/${name}`;
}

function readSheets(
  workbook: WorksheetXmlElement,
  part: string,
  relationships: readonly PartRelationship[],
  archive: MetadataArchive,
) {
  const sheets = children(workbook).filter(
    (element) => element.name === "sheets" && element.namespace === workbook.namespace,
  );
  const container = sheets[0];
  if (sheets.length !== 1 || !container) invalidMetadata(part);
  const relationshipsById = new Map(
    relationships.map((relationship) => [relationship.id, relationship]),
  );
  const worksheets: { name: string; visibility: SheetVisibility }[] = [];
  let macroSheetCount = 0;
  for (const element of children(container)) {
    if (element.name !== "sheet" || element.namespace !== workbook.namespace) continue;
    const name = attribute(element, "name");
    const visibility = attribute(element, "state") ?? "visible";
    const relationshipIds = Object.entries(element.node).filter(([qualified]) => {
      if (!qualified.startsWith("@_")) return false;
      const [prefix, local] = splitXmlName(qualified.slice(2));
      const namespace = element.bindings.get(prefix);
      return (
        prefix &&
        local === "id" &&
        (namespace === REL_NS || namespace === strictRelationshipNamespace)
      );
    });
    const id = relationshipIds[0]?.[1];
    const relationship = typeof id === "string" ? relationshipsById.get(id) : undefined;
    if (
      !name?.trim() ||
      name.length > 31 ||
      relationshipIds.length !== 1 ||
      !relationship?.target ||
      !archive.hasPart(relationship.target) ||
      (visibility !== "visible" && visibility !== "hidden" && visibility !== "veryHidden")
    )
      invalidMetadata(part);
    worksheets.push({ name, visibility });
    if (
      relationship.type === `${microsoftRelationshipNamespace}/xlMacrosheet` ||
      relationship.type === `${microsoftRelationshipNamespace}/xlIntlMacrosheet`
    )
      macroSheetCount += 1;
  }
  if (!worksheets.length) invalidMetadata(part);
  return { worksheets, macroSheetCount };
}

async function readVbaStatus(
  archive: MetadataArchive,
  getContentType: (part: string) => string | undefined,
  relationships: readonly PartRelationship[],
): Promise<Pick<XlsmInspection, "macroProject" | "signaturePart">> {
  const projectRelations = relationships.filter(
    (rel) => rel.type === `${microsoftRelationshipNamespace}/vbaProject`,
  );
  const project = projectRelations[0]?.target;
  const projectParts = archive.parts.filter(
    (part) =>
      getContentType(part) === vbaProjectContentType || /(?:^|\/)vbaproject\.bin$/i.test(part),
  );
  if (projectRelations.length === 0 && projectParts.length === 0)
    return { macroProject: "absent", signaturePart: "absent" };
  if (
    projectRelations.length !== 1 ||
    !project?.toLowerCase().endsWith(".bin") ||
    projectParts.length !== 1 ||
    projectParts[0] !== project ||
    getContentType(project) !== vbaProjectContentType
  )
    return { macroProject: "incomplete", signaturePart: "unknown" };

  if (!archive.hasPart(relationshipPath(project)))
    return { macroProject: "present", signaturePart: "absent" };
  const signatures = (await readRelationships(archive, getContentType, project)).flatMap((rel) => {
    const name = rel.type.slice(microsoftRelationshipNamespace.length + 1);
    return rel.type.startsWith(`${microsoftRelationshipNamespace}/`) &&
      signatureRelationshipNames.has(name)
      ? [{ target: rel.target, contentType: `application/vnd.ms-office.${name.toLowerCase()}` }]
      : [];
  });
  const signaturePart = signatures.some(
    ({ target, contentType }) =>
      target && archive.hasPart(target) && getContentType(target) === contentType,
  )
    ? "present"
    : signatures.length
      ? "unknown"
      : "absent";
  return { macroProject: "present", signaturePart };
}

/** Inspects bounded OPC metadata. Worksheet contents and executable parts stay compressed. */
export async function inspectXlsm(
  bytes: Uint8Array,
  signal?: AbortSignalLike,
): Promise<XlsmInspection> {
  const archive = openZipMetadata(bytes, signal);
  const getContentType = await readContentTypes(archive);
  const rootRelationships = await readRelationships(archive, getContentType, "");
  const documents = rootRelationships.filter((rel) =>
    workbookRelationship(rel.type, "officeDocument"),
  );
  const workbookPart = documents[0]?.target;
  if (
    documents.length !== 1 ||
    !workbookPart ||
    getContentType(workbookPart) !== macroWorkbookContentType
  )
    invalidMetadata(contentTypesPart);
  const workbook = await metadataRoot(archive, workbookPart, "workbook", [
    MAIN_NS,
    strictMainNamespace,
  ]);
  const relationships = await readRelationships(archive, getContentType, workbookPart);
  return {
    ...readSheets(workbook, workbookPart, relationships, archive),
    ...(await readVbaStatus(archive, getContentType, relationships)),
    canSaveMacroEnabled: false,
  };
}
