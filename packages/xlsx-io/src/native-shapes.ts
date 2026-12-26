import { hasShapeObjectFrame } from "@sheetcraft/core/sheet-drawings";
import type { Workbook } from "@sheetcraft/core/workbook";
import { appendNativeDrawingAnchor, ensureNativeDrawingPart } from "./drawing-parts.js";
import { assertFreshTextBoxProfile } from "./native/textbox-export-profile.js";
import { nativeShapeAnchorXml } from "./native/writer-shapes.js";
import type { CompatibilityReportBuilder } from "./report.js";
import { assertSupportedNativeShape } from "./shape-capabilities.js";

/** Writes canonical preset shapes into the shared worksheet drawing part. */
export function writeXlsxShapes(
  entries: Record<string, Uint8Array>,
  workbook: Workbook,
  options?: { freshExport: true; report?: CompatibilityReportBuilder },
): void {
  if (
    options &&
    [...workbook.sheets.values()].some((sheet) =>
      sheet.drawings?.some((drawing) => drawing.kind === "shape" && hasShapeObjectFrame(drawing)),
    )
  )
    assertFreshTextBoxProfile(entries);
  for (const [index, sheet] of [...workbook.sheets.values()].entries()) {
    for (const drawing of sheet.drawings ?? []) {
      if (drawing.kind !== "shape" || !hasShapeObjectFrame(drawing)) continue;
      assertSupportedNativeShape(
        drawing,
        sheet,
        `${sheet.name}.drawings[${JSON.stringify(drawing.id)}]`,
      );
      const { part, objectId } = ensureNativeDrawingPart(
        entries,
        `xl/worksheets/sheet${index + 1}.xml`,
      );
      appendNativeDrawingAnchor(
        entries,
        part,
        nativeShapeAnchorXml(
          drawing,
          sheet,
          objectId,
          options ? "excel-horizontal-editable" : undefined,
        ),
        drawing.id,
      );
      if (options && drawing.shapeText?.layout.lineOrder === "rtl")
        options.report?.add(
          "textbox-layout-normalized",
          "warning",
          `${sheet.name}.drawings[${JSON.stringify(drawing.id)}].shapeText.layout.lineOrder`,
        );
    }
  }
}
