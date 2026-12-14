import { attr, child, nodes, type XmlNode } from "./pivot-xml.js";
import { colorPalette, readRichText } from "./native/reader-styles.js";
import { textValue } from "./native/reader-xml.js";
import { OoxmlPackage, type ArchiveEntries } from "./ooxml-package.js";

/** Reports cells whose rich text runs contain `<rPr>` properties unsupported by Core. */
export function readXlsxTextRunStyleLosses(
  source: OoxmlPackage | ArchiveEntries,
): readonly ReadonlySet<string>[] {
  const pkg = OoxmlPackage.resolve(source);
  const workbookPart =
    [...pkg.relationships("").values()].find((rel) => rel.type.endsWith("/officeDocument"))
      ?.target ?? "xl/workbook.xml";
  const workbookRels = [...pkg.relationships(workbookPart).values()];
  const partByType = (type: string) =>
    workbookRels.find((entry) => entry.type.endsWith(`/${type}`))?.target;

  const sharedPart = partByType("sharedStrings");
  const themePart = partByType("theme");
  const stylesPart =
    partByType("styles") ?? (pkg.has("xl/styles.xml") ? "xl/styles.xml" : undefined);
  const themeXml = themePart ? pkg.getXml(themePart) : undefined;
  const stylesXml = stylesPart ? pkg.getXml(stylesPart) : undefined;
  const palette = colorPalette(themeXml, stylesXml ? child(stylesXml, "styleSheet") : undefined);

  const hasUnsupportedRunStyle = (node: XmlNode): boolean =>
    Boolean(readRichText(node, palette).hasUnsupportedStyle);

  const sharedNode = sharedPart ? pkg.getXml(sharedPart) : undefined;
  const shared = sharedNode ? nodes(child(sharedNode, "sst").si).map(hasUnsupportedRunStyle) : [];
  return pkg.worksheetTargets.map((part) => {
    const result = new Set<string>();
    const worksheet = child(pkg.getXml(part) ?? {}, "worksheet");
    for (const row of nodes(child(worksheet, "sheetData").row))
      for (const cell of nodes(row.c)) {
        const type = attr(cell, "t");
        if (
          (type === "inlineStr" && hasUnsupportedRunStyle(child(cell, "is"))) ||
          (type === "s" &&
            (() => {
              const indexText = textValue(cell.v).trim();
              return /^\d+$/.test(indexText) && shared[Number(indexText)];
            })())
        )
          result.add(attr(cell, "r").toUpperCase());
      }
    return result;
  });
}
