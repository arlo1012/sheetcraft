import { computed, onBeforeUnmount, ref, shallowRef, watch, type Ref } from "vue";
import {
  createChartSourceFromRange,
  normalizeChartSource,
  type ChartSourceCategories,
  type ChartSourceSeries,
} from "@sheetcraft/core/chart-source";
import { reconcileChartRangeSeriesForRange } from "@sheetcraft/core/chart-range-series";
import type { ChartSeriesVisibilityChange } from "@sheetcraft/core/chart-series-filter";
import { normalizeSheetChart, type SheetChart } from "@sheetcraft/core/sheet-charts";
import type { SheetChartDrawing } from "@sheetcraft/core/sheet-drawings";
import type { Sheet, SheetEvaluator, Workbook } from "@sheetcraft/core/workbook";
import { useAppI18n } from "../../../shared/i18n";
import { formatRangeReference } from "../../../shared/range-reference/formatRangeReference";
import {
  allocateChartSourceSeriesId,
  cloneChartSourceDrawing,
  createChartSourceCandidate,
  formatChartSourceName,
  getChartSourceApplicability,
  getEditableChartSource,
  parseChartSourceRange,
  planChartSourceVisibility,
  readChartSourcePreview,
  type ChartSourceReferencePicker,
  type ChartSourceVisibilityProof,
} from "../chart-source-editor";

export type SeriesSession = {
  kind: "series";
  token: number;
  adding: boolean;
  entry: ChartSourceSeries;
  apply: (entry: ChartSourceSeries) => boolean;
  valid: () => boolean;
  close: () => void;
};

export type CategoriesSession = {
  kind: "categories";
  token: number;
  categories: ChartSourceCategories;
  apply: (categories: ChartSourceCategories) => boolean;
  valid: () => boolean;
  close: () => void;
};

export type ChartSourceVisibilityTarget =
  | Omit<Extract<ChartSeriesVisibilityChange, { seriesId: string }>, "visible">
  | Omit<Extract<ChartSeriesVisibilityChange, { rangeBand: unknown }>, "visible">;

export type ChartSourceOrderedSeriesEntry = ChartSourceSeries & {
  target: ChartSourceVisibilityTarget;
  visibilityKey: string;
  visible: boolean;
  label: string;
};

export interface UseChartSourceDialogSessionProps {
  drawing: SheetChartDrawing;
  sheet: Sheet;
  workbook: Workbook;
  evaluator: SheetEvaluator;
  revision: number;
  disabled: boolean;
  error?: boolean;
  ownerValid?: () => boolean;
  commit: (drawing: SheetChartDrawing, proof?: ChartSourceVisibilityProof) => boolean;
  selectReference?: ChartSourceReferencePicker;
}

export function useChartSourceDialogSession(
  props: UseChartSourceDialogSessionProps,
  root: Ref<HTMLElement | undefined>,
  onClose: () => void,
) {
  const { t } = useAppI18n();
  const draft = ref(cloneChartSourceDrawing(props.drawing));
  // Sparse user intents are separate from both the document and read-only promotion seeds.
  const visibilityChanges = ref<ChartSeriesVisibilityChange[]>([]);
  let promotionProof: ChartSourceVisibilityProof | undefined;
  const sourceText = ref(
    !draft.value.chart.source && draft.value.chart.range
      ? formatRangeReference(props.sheet.name, draft.value.chart.range)
      : "",
  );
  const selectedId = ref<string>();
  const feedback = ref(false);
  const invalidRange = ref(false);
  const compositionBlocked = ref(false);
  let composing = false;
  let alive = true;
  let epoch = 0;
  let tokenCounter = 0;
  let pickerEpoch = 0;
  const entryTokens = new Map<string, number>();
  // IDs enter this set only after an actual nested Add succeeds in this draft.
  // They have never belonged to the document and need no retired filter tombstone.
  const addedIds = new Set<string>();

  const nested = shallowRef<SeriesSession | CategoriesSession>();
  const applicability = computed(() => getChartSourceApplicability(draft.value.chart));
  const customSource = computed(() => !!draft.value.chart.source);
  const blocked = computed(() => props.disabled || applicability.value !== "editable");
  const source = computed(() => {
    try {
      return getEditableChartSource(
        props.sheet.id,
        draft.value.chart,
        props.sheet,
        props.evaluator,
      );
    } catch {
      return undefined;
    }
  });

  function visibilityKey(change: ChartSeriesVisibilityChange): string {
    return "seriesId" in change
      ? `id:${change.seriesId}`
      : `band:${change.rangeBand.seriesBy}:${change.rangeBand.index}`;
  }

  function cloneVisibilityChanges(): ChartSeriesVisibilityChange[] {
    return visibilityChanges.value.map((change) =>
      "seriesId" in change
        ? { seriesId: change.seriesId, visible: change.visible }
        : { rangeBand: { ...change.rangeBand }, visible: change.visible },
    );
  }

  function seriesTarget(index: number, id: string): ChartSourceVisibilityTarget {
    const chart = draft.value.chart;
    if (chart.source || !chart.range) return { seriesId: id };
    const rows = chart.seriesBy === "rows";
    const start =
      chart.range.start[rows ? "row" : "column"] +
      (rows ? Number(chart.headerRow) : Number(chart.headerColumn));
    return { rangeBand: { seriesBy: chart.seriesBy, index: start + index } };
  }

  function targetVisible(change: ChartSeriesVisibilityChange): boolean {
    const pending = visibilityChanges.value.find(
      (item) => visibilityKey(item) === visibilityKey(change),
    );
    if (pending) return pending.visible;
    const chart = draft.value.chart;
    const id =
      "seriesId" in change
        ? change.seriesId
        : chart.rectangleSeries?.[change.rangeBand.seriesBy].find(
            (binding) => binding.index === change.rangeBand.index,
          )?.id;
    return id === undefined || !chart.seriesFilter?.hiddenSeriesIds.includes(id);
  }

  const previewChart = computed(() => {
    if (!source.value) return draft.value.chart;
    const chart = createChartSourceCandidate(draft.value.chart, source.value);
    // Map physical intents to temporary read seeds only in this detached preview.
    const changes = source.value.series.map((entry, index) => ({
      seriesId: entry.id,
      visible: targetVisible({ ...seriesTarget(index, entry.id), visible: true }),
    }));
    try {
      return planChartSourceVisibility(chart, changes);
    } catch {
      return chart;
    }
  });

  const preview = computed(() => {
    void props.revision;
    return readChartSourcePreview(props.sheet, previewChart.value, props.evaluator, props.workbook);
  });

  const selectedIndex = computed(
    () => source.value?.series.findIndex((entry) => entry.id === selectedId.value) ?? -1,
  );

  const orderedSeries = computed<ChartSourceOrderedSeriesEntry[]>(
    () =>
      source.value?.series.map((entry, index) => {
        const target = seriesTarget(index, entry.id);
        return {
          ...entry,
          target,
          visibilityKey: visibilityKey({ ...target, visible: true }),
          visible: targetVisible({ ...target, visible: true }),
          label:
            preview.value.sourceData.series.find((resolved) => resolved.id === entry.id)?.name ??
            (entry.name.kind === "literal"
              ? entry.name.text || `${t("chart.sourceSeries")} ${index + 1}`
              : formatChartSourceName(props.workbook, entry.name)),
        };
      }) ?? [],
  );

  const directionOptions = computed(() => [
    { value: "columns", label: t("chart.sourceColumns") },
    { value: "rows", label: t("chart.sourceRows") },
  ]);

  const previewDrawing = computed(() => ({
    ...draft.value,
    chart: visibilityChanges.value.length ? previewChart.value : draft.value.chart,
    width: 680,
    height: 250,
  }));

  function resetTokens(): void {
    entryTokens.clear();
    for (const entry of source.value?.series ?? []) entryTokens.set(entry.id, ++tokenCounter);
    selectedId.value = source.value?.series[0]?.id;
  }
  resetTokens();

  function current(): boolean {
    return alive && !blocked.value && (props.ownerValid?.() ?? true);
  }

  function syncInput(): void {
    const input = root.value?.querySelector<HTMLInputElement>("[data-chart-source-range] input");
    if (input) sourceText.value = input.value;
  }

  function setSource(
    next: NonNullable<typeof source.value>,
    discardAddedId?: string,
  ): Map<string, string> {
    const replacements = new Map<string, string>();
    let chart = draft.value.chart;
    if (!chart.source && source.value) {
      const base = cloneChartSourceDrawing(draft.value).chart;
      const changes = cloneVisibilityChanges();
      chart = planChartSourceVisibility(base, changes);
      const materialized = getEditableChartSource(
        props.sheet.id,
        chart,
        props.sheet,
        props.evaluator,
      );
      source.value.series.forEach((entry, index) =>
        replacements.set(entry.id, materialized.series[index]!.id),
      );
      next = normalizeChartSource({
        ...next,
        series: next.series.map((entry) => ({
          ...entry,
          id: replacements.get(entry.id) ?? entry.id,
        })),
      });
      promotionProof = { base, changes };
      for (const [oldId, newId] of replacements) {
        const token = entryTokens.get(oldId);
        if (token !== undefined) entryTokens.set(newId, token);
        if (oldId !== newId) entryTokens.delete(oldId);
      }
      if (selectedId.value)
        selectedId.value = replacements.get(selectedId.value) ?? selectedId.value;
    } else {
      if (discardAddedId) {
        const hidden = chart.seriesFilter?.hiddenSeriesIds.filter((id) => id !== discardAddedId);
        const { seriesFilter: _previous, ...rest } = chart;
        chart = hidden?.length
          ? { ...rest, seriesFilter: { hiddenSeriesIds: hidden } }
          : props.drawing.chart.seriesFilter?.hiddenSeriesIds.length === 0
            ? { ...rest, seriesFilter: { hiddenSeriesIds: [] } }
            : rest;
      }
      chart = planChartSourceVisibility(
        chart,
        visibilityChanges.value.filter(
          (change) =>
            !(discardAddedId && "seriesId" in change && change.seriesId === discardAddedId),
        ),
      );
    }
    draft.value.chart = createChartSourceCandidate(chart, next);
    visibilityChanges.value = [];
    if (discardAddedId && promotionProof?.base.range) {
      const planned = planChartSourceVisibility(promotionProof.base, promotionProof.changes);
      const plannedSource = getEditableChartSource(
        props.sheet.id,
        planned,
        props.sheet,
        props.evaluator,
      );
      const seeded = createChartSourceCandidate(planned, plannedSource);
      const comparable = (value: SheetChart) => {
        const normalized = normalizeSheetChart(value);
        if (!normalized.seriesFilter?.hiddenSeriesIds.length) delete normalized.seriesFilter;
        return JSON.stringify(normalized);
      };
      if (comparable(draft.value.chart) === comparable(seeded)) {
        // Pure Add/hide/Remove returns to the rectangle draft. Its read seeds and
        // any filter-only allocations must not become a new source/history edit.
        const baseSource = getEditableChartSource(
          props.sheet.id,
          promotionProof.base,
          props.sheet,
          props.evaluator,
        );
        next.series.forEach((entry, index) =>
          replacements.set(entry.id, baseSource.series[index]!.id),
        );
        draft.value.chart = promotionProof.base;
        visibilityChanges.value = promotionProof.changes;
        promotionProof = undefined;
        resetTokens();
      }
    }
    sourceText.value =
      draft.value.chart.source || !draft.value.chart.range
        ? ""
        : formatRangeReference(props.sheet.name, draft.value.chart.range);
    invalidRange.value = false;
    feedback.value = false;
    return replacements;
  }

  function applySource(
    next: NonNullable<typeof source.value>,
    discardAddedId?: string,
  ): Map<string, string> | undefined {
    try {
      return setSource(next, discardAddedId);
    } catch {
      feedback.value = true;
      return undefined;
    }
  }

  function close(): void {
    if (!alive) return;
    alive = false;
    epoch++;
    pickerEpoch++;
    nested.value = undefined;
    onClose();
  }

  function confirm(): void {
    if (!current() || nested.value) return;
    if (composing) {
      compositionBlocked.value = true;
      return;
    }
    syncInput();
    // A typed new rectangle is never silently ignored in favour of the previous selection.
    const originalText =
      !customSource.value && draft.value.chart.range
        ? formatRangeReference(props.sheet.name, draft.value.chart.range)
        : "";
    if (sourceText.value !== originalText && !resetRange()) return;
    if (preview.value.invalid || invalidRange.value) {
      invalidRange.value = true;
      return;
    }
    let candidate: SheetChartDrawing;
    let proof = promotionProof;
    try {
      candidate = cloneChartSourceDrawing(draft.value);
      candidate.chart = planChartSourceVisibility(candidate.chart, visibilityChanges.value);
      if (!draft.value.chart.source && visibilityChanges.value.length)
        proof = {
          base: cloneChartSourceDrawing(draft.value).chart,
          changes: cloneVisibilityChanges(),
        };
    } catch {
      feedback.value = true;
      return;
    }
    if (!props.commit(candidate, proof)) {
      feedback.value = true;
      return;
    }
    close();
  }

  function resetRange(): boolean {
    if (!current() || nested.value) return false;
    if (composing) {
      compositionBlocked.value = true;
      return false;
    }
    syncInput();
    const resolved = parseChartSourceRange(props.workbook, sourceText.value, props.sheet.id);
    if (!resolved) {
      invalidRange.value = true;
      return false;
    }
    // Reconcile the final rectangle against the captured owner. Intermediate draft
    // resets never make arbitrary identity edits or acquire new formatting identities.
    const base: SheetChart = { ...draft.value.chart, range: props.drawing.chart.range };
    delete base.source;
    if (props.drawing.chart.seriesFilter) base.seriesFilter = props.drawing.chart.seriesFilter;
    else delete base.seriesFilter;
    if (props.drawing.chart.rectangleSeries)
      base.rectangleSeries = props.drawing.chart.rectangleSeries;
    else delete base.rectangleSeries;
    try {
      const oldRange = draft.value.chart.range ?? promotionProof?.base.range;
      let carried = visibilityChanges.value.filter((change) => "rangeBand" in change);
      if (draft.value.chart.source && promotionProof?.base.range) {
        const promoted = planChartSourceVisibility(promotionProof.base, promotionProof.changes);
        const seeds = getEditableChartSource(
          props.sheet.id,
          promoted,
          props.sheet,
          props.evaluator,
        );
        const rows = promoted.seriesBy === "rows";
        const start =
          promoted.range!.start[rows ? "row" : "column"] +
          (rows ? Number(promoted.headerRow) : Number(promoted.headerColumn));
        const byBand = new Map(
          promotionProof.changes
            .filter((change) => "rangeBand" in change)
            .map((change) => [visibilityKey(change), change] as const),
        );
        seeds.series.forEach((entry, index) => {
          const change: ChartSeriesVisibilityChange = {
            rangeBand: { seriesBy: promoted.seriesBy, index: start + index },
            visible: targetVisible({ seriesId: entry.id, visible: true }),
          };
          byBand.set(visibilityKey(change), change);
        });
        carried = [...byBand.values()];
      }
      const intersection =
        oldRange && resolved.sheetId === props.sheet.id
          ? {
              start: {
                row: Math.max(oldRange.start.row, resolved.range.start.row),
                column: Math.max(oldRange.start.column, resolved.range.start.column),
              },
              end: {
                row: Math.min(oldRange.end.row, resolved.range.end.row),
                column: Math.min(oldRange.end.column, resolved.range.end.column),
              },
            }
          : undefined;
      carried = carried.filter((change) => {
        if (
          !intersection ||
          intersection.start.row > intersection.end.row ||
          intersection.start.column > intersection.end.column ||
          !("rangeBand" in change)
        )
          return false;
        const axis = change.rangeBand.seriesBy === "rows" ? "row" : "column";
        return (
          change.rangeBand.index >= intersection.start[axis] &&
          change.rangeBand.index <= intersection.end[axis]
        );
      });
      let chart = reconcileChartRangeSeriesForRange(
        base,
        resolved.range,
        resolved.sheetId === props.sheet.id,
      );
      if (resolved.sheetId !== props.sheet.id) {
        const externalSource = createChartSourceFromRange(
          resolved.sheetId,
          chart,
          props.workbook.sheets.get(resolved.sheetId),
          props.evaluator.forSheet?.(resolved.sheetId),
        );
        chart = createChartSourceCandidate(chart, externalSource);
      }
      const result = readChartSourcePreview(props.sheet, chart, props.evaluator, props.workbook);
      if (result.invalid) {
        invalidRange.value = true;
        return false;
      }
      draft.value.chart = chart;
      visibilityChanges.value = chart.source ? [] : carried;
      promotionProof = undefined;
      addedIds.clear();
      sourceText.value = chart.source ? "" : formatRangeReference(props.sheet.name, resolved.range);
      invalidRange.value = false;
      feedback.value = false;
      epoch++;
      resetTokens();
      return true;
    } catch {
      invalidRange.value = true;
      return false;
    }
  }

  function changeLayout(key: "seriesBy" | "headerRow" | "headerColumn", value: unknown): void {
    if (!current() || nested.value || customSource.value || composing) return;
    syncInput();
    if (
      sourceText.value !==
        (draft.value.chart.range
          ? formatRangeReference(props.sheet.name, draft.value.chart.range)
          : "") &&
      !resetRange()
    )
      return;
    if (customSource.value) return;
    if (key === "seriesBy") {
      if (value !== "rows" && value !== "columns") return;
      draft.value.chart = { ...draft.value.chart, seriesBy: value };
    } else if (typeof value === "boolean") {
      draft.value.chart = { ...draft.value.chart, [key]: value };
    }
    epoch++;
    resetTokens();
    feedback.value = false;
  }

  function prepareSourceAction(): boolean {
    if (!current() || nested.value) return false;
    if (composing) {
      compositionBlocked.value = true;
      return false;
    }
    syncInput();
    const expected =
      !customSource.value && draft.value.chart.range
        ? formatRangeReference(props.sheet.name, draft.value.chart.range)
        : "";
    return sourceText.value === expected || resetRange();
  }

  function changeHidden(value: unknown): void {
    if (typeof value === "boolean" && prepareSourceAction()) draft.value.chart.showHidden = value;
  }

  function changeVisibility(target: ChartSourceVisibilityTarget, value: unknown): void {
    const beforeEpoch = epoch;
    if (typeof value !== "boolean" || !prepareSourceAction() || beforeEpoch !== epoch) return;
    const change: ChartSeriesVisibilityChange = { ...target, visible: value };
    const key = visibilityKey(change);
    if (!orderedSeries.value.some((entry) => entry.visibilityKey === key)) return;
    const remaining = visibilityChanges.value.filter((item) => visibilityKey(item) !== key);
    const chart = draft.value.chart;
    const id =
      "seriesId" in change
        ? change.seriesId
        : chart.rectangleSeries?.[change.rangeBand.seriesBy].find(
            (binding) => binding.index === change.rangeBand.index,
          )?.id;
    const originalVisible = id === undefined || !chart.seriesFilter?.hiddenSeriesIds.includes(id);
    visibilityChanges.value = value === originalVisible ? remaining : [...remaining, change];
    feedback.value = false;
  }

  function select(id: string): void {
    if (prepareSourceAction()) selectedId.value = id;
  }

  function remove(): void {
    if (!prepareSourceAction() || !source.value || selectedIndex.value < 0) return;
    const next = normalizeChartSource(source.value);
    const index = selectedIndex.value;
    const removed = next.series.splice(index, 1)[0]!;
    const replacements = applySource(next, addedIds.has(removed.id) ? removed.id : undefined);
    if (!replacements) return;
    entryTokens.delete(removed.id);
    addedIds.delete(removed.id);
    const selected = next.series[Math.min(index, next.series.length - 1)]?.id;
    selectedId.value = selected ? (replacements.get(selected) ?? selected) : undefined;
  }

  function move(delta: -1 | 1): void {
    if (!prepareSourceAction() || !source.value) return;
    const index = selectedIndex.value;
    const nextIndex = index + delta;
    if (index < 0 || nextIndex < 0 || nextIndex >= source.value.series.length) return;
    const next = normalizeChartSource(source.value);
    const entry = next.series.splice(index, 1)[0]!;
    next.series.splice(nextIndex, 0, entry);
    applySource(next);
  }

  function openSeries(adding: boolean): void {
    if (!prepareSourceAction() || !source.value || (adding && source.value.series.length >= 256))
      return;
    const entries = source.value.series;
    let entry: ChartSourceSeries;
    if (adding) {
      const id = allocateChartSourceSeriesId(draft.value.chart, source.value);
      let colorIndex = Math.max(-1, ...entries.map((item) => item.colorIndex)) + 1;
      if (colorIndex > 9999) {
        colorIndex = 0;
        while (entries.some((item) => item.colorIndex === colorIndex)) colorIndex++;
      }
      entry = {
        id,
        colorIndex,
        name: { kind: "literal", text: "" },
        values: { kind: "literal", values: [1] },
      };
    } else {
      const selected = entries.find((item) => item.id === selectedId.value);
      if (!selected) return;
      entry = selected;
    }
    const ownerEpoch = epoch;
    const entryToken = adding ? ++tokenCounter : entryTokens.get(entry.id);
    const session: SeriesSession = {
      kind: "series",
      token: ++tokenCounter,
      adding,
      entry,
      close: () => {
        if (nested.value === session) nested.value = undefined;
      },
      valid: () =>
        current() &&
        epoch === ownerEpoch &&
        nested.value === session &&
        (adding || entryTokens.get(entry.id) === entryToken),
      apply: (updated) => {
        if (
          !session.valid() ||
          updated.id !== entry.id ||
          updated.colorIndex !== entry.colorIndex ||
          !source.value
        )
          return false;
        const next = normalizeChartSource(source.value);
        if (adding) {
          if (next.series.length >= 256 || next.series.some((item) => item.id === entry.id))
            return false;
          next.series.push(updated);
        } else {
          const index = next.series.findIndex((item) => item.id === entry.id);
          if (index < 0) return false;
          next.series[index] = updated;
        }
        const result = readChartSourcePreview(
          props.sheet,
          createChartSourceCandidate(draft.value.chart, next),
          props.evaluator,
          props.workbook,
        );
        if (result.invalid) return false;
        const replacements = applySource(next);
        if (!replacements) return false;
        if (adding) {
          entryTokens.set(entry.id, entryToken!);
          addedIds.add(replacements.get(entry.id) ?? entry.id);
        }
        selectedId.value = replacements.get(entry.id) ?? entry.id;
        return true;
      },
    };
    nested.value = session;
  }

  function openCategories(): void {
    if (!prepareSourceAction() || !source.value) return;
    const ownerEpoch = epoch;
    const session: CategoriesSession = {
      kind: "categories",
      token: ++tokenCounter,
      categories: source.value.categories,
      close: () => {
        if (nested.value === session) nested.value = undefined;
      },
      valid: () => current() && epoch === ownerEpoch && nested.value === session,
      apply: (categories) => {
        if (!session.valid() || !source.value) return false;
        const next = { ...source.value, categories };
        if (
          readChartSourcePreview(
            props.sheet,
            createChartSourceCandidate(draft.value.chart, next),
            props.evaluator,
            props.workbook,
          ).invalid
        )
          return false;
        return applySource(next) !== undefined;
      },
    };
    nested.value = session;
  }

  function compositionStart(): void {
    composing = true;
  }

  function compositionEnd(): void {
    composing = false;
    compositionBlocked.value = false;
    syncInput();
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === "Enter" && (composing || event.isComposing || event.keyCode === 229))
      event.stopImmediatePropagation();
  }

  async function pickSourceReference(): Promise<string | undefined> {
    if (!current() || nested.value || !props.selectReference || composing) return undefined;
    syncInput();
    const before = sourceText.value;
    const requestEpoch = ++pickerEpoch;
    const selected = await props.selectReference(before, "source");
    if (
      !current() ||
      requestEpoch !== pickerEpoch ||
      selected === undefined ||
      sourceText.value !== before
    )
      return undefined;
    invalidRange.value = false;
    return selected;
  }

  watch(
    () => props.disabled,
    (disabled) => {
      if (disabled) {
        epoch++;
        pickerEpoch++;
      }
    },
  );

  const footerAlert = computed<{ theme: "error" | "warning"; message: string } | undefined>(() => {
    if (compositionBlocked.value) {
      return { theme: "warning", message: t("chart.sourceFinishComposition") };
    }
    if (invalidRange.value || preview.value.invalid) {
      return { theme: "error", message: t("chart.sourceInvalidRange") };
    }
    if (props.error || feedback.value) {
      return { theme: "error", message: t("chart.sourceApplyFailed") };
    }
    return undefined;
  });

  onBeforeUnmount(() => {
    alive = false;
    epoch++;
    pickerEpoch++;
  });

  return {
    draft,
    sourceText,
    selectedId,
    selectedIndex,
    nested,
    applicability,
    customSource,
    blocked,
    preview,
    orderedSeries,
    directionOptions,
    previewDrawing,
    footerAlert,
    syncInput,
    close,
    confirm,
    resetRange,
    changeLayout,
    changeHidden,
    changeVisibility,
    select,
    remove,
    move,
    openSeries,
    openCategories,
    compositionStart,
    compositionEnd,
    keydown,
    pickSourceReference,
  };
}
