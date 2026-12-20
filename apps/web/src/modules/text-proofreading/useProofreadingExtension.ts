import { computed, onScopeDispose, ref, shallowRef } from "vue";
import { getLocalStorage } from "../../shared/storage/localStorage";
import type { ProofreadingRelease, ProofreadingScanner } from "./proofreading-release";

const storageKey = "sheetcraft.proofreading.installed.v1";
type Installed = Pick<ProofreadingRelease, "version" | "sha256">;

function parseInstalled(raw: string | null): Installed | undefined {
  try {
    const info = JSON.parse(raw ?? "null");
    if (
      typeof info?.version === "string" &&
      /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(info.version) &&
      typeof info.sha256 === "string" &&
      /^[0-9a-f]{64}$/.test(info.sha256)
    )
      return { version: info.version, sha256: info.sha256 };
  } catch {
    // Without persisted consent the built-in scanner stays in charge.
  }
}

export function useProofreadingExtension() {
  const installed = shallowRef<Installed>();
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
    let next: Installed | undefined;
    try {
      if (storage) next = parseInstalled(storage.getItem(storageKey));
    } catch {
      storage = undefined;
    }
    if (installed.value?.version === next?.version && installed.value?.sha256 === next?.sha256)
      return { storage, changed: false };

    disable();
    installed.value = next;
    return { storage, changed: true };
  }

  function onStorage(event: StorageEvent) {
    if (event.key !== storageKey && event.key !== null) return;
    if (event.storageArea !== getLocalStorage()) return;
    syncInstalled();
  }

  function uninstall() {
    if (disposed) return;
    const { storage, changed } = syncInstalled();
    if (changed) return;
    disable();
    try {
      if (!storage) throw new Error("storage-unavailable");
      storage.removeItem(storageKey);
      installed.value = undefined;
    } catch {
      failed.value = true;
    }
  }

  async function request(action: "check" | "install" | "enable") {
    if (disposed || syncInstalled().changed || busy.value) return;
    const controller = (pending = new AbortController());
    busy.value = true;
    failed.value = false;
    let staged: ProofreadingScanner | undefined;
    try {
      const releases = await import("./proofreading-release");
      controller.signal.throwIfAborted();
      const release =
        action === "install"
          ? candidate.value
          : await releases.checkProofreadingRelease(controller.signal);
      controller.signal.throwIfAborted();
      const stored = syncInstalled();
      if (stored.changed) return;
      if (!release) throw new Error("no-release");
      // Consent for one digest cannot activate an update, even at the same version.
      if (
        action === "check" ||
        (action === "enable" &&
          (installed.value?.sha256 !== release.sha256 ||
            installed.value.version !== release.version))
      ) {
        candidate.value = release;
        return;
      }
      if (!stored.storage) throw new Error("storage-unavailable");
      staged = await releases.startProofreadingRelease(release, controller.signal);
      controller.signal.throwIfAborted();
      const { storage, changed } = syncInstalled();
      if (changed) return;
      if (!storage) throw new Error("storage-unavailable");
      if (action === "install") {
        const info = { version: release.version, sha256: release.sha256 };
        storage.setItem(storageKey, JSON.stringify(info));
        installed.value = info;
      }
      const previous = scanner.value;
      scanner.value = staged;
      staged = undefined;
      candidate.value = undefined;
      previous?.stop();
    } catch {
      if (!controller.signal.aborted) failed.value = true;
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
    uninstall,
    cancel,
  };
}
