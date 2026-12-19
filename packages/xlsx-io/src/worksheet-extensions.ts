import {
  parseWorksheetXml,
  splitXmlName,
  worksheetXmlAttribute,
  worksheetXmlChildren,
  type WorksheetXmlElement,
} from "./native/worksheet-xml.js";
import type { OoxmlPackage, PackageRelationship } from "./ooxml-package.js";
import { REL_NS } from "./pivot-xml.js";
import type { CompatibilityReportBuilder } from "./report.js";

const STRICT_REL_NS = "http://purl.oclc.org/ooxml/officeDocument/relationships";
const X14_NS = "http://schemas.microsoft.com/office/spreadsheetml/2009/9/main";
const VALIDATION_EXTENSION = "{CCE6A557-97BC-4B89-ADB6-D9C93CAAB3DF}";
const CONDITIONAL_FORMATTING_EXTENSION = "{78C0D931-6437-407D-A8EE-F0AAD7539E65}";

// Match the actual payload namespace as well as its extension identifier. A
// supported identifier doesn't make a foreign sibling part safe to discard.
const NATIVE_WORKSHEET_EXTENSIONS = new Map([
  ["{05C60535-1F16-4FD2-B633-F4F36F0B64E0}", [X14_NS, "sparklineGroups"]],
  [CONDITIONAL_FORMATTING_EXTENSION, [X14_NS, "conditionalFormattings"]],
  [
    "{5287BA6D-C3DA-4B63-96FA-DB7F661264EC}",
    ["https://sheetcraft.dev/xlsx/row-visibility/v1", "rowVisibility"],
  ],
  [
    "{F05D2C50-AD53-4CE0-8F27-4BE69CF538D1}",
    ["https://sheetcraft.dev/xlsx/filter/v1", "colorFilterSets"],
  ],
]);

function hasUnreadableConditionalFormatting(element: WorksheetXmlElement): boolean {
  // The conditional formatting reader accepts these two explicit prefixes for
  // rule containers. Matching only the wrapper namespace would hide other aliases.
  return Object.keys(element.node).some(
    (name) =>
      !name.startsWith("@_") &&
      !name.startsWith("#") &&
      !/^x14(?:ac)?:conditionalFormatting$/i.test(name),
  );
}

function associationTargets(
  elements: readonly WorksheetXmlElement[],
  relationships: ReadonlyMap<string, PackageRelationship>,
): string[] {
  const targets = new Set<string>();
  const pending = [...elements];
  for (let index = 0; index < pending.length; index++) {
    const element = pending[index]!;
    for (const [attribute, value] of Object.entries(element.node)) {
      if (!attribute.startsWith("@_") || typeof value !== "string") continue;
      const [prefix, name] = splitXmlName(attribute.slice(2));
      if (!prefix || (name !== "id" && name !== "embed" && name !== "link")) continue;
      const namespace = element.bindings.get(prefix);
      if (namespace !== REL_NS && namespace !== STRICT_REL_NS) continue;
      const relationship = relationships.get(value);
      if (relationship) targets.add(relationship.target);
    }
    for (const child of worksheetXmlChildren(element)) pending.push(child);
  }
  return [...targets];
}

/** Reports discarded worksheet-level extension content, without interpreting opaque parts. */
export function reportUnknownWorksheetExtensions(
  pkg: OoxmlPackage,
  sheetNames: readonly string[],
  report: CompatibilityReportBuilder,
): void {
  for (const [index, { path, xml }] of pkg.worksheetParts.entries()) {
    if (!xml.includes("extLst")) continue;
    const root = parseWorksheetXml(xml);
    if (!root) continue;
    const name = sheetNames[index] || "Sheet" + (index + 1);
    for (const list of worksheetXmlChildren(root)) {
      if (list.name !== "extLst" || list.namespace !== root.namespace) continue;
      for (const extension of worksheetXmlChildren(list)) {
        if (extension.name !== "ext" || extension.namespace !== root.namespace) continue;
        const uri = worksheetXmlAttribute(extension, "uri");
        const id = uri?.toUpperCase() ?? "";
        // The validation reader already reports its unsupported structures and fields.
        if (id === VALIDATION_EXTENSION) continue;
        const known = NATIVE_WORKSHEET_EXTENSIONS.get(id);
        const children = worksheetXmlChildren(extension);
        const foreign = children.filter(
          (child) =>
            child.namespace !== known?.[0] ||
            child.name !== known?.[1] ||
            (id === CONDITIONAL_FORMATTING_EXTENSION && hasUnreadableConditionalFormatting(child)),
        );
        if (known && children.length && !foreign.length) continue;

        const first = foreign[0]?.name;
        const associated = associationTargets(
          known ? foreign : [extension],
          pkg.relationships(path),
        );
        const locations = associated.slice(0, 3).map((target) => target.slice(0, 160));
        if (associated.length > locations.length)
          locations.push("+" + (associated.length - locations.length));
        const detail = locations.length ? " → " + locations.join(", ") : "";
        report.add(
          "worksheet-extension-omitted",
          "warning",
          name +
            ".extLst[" +
            (uri ?? "?").slice(0, 120) +
            "]" +
            (first ? "." + first : "") +
            detail,
        );
      }
    }
  }
}
