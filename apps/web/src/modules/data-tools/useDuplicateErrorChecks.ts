import { computed, ref, toRaw, type ComputedRef } from "vue";
import { isCellInRange, normalizeCellRange } from "@sheetcraft/sheet-engine/selection";
import {
  type CellAddress,
  type CellRange,
  type Sheet,
  type SheetEvaluator,
  type Workbook,
} from "@sheetcraft/core/workbook";
import {
  ERROR_CHECK_RULE_KEYS,
  normalizeErrorCheckSettings,
  readDuplicateErrorChecks,
  writeDuplicateErrorChecks,
  type DuplicateErrorChecksPreferences,
  type ErrorCheckSettings,
} from "./duplicate-error-preferences";
import {
  ERROR_CHECK_KIND_TO_SETTING,
  parseCellKey,
  pickPrimaryErrorCheckKind,
  stableErrorValue,
  type ErrorCheckKind,
} from "./error-check-rules";
import {
  buildErrorCheckIndex,
  createGridErrorLookup,
  type ReadErrorCheckMutationDelta,
} from "./error-check-index";

export type { ErrorCheckKind };

type Options = {
  getWorkbook: () => Workbook;
  getSheet: () => Sheet;
  getEvaluator: () => SheetEvaluator;
  /** A document-display revision. It must change when content, formulas, or rules change. */
  getRevision: () => number;
  getCalculationRevision?: () => number;
  getMutationDelta?: ReadErrorCheckMutationDelta;
  /** Allows embedding hosts and focused tests to supply storage explicitly. */
  storage?: Storage;
};

type CachedIssues = {
  workbook: Workbook;
  sheet: Sheet;
  revision: number;
  calculationRevision: number | undefined;
  includeEmptyReferences: boolean;
  index: ReturnType<typeof buildErrorCheckIndex>;
};

type CurrentIssues = CachedIssues & {
  errorKinds: Map<string, ErrorCheckKind>;
  signatures: Map<string, string>;
};

function sameScope(
  issue: { workbookId: string; sheetId: string },
  workbook: Workbook,
  sheet: Sheet,
) {
  return issue.workbookId === workbook.id && issue.sheetId === sheet.id;
}

/**
 * Browser-only presentation state for background cell error checks.
 * It never mutates sheet rules or command-time validation.
 */
export function useDuplicateErrorChecks(options: Options): {
  errorCells: ComputedRef<ReadonlySet<string>>;
  gridErrorCells: ComputedRef<Pick<ReadonlySet<string>, "has">>;
  getGridErrorKind: (key: string) => ErrorCheckKind | undefined;
  errorKinds: ComputedRef<ReadonlyMap<string, ErrorCheckKind>>;
  settings: ComputedRef<ErrorCheckSettings>;
  enabled: ComputedRef<boolean>;
  ignoredCount: ComputedRef<number>;
  ignoreCell: (address: CellAddress) => void;
  ignoreRange: (range: CellRange) => void;
  ignoreAll: (kind?: ErrorCheckKind) => void;
  resetIgnored: () => void;
  setEnabled: (enabled: boolean) => void;
  applySettings: (settings: ErrorCheckSettings, resetIgnored?: boolean) => boolean;
} {
  let preferences: DuplicateErrorChecksPreferences = readDuplicateErrorChecks(options.storage);
  let cache: CachedIssues | undefined;
  const stateVersion = ref(0);

  function persist(): void {
    writeDuplicateErrorChecks(preferences, options.storage);
  }

  function updatePreferences(next: DuplicateErrorChecksPreferences, save = true): void {
    preferences = next;
    stateVersion.value += 1;
    if (save) persist();
  }

  function currentIssues(): CachedIssues {
    // The workspace revisions track document edits. Reading through Vue's deep
    // proxies would also subscribe to every visited cell on a full scan.
    const workbook = toRaw(options.getWorkbook());
    const sheet = toRaw(options.getSheet());
    const revision = options.getRevision();
    const calculationRevision = options.getCalculationRevision?.();
    const includeEmptyReferences = preferences.formulaRefersToEmpty;
    if (
      cache?.workbook === workbook &&
      cache.sheet === sheet &&
      cache.calculationRevision === calculationRevision &&
      cache.includeEmptyReferences === includeEmptyReferences
    ) {
      if (cache.revision === revision) return cache;
      const delta =
        revision > cache.revision
          ? options.getMutationDelta?.(sheet.id, cache.revision, revision)
          : undefined;
      if (delta && cache.index.refresh(workbook, sheet, options.getEvaluator(), delta)) {
        cache.revision = revision;
        return cache;
      }
    }
    const evaluator = options.getEvaluator();
    const index = buildErrorCheckIndex(
      workbook,
      sheet,
      evaluator,
      includeEmptyReferences,
      options.getMutationDelta !== undefined,
    );
    cache = { workbook, sheet, revision, calculationRevision, includeEmptyReferences, index };
    return cache;
  }

  function visibleIssues(snapshot: CachedIssues): CurrentIssues {
    const errorKinds = new Map<string, ErrorCheckKind>();
    const signatures = new Map<string, string>();
    for (const [cellKey, allIssues] of snapshot.index.issuesByCell) {
      const issues = allIssues.filter(({ kind }) => preferences[ERROR_CHECK_KIND_TO_SETTING[kind]]);
      if (!issues.length) continue;
      issues.sort((left, right) => left.kind.localeCompare(right.kind));
      errorKinds.set(cellKey, pickPrimaryErrorCheckKind(issues));
      signatures.set(
        cellKey,
        issues.length === 1 && issues[0]!.kind === "duplicate"
          ? issues[0]!.signature
          : stableErrorValue(issues.map(({ kind, signature }) => ({ kind, signature }))),
      );
    }

    // An exception only represents the exact current issue. Removing or changing the
    // issue discards it so a later return to the same value is warned again.
    const retained = preferences.ignored.filter(
      (ignored) =>
        !sameScope(ignored, snapshot.workbook, snapshot.sheet) ||
        signatures.get(ignored.cellKey) === ignored.signature,
    );
    if (retained.length !== preferences.ignored.length)
      updatePreferences({ ...preferences, ignored: retained });
    return { ...snapshot, errorKinds, signatures };
  }

  function ignoredKeys(snapshot: CurrentIssues): Set<string> {
    const ignored = new Set<string>();
    for (const item of preferences.ignored) {
      if (!sameScope(item, snapshot.workbook, snapshot.sheet)) continue;
      if (snapshot.signatures.get(item.cellKey) === item.signature) ignored.add(item.cellKey);
    }
    return ignored;
  }

  const enabled = computed(() => {
    void stateVersion.value;
    return preferences.enabled;
  });

  const settings = computed<ErrorCheckSettings>(() => {
    void stateVersion.value;
    const { ignored: _ignored, ...rest } = preferences;
    return { ...rest };
  });

  const presentation = computed((previous?: { full?: CurrentIssues }) => {
    void stateVersion.value;
    // Recheck eligibility even for in-place changes to a raw sheet.
    void options.getRevision();
    void options.getCalculationRevision?.();
    const workbook = toRaw(options.getWorkbook());
    const sheet = toRaw(options.getSheet());
    const local = preferences.ignored.some((item) => sameScope(item, workbook, sheet))
      ? undefined
      : createGridErrorLookup(workbook, sheet, options.getEvaluator, preferences);
    if (local) {
      // Release the full index when switching sheets or leaving whole-sheet checks.
      if (previous?.full || cache?.workbook !== workbook || cache.sheet !== sheet)
        cache = undefined;
      return { local, full: undefined };
    }
    // Revalidate exceptions even while warnings are hidden.
    return { full: visibleIssues(currentIssues()) };
  });

  function allPresentedIssues() {
    return presentation.value.full ?? visibleIssues(currentIssues());
  }

  const errorKinds = computed<ReadonlyMap<string, ErrorCheckKind>>(() => {
    void stateVersion.value;
    const snapshot = allPresentedIssues();
    if (!preferences.enabled) return new Map();
    const ignored = ignoredKeys(snapshot);
    if (!ignored.size) return snapshot.errorKinds;
    return new Map([...snapshot.errorKinds].filter(([cellKey]) => !ignored.has(cellKey)));
  });

  const errorCells = computed<ReadonlySet<string>>(() => {
    return new Set(errorKinds.value.keys());
  });

  const gridErrorCells = computed(() => presentation.value.local ?? errorCells.value);
  function getGridErrorKind(key: string) {
    return (presentation.value.local ?? errorKinds.value).get(key);
  }

  const ignoredCount = computed(() => {
    const { full } = presentation.value;
    return full ? ignoredKeys(full).size : 0;
  });

  function ignoreCell(address: CellAddress): void {
    ignoreRange({ start: address, end: address });
  }

  function ignoreRange(range: CellRange): void {
    const normalized = normalizeCellRange(range.start, range.end);
    ignoreMatchingIssues((cellKey) => isCellInRange(parseCellKey(cellKey), normalized));
  }

  function ignoreAll(kind?: ErrorCheckKind): void {
    ignoreMatchingIssues((_cellKey, issueKind) => kind === undefined || issueKind === kind);
  }

  function ignoreMatchingIssues(matches: (cellKey: string, kind: ErrorCheckKind) => boolean): void {
    if (!preferences.enabled) return;
    const snapshot = allPresentedIssues();
    const ignored = ignoredKeys(snapshot);
    const additions = [...snapshot.errorKinds.keys()]
      .filter((cellKey) => matches(cellKey, snapshot.errorKinds.get(cellKey)!))
      .filter((cellKey) => !ignored.has(cellKey))
      .map((cellKey) => ({
        workbookId: snapshot.workbook.id,
        sheetId: snapshot.sheet.id,
        cellKey,
        signature: snapshot.signatures.get(cellKey)!,
      }));
    if (additions.length)
      updatePreferences({
        ...preferences,
        ignored: [...preferences.ignored, ...additions],
      });
  }

  function resetIgnored(): void {
    const snapshot = allPresentedIssues();
    const ignored = preferences.ignored.filter(
      (item) => !sameScope(item, snapshot.workbook, snapshot.sheet),
    );
    if (ignored.length !== preferences.ignored.length)
      updatePreferences({ ...preferences, ignored });
  }

  function setEnabled(value: boolean): void {
    applySettings({ ...settings.value, enabled: value });
  }

  function applySettings(nextSettings: ErrorCheckSettings, resetIgnored = false): boolean {
    const normalized = normalizeErrorCheckSettings(nextSettings);
    if (!normalized) return false;
    const snapshot = resetIgnored ? currentIssues() : undefined;
    const ignored = snapshot
      ? preferences.ignored.filter((item) => !sameScope(item, snapshot.workbook, snapshot.sheet))
      : preferences.ignored;
    const rulesChanged = ERROR_CHECK_RULE_KEYS.some((key) => preferences[key] !== normalized[key]);
    const changed =
      preferences.enabled !== normalized.enabled ||
      preferences.indicatorColor !== normalized.indicatorColor ||
      rulesChanged ||
      ignored !== preferences.ignored;
    if (changed) updatePreferences({ ...normalized, ignored });
    return true;
  }

  return {
    errorCells,
    gridErrorCells,
    getGridErrorKind,
    errorKinds,
    settings,
    enabled,
    ignoredCount,
    ignoreCell,
    ignoreRange,
    ignoreAll,
    resetIgnored,
    setEnabled,
    applySettings,
  };
}
