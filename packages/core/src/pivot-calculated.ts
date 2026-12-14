import {
  createFormulaError,
  formulaErrorCodeFromToken,
  isFormulaError,
  type FormulaErrorCode,
  type FormulaValue,
} from "./formula/types.js";
import { normalizeCellNumberFormat, type CellNumberFormat } from "./style.js";

export type PivotCalculatedField = {
  name: string;
  formula: string;
  numberFormat?: CellNumberFormat;
};

export type PivotCalculatedItem = {
  field: number;
  name: string;
  formula: string;
  solveOrder?: number;
};

export type PivotFormulaBinaryOperator =
  | "+"
  | "-"
  | "*"
  | "/"
  | "^"
  | "&"
  | "="
  | "<>"
  | "<"
  | "<="
  | ">"
  | ">=";

export type PivotFormulaNode =
  | { kind: "number"; value: number }
  | { kind: "string"; value: string }
  | { kind: "boolean"; value: boolean }
  | { kind: "error"; code: FormulaErrorCode }
  | { kind: "ref"; name: string }
  | { kind: "itemRef"; field: string; item: string }
  | { kind: "unary"; operator: "+" | "-"; operand: PivotFormulaNode }
  | {
      kind: "binary";
      operator: PivotFormulaBinaryOperator;
      left: PivotFormulaNode;
      right: PivotFormulaNode;
    }
  | { kind: "call"; name: string; args: PivotFormulaNode[] };

export type PivotFormulaAggregateKind = "sum" | "average" | "count" | "min" | "max";

export type PivotFormulaEvaluationContext = {
  resolveName: (name: string) => FormulaValue | undefined;
  resolveItem?: (field: string, item: string) => FormulaValue | undefined;
  resolveAggregate?: (name: string, fn: PivotFormulaAggregateKind) => FormulaValue | undefined;
};

const MAX_FORMULA_LENGTH = 8192;
const MAX_AST_DEPTH = 64;

const WHITESPACE_STICKY = /\s+/y;
const NUMBER_STICKY = /(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iy;
const IDENTIFIER_STICKY = /[\p{L}_][\p{L}\p{N}_.]*/uy;
const ERROR_TOKEN_STICKY = /#[A-Za-z0-9_/?]+[!?]?/y;

const isBoundText = (value: unknown, max: number): value is string =>
  typeof value === "string" && !!value.trim() && value.length <= max;

class PivotFormulaParser {
  private offset = 0;
  private depth = 0;

  constructor(private readonly source: string) {}

  parse(): PivotFormulaNode {
    this.skipWhitespace();
    if (this.source[this.offset] === "=") {
      this.offset += 1;
      this.skipWhitespace();
    }
    if (this.offset >= this.source.length) throw new RangeError("Invalid pivot formula.");
    const node = this.parseComparison();
    this.skipWhitespace();
    if (this.offset < this.source.length)
      throw new RangeError("Unexpected token in pivot formula.");
    return node;
  }

  private enter(): void {
    this.depth += 1;
    if (this.depth > MAX_AST_DEPTH) throw new RangeError("Pivot formula exceeds maximum depth.");
  }

  private exit(): void {
    this.depth -= 1;
  }

  private skipWhitespace(): void {
    WHITESPACE_STICKY.lastIndex = this.offset;
    const match = WHITESPACE_STICKY.exec(this.source);
    if (match) this.offset += match[0].length;
  }

  private matchSticky(pattern: RegExp): string | undefined {
    pattern.lastIndex = this.offset;
    return pattern.exec(this.source)?.[0];
  }

  private readQuoted(quote: "'" | '"'): string {
    this.offset += 1;
    let text = "";
    while (this.offset < this.source.length) {
      const char = this.source[this.offset]!;
      if (char === quote) {
        if (this.source[this.offset + 1] === quote) {
          text += quote;
          this.offset += 2;
          continue;
        }
        this.offset += 1;
        return text;
      }
      text += char;
      this.offset += 1;
    }
    throw new RangeError("Unterminated quoted token in pivot formula.");
  }

  private readBracketed(): string {
    this.offset += 1;
    const start = this.offset;
    while (this.offset < this.source.length && this.source[this.offset] !== "]") {
      this.offset += 1;
    }
    if (this.offset >= this.source.length)
      throw new RangeError("Unterminated bracketed identifier in pivot formula.");
    const name = this.source.slice(start, this.offset).trim();
    this.offset += 1;
    if (!name) throw new RangeError("Empty identifier in pivot formula.");
    return name;
  }

  private parseComparison(): PivotFormulaNode {
    let left = this.parseConcatenation();
    while (true) {
      this.skipWhitespace();
      const two = this.source.slice(this.offset, this.offset + 2);
      let operator: PivotFormulaBinaryOperator | undefined;
      if (two === "<=" || two === ">=" || two === "<>") {
        operator = two;
        this.offset += 2;
      } else {
        const one = this.source[this.offset];
        if (one === "=" || one === "<" || one === ">") {
          operator = one;
          this.offset += 1;
        }
      }
      if (!operator) return left;
      const right = this.parseConcatenation();
      left = { kind: "binary", operator, left, right };
    }
  }

  private parseConcatenation(): PivotFormulaNode {
    let left = this.parseAdditive();
    while (true) {
      this.skipWhitespace();
      if (this.source[this.offset] !== "&") return left;
      this.offset += 1;
      left = { kind: "binary", operator: "&", left, right: this.parseAdditive() };
    }
  }

  private parseAdditive(): PivotFormulaNode {
    let left = this.parseMultiplicative();
    while (true) {
      this.skipWhitespace();
      const operator = this.source[this.offset];
      if (operator !== "+" && operator !== "-") return left;
      this.offset += 1;
      left = { kind: "binary", operator, left, right: this.parseMultiplicative() };
    }
  }

  private parseMultiplicative(): PivotFormulaNode {
    let left = this.parsePower();
    while (true) {
      this.skipWhitespace();
      const operator = this.source[this.offset];
      if (operator !== "*" && operator !== "/") return left;
      this.offset += 1;
      left = { kind: "binary", operator, left, right: this.parsePower() };
    }
  }

  private parsePower(): PivotFormulaNode {
    let left = this.parsePercent();
    while (true) {
      this.skipWhitespace();
      if (this.source[this.offset] !== "^") return left;
      this.offset += 1;
      left = { kind: "binary", operator: "^", left, right: this.parsePercent() };
    }
  }

  private parsePercent(): PivotFormulaNode {
    let node = this.parseUnary();
    while (true) {
      this.skipWhitespace();
      if (this.source[this.offset] !== "%") return node;
      this.offset += 1;
      node = {
        kind: "binary",
        operator: "*",
        left: node,
        right: { kind: "number", value: 0.01 },
      };
    }
  }

  private parseUnary(): PivotFormulaNode {
    this.skipWhitespace();
    const operator = this.source[this.offset];
    if (operator === "+" || operator === "-") {
      this.offset += 1;
      this.enter();
      try {
        return { kind: "unary", operator, operand: this.parseUnary() };
      } finally {
        this.exit();
      }
    }
    return this.parsePrimary();
  }

  private parsePrimary(): PivotFormulaNode {
    this.skipWhitespace();
    const char = this.source[this.offset];
    if (char === undefined) throw new RangeError("Unexpected end of pivot formula.");
    this.enter();
    try {
      if (char === "(") {
        this.offset += 1;
        const inner = this.parseComparison();
        this.skipWhitespace();
        if (this.source[this.offset] !== ")")
          throw new RangeError("Missing closing parenthesis in pivot formula.");
        this.offset += 1;
        return inner;
      }
      if (char === '"') {
        return { kind: "string", value: this.readQuoted('"') };
      }
      if (char === "'") {
        const name = this.readQuoted("'");
        if (!name.trim()) throw new RangeError("Empty quoted reference in pivot formula.");
        return this.maybeItemSuffix(name);
      }
      if (char === "[") {
        return { kind: "ref", name: this.readBracketed() };
      }
      if (char === "#") {
        const token = this.matchSticky(ERROR_TOKEN_STICKY);
        const code = token ? formulaErrorCodeFromToken(token) : null;
        if (!token || !code) throw new RangeError("Invalid error token in pivot formula.");
        this.offset += token.length;
        return { kind: "error", code };
      }
      const numText = this.matchSticky(NUMBER_STICKY);
      if (numText !== undefined) {
        this.offset += numText.length;
        const value = Number(numText);
        if (!Number.isFinite(value)) throw new RangeError("Numeric overflow in pivot formula.");
        return { kind: "number", value };
      }
      const ident = this.matchSticky(IDENTIFIER_STICKY);
      if (ident !== undefined) {
        this.offset += ident.length;
        this.skipWhitespace();
        if (this.source[this.offset] === "(") {
          this.offset += 1;
          const args: PivotFormulaNode[] = [];
          this.skipWhitespace();
          if (this.source[this.offset] !== ")") {
            while (true) {
              args.push(this.parseComparison());
              this.skipWhitespace();
              if (this.source[this.offset] === ",") {
                this.offset += 1;
                continue;
              }
              if (this.source[this.offset] === ")") break;
              throw new RangeError("Expected ',' or ')' in function call.");
            }
          }
          this.offset += 1;
          return { kind: "call", name: ident.toUpperCase(), args };
        }
        if (this.source[this.offset] === "[") {
          return this.maybeItemSuffix(ident);
        }
        const upper = ident.toUpperCase();
        if (upper === "TRUE") return { kind: "boolean", value: true };
        if (upper === "FALSE") return { kind: "boolean", value: false };
        return { kind: "ref", name: ident };
      }
      throw new RangeError(`Unexpected character '${char}' in pivot formula.`);
    } finally {
      this.exit();
    }
  }

  private maybeItemSuffix(name: string): PivotFormulaNode {
    const saved = this.offset;
    this.skipWhitespace();
    if (this.source[this.offset] !== "[") {
      this.offset = saved;
      return { kind: "ref", name };
    }
    this.offset += 1;
    this.skipWhitespace();
    let item: string;
    if (this.source[this.offset] === "'") {
      item = this.readQuoted("'");
      this.skipWhitespace();
      if (this.source[this.offset] !== "]")
        throw new RangeError("Missing ']' after item reference in pivot formula.");
      this.offset += 1;
    } else {
      const start = this.offset;
      while (this.offset < this.source.length && this.source[this.offset] !== "]") {
        this.offset += 1;
      }
      if (this.offset >= this.source.length)
        throw new RangeError("Missing ']' after item reference in pivot formula.");
      item = this.source.slice(start, this.offset).trim();
      this.offset += 1;
    }
    if (!item) throw new RangeError("Empty item reference in pivot formula.");
    return { kind: "itemRef", field: name, item };
  }
}

export function parsePivotFormula(formula: string): PivotFormulaNode {
  if (typeof formula !== "string" || !formula.trim() || formula.length > MAX_FORMULA_LENGTH)
    throw new RangeError("Invalid pivot formula.");
  return new PivotFormulaParser(formula).parse();
}

export function getPivotFormulaReferences(node: PivotFormulaNode): string[] {
  const names = new Set<string>();
  const visit = (current: PivotFormulaNode) => {
    switch (current.kind) {
      case "ref":
        names.add(current.name);
        return;
      case "itemRef":
        names.add(current.field);
        names.add(current.item);
        return;
      case "unary":
        visit(current.operand);
        return;
      case "binary":
        visit(current.left);
        visit(current.right);
        return;
      case "call":
        for (const arg of current.args) visit(arg);
        return;
      default:
        return;
    }
  };
  visit(node);
  return [...names];
}

function toNumber(value: FormulaValue): number | Extract<FormulaValue, { kind: string }> {
  if (isFormulaError(value)) return value;
  if (value === null) return 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : createFormulaError("NUM");
  if (typeof value === "boolean") return value ? 1 : 0;
  const trimmed = value.trim();
  if (!trimmed) return createFormulaError("VALUE");
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : createFormulaError("VALUE");
}

function toBoolean(value: FormulaValue): boolean | Extract<FormulaValue, { kind: string }> {
  if (isFormulaError(value)) return value;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (value === null) return false;
  const upper = value.trim().toUpperCase();
  if (upper === "TRUE") return true;
  if (upper === "FALSE") return false;
  return createFormulaError("VALUE");
}

function toStringValue(value: FormulaValue): string {
  if (value === null) return "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return String(value);
}

function compareScalar(left: FormulaValue, right: FormulaValue): number {
  const rank = (value: FormulaValue) =>
    typeof value === "number" ? 0 : typeof value === "string" ? 1 : 2;
  const a =
    left === null
      ? typeof right === "string"
        ? ""
        : typeof right === "boolean"
          ? false
          : 0
      : left;
  const b =
    right === null
      ? typeof left === "string"
        ? ""
        : typeof left === "boolean"
          ? false
          : 0
      : right;
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (typeof a === "number" && typeof b === "number") return a === b ? 0 : a < b ? -1 : 1;
  if (typeof a === "string" && typeof b === "string") {
    const la = a.toLowerCase();
    const lb = b.toLowerCase();
    return la === lb ? 0 : la < lb ? -1 : 1;
  }
  return a === b ? 0 : a ? 1 : -1;
}

function roundExcel(value: number, digits: number): number {
  const d = Math.trunc(digits);
  if (d >= 0) {
    const factor = Math.pow(10, Math.min(d, 15));
    if (!Number.isFinite(factor)) return value;
    const sign = value < 0 ? -1 : 1;
    const scaled = Math.abs(value) * factor;
    if (!Number.isFinite(scaled)) return value;
    const rounded = sign * (Math.floor(Number(scaled.toPrecision(14)) + 0.5) / factor);
    return Object.is(rounded, -0) ? 0 : rounded;
  }
  const factor = Math.pow(10, Math.min(-d, 308));
  if (!Number.isFinite(factor)) return 0;
  const sign = value < 0 ? -1 : 1;
  const scaled = Math.abs(value) / factor;
  const rounded = sign * Math.floor(Number(scaled.toPrecision(14)) + 0.5) * factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function evaluateNode(
  node: PivotFormulaNode,
  context: PivotFormulaEvaluationContext,
): FormulaValue {
  switch (node.kind) {
    case "number":
    case "string":
    case "boolean":
      return node.value;
    case "error":
      return createFormulaError(node.code);
    case "ref": {
      const resolved = context.resolveName(node.name);
      return resolved === undefined ? createFormulaError("NAME") : resolved;
    }
    case "itemRef": {
      const resolved =
        context.resolveItem?.(node.field, node.item) ?? context.resolveName(node.item);
      return resolved === undefined ? createFormulaError("NAME") : resolved;
    }
    case "unary": {
      const operand = toNumber(evaluateNode(node.operand, context));
      if (typeof operand !== "number") return operand;
      const result = node.operator === "-" ? -operand : operand;
      return Object.is(result, -0) ? 0 : result;
    }
    case "binary": {
      const leftVal = evaluateNode(node.left, context);
      if (isFormulaError(leftVal)) return leftVal;
      const rightVal = evaluateNode(node.right, context);
      if (isFormulaError(rightVal)) return rightVal;
      if (node.operator === "&") return toStringValue(leftVal) + toStringValue(rightVal);
      if (["=", "<>", "<", "<=", ">", ">="].includes(node.operator)) {
        const cmp = compareScalar(leftVal, rightVal);
        switch (node.operator) {
          case "=":
            return cmp === 0;
          case "<>":
            return cmp !== 0;
          case "<":
            return cmp < 0;
          case "<=":
            return cmp <= 0;
          case ">":
            return cmp > 0;
          case ">=":
            return cmp >= 0;
        }
      }
      const left = toNumber(leftVal);
      if (typeof left !== "number") return left;
      const right = toNumber(rightVal);
      if (typeof right !== "number") return right;
      let result: number;
      switch (node.operator) {
        case "+":
          result = left + right;
          break;
        case "-":
          result = left - right;
          break;
        case "*":
          result = left * right;
          break;
        case "/":
          if (right === 0) return createFormulaError("DIV0");
          result = left / right;
          break;
        case "^":
          result = Math.pow(left, right);
          break;
        default:
          return createFormulaError("VALUE");
      }
      if (!Number.isFinite(result)) return createFormulaError("NUM");
      return Object.is(result, -0) ? 0 : result;
    }
    case "call": {
      const args = node.args;
      switch (node.name) {
        case "IF": {
          if (args.length < 2 || args.length > 3) return createFormulaError("VALUE");
          const cond = toBoolean(evaluateNode(args[0]!, context));
          if (typeof cond !== "boolean") return cond;
          if (cond) return evaluateNode(args[1]!, context);
          return args.length === 3 ? evaluateNode(args[2]!, context) : false;
        }
        case "ABS": {
          if (args.length !== 1) return createFormulaError("VALUE");
          const n = toNumber(evaluateNode(args[0]!, context));
          return typeof n === "number" ? Math.abs(n) : n;
        }
        case "ROUND": {
          if (args.length < 1 || args.length > 2) return createFormulaError("VALUE");
          const n = toNumber(evaluateNode(args[0]!, context));
          if (typeof n !== "number") return n;
          const d = args.length === 2 ? toNumber(evaluateNode(args[1]!, context)) : 0;
          if (typeof d !== "number") return d;
          return roundExcel(n, d);
        }
        case "NOT": {
          if (args.length !== 1) return createFormulaError("VALUE");
          const b = toBoolean(evaluateNode(args[0]!, context));
          return typeof b === "boolean" ? !b : b;
        }
        case "AND":
        case "OR": {
          if (!args.length) return createFormulaError("VALUE");
          let hasBool = false;
          let result = node.name === "AND";
          for (const arg of args) {
            const val = evaluateNode(arg, context);
            if (isFormulaError(val)) return val;
            if (val === null) continue;
            const b = toBoolean(val);
            if (typeof b !== "boolean") return b;
            hasBool = true;
            result = node.name === "AND" ? result && b : result || b;
          }
          return hasBool ? result : createFormulaError("VALUE");
        }
        case "SUM":
        case "AVERAGE":
        case "COUNT":
        case "MIN":
        case "MAX": {
          if (!args.length) return createFormulaError("VALUE");
          const fn = node.name.toLowerCase() as PivotFormulaAggregateKind;
          if (args.length === 1 && args[0]!.kind === "ref" && context.resolveAggregate) {
            const agg = context.resolveAggregate(args[0]!.name, fn);
            if (agg !== undefined) return agg;
          }
          let sum = 0;
          let count = 0;
          let min = Infinity;
          let max = -Infinity;
          for (const arg of args) {
            const val = evaluateNode(arg, context);
            if (fn === "count") {
              if (typeof val === "number" && Number.isFinite(val)) count += 1;
              continue;
            }
            if (isFormulaError(val)) return val;
            if (val === null) continue;
            const num = toNumber(val);
            if (typeof num !== "number") return num;
            sum += num;
            count += 1;
            min = Math.min(min, num);
            max = Math.max(max, num);
          }
          if (fn === "count") return count;
          if (fn === "sum") return Number.isFinite(sum) ? sum : createFormulaError("NUM");
          if (fn === "average")
            return count === 0
              ? createFormulaError("DIV0")
              : Number.isFinite(sum / count)
                ? sum / count
                : createFormulaError("NUM");
          if (fn === "min") return count === 0 ? 0 : min;
          return count === 0 ? 0 : max;
        }
        default:
          return createFormulaError("NAME");
      }
    }
  }
}

export function evaluatePivotFormula(
  formulaOrAst: string | PivotFormulaNode,
  context: PivotFormulaEvaluationContext,
): FormulaValue {
  const ast = typeof formulaOrAst === "string" ? parsePivotFormula(formulaOrAst) : formulaOrAst;
  return evaluateNode(ast, context);
}

export function normalizePivotCalculatedFields(
  fields: PivotCalculatedField[] | undefined,
): PivotCalculatedField[] | undefined {
  if (fields === undefined) return undefined;
  if (!Array.isArray(fields) || fields.length > 64)
    throw new RangeError("Invalid pivot calculated fields.");
  const seen = new Set<string>();
  return fields.map((field) => {
    if (!field || !isBoundText(field.name, 200) || !isBoundText(field.formula, MAX_FORMULA_LENGTH))
      throw new RangeError("Invalid pivot calculated field.");
    const key = field.name.trim().toLowerCase();
    if (seen.has(key)) throw new RangeError("Duplicate pivot calculated field.");
    seen.add(key);
    parsePivotFormula(field.formula);
    return {
      name: field.name,
      formula: field.formula,
      ...(field.numberFormat !== undefined
        ? { numberFormat: normalizeCellNumberFormat(field.numberFormat) }
        : {}),
    };
  });
}

export function normalizePivotCalculatedItems(
  items: PivotCalculatedItem[] | undefined,
  isFieldValid: (field: number) => boolean,
): PivotCalculatedItem[] | undefined {
  if (items === undefined) return undefined;
  if (!Array.isArray(items) || items.length > 128)
    throw new RangeError("Invalid pivot calculated items.");
  const seen = new Set<string>();
  return items.map((item) => {
    if (
      !item ||
      !Number.isInteger(item.field) ||
      !isFieldValid(item.field) ||
      !isBoundText(item.name, 200) ||
      !isBoundText(item.formula, MAX_FORMULA_LENGTH) ||
      (item.solveOrder !== undefined &&
        (!Number.isInteger(item.solveOrder) ||
          item.solveOrder < -100000 ||
          item.solveOrder > 100000))
    )
      throw new RangeError("Invalid pivot calculated item.");
    const key = `${item.field}:${item.name.trim().toLowerCase()}`;
    if (seen.has(key)) throw new RangeError("Duplicate pivot calculated item.");
    seen.add(key);
    parsePivotFormula(item.formula);
    return {
      field: item.field,
      name: item.name,
      formula: item.formula,
      ...(item.solveOrder !== undefined ? { solveOrder: item.solveOrder } : {}),
    };
  });
}
