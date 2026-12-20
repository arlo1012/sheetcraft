import { effectScope, type EffectScope } from "vue";
import { afterEach, expect, test, vi } from "vitest";
import { useProofreadingExtension } from "../../../modules/text-proofreading/useProofreadingExtension";
import type { ProofreadingScanner } from "../../../modules/text-proofreading/proofreading-release";

const { check, start } = vi.hoisted(() => ({ check: vi.fn(), start: vi.fn() }));
vi.mock("../../../modules/text-proofreading/proofreading-release", () => ({
  checkProofreadingRelease: check,
  startProofreadingRelease: start,
}));
const storageKey = "sheetcraft.proofreading.installed.v1";
const release = { version: "1.0.0", sha256: "a".repeat(64) };
const update = { version: "1.1.0", sha256: "b".repeat(64) };
const owners: EffectScope[] = [];

function mountExtension() {
  const owner = effectScope();
  owners.push(owner);
  return { owner, extension: owner.run(useProofreadingExtension)! };
}
function scanner() {
  return { stop: vi.fn(), scan: vi.fn() };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

function notifyStorage(options: StorageEventInit = {}) {
  window.dispatchEvent(
    new StorageEvent("storage", { storageArea: localStorage, key: storageKey, ...options }),
  );
}

afterEach(() => {
  owners.splice(0).forEach((owner) => owner.stop());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  localStorage.clear();
});

test("a persisted installation needs fresh consent for different bytes with the same version", async () => {
  const first = mountExtension();
  const original = scanner();
  check.mockResolvedValueOnce(release);
  start.mockResolvedValueOnce(original);
  await first.extension.check();
  expect(start).not.toHaveBeenCalled();
  await first.extension.install();
  expect(first.extension.scanner.value).toBe(original);
  first.owner.stop();
  expect(original.stop).toHaveBeenCalledOnce();
  const { extension } = mountExtension();
  expect(extension.active.value).toBe(false);
  expect(extension.installed.value).toEqual(release);
  const update = { ...release, sha256: "b".repeat(64) };
  check.mockResolvedValueOnce(update);
  await extension.enable();
  expect(extension.candidate.value).toEqual(update);
  expect(start).toHaveBeenCalledOnce();
  extension.cancel();
  expect(extension.installed.value).toEqual(release);
});

test("failed storage and cancelled upgrades keep the original scanner and dispose late results", async () => {
  const { extension } = mountExtension();
  const original = scanner(),
    rejected = scanner(),
    late = scanner();
  check.mockResolvedValueOnce(release).mockResolvedValueOnce({ ...release, version: "1.1.0" });
  start.mockResolvedValueOnce(original).mockResolvedValueOnce(rejected);
  await extension.check();
  await extension.install();
  await extension.check();
  const storage = localStorage;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.getItem(key),
    setItem() {
      throw Error("quota");
    },
  });
  await extension.install();
  vi.unstubAllGlobals();
  expect(rejected.stop).toHaveBeenCalledOnce();
  expect(extension.failed.value).toBe(true);
  expect(extension.scanner.value).toBe(original);
  const worker = deferred<ProofreadingScanner>();
  start.mockReturnValueOnce(worker.promise);
  const pending = extension.install();
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(3));
  extension.cancel();
  expect(start.mock.lastCall![1].aborted).toBe(true);
  worker.resolve(late);
  await pending;
  expect(late.stop).toHaveBeenCalledOnce();
  expect(extension.scanner.value).toBe(original);
  expect(original.stop).not.toHaveBeenCalled();
  expect(extension.installed.value).toEqual(release);
  localStorage.setItem("sheetcraft.word-proofreading.v1", "keep");
  await extension.uninstall();
  expect(localStorage.getItem("sheetcraft.word-proofreading.v1")).toBe("keep");
  expect(original.stop).toHaveBeenCalledOnce();
  expect(mountExtension().extension.installed.value).toBeUndefined();
});

test("a pending check cannot reactivate a disposed instance", async () => {
  const { owner, extension } = mountExtension();
  const manifest = deferred<typeof release>();
  check.mockReturnValueOnce(manifest.promise);
  const pending = extension.check();
  await vi.waitFor(() => expect(check).toHaveBeenCalledOnce());
  owner.stop();
  manifest.resolve(release);
  await pending;
  localStorage.setItem(storageKey, JSON.stringify(release));
  notifyStorage();
  expect(extension.installed.value).toBeUndefined();
  expect(extension.candidate.value).toBeUndefined();
  await extension.check();
  expect(check).toHaveBeenCalledOnce();
  expect(start).not.toHaveBeenCalled();
});

test.each([
  { name: "uninstalled", latest: undefined },
  { name: "upgraded", latest: update },
  { name: "replaced at the same version", latest: { ...release, sha256: update.sha256 } },
])("revokes the scanner and pending check when the recorded pack is $name", async ({ latest }) => {
  localStorage.setItem(storageKey, JSON.stringify(release));
  const { extension } = mountExtension();
  const original = scanner();
  check.mockResolvedValueOnce(release).mockResolvedValueOnce(update);
  start.mockResolvedValueOnce(original);
  await extension.enable();
  await extension.check();
  expect(extension.candidate.value).toEqual(update);

  const pending = deferred<typeof update>();
  check.mockReturnValueOnce(pending.promise);
  const request = extension.check();
  await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(3));
  if (latest) localStorage.setItem(storageKey, JSON.stringify(latest));
  else localStorage.clear();
  notifyStorage({ key: latest ? storageKey : null, newValue: JSON.stringify(release) });

  expect(check.mock.lastCall![0].aborted).toBe(true);
  expect(extension.busy.value).toBe(false);
  expect(extension.candidate.value).toBeUndefined();
  expect(extension.active.value).toBe(false);
  expect(extension.installed.value).toEqual(latest);
  expect(original.stop).toHaveBeenCalledOnce();
  pending.resolve(update);
  await request;
  expect(extension.candidate.value).toBeUndefined();
  expect(start).toHaveBeenCalledOnce();
});

test.each([{ revision: undefined }, { revision: "installation" }])(
  "ignores unrelated events and equivalent records with revision $revision and disables only the local scanner",
  async ({ revision }) => {
    const raw = JSON.stringify({ revision, sha256: release.sha256, version: release.version });
    localStorage.setItem(storageKey, raw);
    const { extension } = mountExtension();
    const original = scanner();
    check.mockResolvedValueOnce(release);
    start.mockResolvedValueOnce(original);
    await extension.enable();
    expect(localStorage.getItem(storageKey)).toBe(raw);

    localStorage.setItem(storageKey, JSON.stringify({ ...release, revision }));
    notifyStorage({ newValue: JSON.stringify(update) });
    localStorage.removeItem(storageKey);
    notifyStorage({ key: "other-key" });
    notifyStorage({ storageArea: sessionStorage });
    expect(extension.scanner.value).toBe(original);
    expect(original.stop).not.toHaveBeenCalled();

    localStorage.setItem(storageKey, raw);
    extension.disable();
    expect(original.stop).toHaveBeenCalledOnce();
    expect(extension.active.value).toBe(false);
    expect(extension.installed.value).toEqual(release);
    expect(localStorage.getItem(storageKey)).toBe(raw);
  },
);

test.each(["enable", "install"] as const)(
  "a pending %s cannot restore consent removed before its worker finishes",
  async (action) => {
    localStorage.setItem(storageKey, JSON.stringify(release));
    const { extension } = mountExtension();
    check.mockResolvedValueOnce(action === "enable" ? release : update);
    if (action === "install") await extension.check();
    const staged = scanner();
    const pending = deferred<ProofreadingScanner>();
    start.mockReturnValueOnce(pending.promise);
    const request = extension[action]();
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    localStorage.removeItem(storageKey);
    pending.resolve(staged);
    await request;

    expect(localStorage.getItem(storageKey)).toBeNull();
    expect(extension.installed.value).toBeUndefined();
    expect(extension.candidate.value).toBeUndefined();
    expect(extension.active.value).toBe(false);
    expect(staged.stop).toHaveBeenCalledOnce();
  },
);

test("checks stored consent again before starting a worker after a manifest request", async () => {
  localStorage.setItem(storageKey, JSON.stringify(release));
  const { extension } = mountExtension();
  const pending = deferred<typeof release>();
  check.mockReturnValueOnce(pending.promise);
  const request = extension.enable();
  await vi.waitFor(() => expect(check).toHaveBeenCalledOnce());
  localStorage.removeItem(storageKey);
  pending.resolve(release);
  await request;
  expect(start).not.toHaveBeenCalled();
  expect(extension.installed.value).toBeUndefined();
  expect(extension.candidate.value).toBeUndefined();
});

test("a stale install or removal leaves the newer persisted release in place", async () => {
  localStorage.setItem(storageKey, JSON.stringify(release));
  const installer = mountExtension().extension;
  const remover = mountExtension().extension;
  check.mockResolvedValueOnce(release);
  await installer.check();
  const saved = JSON.stringify(update);
  localStorage.setItem(storageKey, saved);

  await installer.install();
  await remover.uninstall();
  expect(start).not.toHaveBeenCalled();
  expect(installer.candidate.value).toBeUndefined();
  expect(installer.installed.value).toEqual(update);
  expect(remover.installed.value).toEqual(update);
  expect(localStorage.getItem(storageKey)).toBe(saved);
});

test.each(["candidate", "install", "enable"] as const)(
  "a stale %s is revoked after another page reinstalls identical bytes",
  async (action) => {
    const other = mountExtension().extension;
    const original = scanner();
    check.mockResolvedValueOnce(release);
    start.mockResolvedValueOnce(original);
    await other.check();
    await other.install();
    const initial = localStorage.getItem(storageKey)!;

    const { extension } = mountExtension();
    const staged = scanner();
    const worker = deferred<ProofreadingScanner>();
    check.mockResolvedValueOnce(action === "enable" ? release : update);
    if (action !== "enable") await extension.check();
    let pending: Promise<void> | undefined;
    if (action !== "candidate") {
      start.mockReturnValueOnce(worker.promise);
      pending = extension[action]();
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    }

    await other.uninstall();
    expect(localStorage.getItem(storageKey)).toBeNull();
    check.mockResolvedValueOnce(release);
    start.mockResolvedValueOnce(scanner());
    await other.check();
    await other.install();
    const reinstalled = localStorage.getItem(storageKey)!;

    // The old page runs before the queued storage events arrive.
    if (pending) {
      worker.resolve(staged);
      await pending;
      expect(staged.stop).toHaveBeenCalledOnce();
    } else {
      start.mockResolvedValueOnce(staged);
      await extension.install();
      expect(start).toHaveBeenCalledTimes(2);
    }
    expect(extension.active.value).toBe(false);
    expect(extension.candidate.value).toBeUndefined();
    expect(extension.installed.value).toEqual(release);
    expect(localStorage.getItem(storageKey)).toBe(reinstalled);
    expect(JSON.parse(reinstalled)).toEqual({ ...release, revision: expect.any(String) });
    expect(JSON.parse(reinstalled).revision).not.toBe(JSON.parse(initial).revision);
  },
);

test.each(["install", "uninstall"] as const)(
  "rechecks consent when a competing page commits before the %s lock is granted",
  async (action) => {
    localStorage.setItem(storageKey, JSON.stringify(release));
    const { extension } = mountExtension();
    const staged = scanner();
    check.mockResolvedValueOnce(update);
    start.mockResolvedValueOnce(staged);
    if (action === "install") await extension.check();
    const request = vi.fn(async (key: string, _options: LockOptions, commit: () => void) => {
      if (action === "install") localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(update));
      commit();
    });
    vi.stubGlobal("navigator", { locks: { request } });

    await extension[action]();

    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]![0]).toBe(storageKey);
    expect(localStorage.getItem(storageKey)).toBe(
      action === "install" ? null : JSON.stringify(update),
    );
    expect(extension.installed.value).toEqual(action === "install" ? undefined : update);
    expect(extension.active.value).toBe(false);
    expect(staged.stop).toHaveBeenCalledTimes(action === "install" ? 1 : 0);
  },
);

test("cancelling a queued install retires its staged worker without writing consent", async () => {
  const { extension } = mountExtension();
  const staged = scanner();
  const grant = deferred<void>();
  const request = vi.fn(async (_key: string, _options: LockOptions, commit: () => void) => {
    await grant.promise;
    commit();
  });
  vi.stubGlobal("navigator", { locks: { request } });
  check.mockResolvedValueOnce(release);
  start.mockResolvedValueOnce(staged);
  await extension.check();
  const pending = extension.install();
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(localStorage.getItem(storageKey)).toBeNull();
  extension.cancel();
  expect(request.mock.calls[0]![1].signal?.aborted).toBe(true);
  grant.resolve();
  await pending;
  expect(staged.stop).toHaveBeenCalledOnce();
  expect(extension.active.value).toBe(false);
  expect(extension.failed.value).toBe(false);
  expect(localStorage.getItem(storageKey)).toBeNull();
});

test("a committed upgrade switches scanners before the lock promise settles", async () => {
  localStorage.setItem(storageKey, JSON.stringify(release));
  const { extension } = mountExtension();
  const original = scanner();
  const replacement = scanner();
  check.mockResolvedValueOnce(release).mockResolvedValueOnce(update);
  start.mockResolvedValueOnce(original).mockResolvedValueOnce(replacement);
  await extension.enable();
  await extension.check();

  const committed = deferred<void>();
  const finish = deferred<void>();
  vi.stubGlobal("navigator", {
    locks: {
      async request(_key: string, _options: LockOptions, commit: () => void) {
        commit();
        committed.resolve();
        await finish.promise;
      },
    },
  });

  const installing = extension.install();
  await committed.promise;
  extension.cancel();
  finish.resolve();
  await installing;
  expect(JSON.parse(localStorage.getItem(storageKey)!)).toEqual({
    ...update,
    revision: expect.any(String),
  });
  expect(extension.installed.value).toEqual(update);
  expect(extension.scanner.value).toBe(replacement);
  expect(original.stop).toHaveBeenCalledOnce();
  expect(replacement.stop).not.toHaveBeenCalled();
});

test("a denied lock never retries an unguarded write", async () => {
  localStorage.setItem(storageKey, JSON.stringify(release));
  const { extension } = mountExtension();
  const request = vi.fn().mockRejectedValue(new DOMException("denied", "SecurityError"));
  vi.stubGlobal("navigator", { locks: { request } });
  await extension.uninstall();
  expect(extension.failed.value).toBe(true);
  expect(extension.installed.value).toEqual(release);
  expect(localStorage.getItem(storageKey)).toBe(JSON.stringify(release));
});

test("can check without storage but never starts a worker it cannot install", async () => {
  vi.stubGlobal("localStorage", undefined);
  const { extension } = mountExtension();
  check.mockResolvedValueOnce(release);

  await extension.check();
  expect(extension.candidate.value).toEqual(release);
  await extension.install();
  expect(start).not.toHaveBeenCalled();
  expect(extension.failed.value).toBe(true);
  expect(extension.active.value).toBe(false);
});

test("page teardown stops the scanner and detaches storage synchronization", async () => {
  localStorage.setItem(storageKey, JSON.stringify(release));
  const { owner, extension } = mountExtension();
  const original = scanner();
  check.mockResolvedValueOnce(release);
  start.mockResolvedValueOnce(original);
  await extension.enable();

  window.dispatchEvent(new Event("pagehide"));
  localStorage.removeItem(storageKey);
  notifyStorage();
  owner.stop();
  await extension.enable();

  expect(original.stop).toHaveBeenCalledOnce();
  expect(extension.installed.value).toEqual(release);
  expect(extension.active.value).toBe(false);
  expect(check).toHaveBeenCalledOnce();
});

test("a page restored from the back-forward cache rechecks consent and stays inactive", async () => {
  localStorage.setItem(storageKey, JSON.stringify(release));
  const { extension } = mountExtension();
  const original = scanner();
  check.mockResolvedValueOnce(release);
  start.mockResolvedValueOnce(original);
  await extension.enable();

  window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
  localStorage.setItem(storageKey, JSON.stringify(update));
  window.dispatchEvent(new Event("pageshow"));
  expect(original.stop).toHaveBeenCalledOnce();
  expect(extension.installed.value).toEqual(update);
  expect(extension.active.value).toBe(false);
  expect(start).toHaveBeenCalledOnce();

  check.mockResolvedValueOnce(update);
  start.mockResolvedValueOnce(scanner());
  await extension.enable();
  expect(extension.active.value).toBe(true);
});
