import { shallowRef } from "vue";
import {
  createStorageRevision,
  getLocalStorage,
  withLocalStorageLock,
} from "../shared/storage/localStorage";
import type { createWorkspaceExtensions } from "./workspace-extensions";
import {
  parseSelectionPluginManifest,
  type SelectionPluginManifest,
} from "../modules/plugin-sandbox";

const storageKey = "sheetcraft.selection-plugins.v1";
const maxItems = 12;
export type NumberGrant = ReturnType<
  ReturnType<typeof createWorkspaceExtensions>["openNumberSelection"]
>;
export type OpenPluginSelection = (id: string, operation: "statistics" | "truncate") => NumberGrant;
export type PluginPackage = Readonly<{ manifest: SelectionPluginManifest; json: string }>;
type Installed = Readonly<{ current: PluginPackage; previous?: PluginPackage }>;

export function selectionPackage(json: string): PluginPackage {
  const manifest = parseSelectionPluginManifest(json);
  return Object.freeze({ manifest, json: JSON.stringify(manifest) });
}

function decode(raw: string | null): Installed[] {
  if (raw === null) return [];
  if (raw.length > 128 * 1024) throw new Error("too-large");
  const record: unknown = JSON.parse(raw);
  // Existing libraries are bare arrays. Migrate on the next confirmed write.
  let stored = record;
  if (record && typeof record === "object" && !Array.isArray(record)) {
    if (
      !("storageVersion" in record) ||
      record.storageVersion !== 1 ||
      !("revision" in record) ||
      typeof record.revision !== "string" ||
      !record.revision ||
      !("entries" in record)
    )
      throw new Error("invalid");
    stored = record.entries;
  }
  if (!Array.isArray(stored) || stored.length > maxItems) throw new Error("invalid");
  const ids = new Set<string>();
  return stored.map((item) => {
    if (!Array.isArray(item) || item.length < 1 || item.length > 2) throw new Error("invalid");
    const current = selectionPackage(item[0]);
    const previous = item.length === 2 ? selectionPackage(item[1]) : undefined;
    const { id } = current.manifest;
    if (ids.has(id) || (previous && previous.manifest.id !== id)) throw new Error("invalid");
    ids.add(id);
    return Object.freeze({ current, previous });
  });
}

function requireStorage(): Storage {
  const storage = getLocalStorage();
  if (!storage) throw new Error("unavailable");
  return storage;
}

/** No code or run grants are persisted. A candidate is staged by the dialog before replacing its predecessor. */
export function openSelectionPluginLibrary() {
  let original = requireStorage().getItem(storageKey);
  const installed = shallowRef<readonly Installed[]>(decode(original));
  function assertCurrent() {
    if (requireStorage().getItem(storageKey) !== original) throw new Error("unavailable");
  }
  function write(next: Installed[], signal?: AbortSignal) {
    const expected = original;
    if (next.length > maxItems) throw new Error("unavailable");
    const raw = JSON.stringify({
      storageVersion: 1,
      revision: createStorageRevision(),
      entries: next.map(({ current, previous }) =>
        previous ? [current.json, previous.json] : [current.json],
      ),
    });
    if (raw.length > 128 * 1024) throw new Error("too-large");
    return withLocalStorageLock(storageKey, signal, () => {
      if (original !== expected) throw new Error("unavailable");
      assertCurrent();
      requireStorage().setItem(storageKey, raw);
      original = raw;
      installed.value = next;
    });
  }
  async function install(json: string, signal?: AbortSignal) {
    const current = selectionPackage(json);
    const remaining = [...installed.value];
    const index = remaining.findIndex((entry) => entry.current.manifest.id === current.manifest.id);
    const existing = remaining[index];
    if (existing?.current.json === current.json) return assertCurrent();
    if (index >= 0) remaining.splice(index, 1);
    await write([{ current, previous: existing?.current }, ...remaining], signal);
  }
  function remove(id: string, signal?: AbortSignal) {
    return write(
      installed.value.filter((entry) => entry.current.manifest.id !== id),
      signal,
    );
  }
  return { installed, install, remove, assertCurrent };
}
