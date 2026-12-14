import { createFormulaError } from "../types.js";
import type { FormulaFunctionContext, FormulaFunctionDefinition } from "./contracts.js";
import { defineFunction, isOmittedArgument } from "./helpers.js";

export type LambdaBuiltinKind =
  | "LET"
  | "LAMBDA"
  | "ISOMITTED"
  | "MAP"
  | "REDUCE"
  | "SCAN"
  | "BYROW"
  | "BYCOL"
  | "MAKEARRAY";

const LAMBDA_BUILTIN_BY_EVALUATE = new Map<
  FormulaFunctionDefinition["evaluate"],
  LambdaBuiltinKind
>();

function defineLambdaBuiltin(
  kind: LambdaBuiltinKind,
  metadata: FormulaFunctionDefinition["metadata"],
  fallbackEvaluate: FormulaFunctionDefinition["evaluate"] = (context: FormulaFunctionContext) => {
    if (
      context.argumentCount < metadata.minArgs ||
      (metadata.maxArgs !== null && context.argumentCount > metadata.maxArgs)
    ) {
      return createFormulaError("VALUE");
    }
    return createFormulaError("VALUE");
  },
): FormulaFunctionDefinition {
  const definition = defineFunction(metadata, fallbackEvaluate);
  LAMBDA_BUILTIN_BY_EVALUATE.set(definition.evaluate, kind);
  return definition;
}

export function getLambdaBuiltinKind(
  evaluate: FormulaFunctionDefinition["evaluate"] | undefined,
): LambdaBuiltinKind | undefined {
  return evaluate ? LAMBDA_BUILTIN_BY_EVALUATE.get(evaluate) : undefined;
}

export const LAMBDA_FUNCTIONS = [
  defineLambdaBuiltin("LET", {
    name: "LET",
    category: "Logical",
    minArgs: 3,
    maxArgs: null,
    arguments: [{ name: "name1" }, { name: "name_value1" }, { name: "calculation" }],
    lazy: true,
  }),
  defineLambdaBuiltin("LAMBDA", {
    name: "LAMBDA",
    category: "Logical",
    minArgs: 1,
    maxArgs: 254,
    arguments: [{ name: "parameter" }, { name: "calculation" }],
    lazy: true,
  }),
  defineLambdaBuiltin(
    "ISOMITTED",
    {
      name: "ISOMITTED",
      category: "Information",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "argument" }],
      lazy: true,
    },
    (context) => {
      if (context.argumentCount !== 1) return createFormulaError("VALUE");
      return isOmittedArgument(context.evaluateArgument(0));
    },
  ),
  defineLambdaBuiltin("MAP", {
    name: "MAP",
    category: "Logical",
    minArgs: 2,
    maxArgs: null,
    arguments: [{ name: "array1" }, { name: "lambda" }],
    lazy: true,
    arrayResult: true,
  }),
  defineLambdaBuiltin("REDUCE", {
    name: "REDUCE",
    category: "Logical",
    minArgs: 2,
    maxArgs: 3,
    arguments: [{ name: "initial_value", optional: true }, { name: "array" }, { name: "lambda" }],
    lazy: true,
  }),
  defineLambdaBuiltin("SCAN", {
    name: "SCAN",
    category: "Logical",
    minArgs: 2,
    maxArgs: 3,
    arguments: [{ name: "initial_value", optional: true }, { name: "array" }, { name: "lambda" }],
    lazy: true,
    arrayResult: true,
  }),
  defineLambdaBuiltin("BYROW", {
    name: "BYROW",
    category: "Logical",
    minArgs: 2,
    maxArgs: 2,
    arguments: [{ name: "array" }, { name: "lambda" }],
    lazy: true,
    arrayResult: true,
  }),
  defineLambdaBuiltin("BYCOL", {
    name: "BYCOL",
    category: "Logical",
    minArgs: 2,
    maxArgs: 2,
    arguments: [{ name: "array" }, { name: "lambda" }],
    lazy: true,
    arrayResult: true,
  }),
  defineLambdaBuiltin("MAKEARRAY", {
    name: "MAKEARRAY",
    category: "Logical",
    minArgs: 3,
    maxArgs: 3,
    arguments: [{ name: "rows" }, { name: "columns" }, { name: "lambda" }],
    lazy: true,
    arrayResult: true,
  }),
] as const satisfies readonly FormulaFunctionDefinition[];
