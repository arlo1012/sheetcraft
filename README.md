# Sheetcraft

Sheetcraft 是基于 Vue 3、TypeScript 和 TDesign 的电子表格编辑器。工作簿、公式计算、表格布局与 XLSX 读写由独立工作区包提供，Web 应用负责交互和浏览器存储。

[产品功能](docs/product/README.md) · [文档导航](docs/README.md) · [开发指南](docs/development/README.md) · [验证与验收](docs/testing/README.md)

## 本地启动

在仓库根目录使用 Bun 1.3.11 和符合 [package.json](package.json) 要求的 Node.js。

```sh
bun install --frozen-lockfile
bun run dev
```

开发命令会先构建运行时包，再启动 TypeScript 监听和 Vite。安装依赖后，可运行 `node scripts/regression/local-ci.mjs` 做本地回归。

## License

Sheetcraft's original code is dual-licensed under **AGPL-3.0-only** or a
**separate commercial license**. See [LICENSE](LICENSE).

- **AGPLv3:** use, modify, and distribute the code under the
  [GNU Affero General Public License, version 3](LICENSE-AGPL-3.0.txt), including
  applicable source-code obligations when distributing covered works or offering
  modified versions for remote network interaction. Commercial use, including
  paid SaaS, is allowed when the AGPL's requirements are met.
- **Commercial license:** if you need proprietary distribution or hosted use
  that cannot comply with the AGPL, contact [arlo1012](https://github.com/arlo1012)
  to discuss a separate written agreement. See
  [commercial licensing information](LICENSE-COMMERCIAL.txt).

Previously granted MIT permissions for earlier releases remain valid.

Third-party dependencies, fonts, data, and test fixtures retain their own
licenses and notices. The root dual-license offer does not relicense those materials.
Existing notices include:

- [Apache POI shape presets](packages/core/resources/shape-presets/README.md),
  with their Apache License and notices.
- [Ecma text-warp definitions](packages/core/resources/text-warps/ECMA-NOTICES.txt).
  Keep these notices with binary distributions of the generated text-warp data.
- [Noto fonts](apps/web/src/shared/cell-text/fonts/NOTICE.txt), with their
  individual SIL Open Font License files.
- [Unicode symbol metadata](apps/web/src/modules/insert-tools/symbols/assets/Unicode-LICENSE-v3.txt).
- [XLSX helpers](apps/web/public/third-party/xlsx/NOTICE.txt) and
  [number formatting](apps/web/public/third-party/number-format/NOTICE.txt).
- [msoffcrypto test fixtures](packages/xlsx-io/src/tests/fixtures/LICENSE.msoffcrypto.txt).
  Other external fixtures retain their recorded provenance and applicable terms.
