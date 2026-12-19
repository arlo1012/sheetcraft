# 本地工作簿同步服务

服务使用 Node 22+、仓库构建出的 Core 包和配置指定的文件目录。客户端只访问启用者提供的服务地址。服务提供本地验证用的多身份同步，不会自动创建云资源或向外部发送工作簿。

## 启动本地验证

从仓库根目录运行。配置文件和数据目录使用工作区外的私有路径。下列 Token 只是占位符，运行时由部署者配置独立凭据。

```powershell
bun run build:core
node tools/collaboration-server/server.mjs C:\path\sync-config.json C:\path\sync-data 7358
node --test tools/collaboration-server/server.test.mjs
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
| `GET /v1/documents/{id}/snapshot`                        | 返回规范化基线、检查点游标、服务修订和当前操作者 ID。                                                                                  |
| `PUT /v1/documents/{id}/snapshot`                        | 接受 `baseline`、`expectedRevision` 和 `confirmedOperationIds`。创建传 `null` 修订与空确认集合，更新检查点需要当前修订并覆盖全部操作。 |
| `GET /v1/documents/{id}/operations?baselineId=…&after=…` | 按服务游标分页返回操作；从检查点游标开始拉取，`nextCursor` 只跨过已返回的操作。                                                        |
| `POST /v1/documents/{id}/operations`                     | 接受 `baselineId` 和最多 256 条操作，持久化后返回确认的操作 ID。载荷相同的重复 ID 返回同一确认，不同载荷被拒绝。                       |

游标只表示接收进度，因果排序由 Core 决定。断线后可重复提交，无依赖操作先保存在日志中，收到前置操作后才进入投影。旧基线返回 `checkpoint-required`，客户端需另外获取服务检查点并处理原日志。服务会拒绝与凭据身份不匹配的写入、未知版本、因果环、当前投影不完整的检查点，以及与当前工作簿不同的检查点内容。

按租户和文档划分文件，单个进程维护该目录，每份文档写入先刷入临时文件，再替换当前文件。服务重启后可继续增量拉取。多进程并行写同一目录、操作日志压缩后的旧基线合并、服务端容量管理、身份生命周期和灾难恢复都需要进一步验证。
