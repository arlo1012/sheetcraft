import { computed } from "vue";
import { useAppI18n } from "../../shared/i18n";

const en = {
  title: "Local scripts",
  language: "Language",
  editor: "Script",
  hint: "Select 1–100 plain numbers in one range. This local subset accepts arithmetic, comparisons, conditional expressions and selected Math functions. No network access. Closing discards the script.",
  example: "Load example",
  record: "Record steps",
  recordHelp:
    "Choose up to 8 operations in order. Generating a script replaces the current draft. The workbook stays unchanged until approval.",
  generate: "Generate script",
  operations: { trunc: "Truncate", round: "Round", abs: "Absolute value" },
  close: "Close",
  stop: "Stop",
  cancel: "Cancel",
  preview: "Run and preview",
  approve: "Apply changes",
  review: "Review changes",
  applied: "Changes applied. Undo once to restore.",
  unchanged: "No values would change.",
  running: "Calculating the preview…",
  position: (line: number, column: number) => `Line ${line}, column ${column}. `,
  errors: {
    syntax: "Check the syntax and number annotations.",
    unsupported: "This operation is outside the supported subset.",
    "invalid-input": "Check the selected values.",
    "invalid-result": "An operation did not return a finite number.",
    limit: "The script exceeds a size or computation limit.",
    timeout: "The time limit elapsed. The task was stopped.",
    unavailable: "The local interpreter could not run.",
    selection:
      "Select 1–100 plain numbers on an unprotected worksheet without hidden cells or filters.",
    stale: "The selection has changed or expired. Preview again.",
    aborted: "The task was stopped.",
  },
};
const zh: typeof en = {
  title: "本地脚本",
  language: "语言",
  editor: "脚本",
  hint: "请连续选中 1–100 个普通数字。支持算术、比较、条件表达式和部分 Math 函数。仅在本地运行，不能联网，关闭后丢弃草稿。",
  example: "载入示例",
  record: "录制操作",
  recordHelp: "按执行顺序选择，最多 8 步。生成脚本会替换当前草稿，确认应用前不会修改表格。",
  generate: "生成脚本",
  operations: { trunc: "去小数", round: "取最近整数", abs: "取绝对值" },
  close: "关闭",
  stop: "停止",
  cancel: "取消",
  preview: "运行并预览",
  approve: "确认应用",
  review: "核对更改",
  applied: "已应用，可一次撤销。",
  unchanged: "没有需要更改的值。",
  running: "正在计算预览…",
  position: (line, column) => `第 ${line} 行，第 ${column} 列。`,
  errors: {
    syntax: "请检查语法和数字类型标注。",
    unsupported: "当前脚本子集不支持此操作。",
    "invalid-input": "请检查选中的数字。",
    "invalid-result": "运算未得到有限数字。",
    limit: "脚本超出长度或计算量限制。",
    timeout: "运行超时，已停止任务。",
    unavailable: "本地解释器未能运行。",
    selection: "请选择 1–100 个普通数字，避开保护、隐藏或筛选区域。",
    stale: "授权已过期或选区已变化，请重新预览。",
    aborted: "任务已停止。",
  },
};
export function useScriptMessages() {
  const { locale } = useAppI18n();
  return computed(() => (locale.value === "zh-CN" ? zh : en));
}
