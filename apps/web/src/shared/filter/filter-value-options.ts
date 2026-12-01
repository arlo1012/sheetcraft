import { ref } from "vue";
import type { FilterValueOption } from "./filter-types";

type PinyinFn = (typeof import("pinyin-pro"))["pinyin"];

let pinyinFn: PinyinFn | null = null;
let pinyinLoadPromise: Promise<PinyinFn | null> | null = null;
const pinyinRevision = ref(0);
const CJK_PATTERN = /\p{Script=Han}/u;

/** Lazily loads pinyin-pro only when a non-empty filter search encounters CJK labels. */
export async function loadFilterPinyin(): Promise<PinyinFn | null> {
  if (pinyinFn) return pinyinFn;
  if (!pinyinLoadPromise) {
    pinyinLoadPromise = import("pinyin-pro")
      .then((module) => {
        pinyinFn = module.pinyin;
        pinyinRevision.value += 1;
        return pinyinFn;
      })
      .catch(() => null);
  }
  return pinyinLoadPromise;
}

export interface FilterSearchOptions {
  mode: "all" | "any" | "phrase";
  pinyin: boolean;
}

export const DEFAULT_FILTER_SEARCH_OPTIONS: FilterSearchOptions = {
  mode: "all",
  pinyin: true,
};

interface SearchableLabel {
  normalized: string;
  pinyin?: string;
  pinyinCompact?: string;
  initials?: string;
}

const MAX_CACHED_LABELS = 500;
const searchableLabels = new Map<string, SearchableLabel>();

function getSearchableLabel(label: string, includePinyin: boolean): SearchableLabel {
  let searchableLabel = searchableLabels.get(label);
  if (!searchableLabel) {
    searchableLabel = { normalized: label.toLocaleLowerCase() };
    if (searchableLabels.size >= MAX_CACHED_LABELS) searchableLabels.clear();
    searchableLabels.set(label, searchableLabel);
  }

  if (!includePinyin || searchableLabel.pinyin || !pinyinFn) return searchableLabel;

  const pinyinLabel = pinyinFn(label, {
    toneType: "none",
    nonZh: "consecutive",
  }).toLocaleLowerCase();
  searchableLabel.pinyin = pinyinLabel;
  searchableLabel.pinyinCompact = pinyinLabel.replaceAll(" ", "");
  searchableLabel.initials = pinyinFn(label, {
    pattern: "first",
    toneType: "none",
    nonZh: "consecutive",
  })
    .toLocaleLowerCase()
    .replaceAll(" ", "");

  return searchableLabel;
}

function matchesToken(label: SearchableLabel, token: string, includePinyin: boolean): boolean {
  return Boolean(
    label.normalized.includes(token) ||
    (includePinyin &&
      (label.pinyin?.includes(token) ||
        label.pinyinCompact?.includes(token.replaceAll(" ", "")) ||
        label.initials?.includes(token.replaceAll(" ", "")))),
  );
}

function matchesPhrase(label: SearchableLabel, phrase: string, includePinyin: boolean): boolean {
  return Boolean(
    label.normalized.includes(phrase) ||
    (includePinyin &&
      (label.pinyin?.includes(phrase) ||
        (!phrase.includes(" ") &&
          (label.pinyinCompact?.includes(phrase) || label.initials?.includes(phrase))))),
  );
}

/** Matches displayed filter values by keywords, literal phrase, and optional pinyin. */
export function getMatchingFilterValues<T extends FilterValueOption>(
  values: readonly T[],
  query: string,
  options: FilterSearchOptions = DEFAULT_FILTER_SEARCH_OPTIONS,
): T[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) return [...values];

  const includePinyin = options.pinyin;
  if (includePinyin && !pinyinFn) {
    void pinyinRevision.value;
    if (values.some((option) => CJK_PATTERN.test(option.label))) {
      void loadFilterPinyin();
    }
  }

  if (options.mode === "phrase") {
    return values.filter((option) =>
      matchesPhrase(
        getSearchableLabel(option.label, includePinyin),
        normalizedQuery,
        includePinyin,
      ),
    );
  }

  const tokens = normalizedQuery.split(/\s+/);
  return values.filter((option) => {
    const label = getSearchableLabel(option.label, includePinyin);
    return options.mode === "any"
      ? tokens.some((token) => matchesToken(label, token, includePinyin))
      : tokens.every((token) => matchesToken(label, token, includePinyin));
  });
}
