import {
  normalizeFormulaFunctionName,
  parseFormula,
  type FormulaExpression,
} from "@sheetcraft/core/formula";

// MS-XLSX 2.2.3 lists these Core-supported functions with an _xlfn. prefix,
// supplemented by LibreOffice's primary OOXML import/export mapping for XMATCH.
// FILTER and SORT also carry the worksheet-only _xlws. namespace. Do not infer
// prefixes for unknown functions or for unprefixed exceptions such as ISO.CEILING.
// https://learn.microsoft.com/en-us/openspecs/office_standards/ms-xlsx/5d1b6d44-6fc1-4ecd-8fef-0b27406cc2bf
// https://github.com/LibreOffice/core/blob/master/formula/inc/core_resource.hrc
const FUTURE_FUNCTIONS = new Set([
  "AGGREGATE",
  "BITAND",
  "BITLSHIFT",
  "BITOR",
  "BITRSHIFT",
  "BITXOR",
  "BYCOL",
  "BYROW",
  "CEILING.MATH",
  "CHOOSECOLS",
  "CHOOSEROWS",
  "CONCAT",
  "DAYS",
  "DBCS",
  "DROP",
  "EXPAND",
  "FLOOR.MATH",
  "FORMULATEXT",
  "HSTACK",
  "IFNA",
  "IFS",
  "ISFORMULA",
  "ISOMITTED",
  "ISOWEEKNUM",
  "LAMBDA",
  "LET",
  "MAKEARRAY",
  "MAP",
  "MAXIFS",
  "MINIFS",
  "MODE.SNGL",
  "NUMBERVALUE",
  "PERCENTILE.EXC",
  "PERCENTILE.INC",
  "PERCENTRANK.EXC",
  "PERCENTRANK.INC",
  "QUARTILE.EXC",
  "QUARTILE.INC",
  "RANDARRAY",
  "RANK.AVG",
  "RANK.EQ",
  "REDUCE",
  "SCAN",
  "SEQUENCE",
  "SHEET",
  "SHEETS",
  "SORTBY",
  "STDEV.P",
  "STDEV.S",
  "SWITCH",
  "TAKE",
  "TEXTAFTER",
  "TEXTBEFORE",
  "TEXTJOIN",
  "TEXTSPLIT",
  "TOCOL",
  "TOROW",
  "UNICHAR",
  "UNICODE",
  "UNIQUE",
  "VAR.P",
  "VAR.S",
  "VSTACK",
  "WRAPCOLS",
  "WRAPROWS",
  "XLOOKUP",
  "XMATCH",
  "XOR",
]);
const WORKSHEET_FUNCTIONS = new Set(["FILTER", "SORT"]);
const NAME_CHARACTER = /[\p{L}\p{N}\p{M}_.$\\?]/u;
const SCOPED_CALL_PATTERN = /(?:_XLFN\.)?(?:LET|LAMBDA)\s*\(/i;

function characterAt(source: string, offset: number): string {
  return String.fromCodePoint(source.codePointAt(offset)!);
}

function functionNamespacePrefix(canonical: string): string {
  return WORKSHEET_FUNCTIONS.has(canonical)
    ? "_xlfn._xlws."
    : FUTURE_FUNCTIONS.has(canonical)
      ? "_xlfn."
      : "";
}

function scanXlsxFormula(formula: string): string {
  const parts: string[] = [];
  let offset = 0;
  let start = 0;
  let previous = "";
  while (offset < formula.length) {
    const character = characterAt(formula, offset);
    if (character === '"' || character === "'" || character === "[") {
      offset += character.length;
      if (character === "[") {
        let depth = 1;
        while (offset < formula.length && depth) {
          const current = formula[offset++]!;
          // Structured-reference headers escape literal brackets with an apostrophe.
          if (current === "'" && (formula[offset] === "[" || formula[offset] === "]")) offset++;
          else if (current === "[") depth++;
          else if (current === "]") depth--;
        }
      } else {
        while (offset < formula.length) {
          if (formula[offset++] !== character) continue;
          if (formula[offset] === character) offset++;
          else break;
        }
      }
      previous = formula[offset - 1]!;
      continue;
    }
    if (!NAME_CHARACTER.test(character)) {
      if (!/\s/.test(character)) previous = character;
      offset += character.length;
      continue;
    }
    const nameStart = offset;
    offset += character.length;
    while (offset < formula.length) {
      const nextCharacter = characterAt(formula, offset);
      if (!NAME_CHARACTER.test(nextCharacter)) break;
      offset += nextCharacter.length;
    }
    const name = formula.slice(nameStart, offset);
    const canonical = name.toUpperCase();
    let next = offset;
    while (next < formula.length && /\s/.test(formula[next]!)) next++;
    // Qualified calls may be user-defined names. Existing function namespaces are
    // part of the scanned name, so an already-prefixed call stays byte-for-byte.
    if (formula[next] === "(" && previous !== "!" && previous !== "]") {
      const prefix = functionNamespacePrefix(canonical);
      if (prefix) {
        parts.push(formula.slice(start, nameStart), prefix);
        start = nameStart;
      }
    }
    previous = formula[offset - 1]!;
  }
  parts.push(formula.slice(start));
  return parts.join("");
}

function bareVariableName(name: string): string {
  return name.replace(/^_xlpm\./i, "").toUpperCase();
}

function hasXlpmPrefix(name: string): boolean {
  return /^_xlpm\./i.test(name);
}

function hasXlfnPrefix(name: string): boolean {
  return /^_xlfn\./i.test(name);
}

function tokenNameOffset(
  astSource: string,
  node: Extract<FormulaExpression, { kind: "identifier" | "function" }>,
): number | null {
  // Parenthesized primaries extend node.start/node.end over enclosing parens.
  let offset = node.start;
  while (offset < node.end && (astSource[offset] === "(" || /\s/.test(astSource[offset]!))) {
    offset += 1;
  }
  return astSource.slice(offset, offset + node.name.length) === node.name ? offset : null;
}

function rewriteScopedXlsxFormula(formula: string): string {
  const parsed = parseFormula(`=${formula}`);
  if (!parsed.ok) return scanXlsxFormula(formula);
  const astSource = parsed.ast.source;
  const insertions: Array<{ offset: number; text: string }> = [];
  const addPrefix = (
    node: Extract<FormulaExpression, { kind: "identifier" | "function" }>,
    prefix: string,
  ) => {
    const offset = tokenNameOffset(astSource, node);
    if (offset !== null) insertions.push({ offset: offset - 1, text: prefix });
  };
  const pending: Array<{ expression: FormulaExpression; scope: ReadonlySet<string> }> = [
    { expression: parsed.ast.expression, scope: new Set() },
  ];
  while (pending.length) {
    const { expression, scope } = pending.pop()!;
    if (expression.kind === "identifier") {
      if (
        !hasXlfnPrefix(expression.name) &&
        scope.has(bareVariableName(expression.name)) &&
        !hasXlpmPrefix(expression.name)
      ) {
        addPrefix(expression, "_xlpm.");
      }
    } else if (expression.kind === "function") {
      const rawName = expression.name;
      if (!hasXlfnPrefix(rawName) && scope.has(bareVariableName(rawName))) {
        if (!hasXlpmPrefix(rawName)) addPrefix(expression, "_xlpm.");
        for (const arg of expression.args) pending.push({ expression: arg, scope });
        continue;
      }
      const canonical = normalizeFormulaFunctionName(rawName);
      if (!hasXlfnPrefix(rawName)) {
        const prefix = functionNamespacePrefix(canonical);
        if (prefix) addPrefix(expression, prefix);
      }
      if (canonical === "LET" && expression.args.length >= 3 && expression.args.length % 2 === 1) {
        const letScope = new Set(scope);
        for (let index = 0; index < expression.args.length - 1; index += 2) {
          const nameArg = expression.args[index]!;
          const valueArg = expression.args[index + 1]!;
          // Each LET value expression sees only prior bindings in this LET.
          pending.push({ expression: valueArg, scope: new Set(letScope) });
          if (nameArg.kind === "identifier") {
            if (!hasXlpmPrefix(nameArg.name)) addPrefix(nameArg, "_xlpm.");
            letScope.add(bareVariableName(nameArg.name));
          } else {
            pending.push({ expression: nameArg, scope: new Set(letScope) });
          }
        }
        pending.push({
          expression: expression.args[expression.args.length - 1]!,
          scope: letScope,
        });
      } else if (canonical === "LAMBDA" && expression.args.length >= 1) {
        const lambdaScope = new Set(scope);
        for (let index = 0; index < expression.args.length - 1; index += 1) {
          const paramArg = expression.args[index]!;
          if (paramArg.kind === "identifier") {
            if (!hasXlpmPrefix(paramArg.name)) addPrefix(paramArg, "_xlpm.");
            lambdaScope.add(bareVariableName(paramArg.name));
          } else {
            pending.push({ expression: paramArg, scope });
          }
        }
        pending.push({
          expression: expression.args[expression.args.length - 1]!,
          scope: lambdaScope,
        });
      } else {
        for (const arg of expression.args) pending.push({ expression: arg, scope });
      }
    } else if (expression.kind === "call") {
      pending.push({ expression: expression.callee, scope });
      for (const arg of expression.args) pending.push({ expression: arg, scope });
    } else if (expression.kind === "unary") {
      pending.push({ expression: expression.operand, scope });
    } else if (expression.kind === "binary") {
      pending.push({ expression: expression.left, scope }, { expression: expression.right, scope });
    } else if (expression.kind === "union") {
      for (const area of expression.areas) pending.push({ expression: area, scope });
    } else if (expression.kind === "array") {
      for (const row of expression.rows)
        for (const item of row) pending.push({ expression: item, scope });
    }
  }
  if (!insertions.length) return formula;
  insertions.sort((left, right) => left.offset - right.offset);
  const parts: string[] = [];
  let cursor = 0;
  for (const insertion of insertions) {
    if (insertion.offset < cursor) continue;
    parts.push(formula.slice(cursor, insertion.offset), insertion.text);
    cursor = insertion.offset;
  }
  parts.push(formula.slice(cursor));
  return parts.join("");
}

/** Add OOXML function markers without changing literal, reference or name text. */
export function xlsxFormula(source: string): string {
  const formula = source.startsWith("=") ? source.slice(1) : source;
  return SCOPED_CALL_PATTERN.test(formula)
    ? rewriteScopedXlsxFormula(formula)
    : scanXlsxFormula(formula);
}
