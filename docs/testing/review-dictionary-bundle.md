# Web 校对词典体积验证

美式与英式 Hunspell 词典共有 48,272 个完全相同的条目，共 534,773 字节，词缀文件也完全一致。Vite 在构建时从已安装的原包生成英式词典的差异。英式校对加载共享底本和约 38 KB 的差异，按条目顺序逐字节还原原词典。两种语言均在启用拼写校对时按需加载。更新依赖后，构建会重新读取原包并生成相应的内容哈希。[词典构建配置](../../apps/web/dictionary-assets.ts) · [原始字节与拼写回归](../../apps/web/src/tests/modules/review-tools/text-review-dictionaries.test.ts)

生产产物把两个词典的上游许可证原样保存到 `third-party/dictionaries`。这两份文本共 31,470 字节，所有实际词典数据都在 JavaScript Worker 资源内。

## 生产构建对照

两个构建使用同一工作树及 Vite 配置。基线在隔离的构建过程中向 Worker 注入改动前的词典加载代码。产物均输出到 `test-results` 下独立目录。按 [现有预算规则](../../config/bundle-budgets.json) 对 `assets` 中的 JavaScript 和 CSS 逐文件统计原始字节与 gzip level 9 字节。

| 产物                   | 优化前字节 | 优化后字节 | 减少字节 |
| ---------------------- | ---------: | ---------: | -------: |
| JavaScript             | 14,136,427 | 13,618,948 |  517,479 |
| JavaScript gzip        |  4,488,614 |  4,309,534 |  179,080 |
| 延迟加载的 Worker      |  3,657,509 |  3,140,027 |  517,482 |
| 延迟加载的 Worker gzip |  1,315,249 |  1,136,158 |  179,091 |
| 入口 JavaScript        |    307,167 |    307,167 |        0 |
| CSS                    |    889,764 |    889,764 |        0 |

按原预算，JavaScript 原始字节余量为 481,052。模块图显示 ECharts 与 zrender 只保留在同一图表运行时，KaTeX 代码也只保留一份。模拟、XLSX 与主包中的公式运行时各自随执行环境加载。

## 复现

在 `apps/web` 执行以下命令，将生产构建输出到独立目录，并运行校对模块测试。

```powershell
node ../../node_modules/vite/bin/vite.js build --outDir ../../test-results/review-dictionary-bundle
node ../../node_modules/vitest/vitest.mjs run src/tests/modules/review-tools
```

使用本地静态服务加载产物中的 `assets/textReview.worker-*.js` 为 module Worker。发送中文转换请求及英式、美式拼写请求，文本使用 `colour color flavor flavour`。隔离的 Chrome 159.0.8154.108 实测中，转换请求未加载词典。美式拼写只读取共享词条和词缀，英式拼写只追加请求差异模块。美式标记 `colour` 与 `flavour`，英式标记 `color` 与 `flavor`。测试仅允许回环地址通信。开发模式也通过本地 HTTP 验证了 Worker 入口、差异模块及共享原词典的加载路径。
