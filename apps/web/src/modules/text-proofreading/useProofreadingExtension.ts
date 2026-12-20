import { computed, onScopeDispose, ref, shallowRef } from "vue";
import {
  createStorageRevision,
  getLocalStorage,
  withLocalStorageLock,
} from "../../shared/storage/localStorage";
import type { ProofreadingRelease, ProofreadingScanner } from "./proofreading-release";

const storageKey = "sheetcraft.proofreading.installed.v1";
type Installed = Pick<ProofreadingRelease, "version" | "sha256">;
type InstalledRecord = Installed & { revision?: string };

function parseInstalled(raw: string | null): InstalledRecord | undefined {
  try {
    const info = JSON.parse(raw ?? "null");
    if (
      typeof info?.version === "string" &&
      /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(info.version) &&
      typeof info.sha256 === "string" &&
      /^[0-9a-f]{64}$/.test(info.sha256)
    )
      return {
        version: info.version,
        sha256: info.sha256,
        revision: typeof info.revision === "string" ? info.revision : undefined,
      };
  } catch {
    // Without persisted consent the built-in scanner stays in charge.
  }
}

export function useProofreadingExtension() {
  const installedRecord = shallowRef<InstalledRecord>();
  const installed = computed<Installed | undefined>(() => {
    const record = installedRecord.value;
    return record && { version: record.version, sha256: record.sha256 };
  });
  const candidate = shallowRef<ProofreadingRelease>();
  const scanner = shallowRef<ProofreadingScanner>();
  const busy = ref(false);
  const failed = ref(false);
  const browser = globalThis.window;
  let pending: AbortController | undefined;
  let disposed = false;

  function cancel() {
    pending?.abort();
    pending = undefined;
    candidate.value = undefined;
    busy.value = false;
    failed.value = false;
  }
  function disable() {
    cancel();
    scanner.value?.stop();
    scanner.value = undefined;
  }

  function syncInstalled() {
    let storage = getLocalStorage();
    let next: InstalledRecord | undefined;
    try {
      if (storage) next = parseInstalled(storage.getItem(storageKey));
    } catch {
      storage = undefined;
    }
    const current = installedRecord.value;
    if (
      current?.version === next?.version &&
      current?.sha256 === next?.sha256 &&
      current?.revision === next?.revision
    )
      return { storage, changed: false };

    disable();
    installedRecord.value = next;
    return { storage, changed: true };
  }

  function onStorage(event: StorageEvent) {
    if (event.key !== storageKey && event.key !== null) return;
    if (event.storageArea !== getLocalStorage()) return;
    syncInstalled();
  }

  function commitInstalled(signal: AbortSignal, commit: (storage: Storage) => void) {
    return withLocalStorageLock(storageKey, signal, () => {
      const { storage, changed } = syncInstalled();
      if (changed) return;
      if (!storage) throw new Error("storage-unavailable");
      commit(storage);
    });
  }

  async function request(action: "check" | "install" | "enable" | "uninstall") {
    if (disposed) return;
    if (action === "uninstall") disable();
    if (syncInstalled().changed || busy.value) return;
    const controller = (pending = new AbortController());
    const { signal } = controller;
    busy.value = true;
    failed.value = false;
    let staged: ProofreadingScanner | undefined;
    try {
      if (action === "uninstall") {
        await commitInstalled(signal, (storage) => {
          storage.removeItem(storageKey);
          installedRecord.value = undefined;
        });
        return;
      }
      const releases = await import("./proofreading-release");
      signal.throwIfAborted();
      const release =
        action === "install" ? candidate.value : await releases.checkProofreadingRelease(signal);
      signal.throwIfAborted();
      const stored = syncInstalled();
      if (stored.changed) return;
      if (!release) throw new Error("no-release");
      // Consent for one digest cannot activate an update, even at the same version.
      if (
        action === "check" ||
        (action === "enable" &&
          (installedRecord.value?.sha256 !== release.sha256 ||
            installedRecord.value.version !== release.version))
      ) {
        candidate.value = release;
        return;
      }
      if (!stored.storage) throw new Error("storage-unavailable");
      staged = await releases.startProofreadingRelease(release, signal);
      function activate() {
        const previous = scanner.value;
        scanner.value = staged;
        staged = undefined;
        candidate.value = undefined;
        previous?.stop();
      }

      if (action === "install") {
        await commitInstalled(signal, (storage) => {
          const accepted = {
            version: release.version,
            sha256: release.sha256,
            revision: createStorageRevision(),
          };
          // The dialog can close before the lock promise settles. Transfer
          // ownership of the staged worker in the same turn as consent.
          storage.setItem(storageKey, JSON.stringify(accepted));
          installedRecord.value = accepted;
          activate();
        });
      } else {
        signal.throwIfAborted();
        if (!syncInstalled().changed) activate();
      }
    } catch {
      if (!signal.aborted) failed.value = true;
    } finally {
      staged?.stop();
      if (controller === pending) {
        pending = undefined;
        busy.value = false;
      }
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    browser?.removeEventListener("storage", onStorage);
    browser?.removeEventListener("pagehide", onPageHide);
    browser?.removeEventListener("pageshow", syncInstalled);
    disable();
  }

  function onPageHide(event: PageTransitionEvent) {
    if (event.persisted) disable();
    else dispose();
  }

  syncInstalled();
  browser?.addEventListener("storage", onStorage);
  browser?.addEventListener("pagehide", onPageHide);
  browser?.addEventListener("pageshow", syncInstalled);
  onScopeDispose(dispose);
  return {
    scanner,
    installed,
    candidate,
    busy,
    failed,
    active: computed(() => !!scanner.value),
    check: () => request("check"),
    install: () => request("install"),
    enable: () => request("enable"),
    disable,
    uninstall: () => request("uninstall"),
    cancel,
  };
}
