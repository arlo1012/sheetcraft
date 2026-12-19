# 声明式选区插件隔离

插件包通过严格 JSON 声明请求数字统计或截断小数的预览。数字统计可以选择 `count`、`sum`、`min`、`max` 和 `mean`，多个指标按声明返回。空选区的计数和总和为 `0`，其余统计为 `null`。总和和平均值按浏览器的 `Number` 累加，所选指标得到非有限结果时失败。声明没有脚本、HTML、地址、外部请求或工作簿写入字段。

宿主在用户显式授权后创建 `createSelectionPluginSandbox()`。调用 `run(manifest, readSelection)` 时，`readSelection` 应通过现有选区授权核验任务和代次，并只返回当前任务允许的数字。隔离页正确握手后最多读取一次，传输不超过 100 个有限数字。宿主接收声明中的统计，渲染插件名称时使用普通文本。关闭工具时调用 `dispose()`，这会撤销在途运行并永久关闭该实例。用户发起新的授权后可创建新实例。

```ts
import {
  createSelectionPluginSandbox,
  selectionStatisticsExample,
} from "../modules/plugin-sandbox";

const sandbox = createSelectionPluginSandbox();
try {
  const summary = await sandbox.run(selectionStatisticsExample, readAuthorizedSelection);
  renderStatistics(summary);
} finally {
  sandbox.dispose();
}
```

截断预览使用 `requestPreview(manifest, options?)`，只接受权限 `selection:preview:truncate` 和程序 `{ "kind": "truncate" }`。iframe 只收到固定请求种类，返回冻结的 `{ kind: 'truncate' }`。宿主收到请求后使用已授权的选区和版本生成 M05 预览，并通过独立的宿主确认按钮应用。选区、预览数据和批准能力都留在宿主。统计清单只能通过 `run` 使用，截断清单只能通过 `requestPreview` 使用。

[模块入口](../../apps/web/src/modules/plugin-sandbox/index.ts)导出[统计示例](../../apps/web/src/modules/plugin-sandbox/selection-statistics-example.ts)和[截断预览示例](../../apps/web/src/modules/plugin-sandbox/selection-truncate-example.ts)。清单最多 4096 UTF-8 字节，清单和消息协议分别检查版本。每个实例同一时刻只运行一次，每个 iframe 只接受一条已握手的请求。默认运行期限为 2.5 秒，宿主最多可配置 5 秒。完成、超时、取消、协议错误或禁用时均关闭端口并移除 iframe。异常只向宿主返回固定错误码。

## 浏览器隔离依据

- iframe 使用可信固定 `srcdoc` 和 `sandbox="allow-scripts"`。未授予 `allow-same-origin`，因此子文档采用不透明来源，默认沙箱也限制顶层导航和新窗口。解释器内部没有导航指令、链接、第三方代码或动态 HTML。该设计依赖解释器保持可信，浏览器沙箱并不把所有形式的 iframe 自导航变成不可能。 [HTML iframe 沙箱](https://html.spec.whatwg.org/multipage/iframe-embed-object.html#attr-iframe-sandbox) [HTML 导航算法](https://html.spec.whatwg.org/multipage/browsing-the-web.html#preventing-navigation)
- 子文档的 CSP 放在首个脚本前。`default-src 'none'` 拒绝未显式允许的资源类型，专用脚本 nonce 允许唯一的固定解释器。`connect-src`、`form-action`、`base-uri`、工作线程和子帧均被单独关闭。页面自身若有更严格的继承策略，解释器可能无法启动，此时运行超时并清理。 [CSP meta 策略](https://www.w3.org/TR/CSP3/#meta-element) [CSP 指令](https://www.w3.org/TR/CSP3/#csp-directives)
- 只有不包含选区的启动消息使用 `targetOrigin="*"`，发往所创建 iframe 的 `WindowProxy` 并转交一个独立的端口。子端检查父窗口及父来源，父端在私有端口核对只有该固定文档持有的随机令牌和协议版本，随后才读取并发送选区。后续收发都限制阶段、确切字段、请求标识和数据类型。 [HTML 跨文档消息](https://html.spec.whatwg.org/multipage/web-messaging.html#crossDocumentMessages) [HTML MessageChannel](https://html.spec.whatwg.org/multipage/web-messaging.html#channel-messaging)
- 不透明来源的 Web Storage getter 会拒绝访问，IndexedDB 打开时也必须先通过有效存储键检查。iframe 不接收宿主存储、工作簿对象、令牌或批准函数。 [HTML Web Storage](https://html.spec.whatwg.org/multipage/webstorage.html#the-localstorage-getter) [Storage 键](https://storage.spec.whatwg.org/#obtain-a-storage-key) [IndexedDB 打开数据库](https://w3c.github.io/IndexedDB/#dom-idbfactory-open)

## 验证范围

```powershell
node scripts/extensions/plugin-sandbox-smoke.mjs
```

脚本只使用回环地址、自有测试页、合成选区和隔离 Chromium 配置。Chrome 验证了统计结果、单次读取、固定的截断预览请求、入口和权限限制、撤销授权、错误清单和消息版本、数值溢出、超时、主动取消和禁用销毁。同一策略下的独立可信诊断页验证父 DOM、localStorage、sessionStorage、IndexedDB、无 nonce 的内联脚本及 `fetch` 均受限，回环探针接口实际没有收到网络请求。

解释器只执行随应用发布的固定代码。宿主完整性仍由应用页面保证。运行期限依赖宿主页面的计时和清理机制，浏览器主线程若完全挂起则无法按时清理。其他浏览器需另行验收。
