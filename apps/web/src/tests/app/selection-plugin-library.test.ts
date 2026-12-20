import { afterEach, expect, test, vi } from "vitest";
import { openSelectionPluginLibrary, selectionPackage } from "../../app/selection-plugin-library";
import { selectionStatisticsExample as first } from "../../modules/plugin-sandbox";
const next = JSON.stringify({ ...JSON.parse(first), version: "2.0.0" });

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

test("persists only declarations, with one prior release and explicit rollback", async () => {
  const library = openSelectionPluginLibrary();
  await library.install(first);
  await library.install(next);
  await library.install(next);
  const fresh = openSelectionPluginLibrary();
  expect(fresh.installed.value).toEqual([
    { current: selectionPackage(next), previous: selectionPackage(first) },
  ]);
  await fresh.install(fresh.installed.value[0]!.previous!.json);
  expect(openSelectionPluginLibrary().installed.value[0]!.current).toEqual(selectionPackage(first));
  await fresh.remove(selectionPackage(first).manifest.id);
  expect(openSelectionPluginLibrary().installed.value).toEqual([]);
});

test("a rejected version and stale tab cannot overwrite the current package", async () => {
  const one = openSelectionPluginLibrary();
  await one.install(first);
  const two = openSelectionPluginLibrary();
  await expect(
    one.install(JSON.stringify({ ...JSON.parse(next), permissions: ["network"] })),
  ).rejects.toThrow();
  expect(two.installed.value[0]!.current).toEqual(selectionPackage(first));
  await one.install(next);
  expect(two.assertCurrent).toThrow();
  await expect(two.install(first)).rejects.toThrow();
  await expect(two.install(first.replace("1.0.0", "1.5.0"))).rejects.toThrow();
  await expect(two.remove(selectionPackage(first).manifest.id)).rejects.toThrow();
  expect(openSelectionPluginLibrary().installed.value[0]!.current).toEqual(selectionPackage(next));
});

test("keeps the previous library on quota errors and refuses to rewrite unknown entries", async () => {
  const lib = openSelectionPluginLibrary();
  await lib.install(first);
  const key = localStorage.key(0)!;
  const raw = localStorage.getItem(key);
  vi.stubGlobal("localStorage", {
    getItem: () => raw,
    setItem() {
      throw Error("quota");
    },
  });
  await expect(lib.install(next)).rejects.toThrow("quota");
  expect(lib.installed.value[0]!.current).toEqual(selectionPackage(first));
  vi.unstubAllGlobals();
  const corrupt = '[["unknown"]]';
  localStorage.setItem(key, corrupt);
  expect(openSelectionPluginLibrary).toThrow();
  expect(localStorage.getItem(key)).toBe(corrupt);
});

test.each(["install", "remove"])(
  "rechecks a stale %s after a competing library commit",
  async (action) => {
    const library = openSelectionPluginLibrary();
    await library.install(first);
    const competing = JSON.stringify([[next]]);
    const request = vi.fn(async (key: string, _options: LockOptions, commit: () => void) => {
      localStorage.setItem(key, competing);
      commit();
    });
    vi.stubGlobal("navigator", { locks: { request } });
    const change =
      action === "install"
        ? library.install(first.replace("1.0.0", "1.5.0"))
        : library.remove(selectionPackage(first).manifest.id);
    await expect(change).rejects.toThrow("unavailable");
    expect(request).toHaveBeenCalledOnce();
    expect(localStorage.getItem("sheetcraft.selection-plugins.v1")).toBe(competing);
    expect(openSelectionPluginLibrary().installed.value[0]!.current).toEqual(
      selectionPackage(next),
    );
  },
);

test("a cancelled library change cannot commit after the dialog has closed", async () => {
  const library = openSelectionPluginLibrary();
  await library.install(first);
  const task = new AbortController();
  const request = vi.fn(async (_key: string, options: LockOptions, commit: () => void) => {
    expect(options.signal).toBe(task.signal);
    task.abort();
    commit();
  });
  vi.stubGlobal("navigator", { locks: { request } });
  await expect(library.install(next, task.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(openSelectionPluginLibrary().installed.value[0]!.current).toEqual(selectionPackage(first));
});
