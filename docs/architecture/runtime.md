# 运行时架构

## 包边界

`packages/core/` 提供运行环境无关的工作簿、公式、命令、历史和序列化。调用方注入 ID 工厂等运行能力。用户编辑通过命令进入 WorkbookSession，支持逆命令撤销与重做。低层模型修改用于初始化、反序列化和测试。切换活动工作表不进入撤销历史。

`packages/sheet-engine/` 依赖 Core，管理网格几何、选择及视口契约。`apps/web/src/modules/` 承担 Vue 界面、存储、文件和交互适配。消费者只从包公开入口或声明的子路径导入。

[XLSX IO](../../packages/xlsx-io/package.json) 负责原生 OOXML 转换、兼容诊断和 Office 文件加解密。Web 文件模块通过 Worker 调用它。公式求值由 Core 负责，交换限制见 [XLSX 专题](../features/xlsx.md)。

## 渲染

`sheet-grid` 的 SheetSurface 使用单个 Canvas 按顺序绘制单元格、标题、边框、选区、冻结线、图片和预览。编辑器、菜单、对话框及辅助交互保留 DOM。几何与命中测试共享 Sheet Engine 布局。

`sheet-rendering` 构建显示快照。文档变化时计算稀疏候选和溢出；已确认的单行字面值覆盖可复用候选。结构变化、撤销重做等使结构修订号更新。视口准备不扫描所有公式。

动画帧调度合并绘制请求。选区、同一可见成员范围内的滚动可复用场景与边框计划。尺寸、可见成员或结构变化重建场景。字体、日期系统和语言变化更新呈现；主题、像素比和缩放变化更新画布。画布密度为设备像素比乘缩放。

## 输入

共享输入边界转换坐标并管理指针会话。取消、Escape、失焦和卸载结束手势。原生编辑器承担输入法与剪贴板行为，公式引用选择保持编辑焦点。图片编辑与绘制由 `sheet-images` 管理。

实现见[网格组件](../../apps/web/src/modules/sheet-grid/)、[显示快照与绘制](../../apps/web/src/modules/sheet-rendering/)、[Core](../../packages/core/)及[Sheet Engine](../../packages/sheet-engine/)。
