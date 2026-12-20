import { computed, onScopeDispose, ref, shallowRef } from "vue";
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
  readPaletteSnapshot,
  selectedPaletteScheme,
  selectPaletteScheme,
  type PaletteSnapshot,
} from "./palette-storage";

type PaletteStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type PaletteState = {
  snapshot?: PaletteSnapshot;
  schemes?: readonly OfficePaletteScheme[];
};
const noSchemes: readonly OfficePaletteScheme[] = Object.freeze([]);

function browserStorage(): PaletteStorage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function useOfficePaletteExtension(storage: PaletteStorage | undefined = browserStorage()) {
  const state = shallowRef<PaletteState>({});
  const candidate = shallowRef<OfficePaletteRelease>();
  const busy = ref(false);
  const failed = ref(false);
  let pending: AbortController | undefined;
  let disposed = false;
  let stored: string | null = null;
  let invalidStorage = false;

  try {
    stored = storage?.getItem(OFFICE_PALETTE_STORAGE_KEY) ?? null;
    if (stored !== null) state.value = { snapshot: readPaletteSnapshot(stored) };
  } catch {
    invalidStorage = true;
    failed.value = true;
  }

  function checkStorage() {
    if (!storage || storage.getItem(OFFICE_PALETTE_STORAGE_KEY) !== stored)
      throw new Error("storage-unavailable");
    return storage;
  }

  function persist(next: PaletteSnapshot, schemes: readonly OfficePaletteScheme[]) {
    if (invalidStorage) throw new Error("invalid-storage");
    const target = checkStorage();
    const raw = JSON.stringify(next);
    target.setItem(OFFICE_PALETTE_STORAGE_KEY, raw);
    stored = raw;
    state.value = { snapshot: next, schemes };
  }

  function cancel() {
    pending?.abort();
    pending = undefined;
    candidate.value = undefined;
    busy.value = false;
    failed.value = false;
  }

  function disable() {
    cancel();
    state.value = { snapshot: state.value.snapshot };
  }

  function uninstall() {
    if (disposed) return;
    cancel();
    try {
      checkStorage().removeItem(OFFICE_PALETTE_STORAGE_KEY);
      stored = null;
      invalidStorage = false;
      state.value = {};
    } catch {
      failed.value = true;
    }
  }

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (disposed || busy.value) return;
    const controller = new AbortController();
    pending = controller;
    busy.value = true;
    failed.value = false;
    try {
      await task(controller.signal);
    } catch {
      if (!controller.signal.aborted) failed.value = true;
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
      persist(
        {
          storageVersion: 1,
          installed: palette,
          previous: sameRelease ? current?.previous : current?.installed,
          preferences,
        },
        schemes,
      );
      candidate.value = undefined;
    });
  }

  function enable() {
    return run(async (signal) => {
      const snapshot = state.value.snapshot;
      if (!snapshot) throw new Error("no-release");
      const schemes = await openOfficePalette(snapshot.installed, signal);
      signal.throwIfAborted();
      state.value = { snapshot, schemes };
    });
  }

  function rollback() {
    return run(async (signal) => {
      const current = state.value.snapshot;
      if (!current?.previous) throw new Error("no-release");
      const schemes = await openOfficePalette(current.previous, signal);
      signal.throwIfAborted();
      persist({ ...current, installed: current.previous, previous: undefined }, schemes);
      candidate.value = undefined;
    });
  }

  function selectScheme(id: string) {
    const { snapshot: current, schemes } = state.value;
    if (disposed || busy.value || !current || !schemes) return;
    try {
      const preferences = selectPaletteScheme(current.installed, schemes, current.preferences, id);
      persist({ ...current, preferences }, schemes);
      failed.value = false;
    } catch {
      failed.value = true;
    }
  }

  onScopeDispose(() => {
    disposed = true;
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
    failed: computed(() => failed.value),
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
