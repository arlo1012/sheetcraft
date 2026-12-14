import type { PagePrintMessageSchema } from "./page-print-messages";

export const pagePrintZhCN = {
  pagePrint: {
    workbook: "整个工作簿",
    preparingResources: "正在准备打印资源…",
    scope: "打印范围",
    sheet: "工作表",
    selection: "当前选区",
    fromPage: "起始页",
    toPage: "结束页",
    zoom: "预览缩放（%）",
    invalidPages: "请输入有效的起止页码。",

    unsupportedCharts:
      "无法核验图表数据、字体或实际画面，已停止打印，避免图表被静默省略。工作簿未改动。",
    preparingCharts: "正在准备图表排版与字体…",

    unsupportedEquations:
      "无法核验公式排版或字体，当前不能打印。不会生成缺失公式的空白打印，工作簿未改动。",
    preparingEquations: "正在准备公式排版与字体…",
    invalidRange: "无法生成打印预览。请检查页面设置，或缩小打印区域（最多 10,000 页）。",
    unsupportedPictures: "打印预览暂不支持图片框架或嵌套图片组合。工作簿未被修改。",
    popupBlocked: "请允许浏览器打开打印窗口。",
    failed: "图片尚未加载完成或打印失败，请稍后重试。",
    title: "打印预览",
    print: "打印",
    exportPdf: "导出 PDF",
    pdfExportFailed: "导出 PDF 失败。",
    previous: "上一页",
    next: "下一页",
    pageOf: "第 {page} 页，共 {count} 页",
    thumbnails: "页面",
    preview: "页面预览",
    close: "关闭打印预览",
  },
} satisfies PagePrintMessageSchema;
