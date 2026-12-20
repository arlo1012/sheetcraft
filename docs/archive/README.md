# 历史档案

这里保留旧设计、阶段性实现说明和当时的验收结果。文中的“当前”“已完成”和“待办”均对应原记录时间。查现行行为请回到[产品功能地图](../product/README.md)。

| 要追溯的内容                     | 归档位置                                                                                                                                                                     | 现行入口                                                                  |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 历次验收、诊断与阶段检查         | [按主题和日期命名的报告](acceptance/) · [原始样本与截图](../acceptance/evidence/)                                                                                            | [测试指南](../testing/README.md)                                          |
| 插入工具、图片、图表的分阶段实现 | [插入档案](insert/) · [图片旧说明](images.md)                                                                                                                                | [插入专题](../features/insert/README.md)                                  |
| 样式、筛选、页面与数据工具       | [功能档案](features/) · [筛选剪贴板](filtered-clipboard.md)                                                                                                                  | [功能地图](../product/README.md)                                          |
| 公式设计及旧版运行时             | [初始提案](formula-excel-compatibility-plan.md) · [基础](formula-foundation.md) · [编辑](formula-editing.md) · [求值](formula-runtime.md)                                    | [公式](../features/formulas.md)                                           |
| 包、渲染与本地保存               | [包接口](portable-core.md) · [画布](sheet-canvas-renderer.md) · [存储](workbook-persistence.md) · [历次架构与性能记录](architecture/)                                        | [运行时](../architecture/runtime.md) · [保存](../features/persistence.md) |
| XLSX 迁移与排查                  | [读写](xlsx-io.md) · [迁移](native-xlsx-migration.md) · [验证](native-xlsx-verification.md) · [透视表互操作](native-xlsx-pivot-interop.md) · [依赖说明](third-party-xlsx.md) | [XLSX](../features/xlsx.md)                                               |

## 大表性能对照

[历次输入、插件与包体测量](acceptance/office-interaction-20261220.md)和[历次批量操作测量](acceptance/office-batch-20261220.md)保留各构建的样本和运行方式。当前数据见[交互与包体](../testing/office-interaction.md)和[批量操作与内存](../testing/office-batch.md)。

## 保留原路径的档案

[10 月 10 日交接](../handoff/2026-10-10/README.md)、[10 月 11 日导出警告交接](../handoff/2026-10-11/wip-export-warnings/README.md)和[源码恢复包](../recovery/README.md)与清单、日志和样本一起存放。部分测试会按原路径读取验收样本。旧命令和日志中的路径请按记录时的仓库版本解读。
