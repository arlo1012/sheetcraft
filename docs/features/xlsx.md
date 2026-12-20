# XLSX 交换

`@sheetcraft/xlsx-io` 通过 `encodeXlsx` 和 `decodeXlsx` 在字节与 Core 工作簿之间转换。实现位于 `packages/xlsx-io/src/native/`，导出补全部件由 `src/export-finalizer.ts` 处理。Web 的 `apps/web/src/modules/workbook-xlsx/` 负责文件、Worker、密码、确认和文档替换。

## 能力

支持单元格、公式源、日期系统、样式、尺寸、合并、冻结、名称、筛选、验证、条件格式、表格、部分图表和透视表、批注、链接、页面设置与图片。具体对象存在各自的能力限制。导入丢弃公式缓存，导出仅为可由 Core 求值的公式写入新缓存，并请求 Excel 打开时重算。未知公式保留源文并报告。

图片导出接收 Web 准备的栅格资源。单元格图片使用原生富数据，旧版查看器可能显示错误。导入支持范围内的浮动图片、Excel 单元格图片和 WPS 图片。缺失资源会阻止导出。多颜色筛选依靠产品扩展保存选择，Excel 不会原生重新应用该谓词。

## 安全和损失

[Web 文件入口](../../apps/web/src/modules/workbook-xlsx/useWorkbookXlsxActions.ts)只读取不超过 25 MiB 的 XLSX。底层[ZIP 预检](../../packages/xlsx-io/src/zip-preflight.ts)另设 100 MiB 的归档上限、10,000 项、单项解压 64 MiB、总解压 256 MiB。[编解码器](../../packages/xlsx-io/src/codec-shared.ts)按工作簿限制 1,000,000 个稀疏单元格。行号跨度与实际单元格数分别计算。拒绝不安全路径、DTD、不支持的编码、宏和外部内容等。Office 加密容器单独识别并使用密码解密。Worker 隔离及超时仍由 Web 管理。

兼容报告区分警告和阻断。导入先验证再确认替换，取消或失败保留原文档。导出有警告时需确认。部分样式、规则及对象无法完整交换，报告说明省略或阻断。导出创建新文件。 带图片的导入若因新版冲突或存储失败中断，可在「文件 → 本地文档」下载[图片诊断报告](persistence.md#导入图片诊断与恢复)。

## 列表验证与扩展

可以读取普通及支持范围内的 x14 列表验证。直接跨表的列表来源写入 x14。如果列表规则相互覆盖，或枚举项本身含有逗号，重新打开时可能改变生效规则或拆分候选项。请检查导出报告提示的工作表，必要时取消并把候选值改放到独立区域。导入时如有不支持的工作表扩展，请查看报告中的工作表和部件位置，保留源文件。浏览器会在当前文档、版本历史和本地目录中保留扩展丢失提示，导出 XLSX 副本时可取消。JSON 备份不携带这组来源提示，导出 JSON 后会提醒。导出文件不会补回已丢弃的原始扩展。

只编辑下拉提示时保留原有区域、名称和手工列表。相对引用以验证范围左上角为起点，选中中间一格编辑后，上下剩余区域各自保留正确来源。手工编辑来源时，开头的 `=` 表示引用或公式，普通文本用逗号分隔。

## 模拟运算表及固定数组

原生模拟运算表以及能确认目标范围与溢出尺寸不一致的部分传统数组，只保留文件中已有的结果，缺少缓存时对应单元格为空。更改输入不会重算这些结果。导入前检查工作表和单元格提示，保留原 XLSX。确认导入后，本地保存、历史恢复、重新导出副本仍保留提示。JSON 不携带这些提示。参见[WPS 与浏览器实测](../testing/xlsx-compatibility-verification.md)。

## 只读检查 XLSM

从「文件 → 检查 XLSM」选择未加密且不超过 25 MiB 的文件，查看工作表名称、宏项目和关联信息，必要时下载原件。显示签名部件仅表示找到该部件，签名有效性未经验证。该入口不会替换当前文档、执行宏或把宏代码送入脚本编辑器。普通 XLSX 导入和导出继续阻止宏内容或启用宏的输出。若需试运行受支持的过程，请另行核对源文本并使用[本地脚本中的 VBA 子集](office-macro.md)。

## 验证

[原生样本和自动化记录](../testing/xlsx-compatibility-verification.md)按应用区分跨表验证、未知扩展、受限公式、组合图和宏文件的证据。

测试位于 `packages/xlsx-io/src/tests/`，外部样本及来源记录位于其 `fixtures/external/`。透视表同源字段可使用多个聚合；Calc 曾出现重复字段聚合显示异常，详见[归档调查](../archive/native-xlsx-pivot-interop.md)。自动往返和独立解析不能替代 Excel、WPS、Calc 的实际打开及视觉验收。依赖与许可记录见 [依赖声明](../../apps/web/public/third-party/xlsx/NOTICE.txt)。

限额定义见[ZIP 预检](../../packages/xlsx-io/src/zip-preflight.ts)及[稀疏单元格限制](../../packages/xlsx-io/src/codec-shared.ts)。[导入](../../packages/xlsx-io/src/decode.ts)执行单元格计数，[导出补全](../../packages/xlsx-io/src/export-finalizer.ts)负责生成扩展部件。
