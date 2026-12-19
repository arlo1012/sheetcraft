import { XMLParser } from "fast-xml-parser";
import { MAIN_NS, type XmlNode } from "../pivot-xml.js";

const STRICT_MAIN_NS = "http://purl.oclc.org/ooxml/spreadsheetml/main";

const parser = new XMLParser({
  ignoreAttributes: false,
  parseAttributeValue: false,
  parseTagValue: false,
  trimValues: false,
  stopNodes: ["*.sheetData"],
});

export type WorksheetXmlElement = {
  name: string;
  namespace: string | undefined;
  bindings: ReadonlyMap<string, string>;
  node: XmlNode;
};

export function splitXmlName(name: string): [prefix: string, local: string] {
  const separator = name.indexOf(":");
  return separator < 0 ? ["", name] : [name.slice(0, separator), name.slice(separator + 1)];
}

function elements(node: XmlNode, inherited: ReadonlyMap<string, string>): WorksheetXmlElement[] {
  return Object.entries(node).flatMap(([qualified, value]) => {
    if (qualified.startsWith("@_") || qualified.startsWith("#") || qualified.startsWith("?"))
      return [];
    return (Array.isArray(value) ? value : [value]).map((item) => {
      const node = item && typeof item === "object" ? (item as XmlNode) : { "#text": item };
      const bindings = new Map(inherited);
      for (const [key, value] of Object.entries(node)) {
        if (key === "@_xmlns") bindings.set("", String(value));
        else if (key.startsWith("@_xmlns:")) bindings.set(key.slice(8), String(value));
      }
      const [prefix, name] = splitXmlName(qualified);
      return { name, namespace: bindings.get(prefix) ?? (prefix ? undefined : ""), bindings, node };
    });
  });
}

export function worksheetXmlChildren(element: WorksheetXmlElement): WorksheetXmlElement[] {
  return elements(element.node, element.bindings);
}

export function worksheetXmlAttribute(
  element: WorksheetXmlElement,
  name: string,
): string | undefined {
  const value = element.node["@_" + name];
  return typeof value === "string" ? value : undefined;
}

export function parseXmlRoots(xml: string): readonly WorksheetXmlElement[] {
  return elements(parser.parse(xml) as XmlNode, new Map());
}

export function parseWorksheetXml(xml: string): WorksheetXmlElement | undefined {
  return parseXmlRoots(xml).find(
    ({ name, namespace }) =>
      name === "worksheet" &&
      namespace !== undefined &&
      [MAIN_NS, STRICT_MAIN_NS, ""].includes(namespace),
  );
}
