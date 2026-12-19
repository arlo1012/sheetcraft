# 表格、透视表与符号

## 表格和透视表

表格创建、扩展、计算列及转换规则见[表格与样式](../表格与样式.md)。透视操作由 [pivot-tables](../../../apps/web/src/modules/pivot-tables/) 提供。

从表格内单元格创建透视表或透视图时绑定表格身份，排除汇总行，保留内部空行。表格增长在显式刷新后反映到透视结果。显式多单元格范围保持固定来源。透视表支持字段布局、筛选、分组、样式、移动和刷新；透视图与透视表关联，缓存不会在导出时自动刷新。

原生表格与透视表交换有配置范围限制。关联透视图的原生交换限验证过的簇状柱形配置，手工成员顺序由透视模型保存。确认与取消通过各自的命令和草稿处理。

## 符号

符号界面位于 apps/web/src/modules/insert-tools/symbols。提供 Unicode 17 目录、346 个子集、特殊字符和自定义符号。支持按名称、字符、码点或子集搜索，字体按需加载。四款开放字体按真实 cmap 覆盖显示；普通文本使用目标单元格字体，全部 Unicode 模式不保证字形覆盖。

符号插入为单元格文本，可选择字体。近期与自定义符号由符号界面管理。字体和 Unicode 数据许可见对应 assets 的 NOTICE 文件。

## 其他插入入口

插入工具栏还提供图标、思维导图、流程图、截图、文档附件、照相机、表单控件、迷你图、超链接、切片器、页眉页脚和水印。入口见 apps/web/src/modules/insert-tools/components/InsertToolbar.vue。

图标使用本地图标库，支持分类搜索、收藏和矢量样式。截图插入浮动图片。文档附件保留原文件，DOCX 可在工作表或阅读窗口显示正文。照相机、控件和页装饰分别由 camera、form-controls、page-decorations 模块管理。迷你图绑定单元格数据范围，超链接支持单元格及内部引用。上述模块位于 apps/web/src/modules。

这些功能各自拥有文档命令及持久化路径。附件、照相机、控件、水印的原生 XLSX 交换存在缺口，具体以交换报告为准。

## 源码入口

- [表格模型](../../../packages/core/src/tables.ts)
- [透视表模型](../../../packages/core/src/pivot-tables.ts)
- [符号目录来源](../../../apps/web/src/modules/insert-tools/symbols/assets/resource-sources.json)
- [插入工具栏](../../../apps/web/src/modules/insert-tools/components/InsertToolbar.vue)
