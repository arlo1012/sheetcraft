# 选区数值脚本

数值脚本按选区传入的顺序为每个数值产生一个结果。第一个参数接收当前值，可选的第二个参数接收从 0 开始的位置。参数名采用 JavaScript 标识符规则，支持直接书写中文等 Unicode 标识符，两个参数名须不同，并避开保留字。

```js
selection.map((value, index) => Math.trunc(value) + index);
```

TypeScript 使用相同的数值表达式。每个参数和返回值都须显式标注 `number`。

```ts
selection.map((value: number): number => Math.round(value));
```

- 可用十进制或科学计数法数值、括号、一元 `+` 和 `-`、算术 `+`、`-`、`*`、`/` 和 `%`。
- `Math.trunc`、`Math.round`、`Math.floor`、`Math.ceil`、`Math.abs` 各接受一个数值表达式。舍入沿用 JavaScript 的负数和负零语义。
- 条件表达式 `条件 ? 数值 : 数值` 支持数值条件与 `===`、`!==`、`<`、`<=`、`>`、`>=` 比较。比较结果只能作为条件。每个值只计算命中的分支。
- 整段先通过语法检查，包括未命中的分支。固定入口为 `selection.map`，可带一个末尾分号。语法只识别本地参数及上述固定 `Math` 方法，脚本没有任意调用、属性访问、其他语句或外部对象。

源码上限为 4,096 个 UTF-16 代码单元，输入最多为 100 个有限数。解析嵌套和表达式树的深度上限均为 24，表达式节点最多为 128 个，节点数乘以输入数最多为 10,000。数值字面量、所求值的运算中间值及最终结果必须有限。

Core 返回一个新的数值数组，调用方可以预览或丢弃结果。失败会抛出 `NumberScriptError`，错误类别为 `syntax`、`unsupported`、`limit`、`invalid-input` 或 `invalid-result`。`line` 和 `column` 从 1 开始，无源码位置的输入错误指向第 1 行第 1 列。
