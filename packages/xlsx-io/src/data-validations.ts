import { parseFormulaReference } from "@sheetcraft/core/formula";
import type { CellRange, SheetDataValidation } from "@sheetcraft/core/workbook";
import { cellAddressLabel, rangesIntersect } from "./codec-shared.js";
import { appendNativeWorksheetExtension } from "./native/worksheet-order.js";
import { xlsxFormula } from "./native/writer-formulas.js";
import {
  parseWorksheetXml,
  splitXmlName,
  worksheetXmlAttribute as attribute,
  worksheetXmlChildren as children,
  type WorksheetXmlElement as Element,
} from "./native/worksheet-xml.js";
import { escapeXml as encodeXml } from "./xml-text.js";

export type XlsxDataValidation = Omit<SheetDataValidation, "id">;

const VALIDATION_EXTENSION = "{CCE6A557-97BC-4B89-ADB6-D9C93CAAB3DF}";
const X14_NS = "http://schemas.microsoft.com/office/spreadsheetml/2009/9/main";
const XM_NS = "http://schemas.microsoft.com/office/excel/2006/main";
const REVISION_NS = "http://schemas.microsoft.com/office/spreadsheetml/2014/revision";
const VALIDATION_TYPES = /^(whole|decimal|list|date|time|textLength|custom)$/;
const OPERATORS =
  /^(between|notBetween|equal|notEqual|greaterThan|lessThan|greaterThanOrEqual|lessThanOrEqual)$/;
const ALERT_STYLES = /^(stop|warning|information)$/;
const RULE_ATTRIBUTES = new Set([
  "type",
  "operator",
  "allowBlank",
  "showDropDown",
  "showInputMessage",
  "showErrorMessage",
  "errorStyle",
  "errorTitle",
  "error",
  "promptTitle",
  "prompt",
  "imeMode",
]);
const STANDARD_RULE_ATTRIBUTES = new Set([...RULE_ATTRIBUTES, "sqref"]);
const NO_ATTRIBUTES = new Set<string>();
type ReadResult = { values: XlsxDataValidation[]; unsupported: boolean };
const empty = (): ReadResult => ({ values: [], unsupported: false });

function text(element: Element): string {
  return String(element.node["#text"] ?? "");
}

function hasUnmodeledAttributes(
  element: Element,
  allowed: ReadonlySet<string>,
  ignoreRevisionId = false,
): boolean {
  return Object.keys(element.node).some((key) => {
    if (!key.startsWith("@_") || key === "@_xmlns" || key.startsWith("@_xmlns:")) return false;
    const [prefix, name] = splitXmlName(key.slice(2));
    if (!prefix) return !allowed.has(name);
    return !(ignoreRevisionId && name === "uid" && element.bindings.get(prefix) === REVISION_NS);
  });
}

function literalText(element: Element): string | undefined {
  return !children(element).length && !hasUnmodeledAttributes(element, NO_ATTRIBUTES)
    ? text(element)
    : undefined;
}

function readInlineList(formula: string): string[] | undefined {
  if (!/^"(?:[^"]|"")*"$/.test(formula)) return undefined;
  return formula
    .slice(1, -1)
    .split(",")
    .map((value) => value.replaceAll('""', '"'));
}

function asBoolean(value: string | undefined): boolean {
  return /^(1|true)$/i.test(value?.trim() ?? "");
}

/** Resolve the grammar without depending on a live workbook or rewriting its source text. */
function validationReference(formula: string) {
  return parseFormulaReference(formula.trim().replace(/^=/, ""), {
    currentSheetId: "worksheet",
    resolveSheetId: (sheetName) => sheetName,
  });
}

function readRule(element: Element, extended: boolean): ReadResult {
  const result = empty();
  const type = attribute(element, "type") as XlsxDataValidation["type"] | undefined;
  const operator = attribute(element, "operator") as XlsxDataValidation["operator"];
  if (
    !type ||
    !VALIDATION_TYPES.test(type) ||
    (extended && type !== "list") ||
    (operator !== undefined && !OPERATORS.test(operator))
  )
    return { values: [], unsupported: true };

  const allowedAttributes = extended ? RULE_ATTRIBUTES : STANDARD_RULE_ATTRIBUTES;
  result.unsupported =
    hasUnmodeledAttributes(element, allowedAttributes, true) || Boolean(text(element).trim());
  const imeMode = attribute(element, "imeMode");
  if (imeMode && imeMode !== "noControl") result.unsupported = true;

  const ruleChildren = children(element);
  function readChild(
    name: string,
    namespace: string | undefined,
    readValue: (child: Element) => string | undefined,
  ) {
    const matches = ruleChildren.filter(
      (child) => child.name === name && child.namespace === namespace,
    );
    if (!matches.length) return undefined;
    const value = matches.length === 1 ? readValue(matches[0]!) : undefined;
    if (value === undefined) result.unsupported = true;
    return value;
  }
  if (
    ruleChildren.some(
      ({ name, namespace }) =>
        !(
          (namespace === element.namespace && (name === "formula1" || name === "formula2")) ||
          (extended && namespace === XM_NS && name === "sqref")
        ),
    )
  )
    result.unsupported = true;

  const readFormula = extended
    ? (wrapper: Element) => {
        const [formula, ...extra] = children(wrapper);
        if (
          formula?.name !== "f" ||
          formula.namespace !== XM_NS ||
          extra.length ||
          text(wrapper).trim() ||
          hasUnmodeledAttributes(wrapper, NO_ATTRIBUTES)
        )
          return undefined;
        return literalText(formula);
      }
    : literalText;
  const formula1 = readChild("formula1", element.namespace, readFormula);
  const formula2 = readChild("formula2", element.namespace, readFormula);
  // An omitted operator still enforces an interval in a two-bound native rule.
  const comparison =
    operator ??
    (type !== "list" && type !== "custom" && formula1 && formula2 ? "between" : undefined);
  const list = type === "list" && formula1 !== undefined ? readInlineList(formula1) : undefined;
  if (
    extended &&
    (!formula1 || (!list && !validationReference(formula1)) || formula2 !== undefined)
  )
    return { values: [], unsupported: true };

  const sqref = extended ? readChild("sqref", XM_NS, literalText) : attribute(element, "sqref");
  const ranges = sqref?.match(/\S+/g) ?? [];
  if (!ranges.length) result.unsupported = true;
  const errorStyle = attribute(element, "errorStyle") as XlsxDataValidation["errorStyle"];
  if (errorStyle !== undefined && !ALERT_STYLES.test(errorStyle)) result.unsupported = true;
  const allowBlank = attribute(element, "allowBlank");
  const showDropDown = attribute(element, "showDropDown");
  const showInput = attribute(element, "showInputMessage");
  const showError = attribute(element, "showErrorMessage");
  if (
    [allowBlank, showDropDown, showInput, showError].some(
      (flag) => flag !== undefined && !/^(0|1|true|false)$/i.test(flag.trim()),
    )
  )
    result.unsupported = true;
  const promptTitle = attribute(element, "promptTitle");
  const prompt = attribute(element, "prompt");
  const errorTitle = attribute(element, "errorTitle");
  const error = attribute(element, "error");
  for (const address of ranges) {
    const reference = validationReference(address);
    if (!reference || reference.source.sheetName !== null || address.startsWith("=")) {
      result.unsupported = true;
      continue;
    }
    result.values.push({
      range: normalizedRange(reference.target.range),
      type,
      ...(comparison ? { operator: comparison } : {}),
      ...(list ? { list } : formula1 !== undefined ? { formula1 } : {}),
      ...(formula2 !== undefined ? { formula2 } : {}),
      allowBlank: asBoolean(allowBlank),
      ...(showDropDown !== undefined ? { showDropdown: !asBoolean(showDropDown) } : {}),
      ...(showInput !== undefined ? { showInput: asBoolean(showInput) } : {}),
      ...(promptTitle ? { promptTitle } : {}),
      ...(prompt ? { prompt } : {}),
      // Core's omitted error-alert default is true. The OOXML default is false.
      showError: asBoolean(showError),
      ...(errorStyle && ALERT_STYLES.test(errorStyle) ? { errorStyle } : {}),
      ...(errorTitle ? { errorTitle } : {}),
      ...(error ? { error } : {}),
    });
  }
  return result;
}

function readContainer(container: Element, extended: boolean, result: ReadResult): void {
  const rules = children(container);
  function omittedContainerSetting(name: string): boolean {
    const value = attribute(container, name);
    return (
      value !== undefined &&
      (name === "disablePrompts" ? value !== "0" && value !== "false" : value !== "0")
    );
  }
  if (
    hasUnmodeledAttributes(container, new Set(["count", "disablePrompts", "xWindow", "yWindow"])) ||
    text(container).trim() ||
    ["disablePrompts", "xWindow", "yWindow"].some(omittedContainerSetting)
  )
    result.unsupported = true;
  for (const rule of rules) {
    if (rule.name !== "dataValidation" || rule.namespace !== container.namespace) {
      result.unsupported = true;
      continue;
    }
    const decoded = readRule(rule, extended);
    for (const value of decoded.values) result.values.push(value);
    result.unsupported ||= decoded.unsupported;
  }
}

function comparableRule(rule: XlsxDataValidation): string {
  const reference = rule.formula1 ? validationReference(rule.formula1)?.source : undefined;
  function coordinates(point: NonNullable<typeof reference>["startReference"]) {
    return [point.row, point.column, point.rowAbsolute, point.columnAbsolute];
  }
  const formula1 = reference
    ? [
        reference.sheetName?.toLowerCase(),
        coordinates(reference.startReference),
        coordinates(reference.endReference ?? reference.startReference),
      ]
    : rule.formula1;
  return JSON.stringify([
    rule.type,
    rule.type === "list" ? undefined : rule.operator,
    formula1,
    rule.formula2,
    rule.list,
    rule.allowBlank,
    rule.showInput ?? false,
    rule.showDropdown ?? true,
    rule.showError ?? true,
    rule.promptTitle || undefined,
    rule.prompt || undefined,
    rule.errorStyle ?? "stop",
    rule.errorTitle || undefined,
    rule.error || undefined,
  ]);
}

function conflictingOverlap(left: XlsxDataValidation, right: XlsxDataValidation): boolean {
  return rangesIntersect(left.range, right.range) && comparableRule(left) !== comparableRule(right);
}

function firstRuleByRange(rules: readonly XlsxDataValidation[]): Map<string, XlsxDataValidation> {
  const byRange = new Map<string, XlsxDataValidation>();
  for (const rule of rules) {
    const range = rangeReference(rule.range, true);
    if (!byRange.has(range)) byRange.set(range, rule);
  }
  return byRange;
}

export function readXlsxDataValidations(xml: string): ReadResult {
  if (!/dataValidations|CCE6A557-97BC-4B89-ADB6-D9C93CAAB3DF/i.test(xml)) return empty();
  const root = parseWorksheetXml(xml);
  if (!root) return empty();
  const ordinary = empty();
  const extended = empty();
  for (const child of children(root)) {
    if (child.namespace !== root.namespace) continue;
    if (child.name === "dataValidations") readContainer(child, false, ordinary);
    if (child.name !== "extLst") continue;
    for (const extension of children(child)) {
      if (extension.name !== "ext" || extension.namespace !== root.namespace) continue;
      const containers = children(extension);
      const isValidation = attribute(extension, "uri")?.toUpperCase() === VALIDATION_EXTENSION;
      const recognized = containers.filter(
        ({ name, namespace }) => name === "dataValidations" && namespace === X14_NS,
      );
      if (!isValidation && !recognized.length) continue;
      if (
        !isValidation ||
        recognized.length !== 1 ||
        recognized.length !== containers.length ||
        hasUnmodeledAttributes(extension, new Set(["uri"])) ||
        text(extension).trim()
      )
        extended.unsupported = true;
      if (isValidation) {
        for (const container of recognized) readContainer(container, true, extended);
      }
    }
  }
  const values = [...ordinary.values];
  let unsupported = ordinary.unsupported || extended.unsupported;
  if (!extended.values.length) return { values, unsupported };
  const byRange = firstRuleByRange(values);
  for (const rule of extended.values) {
    const range = rangeReference(rule.range, true);
    const fallback = byRange.get(range);
    if (fallback) {
      if (comparableRule(fallback) !== comparableRule(rule)) unsupported = true;
      continue;
    }
    // Keep the original ranges when only part of the extended rule overlaps.
    // Core applies the earlier ordinary rule to the shared cells.
    if (!unsupported && ordinary.values.some((candidate) => conflictingOverlap(candidate, rule)))
      unsupported = true;
    values.push(rule);
    byRange.set(range, rule);
  }
  return { values, unsupported };
}

function normalizedRange(range: CellRange): CellRange {
  const { start, end } = range;
  if (start.row <= end.row && start.column <= end.column) return range;
  return {
    start: { row: Math.min(start.row, end.row), column: Math.min(start.column, end.column) },
    end: { row: Math.max(start.row, end.row), column: Math.max(start.column, end.column) },
  };
}

function rangeReference(range: CellRange, extended: boolean): string {
  const start = cellAddressLabel(range.start.row, range.start.column);
  const end = cellAddressLabel(range.end.row, range.end.column);
  return extended && start === end ? start : `${start}:${end}`;
}

function usesValidationExtension(rule: XlsxDataValidation, sheetName: string | undefined): boolean {
  if (rule.type !== "list" || rule.list || !rule.formula1 || rule.formula2 !== undefined)
    return false;
  const source = validationReference(rule.formula1)?.source.sheetName;
  return Boolean(source && source.toLowerCase() !== sheetName?.toLowerCase());
}

export function hasXlsxDataValidationExportLoss(
  rules: readonly XlsxDataValidation[],
  sheetName: string,
): boolean {
  const ordinary: XlsxDataValidation[] = [];
  const extended: { rule: XlsxDataValidation; ordinaryBefore: number }[] = [];
  for (const rule of rules) {
    if (rule.type === "list" && rule.list?.some((item) => item.includes(","))) return true;
    const range = normalizedRange(rule.range);
    const normalized = range === rule.range ? rule : { ...rule, range };
    if (usesValidationExtension(rule, sheetName))
      extended.push({ rule: normalized, ordinaryBefore: ordinary.length });
    else ordinary.push(normalized);
  }
  if (!extended.length) return false;

  const byRange = firstRuleByRange(ordinary);
  for (const { rule, ordinaryBefore } of extended) {
    const range = rangeReference(rule.range, true);
    const fallback = byRange.get(range);
    if (fallback && comparableRule(fallback) !== comparableRule(rule)) return true;
    if (!fallback) byRange.set(range, rule);
    // The reader puts ordinary rules first. A later ordinary rule can overtake
    // an extended rule on the part of their targets they share.
    for (let index = ordinaryBefore; index < ordinary.length; index++) {
      if (conflictingOverlap(ordinary[index]!, rule)) return true;
    }
  }
  return false;
}

function validationXml(validation: XlsxDataValidation, extended: boolean): string {
  const reference = rangeReference(validation.range, extended);
  const attributes = [
    `type="${validation.type}"`,
    validation.operator && validation.type !== "list" && validation.type !== "custom"
      ? `operator="${validation.operator}"`
      : "",
    validation.allowBlank ? 'allowBlank="1"' : "",
    validation.showDropdown === undefined
      ? ""
      : `showDropDown="${validation.showDropdown ? 0 : 1}"`,
    validation.showInput === undefined ? "" : `showInputMessage="${Number(validation.showInput)}"`,
    validation.promptTitle ? `promptTitle="${encodeXml(validation.promptTitle)}"` : "",
    validation.prompt ? `prompt="${encodeXml(validation.prompt)}"` : "",
    `showErrorMessage="${validation.showError !== false ? 1 : 0}"`,
    validation.errorStyle ? `errorStyle="${validation.errorStyle}"` : "",
    validation.errorTitle ? `errorTitle="${encodeXml(validation.errorTitle)}"` : "",
    validation.error ? `error="${encodeXml(validation.error)}"` : "",
    extended ? "" : `sqref="${reference}"`,
  ]
    .filter(Boolean)
    .join(" ");
  const formula1 =
    validation.type === "list" && validation.list
      ? `"${validation.list.map((value) => value.replaceAll('"', '""')).join(",")}"`
      : validation.formula1 === undefined
        ? undefined
        : xlsxFormula(validation.formula1);
  const formula2 = validation.formula2 === undefined ? undefined : xlsxFormula(validation.formula2);
  function formulaElement(number: 1 | 2, formula: string | undefined): string {
    if (formula === undefined) return "";
    const encoded = encodeXml(formula);
    return extended
      ? `<x14:formula${number}><xm:f>${encoded}</xm:f></x14:formula${number}>`
      : `<formula${number}>${encoded}</formula${number}>`;
  }
  const tag = extended ? "x14:dataValidation" : "dataValidation";
  const target = extended ? `<xm:sqref>${reference}</xm:sqref>` : "";
  return `<${tag} ${attributes}>${formulaElement(1, formula1)}${formulaElement(2, formula2)}${target}</${tag}>`;
}

export function writeXlsxDataValidations(
  xml: string,
  validations: readonly XlsxDataValidation[],
  sheetName: string | undefined,
): string {
  const ordinary: string[] = [];
  const extended: string[] = [];
  for (const validation of validations) {
    const crossSheet = usesValidationExtension(validation, sheetName);
    (crossSheet ? extended : ordinary).push(validationXml(validation, crossSheet));
  }
  if (ordinary.length) {
    const container =
      '<dataValidations count="' +
      ordinary.length +
      '">' +
      ordinary.join("") +
      "</dataValidations>";
    const existing = /<dataValidations\b[^>]*(?:\/>|>[\s\S]*?<\/dataValidations>)/i;
    const after = /<autoFilter\b/i.test(xml)
      ? /<autoFilter\b[^>]*(?:\/>|>[\s\S]*?<\/autoFilter>)/i
      : /<sheetData\b[^>]*(?:\/>|>[\s\S]*?<\/sheetData>)/i;
    xml = existing.test(xml)
      ? xml.replace(existing, () => container)
      : xml.replace(after, (match) => match + container);
  }
  if (extended.length) {
    const extension =
      '<ext uri="' +
      VALIDATION_EXTENSION +
      '" xmlns:x14="' +
      X14_NS +
      '">' +
      '<x14:dataValidations xmlns:xm="' +
      XM_NS +
      '" count="' +
      extended.length +
      '">' +
      extended.join("") +
      "</x14:dataValidations></ext>";
    xml = appendNativeWorksheetExtension(xml, extension);
  }
  return xml;
}
