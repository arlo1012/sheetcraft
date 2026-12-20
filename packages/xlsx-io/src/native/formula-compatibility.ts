import {
  DEFAULT_FORMULA_FUNCTION_REGISTRY,
  getFormulaAst,
  normalizeFormulaFunctionName,
  type FormulaExpression,
} from "@sheetcraft/core/formula";

type FormulaSupportLoss = { kind: "externalReference" } | { kind: "unknownFunction"; name: string };

function hasExternalReference(source: string): boolean {
  if (!source.includes("[") || !source.includes("!")) return false;
  let offset = 0;
  while (offset < source.length) {
    const start = offset;
    const delimiter = source[offset++];
    if (delimiter === '"' || delimiter === "'") {
      while (offset < source.length) {
        if (source[offset++] !== delimiter) continue;
        if (source[offset] === delimiter) offset++;
        else break;
      }
      if (
        delimiter === "'" &&
        source[offset] === "!" &&
        /\[[^[\]\r\n]+\][^[\]\r\n]*$/u.test(source.slice(start + 1, offset - 1))
      )
        return true;
      continue;
    }
    if (delimiter !== "[") continue;
    let depth = 1;
    while (offset < source.length && depth) {
      const current = source[offset++];
      if (current === "'" && (source[offset] === "[" || source[offset] === "]")) offset++;
      else if (current === "[") depth++;
      else if (current === "]") depth--;
    }
    if (
      source[offset - 1] === "]" &&
      !/[\p{L}\p{N}_.\]]/u.test(source[start - 1] ?? "") &&
      /^\[[^[\]\r\n]+\]$/u.test(source.slice(start, offset)) &&
      /^(?:[\p{L}\p{N}_.]+(?::[\p{L}\p{N}_.]+)?)?!/u.test(source.slice(offset))
    )
      return true;
  }
  return false;
}

function bindingName(name: string): string {
  return name.replace(/^_xlpm\./i, "").toUpperCase();
}

/** Find a call unsupported by Core without treating LET/LAMBDA bindings as functions. */
function unknownFunction(source: string): string | undefined {
  if (!source.includes("(")) return undefined;
  const root = getFormulaAst(source)?.expression;
  if (!root) return undefined;
  const pending: Array<{ expression: FormulaExpression; scope: ReadonlySet<string> }> = [
    { expression: root, scope: new Set() },
  ];
  while (pending.length) {
    const { expression, scope } = pending.pop()!;
    function add(expression: FormulaExpression, visible = scope) {
      pending.push({ expression, scope: visible });
    }
    switch (expression.kind) {
      case "function": {
        const { name, args } = expression;
        const local = !/^_xlfn\./i.test(name) && scope.has(bindingName(name));
        if (!local && !DEFAULT_FORMULA_FUNCTION_REGISTRY.get(name)) return name;
        const canonical = local ? undefined : normalizeFormulaFunctionName(name);
        if (canonical === "LET" && args.length >= 3 && args.length % 2 === 1) {
          const bindings = new Set(scope);
          for (let index = 0; index < args.length - 1; index += 2) {
            add(args[index + 1]!, new Set(bindings));
            const binding = args[index]!;
            if (binding.kind === "identifier") bindings.add(bindingName(binding.name));
          }
          add(args[args.length - 1]!, bindings);
        } else if (canonical === "LAMBDA" && args.length >= 1) {
          const bindings = new Set(scope);
          for (const parameter of args.slice(0, -1)) {
            if (parameter.kind === "identifier") bindings.add(bindingName(parameter.name));
          }
          add(args[args.length - 1]!, bindings);
        } else {
          for (const argument of args) add(argument);
        }
        break;
      }
      case "call":
        add(expression.callee);
        for (const argument of expression.args) add(argument);
        break;
      case "unary":
        add(expression.operand);
        break;
      case "binary":
        add(expression.left);
        add(expression.right);
        break;
      case "array":
        for (const row of expression.rows) for (const item of row) add(item);
        break;
      case "union":
        for (const area of expression.areas) add(area);
        break;
    }
  }
  return undefined;
}

export function findFormulaSupportLoss(source: string): FormulaSupportLoss | undefined {
  if (hasExternalReference(source)) return { kind: "externalReference" };
  const name = unknownFunction(source);
  return name !== undefined ? { kind: "unknownFunction", name } : undefined;
}

export function formulaSupportLossLocation(cell: string, loss: FormulaSupportLoss): string {
  return loss.kind === "externalReference"
    ? cell + ".formula.externalReference"
    : cell + ".formula.function[" + loss.name.slice(0, 120) + "]";
}

/** Compare a fixed array with a plain range, optionally combined with a numeric literal. */
export function hasFixedArrayShapeMismatch(source: string, rows: number, columns: number): boolean {
  let expression: FormulaExpression | undefined;
  try {
    expression = getFormulaAst(source.startsWith("=") ? source : `=${source}`)?.expression;
  } catch {
    return false;
  }
  if (expression?.kind === "binary" && expression.operator !== " ") {
    const { left, right } = expression;
    if (left.kind === "number") expression = right;
    else if (right.kind === "number") expression = left;
  }
  if (expression?.kind !== "range") return false;
  const { start, end } = expression.range;
  if (start.sheetName || end.sheetName) return false;
  return (
    Math.abs(end.row - start.row) + 1 !== rows ||
    Math.abs(end.column - start.column) + 1 !== columns
  );
}
