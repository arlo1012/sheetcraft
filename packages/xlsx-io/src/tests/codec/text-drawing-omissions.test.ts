import { unzipSync } from "fflate";
import { expect, test } from "vitest";
import {
  createWorkbook,
  getActiveSheet,
  getCellContent,
  setCellContent,
} from "@sheetcraft/core/workbook";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import type { SheetDrawing, SheetGraphicDrawing } from "@sheetcraft/core/sheet-drawings";
import { decodeXlsx, encodeXlsx } from "../../index.js";

test.each(["textBox", "wordArt", "icon", "equation"] as const)(
  "%s XLSX omission is located and does not change the workbook",
  async (kind) => {
    const workbook = createWorkbook({ id: "text-drawing", sheetId: "sheet", sheetName: "Data" });
    const sheet = getActiveSheet(workbook);
    const drawing: SheetGraphicDrawing = {
      id: kind,
      kind,
      name: "Synthetic text",
      anchor: { row: 1, column: 1 },
      offsetX: 8,
      offsetY: 8,
      width: 240,
      height: 120,
      text: "Line one\nLine two",
      shape: "rectangle",
      fill: "#abcdef",
      stroke: "#123456",
      strokeWidth: 3,
      color: "#654321",
      fontSize: 28,
      bold: true,
      italic: false,
      rotation: 15,
    };
    sheet.drawings = [drawing];
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: "Kept cell" });
    const before = serializeWorkbook(workbook);
    const encoded = await encodeXlsx(workbook);
    expect(encoded.report.issues).toContainEqual(
      expect.objectContaining({
        code: "feature-omitted",
        severity: "warning",
        locations: [`Data.drawings[${JSON.stringify(kind)}].${kind}`],
      }),
    );
    expect(
      Object.keys(unzipSync(encoded.bytes)).filter((path) =>
        /^xl\/(drawings|charts|media)\//.test(path),
      ),
    ).toEqual([]);
    expect(serializeWorkbook(workbook)).toEqual(before);
    const decoded = await decodeXlsx(encoded.bytes);
    expect(getActiveSheet(decoded.workbook).drawings ?? []).toEqual([]);
    expect(getCellContent(getActiveSheet(decoded.workbook), { row: 0, column: 0 })).toEqual({
      kind: "literal",
      value: "Kept cell",
    });
  },
);

const widgetDrawings: Array<[SheetDrawing["kind"], SheetDrawing]> = [
  [
    "attachment",
    {
      id: "attachment",
      kind: "attachment",
      name: "notes.txt",
      anchor: { row: 1, column: 1 },
      offsetX: 8,
      offsetY: 8,
      width: 240,
      height: 120,
      text: "",
      shape: "rectangle",
      fill: "#ffffff",
      stroke: "#d1d5db",
      strokeWidth: 1,
      color: "#111827",
      fontSize: 12,
      bold: false,
      italic: false,
      rotation: 0,
      attachment: {
        filename: "notes.txt",
        mimeType: "text/plain",
        size: 5,
        data: "aGVsbG8=",
        display: "icon",
      },
    },
  ],
  [
    "camera",
    {
      id: "camera",
      kind: "camera",
      name: "Camera",
      anchor: { row: 1, column: 1 },
      offsetX: 8,
      offsetY: 8,
      width: 240,
      height: 120,
      text: "",
      shape: "rectangle",
      fill: "#ffffff",
      stroke: "#d1d5db",
      strokeWidth: 1,
      color: "#111827",
      fontSize: 12,
      bold: false,
      italic: false,
      rotation: 0,
      camera: {
        sheetId: "sheet",
        range: { start: { row: 0, column: 0 }, end: { row: 1, column: 1 } },
        gridLines: true,
      },
    },
  ],
  [
    "control",
    {
      id: "control",
      kind: "control",
      name: "Check Box",
      anchor: { row: 1, column: 1 },
      offsetX: 8,
      offsetY: 8,
      width: 160,
      height: 40,
      text: "",
      shape: "rectangle",
      fill: "#ffffff",
      stroke: "#d1d5db",
      strokeWidth: 1,
      color: "#111827",
      fontSize: 12,
      bold: false,
      italic: false,
      rotation: 0,
      control: {
        type: "checkbox",
        label: "Agree",
        linkedCell: null,
        source: null,
        items: [],
        min: 0,
        max: 100,
        step: 1,
        optionValue: 1,
        resetValue: 0,
      },
    },
  ],
  [
    "slicer",
    {
      id: "slicer",
      kind: "slicer",
      name: "Region",
      anchor: { row: 1, column: 1 },
      offsetX: 8,
      offsetY: 8,
      width: 168,
      height: 210,
      text: "",
      shape: "rectangle",
      fill: "#ffffff",
      stroke: "#5b9bd5",
      strokeWidth: 1,
      color: "#202124",
      fontSize: 12,
      bold: false,
      italic: false,
      rotation: 0,
      slicer: { tableId: "table-1", columnId: "col-1" },
    },
  ],
];

test.each(widgetDrawings)(
  "%s XLSX omission is located and does not change the workbook",
  async (kind, drawing) => {
    const workbook = createWorkbook({ id: "widget-drawing", sheetId: "sheet", sheetName: "Data" });
    const sheet = getActiveSheet(workbook);
    sheet.drawings = [drawing];
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: "Kept cell" });
    const before = serializeWorkbook(workbook);
    const encoded = await encodeXlsx(workbook);
    expect(encoded.report.issues).toContainEqual(
      expect.objectContaining({
        code: "feature-omitted",
        severity: "warning",
        locations: [`Data.drawings[${JSON.stringify(kind)}].${kind}`],
      }),
    );
    expect(serializeWorkbook(workbook)).toEqual(before);
    const decoded = await decodeXlsx(encoded.bytes);
    expect(getActiveSheet(decoded.workbook).drawings ?? []).toEqual([]);
    expect(getCellContent(getActiveSheet(decoded.workbook), { row: 0, column: 0 })).toEqual({
      kind: "literal",
      value: "Kept cell",
    });
  },
);
