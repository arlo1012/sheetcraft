import { MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from "../sheet-limits.js";
import type { CellAddress, CellRange } from "../workbook.js";
import {
  MAX_MACRO_CELLS,
  macroError,
  parseOfficeMacro,
  type Access,
  type BinaryOperator,
  type Expression,
  type OfficeMacroCell,
  type Reference,
  type Statement,
  type VariableType,
} from "./office-macro-syntax.js";

export { OfficeMacroError, isOfficeMacroNumberFormat } from "./office-macro-syntax.js";
export type { OfficeMacroCell } from "./office-macro-syntax.js";

export type OfficeMacroInput = {
  sheets: readonly {
    name: string;
    regions: readonly {
      row: number;
      column: number;
      values: readonly (readonly OfficeMacroCell[])[];
      writable?: boolean;
    }[];
  }[];
};

type CellLocation = { sheet: string; row: number; column: number };
export type OfficeMacroChange = CellLocation &
  ({ kind: "value"; value: OfficeMacroCell } | { kind: "number-format"; format: string });

const MAX_SHEETS = 32;
const MAX_REGIONS = 128;
const MAX_CELL_TEXT = 32_767;
const MAX_SCOPE_TEXT = 131_072;
const MAX_STEPS = 25_000;
const MAX_ITERATIONS = 1000;
const MAX_VISITS = 10_000;
const MIN_LONG = -2_147_483_648;
const MAX_LONG = 2_147_483_647;

type Cell = { value: OfficeMacroCell; writable: boolean };
type Sheet = { name: string; cells: Map<number, Cell> };
type Variable = { type: VariableType; value: OfficeMacroCell };
type ExpressionValue = OfficeMacroCell | boolean;

function sheetKey(name: string): string {
  return name.toLowerCase();
}
function cellKey(row: number, column: number): number {
  return row * MAX_SHEET_COLUMNS + column;
}

function ordinaryValue(value: unknown): value is OfficeMacroCell {
  return (
    value === null ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

function inputSheets(source: string, input: OfficeMacroInput): Map<string, Sheet> {
  if (!input || !Array.isArray(input.sheets)) macroError(source, "invalid-input");
  if (input.sheets.length > MAX_SHEETS) macroError(source, "limit");
  const sheets = new Map<string, Sheet>();
  let regions = 0;
  let cells = 0;
  let text = 0;
  for (const entry of input.sheets) {
    if (
      !entry ||
      typeof entry.name !== "string" ||
      !entry.name.trim() ||
      !Array.isArray(entry.regions)
    ) {
      macroError(source, "invalid-input");
    }
    if (entry.name.length > 128) macroError(source, "limit");
    const key = sheetKey(entry.name);
    if (sheets.has(key)) macroError(source, "invalid-input");
    const sheet: Sheet = { name: entry.name, cells: new Map() };
    sheets.set(key, sheet);
    regions += entry.regions.length;
    if (regions > MAX_REGIONS) macroError(source, "limit");
    for (const region of entry.regions) {
      if (
        !region ||
        !Number.isSafeInteger(region.row) ||
        !Number.isSafeInteger(region.column) ||
        region.row < 0 ||
        region.column < 0 ||
        !Array.isArray(region.values) ||
        (region.writable !== undefined && typeof region.writable !== "boolean")
      ) {
        macroError(source, "invalid-input");
      }
      const height = region.values.length;
      const firstRow: unknown = region.values[0];
      if (!Array.isArray(firstRow) || !firstRow.length) macroError(source, "invalid-input");
      const width = firstRow.length;
      if (region.row + height > MAX_SHEET_ROWS || region.column + width > MAX_SHEET_COLUMNS) {
        macroError(source, "invalid-input");
      }
      cells += width * height;
      if (cells > MAX_MACRO_CELLS) macroError(source, "limit");
      for (let row = 0; row < height; row += 1) {
        const values: unknown = region.values[row];
        if (!Array.isArray(values) || values.length !== width) macroError(source, "invalid-input");
        for (let column = 0; column < width; column += 1) {
          const value: unknown = Object.getOwnPropertyDescriptor(values, column)?.value;
          const id = cellKey(region.row + row, region.column + column);
          if (!ordinaryValue(value) || sheet.cells.has(id)) macroError(source, "invalid-input");
          if (typeof value === "string") {
            text += value.length;
            if (value.length > MAX_CELL_TEXT || text > MAX_SCOPE_TEXT) macroError(source, "limit");
          }
          sheet.cells.set(id, { value, writable: region.writable === true });
        }
      }
    }
  }
  return sheets;
}

class Planner {
  private readonly variables = new Map<string, Variable>();
  private readonly changes = new Map<string, OfficeMacroChange>();
  private steps = 0;
  private iterations = 0;
  private visits = 0;
  private outputText = 0;

  constructor(
    private readonly source: string,
    private readonly sheets: ReadonlyMap<string, Sheet>,
    types: ReadonlyMap<string, VariableType>,
  ) {
    for (const [name, type] of types) {
      this.variables.set(name, {
        type,
        value: type === "VARIANT" ? null : type === "STRING" ? "" : 0,
      });
    }
  }

  plan(statements: readonly Statement[], access: readonly Access[]): OfficeMacroChange[] {
    for (const { reference, write } of access) {
      const sheet = this.sheet(reference);
      const target = reference.target;
      if (
        target.kind === "range" ||
        (target.row.kind === "literal" && target.column.kind === "literal")
      ) {
        this.visit(sheet, this.bounds(reference), write, reference.offset, () => {});
      }
    }
    this.execute(statements);
    return [...this.changes.values()];
  }

  private fail(code: "limit" | "invalid-result" | "out-of-scope", offset: number): never {
    return macroError(this.source, code, offset);
  }

  private sheet(reference: Reference): Sheet {
    return (
      this.sheets.get(sheetKey(reference.sheet)) ?? this.fail("out-of-scope", reference.sheetOffset)
    );
  }

  private numeric(value: ExpressionValue, offset: number): number {
    if (typeof value !== "number" || !Number.isFinite(value)) this.fail("invalid-result", offset);
    return value;
  }

  private integer(value: ExpressionValue, offset: number): number {
    const number = this.numeric(value, offset);
    if (!Number.isSafeInteger(number)) this.fail("invalid-result", offset);
    return number;
  }

  private bounds(reference: Reference): CellRange {
    const target = reference.target;
    if (target.kind === "range") return target.range;
    const row = this.integer(this.evaluate(target.row), target.row.offset) - 1;
    const column = this.integer(this.evaluate(target.column), target.column.offset) - 1;
    if (row < 0 || row >= MAX_SHEET_ROWS || column < 0 || column >= MAX_SHEET_COLUMNS) {
      this.fail("out-of-scope", reference.offset);
    }
    const address: CellAddress = { row, column };
    return { start: address, end: address };
  }

  private visit(
    sheet: Sheet,
    range: CellRange,
    write: boolean,
    offset: number,
    action: (cell: Cell, row: number, column: number) => void,
  ): void {
    for (let row = range.start.row; row <= range.end.row; row += 1) {
      for (let column = range.start.column; column <= range.end.column; column += 1) {
        if (++this.visits > MAX_VISITS) this.fail("limit", offset);
        const cell = sheet.cells.get(cellKey(row, column));
        if (!cell || (write && !cell.writable)) this.fail("out-of-scope", offset);
        action(cell, row, column);
      }
    }
  }

  private tick(offset: number): void {
    if (++this.steps > MAX_STEPS) this.fail("limit", offset);
  }

  private scalar(value: ExpressionValue, offset: number): OfficeMacroCell {
    if (typeof value === "boolean") this.fail("invalid-result", offset);
    return value;
  }

  private assign(name: string, value: OfficeMacroCell, offset: number): void {
    const variable = this.variables.get(name)!;
    switch (variable.type) {
      case "LONG": {
        const number = this.integer(value, offset);
        if (number < MIN_LONG || number > MAX_LONG) this.fail("invalid-result", offset);
        break;
      }
      case "DOUBLE":
        this.numeric(value, offset);
        break;
      case "STRING":
        if (typeof value !== "string") this.fail("invalid-result", offset);
        break;
      case "VARIANT":
        break;
    }
    variable.value = value;
  }

  private execute(statements: readonly Statement[]): void {
    for (const statement of statements) {
      const { offset } = statement;
      this.tick(offset);
      switch (statement.kind) {
        case "assign":
          this.assign(
            statement.name,
            this.scalar(this.evaluate(statement.expression), offset),
            offset,
          );
          break;
        case "if": {
          const value = this.evaluate(statement.test);
          if (typeof value !== "boolean") this.fail("invalid-result", statement.test.offset);
          this.execute(value ? statement.yes : statement.no);
          break;
        }
        case "for": {
          const start = this.integer(this.evaluate(statement.start), statement.start.offset);
          const end = this.integer(this.evaluate(statement.end), statement.end.offset);
          const step = statement.step
            ? this.integer(this.evaluate(statement.step), statement.step.offset)
            : 1;
          if (step === 0) this.fail("invalid-result", statement.step?.offset ?? offset);
          this.assign(statement.name, start, offset);
          for (let index = start; step > 0 ? index <= end : index >= end;) {
            if (++this.iterations > MAX_ITERATIONS) this.fail("limit", offset);
            this.tick(offset);
            this.execute(statement.body);
            index = this.integer(index + step, offset);
            this.assign(statement.name, index, offset);
          }
          break;
        }
        case "value":
        case "format": {
          const { reference } = statement;
          const sheet = this.sheet(reference);
          const range = this.bounds(reference);
          if (statement.kind === "value") {
            const value = this.scalar(
              this.evaluate(statement.expression),
              statement.expression.offset,
            );
            this.visit(sheet, range, true, reference.offset, (cell, row, column) => {
              cell.value = value;
              this.change(
                { kind: "value", sheet: sheet.name, row, column, value },
                reference.offset,
              );
            });
          } else {
            this.visit(sheet, range, true, reference.offset, (_cell, row, column) => {
              this.change(
                {
                  kind: "number-format",
                  sheet: sheet.name,
                  row,
                  column,
                  format: statement.format,
                },
                reference.offset,
              );
            });
          }
          break;
        }
      }
    }
  }

  private change(change: OfficeMacroChange, offset: number): void {
    const key = JSON.stringify([change.sheet, change.row, change.column, change.kind]);
    const previous = this.changes.get(key);
    if (previous) this.outputText -= this.changeTextLength(previous);
    this.outputText += this.changeTextLength(change);
    if (this.outputText > MAX_SCOPE_TEXT) this.fail("limit", offset);
    this.changes.set(key, change);
  }

  private changeTextLength(change: OfficeMacroChange): number {
    if (change.kind === "number-format") return change.format.length;
    return typeof change.value === "string" ? change.value.length : 0;
  }

  private evaluate(expression: Expression): ExpressionValue {
    const { offset } = expression;
    this.tick(offset);
    switch (expression.kind) {
      case "literal":
        return expression.value;
      case "variable":
        return this.variables.get(expression.name)!.value;
      case "unary": {
        const operand = this.numeric(this.evaluate(expression.argument), offset);
        return expression.operator === "-" ? -operand : operand;
      }
      case "binary":
        return this.binary(
          expression.operator,
          this.evaluate(expression.left),
          this.evaluate(expression.right),
          offset,
        );
      case "cell":
      case "sum": {
        const sheet = this.sheet(expression.reference);
        const range = this.bounds(expression.reference);
        if (expression.kind === "sum") {
          let sum = 0;
          this.visit(sheet, range, false, expression.reference.offset, (cell) => {
            if (typeof cell.value === "number") sum = this.numeric(sum + cell.value, offset);
          });
          return sum;
        }
        let value: OfficeMacroCell = null;
        this.visit(sheet, range, false, expression.reference.offset, (cell) => {
          value = cell.value;
        });
        return value;
      }
    }
  }

  private binary(
    operator: BinaryOperator,
    left: ExpressionValue,
    right: ExpressionValue,
    offset: number,
  ): ExpressionValue {
    if (typeof left === "boolean" || typeof right === "boolean")
      this.fail("invalid-result", offset);
    if (operator === "=") return left === right;
    if (operator === "<>") return left !== right;
    // A blank cell represents VBA Empty in this subset. Null is not a supported literal.
    if (operator === "+" && (left === null || right === null)) return left ?? right ?? 0;
    if (operator === "&") {
      const prefix = String(left ?? "");
      const suffix = String(right ?? "");
      if (prefix.length + suffix.length > MAX_CELL_TEXT) this.fail("limit", offset);
      return prefix + suffix;
    }
    const a = this.numeric(left, offset);
    const b = this.numeric(right, offset);
    switch (operator) {
      case "<":
        return a < b;
      case "<=":
        return a <= b;
      case ">":
        return a > b;
      case ">=":
        return a >= b;
      case "+":
        return this.numeric(a + b, offset);
      case "-":
        return this.numeric(a - b, offset);
      case "*":
        return this.numeric(a * b, offset);
      case "/":
        return this.numeric(a / b, offset);
    }
  }
}

export function planOfficeMacro(source: string, input: OfficeMacroInput): OfficeMacroChange[] {
  const program = parseOfficeMacro(source);
  return new Planner(source, inputSheets(source, input), program.variables).plan(
    program.statements,
    program.access,
  );
}
