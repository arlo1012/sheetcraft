import { computed } from "vue";
import { useAppI18n } from "../../shared/i18n";

const en = {
  open: "Inspect XLSM",
  title: "Read-only XLSM inspection",
  description:
    "Inspect sheet names and macro metadata locally with macros disabled. Saving as a macro-enabled workbook is unavailable. Download the original to keep the XLSM file.",
  select: "Choose an XLSM file",
  download: "Download original",
  close: "Close",
  loading: "Inspecting workbook metadata…",
  failed:
    "This file could not be inspected as an XLSM workbook. You can still download the original.",
  tooLarge: "Select an XLSM file up to 25 MiB to inspect its metadata.",
  timedOut: "Inspection took too long. You can still download the original.",
  project: "VBA project",
  projects: {
    present: "Associated project part found",
    absent: "No VBA project declared",
    incomplete: "Project association incomplete",
  },
  signature: "VBA signature part",
  signatures: {
    present: "Part found. Signature validity was not checked.",
    absent: "No associated signature part",
    unknown: "Association could not be confirmed",
  },
  macroSheets: "Excel 4.0 macro sheets",
  sheets: "Sheets",
  visibility: { visible: "Visible", hidden: "Hidden", veryHidden: "Very hidden" },
};

const zh: typeof en = {
  open: "检查 XLSM",
  title: "只读检查 XLSM",
  description:
    "在本机检查工作表名称和宏元数据，检查期间宏保持禁用。无法另存为启用宏的工作簿。如需保留 XLSM 文件，请下载原件。",
  select: "选择 XLSM 文件",
  download: "下载原件",
  close: "关闭",
  loading: "正在检查工作簿元数据…",
  failed: "无法将此文件作为 XLSM 检查。你仍可下载原件。",
  tooLarge: "请选择不超过 25 MiB 的 XLSM 文件以检查元数据。",
  timedOut: "检查超时。你仍可下载原件。",
  project: "VBA 项目",
  projects: {
    present: "已找到关联的 VBA 项目部件",
    absent: "未声明 VBA 项目",
    incomplete: "项目关联不完整",
  },
  signature: "VBA 签名部件",
  signatures: {
    present: "已找到部件，签名有效性未经验证。",
    absent: "没有关联的签名部件",
    unknown: "无法确认关联",
  },
  macroSheets: "Excel 4.0 宏工作表",
  sheets: "工作表",
  visibility: { visible: "可见", hidden: "隐藏", veryHidden: "深度隐藏" },
};

export function useXlsmInspectionMessages() {
  const { locale } = useAppI18n();
  return computed(() => (locale.value === "zh-CN" ? zh : en));
}
