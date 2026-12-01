import { attr, child, nodes, type XmlNode } from "./pivot-xml.js";
import { OoxmlPackage, type ArchiveEntries } from "./ooxml-package.js";

function hasRunStyle(node: XmlNode): boolean {
  return nodes(node.r).some((run) =>
    nodes(run.rPr).some((style) =>
      Object.keys(style).some((key) => !key.startsWith("@_xmlns") && key !== "#text"),
    ),
  );
}

/** The text reader retains characters but currently flattens run-level typography. */
export function readXlsxTextRunStyleLosses(
  source: OoxmlPackage | ArchiveEntries,
): readonly ReadonlySet<string>[] {
  const pkg = OoxmlPackage.resolve(source);
  const relation = [...pkg.relationships("xl/workbook.xml").values()].find((entry) =>
    entry.type.endsWith("/sharedStrings"),
  );
  const sharedNode = relation ? pkg.getXml(relation.target) : undefined;
  const shared = sharedNode ? nodes(child(sharedNode, "sst").si).map(hasRunStyle) : [];
  return pkg.worksheetTargets.map((part) => {
    const result = new Set<string>();
    const worksheet = child(pkg.getXml(part) ?? {}, "worksheet");
    for (const row of nodes(child(worksheet, "sheetData").row))
      for (const cell of nodes(row.c)) {
        const type = attr(cell, "t");
        if (
          (type === "inlineStr" && hasRunStyle(child(cell, "is"))) ||
          (type === "s" &&
            typeof cell.v === "string" &&
            /^\d+$/.test(cell.v) &&
            shared[Number(cell.v)])
        )
          result.add(attr(cell, "r").toUpperCase());
      }
    return result;
  });
}
