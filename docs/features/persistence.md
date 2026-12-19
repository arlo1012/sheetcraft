# 保存与恢复

## 存储范围

Web 的 `workbook-persistence` 模块使用 IndexedDB 保存当前浏览器及源下的工作簿。数据库为 `sheetcraft-workbook`，对象仓库为 `workbooks`，当前记录键为 `current`。清除站点数据会删除本地记录及历史。JSON 导出可用于独立备份。

Core 的 `serializeWorkbook` 写入版本化 DTO，`deserializeWorkbook` 严格校验版本。版本定义见 `packages/core/src/serialization/schema.ts`，当前为 V116。版本不匹配返回 `unsupported_snapshot_version`，无自动旧版迁移。

快照保存单元格源内容、样式、工作表结构、对象、规则、名称、日期和计算设置等文档状态。公式结果、依赖缓存、选区、滚动、草稿及撤销历史不保存。图片资源单独存入 `sheetcraft-image-assets`，便携 JSON 使用含图片的版本 1 包装，或无图片的 V116 快照。

## 保存与替换

文档变化后约 300 毫秒防抖保存，写入串行执行。手动保存先提交有效编辑草稿，输入法组合期间等待完成。页面离开时尝试保存，浏览器可能中断写入，界面的已保存状态表示事务完成。

普通保存在事务内比较存储修订号，发现其他标签页已写入时暂停自动保存。用户可导出当前编辑，再明确重新加载或导入备份。导入先验证文档和图片，再确认替换；浏览器存储写入成功后替换当前文档并清空撤销重做。失败或取消保留当前文档。

## 本地版本历史

文件菜单提供本地版本历史，最多保留五个旧副本。普通保存距上次检查点尝试至少五分钟时才创建备份，确认替换与恢复可立即创建检查点。恢复校验快照和图片资源，并在事务内重新核对版本和修订号。

存储不可用、配额不足或记录损坏时显示错误。普通保存创建检查点失败可尝试不增加检查点的保存，仍检查修订号。显式替换和恢复要求备份成功。未写入的编辑无法从历史恢复。

源码见[存储事务](../../apps/web/src/modules/workbook-persistence/indexedDbWorkbookStore.ts)、[保存调度](../../apps/web/src/modules/workbook-persistence/useWorkbookPersistence.ts)及[快照定义](../../packages/core/src/serialization/schema.ts)。历史索引与独立快照分开保存，写入和淘汰在同一事务完成。恢复时重新读取所选版本并核对当前修订号。
