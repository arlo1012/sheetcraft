# 公式

Core 的解析、函数注册与求值位于 `packages/core/src/formula/`，测试位于 `packages/core/src/tests/formula/`。函数目录由注册表提供，包含签名、分类及帮助信息，Web 公式工具通过它生成候选与提示。函数数量随注册表变化，注册不代表已完成 Excel 对照验收。

## 计算与引用

支持 A1、绝对与混合引用、整行整列、跨表引用、工作簿及局部名称、结构化表引用和溢出引用。名称先查当前表再查工作簿。工作簿求值器通过显式栈处理依赖，条件分支按实际选择求值。动态数组投影遇到占用或边界时返回 `#SPILL!`。实际循环返回 `#CYCLE!`，也可启用带迭代次数及变化量设置的迭代计算。

自动模式随编辑更新受影响结果，手动模式保留上次计算结果直到重新计算。日期系统按工作簿选择 1900 或 1904。1900 系统保留序列 60 的虚构闰日。空白、空字符串、错误和文本分别建模。计算结果及溢出区域为派生状态。

## 编辑

`apps/web/src/modules/formula-tools/` 提供函数浏览、插入与名称管理。公式栏和格内编辑共享草稿会话，提交通过 Core 命令进入历史。格内编辑时 Enter 或 Tab 提交并移动，Shift 反向移动，Alt+Enter 插入换行，Ctrl/Cmd+Enter 填充选区，Escape 取消。公式引用上下文中 F4 循环切换绝对与相对标记。F2 切换编辑模式，F9 在公式编辑中计算所选表达式。公式编辑器对话框使用 Ctrl+Enter 确定，Enter 换行。结构变更更新受影响引用，撤销恢复原文。

## 边界

支持 LET、LAMBDA、ISOMITTED、MAP、REDUCE、SCAN、BYROW、BYCOL、MAKEARRAY。3D 引用支持跨表范围求值，具体运算受参数类型限制。支持引用交集、联合和隐式交集语法。外部工作簿引用尚不支持。未注册函数返回 `#NAME?`，不支持的语法可返回 `#PARSE!`。需要展开矩阵的运算设有 100,000 单元格限制。区域相关转换和全部 Excel 边界行为仍需逐项对照验证。兼容性清单及实验室见 `docs/compatibility/` 和 `tools/compatibility-lab/`。

源码见[函数注册](../../packages/core/src/formula/functions.ts)、[作用域函数](../../packages/core/src/formula/functions/lambda.ts)、[求值](../../packages/core/src/formula/evaluate.ts)、[快捷键](../../apps/web/src/modules/sheet-grid/useSheetGridEditorKeydown.ts)及[作用域测试](../../packages/core/src/tests/formula/let-lambda.test.ts)。
