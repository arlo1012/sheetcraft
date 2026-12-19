import { computed } from "vue";
import { useAppI18n } from "../../shared/i18n";
import type { AssistantPurpose } from "./assistant-selection";
import type { ChartSuggestion, ModelClientErrorCode } from "./model-client";

const en = {
  title: "Workbook assistant",
  operation: "Task",
  operations: {
    explain: "Explain formulas",
    clean: "Clean text",
    chart: "Suggest a chart",
    report: "Suggest a report",
  } satisfies Record<AssistantPurpose, string>,
  endpoint: "Model service address",
  model: "Model name",
  key: "Temporary key (optional)",
  preview: "Preview request",
  previewHeading: "Selected data to send",
  previewNote: "The request includes only these values. Review them before sending.",
  previewTable: (rows: number, columns: number) =>
    `The request includes the selection size (${rows} × ${columns}) and these values in row order.`,
  send: "Confirm and send",
  waiting: "Waiting for the selected model…",
  cancel: "Cancel",
  back: "Back to settings",
  review: "Review text changes",
  before: "Before",
  after: "After",
  apply: "Confirm and apply",
  applied: "Text changes applied.",
  unchanged: "The selected text needs no changes.",
  chartTypes: { column: "Column", bar: "Bar", line: "Line", pie: "Pie" } satisfies Record<
    ChartSuggestion["type"],
    string
  >,
  invalidSelection: {
    explain: "Select 1–100 cells containing formulas and allow access to the selection.",
    clean: "Select 1–100 nonempty text cells and allow access to the selection.",
    chart: "Select 1–100 nonempty text or number cells and allow access to the selection.",
    report: "Select 1–100 nonempty text or number cells and allow access to the selection.",
  } satisfies Record<AssistantPurpose, string>,
  stale: "The selection or its contents changed. Preview the current selection to continue.",
  expired: "Selection access ended. Preview the current selection to continue.",
  approvalFailed: "The changes could not be applied. Preview the current selection to continue.",
  errors: {
    "invalid-configuration": "Enter a valid HTTP or HTTPS service address and model name.",
    "invalid-input": "This selection is invalid or too large to send.",
    "request-failed": "The model service could not be reached.",
    "http-error": "The model service rejected the request.",
    "invalid-response": "The model reply did not match the requested format.",
    "response-too-large": "The model reply exceeded the size limit.",
    timeout: "The model request timed out. Preview the current selection to try again.",
    aborted: "The model request was cancelled.",
  } satisfies Record<ModelClientErrorCode, string>,
};

const zh: typeof en = {
  title: "工作簿助手",
  operation: "任务",
  operations: {
    explain: "解释公式",
    clean: "清洗文本",
    chart: "图表建议",
    report: "报表建议",
  },
  endpoint: "模型服务地址",
  model: "模型名称",
  key: "临时密钥（选填）",
  preview: "预览请求",
  previewHeading: "将发送的选区数据",
  previewNote: "请求只包含下列值，请检查后再发送。",
  previewTable: (rows, columns) =>
    `请求包含选区尺寸（${rows} 行 × ${columns} 列）和下列按行排列的值。`,
  send: "确认并发送",
  waiting: "正在等待模型返回结果…",
  cancel: "取消",
  back: "返回设置",
  review: "检查文本修改",
  before: "修改前",
  after: "修改后",
  apply: "确认并应用",
  applied: "已应用文本修改。",
  unchanged: "选区文本无需修改。",
  chartTypes: { column: "柱形图", bar: "条形图", line: "折线图", pie: "饼图" },
  invalidSelection: {
    explain: "请选择 1–100 个含公式的单元格，并授权访问该选区。",
    clean: "请选择 1–100 个非空文本单元格，并授权访问该选区。",
    chart: "请选择 1–100 个含文本或数值的非空单元格，并授权访问该选区。",
    report: "请选择 1–100 个含文本或数值的非空单元格，并授权访问该选区。",
  },
  stale: "选区或内容已变化。请预览当前选区后继续。",
  expired: "选区授权已结束。请预览当前选区后继续。",
  approvalFailed: "修改未能应用。请预览当前选区后继续。",
  errors: {
    "invalid-configuration": "请输入有效的 HTTP 或 HTTPS 服务地址及模型名称。",
    "invalid-input": "该选区无效，或数据量超过发送上限。",
    "request-failed": "无法连接模型服务。",
    "http-error": "模型服务拒绝了请求。",
    "invalid-response": "模型返回的内容与所需格式不符。",
    "response-too-large": "模型返回的内容超过大小限制。",
    timeout: "模型请求超时。请预览当前选区后重试。",
    aborted: "模型请求已取消。",
  },
};

export function useAssistantMessages() {
  const { locale } = useAppI18n();
  return computed(() => (locale.value === "zh-CN" ? zh : en));
}
