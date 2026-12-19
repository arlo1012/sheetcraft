# 开发指南

[根目录说明](../../README.md)列出了安装与启动命令。开发服务器由 [scripts/dev.mts](../../scripts/dev.mts) 启动，先构建三个包，再监听 TypeScript 和 Vite。需要独立端口时运行 `bun run dev -- --port 7201`。

## 先确定改动位置

| 改动                                 | 入口                                                     | 责任边界                                         |
| ------------------------------------ | -------------------------------------------------------- | ------------------------------------------------ |
| 工作簿数据、公式、命令、历史、序列化 | [Core](../../packages/core/package.json)                 | 通过公开命令修改文档，保持数据可序列化           |
| 几何、选区、视口、布局               | [Sheet Engine](../../packages/sheet-engine/package.json) | 提供无 DOM 的计算与交互契约                      |
| OOXML 读写、诊断、Office 加解密      | [XLSX IO](../../packages/xlsx-io/package.json)           | 处理字节与工作簿转换，Web 负责 Worker 和文件交互 |
| 应用装配、工作区控制器               | [app](../../apps/web/src/app/)                           | 组合模块并连接工作簿会话                         |
| 具体功能、组件和局部状态             | [modules](../../apps/web/src/modules/)                   | 每个功能维护自身组件、交互和样式                 |
| 多模块共用的交互与视觉组件           | [shared](../../apps/web/src/shared/)                     | 保持接口精简，不依赖业务模块                     |

包的公开入口以各自 `package.json` 的 `exports` 为准。跨包调用使用公开入口，避免直接导入内部源码。Vue、TDesign、浏览器存储和翻译由 Web 层负责。修改包边界时运行 `bun run check:boundaries`，刷新构建并用 `bun run verify:packages` 验证公开导入。

## 从界面操作到文档修改

1. 先在所属模块和共享目录查找现有实现。使用具体 Vue 组件组合工具栏，按[界面规范](../standards/web-ui.md)选择组件。菜单、浮层与焦点处理见[组件契约](web-components.md)。
2. 组件用类型明确的 props、事件与插槽表达交互。将编辑意图交给[工作区控制器](../../apps/web/src/app/composables/useSpreadsheetWorkspaceController.ts)或对应适配器，构造 Core 命令并交由工作簿会话执行。视图状态与文档状态的区别见[状态与历史](../architecture/0003-state-and-history.md)。
3. 新增文案同步维护中英文，包括提示、错误和无障碍标签。通过 `useAppI18n()` 读取文案。功能样式使用局部 SCSS 和 `--sheetcraft-*` 变量，框架适配集中在 [TDesign 样式文件](../../apps/web/src/shared/styles/_tdesign.scss)。
4. 在对应测试目录补充场景，按[测试指南](../testing/README.md)验证。涉及保存、撤销和文件交换时分别检查这些路径，并更新对应[功能专题](../product/README.md)。
