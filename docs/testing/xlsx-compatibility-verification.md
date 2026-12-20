# XLSX 原生样本与自动化验收

首轮记录日期为 2026-12-19 UTC。原生样本使用 Windows 上的 WPS Spreadsheets 12.1.0.29690，COM 返回版本 12.0。本机的 Excel.Application 和 Ket.Application 均启动 WPS 的 et.exe。桌面 Microsoft Excel 尚未实测。样本均使用合成数据，在独立隐藏实例中创建，打开样本副本时禁用自动化宏。

2026-12-20 UTC 在 `ad986026` 和 `2242b27f` 上分别执行[完整本地回归](README.md)。两次均覆盖 XLSX 包的 157 个测试文件，各有 2,580 项通过、2 项按条件跳过。另在 `09d6e9a7` 上复跑公开接口兼容性探针，11 项通过。原生 WPS 记录沿用上面的实测日期。

跳过的是[坐标轴角度](../../packages/xlsx-io/src/tests/charts/native-axis-angle.test.ts)和[多文字系统字体绑定](../../packages/xlsx-io/src/tests/charts/native-script-fonts.test.ts)两项实文件对照。两者都要求 `textbox-mixed-wps-online-edited-20261018.xlsx` 且摘要匹配。当前环境缺少该文件，仓库内名称相似的 `textbox-mixed-wps-reference.xlsx` 摘要不同。本轮在本地工作区核对文件摘要后，又检查了全部本地 Git 引用中可见的 97 个 XLSX 文件对象，仍无匹配。保留这两项待验。

## 第三轮日期筛选与重算

2026 年 12 月 20 日（UTC），代码 `abc0de6c`，WPS 表格 12.1.0.30321。使用独立隐藏实例，只读重开副本，禁用宏。每个用例先记下源文件的可见行和合计，再经 Sheetcraft 导入、V116 序列化与恢复、导出，最后用 WPS 重新计算和清除条件。日期按工作簿的 1900 或 1904 日期系统解释。下面记录样本内的实测范围。

| 输入和操作                                                                                                                                | 回归断言                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A2:A6 分别为上月最后一秒、本月首日零时、今天 15 时、本月最后一秒、下月首日零时。B 列依次为 1、2、4、8、16。普通区域和结构化表各筛「本月」 | 两者 `SUBTOTAL(9,B2:B6)` 和 `AGGREGATE(9,1,B2:B6)` 均为 14，`SUM` 为 31。清除后均为 31                                                                                    |
| 将 A 列换成 1 至 5，分别试 `>2 且 <4` 与 `>=2 且 <4`                                                                                      | 之前均误算为 14，修复后分别为 4 和 6。重开后端点不变                                                                                                                      |
| 用 12 个日期、每行不同的 2 的幂，分别创建昨天、今天、明天，前后及当前周、月、季、年和年初至今，共 16 张工作表                             | 源文件与往返副本的行号、合计及清除结果逐项相同。清除后每张合计 4,095                                                                                                      |
| 2026-12-20 零时及当天两个带时间的值，加前一天、次日和下一年。按日、整月、全年、日期显示文本、两日任选依次过滤                             | 两种日期系统均得到 14、31、31、0、46，清除后均为 63。旧版按天只算了零时，1904 工作簿还会错位                                                                              |
| A2:A6 为 46376、46376.5、空白、TBD 和 46377。B 列同第一例。排除 12 月 20 日，或把勾选值与日期条件取交集                                   | 排除整日为 16，按单个数值不等于 46376 为 30。交集分别只留零时、只留中午、不留任何值、保留两日零时，合计 1、2、0、17。两轮导出在 WPS 打开和重新应用时一致，末轮均清除到 31 |
| 另在中午后 0.18 秒和 0.9 秒各加一行，选中午及次日零时的秒组                                                                               | WPS 中午同组包括 0.18 秒，不包括 0.9 秒。副本合计 22，重新应用仍为 22，清除为 31。没有改写单元格数值                                                                      |

**第二轮原件复验。** 使用当时“本月”工作簿的同摘要副本。`thisMonth` 保存边界为 46357 和 46388。第三轮读入后前两行数据隐藏，`SUBTOTAL(9,B2:B4)` 恢复为 30。WPS 重开原件和新导出件的七格结果完全相同，清除后该合计均回到 60。Core 的 `AGGREGATE(9,0,B2:B3)` 仍为 0，WPS 为 30，这一差异单独保留。

**怎么判定。** 逐项比较 `xl/worksheets/sheet*.xml` 或 `xl/tables/table*.xml` 的范围、列偏移与条件。工作表筛选对应工作簿里隐藏的局部 `_xlnm._FilterDatabase`。表筛选留在表部件中。按文件保存的 `val` 和 `maxVal` 先还原左闭右开区间。仅在用户重新应用时按本地日期刷新，周日为周首。旧客户端再保存可能只保留固定边界。应用不把缺少有效边界的条件猜成今天。

**有损转换。** 同一列的日期条件和勾选列表不能合写为两种原生条件。导出报告 `filter-omitted`，保留当前交集，动态更新能力需要原始工作簿或 JSON。整日、月、年支持单组或两组任选。纯秒组还原为源列中的对应数值，保存时会检查同秒内未选中的值。遇到冲突时保留数值列表并提示，WPS 按显示文本重新应用可能有差异。混合普通值与日历组、三个以上日历组、缺少上下界的相对日期仍需单独验收。后续在 `5114875a` 补齐了 WPS 纯数字格式的 `dataDxfId`，见[表列验证](#表列数字格式和追加行)。混合样式仍会提示。

可执行用例包括[日期范围和多选](../../packages/xlsx-io/src/tests/native/worksheet-date-filters.test.ts)、[表内子范围](../../packages/xlsx-io/src/tests/native/table-filter-ownership.test.ts)、[相对日期](../../packages/core/src/tests/filter-date-period.test.ts)和[面板操作](../../apps/web/src/tests/modules/data-tools/components/filter-date-period.test.ts)。第二轮“本月”记录保留作历史对照。手动隐藏行与 `AGGREGATE` 选项 0 的独立差异仍需核验。

### 可见行与柱形图

同一数据源比较普通筛选、手动隐藏、包含隐藏数据和结构化表。四份 WPS 文件各有四张图。用 WPS 重开后检查图表数量、可见系列值、点数和清除结果。WPS 的图表 PNG 导出未成功，未做像素一致性判定。

- 数值 10 和 999 隐藏后一个时，可见系列只有 10，显示隐藏数据的图保留两点。把 999 放在 10 与 20 中间，清除前显示 10、20，清除后恢复 10、999、20。
- 筛到零行时图表保留，WPS 没有可读取的可见系列。只剩空值行时保留一个类别。两种情况清除后都恢复三点。末项为普通文本时，WPS 的缓存值为 0。Sheetcraft 保留源文本并提示缓存规范化。
- 仅对已核对的同表、有标题、矩形数据源的纵向柱形图接受压缩缓存。逐点核对类别及源行数值。未验证的布局或错配缓存继续报告。参见[导入样本](../../packages/xlsx-io/src/tests/charts/native-visible-column-cache.test.ts)、[图表数据](../../packages/core/src/tests/charts/chart-data.test.ts)和[打印捕获](../../apps/web/src/tests/modules/page-layout/page-print-chart-capture.test.ts)。

### 订单与回款联动

2026 年 12 月用 WPS 创建三张工作表。订单为普通筛选，回款是结构化表，两张表各有五条记录和一张柱形图，三列分别为客户、金额和入账日期。各自的 C 列按“本月”筛选。汇总表分别相加两张表的 `SUBTOTAL(9,B2:B6)` 和 `SUM(B2:B6)`。原始结果为 270 和 450。复测须固定当月或相应调整样本日期。

1. 在 Chrome 打开副本，F2 将订单 B4 从 30 改为 35，本月订单从 90 变为 95。再将订单 C4 从 12 月 20 日改为 2027 年 1 月 2 日 09:30。本月订单变为 60，撤销恢复 95，重做回到 60。
2. 将回款 C4 改为同一天的 14:15，本月回款变为 120。两张图的“西城”标签消失。检查汇总为 180 和 455，保存并刷新后相同。
3. 导出后用 WPS 只读重开。重新应用条件后两张图的可见值分别为 20、40 和 40、80，汇总仍为 180 和 455。清除两表条件后两张图均恢复五个点，两个合计都为 455。原件字节不变。图表主题色等样式仍有兼容性提示。

### 表列数字格式和追加行

WPS 12.1.0.30321 新建 `AmountTable`，范围 A1:D4。第一份文件的 B、C、D 列依次为日期、带时分秒的日期和两位百分比。第二份只把第 4 行改成两位小数、时分和四位小数。两份的表列 `dataDxfId` 都指向 `xl/styles.xml` 中相同的三种默认数字格式，单元格的例外单独记录。

- **文件。** 旧版省略三处列属性。现在保留格式代码，并在写入时按输出工作簿分配样式编号。两种自定义格式的原编号 176、177 在本次导出中对应 164、165，百分比保留内置编号 10。重复的代码可复用。无效引用、混有字体填充或边框的差异样式、无法识别的格式仍提示 `feature-omitted` 并指向具体列。已有单元格不会被列格式重写。
- **改动范围。** 将 11 份样本分别用 `abc0de6c` 和 `5114875a` 导出，对照解压后的 195 个文件。10 份样本的全部文件逐字节相同。剩下的日期样本仅 `xl/styles.xml`、`xl/tables/table1.xml` 有变化。WPS 重开该样本，四种条件的结果仍为 14、14、4、6，清除后均为 31。
- **操作。** 在 WPS 调用 `ListRows.Add()` 时，末行例外也会带到新增行。用 `Resize` 把范围扩大到 A1:D5 时，三个原本空白的格子仍是常规格式。原件与 Sheetcraft 往返副本分别验证了这两条路径。
- **网页。** 旧版从 D4 按 Tab 后，B5:D5 都是常规格式。修复后选中 A5，表和筛选范围一起扩到 A1:D5。撤销退到 A1:D4，重做和刷新后恢复到 A1:D5。分别导出四个阶段及填值后的文件，共十份。WPS 重开后首份填值显示 `2026-12-05`、`2026-12-05 12:00:00`、`50.00%`，末行有例外的文件显示 `46361.00`、`12:00`、`0.5000`。两组数据均为数值。

见[列格式读写](../../packages/xlsx-io/src/tests/native/table-column-number-format.test.ts)、[快照和命令](../../packages/core/src/tests/tables/column-number-format.test.ts)与[追加行](../../packages/core/src/tests/tables/append-data-row.test.ts)。旧客户端保存时可能省略新增的可选列格式。Microsoft Excel 与 WPS 桌面键盘操作还需分别复核。

## S02 和 S03 数据验证及扩展

- 在 WPS 创建两个工作表，将 B2:B3 的列表验证来源设为 `='Choice & List'!$A$1:$A$2`，另在 A2:A3 放置普通枚举列表。WPS 保存为普通 dataValidations。Sheetcraft 导出将直接跨表规则写入 x14，WPS 重开后在 B2/B3 保留来源、下拉、忽略空白和输入及错误提示。B2 的验证接受 Alpha 并拒绝 Unexpected，B4 没有规则。WPS 回存后又使用普通节点。
- [验证回归](../../packages/xlsx-io/src/tests/data-tools-metadata/validation-containers.test.ts)从现有工作簿生成无规则、普通、x14 和混合样本。测试覆盖命名空间、多个目标区间、等效规则去重、冲突告警和未知字段。
- [扩展回归](../../packages/xlsx-io/src/tests/native/worksheet-extensions.test.ts)在 Data 工作表添加未知扩展，设置工作表关系指向自定义部件，再加入内容类型声明。对比前后 ZIP 条目、关系和声明，核对告警中的工作表、扩展成员及部件路径。已支持的兄弟成员仍可读取。
- [Web 导出回归](../../apps/web/src/tests/modules/workbook-xlsx/useWorkbookXlsxActions.test.ts)覆盖导出前确认、取消和独立副本下载。确认 XLSX 导入时，扩展丢失告警随本地记录及历史保存。另有专门回归覆盖自动保存、刷新、恢复历史、同 ID 替换、配额失败和损坏元数据。来源告警由本地记录独立管理，普通 JSON 仍按现有格式导入。[本地来源回归](../../apps/web/src/tests/modules/workbook-xlsx/useWorkbookXlsxActions/xlsx-origin.test.ts)
- 隔离 Chrome 导入含合成工作表扩展的 XLSX 后刷新。IndexedDB 保留 V116 快照和独立告警字段，重新导出时仍显示扩展位置，确认后发起 `workbook-copy.xlsx` 下载。用于生成导入文件的磁盘样本 SHA-256 保持一致。

### 补充的合成样本

- [验证规则导出检查](../../packages/xlsx-io/src/tests/data-tools-metadata/validation-export-loss.test.ts)覆盖跨表和普通列表的相同区域及部分交叠、不同来源的同范围跨表规则、等效规则和含逗号的枚举。输出可能丢项、改变优先级或拆分枚举时，按工作表报告风险。告警能让用户取消导出，不能消除目标格式自身的差异。
- 保持扩展命名空间不变，将 `3Triangles` 条件格式的前缀改成 `x14ac` 后可以读回。不能解析的其他前缀需报告来源。见[条件格式回归](../../packages/xlsx-io/src/tests/conditional-formatting-x14.test.ts)与[扩展回归](../../packages/xlsx-io/src/tests/native/worksheet-extensions.test.ts)。下文另列 WPS 的重叠样本和手工列表对照。扩展前缀及含逗号的单个候选项仍为合成验证。

### 第二轮 P0 · 修改提示、相对来源和区间

2026-12-20 UTC，WPS 表格 12.1.0.29690 创建最小 XLSX，隔离 Chrome 159 通过文件选择框导入。在数据验证中只改输入提示，保存并刷新，再导出副本。下表通过 WPS 只读打开副本，逐项写入候选值并读取 `Validation.Value`，不保存测试改动。旧版入口为 `index-NCPww2Fa.js`，新版 `0fa39fea` 为 `index-kfKbKMab.js`。

| 原始设置                                         | 旧版副本                            | 新版副本                                              |
| ------------------------------------------------ | ----------------------------------- | ----------------------------------------------------- |
| B2:B3 引用 `='Choice & List'!$A$1:$A$2`，只改 B2 | B2 把地址当成文字，拒绝 Alpha、Beta | 两格均接受 Alpha、Beta，拒绝 Wrong。仅 B2 提示变化    |
| D2:D3 引用 `=$Z$1:$Z$2`，只改 D3                 | D3 拒绝 Local、Two                  | 两格均接受 Local、Two，拒绝 Three                     |
| H2:H4 来源为 `=Z1:Z2`，只改 H3                   | H3 是文字，H4 错回 Z1:Z2            | 三格分别使用 Z1:Z2、Z2:Z3、Z3:Z4。H4 接受 Three 和 10 |
| G2 第一个手工候选为两端带空格的 Space            | 两端空格消失                        | WPS 重开后的来源与原件一致                            |
| J2:J3 为整数 1 至 `=$Z$4`，Z4 为 10              | 无法确认提示编辑                    | 接受 1、5，拒绝 11                                    |

WPS 源文件的 `formula1` 没有前导等号。Web 曾把未经转换的内容识别为手工列表。另制跨表相对、混合和绝对引用的样本，以 WPS 每行读回的来源为依据。见[候选值](../../packages/core/src/tests/data-validation/list-values.test.ts)、[单格和整组替换](../../apps/web/src/tests/modules/data-tools/useDropdownListController/operations.test.ts)、[规则编辑](../../apps/web/src/tests/modules/data-tools/useDataToolsController/controller.test.ts)。

另在样本副本中进行两项 XML 对照。只移除 J2:J3 的 `operator="between"`，WPS 仍拒绝 11，旧导入放行。`b9f039af` 修复后，真实编解码器和 WPS 重开均接受 1、5，拒绝 11。见[默认区间回归](../../packages/xlsx-io/src/tests/data-tools-metadata/validation-alerts.test.ts)。在 B2 的 x14 和 H2:H3 的普通规则前加入重叠普通列表，WPS 原副本、Sheetcraft 读入和 WPS 重开重导出副本在这些格都选中先写入的普通列表。导入提示 `Targets.dataValidations`。只验证该顺序，不推断其他应用或排列的优先级。

## A05 宏启用工作簿

在 WPS 用文件格式 52 保存无 VBA 项目的 XLSM。只读打开 ZIP 可见宏启用工作簿内容类型，原件摘要与字节一致。普通导入入口给出宏内容阻断。合成样本加入不可执行的二进制替身，独立核对工作簿到 VBA 项目、项目到签名部件的关系和字节。仅改工作表的实验副本保持这些条目一致。该结果覆盖包结构，真实 VBA 运行与签名有效性尚待实测。XLSX 写入入口拒绝 XLSM 输出文件名。[包与输出防护回归](../../packages/xlsx-io/src/tests/native/xlsm-macro-associations.test.ts)

在文件菜单选择“检查 XLSM”，然后选择原件。对话框在独立 Worker 中检查工作表名称和可见性、VBA 项目和签名部件关联以及 Excel 4.0 宏工作表数量。“下载原件”直接下载选中的文件，检查失败时也可下载。检查期间宏保持禁用。此入口只读，无法编辑或另存为启用宏的工作簿。加密包与超过 25 MiB 的文件无法通过 Web 检查。

使用 WPS 原生样本复测。“只读检查”报告 `ReadOnlyCheck` 可见且未声明 VBA，常规 XLSX 导入仍返回宏内容阻断。合成回归故意损坏工作表、VBA 项目和签名部件的压缩数据，元数据检查仍返回关联状态。另有 ZIP 路径、元数据大小和 XML 实体验证。签名状态报告部件关联，真实性和有效性未验证。[包检查回归](../../packages/xlsx-io/src/tests/native/xlsm-macro-associations.test.ts) · [Web 菜单与下载回归](../../apps/web/src/tests/modules/workbook-xlsx/components/xlsm-inspection-dialog.test.ts)

在隔离的 Chrome 159.0.8154.108 中，通过本地 Web 文件菜单选择 WPS 原生样本，确认对话框显示工作表及 VBA 状态。下载后逐字节比对 9,524 字节的原件与副本，两者一致。该样本无真实 VBA 项目，签名部件状态另以合成关系回归验证。

普通 XLSX 的共享字符串和行内文本可以包含 `VBAProject`、`macroEnabled` 等术语。ZIP 预检检查实际的部件路径、内容类型、关系和对象声明。测试覆盖宏及嵌入对象拒绝、实体编码的关系和内容类型、损坏的声明以及正常外部超链接。[ZIP 预检回归](../../packages/xlsx-io/src/tests/zip-preflight.test.ts)

## F01 公式

分别在 WPS 创建 1900 和 1904 日期系统工作簿。A1 和 A3 输入 4 与 2，B1 留空，B2 输入 =""，D 列放置下表的公式，F1 输入 =SEQUENCE(3)。打开 Sheetcraft 的重导出副本，再核对源公式和显示结果。动态数组的源保留 _xlfn 标记，F2 与 F3 由 F1 投影。

| 公式                         | WPS 原生和 Sheetcraft 复核结果                                   |
| ---------------------------- | ---------------------------------------------------------------- |
| =SUM(A1:A3)                  | 6                                                                |
| =COUNTBLANK(B1:B2)           | 2                                                                |
| =ISBLANK(B1) 与 =ISBLANK(B2) | TRUE 与 FALSE                                                    |
| =DATE(1904,1,2)              | 1900 系统为 1463，1904 系统为 1                                  |
| =MATCH(2,A1:A3,0)            | 3                                                                |
| =IF(FALSE,1/0,42)            | 42                                                               |
| =FAKELABF01(1)               | 源保留，WPS 重开显示 #NAME?，Sheetcraft 提示 D8 的函数和缺失缓存 |
| =SEQUENCE(3)                 | 1、2、3                                                          |

[公式回归](../../packages/xlsx-io/src/tests/native/formula-compatibility.test.ts)及[公开接口探针](../../tools/compatibility-lab/tests/synthetic-xlsx.test.ts)检查源、结果和位置告警。外部引用以合成公式文本验证，保留源并省略计算缓存。带外部关联的包仍走原有阻断。外部工作簿的实时计算与目标程序重连不在本次验证范围。

### 第二轮 P0 · 清除外部筛选与重算

下表记载第二轮版本的行为。当时的“本月”降级已在[第三轮日期筛选与重算](#第三轮日期筛选与重算)中复测和修正，缺少有效边界的文件仍会提示。

2026-12-20 UTC 用 WPS 12.1.0.29690 新建四份样本。保留原件，分别用 `dc6b42d6` 和 `5e83077e` 读入、导出、再次导入。再用 Core 命令清除条件，另存一份。WPS 只读打开各版副本，重算并检查行号和合计。普通区域在工作表上执行“显示全部”，结构化表在对应表的 AutoFilter 上执行。

工作表 Sales 的 A1、B1 是 Rank、Revenue。A2:A4 依次为 1、2、公式 `=100`，B2:B4 为 10、20、30。A1:B4 按 A 列保留前一名。原件的第 2、3 行有 `hidden="1"`，普通区域写入 `sheetPr@filterMode="1"`。结构化表的条件写在 `xl/tables/table1.xml`，工作表无该标记。两种条件都是 `top10 val="1" filterVal="100"`。

| 样本                                           | 旧副本的问题                                  | 修复后在 WPS 打开副本的结果                                                  |
| ---------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------------- |
| 普通区域前一名                                 | 清除后第 2、3 行仍隐藏                        | 筛选时仅显示第 4 行数据。清除后 3 行全部显示                                 |
| 结构化表前一名                                 | 清除表内条件后第 2、3 行仍隐藏                | 只保留表内筛选，清除后 3 行全部显示                                          |
| 前两名，另手动隐藏第 3、6 行                   | 清除后第 2、3、6 行仍隐藏                     | Sheetcraft 清除后只隐藏第 3、6 行。WPS 对原件执行“显示全部”只保留第 6 行隐藏 |
| A2:A4 分别为三个月前、三个月后和当天，选“本月” | 不支持的 `thisMonth` 被写成空列表，3 行全隐藏 | 第 4 行仍显示，另两行保留为静态隐藏。提示筛选丢失，后续月份不会自动更新      |

**公式边界。** 普通区域和表格保留前一名时，`SUBTOTAL(9,B2:B3)` 为 0，`SUBTOTAL(9,B2:B4)` 为 30，`SUM(B2:B3)` 为 30。WPS 重开与 Core 冷读、先读 A4 后再算均一致。清除后分别为 30、60、30。`AGGREGATE(9,1,B2:B3)` 在筛选和清除后也分别为 0 和 30。把选项改为 0 时，WPS 筛选后为 30，Core 为 0。覆盖 B2:B4 时两边分别为 60 和 30。暂保留原有计算规则，等待桌面 Excel 同文件对照。微软区分隐藏行选项的说明见 [AGGREGATE 函数](https://support.microsoft.com/en-us/excel/functions/aggregate-function)和 [SUBTOTAL 函数](https://support.microsoft.com/en-us/excel/functions/subtotal-function)。

有手动隐藏或条件降级时，还要单独核对合计。前两名另藏第 3 行的样本在 WPS 中 `SUBTOTAL(9,B2:B3)` 为 0，Core 为 20。“本月”降级为静态隐藏后，WPS 对 B2:B4 的同类合计从 30 变为 60。行号相同不能保证公式结果相同。

**实现和回退。** `5e3cf9d3` 区分不支持的条件和真正空选。后者仍保留 `<filters></filters>`。见[条件解析回归](../../packages/xlsx-io/src/tests/data-tools-metadata.test.ts)和[表内条件回归](../../packages/xlsx-io/src/tests/native/table-filter-ownership.test.ts)。`5e83077e` 优先读取明确的隐藏来源。仅在缺少来源时，才用[现有筛选算法](../../packages/xlsx-io/src/native/filter-visibility.ts)核对保存时的标量和公式缓存。不会为推断执行公式，也不会将缓存作为当前计算结果。合并筛选、颜色条件、来源不明的空选、缺缓存、存在反例或单表筛选列累计检查量超过 100 万格时，保留原隐藏行。不把稀疏区间展开为整张表。手动隐藏和筛选恰好重合的外部行无法可靠分离，导入提示需复核。见[外部筛选回归](../../packages/xlsx-io/src/tests/native/external-filter-visibility.test.ts)。

**从界面导出再回到 WPS。** 只验证 Core 清除命令时遗漏了“数据 → 全部显示”。在 `5e83077e` 的生产页面打开结构化表，焦点在 B4，点击后首条数据仍为 B4。另一个入口在表没有筛选时还可能移除表外的普通筛选。`d5f325e9` 让数据工具、首页与网格按活动单元格定位表，表头和汇总行也在表内。表内无条件时不动表外筛选。清除表内条件保留按钮和所属范围，普通区域的“全部显示”也保留按钮。目标表已不存在时，`2000a9f3` 会拒绝带旧表标识的命令。

在 Chrome 159 中分别用生产构建 `d5f325e9`、`0f5d9284`、`f82c4f61` 和 `85ad6a82` 重新导入以上四个原件，首条可见数据均为 B4 的 30。前三份点击“数据 → 全部显示”并等保存，刷新页面，第四份直接刷新。通过文件菜单导出，核对原件字节未变，再检查导出的 XML 并用 WPS 打开和重算。

| 样本                   | 清除后在页面看到的前两条数据 | 刷新后首条 | WPS 重开后隐藏的行 |
| ---------------------- | ---------------------------- | ---------- | ------------------ |
| 普通前一名、表内前一名 | B2 为 10，B3 为 20           | B2         | 无                 |
| 前两名加手动隐藏       | B2 为 10，B4 为 30           | B2         | 3 和 6             |
| “本月”降级             | 未执行清除                   | B4         | 2 和 3             |

四份输出的 `autoFilter` 都保留 A1:B4，没有残留 `filterColumn`。结构化表的筛选只出现在表部件中。按部件名对照后两次导出的四份文件，解压后的 7、7、9、7 个部件共 30 个，逐一比对字节均一致。普通前一名和表内前一名的三个小计或总和在 WPS 重算后均为 30、60、30。手动隐藏与“本月”的公式差异仍按上文处理。验证还覆盖[表内按钮、权限与撤销](../../apps/web/src/tests/modules/data-tools/useDataToolsController/clear-table-filter.test.ts)、[表外筛选隔离](../../apps/web/src/tests/app/SpreadsheetWorkspace/data-tools.test.ts)和[失效表标识](../../packages/core/src/tests/commands/filter.test.ts)。

### 第二轮 P0 · 模拟运算表和固定范围数组

WPS 用 A1 为行输入，C2 为 `=A1*10`，D1:E1 为 3、5，在 C1:E2 建立原生模拟运算表。原件 D2:E2 为 30、50，把 C2 改为 `=A1*20` 后变为 60、100。旧版重导出已成为静态数值，导入报告没有定位这项损失。

同一原件的 H1:H2 为传统固定数组 `=D1:E1*2`，WPS 显示 6、6，I1 空。旧版副本把公式按动态溢出处理，H2 空、I1 为 10。新读取器在没有单元格元数据标记、存在有效范围且能从直接的本表区域或区域与数值运算确认尺寸不符时，保留文件中已有的值。未按此规则推断任意公式形状。

用 `0fa39fea` 在 Chrome 导入，报告分别定位 `WhatIf!D2.formula.dataTable` 和 `WhatIf!H1.formula.legacyArray`。保存刷新后导出仍提示两项定义丢失，取消时没有下载，重新确认后下载 `workbook-copy.xlsx`。WPS 重开 D2:E2 为 30、50，修改输入后仍为原值。H1:H2 为 6、6，I1 为空。原件摘要保持不变。带元数据的 WPS `SEQUENCE(3)` 控制样本在编解码器中仍保留公式和三个结果。

[公式损失回归](../../packages/xlsx-io/src/tests/native/formula-compatibility.test.ts) · [本地来源记录](../../apps/web/src/tests/modules/workbook-xlsx/useWorkbookXlsxActions/xlsx-origin.test.ts)。产生和复验样本的临时文件位于本机 `test-results/p0-native-20261220`，未提交。桌面 Microsoft Excel 的表现待独立复核。

## F03 数据透视表、图表及图片

[WPS 图片样本](../../packages/xlsx-io/src/tests/images/fixtures/b2-wps-desktop-untouched.xlsx)另做[多页导入与重启验证](local-documents.md)。XLSX 及其含图片 JSON 在版本冲突后都留下一条可检查的图片记录，重试重开后 12 个对象仍引用同一份原始图片。该验证核对存储引用、字节和冲突提示，未比较两款桌面应用中的绘制结果。

- 在 WPS 创建 Region、Period、Amount、Cost 四列和四条记录。以 Region 分行、Period 分列，加入 Amount、Cost 与计算字段 Net = Amount-Cost。在 North/Jan 将 Amount 从 10 改为 15，刷新后 Amount/Net 由 10/7 变为 15/12。Sheetcraft 导出副本在 WPS 重开后能执行相同刷新。[计算字段及切片器回归](../../packages/xlsx-io/src/tests/pivot-tables/calculated-pivots.test.ts)
- WPS 可为上述透视表创建切片器。含原生切片器的样本触发绘图部件预检阻断。Sheetcraft 的合成切片器可以筛选透视表，导出保留验证过的已应用选择与计算字段，切片器控件省略并列出所属工作表和对象 ID。
- 在隔离 WPS 实例中用三行月份数据创建柱线组合图，为次轴折线启用平滑。原文件同时将系列和折线组的 `<c:smooth>` 设为 `1`。WPS 打开差异样本时，系列标记覆盖组默认值，缺省时继承组设置。读取故障出在原先把组级平滑视为整图不支持。
- Sheetcraft 读取后按系列保留有效平滑状态，写出时组默认值为 `0`，平滑系列为 `1`。WPS 只读重开导出副本时仍有一张图，柱和线的类型为 51 和 4，折线在次轴，数值为 4、9、5，`Smooth` 为真。原生样本仍有布局近似和外观告警。合成回归核对无效平滑标记的图表和系列位置，Web 回归验证 SVG 和打印 Canvas 均绘制曲线。[XLSX 图表往返回归](../../packages/xlsx-io/src/tests/charts/native-chart-formatting-combo-roundtrip.test.ts) · [Web 曲线回归](../../apps/web/src/tests/modules/charts/chart-combo-render-native.test.ts) · [打印回归](../../apps/web/src/tests/modules/charts/chart-print-presentation.test.ts)
- 显式改色的系列不消耗首个自动色，转为显式数据源后的自动色按[核心回归](../../packages/core/src/tests/charts/chart-range-series.test.ts)验证。
- 在 WPS 插入 20 × 12 像素的合成 PNG，命名为 Synthetic picture，放置于 (24, 30) 点，大小 60 × 36 点。图片字节经 Sheetcraft 导出后相同，重开时 WPS 显示默认对象名、(24, 28.8) 点和 60.2 × 35.1 点。导入告警定位对象名称和近似锚点。此样本覆盖单张嵌入图片，未实测组合图片、复杂裁剪或现代对象格式。[图片回归](../../packages/xlsx-io/src/tests/native-cell-images/)
