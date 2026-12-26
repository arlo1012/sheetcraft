import type { ShapeLineEnd } from "@sheetcraft/core/shape-line-ends";
import type { SheetFramedGraphicDrawing } from "@sheetcraft/core/sheet-drawings";
import type { Sheet } from "@sheetcraft/core/workbook";
import { xml } from "../pivot-xml.js";
import {
  assertSupportedNativeShape,
  LINE_END_DIM_TO_OOXML,
  LINE_END_KIND_TO_OOXML,
  resolveNativeShapePreset,
  SHAPE_DASH_TO_OOXML,
} from "../shape-capabilities.js";
import {
  shapeAnchorEnvelope,
  shapeFillXml,
  shapeLineXml,
  writeShapeTextBody,
  type TextBoxExportProfile,
} from "./writer-textboxes.js";

const px = (value: number) => Math.round(value * 9525);

function lineEndXml(tag: "headEnd" | "tailEnd", end: ShapeLineEnd | undefined): string {
  if (!end) return "";
  const w = end.width ? ` w="${LINE_END_DIM_TO_OOXML[end.width]}"` : "";
  const len = end.length ? ` len="${LINE_END_DIM_TO_OOXML[end.length]}"` : "";
  return `<a:${tag} type="${LINE_END_KIND_TO_OOXML[end.kind]}"${w}${len}/>`;
}

function shapeTextXml(drawing: SheetFramedGraphicDrawing, profile?: TextBoxExportProfile): string {
  if (drawing.shapeText) return writeShapeTextBody(drawing, profile);
  if (drawing.text === "") return "";
  return writeShapeTextBody(
    {
      ...drawing,
      shapeText: {
        layout: {
          blockAlignment: "start",
          direction: "horizontal",
          lineOrder: "ltr",
          marginsPt: { leftPt: 7.2, rightPt: 7.2, topPt: 3.6, bottomPt: 3.6 },
          wrap: true,
          overflow: false,
          autoFit: "none",
          keepFlat: false,
        },
        paragraph: {
          alignment: "left",
          beforePt: 0,
          afterPt: 0,
          lineSpacing: { kind: "normal" },
        },
        fontFamily: "Calibri",
      },
    },
    profile,
  );
}

/** A complete OOXML `<xdr:sp>` anchor for a canonical preset shape. */
export function nativeShapeAnchorXml(
  drawing: SheetFramedGraphicDrawing,
  sheet: Sheet,
  objectId: number,
  profile?: TextBoxExportProfile,
): string {
  assertSupportedNativeShape(
    drawing,
    sheet,
    `${sheet.name}.drawings[${JSON.stringify(drawing.id)}]`,
  );
  if (!Number.isSafeInteger(objectId) || objectId < 1)
    throw new RangeError("Invalid native drawing object ID.");
  const { tag, attrs, position, rect } = shapeAnchorEnvelope(drawing, sheet);
  const preset = resolveNativeShapePreset(drawing);
  const adjustments = Object.entries(drawing.shapeGeometry?.adjustments ?? {});
  const avLst = adjustments.length
    ? `<a:avLst>${adjustments.map(([name, val]) => `<a:gd name="${xml(name)}" fmla="val ${Math.round(val)}"/>`).join("")}</a:avLst>`
    : "<a:avLst/>";
  const deg = ((drawing.rotation % 360) + 360) % 360;
  const rot = Math.round(deg * 60000) % 21600000;
  const xfrmAttrs = `${rot ? ` rot="${rot}"` : ""}${drawing.shapeFlipX ? ' flipH="1"' : ""}${drawing.shapeFlipY ? ' flipV="1"' : ""}`;
  const spProps = drawing.shapeProperties;
  const cNvPrAttrs =
    `id="${objectId}" name="${xml(drawing.name)}"` +
    `${spProps?.altTitle ? ` title="${xml(spProps.altTitle)}"` : ""}` +
    `${spProps?.altDescription ? ` descr="${xml(spProps.altDescription)}"` : ""}` +
    `${drawing.hidden ? ' hidden="1"' : ""}`;
  const cNvSpPr = spProps?.lockAspectRatio
    ? '<xdr:cNvSpPr><a:spLocks noChangeAspect="1"/></xdr:cNvSpPr>'
    : "<xdr:cNvSpPr/>";
  const lineChoice = drawing.shapeStyle?.line;
  const dash = lineChoice?.kind === "value" ? SHAPE_DASH_TO_OOXML[lineChoice.value.dash] : "solid";
  const endsXml =
    `${lineEndXml("headEnd", drawing.shapeLineEnds?.begin)}` +
    `${lineEndXml("tailEnd", drawing.shapeLineEnds?.end)}`;
  const clientAttrs =
    `${spProps?.locked === false ? ' fLocksWithSheet="0"' : ""}` +
    `${spProps?.printObject === false ? ' fPrintsWithSheet="0"' : ""}`;
  return `<xdr:${tag}${attrs}>${position}<xdr:sp><xdr:nvSpPr><xdr:cNvPr ${cNvPrAttrs}/>${cNvSpPr}</xdr:nvSpPr><xdr:spPr><a:xfrm${xfrmAttrs}><a:off x="${px(rect.x)}" y="${px(rect.y)}"/><a:ext cx="${px(rect.width)}" cy="${px(rect.height)}"/></a:xfrm><a:prstGeom prst="${xml(preset)}">${avLst}</a:prstGeom>${shapeFillXml(drawing.shapeStyle?.fill, drawing.fill)}${shapeLineXml(drawing, { dash, endsXml })}<a:effectLst/></xdr:spPr>${shapeTextXml(drawing, profile)}</xdr:sp><xdr:clientData${clientAttrs}/></xdr:${tag}>`;
}
