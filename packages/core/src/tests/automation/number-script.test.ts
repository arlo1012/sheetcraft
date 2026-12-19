import { expect, test, vi } from "vitest";
import { NumberScriptError, runNumberScript } from "../../automation/number-script.js";

test("maps numeric values without mutating the selection and preserves JavaScript rounding", () => {
  const input = Object.freeze([2.9, -2.9, 0.5, -0.5]);
  expect(
    runNumberScript("selection.map((value) => Math.trunc(value))", "javascript", input),
  ).toEqual([2, -2, 0, -0]);
  expect(
    runNumberScript(
      "selection.map((number: number): number => Math.round(number))",
      "typescript",
      input,
    ),
  ).toEqual([3, -3, 1, -0]);
  expect(Array.from(input)).toEqual([2.9, -2.9, 0.5, -0.5]);
});

test("supports own parameter names, zero-based index, decimal notation, arithmetic precedence and Math", () => {
  const script =
    "selection.map(($value: number, _i: number): number => Math.ceil(-$value * 2) + Math.floor(.5e1 / 2) + Math.abs(_i % 8));";
  expect(runNumberScript(script, "typescript", [2.4, -2.4, -0.4])).toEqual([-2, 8, 5]);
  expect(
    runNumberScript("selection.map((x, i) => (x + i) * 2 - -1)", "javascript", [4, -2]),
  ).toEqual([9, -1]);
  expect(
    runNumberScript("selection.map((Math, selection) => Math + selection)", "javascript", [3, 3]),
  ).toEqual([3, 4]);
  expect(
    runNumberScript("selection.map((金额, 序号) => 金额 + 序号)", "javascript", [2, 5]),
  ).toEqual([2, 6]);
});

test("preflights both sides of a conditional and only evaluates the selected numeric branch", () => {
  const script = "selection.map((x) => x === 0 ? 0 : x < 0 ? Math.abs(100 / x) : 10 / x)";
  expect(runNumberScript(script, "javascript", [0, -4, 2])).toEqual([0, 25, 5]);
  expect(runNumberScript(script, "javascript", [])).toEqual([]);
  expect(() =>
    runNumberScript("selection.map((x) => x === 0 ? 0 : fetch(x))", "javascript", []),
  ).toThrow(expect.objectContaining({ code: "unsupported" }));
});

test("reports the original line and column for syntax, unsupported syntax and nonfinite results", () => {
  expect(() =>
    runNumberScript("selection.map((x) =>\r\n  Math.trunc(x)\r\n", "javascript", [1]),
  ).toThrow(new NumberScriptError("syntax", 3, 1));
  expect(() => runNumberScript("selection.map((x)\n  => x)", "javascript", [1])).toThrow(
    expect.objectContaining({ code: "syntax", line: 2, column: 3 }),
  );
  expect(() =>
    runNumberScript("selection.map((x) =>\r  Math.random(x))", "javascript", [1]),
  ).toThrow(
    expect.objectContaining({ name: "NumberScriptError", code: "unsupported", line: 2, column: 8 }),
  );
  expect(() => runNumberScript("selection.map((x) =>\n  10 / x)", "javascript", [2, 0])).toThrow(
    expect.objectContaining({ code: "invalid-result", line: 2, column: 6 }),
  );
  expect(() => runNumberScript("selection.map((x) => x > 0)", "javascript", [1])).toThrow(
    expect.objectContaining({ code: "invalid-result" }),
  );
  expect(() => runNumberScript("selection.map((x) => (1e999) * x)", "javascript", [1])).toThrow(
    expect.objectContaining({ code: "invalid-result" }),
  );
  expect(() => runNumberScript("selection.map((x) => x * x)", "javascript", [1e200])).toThrow(
    expect.objectContaining({ code: "invalid-result" }),
  );
});

test.each([
  "selection['map']((x) => x)",
  "selection.filter((x) => x)",
  "selection.map((x) => { x })",
  "selection.map((x) => globalThis)",
  "selection.map((x) => window.alert(x))",
  "selection.map((x) => eval(x))",
  "selection.map((x) => Function(x))",
  "selection.map((x) => import(x))",
  "selection.map((x) => x.constructor(x))",
  "selection.map((x) => x())",
  "selection.map((x) => Math['trunc'](x))",
  "selection.map((x) => Math.trunc.call(x))",
  "selection.map((x) => Math.__proto__)",
  "selection.map((Math) => Math.floor(2))",
  "selection.map((x) => x = 2)",
  "selection.map((x) => x++)",
  "selection.map((x) => 2 ** x)",
  "selection.map((x) => x && x)",
  "selection.map((x) => x + /* expression */ 2)",
  "selection.map((x) => selection.map((n) => n))",
  "selection.map((x) => x); selection.map((x) => x)",
])("rejects expressions outside the grammar before evaluating the selection %s", (source) => {
  expect(() => runNumberScript(source, "javascript", [])).toThrow(NumberScriptError);
});

test("accepts only explicit number annotations in TypeScript and rejects duplicate or reserved bindings", () => {
  for (const source of [
    "selection.map((x) => x)",
    "selection.map((x: number) => x)",
    "selection.map((x: number, i): number => x + i)",
    "selection.map((x: any): number => x)",
    "selection.map((x: number): string => x)",
    "selection.map((x: number): number => x as number)",
  ])
    expect(() => runNumberScript(source, "typescript", [1])).toThrow(NumberScriptError);
  expect(() =>
    runNumberScript("selection.map((x: number): number => x)", "javascript", [1]),
  ).toThrow(expect.objectContaining({ code: "unsupported" }));
  expect(() => runNumberScript("selection.map((x, x) => x)", "javascript", [1])).toThrow(
    expect.objectContaining({ code: "syntax" }),
  );
  expect(() => runNumberScript("selection.map((for) => for)", "javascript", [1])).toThrow(
    expect.objectContaining({ code: "unsupported" }),
  );
});

function sumTerms(terms: number): string {
  if (terms === 1) return "x";
  const left = Math.floor(terms / 2);
  return `(${sumTerms(left)}+${sumTerms(terms - left)})`;
}

test("enforces source, value count, nesting, node count, and aggregate evaluation budgets", () => {
  const basic = "selection.map((x) => x)";
  expect(runNumberScript(basic.padEnd(4096), "javascript", [1])).toEqual([1]);
  expect(() => runNumberScript(basic.padEnd(4097), "javascript", [1])).toThrow(
    expect.objectContaining({ code: "limit", line: 1, column: 4097 }),
  );
  expect(runNumberScript(basic, "javascript", Array<number>(100).fill(1))).toHaveLength(100);
  expect(() => runNumberScript(basic, "javascript", Array<number>(101).fill(1))).toThrow(
    expect.objectContaining({ code: "limit" }),
  );
  for (const expr of [
    "(".repeat(25) + "x" + ")".repeat(25),
    Array<string>(30).fill("x").join("+"),
    sumTerms(65),
  ]) {
    expect(() => runNumberScript(`selection.map((x) => ${expr})`, "javascript", [1])).toThrow(
      expect.objectContaining({ code: "limit" }),
    );
  }
  const expensive = `selection.map((x) => ${sumTerms(51)})`;
  expect(runNumberScript(expensive, "javascript", [1])).toEqual([51]);
  expect(() => runNumberScript(expensive, "javascript", Array<number>(100).fill(1))).toThrow(
    expect.objectContaining({ code: "limit" }),
  );
});

test("rejects nonfinite inputs, sparse arrays, and accessors without invoking them", () => {
  const get = vi.fn(() => 1);
  const accessor: number[] = [0];
  Object.defineProperty(accessor, 0, { get });
  for (const input of [[1, Infinity], [NaN], [2, -Infinity], Array<number>(1), accessor]) {
    expect(() => runNumberScript("selection.map((x) => x)", "javascript", input)).toThrow(
      expect.objectContaining({ code: "invalid-input", line: 1, column: 1 }),
    );
  }
  expect(get).not.toHaveBeenCalled();
});

test("validates the complete source before reading values and a caller can discard successful results", () => {
  const inspect = vi.fn(Reflect.getOwnPropertyDescriptor);
  const input = new Proxy<number[]>([5], { getOwnPropertyDescriptor: inspect });
  expect(() =>
    runNumberScript("selection.map((x) => x + 1); fetch()", "javascript", input),
  ).toThrow(expect.objectContaining({ code: "unsupported" }));
  expect(inspect).not.toHaveBeenCalled();
  const selection = [5];
  const proposal = runNumberScript("selection.map((x) => x + 1)", "javascript", selection);
  expect(proposal).toEqual([6]);
  expect(proposal).not.toBe(selection);
  expect(selection).toEqual([5]);
});
