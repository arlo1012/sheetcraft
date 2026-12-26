import { strToU8, zipSync } from "fflate";
import { describe, expect, test, vi } from "vitest";
import { createWorkbook, createWorkbookEvaluator, getActiveSheet } from "@sheetcraft/core/workbook";
import { createAttachmentDrawing } from "../../../shared/attachments/create-attachment-drawing";
import { encodeAttachmentBytes } from "../../../shared/attachments/attachment-bytes";
import { wordAttachmentPrintText } from "../../../modules/attachments/word-preview";
import { createPrintShapeMetrics } from "../../../modules/page-layout/page-print-shapes";
import {
  capturePrintWidgets,
  paintPrintWidget,
} from "../../../modules/page-layout/page-print-widgets";
import { createCanvasImageCache } from "../../../shared/images/canvas-image-cache";

function makeDocxAttachment(documentXml: string, display: "icon" | "document" = "document") {
  const bytes = zipSync({ "word/document.xml": strToU8(documentXml) });
  return {
    filename: "report.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    size: bytes.length,
    data: encodeAttachmentBytes(bytes),
    display,
  };
}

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
    rotate: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 7 })),
    fillText: vi.fn((text: string) => {
      fillText.push(text);
    }),
  } as unknown as CanvasRenderingContext2D;
  return { context, fillText };
}

describe("Word attachment print & PDF text extraction", () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Hello &amp; Welcome</w:t></w:r></w:p>
    <w:p><w:r><w:t>Col1</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>&lt;Col2&gt; &#x2014; ok</w:t></w:r></w:p>
  </w:body>
</w:document>`;

  test("extracts decoded paragraphs, tabs, and XML entities from word/document.xml", () => {
    const attachment = makeDocxAttachment(sampleXml);
    const extracted = wordAttachmentPrintText(attachment);
    expect(extracted).toBe("Hello & Welcome\nCol1\t<Col2> — ok");
    expect(wordAttachmentPrintText(attachment)).toBe(extracted);

    expect(
      wordAttachmentPrintText({
        filename: "notes.txt",
        mimeType: "text/plain",
        size: 3,
        data: "YWJj",
        display: "document",
      }),
    ).toBeUndefined();

    expect(
      wordAttachmentPrintText({
        filename: "broken.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        size: 3,
        data: "YWJj",
        display: "document",
      }),
    ).toBeUndefined();
  });

  test("paints extracted Word text for document display and file size for icon display", () => {
    const workbook = createWorkbook({ id: "print-word", sheetId: "sheet-1" });
    const sheet = getActiveSheet(workbook);
    const docDrawing = createAttachmentDrawing(
      "doc-1",
      { row: 0, column: 0 },
      makeDocxAttachment(sampleXml, "document"),
    );
    const iconDrawing = createAttachmentDrawing(
      "doc-2",
      { row: 0, column: 0 },
      makeDocxAttachment(sampleXml, "icon"),
    );
    sheet.drawings = [docDrawing, iconDrawing];

    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    const metrics = createPrintShapeMetrics(sheet, evaluator);
    const widgets = capturePrintWidgets(sheet, evaluator, metrics);
    const docCtx = createMockContext();
    paintPrintWidget(docCtx.context, widgets[0]!, {
      viewport: { x: 0, y: 0, width: 1000, height: 1000 },
      sheet,
      evaluator,
      revision: 1,
      images: createCanvasImageCache(() => {}),
      locale: "en-US",
      dateSystem: "1900",
    });
    expect(docCtx.fillText.join("\n")).toContain("Hello & Welcome");
    expect(docCtx.fillText.join("\n")).toContain("<Col2> — ok");

    const iconCtx = createMockContext();
    paintPrintWidget(iconCtx.context, widgets[1]!, {
      viewport: { x: 0, y: 0, width: 1000, height: 1000 },
      sheet,
      evaluator,
      revision: 1,
      images: createCanvasImageCache(() => {}),
      locale: "en-US",
      dateSystem: "1900",
    });
    expect(iconCtx.fillText).toContain("report.docx");
    expect(iconCtx.fillText.join("\n")).toContain("KB");
  });

  test("renders stored Word and text attachments when resolvedAttachments supplies bytes and falls back to size when missing", () => {
    const docxBytes = zipSync({ "word/document.xml": strToU8(sampleXml) });
    const txtBytes = new TextEncoder().encode("External text line");
    const workbook = createWorkbook({ id: "print-stored-att", sheetId: "sheet-1" });
    const sheet = getActiveSheet(workbook);
    const docxDrawing = createAttachmentDrawing(
      "stored-docx",
      { row: 0, column: 0 },
      {
        filename: "stored.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        size: docxBytes.length,
        assetId: "attachment-docx-1",
        display: "document",
      },
    );
    const txtDrawing = createAttachmentDrawing(
      "stored-txt",
      { row: 4, column: 0 },
      {
        filename: "stored.txt",
        mimeType: "text/plain",
        size: txtBytes.length,
        assetId: "attachment-txt-1",
        display: "document",
      },
    );
    sheet.drawings = [docxDrawing, txtDrawing];

    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    const metrics = createPrintShapeMetrics(sheet, evaluator);

    // Without resolved bytes -> falls back to filename + KB.
    const unresolvedWidgets = capturePrintWidgets(sheet, evaluator, metrics);
    const fallbackCtx = createMockContext();
    paintPrintWidget(fallbackCtx.context, unresolvedWidgets[0]!, {
      viewport: { x: 0, y: 0, width: 1000, height: 1000 },
      sheet,
      evaluator,
      revision: 1,
      images: createCanvasImageCache(() => {}),
      locale: "en-US",
      dateSystem: "1900",
    });
    expect(fallbackCtx.fillText).toContain("stored.docx");
    expect(fallbackCtx.fillText.join("\n")).toContain("KB");

    // With resolved bytes -> renders extracted Word and plain text.
    const resolved = new Map<string, Uint8Array>([
      ["attachment-docx-1", docxBytes],
      ["attachment-txt-1", txtBytes],
    ]);
    const widgets = capturePrintWidgets(sheet, evaluator, metrics, undefined, undefined, resolved);
    const docxCtx = createMockContext();
    paintPrintWidget(docxCtx.context, widgets[0]!, {
      viewport: { x: 0, y: 0, width: 1000, height: 1000 },
      sheet,
      evaluator,
      revision: 1,
      images: createCanvasImageCache(() => {}),
      locale: "en-US",
      dateSystem: "1900",
    });
    expect(docxCtx.fillText.join("\n")).toContain("Hello & Welcome");
    expect(docxCtx.fillText.join("\n")).toContain("<Col2> — ok");

    const txtCtx = createMockContext();
    paintPrintWidget(txtCtx.context, widgets[1]!, {
      viewport: { x: 0, y: 0, width: 1000, height: 1000 },
      sheet,
      evaluator,
      revision: 1,
      images: createCanvasImageCache(() => {}),
      locale: "en-US",
      dateSystem: "1900",
    });
    expect(txtCtx.fillText.join("\n")).toContain("External text line");
  });
});
