# XLSX 交换

`@sheetcraft/xlsx-io` 通过 `encodeXlsx` 和 `decodeXlsx` 在字节与 Core 工作簿之间转换。实现位于 `packages/xlsx-io/src/native/`，导出补全部件由 `src/export-finalizer.ts` 处理。Web 的 `apps/web/src/modules/workbook-xlsx/` 负责文件、Worker、密码、确认和文档替换。

## 能力

支持单元格、公式源、日期系统、样式、尺寸、合并、冻结、名称、筛选、验证、条件格式、表格、部分图表和透视表、批注、链接、页面设置与图片。具体对象存在各自的能力限制。导入丢弃公式缓存，导出仅为可由 Core 求值的公式写入新缓存，并请求 Excel 打开时重算。未知公式保留源文并报告。

图片导出接收 Web 准备的栅格资源。单元格图片使用原生富数据，旧版查看器可能显示错误。导入支持范围内的浮动图片、Excel 单元格图片和 WPS 图片。缺失资源会阻止导出。多颜色筛选依靠产品扩展保存选择，Excel 不会原生重新应用该谓词。

## 安全和损失

ZIP 预检限制压缩包 100 MiB、10,000 项、单项 64 MiB、总解压 256 MiB、稀疏单元格 1,000,000 个。拒绝不安全路径、DTD、非支持编码、宏和外部内容等。Office 加密容器单独识别并使用密码解密。Worker 隔离及超时仍由 Web 管理。

兼容报告区分警告和阻断。导入先验证再确认替换，取消或失败保留原文档。导出有警告时需确认。部分样式、规则及对象无法完整交换，报告说明省略或阻断。导出创建新文件。

## 列表验证与扩展

可以读取普通及支持范围内的 x14 列表验证。直接跨表的列表来源写入 x14。导入时如有不支持的工作表扩展，请查看报告中的工作表和部件位置，保留源文件。浏览器会在当前文档、版本历史和本地目录中保留扩展丢失提示，导出 XLSX 副本时可取消。JSON 备份不携带这组来源提示，导出前会提醒。导出文件不会补回已丢弃的原始扩展。

## 只读检查 XLSM

从「文件 → 检查 XLSM」选择不超过 25 MiB 的文件，查看工作表名称、宏项目和关联信息，必要时下载原件。显示签名部件仅表示找到该部件，签名有效性未经验证。该入口不会替换当前文档、执行宏或把宏代码送入脚本编辑器。普通 XLSX 导入和导出继续阻止宏内容或启用宏的输出。若需试运行受支持的过程，请另行核对源文本并使用[本地脚本中的 VBA 子集](office-macro.md)。

## 验证

[原生样本和自动化记录](../testing/xlsx-compatibility-verification.md)按应用区分跨表验证、未知扩展、受限公式、组合图和宏文件的证据。

测试位于 `packages/xlsx-io/src/tests/`，外部样本及来源记录位于其 `fixtures/external/`。透视表同源字段可使用多个聚合；Calc 曾出现重复字段聚合显示异常，详见[归档调查](../archive/native-xlsx-pivot-interop.md)。自动往返和独立解析不能替代 Excel、WPS、Calc 的实际打开及视觉验收。依赖与许可记录见 [依赖声明](../../apps/web/public/third-party/xlsx/NOTICE.txt)。

限额定义见[ZIP 预检](../../packages/xlsx-io/src/zip-preflight.ts)及[稀疏单元格限制](../../packages/xlsx-io/src/codec-shared.ts)。[导入](../../packages/xlsx-io/src/decode.ts)执行单元格计数，[导出补全](../../packages/xlsx-io/src/export-finalizer.ts)负责生成扩展部件。
