import { OoxmlPackage, type ArchiveEntries } from "./ooxml-package.js";
import { decodeXmlEntities } from "./xml-text.js";

// Leave the slash in "/>" for the first alternative so a blank cell cannot
// consume its neighbour's body through the next closing tag.
const WORKSHEET_CELL = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi;

/**
 * Returns numeric worksheet values as they are stored in the XLSX XML.
 *
 * The native worksheet reader eagerly converts date-formatted numeric cells to
 * JavaScript Dates. That loses Excel's two 1900-system sentinel serials (0 and
 * 60) and rounds sub-millisecond times. The codec uses this small, deliberately
 * narrow XML view only to restore a raw number when the worksheet reader produced a Date.
 */
export function readRawWorksheetNumericValues(
  source: OoxmlPackage | Uint8Array,
): readonly ReadonlyMap<string, number>[] {
  const pkg = OoxmlPackage.resolve(source);
  return pkg.worksheetTargets.map((target) => {
    const xml = pkg.getText(target);
    return xml !== undefined ? readRawNumericValues(xml) : new Map<string, number>();
  });
}

/**
 * Returns explicitly stored cell text directions from the XLSX style table.
 *
 * The worksheet style reader maps both readingOrder="0" and readingOrder="1"
 * to "ltr" when importing. Reading-order zero means context-dependent
 * direction, so retain this narrow raw XML view to restore the distinction
 * without replacing the normal style parser.
 */
export function readRawWorksheetTextDirections(
  source: OoxmlPackage | Uint8Array,
): readonly ReadonlyMap<string, "context" | "ltr" | "rtl">[] {
  const pkg = OoxmlPackage.resolve(source);
  const styles = pkg.stylesText;
  if (!pkg.workbookBytes || !pkg.has("xl/_rels/workbook.xml.rels") || !styles) return [];
  const directionsByStyle = readTextDirectionsByStyle(styles);
  if (!directionsByStyle.size) return [];
  return pkg.worksheetTargets.map((target) => {
    const xml = pkg.getText(target);
    return xml !== undefined
      ? readRawTextDirections(xml, directionsByStyle)
      : new Map<string, "context" | "ltr" | "rtl">();
  });
}

/** Reads raw cell formulas directly from worksheet XML so hyperlink cells retain their formula source. */
export function readRawWorksheetFormulas(
  source: OoxmlPackage | Uint8Array,
): readonly ReadonlyMap<string, string>[] {
  const pkg = OoxmlPackage.resolve(source);
  return pkg.worksheetTargets.map((target) => {
    const xml = pkg.getText(target);
    const formulas = new Map<string, string>();
    if (xml === undefined) return formulas;
    for (const cell of xml.matchAll(WORKSHEET_CELL)) {
      const address = readAttribute(cell[1] ?? "", "r");
      const formula = /<f\b[^>]*>([\s\S]*?)<\/f>/i.exec(cell[2] ?? "")?.[1];
      if (address && formula !== undefined)
        formulas.set(address.toUpperCase(), `=${decodeXmlEntities(formula)}`);
    }
    return formulas;
  });
}

/** Workbook-order worksheet part names resolved through workbook relationships. */
export function readXlsxWorksheetPartTargets(
  source: OoxmlPackage | ArchiveEntries,
): readonly string[] {
  return OoxmlPackage.resolve(source).worksheetTargets;
}

function readAttribute(attributes: string, name: string): string | undefined {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`\\b${escapedName}\\s*=\\s*(["'])(.*?)\\1`, "i").exec(attributes);
  return match?.[2];
}

function readRawNumericValues(xml: string): ReadonlyMap<string, number> {
  const values = new Map<string, number>();
  for (const cell of xml.matchAll(WORKSHEET_CELL)) {
    const attributes = cell[1] ?? "";
    const address = /\br="([A-Z]+[1-9]\d*)"/i.exec(attributes)?.[1];
    const type = /\bt="([^"]+)"/i.exec(attributes)?.[1];
    const body = cell[2] ?? "";
    // Formula cells own their displayed values through Core formula evaluation;
    // never turn a formula into a literal merely because it has a numeric cache.
    if (!address || (type !== undefined && type !== "n") || /<f(?:\s|>)/i.test(body)) continue;
    const raw = /<v>([^<]+)<\/v>/i.exec(body)?.[1];
    if (!raw) continue;
    const value = Number(raw);
    if (Number.isFinite(value)) values.set(address.toUpperCase(), value);
  }
  return values;
}

function readTextDirectionsByStyle(
  stylesXml: string,
): ReadonlyMap<number, "context" | "ltr" | "rtl"> {
  const directions = new Map<number, "context" | "ltr" | "rtl">();
  const cellXfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/i.exec(stylesXml)?.[1];
  if (!cellXfs) return directions;
  let styleIndex = 0;
  for (const format of cellXfs.matchAll(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/gi)) {
    const alignmentAttributes = /<alignment\b([^>]*)\/?\s*>/i.exec(format[0] ?? "")?.[1];
    const readingOrder = alignmentAttributes
      ? readAttribute(alignmentAttributes, "readingOrder")
      : undefined;
    const textDirection =
      readingOrder === "0"
        ? "context"
        : readingOrder === "1"
          ? "ltr"
          : readingOrder === "2"
            ? "rtl"
            : undefined;
    if (textDirection) directions.set(styleIndex, textDirection);
    styleIndex += 1;
  }
  return directions;
}

function readRawTextDirections(
  worksheetXml: string,
  directionsByStyle: ReadonlyMap<number, "context" | "ltr" | "rtl">,
): ReadonlyMap<string, "context" | "ltr" | "rtl"> {
  const directions = new Map<string, "context" | "ltr" | "rtl">();
  for (const cell of worksheetXml.matchAll(WORKSHEET_CELL)) {
    const attributes = cell[1] ?? "";
    const address = readAttribute(attributes, "r");
    const styleIndex = Number(readAttribute(attributes, "s") ?? "0");
    const textDirection = Number.isInteger(styleIndex)
      ? directionsByStyle.get(styleIndex)
      : undefined;
    if (address && textDirection) directions.set(address.toUpperCase(), textDirection);
  }
  return directions;
}
