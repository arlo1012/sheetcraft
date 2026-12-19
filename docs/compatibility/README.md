# 兼容性与公式证据

| 问题                                         | 查阅位置                                                                                                      |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 公式引擎目前注册了哪些函数，测试覆盖哪些场景 | [回归矩阵](../formula-regression-matrix.md)及[逐函数数据](../formula-regression-matrix.json)                  |
| 兼容性目标有哪些                             | [函数清单](function-inventory.json)和[功能清单](feature-inventory.json)                                       |
| XLSX 交换有哪些限制                          | [文件交换](../features/xlsx.md)与[外部样本来源](../../packages/xlsx-io/src/tests/fixtures/external/README.md) |
| 如何复现实验                                 | [兼容性实验室](../../tools/compatibility-lab/README.md)和[验收指南](../testing/README.md)                     |

函数清单是 2026 年 9 月 5 日的微软目录快照，含 521 个规范化函数标识。功能清单记录语法、引用、名称、数组、计算、历史和交换等 41 项。范围分为本地、外部依赖、平台依赖和待评审。每项分别标记读取、呈现、编辑、重算、写入和往返状态。判断某个方向是否已验证，需同时查看对应状态、环境和证据。

回归矩阵来自 Core 注册表、菜单与测试源码。矩阵列出的计算场景、引用场景和参数检查各有范围。函数注册、自动化用例通过和桌面应用互操作是三种不同结论。

## 校验与更新

- `bun run check:compatibility` 离线验证清单、运行目录测试并检查回归矩阵。只检查清单可以运行 `node scripts/compatibility/catalog/validate.mjs` 和 `node --test scripts/compatibility/catalog/catalog.test.mjs`。
- 注册表或测试证据变化后，运行 `bun scripts/compatibility/formula-regression-matrix.mts` 重新生成 Markdown 和 JSON，再加 `--check` 确认生成结果一致。两份文件由[同一脚本](../../scripts/compatibility/formula-regression-matrix.mts)维护。
- 需要刷新微软目录时，运行 `node scripts/compatibility/catalog/update-functions.mjs --write`。此操作访问网络，只写函数清单，按名称保留已有评审状态。复核增删与名称规范化结果，功能清单需单独维护。提升为 `verified` 前附上对应环境和验证样本。
