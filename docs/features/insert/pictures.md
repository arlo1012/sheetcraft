# 图片

实现位于 apps/web/src/modules/sheet-images、image-assets 和 sheet-drawings。Core 保存资产引用与位置，Web 管理二进制及本地对象 URL。

## 插入与编辑

支持 PNG、JPEG、WebP、GIF、有界 BMP 和自包含静态 SVG，按实际字节和浏览器解码验证。文件上限 10 MiB，单边 16,384 像素，总计 33,554,432 像素。TIFF、HEIC、EMF、WMF 不支持。

单元格图片占用内容槽，保持比例适应合并单元格，随排序、插删、复制和撤销移动。输入替换图片，Delete 清除，公式读取返回 #VALUE!，文本剪贴板和值粘贴视为空。浮动图片以单元格为锚点保存像素偏移及尺寸，可拖动、等比缩放、方向键微调，锚点删除时随之删除，筛选隐藏锚点行时隐藏图片。

图片工具支持矩形与 147 种形状裁剪、旋转、翻转、颜色、透明度、效果、批注、排列、组合及还原。批注坐标归属原图；组合内操作定位实际图片叶节点。排列按对象布局框和选中参照计算，拖动结束生成一次历史。

## 保存与限制

本地快照保存引用，IndexedDB 保存图片。JSON 导出携带引用资产，缺失资产时阻止不完整导出。XLSX 支持有界浮动图片、工作表背景和单元格图片导出，导入覆盖支持的浮动图片、背景及有限 Excel/WPS 单元格图片格式，具体以交换检查为准。形状裁剪图片、图片组和带框单元格图片不能原生导出。当前不支持单元格内图文混排及外部图片 URL 加载。

## 源码入口

- [图片对象](../../../packages/core/src/picture-object.ts)
- [图片变换](../../../packages/core/src/image-transform.ts)
- [图片原生能力检查](../../../packages/xlsx-io/src/picture-capabilities.ts)
- [单元格图片读取](../../../packages/xlsx-io/src/cell-image-reader.ts)
