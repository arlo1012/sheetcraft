import { describe, expect, test, vi } from "vitest";
import { createWorkbook, createWorkbookEvaluator, getActiveSheet } from "@sheetcraft/core/workbook";
import { createAttachmentDrawing } from "../../../shared/attachments/create-attachment-drawing";
import {
  encodeFlowchartAttachment,
  type FlowchartDocument,
} from "../../../modules/flowcharts/flowchart-document";
import { createFlowchartTemplate } from "../../../modules/flowcharts/flowchart-templates";
import {
  encodeMindMapAttachment,
  type MindMapDocument,
} from "../../../modules/mind-maps/mind-map-document";
import { createPrintShapeMetrics } from "../../../modules/page-layout/page-print-shapes";
import {
  capturePrintWidgets,
  paintPrintWidget,
} from "../../../modules/page-layout/page-print-widgets";
import { createCanvasImageCache } from "../../../shared/images/canvas-image-cache";

function createMockContext() {
  const fillText: string[] = [];
  const context = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "left",
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    rect: vi.fn(),
    roundRect: vi.fn(),
    clip: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    ellipse: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
    fillText: vi.fn((text: string) => {
      fillText.push(text);
    }),
  } as unknown as CanvasRenderingContext2D;
  return { context, fillText };
}

describe("mind map and flowchart print & PDF rendering", () => {
  test("paints document-mode mind map attachments visually instead of a file card", () => {
    const workbook = createWorkbook({ id: "print-mind-map", sheetId: "sheet-1" });
    const sheet = getActiveSheet(workbook);
    const doc: MindMapDocument = {
      format: "sheetcraft-mindmap",
      version: 1,
      title: "Launch Plan",
      layout: "right",
      theme: "green",
      root: {
        id: "root",
        text: "Product Launch",
        collapsed: false,
        children: [
          { id: "c1", text: "Design", collapsed: false, children: [] },
          { id: "c2", text: "QA", collapsed: false, children: [] },
        ],
      },
    };
    sheet.drawings = [
      createAttachmentDrawing("mm-1", { row: 0, column: 0 }, encodeMindMapAttachment(doc)),
    ];

    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    const metrics = createPrintShapeMetrics(sheet, evaluator);
    const widgets = capturePrintWidgets(sheet, evaluator, metrics);
    expect(widgets).toHaveLength(1);

    const { context, fillText } = createMockContext();
    paintPrintWidget(context, widgets[0]!, {
      viewport: { x: 0, y: 0, width: 1000, height: 1000 },
      sheet,
      evaluator,
      revision: 1,
      images: createCanvasImageCache(() => {}),
      locale: "en-US",
      dateSystem: "1900",
    });

    expect(fillText).toContain("Product Launch");
    expect(fillText).toContain("Design");
    expect(fillText).toContain("QA");
    expect(fillText).not.toContain(encodeMindMapAttachment(doc).filename);
  });

  test("paints document-mode flowchart attachments with nodes and edge labels", () => {
    const workbook = createWorkbook({ id: "print-flowchart", sheetId: "sheet-1" });
    const sheet = getActiveSheet(workbook);
    const doc: FlowchartDocument = createFlowchartTemplate("basic", "en-US");
    doc.nodes[0]!.text = "Start";
    doc.nodes[1]!.text = "Approve";
    doc.edges[0]!.label = "Submit";
    sheet.drawings = [
      createAttachmentDrawing("fc-1", { row: 0, column: 0 }, encodeFlowchartAttachment(doc)),
    ];

    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    const metrics = createPrintShapeMetrics(sheet, evaluator);
    const widgets = capturePrintWidgets(sheet, evaluator, metrics);
    expect(widgets).toHaveLength(1);

    const { context, fillText } = createMockContext();
    paintPrintWidget(context, widgets[0]!, {
      viewport: { x: 0, y: 0, width: 1000, height: 1000 },
      sheet,
      evaluator,
      revision: 1,
      images: createCanvasImageCache(() => {}),
      locale: "en-US",
      dateSystem: "1900",
    });

    expect(fillText).toContain("Start");
    expect(fillText).toContain("Approve");
    expect(fillText).toContain("Submit");
  });

  test("keeps icon-mode mind map attachments as file cards", () => {
    const workbook = createWorkbook({ id: "print-mm-icon", sheetId: "sheet-1" });
    const sheet = getActiveSheet(workbook);
    const encoded = {
      ...encodeMindMapAttachment({
        format: "sheetcraft-mindmap",
        version: 1,
        title: "Hidden Diagram",
        layout: "right",
        theme: "blue",
        root: { id: "root", text: "Central", collapsed: false, children: [] },
      }),
      display: "icon" as const,
    };
    sheet.drawings = [createAttachmentDrawing("mm-icon", { row: 0, column: 0 }, encoded)];

    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    const metrics = createPrintShapeMetrics(sheet, evaluator);
    const widgets = capturePrintWidgets(sheet, evaluator, metrics);
    const { context, fillText } = createMockContext();
    paintPrintWidget(context, widgets[0]!, {
      viewport: { x: 0, y: 0, width: 1000, height: 1000 },
      sheet,
      evaluator,
      revision: 1,
      images: createCanvasImageCache(() => {}),
      locale: "en-US",
      dateSystem: "1900",
    });

    expect(fillText).toContain(encoded.filename);
    expect(fillText).not.toContain("Central");
  });
});
