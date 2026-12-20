# 本站扩展包的独立发布

静态站点默认使用内置校对。管理员可以独立更新本站维护的校对算法。打开「文件 → 扩展管理」检查版本，确认将送检文字和自定义词典交给本站算法后安装。算法返回问题位置和建议，用户在原校对窗口中确认替换。安装、更新本身都不会写工作簿。

## 文字校对算法

```sh
bun run build
node scripts/extensions/release-proofreading.mjs --version 1.1.0 --build-dir apps/web/dist
node scripts/regression/browser.mjs --extensions
```

第一条命令构建完整站点并附带默认校对包和办公配色包。后续更新只需第二条命令。它将 `proofreading.worker.ts` 独立打包为单文件，在输出目录的 `extensions/proofreading/` 下写入带版本与摘要前缀的脚本和 `release.json`。发布到静态站点时先上传新脚本，最后切换清单。保留已发布的脚本和旧清单副本，可通过恢复清单回退。

- 宿主读取同一来源固定路径，拒绝重定向。使用 HTTPS 或本机开发地址，部署策略须允许本站清单、包和 Blob Worker。算法包限 256 KiB，清单限 8 KiB。
- 宿主只接受 `sheetcraft.proofreading`、接口版本 1、词典格式 3 及原有的 `review.text`、`review.dictionary` 两项权限。当前算法无运行依赖。自依赖、未知依赖及权限变化均拒绝安装，需要另行升级宿主才能支持。
- 校验整个脚本的 SHA-256，预启动并用「再接再励」探测结果，保存安装信息成功才替换运行中的旧版。原有授权仍有效时，校验或预启动失败、写入失败及取消升级都会保留旧实例。读不到授权时切回内置算法。一个扫描请求最多等待 15 秒，超时会终止 Worker。返回值还要通过原文、范围、重叠、数量和类别校验。
- 刷新后默认使用内置算法，只记住已确认的版本和摘要。手动启用时重新检查清单。相同版本但内容不同仍须重新确认。卸载只移除安装信息，词典由宿主管理，沿用原有格式。停用只作用于当前页。
- 在同一浏览器、同一站点的另一个标签页升级或卸载时，已打开的页面按实际安装记录核对版本和摘要。变化时撤销旧确认和任务，终止旧 Worker，更新安装状态。新版要手动启用。通过浏览器前进或后退恢复缓存页面时也会重新核对，默认使用内置算法。
- 请求开始、清单返回和预启动完成时都会重读记录。启用相同版本不重复写入，过期的安装与卸载停止。存储不可用时仍可检查版本，不能开始安装。检查与写入分成两步，极短时间内同时提交仍可能冲突。遇到不同页显示不一致，请先保存手头的工作，刷新页面，核对安装版本和授权后再启用。
- 该目录与主程序拥有相同的发布信任级别。摘要用于核验下载内容与本站清单是否一致。此入口没有独立签名信任链，不能用来接收第三方可执行代码。浏览器已加载的模块可能持续驻留到页面关闭。

## 办公配色

站点构建默认附带格式 2 的静态 JSON 配色包。发布新配色无需重建站点或重启校对 Worker。可用同一构建的两个测试目录体验升级。

```sh
node scripts/extensions/release-palette.mjs --palette-version 1 --version 1.0.0 --build-dir test-results/palette-before
node scripts/extensions/release-palette.mjs --palette-version 2 --version 2.0.0 --build-dir test-results/palette-after
```

每个目录的 `extensions/office-palette/` 包含 `office-palette-<版本>-<摘要前12位>.json` 和 `release.json`。先发布数据，最后切换清单。维护者可恢复旧清单和原文件。客户端另有本机回退操作。两条路径都要保留与目标清单匹配的数据。版本号与格式号分别指定。

- 固定 ID 为 `sheetcraft.office-palette`，接口版本 1，权限仅 `palette.standard-colors`，没有依赖。清单限 2 KiB，包限 4 KiB。宿主检查同源路径、重定向、长度、摘要、方案 ID、中英文名称及颜色。允许 2–3 套方案，每套 10 个互异的小写六位十六进制颜色，前缀 `#`。宿主不下载可执行界面代码。
- 第一版按摘要和数组下标记选择。升级前用原包核对该位置的方案 ID，再在第二版按 ID 找到位置。第二版新增的方案及排序变化不会破坏第一版偏好。确认升级前，旧版继续工作。切换失败时可继续使用已验证的版本。
- 本机保存安装内容、上一份和偏好。启用或回退前重新校验缓存。其他标签页修改存储会使过期实例停用，提交前还要核对原记录。此处使用 localStorage，两个页面极短时间内同时写入没有跨标签事务保证。

## 验证

完整生产构建上运行 `node scripts/regression/browser.mjs --extensions`。预览服务器先提供第一版和损坏的升级，再切到构建中的格式 2 包。核对在运行的校对 Worker 数量、实际功能区色块、选择迁移、停用恢复和回退。详见[浏览器指南](../regression/browser.md)、[校对测试](../../apps/web/src/tests/modules/text-proofreading/)和[配色测试](../../apps/web/src/tests/modules/office-palette/)。
