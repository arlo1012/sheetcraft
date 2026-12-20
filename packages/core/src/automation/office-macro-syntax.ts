import { normalizeCellRange, parseCellAddress } from "../coordinates.js";
import type { CellRange } from "../workbook.js";

type ErrorCode =
  | "syntax"
  | "unsupported"
  | "limit"
  | "invalid-input"
  | "invalid-result"
  | "out-of-scope";

export class OfficeMacroError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly line: number,
    readonly column: number,
  ) {
    super(`Office macro ${code} at ${line}:${column}.`);
    this.name = "OfficeMacroError";
  }
}

export function macroError(source: string, code: ErrorCode, offset = 0): never {
  const lines = source.slice(0, offset).split(/\r\n|\r|\n/u);
  throw new OfficeMacroError(code, lines.length, lines.at(-1)!.length + 1);
}

export type OfficeMacroCell = number | string | null;
export const MAX_MACRO_CELLS = 1000;
const MAX_SOURCE = 16_384;
const MAX_DEPTH = 24;
const MAX_STATEMENTS = 256;
const MAX_VARIABLES = 64;
const MAX_NUMBER_FORMAT = 128;
const NUMERIC_FORMAT = /^(?:General|[0#?.,%$¥€£()+ -]+(?:;[0#?.,%$¥€£()+ -]+){0,2})$/iu;

/** The same fixed allowlist applies at parse time and when the host validates a plan. */
export function isOfficeMacroNumberFormat(code: unknown): code is string {
  return (
    typeof code === "string" &&
    code.length <= MAX_NUMBER_FORMAT &&
    NUMERIC_FORMAT.test(code) &&
    (/^General$/iu.test(code) || code.split(";").every((section) => /[0#?]/u.test(section)))
  );
}

type Token = {
  kind: "word" | "number" | "string" | "symbol" | "line" | "end";
  text: string;
  offset: number;
};

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const word = /\p{L}[\p{L}\p{N}_]*/uy;
  const number = /(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?/y;
  const string = /"((?:[^"\r\n]|"")*)"/uy;
  const symbol = /(?:<>|<=|>=|[.(),=<>+*/&-])/y;
  let offset = 0;
  while (offset < source.length) {
    const char = source[offset];
    if (char === " " || char === "\t" || (offset === 0 && char === "\ufeff")) {
      offset += 1;
      continue;
    }
    if (char === "'") {
      while (offset < source.length && source[offset] !== "\r" && source[offset] !== "\n")
        offset += 1;
      continue;
    }
    if (char === "\r" || char === "\n") {
      tokens.push({ kind: "line", text: "\n", offset });
      offset += char === "\r" && source[offset + 1] === "\n" ? 2 : 1;
      continue;
    }
    word.lastIndex = number.lastIndex = string.lastIndex = symbol.lastIndex = offset;
    const identifier = word.exec(source);
    const numeric = identifier ? null : number.exec(source);
    const quoted = char === '"' ? string.exec(source) : null;
    const match = identifier ?? numeric ?? quoted ?? symbol.exec(source);
    if (!match) macroError(source, char === '"' ? "syntax" : "unsupported", offset);
    tokens.push({
      kind: identifier ? "word" : numeric ? "number" : quoted ? "string" : "symbol",
      text: identifier
        ? identifier[0].toUpperCase()
        : quoted
          ? quoted[1]!.replaceAll('""', '"')
          : match[0],
      offset,
    });
    offset += match[0].length;
  }
  tokens.push({ kind: "end", text: "", offset });
  return tokens;
}

export type VariableType = "LONG" | "DOUBLE" | "STRING" | "VARIANT";
const VARIABLE_TYPES = new Set<string>(["LONG", "DOUBLE", "STRING", "VARIANT"]);
const RESERVED = new Set([
  "SUB",
  "DIM",
  "AS",
  "IF",
  "THEN",
  "ELSE",
  "ELSEIF",
  "FOR",
  "TO",
  "STEP",
  "NEXT",
  "END",
  "WORKSHEETS",
  "WORKSHEETFUNCTION",
  "APPLICATION",
  "EMPTY",
  ...VARIABLE_TYPES,
]);

type Target =
  | { kind: "range"; range: CellRange }
  | { kind: "cell"; row: Expression; column: Expression };
export type Reference = { sheet: string; sheetOffset: number; offset: number; target: Target };
export type Access = { reference: Reference; write: boolean };

export type BinaryOperator = "+" | "-" | "*" | "/" | "&" | "=" | "<>" | "<" | "<=" | ">" | ">=";
const OPERATORS = new Map<string, number>([
  ["=", 1],
  ["<>", 1],
  ["<", 1],
  ["<=", 1],
  [">", 1],
  [">=", 1],
  ["&", 2],
  ["+", 3],
  ["-", 3],
  ["*", 4],
  ["/", 4],
]);

type ExpressionNode =
  | { kind: "literal"; value: OfficeMacroCell }
  | { kind: "variable"; name: string }
  | { kind: "cell" | "sum"; reference: Reference }
  | { kind: "unary"; operator: "+" | "-"; argument: Expression }
  | { kind: "binary"; operator: BinaryOperator; left: Expression; right: Expression };

export type Expression = ExpressionNode & { offset: number; depth: number };
export type Statement = (
  | { kind: "assign"; name: string; expression: Expression }
  | { kind: "value"; reference: Reference; expression: Expression }
  | { kind: "format"; reference: Reference; format: string }
  | {
      kind: "for";
      name: string;
      start: Expression;
      end: Expression;
      step?: Expression;
      body: Statement[];
    }
  | { kind: "if"; test: Expression; yes: Statement[]; no: Statement[] }
) & { offset: number };

type Program = {
  variables: ReadonlyMap<string, VariableType>;
  statements: Statement[];
  access: Access[];
};

class Parser {
  private readonly tokens: Token[];
  private cursor = 0;
  private statements = 0;
  private readonly variables = new Map<string, VariableType>();
  private readonly counters = new Set<string>();
  private readonly access: Access[] = [];

  constructor(private readonly source: string) {
    this.tokens = tokenize(source);
  }

  parse(): Program {
    this.skipLines();
    this.expect("SUB", "unsupported");
    this.identifier();
    this.expect("(");
    this.expect(")");
    this.endOfLine();
    while (this.take("DIM")) this.declareVariables();
    const statements = this.block(1);
    this.expect("END");
    this.expect("SUB");
    this.skipLines();
    if (this.current.kind !== "end") this.fail("unsupported");
    return { variables: this.variables, statements, access: this.access };
  }

  private get current(): Token {
    return this.tokens[this.cursor]!;
  }

  private fail(code: ErrorCode, offset = this.current.offset): never {
    return macroError(this.source, code, offset);
  }

  private take(text: string): Token | undefined {
    const token = this.current;
    if (token.kind === "string" || token.text !== text) return undefined;
    this.cursor += 1;
    return token;
  }

  private expect(text: string, code: ErrorCode = "syntax"): Token {
    return this.take(text) ?? this.fail(this.current.kind === "end" ? "syntax" : code);
  }

  private skipLines(): void {
    while (this.take("\n")) {}
  }

  private endOfLine(): void {
    if (this.current.kind !== "line")
      this.fail(this.current.kind === "word" ? "unsupported" : "syntax");
    this.skipLines();
  }

  private identifier(): Token {
    const token = this.current;
    if (token.kind !== "word") this.fail("syntax");
    if (RESERVED.has(token.text)) this.fail("unsupported");
    this.cursor += 1;
    return token;
  }

  private literalString(): Token {
    const token = this.current;
    if (token.kind !== "string") this.fail("unsupported");
    this.cursor += 1;
    return token;
  }

  private declareVariables(): void {
    do {
      const name = this.identifier();
      if (this.variables.has(name.text)) this.fail("syntax", name.offset);
      if (this.variables.size === MAX_VARIABLES) this.fail("limit", name.offset);
      let type: VariableType = "VARIANT";
      if (this.take("AS")) {
        const annotation = this.current;
        if (annotation.kind !== "word" || !VARIABLE_TYPES.has(annotation.text))
          this.fail("unsupported");
        type = annotation.text as VariableType;
        this.cursor += 1;
      }
      this.variables.set(name.text, type);
    } while (this.take(","));
    this.endOfLine();
  }

  private block(depth: number): Statement[] {
    if (depth > MAX_DEPTH) this.fail("limit");
    const body: Statement[] = [];
    while (this.current.kind !== "end" && !this.atBlockEnd()) {
      if (++this.statements > MAX_STATEMENTS) this.fail("limit");
      body.push(this.statement(depth));
      this.endOfLine();
    }
    return body;
  }

  private atBlockEnd(): boolean {
    return this.current.kind === "word" && ["END", "ELSE", "NEXT"].includes(this.current.text);
  }

  private statement(depth: number): Statement {
    const { offset } = this.current;
    if (this.take("IF")) {
      const test = this.expression();
      this.expect("THEN");
      this.endOfLine();
      const yes = this.block(depth + 1);
      let no: Statement[] = [];
      if (this.take("ELSE")) {
        this.endOfLine();
        no = this.block(depth + 1);
      }
      this.expect("END");
      this.expect("IF");
      return { kind: "if", test, yes, no, offset };
    }
    if (this.take("FOR")) {
      const name = this.identifier();
      const type = this.variables.get(name.text);
      if (!type || type === "STRING" || this.counters.has(name.text))
        this.fail("unsupported", name.offset);
      this.expect("=");
      const start = this.expression();
      this.expect("TO");
      const end = this.expression();
      const step = this.take("STEP") ? this.expression() : undefined;
      this.endOfLine();
      this.counters.add(name.text);
      const body = this.block(depth + 1);
      this.counters.delete(name.text);
      this.expect("NEXT");
      if (this.current.kind === "word") this.expect(name.text);
      return { kind: "for", name: name.text, start, end, step, body, offset };
    }
    if (this.take("WORKSHEETS")) {
      const reference = this.reference(1);
      this.access.push({ reference, write: true });
      this.expect(".");
      const clearContents = this.take("CLEARCONTENTS");
      if (clearContents) {
        const expression = this.node({ kind: "literal", value: null }, clearContents.offset);
        return { kind: "value", reference, expression, offset };
      }
      if (this.take("NUMBERFORMAT")) {
        this.expect("=");
        const format = this.literalString();
        if (format.text.length > MAX_NUMBER_FORMAT) this.fail("limit", format.offset);
        if (!isOfficeMacroNumberFormat(format.text)) this.fail("unsupported", format.offset);
        return { kind: "format", reference, format: format.text, offset };
      }
      this.expect("VALUE", "unsupported");
      this.expect("=");
      return { kind: "value", reference, expression: this.expression(), offset };
    }
    const name = this.identifier();
    if (!this.variables.has(name.text) || this.counters.has(name.text))
      this.fail("unsupported", name.offset);
    this.expect("=");
    return { kind: "assign", name: name.text, expression: this.expression(), offset };
  }

  private reference(depth: number): Reference {
    this.expect("(");
    const sheet = this.literalString();
    this.expect(")");
    this.expect(".");
    const selector = this.current;
    if (this.take("CELLS")) {
      this.expect("(");
      const row = this.expression(1, depth + 1);
      this.expect(",");
      const column = this.expression(1, depth + 1);
      this.expect(")");
      return {
        sheet: sheet.text,
        sheetOffset: sheet.offset,
        offset: selector.offset,
        target: { kind: "cell", row, column },
      };
    }
    this.expect("RANGE", "unsupported");
    this.expect("(");
    const address = this.literalString();
    this.expect(")");
    const [first, last = first, ...rest] = address.text.split(":");
    const start = first && parseCellAddress(first);
    const end = last && parseCellAddress(last);
    if (!start || !end || rest.length) this.fail("unsupported", address.offset);
    const range = normalizeCellRange({ start, end });
    const area =
      (range.end.row - range.start.row + 1) * (range.end.column - range.start.column + 1);
    if (area > MAX_MACRO_CELLS) this.fail("limit", address.offset);
    return {
      sheet: sheet.text,
      sheetOffset: sheet.offset,
      offset: address.offset,
      target: { kind: "range", range },
    };
  }

  private node(node: ExpressionNode, offset: number, ...children: Expression[]): Expression {
    const depth = 1 + Math.max(0, ...children.map((child) => child.depth));
    if (depth > MAX_DEPTH) this.fail("limit", offset);
    return { ...node, offset, depth };
  }

  private expression(minPrecedence = 1, depth = 1): Expression {
    let left = this.prefix(depth);
    while (this.current.kind === "symbol") {
      const { text, offset } = this.current;
      const precedence = OPERATORS.get(text);
      if (precedence === undefined || precedence < minPrecedence) break;
      this.cursor += 1;
      const right = this.expression(precedence + 1, depth + 1);
      left = this.node(
        { kind: "binary", left, right, operator: text as BinaryOperator },
        offset,
        left,
        right,
      );
    }
    return left;
  }

  private prefix(depth: number): Expression {
    if (depth > MAX_DEPTH) this.fail("limit");
    const token = this.current;
    if (this.take("(")) {
      const inner = this.expression(1, depth + 1);
      this.expect(")");
      return inner;
    }
    if (this.take("-") || this.take("+")) {
      const argument = this.prefix(depth + 1);
      return this.node(
        { kind: "unary", operator: token.text === "-" ? "-" : "+", argument },
        token.offset,
        argument,
      );
    }
    if (this.take("EMPTY")) return this.node({ kind: "literal", value: null }, token.offset);
    if (token.kind === "number" || token.kind === "string") {
      this.cursor += 1;
      const value = token.kind === "number" ? Number(token.text) : token.text;
      if (typeof value === "number" && !Number.isFinite(value))
        this.fail("invalid-result", token.offset);
      return this.node({ kind: "literal", value }, token.offset);
    }
    if (this.take("WORKSHEETS")) {
      const reference = this.reference(depth);
      const target = reference.target;
      if (
        target.kind === "range" &&
        (target.range.start.row !== target.range.end.row ||
          target.range.start.column !== target.range.end.column)
      ) {
        this.fail("unsupported", reference.offset);
      }
      this.expect(".");
      this.expect("VALUE", "unsupported");
      this.access.push({ reference, write: false });
      return this.node(
        { kind: "cell", reference },
        token.offset,
        ...this.targetExpressions(reference),
      );
    }
    if (token.text === "APPLICATION" || token.text === "WORKSHEETFUNCTION") {
      if (this.take("APPLICATION")) this.expect(".", "unsupported");
      this.expect("WORKSHEETFUNCTION", "unsupported");
      this.expect(".");
      this.expect("SUM", "unsupported");
      this.expect("(");
      this.expect("WORKSHEETS", "unsupported");
      const reference = this.reference(depth);
      this.expect(")");
      if (reference.target.kind !== "range") this.fail("unsupported", reference.offset);
      this.access.push({ reference, write: false });
      return this.node({ kind: "sum", reference }, token.offset);
    }
    const name = this.identifier();
    if (!this.variables.has(name.text) || this.current.text === "." || this.current.text === "(") {
      this.fail("unsupported", name.offset);
    }
    return this.node({ kind: "variable", name: name.text }, name.offset);
  }

  private targetExpressions(reference: Reference): Expression[] {
    return reference.target.kind === "cell" ? [reference.target.row, reference.target.column] : [];
  }
}

export function parseOfficeMacro(source: string): Program {
  if (typeof source !== "string") throw new OfficeMacroError("invalid-input", 1, 1);
  if (source.length > MAX_SOURCE) macroError(source, "limit", MAX_SOURCE);
  return new Parser(source).parse();
}
