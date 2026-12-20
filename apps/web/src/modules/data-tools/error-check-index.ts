import {
  createCellKey,
  type CellAddress,
  type Sheet,
  type SheetEvaluator,
  type Workbook,
} from "@sheetcraft/core/workbook";
import type { ErrorCheckSettings } from "./duplicate-error-preferences";
import {
  collectSheetErrorIssues,
  ERROR_CHECK_KIND_TO_SETTING,
  parseCellKey,
  pickPrimaryErrorCheckKind,
  type ErrorCheckIssue,
  type ErrorCheckKind,
} from "./error-check-rules";

export type ReadErrorCheckMutationDelta = (
  sheetId: string,
  fromRevision: number,
  toRevision: number,
) =>
  | {
      full: boolean;
      nonCellChanged: boolean;
      changedCells: readonly CellAddress[];
      changedFormulaCells?: readonly CellAddress[];
    }
  | undefined;

type ErrorCheckMutationDelta = NonNullable<ReturnType<ReadErrorCheckMutationDelta>>;
const MAX_INCREMENTAL_ADDRESSES = 4_096;
const FORMULA_NEIGHBOR_OFFSETS = [-2, -1, 1, 2];

/** These checks share no cacheable local dependency boundary with workbook recalculation. */
function supportsLocalDiagnostics(
  workbook: Workbook,
  sheet: Sheet,
  includeEmptyReferences: boolean,
) {
  return (
    workbook.calculation.mode === "automatic" &&
    !workbook.calculation.iterative &&
    !sheet.duplicateRules?.some((rule) => rule.kind === "reject") &&
    !sheet.dataValidations?.length &&
    !sheet.tables?.length &&
    !includeEmptyReferences
  );
}

/**
 * Large sheets share the same rules between the active cell and visible canvas
 * cells. Keep only a bounded set of results for this display revision.
 */
export function createGridErrorLookup(
  workbook: Workbook,
  sheet: Sheet,
  getEvaluator: () => SheetEvaluator,
  settings: ErrorCheckSettings,
) {
  if (
    sheet.cells.size <= MAX_INCREMENTAL_ADDRESSES ||
    !supportsLocalDiagnostics(workbook, sheet, settings.formulaRefersToEmpty)
  )
    return;

  const evaluator = getEvaluator();
  const seen = new Map<string, ErrorCheckKind | undefined>();
  function get(key: string) {
    if (!settings.enabled) return;
    if (seen.has(key)) return seen.get(key);
    if (!sheet.cells.has(key)) return;
    const issues = collectSheetErrorIssues(workbook, sheet, evaluator, {
      addresses: [parseCellKey(key)],
      includeEmptyReferences: false,
    }).filter(({ kind }) => settings[ERROR_CHECK_KIND_TO_SETTING[kind]]);
    const kind = issues.length ? pickPrimaryErrorCheckKind(issues) : undefined;
    if (seen.size >= MAX_INCREMENTAL_ADDRESSES) seen.clear();
    seen.set(key, kind);
    return kind;
  }
  return { get, has: (key: string) => get(key) !== undefined };
}

function groupIssues(issues: readonly ErrorCheckIssue[]): Map<string, ErrorCheckIssue[]> {
  const grouped = new Map<string, ErrorCheckIssue[]>();
  for (const issue of issues) {
    const key = createCellKey(issue.address);
    const existing = grouped.get(key);
    if (existing) existing.push(issue);
    else grouped.set(key, [issue]);
  }
  return grouped;
}

/**
 * Adjacent cells outside a formula's range influence its omission warning,
 * even though they aren't calculation precedents.
 */
class OmissionDependencies {
  private readonly candidates = new Map<string, ReadonlySet<string>>();
  private readonly owners = new Map<string, Map<string, CellAddress>>();
  private hasFormulas = false;

  record(address: CellAddress, candidateKeys: readonly string[]): void {
    this.hasFormulas = true;
    if (!candidateKeys.length) return;
    const owner = createCellKey(address);
    const candidates = new Set(candidateKeys);
    this.candidates.set(owner, candidates);
    for (const candidate of candidates) {
      let owners = this.owners.get(candidate);
      if (!owners) {
        owners = new Map();
        this.owners.set(candidate, owners);
      }
      owners.set(owner, address);
    }
  }

  forget(owner: string): void {
    for (const candidate of this.candidates.get(owner) ?? []) {
      const owners = this.owners.get(candidate)!;
      owners.delete(owner);
      if (!owners.size) this.owners.delete(candidate);
    }
    this.candidates.delete(owner);
  }

  collectAffected(
    sheet: Sheet,
    delta: ErrorCheckMutationDelta,
  ): Map<string, CellAddress> | undefined {
    const formulaCells = delta.changedFormulaCells;
    // When no formulas existed in the previous scan, a batch that still has
    // none at any modified address cannot introduce a calculation dependency.
    if (
      formulaCells === undefined &&
      (this.hasFormulas ||
        delta.changedCells.some(
          (address) => sheet.cells.get(createCellKey(address))?.content?.kind === "formula",
        ))
    )
      return undefined;
    if (delta.changedCells.length + (formulaCells?.length ?? 0) > MAX_INCREMENTAL_ADDRESSES)
      return undefined;

    const affected = new Map<string, CellAddress>();
    function add(address: CellAddress) {
      affected.set(createCellKey(address), address);
    }
    for (const group of [delta.changedCells, formulaCells ?? []]) {
      for (const address of group) {
        add(address);
        const owners = this.owners.get(createCellKey(address));
        if (owners) {
          for (const [key, owner] of owners) {
            affected.set(key, owner);
            if (affected.size > MAX_INCREMENTAL_ADDRESSES) return undefined;
          }
        }
      }
    }
    if (!this.hasFormulas) return affected;

    // Formula-source consistency compares cells at most two positions away.
    // A changed result alone can't change a neighbor's source consistency.
    function addFormula(row: number, column: number) {
      const address = { row, column };
      const key = createCellKey(address);
      if (!affected.has(key) && sheet.cells.get(key)?.content?.kind === "formula")
        affected.set(key, address);
    }
    for (const { row, column } of delta.changedCells) {
      for (const offset of FORMULA_NEIGHBOR_OFFSETS) {
        if (row + offset >= 0) addFormula(row + offset, column);
        if (column + offset >= 0) addFormula(row, column + offset);
      }
      if (affected.size > MAX_INCREMENTAL_ADDRESSES) return undefined;
    }
    return affected;
  }
}

export function buildErrorCheckIndex(
  workbook: Workbook,
  sheet: Sheet,
  evaluator: SheetEvaluator,
  includeEmptyReferences: boolean,
  trackMutations: boolean,
) {
  const omissionDependencies =
    trackMutations && supportsLocalDiagnostics(workbook, sheet, includeEmptyReferences)
      ? new OmissionDependencies()
      : undefined;
  const issuesByCell = groupIssues(
    collectSheetErrorIssues(workbook, sheet, evaluator, {
      includeEmptyReferences,
      onFormula: omissionDependencies?.record.bind(omissionDependencies),
    }),
  );

  function refresh(
    workbook: Workbook,
    sheet: Sheet,
    evaluator: SheetEvaluator,
    delta: ErrorCheckMutationDelta,
  ): boolean {
    if (
      !omissionDependencies ||
      delta.full ||
      // The workspace reports only dimensions and filters as bounded metadata
      // edits. Require a complete list of affected results before reusing them.
      (delta.nonCellChanged && !delta.changedFormulaCells) ||
      !supportsLocalDiagnostics(workbook, sheet, includeEmptyReferences)
    )
      return false;

    const affected = omissionDependencies.collectAffected(sheet, delta);
    if (!affected) return false;
    for (const key of affected.keys()) omissionDependencies.forget(key);
    const updated = groupIssues(
      collectSheetErrorIssues(workbook, sheet, evaluator, {
        addresses: affected.values(),
        includeEmptyReferences,
        onFormula: omissionDependencies.record.bind(omissionDependencies),
      }),
    );
    for (const key of affected.keys()) {
      const issues = updated.get(key);
      if (issues) issuesByCell.set(key, issues);
      else issuesByCell.delete(key);
    }
    return true;
  }

  return { issuesByCell, refresh };
}
