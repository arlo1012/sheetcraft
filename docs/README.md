# Sheetcraft 文档导航

第一次了解项目，先看[产品功能地图](product/README.md)。需要启动项目，见[根目录说明](../README.md)。了解近期交付、试点范围和下一轮优先级，见[36 项路线图](product/roadmap.md)。

| 想解决的问题                   | 从哪里开始                                                                                                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 某个功能在哪里，支持到什么程度 | [功能地图与专题](product/README.md)                                                                                                                              |
| 工作簿如何修改、渲染、撤销     | [运行时架构](architecture/runtime.md) · [状态与历史](architecture/0003-state-and-history.md) · [工作区事件与选区工具](architecture/0006-workspace-extensions.md) |
| 新代码放在哪个包或模块         | [开发指南](development/README.md) · [包边界](architecture/0001-workspace-runtime-boundaries.md)                                                                  |
| 如何实现界面、菜单和焦点       | [界面规范](standards/web-ui.md) · [组件契约](development/web-components.md) · [TDesign 设计决策](architecture/0002-web-ui-and-tdesign.md)                        |
| 如何验证改动                   | [测试指南](testing/README.md) · [运行时手工验收](testing/sheet-runtime.md)                                                                                       |
| 如何查 Excel 和 WPS 兼容证据   | [兼容性目录](compatibility/README.md) · [公式回归矩阵](formula-regression-matrix.md) · [交换限制](features/xlsx.md)                                              |
| 如何追溯旧方案、验收和交接记录 | [历史档案](archive/README.md)                                                                                                                                    |

## 更新约定

- 功能行为写在对应专题，入口页只说明用途和位置。新增专题时同步更新功能地图。
- 跨模块决策记录在架构目录。验证步骤放在测试指南，某次运行的结果单独注明日期、环境和范围。
- 行为变化时核对实现和测试，旧结论归档。公式注册数据由生成器维护，更新方式见[兼容性目录](compatibility/README.md)。
