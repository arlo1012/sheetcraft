import { getFormulaAst } from "./parser.js";
import { formatFormulaReference, parseFormulaReference } from "./reference-model.js";
import type { FormulaAddress, FormulaExpression, FormulaReference } from "./types.js";
import {
  conditionalFormatFormulaSources,
  mapConditionalFormatFormulas,
} from "../conditional-formatting.js";
import type { CellAddress, Sheet, Workbook } from "../workbook.js";

/** Exact conditional-format formula text retained by sheet-operation inverses. */
export type ConditionalFormatFormulaSource = {
  sheetId: string;
  ruleId: string;
  formulaIndex?: number;
  source: string;
};

function replaceConditionalFormatFormula(
  sheet: Sheet,
  ruleId: string,
  formulaIndex: number,
  source: string,
  replacements: readonly { start: number; end: number; value: string }[],
): void {
  if (!replacements.length) return;
  const rules = sheet.conditionalFormats;
  if (!rules) return;
  const index = rules.findIndex((rule) => rule.id === ruleId);
  const rule = rules[index];
  if (!rule) return;
  let next = source;
  for (const replacement of [...replacements].sort((left, right) => right.start - left.start))
    next = `${next.slice(0, replacement.start)}${replacement.value}${next.slice(replacement.end)}`;
  let currentIndex = 0;
  rules[index] = mapConditionalFormatFormulas(rule, (candidate) =>
    currentIndex++ === formulaIndex && candidate === source ? next : candidate,
  );
}

/** Captures formula conditions on every rule except an optionally removed sheet. */
export function getConditionalFormatFormulaSources(
  workbook: Workbook,
  excludedSheetId?: string,
): ConditionalFormatFormulaSource[] {
  return [...workbook.sheets.values()].flatMap((sheet) =>
    sheet.id === excludedSheetId
      ? []
      : (sheet.conditionalFormats ?? []).flatMap((rule) =>
          conditionalFormatFormulaSources(rule).map((source, formulaIndex) => ({
            sheetId: sheet.id,
            ruleId: rule.id,
            formulaIndex,
            source,
          })),
        ),
  );
}

/** Restores conditional-format formula text without changing rule order or other metadata. */
export function restoreConditionalFormatFormulaSources(
  workbook: Workbook,
  sources: readonly ConditionalFormatFormulaSource[],
): void {
  for (const source of sources) {
    const sheet = workbook.sheets.get(source.sheetId);
    const rules = sheet?.conditionalFormats;
    const index = rules?.findIndex((rule) => rule.id === source.ruleId) ?? -1;
    const rule = index >= 0 ? rules?.[index] : undefined;
    if (!rules || !rule) continue;
    let formulaIndex = 0;
    rules[index] = mapConditionalFormatFormulas(rule, (candidate) =>
      formulaIndex++ === (source.formulaIndex ?? 0) ? source.source : candidate,
    );
  }
}

/** Pure formula-source rewrite shared by cells and calculated-column metadata. */
export function rewriteQualifiedFormulaSource(
  source: string,
  targetSheetName: string,
  transform: ((address: FormulaAddress) => FormulaAddress | null) | null,
): string {
  const targetSheetId = "qualified-target";
  const replacements: Array<{ start: number; end: number; value: string }> = [];
  for (const candidate of qualifiedReferenceCandidates(source)) {
    if (candidate.endSheetName) continue;
    if (candidate.kind === "axis") {
      if (candidate.sheetName.toLowerCase() !== targetSheetName.toLowerCase()) continue;
      if (!transform) {
        replacements.push({ start: candidate.start, end: candidate.end, value: "#REF!" });
        continue;
      }
      const addressFor = (value: number): FormulaAddress =>
        candidate.axis === "row" ? { row: value, column: 0 } : { row: 0, column: value };
      const start = transform(addressFor(candidate.rangeStart));
      const end = transform(addressFor(candidate.rangeEnd));
      if (!start && !end) {
        replacements.push({ start: candidate.start, end: candidate.end, value: "#REF!" });
        continue;
      }
      const startValue = candidate.axis === "row" ? (start ?? end)!.row : (start ?? end)!.column;
      const endValue = candidate.axis === "row" ? (end ?? start)!.row : (end ?? start)!.column;
      const format = (value: number, absolute: boolean) =>
        `${absolute ? "$" : ""}${candidate.axis === "column" ? columnIndexToLabel(value) : value + 1}`;
      const sheetName = targetSheetName;
      replacements.push({
        start: candidate.start,
        end: candidate.end,
        value: `${formatSheetName(sheetName)}!${format(startValue, candidate.startAbsolute)}:${format(endValue, candidate.endAbsolute)}`,
      });
      continue;
    }
    const spill = source[candidate.end - 1] === "#";
    const reference = parseFormulaReference(
      source.slice(candidate.start, candidate.end - (spill ? 1 : 0)),
      {
        currentSheetId: targetSheetId,
        resolveSheetId: (name) =>
          name.toLowerCase() === targetSheetName.toLowerCase() ? targetSheetId : undefined,
        startOffset: candidate.start,
      },
    );
    if (!reference || reference.target.sheetId !== targetSheetId) continue;
    if (!transform) {
      replacements.push({ start: candidate.start, end: candidate.end, value: "#REF!" });
      continue;
    }
    const start = transform(reference.target.range.start);
    const end = transform(reference.target.range.end);
    if (!start || !end) {
      replacements.push({ start: candidate.start, end: candidate.end, value: "#REF!" });
      continue;
    }
    const value = formatFormulaReference(
      { ...reference, target: { sheetId: targetSheetId, range: { start, end } } },
      (id) => (id === targetSheetId ? targetSheetName : undefined),
    );
    if (value)
      replacements.push({
        start: candidate.start,
        end: candidate.end,
        value: `${value}${spill ? "#" : ""}`,
      });
  }

  return applySourceReplacements(source, replacements);
}

function applySourceReplacements(
  source: string,
  replacements: readonly { start: number; end: number; value: string }[],
): string {
  let next = source;
  for (const replacement of [...replacements].sort((left, right) => right.start - left.start))
    next = `${next.slice(0, replacement.start)}${replacement.value}${next.slice(replacement.end)}`;
  return next;
}

function renameQualifiedCandidateReplacements(
  source: string,
  previousName: string,
  nextName: string,
): Array<{ start: number; end: number; value: string }> {
  const previousLower = previousName.toLowerCase();
  const replacements: Array<{ start: number; end: number; value: string }> = [];
  for (const candidate of qualifiedReferenceCandidates(source)) {
    const startMatches = candidate.sheetName.toLowerCase() === previousLower;
    if (!candidate.endSheetName) {
      if (!startMatches) continue;
      replacements.push({
        start: candidate.start,
        end: candidate.end,
        value: `${formatSheetName(nextName)}!${source.slice(candidate.referenceStart, candidate.end)}`,
      });
      continue;
    }
    const endMatches = candidate.endSheetName.toLowerCase() === previousLower;
    if (!startMatches && !endMatches) continue;
    const nextStart = startMatches ? nextName : candidate.sheetName;
    const nextEnd = endMatches ? nextName : candidate.endSheetName;
    replacements.push({
      start: candidate.start,
      end: candidate.end,
      value: `${format3DSheetQualifier(nextStart, nextEnd)}!${source.slice(candidate.referenceStart, candidate.end)}`,
    });
  }
  return replacements;
}

export function renameQualifiedFormulaSource(
  source: string,
  previousName: string,
  nextName: string,
): string {
  return applySourceReplacements(
    source,
    renameQualifiedCandidateReplacements(source, previousName, nextName),
  );
}

/** Rewrites 3D sheet-span references before `deletedSheetId` is removed from `workbook`. */
export function rewrite3DFormulaSourceForDeletedSheet(
  source: string,
  sheetOrder: readonly Sheet[],
  deletedSheetId: string,
): string {
  const deletedIndex = sheetOrder.findIndex((sheet) => sheet.id === deletedSheetId);
  if (deletedIndex < 0) return source;
  const sheetIndexByLower = new Map<string, number>();
  sheetOrder.forEach((sheet, index) => sheetIndexByLower.set(sheet.name.toLowerCase(), index));
  const deletedLower = sheetOrder[deletedIndex]!.name.toLowerCase();
  const replacements: Array<{ start: number; end: number; value: string }> = [];
  for (const candidate of qualifiedReferenceCandidates(source)) {
    if (!candidate.endSheetName) continue;
    const startIndex = sheetIndexByLower.get(candidate.sheetName.toLowerCase());
    const endIndex = sheetIndexByLower.get(candidate.endSheetName.toLowerCase());
    if (startIndex === undefined || endIndex === undefined) {
      if (
        candidate.sheetName.toLowerCase() === deletedLower &&
        candidate.endSheetName.toLowerCase() === deletedLower
      ) {
        replacements.push({ start: candidate.start, end: candidate.end, value: "#REF!" });
      }
      continue;
    }
    if (deletedIndex !== startIndex && deletedIndex !== endIndex) continue;
    if (startIndex === endIndex) {
      replacements.push({ start: candidate.start, end: candidate.end, value: "#REF!" });
      continue;
    }
    const nextStart =
      deletedIndex === startIndex ? startIndex + (startIndex < endIndex ? 1 : -1) : startIndex;
    const nextEnd =
      deletedIndex === endIndex ? endIndex + (endIndex < startIndex ? 1 : -1) : endIndex;
    const refBody = source.slice(candidate.referenceStart, candidate.end);
    const nextQualifier =
      nextStart === nextEnd
        ? formatSheetName(sheetOrder[nextStart]!.name)
        : format3DSheetQualifier(sheetOrder[nextStart]!.name, sheetOrder[nextEnd]!.name);
    replacements.push({
      start: candidate.start,
      end: candidate.end,
      value: `${nextQualifier}!${refBody}`,
    });
  }
  return applySourceReplacements(source, replacements);
}

/** Shifts or collapses 3D references across cells, conditional formats, and calculated columns before sheet deletion. */
export function rewrite3DReferencesForDeletedSheet(
  workbook: Workbook,
  deletedSheetId: string,
): void {
  const sheetOrder = [...workbook.sheets.values()];
  if (!sheetOrder.some((sheet) => sheet.id === deletedSheetId)) return;
  for (const sheet of sheetOrder) {
    if (sheet.id === deletedSheetId) continue;
    for (const [key, cell] of sheet.cells) {
      if (cell.content?.kind !== "formula") continue;
      const source = cell.content.formula.source;
      const next = rewrite3DFormulaSourceForDeletedSheet(source, sheetOrder, deletedSheetId);
      if (next !== source) {
        sheet.cells.set(key, { ...cell, content: { kind: "formula", formula: { source: next } } });
      }
    }
    for (const rule of sheet.conditionalFormats ?? []) {
      for (const [formulaIndex, source] of conditionalFormatFormulaSources(rule).entries()) {
        const next = rewrite3DFormulaSourceForDeletedSheet(source, sheetOrder, deletedSheetId);
        if (next !== source) {
          replaceConditionalFormatFormula(sheet, rule.id, formulaIndex, source, [
            { start: 0, end: source.length, value: next },
          ]);
        }
      }
    }
    for (const table of sheet.tables ?? []) {
      for (const column of table.columns) {
        if (column.calculatedColumnFormula === undefined) continue;
        const next = rewrite3DFormulaSourceForDeletedSheet(
          column.calculatedColumnFormula,
          sheetOrder,
          deletedSheetId,
        );
        if (next !== column.calculatedColumnFormula) column.calculatedColumnFormula = next;
      }
    }
  }
}

/** Rewrites qualified references to one sheet while retaining sparse cell storage. */
export function rewriteQualifiedReferencesForSheet(
  workbook: Workbook,
  targetSheetId: string,
  transform: ((address: FormulaAddress) => FormulaAddress | null) | null,
): void {
  const targetName = workbook.sheets.get(targetSheetId)?.name;
  if (!targetName) return;
  for (const sheet of workbook.sheets.values())
    for (const [key, cell] of sheet.cells) {
      if (cell.content?.kind !== "formula") continue;
      const source = cell.content.formula.source;
      const next = rewriteQualifiedFormulaSource(source, targetName, transform);
      if (next !== source)
        sheet.cells.set(key, { ...cell, content: { kind: "formula", formula: { source: next } } });
    }
}

/** Rewrites qualified sheet references in conditional-format formula conditions. */
export function rewriteConditionalFormatQualifiedReferencesForSheet(
  workbook: Workbook,
  targetSheetId: string,
  transform: ((address: FormulaAddress) => FormulaAddress | null) | null,
): void {
  const sheetsByName = () =>
    [...workbook.sheets.values()].reduce(
      (result, sheet) => result.set(sheet.name.toLowerCase(), sheet.id),
      new Map<string, string>(),
    );
  for (const sheet of workbook.sheets.values()) {
    for (const rule of sheet.conditionalFormats ?? []) {
      for (const [formulaIndex, source] of conditionalFormatFormulaSources(rule).entries()) {
        const replacements: Array<{ start: number; end: number; value: string }> = [];
        for (const candidate of qualifiedReferenceCandidates(source)) {
          if (candidate.endSheetName) continue;
          if (candidate.kind === "axis") {
            if (sheetsByName().get(candidate.sheetName.toLowerCase()) !== targetSheetId) continue;
            if (!transform) {
              replacements.push({ start: candidate.start, end: candidate.end, value: "#REF!" });
              continue;
            }
            const addressFor = (value: number): FormulaAddress =>
              candidate.axis === "row" ? { row: value, column: 0 } : { row: 0, column: value };
            const start = transform(addressFor(candidate.rangeStart));
            const end = transform(addressFor(candidate.rangeEnd));
            if (!start && !end) {
              replacements.push({ start: candidate.start, end: candidate.end, value: "#REF!" });
              continue;
            }
            const startValue =
              candidate.axis === "row" ? (start ?? end)!.row : (start ?? end)!.column;
            const endValue =
              candidate.axis === "row" ? (end ?? start)!.row : (end ?? start)!.column;
            const format = (value: number, absolute: boolean) =>
              `${absolute ? "$" : ""}${candidate.axis === "column" ? columnIndexToLabel(value) : value + 1}`;
            const sheetName = workbook.sheets.get(targetSheetId)?.name;
            if (!sheetName) continue;
            replacements.push({
              start: candidate.start,
              end: candidate.end,
              value: `${formatSheetName(sheetName)}!${format(startValue, candidate.startAbsolute)}:${format(endValue, candidate.endAbsolute)}`,
            });
            continue;
          }
          const reference = parseFormulaReference(source.slice(candidate.start, candidate.end), {
            currentSheetId: sheet.id,
            resolveSheetId: (name) => sheetsByName().get(name.toLowerCase()),
            startOffset: candidate.start,
          });
          if (!reference || reference.target.sheetId !== targetSheetId) continue;
          if (!transform) {
            replacements.push({ start: candidate.start, end: candidate.end, value: "#REF!" });
            continue;
          }
          const start = transform(reference.target.range.start);
          const end = transform(reference.target.range.end);
          if (!start || !end) {
            replacements.push({ start: candidate.start, end: candidate.end, value: "#REF!" });
            continue;
          }
          const value = formatFormulaReference(
            { ...reference, target: { sheetId: targetSheetId, range: { start, end } } },
            (id) => workbook.sheets.get(id)?.name,
          );
          if (value) replacements.push({ start: candidate.start, end: candidate.end, value });
        }
        replaceConditionalFormatFormula(sheet, rule.id, formulaIndex, source, replacements);
      }
    }
  }
}

export function renameQualifiedReferencesForSheet(
  workbook: Workbook,
  previousName: string,
  nextName: string,
): FormulaSource[] {
  const formulaSources: FormulaSource[] = [];
  for (const sheet of workbook.sheets.values()) {
    for (const [key, cell] of sheet.cells) {
      if (cell.content?.kind !== "formula") continue;
      const source = cell.content.formula.source;
      const replacements = renameQualifiedCandidateReplacements(source, previousName, nextName);
      if (replacements.length) {
        formulaSources.push({ sheetId: sheet.id, address: parseCellAddress(key), source });
        replaceFormulaReferences(sheet, key, source, replacements);
      }
    }
  }
  return formulaSources;
}

/** Renames qualified sheet references in conditional-format formula conditions. */
export function renameConditionalFormatQualifiedReferencesForSheet(
  workbook: Workbook,
  previousName: string,
  nextName: string,
): ConditionalFormatFormulaSource[] {
  const sources: ConditionalFormatFormulaSource[] = [];
  for (const sheet of workbook.sheets.values()) {
    for (const rule of sheet.conditionalFormats ?? []) {
      for (const [formulaIndex, source] of conditionalFormatFormulaSources(rule).entries()) {
        const replacements = renameQualifiedCandidateReplacements(source, previousName, nextName);
        if (!replacements.length) continue;
        sources.push({ sheetId: sheet.id, ruleId: rule.id, formulaIndex, source });
        replaceConditionalFormatFormula(sheet, rule.id, formulaIndex, source, replacements);
      }
    }
  }
  return sources;
}

export type FormulaSource = { sheetId: string; address: CellAddress; source: string };

/** Restores only the formula texts transformed by an inverse command. */
export function restoreFormulaSources(
  workbook: Workbook,
  formulaSources: readonly FormulaSource[],
): void {
  for (const formula of formulaSources) {
    const sheet = workbook.sheets.get(formula.sheetId);
    const key = `${formula.address.row}:${formula.address.column}`;
    const cell = sheet?.cells.get(key);
    if (sheet && cell?.content?.kind === "formula") {
      sheet.cells.set(key, {
        ...cell,
        content: { kind: "formula", formula: { source: formula.source } },
      });
    }
  }
}

function parseCellAddress(key: string): CellAddress {
  const [rawRow, rawColumn] = key.split(":");
  return { row: Number(rawRow), column: Number(rawColumn) };
}

type QualifiedReferenceCandidate =
  | {
      kind: "a1";
      start: number;
      end: number;
      referenceStart: number;
      sheetName: string;
      endSheetName?: string;
    }
  | {
      kind: "axis";
      start: number;
      end: number;
      referenceStart: number;
      sheetName: string;
      endSheetName?: string;
      axis: "row" | "column";
      rangeStart: number;
      rangeEnd: number;
      startAbsolute: boolean;
      endAbsolute: boolean;
    };

/**
 * AST spans identify only formula references, so strings and function text are
 * never considered. The reference parser keeps the A1 span after its qualifier;
 * this derives the qualifier's source boundary from that verified reference.
 */
function qualifiedReferenceCandidates(source: string): QualifiedReferenceCandidate[] {
  const ast = getFormulaAst(source);
  if (!ast) return [];
  const candidates: QualifiedReferenceCandidate[] = [];
  const visit = (expression: FormulaExpression): void => {
    if (expression.kind === "reference") {
      add(expression.reference, expression.reference.end);
      return;
    }
    if (expression.kind === "axis-range") {
      if (!expression.range.sheetName) return;
      const start = qualifiedReferenceStart(source, expression.range.startOffset);
      if (start !== null)
        candidates.push({
          kind: "axis",
          start,
          end: expression.range.endOffset,
          referenceStart: expression.range.startOffset,
          sheetName: expression.range.sheetName,
          ...(expression.range.endSheetName ? { endSheetName: expression.range.endSheetName } : {}),
          axis: expression.range.axis,
          rangeStart: expression.range.start,
          rangeEnd: expression.range.end,
          startAbsolute: expression.range.startAbsolute,
          endAbsolute: expression.range.endAbsolute,
        });
      return;
    }
    if (expression.kind === "range") {
      add(expression.range.start, expression.range.end.end);
      return;
    }
    if (expression.kind === "spill") {
      add(expression.reference, expression.end);
      return;
    }
    if (expression.kind === "unary") {
      visit(expression.operand);
      return;
    }
    if (expression.kind === "binary") {
      visit(expression.left);
      visit(expression.right);
      return;
    }
    if (expression.kind === "array") {
      for (const row of expression.rows) for (const item of row) visit(item);
      return;
    }
    if (expression.kind === "call") {
      visit(expression.callee);
      for (const argument of expression.args) visit(argument);
      return;
    }
    if (expression.kind === "union") {
      for (const area of expression.areas) visit(area);
      return;
    }
    if (expression.kind === "function") for (const argument of expression.args) visit(argument);
  };
  const add = (reference: FormulaReference, end: number) => {
    if (!reference.sheetName) return;
    const start = qualifiedReferenceStart(source, reference.start);
    if (start !== null)
      candidates.push({
        kind: "a1",
        start,
        end,
        referenceStart: reference.start,
        sheetName: reference.sheetName,
        ...(reference.endSheetName ? { endSheetName: reference.endSheetName } : {}),
      });
  };
  visit(ast.expression);
  return candidates;
}

function findQuotedPartStart(source: string, endQuotePos: number): number | null {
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
  if (source[endPos - 1] === "'") return findQuotedPartStart(source, endPos - 1);
  let start = endPos;
  while (start > 0 && /[\p{L}\p{N}_.]/u.test(source[start - 1]!)) start -= 1;
  return start < endPos ? start : null;
}

function qualifiedReferenceStart(source: string, referenceStart: number): number | null {
  const bang = referenceStart - 1;
  if (source[bang] !== "!") return null;
  const endPartStart = findSheetPartStart(source, bang);
  if (endPartStart === null) return null;
  if (endPartStart > 0 && source[endPartStart - 1] === ":") {
    const startPartStart = findSheetPartStart(source, endPartStart - 1);
    if (startPartStart !== null) return startPartStart;
  }
  return endPartStart;
}

function columnIndexToLabel(column: number): string {
  let value = column + 1;
  let label = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    value = Math.floor((value - 1) / 26);
  }
  return label;
}

function formatSheetName(name: string): string {
  return /^[\p{L}\p{N}_.]+$/u.test(name) ? name : `'${name.replaceAll("'", "''")}'`;
}

function format3DSheetQualifier(startName: string, endName: string): string {
  const needsQuotes =
    !/^[\p{L}\p{N}_.]+$/u.test(startName) || !/^[\p{L}\p{N}_.]+$/u.test(endName);
  if (!needsQuotes) return `${startName}:${endName}`;
  return `'${startName.replaceAll("'", "''")}:${endName.replaceAll("'", "''")}'`;
}

function replaceFormulaReferences(
  sheet: Sheet,
  key: string,
  source: string,
  replacements: readonly { start: number; end: number; value: string }[],
): void {
  if (!replacements.length) return;
  let next = source;
  for (const replacement of [...replacements].sort((left, right) => right.start - left.start))
    next = `${next.slice(0, replacement.start)}${replacement.value}${next.slice(replacement.end)}`;
  sheet.cells.set(key, {
    ...sheet.cells.get(key)!,
    content: { kind: "formula", formula: { source: next } },
  });
}
