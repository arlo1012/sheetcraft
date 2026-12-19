# 产品功能地图

Sheetcraft 在浏览器中编辑多工作表工作簿。可以从空白工作簿开始，也可以打开文件，编辑后保存本地版本或导出副本。需要跨设备保留工作时，请主动导出文件。

## 按使用场景查找

| 场景           | 可用操作与详细说明                                                                                                                                                   |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 编辑网格       | 选区、输入、行列操作、合并、冻结、撤销和重做。参见[网格交互](../architecture/runtime.md)与[筛选和剪贴板](../features/筛选与剪贴板.md)                                |
| 设置格式       | [单元格样式与字体](../features/单元格样式与字体.md)、[条件格式](../features/条件格式规则.md)、[表格样式](../features/表格与样式.md)                                  |
| 计算           | [公式编辑、引用、名称、动态数组与重算](../features/formulas.md)                                                                                                      |
| 整理数据       | [排序、分列与去重](../features/数据整理.md)、[筛选与可见行粘贴](../features/筛选与剪贴板.md)、[透视分析](../features/insert/tables-and-symbols.md)                   |
| 插入对象       | [插入总览](../features/insert/README.md)、[图表](../features/insert/charts.md)、[图片](../features/insert/pictures.md)、[形状与文字](../features/insert/drawings.md) |
| 设置页面与查看 | [分页、页面布局与打印](../features/页面视图.md)、[视图工具](../../apps/web/src/modules/view-tools/components/ViewToolbar.vue)                                        |
| 审阅与保护     | [审阅模块](../../apps/web/src/modules/review-tools/)提供英文拼写检查、繁简转换及保护操作。XLSX 打开密码只作用于加密文件，浏览器保存的工作簿副本不随之加密            |
| 保存与交换     | [自动保存、版本历史与 JSON](../features/persistence.md)、[XLSX 导入导出](../features/xlsx.md)                                                                        |

## 如何选择文件格式

- **继续在 Sheetcraft 编辑**时优先保存 JSON 备份，留意快照版本和图片资源。浏览器本地记录受站点数据清理和存储配额影响。
- **交给 Excel 或 WPS 使用**时导出 XLSX，先查看兼容报告，重要文档还应在目标应用中打开复核。内部可编辑的对象可能无法按原样交换。
- **交换纯表格数据**时可使用 CSV 或 TSV。导入可选择编码、分隔符、新建工作表或替换工作簿。[导入模块](../../apps/web/src/modules/workbook-csv/useWorkbookCsvActions.ts)限制文件为 20 MiB，预览最多显示 50 行、20 列。文本格式无法保存完整样式和对象。

## 界面入口

[功能区](../../apps/web/src/app/SpreadsheetRibbon.vue)包含开始、插入、页面、公式、数据、审阅和视图。选中图表、透视表、图片等对象后会出现相应的上下文工具。具体操作由各[功能模块](../../apps/web/src/modules/)实现。
