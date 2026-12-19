# 本地工作簿同步服务

服务使用 Node 22+、仓库构建出的 Core 包和配置指定的文件目录。客户端只访问启用者提供的服务地址。服务提供本地验证用的多身份同步，不会自动创建云资源或向外部发送工作簿。

## 启动本地验证

从仓库根目录运行。配置文件和数据目录使用工作区外的私有路径。下列 Token 只是占位符，运行时由部署者配置独立凭据。

```powershell
bun run build:core
node tools/collaboration-server/server.mjs C:\path\sync-config.json C:\path\sync-data 7358
node --test tools/collaboration-server/server.test.mjs tools/collaboration-server/automation.test.mjs tools/collaboration-server/conflict-history.test.mjs
node tools/collaboration-server/browser-smoke.mjs
```

```json
{
  "allowedOrigins": ["http://localhost:7201"],
  "identities": [
    { "token": "replace-owner-token", "actorId": "owner", "tenantId": "team-a" },
    { "token": "replace-reader-token", "actorId": "reader", "tenantId": "team-a" }
  ],
  "documents": {
    "team-a": {
      "workbook-01": { "owner": "owner", "reader": "reader" }
    }
  }
}
```

默认监听 `127.0.0.1`。配置文件在每次请求时重新读取，撤销角色后下一次请求生效。`owner` 能创建文档和确认检查点，`writer` 可提交和读取，`reader` 可读取。所有请求携带 `Authorization: Bearer …`。对任意地址开放之前，部署者需要独立验证服务身份、传输保护、凭据管理、私有目录权限和运行隔离。本仓库的集成测试只使用回环网络和临时目录。

## HTTP v1

| 方法和路径                                               | 行为                                                                                                                                   |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/session`                                        | 返回当前操作者和租户 ID。                                                                                                              |
| `GET /v1/documents/{id}/snapshot`                        | 返回规范化基线、检查点游标、服务修订、当前操作者 ID 和文档角色。                                                                       |
| `PUT /v1/documents/{id}/snapshot`                        | 接受 `baseline`、`expectedRevision` 和 `confirmedOperationIds`。创建传 `null` 修订与空确认集合，更新检查点需要当前修订并覆盖全部操作。 |
| `GET /v1/documents/{id}/operations?baselineId=…&after=…` | 按服务游标分页返回操作；从检查点游标开始拉取，`nextCursor` 只跨过已返回的操作。                                                        |
| `POST /v1/documents/{id}/operations`                     | 接受 `baselineId` 和最多 256 条操作，持久化后返回确认的操作 ID。载荷相同的重复 ID 返回同一确认，不同载荷被拒绝。                       |
| `PUT /v1/documents/{id}/presence`                        | 接受基线 ID、副本 ID 和临时单元格坐标，返回同租户、同文档、同基线的在线位置及当前角色。位置十二秒后过期，只保存在进程内存。            |

游标只表示接收进度，因果排序由 Core 决定。断线后可重复提交，无依赖操作先保存在日志中，收到前置操作后才进入投影。旧基线返回 `checkpoint-required`，客户端需另外获取服务检查点并处理原日志。服务会拒绝与凭据身份不匹配的写入、未知版本、因果环、当前投影不完整的检查点，以及与当前工作簿不同的检查点内容。

增量读取携带当前文档角色。Web 发现只读权限后保留本地待发，将增量持久化后结束本轮同步。服务提供紧邻的上一基线及其检查点涵盖的操作 ID。客户端仅在本地操作全部已持久化确认、服务检查点涵盖同一批操作、投影一致且无冲突时升级基线。其他情形可分别下载普通工作簿 JSON 和原始协作日志。

浏览器脚本使用已安装的 Chrome、Edge 或 Chromium。可用 `SHEETCRAFT_BROWSER_PATH` 指定路径。脚本以回环端口启动独立 Vite 和同步服务，不构建或替换应用发行目录。两个页面通过协作界面创建、编辑并同步工作簿，验证选区传递、真实浏览器断网后重连，以及启用前与断开后没有同步请求。

按租户和文档划分文件，单个进程维护该目录，每份文档写入先刷入临时文件，再替换当前文件。服务重启后可继续增量拉取。多进程并行写同一目录、操作日志压缩后的旧基线合并、服务端容量管理、身份生命周期和灾难恢复都需要进一步验证。

## 冷备和版本回退验证

1. 停止写入该目录的唯一服务进程。将完整数据目录复制到单独的私有位置。单独备份受限的身份与权限配置，并记录与数据配套的服务、Core 和协议版本。
2. 恢复时把备份复制到新的空目录，用兼容版本指向该目录。验证两个租户的同名文档分别返回各自的基线、游标和操作。切换前确认各个客户端仍使用对应租户和基线。
3. 旧服务遇到未来存储版本时会拒绝读取和修改。在原始数据目录单独保留新版本记录，再从兼容备份启动。验证备份后的编辑是否仍需另外恢复。

回归测试在无云配置的子进程中，通过显式配置文件和私有测试数据目录启动服务。它验证了两个逻辑租户的同名文档、基线和增量日志随冷备恢复，以及遇到模拟的未来存储版本时，原始文件保持逐字节一致。它覆盖的是单机回环与逻辑租户隔离。实际云账户配置、网络隔离、磁盘故障、跨版本自动迁移及生产灾备演练仍需在部署环境验收。

## 已处理冲突归档

检查点会在同一次文档文件更新中保存已处理的同格候选，并从新基线开始同步。归档按租户和文档隔离，包含原基线、检查点修订、当时投影中的工作表和位置、作者和副本，以及当时的数值、文本、空白或公式原文。多个检查点的归档保留原记录并按确定性 ID 去重。删行冲突和未处理操作仍阻止检查点。

已登录的文档读者用 `GET /v1/documents/{id}/conflict-history` 按需读取。客户端打开归档时重验身份，服务在返回数据前重新核对当前文档读取权限。归档不用来填充普通同步响应或离线日志。重新连接到旧服务时，协作仍可使用，归档入口会提示功能不可用。客户端可把归档标量或空白作为新编辑复制到当前选区。公式只提供当时源文本的复制，历史坐标不会自动重定位。

每个文档保留最多 1024 组、4096 个候选和 2 MiB 的 UTF-8 归档。带归档的整个文档文件上限为 16 MiB。超过归档限额会拒绝检查点并保留原文件和日志，归档没有自动清理。首次产生归档时，磁盘记录升级至 v2，HTTP 协议仍是 v1。没有归档的已有记录保持 v1。只支持旧格式的服务拒绝 v2 文件并保留原始字节。回退前先备份完整数据目录及身份权限配置，旧服务使用单独恢复的升级前 v1 备份，保留 v2 目录给兼容服务读取。

## 可选后台数字变换

默认由用户在本地处理。后台执行需要受信任的 Node 宿主在同一个同步服务进程里显式调用 `await server.runAutomationDue()`。该方法属于 `createCollaborationServer({ readConfig, storage })` 返回的实例，只处理调用时已到期的计划，普通 HTTP 路由和 CLI 启动均不触发。将 `backgroundAutomation.mode` 切换为 `local` 或删除该段配置可暂停后台提交。已保存的回执随文档备份。

同步服务的私有配置可以添加以下一次性计划。`scheduledAt` 是 UTC Unix 毫秒时间，`snapshotVersion`、`baselineId` 和 `revision` 来自操作者授权时的同步快照，选区坐标从零开始。`permissionVersion` 由配置方管理，重新授权时更新该值。脚本必须属于 A01 的受限 `selection.map` 数字表达式。

```json
{
  "backgroundAutomation": {
    "mode": "background",
    "version": 1,
    "jobs": [
      {
        "tenantId": "team-a",
        "documentId": "workbook-01",
        "actorId": "owner",
        "scheduledAt": 2000000,
        "permissionVersion": 1,
        "baselineId": "authorized-baseline-id",
        "snapshotVersion": 116,
        "revision": 1,
        "sheetId": "sheet-1",
        "range": { "start": { "row": 0, "column": 0 }, "end": { "row": 0, "column": 1 } },
        "source": "selection.map((value, index) => value * 2 + index)",
        "language": "javascript"
      }
    ]
  }
}
```

后台执行只读取获准版本中普通单元格的有限数字。公式结果、隐藏行列、受保护和复杂工作表超出授权范围。服务在读取前及持久化锁内复查配置计划、授权版本、当前身份和写入角色。变更后返回状态并保留原编辑。带待处理依赖或冲突的文档会暂停，等使用者解决后重新确认授权版本和快照。每次只执行一个批次，最多包含 32 个配置计划，每个计划最多处理 32 个单元格。当前实现对规划时的基线限制为 10,000 个已存单元格、最多 256 条未检查点操作，每文档最多保留 4096 份后台回执。

每次运行使用独立 Worker。它只接收脚本声明、语言和选区数字，通过固定 A01 解释器计算。默认一秒执行期限包含 Worker 启动，超时会等待终止后再处理下一任务。V8 内存限制只约束 Worker 的 JS 引擎，Worker 与服务共享 Node 进程。期限覆盖解释器，不覆盖服务投影或磁盘写入。 [Node.js Worker 选项和终止语义](https://nodejs.org/download/release/v22.18.0/docs/api/worker_threads.html)

成功后的普通协作操作和回执一起替换文档文件。以租户、文档、操作者和计划时间作为一次性执行标识，零改动也保存回执。完成后丢失响应、服务重启及检查点后的重复触发都返回既有回执。写入失败、计算超时或服务临时不可用可以再次显式触发，当前计划不会自动改用新的文档修订。后台提交采用保留的 `sheetcraft-background` 副本标识，HTTP 客户端提交时不能使用该标识。

Node 测试覆盖撤权、授权版本和工作簿修订变化、租户隔离、Worker 超时、失败重试、重启和检查点去重。Chrome 回环脚本关掉全部协作测试页后显式触发后台执行，检查真实浏览器的 Core 命令得到同样的值，并核对离线编辑从原浏览器配置重开后已有双方结果。验证使用合成工作簿、临时数据目录和单进程服务。生产调度、云端部署、共享目录多进程和备份回退后的计划回执恢复需要独立验收。
