# 测试与验收

在仓库根目录安装依赖后，按改动范围选择命令。自动化检查、浏览器交互和目标办公软件实测分别记录结果。

## 本地回归

| 命令                                                    | 范围                                                                |
| ------------------------------------------------------- | ------------------------------------------------------------------- |
| `node scripts/regression/local-ci.mjs`                  | 构建包，检查编辑、粘贴、撤销重做、公式、几何、XLSX 往返、保存与恢复 |
| `node scripts/regression/local-ci.mjs --browser`        | 增加生产构建及 Chrome 或 Edge 交互检查                              |
| `bun run ci:local --full`                               | 运行完整 CI 并生成本地报告，可追加 `--browser` 复用构建             |
| `node scripts/regression/local-ci.mjs --full --browser` | 完整 CI、六组生产界面场景，以及本机隔离插件和多人同步回归           |
| `bun run test:ci-local`                                 | 测试本地回归脚本本身，无需打开浏览器                                |

前两条命令使用已安装的依赖，运行时无需在 PATH 中找到 Bun。浏览器检查要求 Node 22.12 或更高版本。自动发现失败时设置 `SHEETCRAFT_BROWSER_PATH`。检查内容包括 Enter 提交、重新打开副本、恢复历史版本和多标签页冲突，详见[浏览器指南](../../scripts/regression/browser.md)。

[本地回归脚本](../../scripts/regression/local-ci.mjs)在首个失败步骤停止，报告写入 `test-results/ci-local/<run-id>/summary.json`。按步骤查看日志，浏览器结果在 `browser/report.json`，失败时可能附有 `browser/failure.png`。移动用例时同步维护脚本中的文件列表。

基础浏览器报告的 `recovery` 记录多标签页恢复、旧页编辑和修订号。历史恢复、JSON 导入、新建、自动保存和重置均要验证新副本未被旧页覆盖。`imports` 单列 CSV、XLSX 冲突和图片重试结果。强制退出、配额不足及损坏历史的结果见[本地文档与恢复](local-documents.md)。这是 SR-29、SR-35、SR-36 的自动化及隔离验证，保留[手工清单](sheet-runtime.md)独立记录。

## 按模块验证

- Core、Sheet Engine 和 XLSX IO 在 Node 环境运行，分别使用 `bun run test:core`、`bun run test:sheet-engine`、`bun run test:xlsx-io`。
- Web 测试目录与源码对应。先运行 `bun run build:packages`，再按需运行 `bun run --filter @sheetcraft/web test -- src/tests/modules/workbook`。完整 Web 测试 `bun run test:web` 会先构建依赖包。
- 完整 Web 测试在 CI 环境且可用逻辑处理器超过 8 个时，[默认并发数](../../apps/web/vitest.config.ts)为 8。快速回归显式传入 `--maxWorkers=3`。当前 Vitest 会优先采用 `VITEST_MAX_WORKERS`，对照时记录该变量是否设置。测试超时仍为 15 秒。[公式编辑用例](../../apps/web/src/tests/app/SpreadsheetWorkspace/equation-authoring.test.ts)等待动态导入和 Vue 更新完成，再检查工具是否出现。
- `bun run test` 构建包并运行包和 Web 套件。独立执行 `bun run test:scripts` 前确保已构建最新包。该组检查覆盖回归入口、原始文件校验、性能样本一致性、同步服务和后台任务，不会运行大表压力测试。性能复现见[工作簿基准](../../scripts/performance/workbook.md)。
- `bun run ci` 依次覆盖格式、静态检查、类型、测试、依赖边界、[兼容性检查](../compatibility/README.md)、公开接口、Worker 和[构建体积预算](../../config/bundle-budgets.json)。Worker 检查在 Bun 中执行，浏览器交互另行验证。

## 专项结果

2026-12-20 UTC 执行 `node scripts/regression/local-ci.mjs --full --browser`。应用代码到 `5114875a`，生产入口 `index-CZgywaig.js`，Chrome 159.0.8154.108。Core 5,971、Sheet Engine 619、XLSX IO 2,684、Web 12,802，共 22,076 项通过。XLSX IO 另有 2 项因[缺少原始样本](xlsx-compatibility-verification.md)跳过。格式、类型、模块边界、包兼容、构建体积及全部 9 个回归步骤通过。

[基础编辑](../../scripts/regression/browser-grid.mjs)增加了在中文组字时点击公式栏、检查光标、撤销和重做。[剪贴板](../../scripts/regression/browser-clipboard.mjs)增加了 15 万行粘贴被拦截、上限提示及不占撤销步骤的检查。页面在隔离配置内接收 Chromium 输入法事件和合成粘贴事件。真实系统输入法、桌面剪贴板和实体打印另验。

要区分大表重开时的存储读取和页面恢复成本，使用[浏览器分段计时](../../scripts/regression/browser.md)中的 `--batch --reload-timing`。请与进程内存采样分开运行，保持普通批量回归的计时条件。

| 核对目标         | 验收材料                                                                                                                                                                                                                                                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 编辑、文件和模板 | [编辑、数据与打印](editing-data-print-verification.md) · [原生 XLSX 和 XLSM](xlsx-compatibility-verification.md) · [文件恢复、目录与模板](local-documents.md)                                                                                                                                                           |
| 大表和插件成本   | [生产浏览器交互与包体](office-interaction.md) · [粘贴、排序、筛选与撤销](office-batch.md) · [Core 运算与样本](office-scale.md) · [观察者](office-observers.md) · [词典对照](review-dictionary-bundle.md)                                                                                                                |
| 保存、容量和内存 | [保存分段](office-storage.md) · [密集容量和分块试验](office-capacity.md) · [稀疏表长会话](browser-heap.md)                                                                                                                                                                                                              |
| 权限、重连和回退 | [浏览器场景](../../scripts/regression/browser.md) · [选区隔离](../development/selection-plugin-sandbox.md) · [插行密度](../development/offline-merge.md#插行密度与重放顺序) · [长日志重放与预检](../development/offline-merge.md#长日志的执行顺序) · [协作、冷备与后台执行](../../tools/collaboration-server/README.md) |

## 手工验收

使用[工作区验收清单](sheet-runtime.md)逐项记录环境和结果。Excel、WPS 互操作需分别记录应用与版本、最小样本、操作及实际结果。涉及文件差异时对比原生导出和产品导出的 OOXML，再以目标应用重新打开复核。[历史报告](../archive/acceptance/)仅说明当次验证范围。
