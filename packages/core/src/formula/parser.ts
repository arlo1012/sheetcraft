import {
  createFormulaError,
  formulaErrorCodeFromToken,
  type FormulaAst,
  type FormulaAxisRange,
  type FormulaExpression,
  type FormulaParseResult,
  type FormulaRange,
  type FormulaReference,
  type StructuredFormulaReference,
  type StructuredReferenceScope,
} from "./types.js";
import { parseA1FormulaReference } from "./reference-model.js";

const WHITESPACE_STICKY = /\s+/y;
const WHITESPACE_PAREN_STICKY = /\s*\(/y;
const NUMBER_STICKY = /(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iy;
/** Dots are accepted only as function-name segments (for example CEILING.MATH). */
const IDENTIFIER_STICKY = /[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{N}_]*)*/uy;
const REFERENCE_STICKY = /\$?[A-Za-z]+\$?[1-9]\d*/y;
const CELL_LIKE_STICKY = /\$?[A-Za-z]+\$?\d+/y;
const SHEET_PART_PATTERN = String.raw`(?:'(?:[^']|'')*'|[\p{L}\p{N}_.]+)`;
const SHEET_QUALIFIER_PATTERN = String.raw`(?:${SHEET_PART_PATTERN}(?::${SHEET_PART_PATTERN})?!)`;
const QUALIFIED_REFERENCE_STICKY = new RegExp(
  String.raw`(?:${SHEET_QUALIFIER_PATTERN})?\$?[A-Za-z]+\$?[1-9]\d*`,
  "uy",
);
const AXIS_RANGE_STICKY = new RegExp(
  String.raw`(?:${SHEET_QUALIFIER_PATTERN})?(\$?[A-Za-z]+|\$?[1-9]\d*)\s*:\s*(\$?[A-Za-z]+|\$?[1-9]\d*)(?![\p{L}\p{N}_.!$])`,
  "uy",
);
const ERROR_TOKEN_STICKY = /#[A-Za-z0-9_/?]+[!?]?/y;

class FormulaParser {
  private offset = 1;
  private checkedWhitespaceAt = -1;

  constructor(private readonly source: string) {}

  parse(): FormulaParseResult {
    if (!this.source.startsWith("=")) return this.failure(0);
    this.skipWhitespace();
    if (this.atEnd()) return this.failure(this.offset);
    const expression = this.parseComparison();
    if (!expression) return this.failure(this.offset);
    this.skipWhitespace();
    if (!this.atEnd()) return this.failure(this.offset);
    return { ok: true, ast: { source: this.source, expression } };
  }

  private failure(offset: number): FormulaParseResult {
    return { ok: false, error: createFormulaError("PARSE"), offset };
  }

  private atEnd(): boolean {
    return this.offset >= this.source.length;
  }

  private peek(): string | undefined {
    return this.source[this.offset];
  }

  private skipWhitespace(): void {
    // Multiple precedence levels can inspect the same token boundary.
    if (this.offset === this.checkedWhitespaceAt) return;
    WHITESPACE_STICKY.lastIndex = this.offset;
    if (WHITESPACE_STICKY.test(this.source)) this.offset = WHITESPACE_STICKY.lastIndex;
    this.checkedWhitespaceAt = this.offset;
  }

  private matchSticky(pattern: RegExp, offset = this.offset): string | undefined {
    pattern.lastIndex = offset;
    return pattern.exec(this.source)?.[0];
  }

  private testSticky(pattern: RegExp, offset = this.offset): boolean {
    pattern.lastIndex = offset;
    return pattern.test(this.source);
  }

  private consume(character: string): boolean {
    this.skipWhitespace();
    if (this.peek() !== character) return false;
    this.offset += 1;
    return true;
  }

  private parseAdditive(): FormulaExpression | null {
    let expression = this.parseMultiplicative();
    if (!expression) return null;
    while (true) {
      this.skipWhitespace();
      const operator = this.peek();
      if (operator !== "+" && operator !== "-") return expression;
      this.offset += 1;
      const right = this.parseMultiplicative();
      if (!right) return null;
      expression = {
        kind: "binary",
        operator,
        left: expression,
        right,
        start: expression.start,
        end: right.end,
      };
    }
  }

  private parseConcatenation(): FormulaExpression | null {
    let expression = this.parseAdditive();
    if (!expression) return null;
    while (true) {
      this.skipWhitespace();
      if (this.peek() !== "&") return expression;
      this.offset += 1;
      const right = this.parseAdditive();
      if (!right) return null;
      expression = {
        kind: "binary",
        operator: "&",
        left: expression,
        right,
        start: expression.start,
        end: right.end,
      };
    }
  }

  private parseComparison(): FormulaExpression | null {
    let expression = this.parseConcatenation();
    if (!expression) return null;
    while (true) {
      this.skipWhitespace();
      const operator = this.readComparisonOperator();
      if (!operator) return expression;
      const right = this.parseConcatenation();
      if (!right) return null;
      expression = {
        kind: "binary",
        operator,
        left: expression,
        right,
        start: expression.start,
        end: right.end,
      };
    }
  }

  private readComparisonOperator(): "=" | "<>" | "<" | "<=" | ">" | ">=" | null {
    const next = this.source.slice(this.offset, this.offset + 2);
    if (next === "<=" || next === ">=" || next === "<>") {
      this.offset += 2;
      return next;
    }
    const character = this.peek();
    if (character === "=" || character === "<" || character === ">") {
      this.offset += 1;
      return character;
    }
    return null;
  }

  private parseMultiplicative(): FormulaExpression | null {
    let expression = this.parsePower();
    if (!expression) return null;
    while (true) {
      this.skipWhitespace();
      const operator = this.peek();
      if (operator !== "*" && operator !== "/") return expression;
      this.offset += 1;
      const right = this.parsePower();
      if (!right) return null;
      expression = {
        kind: "binary",
        operator,
        left: expression,
        right,
        start: expression.start,
        end: right.end,
      };
    }
  }

  private parsePower(): FormulaExpression | null {
    let expression = this.parsePercent();
    if (!expression) return null;
    while (true) {
      this.skipWhitespace();
      if (this.peek() !== "^") return expression;
      this.offset += 1;
      const right = this.parsePercent();
      if (!right) return null;
      expression = {
        kind: "binary",
        operator: "^",
        left: expression,
        right,
        start: expression.start,
        end: right.end,
      };
    }
  }

  private parsePercent(): FormulaExpression | null {
    let expression = this.parseUnary();
    if (!expression) return null;
    while (true) {
      this.skipWhitespace();
      if (this.peek() !== "%") return expression;
      const start: number = expression.start;
      this.offset += 1;
      expression = {
        kind: "binary",
        operator: "*",
        left: expression,
        right: { kind: "number", value: 0.01, start: this.offset - 1, end: this.offset },
        start,
        end: this.offset,
      };
    }
  }

  private parseUnary(): FormulaExpression | null {
    this.skipWhitespace();
    const start = this.offset;
    const operator = this.peek();
    if (operator === "+" || operator === "-") {
      this.offset += 1;
      const operand = this.parseUnary();
      return operand ? { kind: "unary", operator, operand, start, end: operand.end } : null;
    }
    return this.parseImplicitIntersection();
  }

  private parseImplicitIntersection(): FormulaExpression | null {
    this.skipWhitespace();
    const start = this.offset;
    if (this.peek() === "@") {
      this.offset += 1;
      const operand = this.parseImplicitIntersection();
      return operand ? { kind: "unary", operator: "@", operand, start, end: operand.end } : null;
    }
    return this.parseIntersection();
  }

  private parseIntersection(): FormulaExpression | null {
    let expression = this.parsePostfix();
    if (!expression) return null;
    while (true) {
      const beforeWs = this.offset;
      this.skipWhitespace();
      if (this.offset === beforeWs || !canStartReferenceOperand(this.peek())) {
        this.offset = beforeWs;
        return expression;
      }
      const right = this.parsePostfix();
      if (!right) return null;
      expression = {
        kind: "binary",
        operator: " ",
        left: expression,
        right,
        start: expression.start,
        end: right.end,
      };
    }
  }

  private parsePostfix(): FormulaExpression | null {
    const primary = this.parsePrimary();
    if (!primary) return null;
    let expression = primary.expression;
    let callable =
      expression.kind === "function" ||
      expression.kind === "call" ||
      (primary.parenthesized && expression.kind === "identifier");
    while (callable && this.peek() === "(") {
      this.offset += 1;
      const args = this.parseArgumentList();
      if (!args) return null;
      expression = {
        kind: "call",
        callee: expression,
        args,
        start: expression.start,
        end: this.offset,
      };
      callable = true;
    }
    return expression;
  }

  private parseArgumentList(): FormulaExpression[] | null {
    const args: FormulaExpression[] = [];
    this.skipWhitespace();
    if (!this.consume(")")) {
      while (true) {
        this.skipWhitespace();
        const omittedStart = this.offset;
        const argument =
          this.peek() === "," || this.peek() === ")"
            ? { kind: "omitted" as const, start: omittedStart, end: omittedStart }
            : this.parseComparison();
        if (!argument) return null;
        args.push(argument);
        if (this.consume(")")) break;
        if (!this.consume(",")) return null;
      }
    }
    return args;
  }

  private parsePrimary(): { expression: FormulaExpression; parenthesized: boolean } | null {
    this.skipWhitespace();
    const start = this.offset;
    if (this.consume("(")) {
      const first = this.parseComparison();
      if (!first) return null;
      this.skipWhitespace();
      if (this.peek() === ",") {
        const areas: FormulaExpression[] = [first];
        while (this.consume(",")) {
          const next = this.parseComparison();
          if (!next) return null;
          areas.push(next);
        }
        if (!this.consume(")")) return null;
        return {
          expression: { kind: "union", areas, start, end: this.offset },
          parenthesized: false,
        };
      }
      if (!this.consume(")")) return null;
      return { expression: { ...first, start, end: this.offset }, parenthesized: true };
    }
    const axisRangeText = this.matchSticky(AXIS_RANGE_STICKY);
    if (axisRangeText) {
      const qualifier = splitSheetQualifier(axisRangeText, this.offset);
      if (!qualifier) return null;
      const body = qualifier.referenceText;
      const match = /^(\$?)([A-Za-z]+|[1-9]\d*)\s*:\s*(\$?)([A-Za-z]+|[1-9]\d*)$/.exec(body);
      if (!match || /[A-Za-z]/.test(match[2]!) !== /[A-Za-z]/.test(match[4]!)) return null;
      const column = /[A-Za-z]/.test(match[2]!);
      const toIndex = (value: string) => {
        if (!column) return Number(value) - 1;
        let result = 0;
        for (const character of value.toUpperCase())
          result = result * 26 + character.charCodeAt(0) - 64;
        return result - 1;
      };
      const first = toIndex(match[2]!);
      const last = toIndex(match[4]!);
      const maximum = column ? 16_384 : 1_048_576;
      if (first < 0 || last < 0 || first >= maximum || last >= maximum) return null;
      const range: FormulaAxisRange = {
        axis: column ? "column" : "row",
        start: first,
        end: last,
        startAbsolute: match[1] === "$",
        endAbsolute: match[3] === "$",
        ...(qualifier.sheetName ? { sheetName: qualifier.sheetName } : {}),
        ...(qualifier.endSheetName ? { endSheetName: qualifier.endSheetName } : {}),
        startOffset: qualifier.offset,
        endOffset: this.offset + axisRangeText.length,
      };
      this.offset += axisRangeText.length;
      return {
        expression: { kind: "axis-range", range, start, end: this.offset },
        parenthesized: false,
      };
    }
    if (this.peek() === "{") {
      const array = this.parseArray();
      return array ? { expression: array, parenthesized: false } : null;
    }
    const errorToken = this.matchSticky(ERROR_TOKEN_STICKY);
    if (errorToken) {
      const code = formulaErrorCodeFromToken(errorToken);
      if (!code) return null;
      this.offset += errorToken.length;
      return { expression: { kind: "error", code, start, end: this.offset }, parenthesized: false };
    }
    const numeric = this.matchSticky(NUMBER_STICKY);
    if (numeric) {
      this.offset += numeric.length;
      const value = Number(numeric);
      if (this.peek() === "%") {
        this.offset += 1;
        return {
          expression: { kind: "number", value: value / 100, start, end: this.offset },
          parenthesized: false,
        };
      }
      return {
        expression: { kind: "number", value, start, end: this.offset },
        parenthesized: false,
      };
    }
    if (this.peek() === '"') {
      const text = this.parseString();
      return text ? { expression: text, parenthesized: false } : null;
    }

    if (this.peek() === "[") {
      const reference = this.parseStructuredReference(undefined, start);
      return reference
        ? {
            expression: { kind: "structured-reference", reference, start, end: reference.end },
            parenthesized: false,
          }
        : null;
    }

    const identifierCandidate = this.matchSticky(IDENTIFIER_STICKY);
    if (identifierCandidate && this.source[this.offset + identifierCandidate.length] === "[") {
      const tableNameStart = this.offset;
      this.offset += identifierCandidate.length;
      const reference = this.parseStructuredReference(
        { name: identifierCandidate, start: tableNameStart, end: this.offset },
        start,
      );
      return reference
        ? {
            expression: { kind: "structured-reference", reference, start, end: reference.end },
            parenthesized: false,
          }
        : null;
    }
    const isFunction = Boolean(
      identifierCandidate &&
      this.testSticky(WHITESPACE_PAREN_STICKY, this.offset + identifierCandidate.length) &&
      (!parseA1FormulaReference(identifierCandidate) ||
        identifierCandidate.toUpperCase() === "LOG10"),
    );
    const referenceText = isFunction ? undefined : this.matchSticky(QUALIFIED_REFERENCE_STICKY);
    if (referenceText) {
      const qualifier = splitSheetQualifier(referenceText, this.offset);
      if (!qualifier) return null;
      const reference = parseA1FormulaReference(qualifier.referenceText, qualifier.offset);
      if (!reference) return null;
      this.offset += referenceText.length;
      if (qualifier.sheetName) reference.sheetName = qualifier.sheetName;
      if (qualifier.endSheetName) reference.endSheetName = qualifier.endSheetName;
      this.skipWhitespace();
      if (!this.consume(":")) {
        if (this.peek() === "#") {
          if (qualifier.endSheetName) return null;
          this.offset += 1;
          return {
            expression: { kind: "spill", reference, start: reference.start, end: this.offset },
            parenthesized: false,
          };
        }
        return {
          expression: { kind: "reference", reference, start: reference.start, end: reference.end },
          parenthesized: false,
        };
      }
      const rangeEnd = this.parseReference();
      if (!rangeEnd) return null;
      if (qualifier.sheetName) rangeEnd.sheetName = qualifier.sheetName;
      if (qualifier.endSheetName) rangeEnd.endSheetName = qualifier.endSheetName;
      const range: FormulaRange = {
        start: reference,
        end: rangeEnd,
        startOffset: reference.start,
        endOffset: rangeEnd.end,
      };
      return {
        expression: { kind: "range", range, start: range.startOffset, end: range.endOffset },
        parenthesized: false,
      };
    }
    if (!isFunction && this.testSticky(CELL_LIKE_STICKY)) return null;

    const identifier = identifierCandidate;
    if (!identifier) return null;
    this.offset += identifier.length;
    const identifierEnd = this.offset;
    const normalizedIdentifier = identifier.toUpperCase();
    this.skipWhitespace();
    if (
      (normalizedIdentifier === "TRUE" || normalizedIdentifier === "FALSE") &&
      this.peek() !== "("
    ) {
      return {
        expression: {
          kind: "boolean",
          value: normalizedIdentifier === "TRUE",
          start,
          end: identifierEnd,
        },
        parenthesized: false,
      };
    }
    if (!this.consume("(")) {
      return {
        expression: { kind: "identifier", name: identifier, start, end: identifierEnd },
        parenthesized: false,
      };
    }
    const args = this.parseArgumentList();
    if (!args) return null;
    return {
      expression: { kind: "function", name: identifier, args, start, end: this.offset },
      parenthesized: false,
    };
  }

  private parseString(): FormulaExpression | null {
    const start = this.offset;
    this.offset += 1;
    let value = "";
    while (!this.atEnd()) {
      const character = this.peek();
      if (character === '"') {
        if (this.source[this.offset + 1] === '"') {
          value += '"';
          this.offset += 2;
          continue;
        }
        this.offset += 1;
        return { kind: "string", value, start, end: this.offset };
      }
      value += character;
      this.offset += 1;
    }
    return null;
  }

  private parseArray(): FormulaExpression | null {
    const start = this.offset;
    this.offset += 1;
    const rows: FormulaExpression[][] = [];
    let row: FormulaExpression[] = [];
    while (true) {
      const item = this.parseComparison();
      if (
        !item ||
        !isArrayConstantItem(item) ||
        this.source.slice(item.start, item.end).includes("%")
      )
        return null;
      row.push(item);
      this.skipWhitespace();
      const next = this.peek();
      if (next === ",") {
        this.offset += 1;
        continue;
      }
      if (next === ";") {
        if (!row.length) return null;
        rows.push(row);
        row = [];
        this.offset += 1;
        continue;
      }
      if (next !== "}") return null;
      this.offset += 1;
      rows.push(row);
      const width = rows[0]?.length;
      return width && rows.every((candidate) => candidate.length === width)
        ? { kind: "array", rows, start, end: this.offset }
        : null;
    }
  }

  private parseReference(): FormulaReference | null {
    this.skipWhitespace();
    const text = this.matchSticky(REFERENCE_STICKY);
    if (!text) return null;
    const reference = parseA1FormulaReference(text, this.offset);
    if (!reference) return null;
    this.offset += text.length;
    return reference;
  }

  private parseStructuredReference(
    tableName: { name: string; start: number; end: number } | undefined,
    start: number,
  ): StructuredFormulaReference | null {
    if (this.peek() !== "[") return null;
    const bracketStart = this.offset;
    let depth = 0;
    while (!this.atEnd()) {
      const character = this.peek()!;
      if (character === "[") depth += 1;
      if (character === "]") depth -= 1;
      this.offset += 1;
      if (depth === 0) break;
      if (depth < 0) return null;
    }
    if (depth !== 0) return null;
    const end = this.offset;
    const bodyStart = bracketStart + 1;
    const body = this.source.slice(bodyStart, end - 1);
    const segments = splitStructuredReferenceSegments(body, bodyStart);
    if (!segments?.length) return null;
    let scope: StructuredReferenceScope = "data";
    const columns: StructuredFormulaReference["columns"] = [];
    for (const segment of segments) {
      const selector = unwrapStructuredSegment(segment);
      if (!selector) return null;
      const normalized = selector.text.trim();
      const implicitRow = normalized.startsWith("@");
      const afterAt = implicitRow ? normalized.slice(1).trim() : normalized;
      const afterAtOffset = implicitRow ? normalized.indexOf(afterAt, 1) : 0;
      const nestedColumn = implicitRow
        ? unwrapStructuredSegment({
            text: afterAt,
            start: selector.start + afterAtOffset,
            end: selector.start + afterAtOffset + afterAt.length,
          })
        : null;
      const leading = nestedColumn?.text ?? afterAt;
      const scopeFor = structuredScope(leading);
      if (scopeFor) {
        if (scope !== "data" && scope !== scopeFor) return null;
        scope = scopeFor;
        continue;
      }
      const range = splitStructuredColumnRange(selector);
      if (range) {
        columns.push(...range);
        continue;
      }
      if (!leading || leading.startsWith("#")) return null;
      const position = nestedColumn?.start ?? selector.start + selector.text.indexOf(leading);
      columns.push({ name: leading, start: position, end: position + leading.length });
      if (implicitRow) scope = "this-row";
    }
    if (!columns.length && scope === "data") return null;
    return {
      ...(tableName
        ? {
            tableName: tableName.name,
            tableNameStart: tableName.start,
            tableNameEnd: tableName.end,
          }
        : {}),
      scope,
      columns,
      start,
      end,
    };
  }
}

type StructuredSegment = { text: string; start: number; end: number };

function splitStructuredReferenceSegments(text: string, start: number): StructuredSegment[] | null {
  const segments: StructuredSegment[] = [];
  let depth = 0;
  let segmentStart = 0;
  for (let index = 0; index <= text.length; index += 1) {
    const character = text[index];
    if (character === "[") depth += 1;
    else if (character === "]") depth -= 1;
    if (depth < 0) return null;
    if (index === text.length || (character === "," && depth === 0)) {
      const raw = text.slice(segmentStart, index);
      const trimStart = raw.search(/\S/);
      const trimEnd = raw.trimEnd().length;
      if (trimStart < 0) return null;
      segments.push({
        text: raw.slice(trimStart, trimEnd),
        start: start + segmentStart + trimStart,
        end: start + segmentStart + trimEnd,
      });
      segmentStart = index + 1;
    }
  }
  return depth === 0 ? segments : null;
}

function unwrapStructuredSegment(segment: StructuredSegment): StructuredSegment | null {
  if (!segment.text.startsWith("[") || !segment.text.endsWith("]")) return segment;
  let depth = 0;
  for (let index = 0; index < segment.text.length; index += 1) {
    if (segment.text[index] === "[") depth += 1;
    if (segment.text[index] === "]") depth -= 1;
    if (depth === 0 && index !== segment.text.length - 1) return segment;
  }
  if (depth !== 0) return null;
  const text = segment.text.slice(1, -1);
  return { text, start: segment.start + 1, end: segment.end - 1 };
}

function structuredScope(value: string): StructuredReferenceScope | null {
  switch (value.toLocaleLowerCase("en-US")) {
    case "#all":
      return "all";
    case "#data":
      return "data";
    case "#headers":
      return "headers";
    case "#totals":
      return "totals";
    case "#this row":
      return "this-row";
    default:
      return null;
  }
}

function splitStructuredColumnRange(
  segment: StructuredSegment,
): StructuredFormulaReference["columns"] | null {
  let depth = 0;
  let separator = -1;
  for (let index = 0; index < segment.text.length; index += 1) {
    if (segment.text[index] === "[") depth += 1;
    else if (segment.text[index] === "]") depth -= 1;
    else if (segment.text[index] === ":" && depth === 0) separator = index;
  }
  if (separator < 0) return null;
  const first = unwrapStructuredSegment({
    text: segment.text.slice(0, separator).trim(),
    start: segment.start,
    end: segment.start + separator,
  });
  const secondRaw = segment.text.slice(separator + 1);
  const second = unwrapStructuredSegment({
    text: secondRaw.trim(),
    start: segment.start + separator + 1 + (secondRaw.length - secondRaw.trimStart().length),
    end: segment.end,
  });
  if (!first || !second || !first.text || !second.text) return null;
  return [
    { name: first.text, start: first.start, end: first.end },
    { name: second.text, start: second.start, end: second.end },
  ];
}

function isArrayConstantItem(expression: FormulaExpression): boolean {
  if (
    expression.kind === "number" ||
    expression.kind === "string" ||
    expression.kind === "boolean" ||
    expression.kind === "error"
  )
    return true;
  return (
    expression.kind === "unary" &&
    (expression.operator === "+" || expression.operator === "-") &&
    expression.operand.kind === "number"
  );
}

function canStartReferenceOperand(character: string | undefined): boolean {
  if (!character) return false;
  if (
    character === "(" ||
    character === "'" ||
    character === "[" ||
    character === "#" ||
    character === "$"
  ) {
    return true;
  }
  return /[\p{L}_]/u.test(character);
}

function unquoteSheetPart(part: string): string | null {
  if (!part) return null;
  if (!part.startsWith("'")) return part;
  if (part.length < 2 || !part.endsWith("'")) return null;
  const inner = part.slice(1, -1).replaceAll("''", "'");
  return inner.length > 0 ? inner : null;
}

function splitSheetQualifier(
  text: string,
  start: number,
): {
  sheetName: string | null;
  endSheetName?: string;
  referenceText: string;
  offset: number;
} | null {
  const separator = text.lastIndexOf("!");
  if (separator < 0) return { sheetName: null, referenceText: text, offset: start };
  const rawName = text.slice(0, separator);
  if (!rawName) return null;
  let inQuote = false;
  let unquotedColon = -1;
  for (let index = 0; index < rawName.length; index += 1) {
    const character = rawName[index]!;
    if (character === "'") {
      if (inQuote && rawName[index + 1] === "'") {
        index += 1;
      } else {
        inQuote = !inQuote;
      }
    } else if (!inQuote && character === ":") {
      if (unquotedColon >= 0) return null;
      unquotedColon = index;
    }
  }
  if (inQuote) return null;
  const referenceText = text.slice(separator + 1);
  const offset = start + separator + 1;
  if (unquotedColon >= 0) {
    const left = unquoteSheetPart(rawName.slice(0, unquotedColon));
    const right = unquoteSheetPart(rawName.slice(unquotedColon + 1));
    if (!left || !right || left.includes(":") || right.includes(":")) return null;
    return { sheetName: left, endSheetName: right, referenceText, offset };
  }
  const unquoted = unquoteSheetPart(rawName);
  if (!unquoted) return null;
  const colonIndex = unquoted.indexOf(":");
  if (colonIndex >= 0) {
    if (colonIndex !== unquoted.lastIndexOf(":")) return null;
    const left = unquoted.slice(0, colonIndex);
    const right = unquoted.slice(colonIndex + 1);
    if (!left || !right) return null;
    return { sheetName: left, endSheetName: right, referenceText, offset };
  }
  return { sheetName: unquoted, referenceText, offset };
}

const FORMULA_AST_CACHE_LIMIT = 2048;
const formulaParseCache = new Map<string, FormulaParseResult>();
let newestSource: string | undefined;
let evictionKeys: MapIterator<string> | undefined;

export function parseFormula(source: string): FormulaParseResult {
  const cached = formulaParseCache.get(source);
  if (cached !== undefined && source === newestSource) return cached;
  const result = cached ?? new FormulaParser(source).parse();
  if (cached !== undefined) {
    // A hit changes the eviction order. Release the old iterator while the hot set rotates.
    evictionKeys = undefined;
    formulaParseCache.delete(source);
  } else if (formulaParseCache.size >= FORMULA_AST_CACHE_LIMIT) {
    // Consecutive misses consume the oldest keys without rescanning deleted entries.
    evictionKeys ??= formulaParseCache.keys();
    const oldestKey = evictionKeys.next().value;
    if (oldestKey !== undefined) formulaParseCache.delete(oldestKey);
  }
  newestSource = source;
  formulaParseCache.set(source, result);
  return result;
}

export function getFormulaAst(source: string): FormulaAst | null {
  const result = parseFormula(source);
  return result.ok ? result.ast : null;
}

export { formulaErrorCodeFromToken } from "./types.js";
