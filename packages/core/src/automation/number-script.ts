export type NumberScriptLanguage = "javascript" | "typescript";
type ErrorCode = "syntax" | "unsupported" | "limit" | "invalid-input" | "invalid-result";

export class NumberScriptError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly line: number,
    readonly column: number,
  ) {
    super(`Number script ${code} at ${line}:${column}.`);
    this.name = "NumberScriptError";
  }
}

const MAX_SOURCE_LENGTH = 4096;
const MAX_VALUES = 100;
const MAX_DEPTH = 24;
const MAX_NODES = 128;
const MAX_NODE_VISITS = 10_000;

function fail(source: string, code: ErrorCode, offset: number): never {
  const lines = source.slice(0, offset).split(/\r\n|[\n\r\u2028\u2029]/u);
  throw new NumberScriptError(code, lines.length, lines.at(-1)!.length + 1);
}

type Token = { kind: "name" | "number" | "symbol" | "end"; text: string; offset: number };

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const whitespace = /\s+/uy;
  const name = /[$_\p{ID_Start}][$_\u200c\u200d\p{ID_Continue}]*/uy;
  const number = /(?:(?:0|[1-9]\d*)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
  // Reject combined operators before testing their individual symbols.
  const forbidden = /(?:\+\+|--|\*\*|\/\/|\/\*|(?:\+|-|\*|\/|%)=)/y;
  const symbol = /(?:=>|===|!==|<=|>=|[+*/%?:(),.<>;-])/y;
  let offset = 0;
  while (offset < source.length) {
    whitespace.lastIndex = offset;
    if (whitespace.test(source)) {
      offset = whitespace.lastIndex;
      continue;
    }
    forbidden.lastIndex = offset;
    if (forbidden.test(source)) fail(source, "unsupported", offset);
    name.lastIndex = number.lastIndex = symbol.lastIndex = offset;
    const identifier = name.exec(source);
    const literal = identifier ? null : number.exec(source);
    const match = identifier ?? literal ?? symbol.exec(source);
    if (!match) fail(source, "unsupported", offset);
    tokens.push({
      kind: identifier ? "name" : literal ? "number" : "symbol",
      text: match[0],
      offset,
    });
    offset += match[0].length;
  }
  tokens.push({ kind: "end", text: "", offset });
  return tokens;
}

const RESERVED_BINDINGS = new Set(
  (
    "arguments await break case catch class const continue debugger default delete do else enum eval " +
    "export extends false finally for function Function if implements import in instanceof interface " +
    "let new null package private protected public return static super switch this throw true try " +
    "typeof var void while with yield"
  ).split(" "),
);

type BinaryOperator = {
  precedence: number;
  comparison?: true;
  result: (left: number, right: number) => number;
};

const BINARY_OPERATORS = new Map<string, BinaryOperator>([
  ["===", { precedence: 1, comparison: true, result: (a, b) => Number(a === b) }],
  ["!==", { precedence: 1, comparison: true, result: (a, b) => Number(a !== b) }],
  ["<", { precedence: 2, comparison: true, result: (a, b) => Number(a < b) }],
  ["<=", { precedence: 2, comparison: true, result: (a, b) => Number(a <= b) }],
  [">", { precedence: 2, comparison: true, result: (a, b) => Number(a > b) }],
  [">=", { precedence: 2, comparison: true, result: (a, b) => Number(a >= b) }],
  ["+", { precedence: 3, result: (a, b) => a + b }],
  ["-", { precedence: 3, result: (a, b) => a - b }],
  ["*", { precedence: 4, result: (a, b) => a * b }],
  ["/", { precedence: 4, result: (a, b) => a / b }],
  ["%", { precedence: 4, result: (a, b) => a % b }],
]);

const MATH_METHODS = new Map<string, (value: number) => number>([
  ["trunc", Math.trunc],
  ["round", Math.round],
  ["floor", Math.floor],
  ["ceil", Math.ceil],
  ["abs", Math.abs],
]);

type Node =
  | { kind: "literal"; value: number }
  | { kind: "value" | "index" }
  | { kind: "unary"; result: (value: number) => number; argument: Expression }
  | { kind: "binary"; operator: BinaryOperator; left: Expression; right: Expression }
  | { kind: "conditional"; test: Expression; yes: Expression; no: Expression };

type Expression = Node & { offset: number; depth: number };

class Parser {
  private readonly tokens: Token[];
  private cursor = 0;
  private valueName = "";
  private indexName: string | undefined;
  private nodes = 0;

  constructor(
    private readonly source: string,
    private readonly language: NumberScriptLanguage,
  ) {
    this.tokens = tokenize(source);
  }

  parse(): { expression: Expression; nodes: number } {
    this.expect("selection", "unsupported");
    this.expect(".");
    this.expect("map", "unsupported");
    this.expect("(");
    this.expect("(");
    this.valueName = this.parameter();
    if (this.take(",")) this.indexName = this.parameter(this.valueName);
    this.expect(")");
    this.numberAnnotation();
    const previous = this.tokens[this.cursor - 1]!;
    const arrow = this.expect("=>");
    if (
      /[\n\r\u2028\u2029]/u.test(
        this.source.slice(previous.offset + previous.text.length, arrow.offset),
      )
    ) {
      this.fail("syntax", arrow.offset);
    }
    const expression = this.expression(1, 1);
    this.expect(")");
    this.take(";");
    if (this.current.kind !== "end") this.fail("unsupported");
    if (this.isComparison(expression)) this.fail("invalid-result", expression.offset);
    return { expression, nodes: this.nodes };
  }

  private get current(): Token {
    return this.tokens[this.cursor]!;
  }

  private fail(code: ErrorCode, offset = this.current.offset): never {
    return fail(this.source, code, offset);
  }

  private take(text: string): Token | undefined {
    const token = this.current;
    if (token.text !== text) return undefined;
    this.cursor += 1;
    return token;
  }

  private expect(text: string, code: ErrorCode = "syntax"): Token {
    return this.take(text) ?? this.fail(this.current.kind === "end" ? "syntax" : code);
  }

  private numberAnnotation(): void {
    if (this.language === "typescript") {
      this.expect(":");
      this.expect("number", "unsupported");
    } else if (this.current.text === ":") {
      this.fail("unsupported");
    }
  }

  private parameter(previous?: string): string {
    const token = this.current;
    if (token.kind !== "name") this.fail("syntax");
    if (token.text === previous) this.fail("syntax");
    if (RESERVED_BINDINGS.has(token.text)) this.fail("unsupported");
    this.cursor += 1;
    this.numberAnnotation();
    return token.text;
  }

  private record(node: Node, offset: number, ...children: Expression[]): Expression {
    const depth = 1 + Math.max(0, ...children.map((child) => child.depth));
    this.nodes += 1;
    if (depth > MAX_DEPTH || this.nodes > MAX_NODES) this.fail("limit", offset);
    return { ...node, depth, offset };
  }

  private isComparison(expression: Expression): boolean {
    return expression.kind === "binary" && expression.operator.comparison === true;
  }

  private requireNumeric(expression: Expression): void {
    if (this.isComparison(expression)) this.fail("unsupported", expression.offset);
  }

  private expression(minPrecedence: number, depth: number): Expression {
    if (depth > MAX_DEPTH) this.fail("limit");
    let left = this.prefix(depth);
    for (
      let operator = BINARY_OPERATORS.get(this.current.text);
      operator && operator.precedence >= minPrecedence;
      operator = BINARY_OPERATORS.get(this.current.text)
    ) {
      const { offset } = this.current;
      this.cursor += 1;
      const right = this.expression(operator.precedence + 1, depth + 1);
      this.requireNumeric(left);
      this.requireNumeric(right);
      left = this.record({ kind: "binary", operator, left, right }, offset, left, right);
    }
    const conditional = minPrecedence === 1 && this.take("?");
    if (!conditional) return left;
    const yes = this.expression(1, depth + 1);
    this.expect(":");
    const no = this.expression(1, depth + 1);
    this.requireNumeric(yes);
    this.requireNumeric(no);
    return this.record(
      { kind: "conditional", test: left, yes, no },
      conditional.offset,
      left,
      yes,
      no,
    );
  }

  private prefix(depth: number): Expression {
    if (depth > MAX_DEPTH) this.fail("limit");
    const token = this.current;
    if (this.take("(")) {
      const inner = this.expression(1, depth + 1);
      this.expect(")");
      return inner;
    }
    if (this.take("+") || this.take("-")) {
      const argument = this.prefix(depth + 1);
      this.requireNumeric(argument);
      const result = token.text === "-" ? (value: number) => -value : (value: number) => value;
      return this.record({ kind: "unary", result, argument }, token.offset, argument);
    }
    if (token.kind === "number") {
      this.cursor += 1;
      const value = Number(token.text);
      if (!Number.isFinite(value)) this.fail("invalid-result", token.offset);
      return this.record({ kind: "literal", value }, token.offset);
    }
    if (token.kind !== "name") this.fail("syntax");
    this.cursor += 1;
    if (token.text === this.valueName || token.text === this.indexName) {
      if (this.current.text === "." || this.current.text === "(") this.fail("unsupported");
      return this.record({ kind: token.text === this.valueName ? "value" : "index" }, token.offset);
    }
    if (token.text !== "Math") this.fail("unsupported", token.offset);
    this.expect(".", "unsupported");
    const method = this.current;
    const result = MATH_METHODS.get(method.text);
    if (!result) this.fail("unsupported", method.offset);
    this.cursor += 1;
    this.expect("(");
    const argument = this.expression(1, depth + 1);
    this.requireNumeric(argument);
    this.expect(")");
    return this.record({ kind: "unary", result, argument }, method.offset, argument);
  }
}

function evaluate(expression: Expression, value: number, index: number, source: string): number {
  let result: number;
  switch (expression.kind) {
    case "literal":
      return expression.value;
    case "value":
      return value;
    case "index":
      return index;
    case "unary":
      result = expression.result(evaluate(expression.argument, value, index, source));
      break;
    case "binary":
      result = expression.operator.result(
        evaluate(expression.left, value, index, source),
        evaluate(expression.right, value, index, source),
      );
      break;
    case "conditional": {
      const test = evaluate(expression.test, value, index, source);
      return evaluate(test ? expression.yes : expression.no, value, index, source);
    }
  }
  if (!Number.isFinite(result)) fail(source, "invalid-result", expression.offset);
  return result;
}

export function runNumberScript(
  source: string,
  language: NumberScriptLanguage,
  values: readonly number[],
): number[] {
  if (typeof source !== "string" || (language !== "javascript" && language !== "typescript")) {
    throw new NumberScriptError("invalid-input", 1, 1);
  }
  if (source.length > MAX_SOURCE_LENGTH) fail(source, "limit", MAX_SOURCE_LENGTH);

  // Preflight the whole program, even when the selection is empty or an expression is unreachable.
  const { expression, nodes } = new Parser(source, language).parse();
  if (!Array.isArray(values)) throw new NumberScriptError("invalid-input", 1, 1);
  const inputCount = values.length;
  if (!Number.isSafeInteger(inputCount) || inputCount < 0) {
    throw new NumberScriptError("invalid-input", 1, 1);
  }
  if (inputCount > MAX_VALUES || nodes * inputCount > MAX_NODE_VISITS) {
    fail(source, "limit", expression.offset);
  }
  const inputs: number[] = [];
  for (let index = 0; index < inputCount; index += 1) {
    const input: unknown = Object.getOwnPropertyDescriptor(values, index)?.value;
    if (typeof input !== "number" || !Number.isFinite(input)) {
      throw new NumberScriptError("invalid-input", 1, 1);
    }
    inputs.push(input);
  }
  return inputs.map((value, index) => evaluate(expression, value, index, source));
}
