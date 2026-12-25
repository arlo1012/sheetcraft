import { ref, shallowRef, watch } from "vue";
import type { CellAddress } from "@sheetcraft/core/workbook";
import { useAppI18n } from "../../shared/i18n";
import { getLocalStorage } from "../../shared/storage/localStorage";
import {
  collectReviewText,
  createReviewTextCommand,
  type ReviewTextCell,
  type WorkbookTextActions,
} from "../../shared/workbook-text-edits";
import {
  emptyDictionary,
  parseDictionary,
  scanWords,
  wordChanges,
  type WordIssue,
  type DictionaryCategory,
  type WordRule,
} from "./proofreading";
import { parseDictionaryText } from "./dictionary-transfer";
import { useProofreadingExtension } from "./useProofreadingExtension";
const storageKey = "sheetcraft.word-proofreading.v1";
export function useWordProofreading(
  options: WorkbookTextActions & {
    navigateToCell?: (sheetId: string, address: CellAddress) => void;
  },
) {
  const { t } = useAppI18n();
  const extension = useProofreadingExtension();
  const scanning = ref(false);
  const dictionary = ref(emptyDictionary());
  const error = ref("");
  const storage = getLocalStorage();
  if (storage) {
    try {
      const saved = storage.getItem(storageKey);
      if (saved) dictionary.value = parseDictionary(JSON.parse(saved));
    } catch {
      error.value = t("wordProof.storageRead");
    }
  }
  const panel = ref<
    "review" | "accepted" | "mistake" | "sensitive" | "term" | "person" | "dictionary" | "settings"
  >();
  const scope = ref<"selection" | "sheet" | "workbook">("sheet");
  const cells = shallowRef<ReviewTextCell[]>([]);
  const issues = shallowRef<WordIssue[]>([]);
  const selected = ref<string[]>([]);
  const skipped = ref(0),
    truncated = ref(false),
    scanned = ref(false);
  let revision = 0;
  let navigating = false;
  function invalidate() {
    scanning.value = false;
    cells.value = [];
    issues.value = [];
    selected.value = [];
    scanned.value = false;
  }
  watch([scope, extension.scanner], invalidate, { flush: "sync" });
  watch(
    [options.getGeneration, () => options.getSheet().id],
    ([generation], [previousGeneration]) => {
      if (navigating && generation === previousGeneration) return;
      close();
      invalidate();
    },
    { flush: "sync" },
  );
  async function scan() {
    if (options.isBusy() || !options.finishEditing()) return;
    invalidate();
    error.value = "";
    const collected = collectReviewText(
      options.getWorkbook(),
      options.getSheet().id,
      options.getSelection(),
      scope.value,
    );
    cells.value = collected.cells;
    skipped.value = collected.skipped;
    revision = options.getRevision();
    const captured = cells.value;
    const scanner = extension.scanner.value;
    scanning.value = !!scanner;
    try {
      const result = scanner
        ? await scanner.scan(captured, parseDictionary(dictionary.value))
        : scanWords(captured, dictionary.value);
      if (captured !== cells.value) return;
      if (revision !== options.getRevision()) {
        error.value = t("wordProof.stale");
        return;
      }
      issues.value = result.issues;
      truncated.value = result.truncated;
      scanned.value = true;
    } catch {
      if (captured !== cells.value) return;
      extension.disable();
      error.value = t("extensions.scanFailed");
    } finally {
      if (captured === cells.value) scanning.value = false;
    }
  }
  let dictionaryOrigin: "review" | "dictionary" | undefined;
  function close() {
    if (scanning.value) invalidate();
    dictionaryOrigin = undefined;
    panel.value = undefined;
  }
  function open(value: NonNullable<typeof panel.value>) {
    if (options.isBusy() || !options.finishEditing()) return;
    if (value !== panel.value) {
      const previous = panel.value;
      dictionaryOrigin =
        value !== "review" &&
        value !== "dictionary" &&
        (previous === "review" || previous === "dictionary")
          ? previous
          : undefined;
      panel.value = value;
    }
    if (value === "review") scan();
  }
  function finishDictionaryEdit(saved = false) {
    const origin = dictionaryOrigin;
    dictionaryOrigin = undefined;
    panel.value = origin ?? (saved ? "dictionary" : undefined);
    if (saved && origin === "review") scan();
  }
  function save(value: unknown) {
    const storage = getLocalStorage();
    if (!storage) {
      error.value = t("wordProof.storageWrite");
      return false;
    }
    try {
      const parsed = parseDictionary(value);
      storage.setItem(storageKey, JSON.stringify(parsed));
      dictionary.value = parsed;
      error.value = "";
      invalidate();
      return true;
    } catch {
      error.value = t("wordProof.storageWrite");
      return false;
    }
  }
  function addEntries(
    category: DictionaryCategory,
    rows: readonly WordRule[],
    originalWord?: string,
  ) {
    const entries = rows
      .map((row) => ({ word: row.word.trim(), replacement: row.replacement.trim() }))
      .filter((row) => row.word || row.replacement);
    if (
      !entries.length ||
      entries.some((row) => !row.word || (category === "accepted" && row.replacement))
    ) {
      error.value = t("wordProof.invalidWord");
      return false;
    }
    const next = parseDictionary(dictionary.value);
    const replacements = new Map(entries.map((row) => [row.word, row]));
    if (category === "accepted") {
      next.accepted = [
        ...new Set([
          ...next.accepted.filter((word) => word !== originalWord),
          ...replacements.keys(),
        ]),
      ];
      next.mistakes = next.mistakes.filter((row) => !replacements.has(row.word));
    } else {
      next[category] = [
        ...next[category].filter((row) => !replacements.has(row.word) && row.word !== originalWord),
        ...replacements.values(),
      ];
      if (category === "mistakes")
        next.accepted = next.accepted.filter((word) => !replacements.has(word));
    }
    try {
      parseDictionary(next);
    } catch {
      error.value = t("wordProof.invalidWord");
      return false;
    }
    return save(next);
  }
  function removeEntries(category: DictionaryCategory, words: readonly string[]) {
    const next = parseDictionary(dictionary.value);
    const removed = new Set(words);
    if (category === "accepted") next.accepted = next.accepted.filter((word) => !removed.has(word));
    else next[category] = next[category].filter((row) => !removed.has(row.word));
    return save(next);
  }
  function add(word: string, replacement?: string, originalWord?: string) {
    return addEntries(
      replacement === undefined ? "accepted" : "mistakes",
      [{ word, replacement: replacement ?? "" }],
      originalWord,
    );
  }
  function addMistakes(rows: readonly WordRule[], originalWord?: string) {
    return addEntries("mistakes", rows, originalWord);
  }
  function addAcceptedWords(input: string) {
    try {
      return addEntries("accepted", parseDictionaryText(input, "accepted"));
    } catch {
      error.value = t("wordProof.invalidWord");
      return false;
    }
  }
  function acceptSelected() {
    const words = new Set(
      issues.value
        .filter((issue) => selected.value.includes(issue.id) && issue.kind !== "sensitive")
        .map((issue) => issue.word),
    );
    if (!words.size) return false;
    const next = parseDictionary(dictionary.value);
    next.accepted = [...new Set([...next.accepted, ...words])];
    next.mistakes = next.mistakes.filter((rule) => !words.has(rule.word));
    if (!save(next)) return false;
    scan();
    return true;
  }
  function apply(targets: readonly WordIssue[]) {
    targets = targets.filter(
      (issue) => issue.replacement.trim() && issue.replacement !== issue.word,
    );
    if (!targets.length || options.isBusy()) return;
    if (revision !== options.getRevision()) {
      error.value = t("wordProof.stale");
      return;
    }
    try {
      const changes = wordChanges(cells.value, targets);
      if (!options.execute(createReviewTextCommand(options.getWorkbook(), cells.value, changes)))
        return;
      revision = options.getRevision();
      const removed = new Set(targets.map((i) => i.id));
      issues.value = issues.value
        .filter((i) => !removed.has(i.id))
        .map((issue) => {
          const shift = targets
            .filter((t) => t.cell === issue.cell && t.start < issue.start)
            .reduce((sum, t) => sum + t.replacement.length - (t.end - t.start), 0);
          return { ...issue, start: issue.start + shift, end: issue.end + shift };
        });
      cells.value = cells.value.map((cell, index) => {
        const change = changes.find((c) => c.cell === index);
        return change ? { ...cell, text: change.text } : cell;
      });
      selected.value = [];
      error.value = "";
    } catch {
      error.value = t("wordProof.stale");
    }
  }
  function selectIssue(id: string) {
    if (options.isBusy() || !options.navigateToCell) return;
    const issue = issues.value.find((item) => item.id === id);
    const cell = issue && cells.value[issue.cell];
    if (!cell) return;
    const current = revision === options.getRevision();
    navigating = true;
    try {
      options.navigateToCell(cell.sheetId, cell.address);
      if (current) revision = options.getRevision();
    } finally {
      navigating = false;
    }
  }
  function ignore(ids: readonly string[]) {
    issues.value = issues.value.filter((i) => !ids.includes(i.id));
    selected.value = selected.value.filter((id) => !ids.includes(id));
  }
  return {
    extension,
    scanning,
    dictionary,
    error,
    panel,
    scope,
    cells,
    issues,
    selected,
    skipped,
    truncated,
    scanned,
    open,
    close,
    finishDictionaryEdit,
    scan,
    save,
    add,
    apply,
    addEntries,
    removeEntries,
    addMistakes,
    addAcceptedWords,
    acceptSelected,
    selectIssue,
    ignore,
  };
}
