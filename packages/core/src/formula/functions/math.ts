import { MAX_MATRIX_CELLS } from "../evaluate.js";
import { formulaArray, isFormulaArray, scalarize } from "../runtime.js";
import { createFormulaError, isFormulaError, type FormulaValue } from "../types.js";
import type { FormulaFunctionArgument, FormulaFunctionDefinition } from "./contracts.js";
import {
  defineFunction,
  finiteNumber,
  formulaError,
  roundAwayFromZero,
  scalar,
  values,
} from "./helpers.js";

function directNumber(argument: FormulaFunctionArgument): number | ReturnType<typeof formulaError> {
  return finiteNumber(scalar(argument));
}
function aggregate(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  operation: "sum" | "product",
): FormulaValue {
  let result = operation === "sum" ? 0 : 1;
  for (let index = 0; index < context.argumentCount; index += 1) {
    const argument = context.evaluateArgument(index);
    for (const value of values(argument)) {
      if (isFormulaError(value)) return value;
      if (typeof value === "number") {
        if (!Number.isFinite(value)) return formulaError("VALUE");
        result = operation === "sum" ? result + value : result * value;
        if (!Number.isFinite(result)) return formulaError(operation === "sum" ? "VALUE" : "NUM");
      } else if (argument.kind === "scalar" && argument.source !== "reference") {
        if (typeof value === "boolean") {
          result = operation === "sum" ? result + Number(value) : result * Number(value);
        } else if (
          typeof value === "string" &&
          value.trim() !== "" &&
          Number.isFinite(Number(value))
        ) {
          result = operation === "sum" ? result + Number(value) : result * Number(value);
        }
      }
    }
  }
  return result;
}
export const MATH_FUNCTIONS = [
  defineFunction(
    {
      name: "SUM",
      category: "Math",
      minArgs: 0,
      maxArgs: null,
      arguments: [],
      lazy: false,
    },
    (context) => aggregate(context, "sum"),
  ),
  defineFunction(
    {
      name: "PRODUCT",
      category: "Math",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "number1" }, { name: "number2", optional: true }],
      lazy: false,
    },
    (context) => aggregate(context, "product"),
  ),
  defineFunction(
    {
      name: "ABS",
      category: "Math",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "number" }],
      lazy: false,
    },
    (context) => {
      const n = directNumber(context.evaluateArgument(0));
      return isFormulaError(n) ? n : Math.abs(n);
    },
  ),
  defineFunction(
    {
      name: "INT",
      category: "Math",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "number" }],
      lazy: false,
    },
    (context) => {
      const n = directNumber(context.evaluateArgument(0));
      return isFormulaError(n) ? n : Math.floor(n);
    },
  ),
  defineFunction(
    {
      name: "TRUNC",
      category: "Math",
      minArgs: 1,
      maxArgs: 2,
      arguments: [{ name: "number" }, { name: "num_digits", optional: true }],
      lazy: false,
    },
    (context) => {
      const n = directNumber(context.evaluateArgument(0));
      const d = context.argumentCount === 2 ? directNumber(context.evaluateArgument(1)) : 0;
      if (isFormulaError(n)) return n;
      if (isFormulaError(d)) return d;
      const digits = Math.trunc(d);
      if (digits < -308) return 0;
      if (digits > 308) return n;
      const factor = 10 ** digits;
      const value = Math.trunc(n * factor) / factor;
      return Number.isFinite(value) ? value : formulaError("NUM");
    },
  ),
  defineFunction(
    {
      name: "ROUND",
      category: "Math",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "number" }, { name: "num_digits" }],
      lazy: false,
    },
    (context) => {
      const n = directNumber(context.evaluateArgument(0));
      const d = directNumber(context.evaluateArgument(1));
      return isFormulaError(n) ? n : isFormulaError(d) ? d : roundAwayFromZero(n, d);
    },
  ),
  defineFunction(
    {
      name: "ROUNDUP",
      category: "Math",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "number" }, { name: "num_digits" }],
      lazy: false,
    },
    (context) => roundWith(context, "up"),
  ),
  defineFunction(
    {
      name: "ROUNDDOWN",
      category: "Math",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "number" }, { name: "num_digits" }],
      lazy: false,
    },
    (context) => roundWith(context, "down"),
  ),
  defineFunction(
    {
      name: "MOD",
      category: "Math",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "number" }, { name: "divisor" }],
      lazy: false,
    },
    (context) => {
      const n = directNumber(context.evaluateArgument(0));
      const d = directNumber(context.evaluateArgument(1));
      if (isFormulaError(n)) return n;
      if (isFormulaError(d)) return d;
      if (d === 0) return formulaError("DIV0");
      const remainder = n % d;
      if (!Number.isFinite(remainder)) return formulaError("NUM");
      return remainder === 0 || Math.sign(remainder) === Math.sign(d) ? remainder : remainder + d;
    },
  ),
  defineFunction(
    {
      name: "POWER",
      category: "Math",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "number" }, { name: "power" }],
      lazy: false,
    },
    (context) => {
      const n = directNumber(context.evaluateArgument(0));
      const p = directNumber(context.evaluateArgument(1));
      if (isFormulaError(n)) return n;
      if (isFormulaError(p)) return p;
      const value = n ** p;
      return Number.isFinite(value) ? value : formulaError("NUM");
    },
  ),
  defineFunction(
    {
      name: "SQRT",
      category: "Math",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "number" }],
      lazy: false,
    },
    (context) => {
      const n = directNumber(context.evaluateArgument(0));
      return isFormulaError(n) ? n : n < 0 ? formulaError("NUM") : Math.sqrt(n);
    },
  ),
  defineFunction(
    {
      name: "SIGN",
      category: "Math",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "number" }],
      lazy: false,
    },
    (context) => {
      const n = directNumber(context.evaluateArgument(0));
      return isFormulaError(n) ? n : Math.sign(n);
    },
  ),
  defineFunction(
    {
      name: "CEILING",
      category: "Math",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "number" }, { name: "significance" }],
      lazy: false,
    },
    (context) => multipleRound(context, "up"),
  ),
  defineFunction(
    {
      name: "FLOOR",
      category: "Math",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "number" }, { name: "significance" }],
      lazy: false,
    },
    (context) => multipleRound(context, "down"),
  ),
  defineFunction(
    {
      name: "SUMPRODUCT",
      category: "Math",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "array1" }, { name: "array2", optional: true }],
      lazy: false,
    },
    sumProduct,
  ),
  defineFunction(
    {
      name: "PI",
      category: "Math",
      minArgs: 0,
      maxArgs: 0,
      arguments: [],
      lazy: false,
    },
    () => Math.PI,
  ),
  defineFunction(
    {
      name: "RAND",
      category: "Math",
      minArgs: 0,
      maxArgs: 0,
      arguments: [],
      lazy: false,
      volatile: true,
    },
    () => Math.random(),
  ),
  defineFunction(
    {
      name: "RANDBETWEEN",
      category: "Math",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "bottom" }, { name: "top" }],
      lazy: false,
      volatile: true,
    },
    (context) => {
      const bottom = directNumber(context.evaluateArgument(0));
      const top = directNumber(context.evaluateArgument(1));
      if (isFormulaError(bottom)) return bottom;
      if (isFormulaError(top)) return top;
      if (!Number.isInteger(bottom) || !Number.isInteger(top) || bottom > top)
        return formulaError("NUM");
      return bottom + Math.floor(Math.random() * (top - bottom + 1));
    },
  ),
  defineFunction(
    {
      name: "MROUND",
      category: "Math",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "number" }, { name: "multiple" }],
      lazy: false,
    },
    (context) => {
      const n = directNumber(context.evaluateArgument(0));
      const m = directNumber(context.evaluateArgument(1));
      if (isFormulaError(n)) return n;
      if (isFormulaError(m)) return m;
      if (n * m < 0) return formulaError("NUM");
      if (m === 0) return 0;
      return (roundAwayFromZero(n / m, 0) as number) * m;
    },
  ),
  defineFunction(
    {
      name: "CEILING.MATH",
      category: "Math",
      minArgs: 1,
      maxArgs: 3,
      arguments: [
        { name: "number" },
        { name: "significance", optional: true },
        { name: "mode", optional: true },
      ],
      lazy: false,
    },
    (context) => mathCeiling(context, "ceiling"),
  ),
  defineFunction(
    {
      name: "FLOOR.MATH",
      category: "Math",
      minArgs: 1,
      maxArgs: 3,
      arguments: [
        { name: "number" },
        { name: "significance", optional: true },
        { name: "mode", optional: true },
      ],
      lazy: false,
    },
    (context) => mathCeiling(context, "floor"),
  ),
  defineFunction(
    {
      name: "ISO.CEILING",
      category: "Math",
      minArgs: 1,
      maxArgs: 2,
      arguments: [{ name: "number" }, { name: "significance", optional: true }],
      lazy: false,
    },
    (context) => mathCeiling(context, "ceiling"),
  ),
  defineFunction(
    {
      name: "QUOTIENT",
      category: "Math",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "numerator" }, { name: "denominator" }],
      lazy: false,
    },
    (context) => {
      const a = directNumber(context.evaluateArgument(0));
      const b = directNumber(context.evaluateArgument(1));
      if (isFormulaError(a)) return a;
      if (isFormulaError(b)) return b;
      return b === 0 ? formulaError("DIV0") : Math.trunc(a / b);
    },
  ),
  ...["EVEN", "ODD"].map((name) =>
    defineFunction(
      {
        name,
        category: "Math",
        minArgs: 1,
        maxArgs: 1,
        arguments: [{ name: "number" }],
        lazy: false,
      },
      (context) => parityRound(context, name === "EVEN"),
    ),
  ),
  defineFunction(
    {
      name: "SUMSQ",
      category: "Math",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "number1" }, { name: "number2", optional: true }],
      lazy: false,
    },
    (context) => numericFold(context, 0, (a, n) => a + n * n),
  ),
  defineFunction(
    {
      name: "GCD",
      category: "Math",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "number1" }, { name: "number2", optional: true }],
      lazy: false,
    },
    (context) => integerFold(context, gcd, 0, true),
  ),
  defineFunction(
    {
      name: "LCM",
      category: "Math",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "number1" }, { name: "number2", optional: true }],
      lazy: false,
    },
    (context) =>
      integerFold(context, (a, b) => (a === 0 || b === 0 ? 0 : Math.abs(a * b) / gcd(a, b)), 1),
  ),
  defineFunction(
    {
      name: "FACT",
      category: "Math",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "number" }],
      lazy: false,
    },
    (context) => {
      const n = directNumber(context.evaluateArgument(0));
      if (isFormulaError(n)) return n;
      const integer = Math.trunc(n);
      if (integer < 0) return formulaError("NUM");
      let result = 1;
      for (let i = 2; i <= integer; i += 1) {
        result *= i;
        if (!Number.isFinite(result)) return formulaError("NUM");
      }
      return result;
    },
  ),
  defineFunction(
    {
      name: "COMBIN",
      category: "Math",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "number" }, { name: "number_chosen" }],
      lazy: false,
    },
    (context) => {
      const n = directNumber(context.evaluateArgument(0));
      const k = directNumber(context.evaluateArgument(1));
      if (isFormulaError(n)) return n;
      if (isFormulaError(k)) return k;
      const integerN = Math.trunc(n);
      const integerK = Math.trunc(k);
      if (integerN < 0 || integerK < 0 || integerK > integerN) return formulaError("NUM");
      let r = 1;
      for (let i = 1; i <= Math.min(integerK, integerN - integerK); i += 1)
        r = (r * (integerN - Math.min(integerK, integerN - integerK) + i)) / i;
      return Number.isFinite(r) ? r : formulaError("NUM");
    },
  ),
  defineFunction(
    {
      name: "SUBTOTAL",
      category: "Math",
      minArgs: 2,
      maxArgs: null,
      arguments: [{ name: "function_num" }, { name: "ref1" }, { name: "ref2", optional: true }],
      lazy: false,
    },
    (context) => subtotal(context, false),
  ),
  defineFunction(
    {
      name: "AGGREGATE",
      category: "Math",
      minArgs: 3,
      maxArgs: null,
      arguments: [
        { name: "function_num" },
        { name: "options" },
        { name: "ref1" },
        { name: "ref2", optional: true },
      ],
      lazy: false,
    },
    (context) => subtotal(context, true),
  ),
  ...[
    "SIN",
    "COS",
    "TAN",
    "ASIN",
    "ACOS",
    "ATAN",
    "SINH",
    "COSH",
    "TANH",
    "ASINH",
    "ACOSH",
    "ATANH",
    "EXP",
    "LN",
    "LOG10",
    "DEGREES",
    "RADIANS",
  ].map((name) =>
    defineFunction(
      {
        name,
        category: "Math",
        minArgs: 1,
        maxArgs: 1,
        arguments: [{ name: "number" }],
        lazy: false,
      },
      (context) => unaryMath(context, name),
    ),
  ),
  defineFunction(
    {
      name: "ATAN2",
      category: "Math",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "x_num" }, { name: "y_num" }],
      lazy: false,
    },
    (context) => {
      const x = directNumber(context.evaluateArgument(0));
      const y = directNumber(context.evaluateArgument(1));
      if (isFormulaError(x)) return x;
      if (isFormulaError(y)) return y;
      return x === 0 && y === 0 ? formulaError("DIV0") : Math.atan2(y, x);
    },
  ),
  defineFunction(
    {
      name: "LOG",
      category: "Math",
      minArgs: 1,
      maxArgs: 2,
      arguments: [{ name: "number" }, { name: "base", optional: true }],
      lazy: false,
    },
    (context) => {
      const value = directNumber(context.evaluateArgument(0));
      const base = context.argumentCount === 2 ? directNumber(context.evaluateArgument(1)) : 10;
      if (isFormulaError(value)) return value;
      if (isFormulaError(base)) return base;
      if (value <= 0 || base <= 0 || base === 1) return formulaError("NUM");
      return Math.log(value) / Math.log(base);
    },
  ),
  defineFunction(
    {
      name: "SQRTPI",
      category: "Math",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "number" }],
      lazy: false,
    },
    (context) => {
      const value = directNumber(context.evaluateArgument(0));
      return isFormulaError(value)
        ? value
        : value < 0
          ? formulaError("NUM")
          : Math.sqrt(value * Math.PI);
    },
  ),
  defineFunction(
    {
      name: "MMULT",
      category: "Math",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "array1" }, { name: "array2" }],
      lazy: false,
    },
    (context) => matrixMultiply(context.evaluateArgument(0), context.evaluateArgument(1)),
  ),
  defineFunction(
    {
      name: "MINVERSE",
      category: "Math",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "array" }],
      lazy: false,
    },
    (context) => matrixInverse(context.evaluateArgument(0)),
  ),
  defineFunction(
    {
      name: "MDETERM",
      category: "Math",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "array" }],
      lazy: false,
    },
    (context) => matrixDeterminant(context.evaluateArgument(0)),
  ),
] as const satisfies readonly FormulaFunctionDefinition[];

function subtotal(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  aggregateMode: boolean,
): FormulaValue {
  const functionNumber = directNumber(context.evaluateArgument(0));
  const option = aggregateMode ? directNumber(context.evaluateArgument(1)) : 0;
  if (isFormulaError(functionNumber)) return functionNumber;
  if (isFormulaError(option)) return option;
  const code = Math.trunc(functionNumber);
  const optionCode = Math.trunc(option);
  const operation = !aggregateMode && code >= 100 ? code - 100 : code;
  if (
    !Number.isInteger(functionNumber) ||
    !Number.isInteger(option) ||
    operation < 1 ||
    operation > (aggregateMode ? 19 : 11) ||
    (aggregateMode && (optionCode < 0 || optionCode > 7))
  )
    return formulaError("VALUE");
  const start = aggregateMode ? 2 : 1;
  const ignoreHidden = aggregateMode ? [1, 3, 5, 7].includes(optionCode) : code >= 101;
  const ignoreErrors = aggregateMode && [2, 3, 6, 7].includes(optionCode);
  const numbers: number[] = [];
  let counta = 0;
  let product = 1;
  const end = aggregateMode && operation >= 14 ? start + 1 : context.argumentCount;
  for (let index = start; index < end; index += 1) {
    const argument = context.evaluateArgument(index);
    const entries = argument.entries
      ? argument.entries
      : [...values(argument)].map((value) => ({
          value,
          hidden: false,
          filtered: false,
          nestedSubtotal: false,
        }));
    for (const entry of entries) {
      if (entry.nestedSubtotal && (!aggregateMode || optionCode < 4)) continue;
      if (entry.filtered || (ignoreHidden && entry.hidden)) continue;
      const value = entry.value;
      if (isFormulaError(value)) {
        if (ignoreErrors) continue;
        return value;
      }
      if (value !== null) counta += 1;
      if (typeof value === "number") {
        numbers.push(value);
        product *= value;
      }
    }
  }
  if (operation === 1)
    return numbers.length
      ? numbers.reduce((sum, value) => sum + value, 0) / numbers.length
      : formulaError("DIV0");
  if (operation === 12) {
    if (!numbers.length) return formulaError("NUM");
    const ordered = [...numbers].sort((a, b) => a - b);
    const middle = Math.floor(ordered.length / 2);
    return ordered.length % 2 ? ordered[middle]! : (ordered[middle - 1]! + ordered[middle]!) / 2;
  }
  if (operation === 13) {
    const counts = new Map<number, number>();
    for (const value of numbers) counts.set(value, (counts.get(value) ?? 0) + 1);
    let result = 0,
      count = 1;
    for (const [value, frequency] of counts)
      if (frequency > count) {
        result = value;
        count = frequency;
      }
    return count === 1 ? formulaError("NA") : result;
  }
  if (operation >= 14) {
    if (context.argumentCount !== 4) return formulaError("VALUE");
    const parameter = directNumber(context.evaluateArgument(3));
    if (isFormulaError(parameter)) return parameter;
    const ordered = [...numbers].sort((a, b) => a - b);
    if (!ordered.length) return formulaError("NUM");
    if (operation === 14 || operation === 15) {
      const k = Math.trunc(parameter);
      if (k < 1 || k > ordered.length) return formulaError("NUM");
      return operation === 14 ? ordered[ordered.length - k]! : ordered[k - 1]!;
    }
    const k = operation === 17 || operation === 19 ? Math.trunc(parameter) / 4 : parameter;
    const exclusive = operation === 18 || operation === 19;
    if (k < 0 || k > 1 || (exclusive && (k <= 0 || k >= 1))) return formulaError("NUM");
    const position = exclusive ? k * (ordered.length + 1) - 1 : k * (ordered.length - 1);
    if (position < 0 || position > ordered.length - 1) return formulaError("NUM");
    const lower = Math.floor(position);
    return ordered[lower]! + (ordered[Math.ceil(position)]! - ordered[lower]!) * (position - lower);
  }
  if (operation === 2) return numbers.length;
  if (operation === 3) return counta;
  if (operation === 4) {
    if (!numbers.length) return 0;
    let max = numbers[0]!;
    for (let i = 1; i < numbers.length; i += 1) if (numbers[i]! > max) max = numbers[i]!;
    return max;
  }
  if (operation === 5) {
    if (!numbers.length) return 0;
    let min = numbers[0]!;
    for (let i = 1; i < numbers.length; i += 1) if (numbers[i]! < min) min = numbers[i]!;
    return min;
  }
  if (operation === 6) return product;
  if (operation === 9) return numbers.reduce((sum, value) => sum + value, 0);
  if (numbers.length < (operation === 8 || operation === 10 ? 2 : 1)) return formulaError("DIV0");
  const mean = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
  const square = numbers.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  const variance = square / (numbers.length - (operation === 8 || operation === 10 ? 1 : 0));
  return operation === 7 || operation === 8 ? Math.sqrt(variance) : variance;
}

function unaryMath(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  name: string,
): FormulaValue {
  const value = directNumber(context.evaluateArgument(0));
  if (isFormulaError(value)) return value;
  if ((name === "ASIN" || name === "ACOS") && (value < -1 || value > 1)) return formulaError("NUM");
  if (name === "ACOSH" && value < 1) return formulaError("NUM");
  if (name === "ATANH" && (value <= -1 || value >= 1)) return formulaError("NUM");
  if ((name === "LN" || name === "LOG10") && value <= 0) return formulaError("NUM");
  const operation: Record<string, (input: number) => number> = {
    SIN: Math.sin,
    COS: Math.cos,
    TAN: Math.tan,
    ASIN: Math.asin,
    ACOS: Math.acos,
    ATAN: Math.atan,
    SINH: Math.sinh,
    COSH: Math.cosh,
    TANH: Math.tanh,
    ASINH: Math.asinh,
    ACOSH: Math.acosh,
    ATANH: Math.atanh,
    EXP: Math.exp,
    LN: Math.log,
    LOG10: Math.log10,
    DEGREES: (input) => (input * 180) / Math.PI,
    RADIANS: (input) => (input * Math.PI) / 180,
  };
  const result = operation[name]!(value);
  return Number.isFinite(result) ? result : formulaError("NUM");
}

function mathCeiling(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  direction: "ceiling" | "floor",
): FormulaValue {
  const n = directNumber(context.evaluateArgument(0));
  const significance = context.argumentCount >= 2 ? directNumber(context.evaluateArgument(1)) : 1;
  const mode = context.argumentCount === 3 ? directNumber(context.evaluateArgument(2)) : 0;
  if (isFormulaError(n)) return n;
  if (isFormulaError(significance)) return significance;
  if (isFormulaError(mode)) return mode;
  const s = Math.abs(significance);
  if (s === 0) return 0;
  const away = n >= 0 ? direction === "ceiling" : direction === "floor";
  const useAway = n >= 0 || mode === 0 ? away : !away;
  const value = (useAway ? Math.ceil : Math.floor)(Math.abs(n) / s) * s * Math.sign(n);
  return Number.isFinite(value) ? value : formulaError("NUM");
}
function parityRound(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  even: boolean,
): FormulaValue {
  const n = directNumber(context.evaluateArgument(0));
  if (isFormulaError(n)) return n;
  const magnitude = Math.ceil(Math.abs(n));
  const value = (magnitude % 2 === (even ? 0 : 1) ? magnitude : magnitude + 1) * Math.sign(n);
  return Number.isFinite(value) ? value : formulaError("NUM");
}
function numericFold(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  initial: number,
  operation: (total: number, value: number) => number,
): FormulaValue {
  let result = initial;
  for (let i = 0; i < context.argumentCount; i += 1) {
    const argument = context.evaluateArgument(i);
    for (const value of values(argument)) {
      if (isFormulaError(value)) return value;
      if (typeof value === "number") {
        result = operation(result, value);
        if (!Number.isFinite(result)) return formulaError("NUM");
      }
    }
  }
  return result;
}
function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}
function integerFold(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  operation: (a: number, b: number) => number,
  initial: number,
  rejectUnsafe = false,
): FormulaValue {
  let result = initial;
  for (let i = 0; i < context.argumentCount; i += 1) {
    const argument = context.evaluateArgument(i);
    for (const value of values(argument)) {
      if (isFormulaError(value)) return value;
      if (typeof value !== "number") continue;
      if (value < 0 || (rejectUnsafe && value >= Number.MAX_SAFE_INTEGER))
        return formulaError("NUM");
      result = operation(result, Math.trunc(value));
      if (!Number.isFinite(result)) return formulaError("NUM");
    }
  }
  return result;
}
function roundWith(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  mode: "up" | "down",
): FormulaValue {
  const n = directNumber(context.evaluateArgument(0));
  const d = directNumber(context.evaluateArgument(1));
  if (isFormulaError(n)) return n;
  if (isFormulaError(d)) return d;
  const factor = 10 ** Math.trunc(d);
  if (!Number.isFinite(factor)) return formulaError("NUM");
  return (
    (mode === "up"
      ? Math.ceil(Math.abs(n) * factor) * Math.sign(n)
      : Math.floor(Math.abs(n) * factor) * Math.sign(n)) / factor
  );
}
function multipleRound(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  mode: "up" | "down",
): FormulaValue {
  const n = directNumber(context.evaluateArgument(0));
  const significance = directNumber(context.evaluateArgument(1));
  if (isFormulaError(n)) return n;
  if (isFormulaError(significance)) return significance;
  if (significance === 0) return 0;
  if (n * significance < 0) return formulaError("NUM");
  const result =
    (mode === "up"
      ? Math.ceil(Math.abs(n / significance))
      : Math.floor(Math.abs(n / significance))) *
    Math.abs(significance) *
    Math.sign(n);
  return Number.isFinite(result) ? result : formulaError("NUM");
}
function sumProduct(context: Parameters<FormulaFunctionDefinition["evaluate"]>[0]): FormulaValue {
  type MatrixReader = {
    rows: number;
    cols: number;
    usedRows: number;
    usedCols: number;
    getAt: (row: number, column: number) => FormulaValue;
  };
  const readers: MatrixReader[] = [];
  for (let index = 0; index < context.argumentCount; index += 1) {
    const argument = context.evaluateArgument(index);
    if (argument.kind === "range" && argument.bounds && argument.getValue) {
      const startRow = argument.bounds.start.row;
      const startCol = argument.bounds.start.column;
      const rows = argument.bounds.end.row - startRow + 1;
      const cols = argument.bounds.end.column - startCol + 1;
      const usedRows = argument.usedBounds
        ? Math.min(rows, Math.max(0, argument.usedBounds.end.row - startRow + 1))
        : rows;
      const usedCols = argument.usedBounds
        ? Math.min(cols, Math.max(0, argument.usedBounds.end.column - startCol + 1))
        : cols;
      const getValue = argument.getValue;
      readers.push({
        rows,
        cols,
        usedRows,
        usedCols,
        getAt: (row, column) => getValue(startRow + row, startCol + column),
      });
    } else if (argument.kind === "scalar" && isFormulaArray(argument.value)) {
      const array = argument.value;
      const rows = array.rows.length;
      const cols = array.rows[0]?.length ?? 0;
      readers.push({
        rows,
        cols,
        usedRows: rows,
        usedCols: cols,
        getAt: (row, column) => array.rows[row]?.[column] ?? null,
      });
    } else if (argument.kind === "scalar") {
      const value = scalar(argument);
      readers.push({
        rows: 1,
        cols: 1,
        usedRows: 1,
        usedCols: 1,
        getAt: () => value,
      });
    } else if (argument.kind === "areas") {
      return formulaError("VALUE");
    } else {
      const items = [...values(argument)];
      readers.push({
        rows: items.length,
        cols: 1,
        usedRows: items.length,
        usedCols: 1,
        getAt: (row) => items[row] ?? null,
      });
    }
  }
  const first = readers[0];
  if (!first) return 0;
  let scanRows = 0;
  let scanCols = 0;
  for (const reader of readers) {
    if (reader.rows !== first.rows || reader.cols !== first.cols) return formulaError("VALUE");
    if (reader.usedRows > scanRows) scanRows = reader.usedRows;
    if (reader.usedCols > scanCols) scanCols = reader.usedCols;
  }
  let total = 0;
  for (let row = 0; row < scanRows; row += 1) {
    for (let column = 0; column < scanCols; column += 1) {
      let product = 1;
      for (const reader of readers) {
        const value = reader.getAt(row, column);
        if (isFormulaError(value)) return value;
        product *= typeof value === "number" ? value : 0;
      }
      total += product;
    }
  }
  return Number.isFinite(total) ? total : formulaError("NUM");
}

function numericMatrix(argument: FormulaFunctionArgument): number[][] | FormulaValue {
  if (argument.kind === "areas") return formulaError("VALUE");
  if (argument.kind === "scalar") {
    if (isFormulaArray(argument.value)) {
      const rows = argument.value.rows.length;
      const cols = argument.value.rows[0]?.length ?? 0;
      if (rows === 0 || cols === 0) return formulaError("VALUE");
      if (rows * cols > MAX_MATRIX_CELLS) return createFormulaError("CALC");
      const out: number[][] = [];
      for (let r = 0; r < rows; r += 1) {
        const row: number[] = [];
        for (let c = 0; c < cols; c += 1) {
          const cell = argument.value.rows[r]?.[c] ?? null;
          if (isFormulaError(cell)) return cell;
          if (typeof cell !== "number" || !Number.isFinite(cell)) return formulaError("VALUE");
          row.push(cell);
        }
        out.push(row);
      }
      return out;
    }
    const cell = scalarize(argument.value);
    if (isFormulaError(cell)) return cell;
    if (typeof cell !== "number" || !Number.isFinite(cell)) return formulaError("VALUE");
    return [[cell]];
  }
  if (argument.bounds && argument.getValue) {
    const startRow = argument.bounds.start.row;
    const startCol = argument.bounds.start.column;
    const rows = argument.bounds.end.row - startRow + 1;
    const cols = argument.bounds.end.column - startCol + 1;
    if (rows * cols > MAX_MATRIX_CELLS) return createFormulaError("CALC");
    const out: number[][] = [];
    for (let r = 0; r < rows; r += 1) {
      const row: number[] = [];
      for (let c = 0; c < cols; c += 1) {
        const cell = argument.getValue(startRow + r, startCol + c);
        if (isFormulaError(cell)) return cell;
        if (typeof cell !== "number" || !Number.isFinite(cell)) return formulaError("VALUE");
        row.push(cell);
      }
      out.push(row);
    }
    return out;
  }
  const items = [...argument.values];
  if (items.length === 0) return formulaError("VALUE");
  if (items.length > MAX_MATRIX_CELLS) return createFormulaError("CALC");
  const out: number[][] = [];
  for (const item of items) {
    if (isFormulaError(item)) return item;
    if (typeof item !== "number" || !Number.isFinite(item)) return formulaError("VALUE");
    out.push([item]);
  }
  return out;
}

function matrixMultiply(
  leftArg: FormulaFunctionArgument,
  rightArg: FormulaFunctionArgument,
): ReturnType<typeof formulaArray> | FormulaValue {
  const left = numericMatrix(leftArg);
  if (!Array.isArray(left)) return left;
  const right = numericMatrix(rightArg);
  if (!Array.isArray(right)) return right;

  const leftRows = left.length;
  const leftCols = left[0]!.length;
  const rightRows = right.length;
  const rightCols = right[0]!.length;
  if (leftCols !== rightRows) return formulaError("VALUE");
  if (leftRows * rightCols > MAX_MATRIX_CELLS) return createFormulaError("CALC");

  const product: number[][] = Array.from({ length: leftRows }, (_, r) =>
    Array.from({ length: rightCols }, (_, c) => {
      let sum = 0;
      for (let k = 0; k < leftCols; k += 1) sum += left[r]![k]! * right[k]![c]!;
      return sum === 0 ? 0 : sum;
    }),
  );
  for (const row of product) {
    for (const value of row) {
      if (!Number.isFinite(value)) return formulaError("NUM");
    }
  }
  return formulaArray(product);
}

function matrixDeterminant(argument: FormulaFunctionArgument): FormulaValue {
  const source = numericMatrix(argument);
  if (!Array.isArray(source)) return source;
  const size = source.length;
  if (size !== source[0]!.length) return formulaError("VALUE");
  if (size === 1) {
    const value = source[0]![0]!;
    return Math.abs(value) < 1e-12 ? 0 : value;
  }
  const work = source.map((row) => [...row]);
  let det = 1;
  for (let col = 0; col < size; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(work[col]![col]!);
    for (let row = col + 1; row < size; row += 1) {
      const candidate = Math.abs(work[row]![col]!);
      if (candidate > maxAbs) {
        maxAbs = candidate;
        pivotRow = row;
      }
    }
    if (maxAbs === 0) return 0;
    if (pivotRow !== col) {
      const temp = work[col]!;
      work[col] = work[pivotRow]!;
      work[pivotRow] = temp;
      det = -det;
    }
    const pivot = work[col]![col]!;
    det *= pivot;
    for (let row = col + 1; row < size; row += 1) {
      const factor = work[row]![col]! / pivot;
      if (factor !== 0) {
        for (let k = col + 1; k < size; k += 1) {
          work[row]![k]! -= factor * work[col]![k]!;
        }
      }
    }
  }
  if (!Number.isFinite(det)) return formulaError("NUM");
  return Math.abs(det) < 1e-12 ? 0 : det;
}

function matrixInverse(
  argument: FormulaFunctionArgument,
): ReturnType<typeof formulaArray> | FormulaValue {
  const source = numericMatrix(argument);
  if (!Array.isArray(source)) return source;
  const size = source.length;
  if (size !== source[0]!.length) return formulaError("VALUE");

  const augmented = source.map((row, r) => [
    ...row,
    ...Array.from({ length: size }, (_, c) => (r === c ? 1 : 0)),
  ]);
  let det = 1;
  for (let col = 0; col < size; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(augmented[col]![col]!);
    for (let row = col + 1; row < size; row += 1) {
      const candidate = Math.abs(augmented[row]![col]!);
      if (candidate > maxAbs) {
        maxAbs = candidate;
        pivotRow = row;
      }
    }
    if (maxAbs === 0) return formulaError("NUM");
    if (pivotRow !== col) {
      const temp = augmented[col]!;
      augmented[col] = augmented[pivotRow]!;
      augmented[pivotRow] = temp;
      det = -det;
    }
    const pivot = augmented[col]![col]!;
    det *= pivot;
    augmented[col]![col] = 1;
    for (let j = col + 1; j < size * 2; j += 1) {
      augmented[col]![j]! /= pivot;
    }
    for (let row = 0; row < size; row += 1) {
      if (row === col) continue;
      const factor = augmented[row]![col]!;
      if (factor !== 0) {
        augmented[row]![col] = 0;
        for (let j = col + 1; j < size * 2; j += 1) {
          augmented[row]![j]! -= factor * augmented[col]![j]!;
        }
      }
    }
  }
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return formulaError("NUM");
  const inverse: number[][] = [];
  for (let r = 0; r < size; r += 1) {
    const row: number[] = [];
    for (let c = 0; c < size; c += 1) {
      const val = augmented[r]![size + c]!;
      if (!Number.isFinite(val)) return formulaError("NUM");
      row.push(val === 0 ? 0 : val);
    }
    inverse.push(row);
  }
  return formulaArray(inverse);
}
