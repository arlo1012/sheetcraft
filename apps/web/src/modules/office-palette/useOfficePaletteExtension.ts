import { computed, onScopeDispose, ref, shallowRef } from "vue";
import {
  createStorageRevision,
  getLocalStorage,
  withLocalStorageLock,
} from "../../shared/storage/localStorage";
import {
  checkOfficePaletteRelease,
  downloadOfficePalette,
  openOfficePalette,
  type OfficePaletteRelease,
  type OfficePaletteScheme,
} from "./palette-release";
import {
  migratePalettePreferences,
  OFFICE_PALETTE_STORAGE_KEY,
  readPaletteStorage,
  selectedPaletteScheme,
  selectPaletteScheme,
  type PaletteSnapshot,
  type PaletteStorageState,
} from "./palette-storage";

type PaletteStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type PaletteState = PaletteStorageState & {
  schemes?: readonly OfficePaletteScheme[];
};
const noSchemes: readonly OfficePaletteScheme[] = Object.freeze([]);

export function useOfficePaletteExtension(storage: PaletteStorage | undefined = getLocalStorage()) {
  const state = shallowRef<PaletteState>({});
  const candidate = shallowRef<OfficePaletteRelease>();
  const busy = ref(false);
  const operationFailed = ref(false);
  const storageChanged = ref(false);
  let pending: AbortController | undefined;
  let disposed = false;
  let stored: string | null | undefined;

  try {
    stored = storage?.getItem(OFFICE_PALETTE_STORAGE_KEY) ?? null;
    if (stored !== null) state.value = readPaletteStorage(stored);
  } catch {
    operationFailed.value = true;
  }

  function refreshStorage(target: PaletteStorage) {
    const raw = target.getItem(OFFICE_PALETTE_STORAGE_KEY);
    if (raw === stored) return true;
    cancel();
    stored = raw;
    state.value = raw === null ? {} : readPaletteStorage(raw);
    storageChanged.value = true;
    return false;
  }

  function onStorage(event: StorageEvent) {
    if (!storage || event.storageArea !== storage) return;
    if (event.key !== null && event.key !== OFFICE_PALETTE_STORAGE_KEY) return;
    try {
      refreshStorage(storage);
    } catch {
      disable();
      operationFailed.value = true;
    }
  }

  function checkStorage() {
    if (!storage || !refreshStorage(storage)) throw new Error("storage-unavailable");
    return storage;
  }

  function persist(
    signal: AbortSignal,
    next: PaletteSnapshot,
    schemes: readonly OfficePaletteScheme[],
  ) {
    return withLocalStorageLock(OFFICE_PALETTE_STORAGE_KEY, signal, () => {
      const target = checkStorage();
      if (state.value.issue === "corrupt-storage" || state.value.issue === "incompatible-storage")
        throw new Error("invalid-storage");
      const raw = JSON.stringify({ ...next, revision: createStorageRevision() });
      target.setItem(OFFICE_PALETTE_STORAGE_KEY, raw);
      stored = raw;
      state.value = { snapshot: next, schemes };
    });
  }

  function cancel() {
    pending?.abort();
    pending = undefined;
    candidate.value = undefined;
    busy.value = false;
    operationFailed.value = false;
  }

  function disable() {
    cancel();
    state.value = { ...state.value, schemes: undefined };
  }

  function uninstall() {
    if (disposed) return;
    cancel();
    return run((signal) =>
      withLocalStorageLock(OFFICE_PALETTE_STORAGE_KEY, signal, () => {
        const target = checkStorage();
        if (state.value.issue === "incompatible-storage") throw new Error("incompatible-storage");
        target.removeItem(OFFICE_PALETTE_STORAGE_KEY);
        stored = null;
        state.value = {};
      }),
    );
  }

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (disposed || busy.value) return;
    const controller = new AbortController();
    pending = controller;
    busy.value = true;
    operationFailed.value = false;
    try {
      if (storage) checkStorage();
      storageChanged.value = false;
      await task(controller.signal);
    } catch {
      if (!controller.signal.aborted) operationFailed.value = true;
    } finally {
      if (pending === controller) {
        pending = undefined;
        busy.value = false;
      }
    }
  }

  function check() {
    return run(async (signal) => {
      candidate.value = undefined;
      const release = await checkOfficePaletteRelease(signal);
      signal.throwIfAborted();
      if (storage) checkStorage();
      candidate.value = release;
    });
  }

  function install() {
    return run(async (signal) => {
      const release = candidate.value;
      if (!release) throw new Error("no-release");
      const { palette, schemes } = await downloadOfficePalette(release, signal);
      signal.throwIfAborted();
      const current = state.value.snapshot;
      const installed = current?.installed.release;
      const sameRelease =
        installed?.version === release.version && installed.sha256 === release.sha256;
      const preferences = await migratePalettePreferences(current, palette, schemes, signal);
      signal.throwIfAborted();
      await persist(
        signal,
        {
          storageVersion: 1,
          installed: palette,
          previous: sameRelease ? current?.previous : current?.installed,
          preferences,
        },
        schemes,
      );
      if (!signal.aborted) candidate.value = undefined;
    });
  }

  function enable() {
    return run(async (signal) => {
      const snapshot = state.value.snapshot;
      if (!snapshot) throw new Error("no-release");
      const schemes = await openOfficePalette(snapshot.installed, signal);
      signal.throwIfAborted();
      checkStorage();
      state.value = { ...state.value, schemes };
    });
  }

  function rollback() {
    return run(async (signal) => {
      const current = state.value.snapshot;
      if (!current?.previous) throw new Error("no-release");
      let schemes: readonly OfficePaletteScheme[];
      try {
        schemes = await openOfficePalette(current.previous, signal);
      } catch (error) {
        signal.throwIfAborted();
        checkStorage();
        state.value = {
          ...state.value,
          snapshot: { ...current, previous: undefined },
          issue: "corrupt-previous",
        };
        throw error;
      }
      signal.throwIfAborted();
      await persist(
        signal,
        { ...current, installed: current.previous, previous: undefined },
        schemes,
      );
      if (!signal.aborted) candidate.value = undefined;
    });
  }

  function selectScheme(id: string) {
    const { snapshot: current, schemes } = state.value;
    if (!current || !schemes) return;
    return run((signal) => {
      const preferences = selectPaletteScheme(current.installed, schemes, current.preferences, id);
      return persist(signal, { ...current, preferences }, schemes);
    });
  }

  globalThis.window?.addEventListener("storage", onStorage);
  onScopeDispose(() => {
    disposed = true;
    globalThis.window?.removeEventListener("storage", onStorage);
    disable();
  });

  return {
    installed: computed(() => state.value.snapshot?.installed.release),
    previous: computed(() => state.value.snapshot?.previous?.release),
    active: computed(() => state.value.schemes !== undefined),
    schemes: computed(() => state.value.schemes ?? noSchemes),
    selectedScheme: computed(() => {
      const { snapshot, schemes } = state.value;
      if (snapshot && schemes)
        return selectedPaletteScheme(snapshot.installed, schemes, snapshot.preferences);
    }),
    candidate: computed(() => candidate.value),
    busy: computed(() => busy.value),
    failed: computed(() => operationFailed.value || storageChanged.value || !!state.value.issue),
    issue: computed(
      () => state.value.issue ?? (storageChanged.value ? "storage-changed" : undefined),
    ),
    check,
    install,
    enable,
    rollback,
    selectScheme,
    disable,
    uninstall,
    cancel,
  };
}
