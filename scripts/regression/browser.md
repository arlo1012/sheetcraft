# 本地浏览器回归

在仓库根目录运行 `node scripts/regression/local-ci.mjs --browser`，由[本地 CI](../../docs/testing/README.md)构建并检查生产包。需要 Node.js 22.12+、已安装的仓库依赖和本机 Chrome 或 Edge。脚本会查找常用安装位置，也可用环境变量 `SHEETCRAFT_BROWSER_PATH` 指定浏览器可执行文件的完整路径。不会安装浏览器。

用 `node scripts/regression/local-ci.mjs --full --browser` 运行完整回归。脚本先执行 `bun run ci` 并复用生产构建，再依次测试基础编辑、合成剪贴板事件、扩展启停与升级、界面切换、助手授权和本地脚本。每项有独立的临时浏览器配置、步骤日志和 `<场景>/report.json`。最后两步在本机回环站点分别验证隔离插件和多人同步，结果记录在 `plugin-sandbox.log` 和 `collaboration.log`。这些检查使用合成工作簿和受控应答，不连接模型供应商或真实协作环境。

已有当前提交的 `apps/web/dist` 时可单独运行。修改应用后先用 `bun run build` 更新产物。

```sh
node scripts/regression/browser.mjs
```

脚本在 `127.0.0.1` 的临时端口启动 Vite 预览，限制外网请求，使用全新的无头浏览器配置目录。运行结束后关闭本轮浏览器和预览服务并清理临时配置。无需启动已有开发服务、登录或打开工作簿。

- 按 [SR-22](../../docs/testing/sheet-runtime.md#enter-提交回归) 点击 J1 并键入 5，用浏览器原生 Enter 提交。检查 J2 的编辑态、未提交文本、公式栏原文和 `ISBLANK`。再给 J2 填入 `keep`，改写 J1，验证下一格和撤销、重做。另测 Alt+Enter 换行和 Tab 移动。
- 用 Enter 逐格录入 SR-03 的数据，核对 A2 留空、D1 计算结果 30 → 59 → 28、撤销和重做、自动保存与刷新重开。B1 和 C1 分别录入，原清单中同时覆盖两格的操作仍需单独验收。
- 在“文件 → 本地历史版本”中恢复首次保存的版本，确认 J1 回到 5，J2、A1 和 D1 均为空。整个过程使用独立的临时浏览器配置。
- 在网格里键入 `p`，用 Chromium 组合输入接口发送 `zhong`，候选尚未提交时用鼠标点击公式栏。确认 `中文` 后检查 `p中文`、光标位置、一次撤销与重做以及回车后的值。此项不覆盖真实输入法的候选窗口。
- 在同一配置中继续[多标签页恢复回归](browser-recovery.mjs)。一页选中历史版本后，另一页把 A1 改成 728 并等待保存。旧页分别尝试恢复、导入原 JSON、新建空白工作簿和自动保存 345。逐项用新标签页重开，确认 A1 仍为 728、修订号不变，旧页的 345 仍可读。
- 仅在该临时配置内，保留修订号并把当前快照换成测试用的损坏数据。一页打开重置确认，另一页用备份修复。旧页确认重置时必须提示版本冲突并收起“放弃并新建”入口。重开后仍是修复版本。报告的 `recovery` 字段记录原始、保存、修复三次修订号和两边的值。
- 另开两页，预览 CSV 并选中“替换工作簿”，以及预览[带图片的 WPS 样本](../../packages/xlsx-io/src/tests/images/fixtures/b2-wps-desktop-untouched.xlsx)。另一页保存 728 后再确认两个导入。分别检查对话框提示和重开的 A1、修订号。图片库中应有一份 756 字节的图片和一条待确认标记。完成损坏副本修复后，在新页重新导入同一 XLSX。再开一页，验证 12 个浮动图片对象共享一个资源，且标记已经清除。`imports` 记录两次冲突后的值、资源大小、待确认数和重试后结果。脚本把文件字节交给浏览器的文件输入框，未操作桌面软件。

独立运行默认写入 `test-results/regression/browser/report.json`，可用 `--out-dir <目录>` 指定输出目录。失败返回非零退出码，报告包含步骤和最后读取到的状态。可捕获页面时另存 `failure.png`。以本轮报告的 `screenshot` 字段为准。

仅检查脚本、不启动浏览器时运行 `node --test scripts/regression/browser.test.mjs`。

## 剪贴板和大表

在仓库根目录选择一个场景。若需要同时比较多个构建，可传 `--build-dir <生产包目录>`。每个构建需独立指定报告目录，避免覆盖。

```sh
node scripts/regression/browser.mjs --clipboard
node scripts/regression/browser.mjs --benchmark ledger
node scripts/regression/browser.mjs --benchmark formula
node scripts/regression/browser.mjs --benchmark sparse
node scripts/regression/browser.mjs --benchmark formula --plugin off
node scripts/regression/browser.mjs --benchmark formula --plugin active
node scripts/regression/browser.mjs --benchmark formula --plugin stopped
node scripts/regression/browser.mjs --benchmark formula --long
node scripts/regression/browser.mjs --benchmark ledger --batch
node scripts/regression/browser.mjs --benchmark formula --batch
node scripts/regression/browser.mjs --benchmark ledger --small
node scripts/regression/browser.mjs --benchmark formula --small --batch
node scripts/regression/browser.mjs --benchmark ledger --batch --cpu-slowdown 2
```

剪贴板场景在临时页面中用 `ClipboardEvent` 和 `DataTransfer` 检查公式、TSV 和撤销重做。粘贴单列 15 万行时检查页面显示 10 万格上限、目标格不变，下一次撤销仍作用于之前成功的粘贴。脚本禁用系统剪贴板访问。Excel 和 WPS 的跨应用粘贴另行验收。

可选 `--cpu-slowdown 2` 至 `6` 对本次独立 Chromium 页指定整数倍 CPU 限速。报告会写入 `environment.cpuSlowdownFactor`，默认输出在 `test-results/performance/cpu-2x/` 等独立目录。该设置用于查找耗时明显放大的操作。主机内存、磁盘、图形和处理器数量仍按实机记录，结果不能用于四核、8 GB、集显办公机的正式验收。

常规性能报告默认写入 `test-results/performance/<样本>/report.json`。指定 `--plugin` 会在样本前加一层校对状态，例如 `test-results/performance/active/formula/report.json`。台账和公式表各 10 万行、8 列，公式表含 20 万个公式和一条条件格式。稀疏表跨 100 万行，实际填充 1,000 行。生成数据及写入初始快照在计时前完成。报告包含设备、浏览器、构建资产、运行时仓库版本、工作区是否有未提交变更、样本摘要、冷启动与重开时间。

使用 `--small` 把台账或公式表缩到 1,000 行、8 列，公式表含 2,000 个公式。该参数可搭配普通输入、`--long` 或 `--batch`，不适用于稀疏表。默认报告放在 `test-results/performance/small/` 下，沿用相同子目录规则。批量降序后第 1,000 行的 B 列应为 `Item 981`，撤销后为 `Item 1000`。对照大表时保持浏览器、校对状态和生产构建一致。

预热时核对 H1 的联动计算和撤销。每轮 100 次原生按键，共 5 轮。每次都核对上一次提交值。每轮结束等待本地保存，核对 H1。最后滚动并重开验证。编辑从捕获 Enter 到第二次动画帧回调，近似上一次绘制完成的上限。保存等待包含剩余防抖和轮询时间。滚动长帧按超过 33.34 毫秒统计。堆内存每 10 次编辑及每轮结束采样，另记轮间主动回收后的值，不能代表进程真实内存峰值。

需要核对长会话时加 `--long`。脚本改为 15 轮，共 1,500 次输入，逐轮记录主动回收后的堆用量、文档数、节点数与事件监听器数，默认存到 `test-results/performance/long/` 下。带 `--plugin off` 时为 `test-results/performance/long/off/<样本>/report.json`。常规五轮报告保持独立。

使用 `--batch` 可在台账或公式表上单独测批量操作，默认 10 万行。它使用隔离的 DOM 剪贴板，依次粘贴 128 行、撤销、按 A 列降序排序、撤销、开启筛选、打开值菜单、仅保留 20，最后刷新页面。检查粘贴边界、首尾记录、H1 计算结果、撤销后的原值和重开后前两条可见记录。

批量报告默认位于 `test-results/performance/batch/<样本>/report.json`。常规操作记录从事件捕获到第二次动画帧的耗时。筛选菜单等到 DOM 中出现首个候选标签或达到 30 秒上限，再计到下一帧。候选数量和目标值另行检查。保存等待从绘制计时结束后开始，可能和前一阶段的后台工作重叠。每次启动各测一次，不能作为连续输入 P95。对比构建时传入不同的 `--out-dir`，分别记录资源入口和构建提交。该模式独立运行，不与长会话或插件状态组合。

单独拆分筛选后重开时，用 `node scripts/regression/browser.mjs --benchmark formula --batch --reload-timing`，也可换成 `ledger` 或加 `--small`。报告在 `test-results/performance/reload/<样本>/report.json`，小表加 `small/` 前缀。它只在隔离浏览器刷新时计时，不改生产页面。与进程采样分开跑。

`reloadTiming` 把 `reloadMs` 分为五段，从导航到请求、请求到成功事件、事件到读取、读取 `IDBRequest.result`、读完到检测到就绪。最后一段包含校验、还原、计算、界面和轮询等待。成功事件不代表对象已在 JS 中可用。只测 `sheetcraft-workbook` 中 `workbooks` 的 `current`，调用原方法且不提前取值。请求或读取次数不是一次、时序无效均报错。对外报告总耗时用无探针的单独批次。

Windows 上另开一轮测进程内存，使用 `node scripts/regression/browser.mjs --benchmark formula --batch --process-memory`。需要可执行本地脚本的 PowerShell 7（`pwsh.exe`）。也可用 `ledger` 或附加 `--small`。默认报告在 `test-results/performance/memory/<样本>/report.json`，和常规耗时分开。使用 `--out-dir` 时请为每次运行指定新目录。

`processMemory` 只采集本次隔离浏览器返回的进程 ID 对应的内存计数，不在报告里保留 ID。目标间隔为 200 毫秒。浏览器切换渲染进程时，实际读取数可能比请求数少。原始样本保留时间、阶段、耗时和进程数，峰值只纳入完整样本。完整样本不足两次时本轮失败。私有提交量 `peakPrivateBytes` 与工作集之和 `peakWorkingSetBytes` 各取本轮采样最大值。工作集可能重复计算共享页，不能等同于独占物理内存。重开并验证 B20 和 B40 后才强制回收一次，`beforeGcBytes` 和 `afterGcBytes` 为该页面的 JS 堆。采样会影响时序，不能用这组报告替代常规速度对照。

脚本通过表示场景和结果校验成功。对比相同样本摘要、相同机器上各轮 p95、长帧比例、保存时间和堆内存趋势。若 `retainedHeapGrewEveryRound` 为真，先检查历史栈和资源释放。四核、8 GB、集显机器上的目标仍须单独测试。

加上 `--plugin` 时使用含独立校对包的生产构建，分别测未启用、安装后启用、安装后停用。每种状态都用新配置启动。报告在 `test-results/performance/<状态>/<场景>/`，记录版本、摘要、从打开菜单到激活完成的时间、启停计数。重载后自动回到内置算法。本场景测编辑期间驻留成本，不运行整表校对。

## 文字校对、办公配色和选区插件

在包含独立发布包的生产构建上运行 `node scripts/regression/browser.mjs --extensions`。初次运行先执行 `bun run build`。报告在 `test-results/regression/extensions/report.json`。

该场景从「文件 → 扩展管理」安装本站校对包，在本地预览服务中模拟先损坏、再正确的更新。宿主构建保持不变。逐次核对版本及校对 Worker 数量，损坏包不得启动，成功切换后只保留一个，停用及卸载后恢复到零。测试不会改写磁盘上的发布包。

在第二个标签页启用同一版校对，并同时检查更新。先在第一页批准升级。第二页应收起旧确认，显示已安装的新版本，运行的校对 Worker 从 1 个变为 0 个。第二页主动启用后，第一页单独停用和重新启用不得中断第二页。最后在第一页卸载，两个页面都显示内置校对，各有 0 个校对 Worker。报告中 `peer-updated` 和 `peer-removed` 记录了两个关键时点。

配色场景在校对 Worker 运行时安装第一版，选择审阅标记，拒绝损坏的升级，安装重排过的第二版，切到数据序列，停用后再启用，最后回退和卸载。逐步检查选项、功能区填充色面板的实际色值及校对 Worker 数。发布和回退流程见[本站扩展包发布指南](../extensions/README.md)。

同一场景还会在 A1 输入 `3.75`，安装隔离统计示例，从 JSON 选择同 ID 的取整版本，核对权限变更、确认前数值不变、确认后变为 `3`、回退、卸载、隔离页清理和一次撤销。预览服务器只为该场景添加[固定解释器的 CSP 哈希](../../docs/development/selection-plugin-sandbox.md)。

## AI 选区授权与一次撤销

运行 `node scripts/regression/browser.mjs --assistant`，在隔离浏览器中编辑 A1、B1，进入「文件 → AI 表格助手 → 清洗文本」。预览服务只在本机提供固定的测试应答。检查发送前请求数为零，发送后只含已确认的 A1 文本，第二次确认之前没有写入。应答 `=B1` 必须按普通文本落地。一次撤销后 A1、B1 均恢复到原值。报告在 `test-results/regression/assistant/report.json`，不记录请求头或模型密钥。

真实模型的地址、跨域配置、协议适配与部署范围见[助手使用说明](../../docs/features/assistant.md)。

## 工作台切换

在生产构建上执行 `node scripts/regression/browser.mjs --layout`。从「文件 → 扩展管理」选择「全用精简版」，或只勾选功能区、文件菜单、公式栏、监视窗口、工作表标签和状态栏中的部分区域，再点击「应用界面」。顶部提供「恢复默认界面」。当前选择仅在本页生效。

场景使用真实网格和本机预览服务。分开切换公式栏和工作表标签并核对状态栏，再断网请求尚未加载的区域，检查原界面仍可用。模拟工具栏样式首次请求失败，验证同页重试会重新请求并应用样式。再让助手模块暂缓响应，取消加载后打开扩展管理，核对迟到的请求未覆盖新面板。随后在隔离预览服务内替换精简工具栏的响应，使其在挂载时抛出异常，核对默认界面恢复。最后用正常构建切换全部区域，检查网格节点、选区、双轴滚动、添加监视、单次撤销、本地保存和重开。测试产物不改写磁盘上的生产包。

在 360 × 660 的 CSS 视口和 1.25 倍设备像素比下，检测文件入口及恢复按钮的实际点击位置，并检查 Chromium 的无障碍树。该项不覆盖屏幕阅读器朗读、操作系统缩放或中文输入法实机验收。报告位置为 `test-results/regression/layout/report.json`。

## 本地脚本

`node scripts/regression/browser.mjs --automation` 在隔离的临时浏览器中输入 `3.75`，核对运行前无 Worker、受限语法的错误行列、停止与超时、TypeScript 舍入、两步录制、修改草稿后旧预览失效、确认和一次撤销。停止和超时测试在测试页面拦住向真实 Worker 发送的消息，模拟无回复。正常路径使用生产构建中的解释器。结果写入 `test-results/regression/automation/report.json`。

同一浏览器场景还会载入隔离的双工作表[月报样本](../../docs/features/office-macro.md)，申请不完整的只读区域必须被拒绝。恢复正确范围，预览合计和数字格式，再修改写入地址，检查旧确认入口消失。增加两个 `ClearContents` 语句。先只授予 B2:B4 并验证 B5 越权会整批拒绝，再授权 B2:B5。预览须包含三个旧值且不含 B6。批准后 B2 显示 `17.00`。一次撤销恢复三个小计，再重做并刷新，B3:B5 为空且 B6 未变，在 B3 输入 7 仍显示 `7.00`。
