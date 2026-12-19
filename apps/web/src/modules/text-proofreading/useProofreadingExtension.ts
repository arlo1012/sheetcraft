import { computed, onScopeDispose, ref, shallowRef } from "vue";
import type { ProofreadingRelease, ProofreadingScanner } from "./proofreading-release";

const storageKey = "sheetcraft.proofreading.installed.v1";
type Installed = Pick<ProofreadingRelease, "version" | "sha256">;

function readInstalled(): Installed | undefined {
  try {
    const info = JSON.parse(localStorage.getItem(storageKey) ?? "null");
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
  const installed = shallowRef(readInstalled());
  const candidate = shallowRef<ProofreadingRelease>();
  const scanner = shallowRef<ProofreadingScanner>();
  const busy = ref(false);
  const failed = ref(false);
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
  function uninstall() {
    disable();
    try {
      localStorage.removeItem(storageKey);
      installed.value = undefined;
    } catch {
      failed.value = true;
    }
  }

  async function request(action: "check" | "install" | "enable") {
    if (disposed || busy.value) return;
    const controller = (pending = new AbortController());
    busy.value = true;
    failed.value = false;
    let staged: ProofreadingScanner | undefined;
    try {
      const releases = await import("./proofreading-release");
      const release =
        action === "install"
          ? candidate.value
          : await releases.checkProofreadingRelease(controller.signal);
      controller.signal.throwIfAborted();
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
      staged = await releases.startProofreadingRelease(release, controller.signal);
      controller.signal.throwIfAborted();
      const info = { version: release.version, sha256: release.sha256 };
      localStorage.setItem(storageKey, JSON.stringify(info));
      const previous = scanner.value;
      scanner.value = staged;
      staged = undefined;
      installed.value = info;
      candidate.value = undefined;
      previous?.stop();
    } catch {
      staged?.stop();
      if (!controller.signal.aborted) failed.value = true;
    } finally {
      if (controller === pending) {
        pending = undefined;
        busy.value = false;
      }
    }
  }

  onScopeDispose(() => {
    disposed = true;
    disable();
  });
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
