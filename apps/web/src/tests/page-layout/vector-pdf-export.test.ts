import { unzlibSync } from "fflate";
import { afterEach, describe, expect, test, vi } from "vitest";
import { cloneSheetPageSetup, DEFAULT_SHEET_PAGE_SETUP } from "@sheetcraft/core/page-setup";
import {
  createSheet,
  createSheetEvaluator,
  createWorkbook,
  getActiveSheet,
} from "@sheetcraft/core/workbook";
import { collectPrintJobPages } from "../../modules/page-layout/page-print-job";
import {
  buildPdfExportFilename,
  buildPrintPreviewPdf,
  createPrintPreviewPdfBytes,
  exportPrintPreviewPdf,
} from "../../modules/page-layout/page-print-pdf";
import { createPrintPreviewDocument } from "../../modules/page-layout/page-print-renderer";
import {
  createVectorPdfWriter,
  encodePdfUtf16BeHex,
  encodePdfWinAnsiLiteral,
} from "../../modules/page-layout/vector-pdf-writer";
import * as downloadModule from "../../shared/files/download";

const latin1Decoder = new TextDecoder("latin1");

function parseAndVerifyPdf(bytes: Uint8Array) {
  const text = latin1Decoder.decode(bytes);
  expect(text.startsWith("%PDF-1.4\n")).toBe(true);

  const startxrefMatch = /startxref\n(\d+)\n%%EOF\s*$/u.exec(text);
  expect(startxrefMatch).not.toBeNull();
  const xrefOffset = Number(startxrefMatch![1]);
  expect(text.slice(xrefOffset, xrefOffset + 5)).toBe("xref\n");

  const xrefSection = text.slice(xrefOffset);
  const headerMatch = /^xref\n0 (\d+)\n/u.exec(xrefSection);
  expect(headerMatch).not.toBeNull();
  const size = Number(headerMatch![1]);

  const trailerMatch =
    /trailer\n<<\s*\/Size\s+(\d+)\s+\/Root\s+(\d+)\s+0\s+R(?:\s+\/Info\s+(\d+)\s+0\s+R)?\s*>>/u.exec(
      xrefSection,
    );
  expect(trailerMatch).not.toBeNull();
  expect(Number(trailerMatch![1])).toBe(size);

  const entriesStart = headerMatch![0].length;
  const offsets: number[] = [];
  for (let i = 0; i < size; i += 1) {
    const row = xrefSection.slice(entriesStart + i * 20, entriesStart + (i + 1) * 20);
    expect(row).toHaveLength(20);
    if (i === 0) {
      expect(row).toBe("0000000000 65535 f \n");
      offsets.push(0);
    } else {
      const m = /^(\d{10}) 00000 n \n$/u.exec(row);
      expect(m, `invalid xref row for object ${i}: ${JSON.stringify(row)}`).not.toBeNull();
      const offset = Number(m![1]);
      offsets.push(offset);
      expect(text.slice(offset, offset + `${i} 0 obj\n`.length)).toBe(`${i} 0 obj\n`);
    }
  }

  const objects = new Map<number, string>();
  for (let i = 1; i < size; i += 1) {
    const start = offsets[i]!;
    const endIdx = text.indexOf("\nendobj\n", start);
    expect(endIdx).toBeGreaterThan(start);
    objects.set(i, text.slice(start + `${i} 0 obj\n`.length, endIdx));
  }

  return { text, size, xrefOffset, offsets, objects };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("vector-pdf-writer low-level PDF 1.4 compliance", () => {
  test("emits valid %PDF-1.4 header, exact byte xref offsets, Catalog/Pages/Page tree, and balanced q/Q", () => {
    const pdf = createVectorPdfWriter({ title: "Test Report" });

    const p1 = pdf.addPage({ widthPt: 595.28, heightPt: 841.89 });
    p1.saveState();
    p1.clipRect(36, 36, 523.28, 769.89);
    p1.fillRect(50, 700, 120, 24, "#dbeafe");
    p1.strokeLines(
      [
        { x1: 50, y1: 700, x2: 170, y2: 700 },
        { x1: 50, y1: 724, x2: 170, y2: 724 },
      ],
      { color: "#1e3a8a", lineWidth: 1.5, dashArray: [4, 2], lineCap: "butt" },
    );
    p1.drawText({
      text: "Hello (PDF) \\ WinAnsi €100",
      x: 54,
      y: 708,
      fontSize: 11,
      color: "#111827",
      bold: true,
    });
    p1.restoreState();

    const p2 = pdf.addPage({ widthPt: 841.89, heightPt: 595.28 });
    p2.drawText({
      text: "Italic caption",
      x: 40,
      y: 540,
      fontSize: 10,
      italic: true,
      align: "left",
    });

    const bytes = pdf.finalize();
    const parsed = parseAndVerifyPdf(bytes);

    expect(parsed.objects.get(1)).toBe("<< /Type /Catalog /Pages 2 0 R >>");
    expect(parsed.objects.get(2)).toMatch(/\/Type \/Pages \/Kids \[.*\] \/Count 2/u);
    expect(parsed.text).toContain("/MediaBox [0 0 595.28 841.89]");
    expect(parsed.text).toContain("/MediaBox [0 0 841.89 595.28]");
    expect(parsed.text).toContain("/BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding");
    expect(parsed.text).toContain("/BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding");
    expect(parsed.text).toContain("50 700 120 24 re f");
    expect(parsed.text).toContain("[4 2] 0 d");
    expect(parsed.text).toContain("50 700 m 170 700 l");
    expect(parsed.text).toContain("36 36 523.28 769.89 re W n");
    expect(parsed.text).toContain("(Hello \\(PDF\\) \\\\ WinAnsi \\200100) Tj");

    for (const body of parsed.objects.values()) {
      if (!body.includes("\nstream\n")) continue;
      const streamBody = body.slice(
        body.indexOf("\nstream\n") + 8,
        body.lastIndexOf("\nendstream"),
      );
      const qOpen = (streamBody.match(/^q$/gmu) ?? []).length;
      const qClose = (streamBody.match(/^Q$/gmu) ?? []).length;
      expect(qOpen).toBe(qClose);
      const bt = (streamBody.match(/^BT$/gmu) ?? []).length;
      const et = (streamBody.match(/^ET$/gmu) ?? []).length;
      expect(bt).toBe(et);
    }
  });

  test("encodes CJK and mixed Latin+CJK text via Type0 CIDFont STSong-Light UniGB-UTF16-H UTF-16BE hex", () => {
    expect(encodePdfWinAnsiLiteral("a(b)\\c")).toBe("(a\\(b\\)\\\\c)");
    expect(encodePdfUtf16BeHex("中文")).toBe("<4E2D6587>");

    const pdf = createVectorPdfWriter({ title: "中文报表" });
    const page = pdf.addPage({ widthPt: 595.28, heightPt: 841.89 });
    page.drawText({
      text: "中文合计: 1,234.56 元",
      x: 72,
      y: 720,
      fontSize: 12,
      color: "#202124",
    });

    const bytes = pdf.finalize();
    const parsed = parseAndVerifyPdf(bytes);

    expect(parsed.text).toContain("/Subtype /Type0");
    expect(parsed.text).toContain("/BaseFont /STSong-Light");
    expect(parsed.text).toContain("/Encoding /UniGB-UTF16-H");
    expect(parsed.text).toContain("/Subtype /CIDFontType0");
    expect(parsed.text).toContain("/Registry (Adobe) /Ordering (GB1) /Supplement 4");
    expect(parsed.text).toContain("<4E2D658754088BA1> Tj");
    expect(parsed.text).toContain("(: 1,234.56 ) Tj");
    expect(parsed.text).toContain("<5143> Tj");
    expect(parsed.text).toContain("/Title <FEFF4E2D658762A58868>");
  });

  test("embeds RGBA and JPEG /XObject /Image streams with valid FlateDecode /SMask and deduplication", () => {
    const pdf = createVectorPdfWriter();
    const page = pdf.addPage({ widthPt: 400, heightPt: 400 });

    const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255, 255, 255, 0, 0]);
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);

    page.drawImage({ kind: "rgba", width: 2, height: 2, data: rgba }, 20, 200, 100, 100);
    // Re-draw identical RGBA image to verify XObject reuse without duplicating streams.
    page.drawImage({ kind: "rgba", width: 2, height: 2, data: rgba }, 140, 200, 50, 50);
    page.drawImage({ kind: "jpeg", width: 2, height: 2, data: jpeg }, 220, 200, 80, 80);

    const bytes = pdf.finalize();
    const parsed = parseAndVerifyPdf(bytes);

    expect(parsed.text).toContain("/Subtype /Image");
    expect(parsed.text).toContain("/Filter /FlateDecode");
    expect(parsed.text).toContain("/Filter /DCTDecode");
    expect(parsed.text).toContain("/SMask ");
    expect(parsed.text).toContain("/Im1 Do");
    expect(parsed.text).toContain("/Im2 Do");
    expect(parsed.text).not.toContain("/Im3 Do");

    let flateCount = 0;
    for (let i = 1; i < parsed.size; i += 1) {
      const objStart = parsed.offsets[i]!;
      const objEnd = parsed.text.indexOf("\nendobj\n", objStart);
      const objSlice = parsed.text.slice(objStart, objEnd);
      if (!objSlice.includes("/Filter /FlateDecode")) continue;
      flateCount += 1;
      const lengthMatch = /\/Length (\d+)/u.exec(objSlice);
      expect(lengthMatch).not.toBeNull();
      const streamLength = Number(lengthMatch![1]);
      const streamMarker = "\nstream\n";
      const dataStart = objStart + objSlice.indexOf(streamMarker) + streamMarker.length;
      const compressed = bytes.slice(dataStart, dataStart + streamLength);
      const inflated = unzlibSync(compressed);
      expect([4, 12]).toContain(inflated.byteLength);
    }
    expect(flateCount).toBe(2);
  });

  test("rejects zero-page documents and unbalanced graphics state", () => {
    const empty = createVectorPdfWriter();
    expect(() => empty.finalize()).toThrow();

    const doc = createVectorPdfWriter();
    const page = doc.addPage({ widthPt: 200, heightPt: 200 });
    expect(() => page.restoreState()).toThrow();
  });
});

describe("page-print-pdf bridge & PrintPreviewDocument export", () => {
  test("builds clean PDF export filenames", () => {
    expect(buildPdfExportFilename("Quarterly Budget.xlsx")).toBe("Quarterly Budget.pdf");
    expect(buildPdfExportFilename("archive.v2.xls")).toBe("archive.v2.pdf");
    expect(buildPdfExportFilename("report.pdf")).toBe("report.pdf");
    expect(buildPdfExportFilename("   ")).toBe("workbook.pdf");
    expect(buildPdfExportFilename(undefined)).toBe("workbook.pdf");
    expect(buildPdfExportFilename("a/b:c*?.xlsx")).toBe("a_b_c__.pdf");
  });

  test("exports multi-page portrait and landscape documents with cells, fills, borders, gridlines, headers/footers, notes, and CJK text", () => {
    const workbook = createWorkbook({ id: "pdf-doc", sheetId: "s1" });
    const sheet = getActiveSheet(workbook);
    sheet.name = "销售报表";
    sheet.cells.set("0:0", {
      content: { kind: "literal", value: "总计" },
      style: {
        bold: true,
        fillColor: "#e0f2fe",
        borderTop: { style: "thin", color: "#1d4ed8" },
        borderBottom: { style: "double", color: "#1d4ed8" },
      },
    });
    sheet.cells.set("0:1", {
      content: { kind: "literal", value: 1234.56 },
      style: {
        numberFormat: { kind: "currency", currency: "USD", fractionDigits: 2 },
        textColor: "#0f172a",
        underline: true,
      },
      note: { text: "Verified figure", author: "Alice" },
    });
    sheet.cells.set("1:0", {
      content: { kind: "literal", value: "Row 2" },
    });

    const portraitSetup = cloneSheetPageSetup(DEFAULT_SHEET_PAGE_SETUP);
    portraitSetup.orientation = "portrait";
    portraitSetup.paperSize = "a4";
    portraitSetup.printOptions = {
      ...portraitSetup.printOptions!,
      gridLines: true,
      headings: true,
      cellComments: "asDisplayed",
    };
    portraitSetup.rowBreaks = [1];
    portraitSetup.header = { left: "&A", center: "", right: "Page &P/&N" };
    portraitSetup.footer = { left: "", center: "Confidential", right: "" };

    const evaluator = createSheetEvaluator(sheet);
    const portraitDoc = createPrintPreviewDocument({
      sheet,
      evaluator,
      setup: portraitSetup,
      fileName: "Sales.xlsx",
      locale: "zh-CN",
      displayedNoteKeys: new Set(["0:1"]),
    });
    expect(portraitDoc.pages).toHaveLength(2);

    const landscapeSetup = cloneSheetPageSetup(DEFAULT_SHEET_PAGE_SETUP);
    landscapeSetup.orientation = "landscape";
    landscapeSetup.paperSize = "letter";
    const landscapeDoc = createPrintPreviewDocument({
      sheet,
      evaluator,
      setup: landscapeSetup,
      fileName: "Sales.xlsx",
    });

    const combinedPages = collectPrintJobPages([portraitDoc, landscapeDoc]);
    const bytes = createPrintPreviewPdfBytes(combinedPages);
    const parsed = parseAndVerifyPdf(bytes);

    expect(parsed.text).toMatch(/\/Type \/Pages \/Kids \[.*\] \/Count 3/u);
    expect(parsed.text).toContain("/MediaBox [0 0 595.2756 841.8898]");
    expect(parsed.text).toContain("/MediaBox [0 0 792 612]");
    expect(parsed.text).toContain("re f");
    expect(parsed.text).toContain(" m ");
    expect(parsed.text).toContain(" l\nS");
    expect(parsed.text).toContain("<603B8BA1>"); // "总计"
    expect(parsed.text).toContain("($1,234.56) Tj");
    expect(parsed.text).toContain("(Page 1/2) Tj");
    expect(parsed.text).toContain("(Page 2/2) Tj");
    expect(parsed.text).toContain("(Confidential) Tj");
  });

  test("renders rotated text, gradient/pattern fills, sparklines, end-notes pages, and watermarks cleanly", () => {
    const workbook = createWorkbook({ id: "rich-pdf", sheetId: "s1" });
    const sheet = getActiveSheet(workbook);
    sheet.cells.set("0:0", {
      content: { kind: "literal", value: "Rotated" },
      style: {
        textRotation: 90,
        fillGradient: {
          type: "linear",
          angle: 0,
          stops: [
            { position: 0, color: "#fef3c7" },
            { position: 1, color: "#f59e0b" },
          ],
        },
        borderDiagonalDown: { style: "dashed", color: "#7c2d12" },
      },
      note: { text: "Endnote item", author: "Bob" },
    });
    sheet.cells.set("0:1", {
      content: { kind: "literal", value: "Pattern" },
      style: {
        fillPattern: "darkGrid",
        fillPatternColor: "#64748b",
      },
    });
    sheet.cells.set("1:0", { content: { kind: "literal", value: 10 } });
    sheet.cells.set("1:1", { content: { kind: "literal", value: 25 } });
    sheet.cells.set("1:2", {
      sparkline: {
        type: "line",
        source: { start: { row: 1, column: 0 }, end: { row: 1, column: 1 } },
        color: "#2563eb",
        negativeColor: "#dc2626",
        markers: true,
        axis: true,
        showHidden: false,
        empty: "gap",
      },
    });
    sheet.pageDecoration = {
      watermark: {
        text: "DRAFT",
        fontSize: 36,
        color: "#94a3b8",
        opacity: 0.25,
        angle: -30,
      },
    };

    const setup = cloneSheetPageSetup(DEFAULT_SHEET_PAGE_SETUP);
    setup.printOptions = {
      ...setup.printOptions!,
      cellComments: "atEnd",
      blackAndWhite: false,
    };

    const doc = createPrintPreviewDocument({
      sheet,
      evaluator: createSheetEvaluator(sheet),
      setup,
      fileName: "Rich.xlsx",
    });
    expect(doc.pages.length).toBe(2);

    const bytes = createPrintPreviewPdfBytes(doc);
    const parsed = parseAndVerifyPdf(bytes);

    expect(parsed.text).toContain("/Type /ExtGState /ca 0.25 /CA 0.25");
    expect(parsed.text).toContain("(DRAFT) Tj");
    expect(parsed.text).toContain("(Rotated) Tj");
    expect(parsed.text).toContain("(Endnote item) Tj");
    expect(parsed.text).toContain(" c\n");
  });

  test("rejects empty page lists and invalid page ranges", async () => {
    expect(() => createPrintPreviewPdfBytes([])).toThrow(/No printable pages/i);
    await expect(buildPrintPreviewPdf([])).rejects.toThrow(/No printable pages/i);

    const sheet = createSheet("Empty", "s1");
    const doc = createPrintPreviewDocument({
      sheet,
      evaluator: createSheetEvaluator(sheet),
      setup: DEFAULT_SHEET_PAGE_SETUP,
    });
    expect(() => createPrintPreviewPdfBytes(doc, { pageRange: { from: 2, to: 1 } })).toThrow(
      RangeError,
    );
  });

  test("exportPrintPreviewPdf downloads application/pdf Blob with converted filename", async () => {
    const downloadSpy = vi.spyOn(downloadModule, "downloadBlob").mockImplementation(() => {});
    const sheet = createSheet("Sheet1", "s1");
    sheet.cells.set("0:0", { content: { kind: "literal", value: 42 } });
    const doc = createPrintPreviewDocument({
      sheet,
      evaluator: createSheetEvaluator(sheet),
      setup: DEFAULT_SHEET_PAGE_SETUP,
      fileName: "Quarterly.xlsx",
    });

    const result = await exportPrintPreviewPdf(doc);
    expect(result.fileName).toBe("Quarterly.pdf");
    expect(result.pageCount).toBe(1);
    expect(result.blob.type).toBe("application/pdf");
    expect(downloadSpy).toHaveBeenCalledOnce();
    expect(downloadSpy.mock.calls[0]![1]).toBe("Quarterly.pdf");
    parseAndVerifyPdf(result.bytes);
  });
});
