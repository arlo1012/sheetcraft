# S07 编辑期间的浏览器堆

15 轮共 1,500 次提交后，稀疏工作簿的余留 JavaScript 堆增长已趋缓。快照差分和关闭 JIT 的对照显示，主要增量来自 V8 热代码编译。此次场景未发现需要修改产品代码的内存泄漏。

## 测量结果

2026-12-19，Windows、Chrome 159.0.8154.108、Node.js 24.24.0，视口 1440 × 960，设备像素比 1。使用本地生产入口 `index-fZsBWg17.js` 和 `createOfficeFixture("sparse")` 生成的 100 万行稀疏工作簿，共 8,000 个非空单元格。样本 SHA-256 为 `90530a32c4d88dbd97b1da31d402bf793f8e2b12b03f4539d09b820fd68d9de1`。每行结果来自单次独立浏览器会话，未启用扩展。

下表为主动 GC 后 `Runtime.getHeapUsage.usedSize`，单位 MiB。每轮 100 次相同交互，初始值在一次按键预热与保存后采集。每种交互单独预热，因此按行比较同一会话的变化。

| 交互                                     |   初始 | 100 次 | 500 次 | 1,500 次 | 刷新后 |
| ---------------------------------------- | -----: | -----: | -----: | -------: | -----: |
| 提交并采集堆快照                         | 15.882 | 19.032 | 21.383 |   22.109 | 14.857 |
| 提交并跳过堆快照                         | 15.881 | 19.091 | 21.383 |        — | 14.849 |
| 提交，Chrome 启用 `--js-flags=--jitless` | 13.232 | 13.523 | 13.527 |        — | 12.901 |
| 输入后按 Escape                          | 15.502 | 17.227 | 19.035 |        — | 14.848 |
| 只执行 CDP 读取和双帧等待                | 14.843 | 14.843 | 14.843 |        — | 14.834 |

- 正常提交 1,500 次后，快照内 `InstructionStream` 的自身大小比基线增加 4,124,160 B，`TrustedByteArray` 增加 1,153,964 B，`ProtectedFixedArray` 增加 393,992 B，`FeedbackVector` 增加 177,360 B。指令对象沿 V8 `Code` 和 `SharedFunctionInfo` 关联已编译函数。跳过快照的 500 次对照仅与同轮的有快照运行相差 380 B，CDP 读取对照 500 次增加 36 B。
- 提交路径在第 100 次达到 100 条撤销记录，在第 500 和 1,500 次保持 100，重做为 0。100 个 `command|operation` 历史对象的自身大小共增加 2,000 B，记录及单元格变更负载的对象数量达到上限后保持不变。快照中的变更对象由 `executeCommand` 的会话通过 `history.undoStack` 持有。取消路径始终为 0 条撤销记录，其堆增量仍以编译对象为主。关闭 JIT 后，提交第 100 到 500 次仅增加 4,180 B，撤销上限相同。 [命令历史](../../packages/core/src/history.ts)
- 渲染变更记录的对象计数在 100、500、1,500 次时相同，引用经 `getSheetMutationDelta` 到 `deltasBySheet`，代码限制每表 32 条。浏览器侧完整场景的 3 个文档、1,414 个 DOM 节点、692 个 JS 监听器保持不变。快照中的 Vue 子树属性计数保持 373，各快照均只标记了一个脱离 DOM 的 `<template>`。`LayoutShift` 等原生条目由 Blink 的 `Performance` 条目缓冲区持有。刷新后监听器为 691，撤销栈归零，单元格 A1 的最后输入仍为 `4`。 [渲染变更记录](../../apps/web/src/app/composables/workspace-mutation-delta.ts)

## 复现

已有 [浏览器办公场景](../../scripts/regression/browser.md#剪贴板和大表) 会用全新的临时 Chrome 配置、合成工作簿和本地 Vite 预览运行五轮，可先用它重采第 100 到 500 次的堆读数。指定独立的生产构建和新输出目录。

```sh
node scripts/regression/browser.mjs --benchmark sparse --build-dir <生产构建目录> --out-dir <新报告目录>
```

在上述 CDP 场景的临时副本中执行以下步骤可复现快照归因与控制组。

1. 保留原场景的合成数据播种与浏览器隔离。加载后预热一次，等待已保存。普通组返回 A1，交替输入 `7`、`4` 并按 Enter，每次等待两个动画帧。每轮末等待保存并核对 A1、H1，随后采样。改为 15 轮取得长趋势，刷新并验证 A1。
2. 在初始及第 1、5、15 轮执行 `HeapProfiler.collectGarbage` 和 `Runtime.getHeapUsage`，用 `Memory.getDOMCounters` 记录文档、节点和监听器，再调 `HeapProfiler.takeHeapSnapshot`，启用 `exposeInternals`。按节点类型、名称和 `self_size` 聚合差值，通过 `undoStack`、`redoStack` 属性的元素边计数。由强引用边反向追踪命令负载、编译对象和原生性能条目。
3. 对照组均使用新临时浏览器配置。去掉 `takeHeapSnapshot` 可检查采样是否改变堆趋势。以 Escape 替换 Enter 可测编辑但不提交，核对 A1 仍为 `1`。只保留 `Runtime.evaluate` 读网格和双帧等待可测 CDP 自身影响。最后在临时 Chrome 启动参数加入 `--js-flags=--jitless`，仍按原提交步骤跑五轮。
4. 本轮单份完整快照限 96 MiB，在临时目录分析后立即删除，仅记录汇总、对象名称和引用路径。每个浏览器退出后清理临时配置。

上述堆读数只涵盖被测页面的 JavaScript 堆。嵌入器堆与 backing storage 单独观察，进程 RSS、GPU 和其他渲染器进程没有纳入。快照对照聚焦同一稀疏工作簿的重复单格输入，公式、台账、插件工作线程和长期混合编辑需要各自的内存覆盖。 [办公规模测量](office-scale.md)
