import { isSheetAddressInBounds } from "../sheet-limits.js";
import {
  FORMULA_ERROR_TOKENS,
  type FormulaExpression,
  type FormulaRuntimeValue,
  type FormulaValue,
} from "./types.js";
import { getDefinedName, type CellAddress, type Workbook } from "../workbook.js";
import { createWorkbookFormulaResolver, resolveAuditSheetId } from "./auditing.js";
import { evaluateFormulaRuntimeAst, MAX_MATRIX_CELLS } from "./evaluate.js";
import { createWorkbookEvaluator, type SheetEvaluator } from "./evaluator.js";
import { normalizeFormulaFunctionName } from "./functions.js";
import { parseFormula } from "./parser.js";
import { isFormulaArray, scalarize } from "./runtime.js";
import { isFormulaError } from "./types.js";

export type FormulaSelectionEvaluationResult =
  | Readonly<{
      ok: true;
      start: number;
      end: number;
      replacementText: string;
    }>
  | Readonly<{
      ok: false;
      reason: string;
    }>;

export type FormulaEvaluationLocation = Readonly<{
  sheetId: string;
  sheetName: string;
  address: CellAddress;
}>;

export type FormulaEvaluationSnapshot = Readonly<{
  expressionText: string;
  underlineStart: number;
  underlineEnd: number;
  resultText: string;
  isComplete: boolean;
  canEvaluate: boolean;
  canStepIn: boolean;
  canStepOut: boolean;
  stackDepth: number;
  activeLocation: FormulaEvaluationLocation;
}>;

export type FormulaEvaluationSession = Readonly<{
  getSnapshot: () => FormulaEvaluationSnapshot;
  evaluateNext: () => FormulaEvaluationSnapshot;
  stepIn: () => FormulaEvaluationSnapshot;
  stepOut: () => FormulaEvaluationSnapshot;
  restart: () => FormulaEvaluationSnapshot;
}>;

type SourceSpan = { start: number; end: number };
type LetBinding = { nameExpr: FormulaExpression; valueExpr: FormulaExpression };

const REFERENCE_PRESERVING_FIRST_ARG_FUNCTIONS = new Set([
  "ROW",
  "COLUMN",
  "ROWS",
  "COLUMNS",
  "AREAS",
  "ISREF",
  "ISFORMULA",
  "ISBLANK",
  "FORMULATEXT",
  "SHEET",
  "SHEETS",
  "OFFSET",
  "INDEX",
]);

const HIGHER_ORDER_LAMBDA_FUNCTIONS = new Set([
  "MAP",
  "REDUCE",
  "SCAN",
  "BYROW",
  "BYCOL",
  "MAKEARRAY",
]);

const MAX_INLINE_ARRAY_EXPAND_CELLS = 1000;

function normalizeLexicalName(name: string): string {
  return name.replace(/^_XLPM\./i, "").toUpperCase();
}

function isValidLexicalIdentifier(expression: FormulaExpression): string | null {
  if (expression.kind !== "identifier") return null;
  const stripped = expression.name.replace(/^_XLPM\./i, "");
  if (!stripped || /^R\d+C\d+$/i.test(stripped)) return null;
  return stripped.toUpperCase();
}

function findQuotedSheetStart(source: string, endQuotePos: number): number | null {
  let inString = false;
  for (let index = 0; index < endQuotePos; index += 1) {
    const character = source[index]!;
    if (character === '"') {
      if (inString && source[index + 1] === '"') {
        index += 1;
        continue;
      }
      inString = !inString;
      continue;
    }
    if (inString || character !== "'") continue;
    let offset = index + 1;
    while (offset < endQuotePos) {
      if (source[offset] !== "'") {
        offset += 1;
        continue;
      }
      if (source[offset + 1] === "'") {
        offset += 2;
        continue;
      }
      break;
    }
    if (offset === endQuotePos) return index;
  }
  return null;
}

function findSheetPartStart(source: string, endPos: number): number | null {
  if (endPos <= 0) return null;
  if (source[endPos - 1] === "'") return findQuotedSheetStart(source, endPos - 1);
  let start = endPos;
  while (start > 0 && /[\p{L}\p{N}_.]/u.test(source[start - 1]!)) start -= 1;
  return start < endPos ? start : null;
}

function qualifierStartForReference(source: string, refStart: number): number {
  const bang = refStart - 1;
  if (bang < 0 || source[bang] !== "!") return refStart;
  const endPartStart = findSheetPartStart(source, bang);
  if (endPartStart === null) return refStart;
  if (endPartStart > 0 && source[endPartStart - 1] === ":") {
    const startPartStart = findSheetPartStart(source, endPartStart - 1);
    if (startPartStart !== null) return startPartStart;
  }
  return endPartStart;
}

function buildExpressionSpans(
  source: string,
  root: FormulaExpression,
): WeakMap<FormulaExpression, SourceSpan> {
  const spans = new WeakMap<FormulaExpression, SourceSpan>();

  const visit = (expr: FormulaExpression): SourceSpan => {
    let start = expr.start;
    let end = expr.end;

    if (expr.kind === "reference" || expr.kind === "spill") {
      if (expr.reference.sheetName) {
        start = Math.min(start, qualifierStartForReference(source, expr.reference.start));
      }
    } else if (expr.kind === "range") {
      if (expr.range.start.sheetName) {
        start = Math.min(start, qualifierStartForReference(source, expr.range.start.start));
      }
    } else if (expr.kind === "unary") {
      const child = visit(expr.operand);
      end = Math.max(end, child.end);
    } else if (expr.kind === "binary") {
      const left = visit(expr.left);
      const right = visit(expr.right);
      start = Math.min(start, left.start);
      end = Math.max(end, right.end);
    } else if (expr.kind === "array") {
      for (const row of expr.rows) for (const item of row) visit(item);
    } else if (expr.kind === "function") {
      for (const arg of expr.args) visit(arg);
    } else if (expr.kind === "call") {
      const callee = visit(expr.callee);
      for (const arg of expr.args) visit(arg);
      start = Math.min(start, callee.start);
    } else if (expr.kind === "union") {
      for (const area of expr.areas) visit(area);
    }

    const span = { start, end };
    spans.set(expr, span);
    return span;
  };

  visit(root);
  return spans;
}

function isWrappedInMatchingParens(source: string, start: number, end: number): boolean {
  if (end - start < 2 || source[start] !== "(" || source[end - 1] !== ")") return false;
  let depth = 0;
  let inString = false;
  let inQuote = false;
  for (let i = start; i < end; i += 1) {
    const ch = source[i]!;
    if (inString) {
      if (ch === '"') {
        if (source[i + 1] === '"') i += 1;
        else inString = false;
      }
      continue;
    }
    if (inQuote) {
      if (ch === "'") {
        if (source[i + 1] === "'") i += 1;
        else inQuote = false;
      }
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "'") inQuote = true;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0 && i < end - 1) return false;
    }
  }
  return depth === 0;
}

function getBalancedInnerSpans(source: string, start: number, end: number): SourceSpan[] {
  const candidates: SourceSpan[] = [{ start, end }];
  let s = start;
  let e = end;
  while (isWrappedInMatchingParens(source, s, e)) {
    s += 1;
    e -= 1;
    while (s < e && /\s/.test(source[s]!)) s += 1;
    while (e > s && /\s/.test(source[e - 1]!)) e -= 1;
    if (s < e) candidates.push({ start: s, end: e });
  }
  return candidates;
}

function trimSpan(source: string, start: number, end: number): SourceSpan {
  let s = start;
  let e = end;
  while (s < e && /\s/.test(source[s]!)) s += 1;
  while (e > s && /\s/.test(source[e - 1]!)) e -= 1;
  return { start: s, end: e };
}

function formatFormulaScalarLiteral(value: FormulaValue, blankAsEmptyString = false): string {
  if (value === null) return blankAsEmptyString ? '""' : "0";
  if (isFormulaError(value)) return FORMULA_ERROR_TOKENS[value.code];
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return FORMULA_ERROR_TOKENS.VALUE;
    return Object.is(value, -0) ? "0" : String(value);
  }
  return `"${value.replaceAll('"', '""')}"`;
}

/** Formats a scalar or 2D array runtime value as valid Excel literal formula text. */
export function formatFormulaLiteral(
  value: FormulaRuntimeValue,
  options?: { blankAsEmptyString?: boolean },
): string {
  if (!isFormulaArray(value)) {
    return formatFormulaScalarLiteral(value, options?.blankAsEmptyString);
  }
  return `{${value.rows
    .map((row) => row.map((item) => formatFormulaScalarLiteral(item, false)).join(","))
    .join(";")}}`;
}

function formatResultDisplayText(value: FormulaRuntimeValue, treatNullAsZero: boolean): string {
  if (isFormulaArray(value)) return formatFormulaLiteral(value);
  if (isFormulaError(value)) return FORMULA_ERROR_TOKENS[value.code];
  if (value === null) return treatNullAsZero ? "0" : "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return FORMULA_ERROR_TOKENS.VALUE;
    return Object.is(value, -0) ? "0" : String(value);
  }
  return value;
}

function wrapExpressionWithBindings(
  source: string,
  expression: FormulaExpression,
  bindings: readonly LetBinding[],
): { source: string; expression: FormulaExpression } {
  const validBindings = bindings.filter(
    (binding) =>
      isValidLexicalIdentifier(binding.nameExpr) !== null && binding.valueExpr.kind !== "omitted",
  );
  if (!validBindings.length) return { source, expression };
  return {
    source,
    expression: {
      kind: "function",
      name: "LET",
      args: [...validBindings.flatMap((b) => [b.nameExpr, b.valueExpr]), expression],
      start: expression.start,
      end: expression.end,
    },
  };
}

function referencesUnboundName(
  expression: FormulaExpression,
  unboundNames: ReadonlySet<string>,
): boolean {
  if (!unboundNames.size) return false;
  const check = (expr: FormulaExpression, localUnbound: Set<string>): boolean => {
    if (expr.kind === "identifier") {
      return localUnbound.has(normalizeLexicalName(expr.name));
    }
    if (expr.kind === "unary") return check(expr.operand, localUnbound);
    if (expr.kind === "binary") {
      return check(expr.left, localUnbound) || check(expr.right, localUnbound);
    }
    if (expr.kind === "array") {
      return expr.rows.some((row) => row.some((item) => check(item, localUnbound)));
    }
    if (expr.kind === "union") return expr.areas.some((area) => check(area, localUnbound));
    if (expr.kind === "call") {
      return check(expr.callee, localUnbound) || expr.args.some((arg) => check(arg, localUnbound));
    }
    if (expr.kind === "function") {
      const name = normalizeFormulaFunctionName(expr.name);
      if (name === "LET" && expr.args.length >= 3 && expr.args.length % 2 === 1) {
        const nextUnbound = new Set(localUnbound);
        for (let i = 0; i < expr.args.length - 1; i += 2) {
          if (check(expr.args[i + 1]!, nextUnbound)) return true;
          const param = isValidLexicalIdentifier(expr.args[i]!);
          if (param) nextUnbound.delete(param);
        }
        return check(expr.args[expr.args.length - 1]!, nextUnbound);
      }
      if (name === "LAMBDA" && expr.args.length >= 1) {
        const nextUnbound = new Set(localUnbound);
        for (let i = 0; i < expr.args.length - 1; i += 1) {
          const param = isValidLexicalIdentifier(expr.args[i]!);
          if (param) nextUnbound.delete(param);
        }
        return check(expr.args[expr.args.length - 1]!, nextUnbound);
      }
      return expr.args.some((arg) => check(arg, localUnbound));
    }
    return false;
  };
  return check(expression, new Set(unboundNames));
}

function createSheetEvaluatorLookup(
  workbook: Workbook,
  sheetId: string,
  evaluator?: SheetEvaluator,
): (targetSheetId: string) => SheetEvaluator {
  const bySheet = new Map<string, SheetEvaluator>();
  let fallbackRoot: SheetEvaluator | undefined;
  if (evaluator) bySheet.set(evaluator.sheet?.id ?? sheetId, evaluator);
  return (targetSheetId: string): SheetEvaluator => {
    const cached = bySheet.get(targetSheetId);
    if (cached) return cached;
    if (evaluator?.forSheet) {
      try {
        const view = evaluator.forSheet(targetSheetId);
        bySheet.set(targetSheetId, view);
        return view;
      } catch {
        // Caller may have passed a single-sheet evaluator alongside a multi-sheet workbook.
      }
    }
    if (!fallbackRoot) {
      fallbackRoot = createWorkbookEvaluator(
        workbook,
        workbook.sheets.has(sheetId) ? sheetId : targetSheetId,
      );
      if (fallbackRoot.sheet) bySheet.set(fallbackRoot.sheet.id, fallbackRoot);
    }
    const view =
      fallbackRoot.sheet?.id === targetSheetId
        ? fallbackRoot
        : (fallbackRoot.forSheet?.(targetSheetId) ??
          createWorkbookEvaluator(workbook, targetSheetId));
    bySheet.set(targetSheetId, view);
    return view;
  };
}

/**
 * Evaluates a user-selected sub-expression inside `source` (F9 partial evaluation),
 * binding any enclosing `LET` or invoked `LAMBDA` variables into the evaluation scope.
 */
export function evaluateFormulaSelection(
  workbook: Workbook,
  sheetId: string,
  address: CellAddress,
  source: string,
  selectionStart: number,
  selectionEnd: number,
  evaluator?: SheetEvaluator,
): FormulaSelectionEvaluationResult {
  if (!workbook.sheets.has(sheetId) || !isSheetAddressInBounds(address)) {
    return { ok: false, reason: "Invalid cell location." };
  }
  if (
    !Number.isInteger(selectionStart) ||
    !Number.isInteger(selectionEnd) ||
    selectionStart < 0 ||
    selectionEnd < 0 ||
    selectionStart > source.length ||
    selectionEnd > source.length
  ) {
    return { ok: false, reason: "Selection range is out of bounds." };
  }
  const parsed = parseFormula(source);
  if (!parsed.ok) {
    return { ok: false, reason: "Formula syntax is invalid." };
  }

  const root = parsed.ast.expression;
  const spans = buildExpressionSpans(source, root);
  const rootSpan = spans.get(root)!;
  const rawStart = Math.min(selectionStart, selectionEnd);
  const rawEnd = Math.max(selectionStart, selectionEnd);

  type SelectionMatch = {
    expression: FormulaExpression;
    span: SourceSpan;
    bindings: LetBinding[];
    unboundNames: Set<string>;
    inConcatContext: boolean;
  };

  let matched: SelectionMatch | null = null;

  if (rawStart === rawEnd) {
    matched = {
      expression: root,
      span: rootSpan,
      bindings: [],
      unboundNames: new Set(),
      inConcatContext: false,
    };
  } else {
    const trimmed = trimSpan(source, rawStart, rawEnd);
    if (trimmed.start >= trimmed.end) {
      return { ok: false, reason: "Selection does not cover a valid formula expression." };
    }
    const prefix = source.slice(trimmed.start, rootSpan.start).trim();
    const suffix = source.slice(rootSpan.end, trimmed.end).trim();
    if (
      trimmed.start <= rootSpan.start &&
      trimmed.end >= rootSpan.end &&
      (prefix === "" || prefix === "=") &&
      suffix === ""
    ) {
      matched = {
        expression: root,
        span: rootSpan,
        bindings: [],
        unboundNames: new Set(),
        inConcatContext: false,
      };
    } else {
      const findMatch = (
        expr: FormulaExpression,
        bindings: LetBinding[],
        unbound: Set<string>,
        inConcatContext: boolean,
        allowSelf: boolean,
      ): void => {
        if (expr.kind === "omitted") return;
        const nodeSpan = spans.get(expr)!;
        if (trimmed.start < nodeSpan.start || trimmed.end > nodeSpan.end) return;

        if (allowSelf) {
          for (const candidate of getBalancedInnerSpans(source, nodeSpan.start, nodeSpan.end)) {
            if (candidate.start === trimmed.start && candidate.end === trimmed.end) {
              if (
                !matched ||
                candidate.end - candidate.start <= matched.span.end - matched.span.start
              ) {
                matched = {
                  expression: expr,
                  span: candidate,
                  bindings: [...bindings],
                  unboundNames: new Set(unbound),
                  inConcatContext,
                };
              }
            }
          }
        }

        if (expr.kind === "unary") {
          findMatch(expr.operand, bindings, unbound, false, true);
        } else if (expr.kind === "binary") {
          const isConcat = expr.operator === "&";
          findMatch(expr.left, bindings, unbound, isConcat, true);
          findMatch(expr.right, bindings, unbound, isConcat, true);
        } else if (expr.kind === "array") {
          for (const row of expr.rows) {
            for (const item of row) findMatch(item, bindings, unbound, false, true);
          }
        } else if (expr.kind === "union") {
          for (const area of expr.areas) findMatch(area, bindings, unbound, false, true);
        } else if (expr.kind === "call") {
          findMatch(expr.callee, bindings, unbound, false, true);
          for (const arg of expr.args) findMatch(arg, bindings, unbound, false, true);
          if (
            expr.callee.kind === "function" &&
            normalizeFormulaFunctionName(expr.callee.name) === "LAMBDA" &&
            expr.callee.args.length >= 1
          ) {
            const lambdaBindings = [...bindings];
            const lambdaUnbound = new Set(unbound);
            for (let i = 0; i < expr.callee.args.length - 1; i += 1) {
              const paramName = isValidLexicalIdentifier(expr.callee.args[i]!);
              const argExpr = expr.args[i];
              if (paramName) {
                if (argExpr && argExpr.kind !== "omitted") {
                  lambdaBindings.push({ nameExpr: expr.callee.args[i]!, valueExpr: argExpr });
                  lambdaUnbound.delete(paramName);
                } else {
                  lambdaUnbound.add(paramName);
                }
              }
            }
            const body = expr.callee.args[expr.callee.args.length - 1]!;
            findMatch(body, lambdaBindings, lambdaUnbound, false, true);
          }
        } else if (expr.kind === "function") {
          const name = normalizeFormulaFunctionName(expr.name);
          if (name === "LET" && expr.args.length >= 3 && expr.args.length % 2 === 1) {
            const nextBindings = [...bindings];
            const nextUnbound = new Set(unbound);
            for (let i = 0; i < expr.args.length - 1; i += 2) {
              const nameExpr = expr.args[i]!;
              const valueExpr = expr.args[i + 1]!;
              findMatch(valueExpr, nextBindings, nextUnbound, false, true);
              const paramName = isValidLexicalIdentifier(nameExpr);
              if (paramName && valueExpr.kind !== "omitted") {
                nextBindings.push({ nameExpr, valueExpr });
                nextUnbound.delete(paramName);
              }
            }
            findMatch(expr.args[expr.args.length - 1]!, nextBindings, nextUnbound, false, true);
          } else if (name === "LAMBDA" && expr.args.length >= 1) {
            const nextUnbound = new Set(unbound);
            for (let i = 0; i < expr.args.length - 1; i += 1) {
              const paramName = isValidLexicalIdentifier(expr.args[i]!);
              if (paramName) nextUnbound.add(paramName);
            }
            findMatch(expr.args[expr.args.length - 1]!, bindings, nextUnbound, false, true);
          } else {
            for (const arg of expr.args) findMatch(arg, bindings, unbound, false, true);
          }
        }
      };

      findMatch(root, [], new Set(), false, true);
    }
  }

  if (!matched) {
    return { ok: false, reason: "Selection does not match a valid formula expression." };
  }
  if (referencesUnboundName(matched.expression, matched.unboundNames)) {
    return {
      ok: false,
      reason: "Cannot evaluate selection referencing an unbound LAMBDA parameter.",
    };
  }

  const getSheetEvaluator = createSheetEvaluatorLookup(workbook, sheetId, evaluator);
  const resolver = createWorkbookFormulaResolver(workbook, sheetId, getSheetEvaluator);
  const wrapped = wrapExpressionWithBindings(source, matched.expression, matched.bindings);
  const value = evaluateFormulaRuntimeAst(wrapped, resolver, {
    dateSystem: workbook.dateSystem,
    address,
  });

  if (isFormulaArray(value)) {
    const cellCount = value.rows.length * (value.rows[0]?.length ?? 0);
    if (cellCount > MAX_MATRIX_CELLS) {
      return { ok: false, reason: "Evaluated array exceeds maximum size." };
    }
  }

  return {
    ok: true,
    start: matched.span.start,
    end: matched.span.end,
    replacementText: formatFormulaLiteral(value, { blankAsEmptyString: matched.inConcatContext }),
  };
}

type StepInTarget = {
  sheetId: string;
  sheetName: string;
  address: CellAddress;
  source: string;
  isSpill: boolean;
};

type NextStepTarget = {
  underlineStart: number;
  underlineEnd: number;
  replaceStart: number;
  replaceEnd: number;
  expression: FormulaExpression;
  bindings: readonly LetBinding[];
  inConcatContext: boolean;
  stepInTarget?: StepInTarget;
};

type EvalFrame = {
  sheetId: string;
  sheetName: string;
  address: CellAddress;
  initialSource: string;
  expressionText: string;
  stepTarget: NextStepTarget | null;
  resultText: string;
};

function isIrreducibleExpression(expr: FormulaExpression): boolean {
  if (
    expr.kind === "number" ||
    expr.kind === "string" ||
    expr.kind === "boolean" ||
    expr.kind === "error" ||
    expr.kind === "omitted" ||
    expr.kind === "array"
  ) {
    return true;
  }
  if (expr.kind === "unary" && expr.operator === "-" && expr.operand.kind === "number") {
    return true;
  }
  if (expr.kind === "function" && normalizeFormulaFunctionName(expr.name) === "LAMBDA") {
    return true;
  }
  return false;
}

function usesIdentifierInReferenceSlot(expr: FormulaExpression, targetUpperName: string): boolean {
  const stack: Array<{ node: FormulaExpression; inRefSlot: boolean }> = [
    { node: expr, inRefSlot: false },
  ];
  while (stack.length) {
    const { node, inRefSlot } = stack.pop()!;
    if (node.kind === "identifier") {
      if (inRefSlot && normalizeLexicalName(node.name) === targetUpperName) return true;
      continue;
    }
    if (node.kind === "unary") {
      stack.push({ node: node.operand, inRefSlot: inRefSlot || node.operator === "@" });
    } else if (node.kind === "binary") {
      const refBinary = inRefSlot || node.operator === " ";
      stack.push({ node: node.left, inRefSlot: refBinary });
      stack.push({ node: node.right, inRefSlot: refBinary });
    } else if (node.kind === "union") {
      for (const area of node.areas) stack.push({ node: area, inRefSlot });
    } else if (node.kind === "call") {
      stack.push({ node: node.callee, inRefSlot: false });
      for (const arg of node.args) stack.push({ node: arg, inRefSlot: false });
    } else if (node.kind === "function") {
      const fnName = normalizeFormulaFunctionName(node.name);
      node.args.forEach((arg, index) => {
        const argRef =
          (index === 0 && REFERENCE_PRESERVING_FIRST_ARG_FUNCTIONS.has(fnName)) ||
          (fnName === "IF" && index >= 1 && inRefSlot);
        stack.push({ node: arg, inRefSlot: argRef });
      });
    }
  }
  return false;
}

function ifConditionBoolean(value: FormulaValue): boolean | null {
  if (isFormulaError(value)) return null;
  if (value === null) return false;
  if (typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value !== 0;
  return null;
}

function formulaValuesEqualScalar(left: FormulaValue, right: FormulaValue): boolean | null {
  if (isFormulaError(left) || isFormulaError(right)) return null;
  if (left === null && right === null) return true;
  if (left === null)
    return formulaValuesEqualScalar(
      typeof right === "number" ? 0 : typeof right === "string" ? "" : false,
      right,
    );
  if (right === null)
    return formulaValuesEqualScalar(
      left,
      typeof left === "number" ? 0 : typeof left === "string" ? "" : false,
    );
  if (typeof left !== typeof right) return false;
  if (typeof left === "string" && typeof right === "string") {
    return left.toLocaleUpperCase("en-US") === right.toLocaleUpperCase("en-US");
  }
  return left === right;
}

function arrayContainsError(
  value: FormulaRuntimeValue,
  predicate: (err: FormulaValue) => boolean,
): boolean {
  if (!isFormulaArray(value)) return predicate(value);
  return value.rows.some((row) => row.some(predicate));
}

function computeFrameState(
  workbook: Workbook,
  frameSheetId: string,
  frameAddress: CellAddress,
  expressionText: string,
  getSheetEvaluator: (targetSheetId: string) => SheetEvaluator,
): { stepTarget: NextStepTarget | null; resultText: string } {
  const parsed = parseFormula(expressionText);
  if (!parsed.ok) {
    return { stepTarget: null, resultText: FORMULA_ERROR_TOKENS.PARSE };
  }

  const root = parsed.ast.expression;
  const spans = buildExpressionSpans(expressionText, root);
  const resolver = createWorkbookFormulaResolver(workbook, frameSheetId, getSheetEvaluator);

  const evaluateNode = (
    expr: FormulaExpression,
    bindings: readonly LetBinding[],
  ): FormulaRuntimeValue => {
    const wrapped = wrapExpressionWithBindings(expressionText, expr, bindings);
    return evaluateFormulaRuntimeAst(wrapped, resolver, {
      dateSystem: workbook.dateSystem,
      address: frameAddress,
    });
  };

  const makeTarget = (
    expr: FormulaExpression,
    bindings: readonly LetBinding[],
    inConcatContext: boolean,
    overrides?: {
      underlineStart?: number;
      underlineEnd?: number;
      stepInTarget?: StepInTarget;
    },
  ): NextStepTarget => {
    const span = spans.get(expr)!;
    return {
      underlineStart: overrides?.underlineStart ?? span.start,
      underlineEnd: overrides?.underlineEnd ?? span.end,
      replaceStart: span.start,
      replaceEnd: span.end,
      expression: expr,
      bindings,
      inConcatContext,
      ...(overrides?.stepInTarget ? { stepInTarget: overrides.stepInTarget } : {}),
    };
  };

  const resolveStepInCell = (
    targetSheetId: string | null,
    targetAddr: CellAddress,
    isSpill: boolean,
  ): StepInTarget | undefined => {
    if (!targetSheetId || !isSheetAddressInBounds(targetAddr)) return undefined;
    const sheet = workbook.sheets.get(targetSheetId);
    const content = sheet?.cells.get(`${targetAddr.row}:${targetAddr.column}`)?.content;
    if (!sheet || content?.kind !== "formula") return undefined;
    return {
      sheetId: targetSheetId,
      sheetName: sheet.name,
      address: { row: targetAddr.row, column: targetAddr.column },
      source: content.formula.source,
      isSpill,
    };
  };

  const findNext = (
    expr: FormulaExpression,
    bindings: readonly LetBinding[],
    unbound: ReadonlySet<string>,
    inConcat: boolean,
    inRefSlot: boolean,
    inFunctionArg: boolean,
  ): NextStepTarget | null => {
    if (isIrreducibleExpression(expr)) return null;

    if (expr.kind === "reference") {
      if (inRefSlot) return null;
      if (expr.reference.endSheetName) {
        return inFunctionArg ? null : makeTarget(expr, bindings, inConcat);
      }
      const targetSheetId = resolveAuditSheetId(workbook, expr.reference.sheetName, frameSheetId);
      const qStart = expr.reference.sheetName
        ? qualifierStartForReference(expressionText, expr.reference.start)
        : expr.reference.start;
      const stepInTarget = resolveStepInCell(targetSheetId, expr.reference, false);
      return makeTarget(expr, bindings, inConcat, {
        underlineStart: qStart,
        underlineEnd: expr.reference.end,
        ...(stepInTarget ? { stepInTarget } : {}),
      });
    }

    if (expr.kind === "spill") {
      if (inRefSlot || expr.reference.endSheetName) return null;
      const targetSheetId = resolveAuditSheetId(workbook, expr.reference.sheetName, frameSheetId);
      const qStart = expr.reference.sheetName
        ? qualifierStartForReference(expressionText, expr.reference.start)
        : expr.reference.start;
      const stepInTarget = resolveStepInCell(targetSheetId, expr.reference, true);
      if (inFunctionArg && targetSheetId) {
        const spillRegion = getSheetEvaluator(targetSheetId).getSpillRegion?.(expr.reference);
        if (spillRegion?.status === "spilled") {
          const rows = spillRegion.range.end.row - spillRegion.range.start.row + 1;
          const cols = spillRegion.range.end.column - spillRegion.range.start.column + 1;
          if (rows * cols > MAX_INLINE_ARRAY_EXPAND_CELLS) return null;
        }
      }
      const span = spans.get(expr)!;
      const innerEnd = Math.min(span.end, expr.reference.end + 1);
      return makeTarget(expr, bindings, inConcat, {
        underlineStart: qStart,
        underlineEnd: expressionText[qStart] === "(" ? span.end : innerEnd,
        ...(stepInTarget ? { stepInTarget } : {}),
      });
    }

    if (
      expr.kind === "range" ||
      expr.kind === "axis-range" ||
      expr.kind === "structured-reference" ||
      expr.kind === "union"
    ) {
      if (inRefSlot || inFunctionArg) return null;
      if (expr.kind === "range") {
        const rows = Math.abs(expr.range.end.row - expr.range.start.row) + 1;
        const cols = Math.abs(expr.range.end.column - expr.range.start.column) + 1;
        if (rows * cols > MAX_INLINE_ARRAY_EXPAND_CELLS) return null;
      }
      if (expr.kind === "axis-range") return null;
      return makeTarget(expr, bindings, inConcat);
    }

    if (expr.kind === "identifier") {
      const upperName = normalizeLexicalName(expr.name);
      if (unbound.has(upperName)) return null;
      for (let i = bindings.length - 1; i >= 0; i -= 1) {
        const binding = bindings[i]!;
        if (isValidLexicalIdentifier(binding.nameExpr) !== upperName) continue;
        if (inRefSlot) return null;
        if (
          binding.valueExpr.kind === "function" &&
          normalizeFormulaFunctionName(binding.valueExpr.name) === "LAMBDA"
        ) {
          return null;
        }
        if (
          binding.valueExpr.kind === "range" ||
          binding.valueExpr.kind === "axis-range" ||
          binding.valueExpr.kind === "structured-reference" ||
          binding.valueExpr.kind === "union"
        ) {
          return null;
        }
        return makeTarget(expr, bindings, inConcat);
      }
      const defined = getDefinedName(workbook, expr.name, frameSheetId);
      if (!defined) {
        return inRefSlot ? null : makeTarget(expr, bindings, inConcat);
      }
      const isSingle =
        defined.reference.start.row === defined.reference.end.row &&
        defined.reference.start.column === defined.reference.end.column;
      if (inRefSlot) return null;
      if (!isSingle && inFunctionArg) return null;
      const stepInTarget = isSingle
        ? resolveStepInCell(defined.reference.sheetId, defined.reference.start, false)
        : undefined;
      return makeTarget(expr, bindings, inConcat, stepInTarget ? { stepInTarget } : undefined);
    }

    if (expr.kind === "unary") {
      if (expr.operator === "@") {
        if (
          expr.operand.kind === "reference" ||
          expr.operand.kind === "range" ||
          expr.operand.kind === "axis-range" ||
          expr.operand.kind === "structured-reference" ||
          expr.operand.kind === "identifier"
        ) {
          return inRefSlot ? null : makeTarget(expr, bindings, inConcat);
        }
        const inner = findNext(expr.operand, bindings, unbound, false, false, false);
        if (inner) return inner;
        return inRefSlot ? null : makeTarget(expr, bindings, inConcat);
      }
      const inner = findNext(expr.operand, bindings, unbound, false, false, false);
      if (inner) return inner;
      return makeTarget(expr, bindings, inConcat);
    }

    if (expr.kind === "binary") {
      if (expr.operator === " ") {
        const leftStep = findNext(expr.left, bindings, unbound, false, true, false);
        if (leftStep) return leftStep;
        const rightStep = findNext(expr.right, bindings, unbound, false, true, false);
        if (rightStep) return rightStep;
        return inRefSlot ? null : makeTarget(expr, bindings, inConcat);
      }
      const isConcat = expr.operator === "&";
      const leftStep = findNext(expr.left, bindings, unbound, isConcat, false, false);
      if (leftStep) return leftStep;
      const rightStep = findNext(expr.right, bindings, unbound, isConcat, false, false);
      if (rightStep) return rightStep;
      return makeTarget(expr, bindings, inConcat);
    }

    if (expr.kind === "call") {
      if (
        !(
          expr.callee.kind === "function" &&
          normalizeFormulaFunctionName(expr.callee.name) === "LAMBDA"
        )
      ) {
        const calleeStep = findNext(expr.callee, bindings, unbound, false, false, false);
        if (calleeStep) return calleeStep;
      }
      for (const arg of expr.args) {
        const argStep = findNext(arg, bindings, unbound, false, false, true);
        if (argStep) return argStep;
      }
      return makeTarget(expr, bindings, inConcat);
    }

    if (expr.kind !== "function") return null;
    const fnName = normalizeFormulaFunctionName(expr.name);

    if (fnName === "ISOMITTED") {
      return makeTarget(expr, bindings, inConcat);
    }

    if (fnName === "LET") {
      if (expr.args.length >= 3 && expr.args.length % 2 === 1) {
        const nextBindings = [...bindings];
        const nextUnbound = new Set(unbound);
        const body = expr.args[expr.args.length - 1]!;
        for (let i = 0; i < expr.args.length - 1; i += 2) {
          const nameExpr = expr.args[i]!;
          const valueExpr = expr.args[i + 1]!;
          const paramName = isValidLexicalIdentifier(nameExpr);
          const preserveBindingRef =
            paramName !== null &&
            (valueExpr.kind === "range" ||
              valueExpr.kind === "axis-range" ||
              valueExpr.kind === "structured-reference" ||
              valueExpr.kind === "union" ||
              (valueExpr.kind === "function" &&
                normalizeFormulaFunctionName(valueExpr.name) === "LAMBDA") ||
              usesIdentifierInReferenceSlot(body, paramName) ||
              expr.args
                .slice(i + 2, -1)
                .some(
                  (later, offset) =>
                    offset % 2 === 1 && usesIdentifierInReferenceSlot(later, paramName),
                ));
          if (!preserveBindingRef) {
            const valStep = findNext(valueExpr, nextBindings, nextUnbound, false, false, false);
            if (valStep) return valStep;
          }
          if (paramName && valueExpr.kind !== "omitted") {
            nextBindings.push({ nameExpr, valueExpr });
            nextUnbound.delete(paramName);
          }
        }
        const bodyStep = findNext(body, nextBindings, nextUnbound, false, inRefSlot, false);
        if (bodyStep) return bodyStep;
        return inRefSlot ? null : makeTarget(expr, bindings, inConcat);
      }
      return makeTarget(expr, bindings, inConcat);
    }

    if (fnName === "IF" && expr.args.length >= 2 && expr.args.length <= 3) {
      const condStep = findNext(expr.args[0]!, bindings, unbound, false, false, false);
      if (condStep) return condStep;
      const condValue = evaluateNode(expr.args[0]!, bindings);
      if (isFormulaArray(condValue)) {
        for (let i = 1; i < expr.args.length; i += 1) {
          const branchStep = findNext(expr.args[i]!, bindings, unbound, false, inRefSlot, true);
          if (branchStep) return branchStep;
        }
      } else {
        const selected = ifConditionBoolean(condValue);
        if (selected === true) {
          const branchStep = findNext(expr.args[1]!, bindings, unbound, false, inRefSlot, true);
          if (branchStep) return branchStep;
        } else if (selected === false && expr.args[2]) {
          const branchStep = findNext(expr.args[2], bindings, unbound, false, inRefSlot, true);
          if (branchStep) return branchStep;
        }
      }
      return inRefSlot ? null : makeTarget(expr, bindings, inConcat);
    }

    if (fnName === "IFS") {
      if (expr.args.length >= 2 && expr.args.length % 2 === 0) {
        let arrayMode = false;
        for (let i = 0; i < expr.args.length; i += 2) {
          const condStep = findNext(expr.args[i]!, bindings, unbound, false, false, false);
          if (condStep) return condStep;
          if (!arrayMode) {
            const condValue = evaluateNode(expr.args[i]!, bindings);
            if (isFormulaArray(condValue)) {
              arrayMode = true;
              const resStep = findNext(
                expr.args[i + 1]!,
                bindings,
                unbound,
                false,
                inRefSlot,
                true,
              );
              if (resStep) return resStep;
              continue;
            }
            const selected = ifConditionBoolean(condValue);
            if (selected === null) break;
            if (selected) {
              const resStep = findNext(
                expr.args[i + 1]!,
                bindings,
                unbound,
                false,
                inRefSlot,
                true,
              );
              if (resStep) return resStep;
              break;
            }
          } else {
            const resStep = findNext(expr.args[i + 1]!, bindings, unbound, false, inRefSlot, true);
            if (resStep) return resStep;
          }
        }
      }
      return inRefSlot ? null : makeTarget(expr, bindings, inConcat);
    }

    if (fnName === "SWITCH" && expr.args.length >= 3) {
      const targetStep = findNext(expr.args[0]!, bindings, unbound, false, false, false);
      if (targetStep) return targetStep;
      const targetVal = evaluateNode(expr.args[0]!, bindings);
      const pairsEnd = expr.args.length % 2 === 0 ? expr.args.length - 1 : expr.args.length;
      const hasDefault = expr.args.length % 2 === 0;
      if (isFormulaArray(targetVal)) {
        for (let i = 1; i < expr.args.length; i += 1) {
          const step = findNext(expr.args[i]!, bindings, unbound, false, false, true);
          if (step) return step;
        }
      } else if (!isFormulaError(targetVal)) {
        let matchedBranch = false;
        for (let i = 1; i < pairsEnd; i += 2) {
          const caseStep = findNext(expr.args[i]!, bindings, unbound, false, false, false);
          if (caseStep) return caseStep;
          const caseVal = evaluateNode(expr.args[i]!, bindings);
          if (isFormulaArray(caseVal)) {
            for (let j = i; j < expr.args.length; j += 1) {
              const step = findNext(expr.args[j]!, bindings, unbound, false, false, true);
              if (step) return step;
            }
            matchedBranch = true;
            break;
          }
          const eq = formulaValuesEqualScalar(caseVal, targetVal);
          if (eq === null) {
            matchedBranch = true;
            break;
          }
          if (eq) {
            const resStep = findNext(expr.args[i + 1]!, bindings, unbound, false, inRefSlot, true);
            if (resStep) return resStep;
            matchedBranch = true;
            break;
          }
        }
        if (!matchedBranch && hasDefault) {
          const defStep = findNext(expr.args[pairsEnd]!, bindings, unbound, false, inRefSlot, true);
          if (defStep) return defStep;
        }
      }
      return inRefSlot ? null : makeTarget(expr, bindings, inConcat);
    }

    if (fnName === "CHOOSE" && expr.args.length >= 2) {
      const idxStep = findNext(expr.args[0]!, bindings, unbound, false, false, false);
      if (idxStep) return idxStep;
      const idxVal = evaluateNode(expr.args[0]!, bindings);
      if (!isFormulaArray(idxVal) && typeof idxVal === "number" && Number.isInteger(idxVal)) {
        if (idxVal >= 1 && idxVal < expr.args.length) {
          const chosenStep = findNext(
            expr.args[idxVal]!,
            bindings,
            unbound,
            false,
            inRefSlot,
            true,
          );
          if (chosenStep) return chosenStep;
        }
      }
      return inRefSlot ? null : makeTarget(expr, bindings, inConcat);
    }

    if ((fnName === "IFERROR" || fnName === "IFNA") && expr.args.length === 2) {
      const valStep = findNext(expr.args[0]!, bindings, unbound, false, inRefSlot, true);
      if (valStep) return valStep;
      const val = evaluateNode(expr.args[0]!, bindings);
      const matchesError =
        fnName === "IFERROR"
          ? arrayContainsError(val, isFormulaError)
          : arrayContainsError(val, (item) => isFormulaError(item) && item.code === "NA");
      if (matchesError) {
        const fallbackStep = findNext(expr.args[1]!, bindings, unbound, false, inRefSlot, true);
        if (fallbackStep) return fallbackStep;
      }
      return inRefSlot ? null : makeTarget(expr, bindings, inConcat);
    }

    if (HIGHER_ORDER_LAMBDA_FUNCTIONS.has(fnName)) {
      for (let i = 0; i < expr.args.length - 1; i += 1) {
        const argStep = findNext(expr.args[i]!, bindings, unbound, false, false, true);
        if (argStep) return argStep;
      }
      return makeTarget(expr, bindings, inConcat);
    }

    for (let i = 0; i < expr.args.length; i += 1) {
      const arg = expr.args[i]!;
      const argRefSlot = i === 0 && REFERENCE_PRESERVING_FIRST_ARG_FUNCTIONS.has(fnName);
      const argStep = findNext(arg, bindings, unbound, false, argRefSlot, true);
      if (argStep) return argStep;
    }

    if (inRefSlot) return null;
    if ((fnName === "INDIRECT" || fnName === "OFFSET") && inFunctionArg) {
      const val = evaluateNode(expr, bindings);
      if (isFormulaArray(val)) {
        const count = val.rows.length * (val.rows[0]?.length ?? 0);
        if (count > MAX_INLINE_ARRAY_EXPAND_CELLS) return null;
      }
    }
    return makeTarget(expr, bindings, inConcat);
  };

  if (isIrreducibleExpression(root)) {
    const val = evaluateNode(root, []);
    const treatNullAsZero = expressionText.trim() === "=0";
    return { stepTarget: null, resultText: formatResultDisplayText(val, treatNullAsZero) };
  }

  const stepTarget = findNext(root, [], new Set(), false, false, false);
  if (!stepTarget) {
    const val = evaluateNode(root, []);
    return { stepTarget: null, resultText: formatResultDisplayText(val, false) };
  }
  return { stepTarget, resultText: "" };
}

/**
 * Creates a step-by-step **Evaluate Formula** session starting at `(sheetId, address)`
 * with the formula `source`. Supports `evaluateNext()`, `stepIn()`, `stepOut()`, and `restart()`.
 */
export function createFormulaEvaluationSession(
  workbook: Workbook,
  sheetId: string,
  address: CellAddress,
  source: string,
  evaluator?: SheetEvaluator,
): FormulaEvaluationSession {
  const sheet = workbook.sheets.get(sheetId);
  const sheetName = sheet?.name ?? "";
  const getSheetEvaluator = createSheetEvaluatorLookup(workbook, sheetId, evaluator);

  const createFrame = (
    targetSheetId: string,
    targetSheetName: string,
    targetAddress: CellAddress,
    frameSource: string,
  ): EvalFrame => {
    const computed =
      workbook.sheets.has(targetSheetId) && isSheetAddressInBounds(targetAddress)
        ? computeFrameState(workbook, targetSheetId, targetAddress, frameSource, getSheetEvaluator)
        : { stepTarget: null, resultText: FORMULA_ERROR_TOKENS.REF };
    return {
      sheetId: targetSheetId,
      sheetName: targetSheetName,
      address: { row: targetAddress.row, column: targetAddress.column },
      initialSource: frameSource,
      expressionText: frameSource,
      stepTarget: computed.stepTarget,
      resultText: computed.resultText,
    };
  };

  let stack: EvalFrame[] = [createFrame(sheetId, sheetName, address, source)];

  const getSnapshot = (): FormulaEvaluationSnapshot => {
    const top = stack[stack.length - 1]!;
    const stackDepth = stack.length - 1;
    const canEvaluate = top.stepTarget !== null;
    const canStepIn = Boolean(top.stepTarget?.stepInTarget);
    const canStepOut = stackDepth > 0;
    const isComplete = stackDepth === 0 && !canEvaluate;
    return {
      expressionText: top.expressionText,
      underlineStart: top.stepTarget?.underlineStart ?? 0,
      underlineEnd: top.stepTarget?.underlineEnd ?? 0,
      resultText: top.resultText,
      isComplete,
      canEvaluate,
      canStepIn,
      canStepOut,
      stackDepth,
      activeLocation: {
        sheetId: top.sheetId,
        sheetName: top.sheetName,
        address: { row: top.address.row, column: top.address.column },
      },
    };
  };

  const replaceStepInFrame = (frame: EvalFrame, target: NextStepTarget): void => {
    const resolver = createWorkbookFormulaResolver(workbook, frame.sheetId, getSheetEvaluator);
    const wrapped = wrapExpressionWithBindings(
      frame.expressionText,
      target.expression,
      target.bindings,
    );
    const value = evaluateFormulaRuntimeAst(wrapped, resolver, {
      dateSystem: workbook.dateSystem,
      address: frame.address,
    });
    const finalValue =
      target.expression.kind === "spill" || isFormulaArray(value) ? value : scalarize(value);
    const replacement = formatFormulaLiteral(finalValue, {
      blankAsEmptyString: target.inConcatContext,
    });
    const nextText = `${frame.expressionText.slice(0, target.replaceStart)}${replacement}${frame.expressionText.slice(target.replaceEnd)}`;
    const nextState = computeFrameState(
      workbook,
      frame.sheetId,
      frame.address,
      nextText,
      getSheetEvaluator,
    );
    frame.expressionText = nextText;
    frame.stepTarget = nextState.stepTarget;
    frame.resultText = nextState.resultText;
    if (
      !nextState.stepTarget &&
      value === null &&
      !target.inConcatContext &&
      nextText.trim() === "=0"
    ) {
      frame.resultText = "0";
    }
  };

  const evaluateNext = (): FormulaEvaluationSnapshot => {
    const top = stack[stack.length - 1]!;
    if (!top.stepTarget) return getSnapshot();
    replaceStepInFrame(top, top.stepTarget);
    return getSnapshot();
  };

  const stepIn = (): FormulaEvaluationSnapshot => {
    const top = stack[stack.length - 1]!;
    const target = top.stepTarget?.stepInTarget;
    if (!target) return getSnapshot();
    stack.push(createFrame(target.sheetId, target.sheetName, target.address, target.source));
    return getSnapshot();
  };

  const stepOut = (): FormulaEvaluationSnapshot => {
    if (stack.length <= 1) return getSnapshot();
    stack.pop();
    const parent = stack[stack.length - 1]!;
    if (parent.stepTarget) replaceStepInFrame(parent, parent.stepTarget);
    return getSnapshot();
  };

  const restart = (): FormulaEvaluationSnapshot => {
    stack = [createFrame(sheetId, sheetName, address, source)];
    return getSnapshot();
  };

  return {
    getSnapshot,
    evaluateNext,
    stepIn,
    stepOut,
    restart,
  };
}
