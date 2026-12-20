import { afterEach, expect, test, vi } from "vitest";
import { effectScope, type EffectScope } from "vue";
import {
  checkOfficePaletteRelease,
  downloadOfficePalette,
  validateOfficePaletteRelease,
} from "../../../modules/office-palette/palette-release";
import {
  OFFICE_PALETTE_STORAGE_KEY,
  readPaletteStorage,
  readV1PaletteIndex,
} from "../../../modules/office-palette/palette-storage";
import { useOfficePaletteExtension } from "../../../modules/office-palette/useOfficePaletteExtension";

const colors = Array.from({ length: 10 }, (_, index) => `#12345${index}`);
const boardroom = { id: "boardroom", name: { "zh-CN": "商务简报", "en-US": "Boardroom" }, colors };
const signals = { id: "signals", name: { "zh-CN": "审阅标记", "en-US": "Signals" }, colors };
const chart = { id: "chart", name: { "zh-CN": "数据序列", "en-US": "Chart" }, colors };

async function published(paletteVersion: 1 | 2, schemes: unknown[]) {
  const source = JSON.stringify({ version: paletteVersion, schemes });
  const bytes = new TextEncoder().encode(source);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const sha256 = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const version = `${paletteVersion}.0.0`;
  const release = {
    id: "sheetcraft.office-palette",
    apiVersion: 1,
    paletteVersion,
    version,
    entry: `office-palette-${version}-${sha256.slice(0, 12)}.json`,
    permissions: ["palette.standard-colors"],
    dependencies: [],
    sha256,
  };
  return { source, release };
}

const v1 = await published(1, [boardroom, signals]);
const v2 = await published(2, [signals, boardroom, chart]);
const manifestUrl = new URL("/extensions/office-palette/release.json", location.href);
const scopes: EffectScope[] = [];

function mountPalette(storage?: Parameters<typeof useOfficePaletteExtension>[0]) {
  const scope = effectScope();
  scopes.push(scope);
  return scope.run(() => useOfficePaletteExtension(storage))!;
}

function site(initial: { source: string; release: { entry: string } } = v1) {
  let current = initial;
  const fetch = vi.fn(async (url: URL) => {
    if (url.href === manifestUrl.href) return Response.json(current.release);
    if (
      url.href ===
      new URL(`/extensions/office-palette/${current.release.entry}`, location.href).href
    )
      return new Response(current.source);
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", fetch);
  return { fetch, publish: (release: typeof initial) => (current = release) };
}

afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop();
  localStorage.removeItem(OFFICE_PALETTE_STORAGE_KEY);
  vi.unstubAllGlobals();
});

test("requires confirmation, migrates a V1 index through a V2 reorder, and preserves both readers' preferences", async () => {
  const remote = site();
  const palette = mountPalette();
  expect(remote.fetch).not.toHaveBeenCalled();
  expect(palette.selectedScheme.value).toBeUndefined();
  await palette.check();
  expect(remote.fetch.mock.calls).toEqual([
    [manifestUrl, expect.objectContaining({ credentials: "omit", redirect: "error" })],
  ]);
  expect(palette.candidate.value?.version).toBe("1.0.0");
  expect(palette.active.value).toBe(false);
  expect(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)).toBeNull();
  await palette.install();
  await palette.selectScheme("signals");
  expect(palette.selectedScheme.value?.id).toBe("signals");

  remote.publish(v2);
  await palette.check();
  expect(palette.installed.value?.version).toBe("1.0.0");
  await palette.install();
  expect(palette.installed.value?.version).toBe("2.0.0");
  expect(palette.previous.value?.version).toBe("1.0.0");
  expect(palette.schemes.value.map(({ id }) => id)).toEqual(["signals", "boardroom", "chart"]);
  expect(palette.selectedScheme.value?.id).toBe("signals");
  await palette.selectScheme("chart");
  const saved = readPaletteStorage(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)!).snapshot!;
  expect(saved.preferences.v2).toEqual({ selectedId: "chart" });
  expect(readV1PaletteIndex(saved.preferences, v1.release.sha256)).toBe(1);

  remote.fetch.mockClear();
  palette.disable();
  expect(palette.selectedScheme.value).toBeUndefined();
  expect(palette.installed.value?.version).toBe("2.0.0");
  const reopened = mountPalette();
  expect(reopened.active.value).toBe(false);
  await reopened.enable();
  expect(reopened.selectedScheme.value?.id).toBe("chart");
  await reopened.rollback();
  expect(reopened.previous.value).toBeUndefined();
  expect(reopened.installed.value?.version).toBe("1.0.0");
  expect(reopened.selectedScheme.value?.id).toBe("signals");
  expect(remote.fetch).not.toHaveBeenCalled();

  await reopened.check();
  await reopened.install();
  expect(reopened.selectedScheme.value?.id).toBe("chart");
  await reopened.uninstall();
  expect(reopened.installed.value).toBeUndefined();
  expect(reopened.active.value).toBe(false);
  expect(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)).toBeNull();
});

test("retains the installed palette and its preferences across bad releases and failed writes", async () => {
  const remote = site();
  const storage = {
    getItem: localStorage.getItem.bind(localStorage),
    setItem: vi.fn(localStorage.setItem.bind(localStorage)),
    removeItem: vi.fn(localStorage.removeItem.bind(localStorage)),
  };
  const palette = mountPalette(storage);
  await palette.check();
  await palette.install();
  await palette.selectScheme("signals");
  const saved = localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY);
  const malformed = await published(2, [
    signals,
    { ...boardroom, colors: [...colors.slice(1), colors[1]] },
  ]);

  for (const release of [
    { ...v2, source: v1.source },
    malformed,
    { ...v2, release: { ...v2.release, paletteVersion: 99 } },
    { ...v2, release: { ...v2.release, permissions: ["workbook.read"] } },
  ]) {
    remote.publish(release);
    await palette.check();
    if (palette.candidate.value) await palette.install();
    expect(palette.failed.value).toBe(true);
    expect(palette.installed.value?.version).toBe("1.0.0");
    expect(palette.selectedScheme.value?.id).toBe("signals");
    expect(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)).toBe(saved);
  }

  remote.publish(v2);
  await palette.check();
  storage.setItem.mockImplementationOnce(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  await palette.install();
  expect(palette.failed.value).toBe(true);
  expect(palette.candidate.value?.version).toBe("2.0.0");
  expect(palette.installed.value?.version).toBe("1.0.0");
  expect(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)).toBe(saved);
  await palette.install();
  await palette.selectScheme("chart");
  const upgraded = localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY);
  storage.setItem.mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  await palette.selectScheme("boardroom");
  await palette.rollback();
  expect(palette.failed.value).toBe(true);
  expect(palette.installed.value?.version).toBe("2.0.0");
  expect(palette.selectedScheme.value?.id).toBe("chart");
  expect(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)).toBe(upgraded);
});

test("cancelling an install makes a late response harmless, including after a new operation starts", async () => {
  const remote = site();
  const palette = mountPalette();
  await palette.check();
  await palette.install();
  const saved = localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY);
  remote.publish(v2);
  await palette.check();
  let deliver!: (response: Response) => void;
  remote.fetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        deliver = resolve;
      }),
  );
  const loading = palette.install();
  expect(palette.busy.value).toBe(true);
  palette.cancel();
  await palette.check();
  deliver(new Response(v2.source));
  await loading;
  expect(palette.candidate.value?.version).toBe("2.0.0");
  expect(palette.installed.value?.version).toBe("1.0.0");
  expect(palette.failed.value).toBe(false);
  expect(palette.busy.value).toBe(false);
  expect(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)).toBe(saved);
});

test("a late download cannot replace changes from another tab even before its storage event", async () => {
  const remote = site();
  const first = mountPalette();
  await first.check();
  await first.install();

  const second = mountPalette();
  await second.enable();
  remote.publish(v2);
  await second.check();
  let deliver!: (response: Response) => void;
  remote.fetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        deliver = resolve;
      }),
  );
  const upgrade = second.install();
  await first.selectScheme("signals");
  const saved = localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY);
  deliver(new Response(v2.source));
  await upgrade;

  expect(second.issue.value).toBe("storage-changed");
  expect(second.candidate.value).toBeUndefined();
  expect(second.active.value).toBe(false);
  expect(second.installed.value?.version).toBe("1.0.0");
  expect(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)).toBe(saved);

  await second.check();
  expect(second.issue.value).toBeUndefined();
  expect(second.installed.value?.version).toBe("1.0.0");
  await second.install();
  expect(second.installed.value?.version).toBe("2.0.0");
  expect(second.selectedScheme.value?.id).toBe("signals");

  window.dispatchEvent(
    new StorageEvent("storage", {
      key: OFFICE_PALETTE_STORAGE_KEY,
      storageArea: localStorage,
    }),
  );
  expect(first.issue.value).toBe("storage-changed");
  expect(first.installed.value?.version).toBe("2.0.0");
  expect(first.active.value).toBe(false);
  expect(second.active.value).toBe(true);
  remote.fetch.mockClear();
  await first.enable();
  expect(first.selectedScheme.value?.id).toBe("signals");
  expect(remote.fetch).not.toHaveBeenCalled();
});

test.each(["install", "select", "uninstall"] as const)(
  "the stale %s action preserves an identical reinstallation before its storage event",
  async (action) => {
    const remote = site();
    const stale = mountPalette();
    await stale.check();
    await stale.install();
    const original = localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)!;
    remote.publish(v2);
    await stale.check();
    expect(stale.candidate.value?.version).toBe("2.0.0");

    const replacement = mountPalette();
    await replacement.uninstall();
    expect(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)).toBeNull();
    remote.publish(v1);
    await replacement.check();
    await replacement.install();
    const reinstalled = localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)!;
    expect(readPaletteStorage(reinstalled)).toEqual(readPaletteStorage(original));
    expect(stale.active.value).toBe(true);
    remote.publish(v2);

    if (action === "select") await stale.selectScheme("signals");
    else await stale[action]();

    expect(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)).toBe(reinstalled);
    expect(stale.issue.value).toBe("storage-changed");
    expect(stale.active.value).toBe(false);
    expect(stale.candidate.value).toBeUndefined();
    expect(stale.installed.value?.version).toBe("1.0.0");
  },
);

test.each(["install", "rollback", "select", "uninstall"] as const)(
  "a concurrent palette change wins before the %s lock is granted",
  async (action) => {
    const remote = site();
    const palette = mountPalette();
    await palette.check();
    await palette.install();
    const original = localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)!;
    remote.publish(v2);
    await palette.check();
    if (action !== "install") await palette.install();
    const competing = action === "install" ? null : original;
    const request = vi.fn(async (key: string, _options: LockOptions, commit: () => void) => {
      if (competing === null) localStorage.removeItem(key);
      else localStorage.setItem(key, competing);
      commit();
    });
    vi.stubGlobal("navigator", { locks: { request } });

    if (action === "select") await palette.selectScheme("chart");
    else await palette[action]();

    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]![0]).toBe(OFFICE_PALETTE_STORAGE_KEY);
    expect(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)).toBe(competing);
    expect(palette.issue.value).toBe("storage-changed");
    expect(palette.active.value).toBe(false);
    expect(palette.installed.value?.version).toBe(competing ? "1.0.0" : undefined);
  },
);

test("damaged previous releases are isolated from the usable installed package", async () => {
  const saved = {
    storageVersion: 1,
    installed: v2,
    preferences: { v2: { selectedId: "chart" } },
  };
  const remote = site(v2);
  const invalidMetadata = { ...v1, release: { ...v1.release, permissions: [] } };
  const invalidContents = { ...v1, source: v1.source + " " };
  for (const previous of [invalidMetadata, invalidContents]) {
    const raw = JSON.stringify({ ...saved, previous });
    localStorage.setItem(OFFICE_PALETTE_STORAGE_KEY, raw);
    const palette = mountPalette();
    await palette.enable();
    if (palette.previous.value) await palette.rollback();

    expect(palette.issue.value).toBe("corrupt-previous");
    expect(palette.installed.value?.version).toBe("2.0.0");
    expect(palette.previous.value).toBeUndefined();
    expect(palette.selectedScheme.value?.id).toBe("chart");
    expect(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)).toBe(raw);
    await palette.selectScheme("signals");
    expect(palette.issue.value).toBeUndefined();
    expect(palette.selectedScheme.value?.id).toBe("signals");
    expect(
      readPaletteStorage(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)!).snapshot?.previous,
    ).toBeUndefined();
  }
  expect(remote.fetch).not.toHaveBeenCalled();
});

test("clears a damaged installation only on explicit removal, then accepts a fresh release", async () => {
  const saved = JSON.stringify({ storageVersion: 1, installed: {}, preferences: {} });
  localStorage.setItem(OFFICE_PALETTE_STORAGE_KEY, saved);
  site(v2);
  const palette = mountPalette();
  expect(palette.issue.value).toBe("corrupt-storage");
  expect(palette.installed.value).toBeUndefined();
  await palette.check();
  await palette.install();
  expect(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)).toBe(saved);
  await palette.uninstall();
  expect(palette.issue.value).toBeUndefined();
  expect(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)).toBeNull();
  await palette.check();
  await palette.install();
  expect(palette.installed.value?.version).toBe("2.0.0");
});

test("a future preference schema cannot be overwritten and a corrupt cached pack cannot activate", async () => {
  const remote = site();
  const initial = mountPalette();
  await initial.check();
  await initial.install();
  remote.publish(v2);
  const saved = readPaletteStorage(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)!).snapshot!;
  for (const futureSnapshot of [
    { ...saved, storageVersion: 2 },
    { ...saved, preferences: { v3: { selectedId: "boardroom" } } },
    { ...saved, preferences: { v2: { selectedId: "boardroom", position: "left" } } },
    { ...saved, previous: { ...v2, release: { ...v2.release, paletteVersion: 3 } } },
  ]) {
    const future = JSON.stringify(futureSnapshot);
    localStorage.setItem(OFFICE_PALETTE_STORAGE_KEY, future);
    const oldReader = mountPalette();
    expect(oldReader.issue.value).toBe("incompatible-storage");
    await oldReader.check();
    await oldReader.install();
    await oldReader.uninstall();
    expect(oldReader.failed.value).toBe(true);
    expect(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)).toBe(future);
  }

  const corrupt = JSON.stringify({
    ...saved,
    installed: { ...saved.installed, source: `${v1.source} ` },
  });
  localStorage.setItem(OFFICE_PALETTE_STORAGE_KEY, corrupt);
  const reopened = mountPalette();
  remote.fetch.mockClear();
  await reopened.enable();
  expect(reopened.failed.value).toBe(true);
  expect(reopened.active.value).toBe(false);
  expect(remote.fetch).not.toHaveBeenCalled();
  await reopened.check();
  await reopened.install();
  expect(reopened.failed.value).toBe(true);
  expect(reopened.installed.value?.version).toBe("1.0.0");
  expect(reopened.active.value).toBe(false);
  expect(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)).toBe(corrupt);
});

test("accepts only the fixed manifest, reviewed permissions, and bounded JSON payload", async () => {
  for (const change of [
    { entry: "https://example.invalid/palette.json" },
    { entry: "../palette.json" },
    { dependencies: ["sheetcraft.other"] },
    { apiVersion: 2 },
    { permissions: [...v1.release.permissions, "workbook.read"] },
  ])
    expect(() => validateOfficePaletteRelease({ ...v1.release, ...change })).toThrow();

  const remote = site();
  const signal = new AbortController().signal;
  const release = await checkOfficePaletteRelease(signal);
  remote.fetch.mockResolvedValueOnce(new Response(" ".repeat(4097)));
  await expect(downloadOfficePalette(release, signal)).rejects.toThrow("invalid-size");
  remote.fetch.mockResolvedValueOnce(new Response(" ", { headers: { "Content-Length": "2049" } }));
  await expect(checkOfficePaletteRelease(signal)).rejects.toThrow("release-unavailable");
});
