import type { ExcelDateParts, ExcelDateSystem } from "../date-system.js";
import type {
  FormulaAddress,
  FormulaError,
  FormulaRangeBounds,
  FormulaRuntimeValue,
  FormulaValue,
} from "../types.js";

export type FormulaRangeLookupIndex = Readonly<{
  totalLength: number;
  firstErrorIndex: number;
  firstError: FormulaError | null;
  byNumber: ReadonlyMap<number, number>;
  byText: ReadonlyMap<string, number>;
}>;

export type FormulaRangeEntry = Readonly<{
  address: FormulaAddress;
  value: FormulaValue;
  hidden: boolean;
  filtered: boolean;
  nestedSubtotal: boolean;
}>;

export type FormulaFunctionArgumentMetadata = Readonly<{ name: string; optional?: boolean }>;

/** Runtime-neutral information suitable for formula completion and argument help. */
export type FormulaFunctionMetadata = Readonly<{
  name: string;
  category: string;
  minArgs: number;
  maxArgs: number | null;
  arguments: readonly FormulaFunctionArgumentMetadata[];
  lazy: boolean;
  /** The function can return a dynamic array without an array input. */
  arrayResult?: boolean;
  /** The function depends on volatile state (clock/RNG) and must recompute on workbook changes. */
  volatile?: boolean;
}>;

/** A range area is enumerated in row-major order. getValue uses sheet coordinates. */
export type FormulaRangeAreaArgument = Readonly<{
  values: Iterable<FormulaValue>;
  entries?: Iterable<FormulaRangeEntry>;
  bounds?: FormulaRangeBounds & { sheetName?: string };
  usedBounds?: FormulaRangeBounds;
  getValue?: (row: number, column: number) => FormulaValue;
  getExactLookupIndex?: (
    direction: "column" | "row",
    reverse: boolean,
  ) => FormulaRangeLookupIndex | undefined;
}>;

export type FormulaScalarReferenceArgument = Readonly<{
  kind: "scalar";
  value: FormulaRuntimeValue;
  source: "reference";
  /** Present for a direct cell reference when a function needs its anchor. */
  address?: FormulaAddress & { sheetName?: string };
  getValue?: (row: number, column: number) => FormulaValue;
  entries?: Iterable<FormulaRangeEntry>;
}>;

/** A range is enumerated in row-major order. getValue uses sheet coordinates. */
export type FormulaFunctionArgument =
  | Readonly<{
      kind: "scalar";
      /**
       * An expression argument may produce a dynamic array. Functions that
       * need one value should use `scalar()`; array-aware functions can retain
       * the complete runtime value.
       */
      value: FormulaRuntimeValue;
      source: "literal" | "reference" | "expression" | "omitted";
      /** Present for a direct cell reference when a function needs its anchor. */
      address?: FormulaAddress & { sheetName?: string };
      getValue?: (row: number, column: number) => FormulaValue;
      entries?: Iterable<FormulaRangeEntry>;
    }>
  | (Readonly<{ kind: "range" }> & FormulaRangeAreaArgument)
  | Readonly<{
      kind: "areas";
      areas: readonly FormulaRangeAreaArgument[];
      is3D?: boolean;
      sheetSpanCount?: number;
      values: Iterable<FormulaValue>;
      entries?: Iterable<FormulaRangeEntry>;
      bounds?: undefined;
      getValue?: undefined;
    }>;

export type ResolvedReferenceArgument =
  | FormulaScalarReferenceArgument
  | (Readonly<{ kind: "range" }> & FormulaRangeAreaArgument)
  | Readonly<{
      kind: "areas";
      areas: readonly FormulaRangeAreaArgument[];
      is3D?: boolean;
      sheetSpanCount?: number;
      values: Iterable<FormulaValue>;
      entries?: Iterable<FormulaRangeEntry>;
      bounds?: undefined;
      getValue?: undefined;
    }>;

/** Arguments are evaluated only when the function requests them. */
export type FormulaFunctionContext = Readonly<{
  argumentCount: number;
  evaluateArgument: (index: number) => FormulaFunctionArgument;
  /** Workbook-local calculation options supplied by the evaluator. */
  dateSystem?: ExcelDateSystem;
  /** Clock injection keeps volatile functions deterministic for callers that need it. */
  now?: () => ExcelDateParts;
  address?: FormulaAddress;
  getCellFormula?: (address: FormulaAddress, sheetName?: string) => string | null | undefined;
  getSheetIndex?: (sheetName?: string) => number | null;
  getSheetCount?: () => number;
  get3DSheetNames?: (startSheet: string, endSheet: string) => readonly string[] | null;
  resolveDynamicReference?: (
    refText: string,
    a1: boolean,
    baseAddress?: FormulaAddress,
  ) => ResolvedReferenceArgument | FormulaError;
  resolveOffsetReference?: (
    origin: { sheetName?: string; start: FormulaAddress; end: FormulaAddress },
    rows: number,
    cols: number,
    height?: number,
    width?: number,
  ) => ResolvedReferenceArgument | FormulaError;
}>;

export type FormulaFunctionDefinition = Readonly<{
  metadata: FormulaFunctionMetadata;
  evaluate: (context: FormulaFunctionContext) => FormulaRuntimeValue;
  selectDependencyArguments?: (context: FormulaFunctionContext) => readonly number[];
}>;

export type FormulaFunctionRegistry = Readonly<{
  get: (name: string) => FormulaFunctionDefinition | undefined;
  list: () => readonly FormulaFunctionMetadata[];
}>;
