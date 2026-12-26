import { hasShapeObjectFrame } from "@sheetcraft/core/sheet-drawings";
import type { Workbook } from "@sheetcraft/core/workbook";
import type { CompatibilityReportBuilder } from "./report.js";
import { getNativeShapeUnsupportedPath } from "./shape-capabilities.js";
import { getNativeTextBoxUnsupportedPath } from "./textbox-capabilities.js";

/** Reports every drawing kind that is not exported as a native chart or supported text box. */
export function reportOmittedXlsxDrawings(
  workbook: Workbook,
  report?: CompatibilityReportBuilder,
): void {
  for (const sheet of workbook.sheets.values()) {
    for (const drawing of sheet.drawings ?? []) {
      if (drawing.kind === "chart") continue;
      if (
        drawing.kind === "textBox" &&
        hasShapeObjectFrame(drawing) &&
        getNativeTextBoxUnsupportedPath(drawing, sheet) === undefined
      )
        continue;
      if (
        drawing.kind === "shape" &&
        hasShapeObjectFrame(drawing) &&
        getNativeShapeUnsupportedPath(drawing, sheet) === undefined
      )
        continue;
      report?.add(
        "feature-omitted",
        "warning",
        `${sheet.name}.drawings[${JSON.stringify(drawing.id)}].${drawing.kind}`,
      );
    }
  }
}
