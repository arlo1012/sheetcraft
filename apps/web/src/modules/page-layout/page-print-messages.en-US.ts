import type { PagePrintMessageSchema } from "./page-print-messages";

export const pagePrintEnUS = {
  pagePrint: {
    workbook: "Entire workbook",
    preparingResources: "Preparing print resources…",
    scope: "Print scope",
    sheet: "Worksheet",
    selection: "Selection",
    fromPage: "From page",
    toPage: "To page",
    zoom: "Preview zoom (%)",
    invalidPages: "Enter a valid page range.",

    unsupportedCharts:
      "Chart data, fonts or pixels could not be verified. Printing is stopped so charts are not silently omitted. Your workbook is unchanged.",
    preparingCharts: "Preparing chart layout and fonts…",

    unsupportedEquations:
      "Equation printing is unavailable because mathematical layout or fonts could not be verified. No blank print will be generated, and your workbook is unchanged.",
    preparingEquations: "Preparing mathematical layout and fonts…",
    invalidRange:
      "Cannot preview this print range. Check page settings or narrow the range (up to 10,000 pages).",
    unsupportedPictures:
      "Print preview does not support picture frames or owned picture groups yet. Your workbook is unchanged.",
    popupBlocked: "Allow pop-up windows to print.",
    failed: "Images are not ready or printing failed. Please try again.",
    title: "Print preview",
    print: "Print",
    exportPdf: "Export PDF",
    pdfExportFailed: "Could not export PDF.",
    previous: "Previous page",
    next: "Next page",
    pageOf: "Page {page} of {count}",
    thumbnails: "Pages",
    preview: "Page preview",
    close: "Close print preview",
  },
} satisfies PagePrintMessageSchema;
