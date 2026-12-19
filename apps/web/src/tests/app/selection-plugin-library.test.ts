import { afterEach, expect, test, vi } from "vitest";
import { openSelectionPluginLibrary, selectionPackage } from "../../app/selection-plugin-library";
import { selectionStatisticsExample as first } from "../../modules/plugin-sandbox";
const next = JSON.stringify({ ...JSON.parse(first), version: "2.0.0" });

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

test("persists only declarations, with one prior release and explicit rollback", () => {
  const library = openSelectionPluginLibrary();
  library.install(first);
  library.install(next);
  library.install(next);
  const fresh = openSelectionPluginLibrary();
  expect(fresh.installed.value).toEqual([
    { current: selectionPackage(next), previous: selectionPackage(first) },
  ]);
  fresh.install(fresh.installed.value[0]!.previous!.json);
  expect(openSelectionPluginLibrary().installed.value[0]!.current).toEqual(selectionPackage(first));
  fresh.remove(selectionPackage(first).manifest.id);
  expect(openSelectionPluginLibrary().installed.value).toEqual([]);
});

test("a rejected version and stale tab cannot overwrite the current package", () => {
  const one = openSelectionPluginLibrary();
  one.install(first);
  const two = openSelectionPluginLibrary();
  expect(() =>
    one.install(JSON.stringify({ ...JSON.parse(next), permissions: ["network"] })),
  ).toThrow();
  expect(two.installed.value[0]!.current).toEqual(selectionPackage(first));
  one.install(next);
  expect(two.assertCurrent).toThrow();
  expect(() => two.install(first)).toThrow();
  expect(() => two.install(first.replace("1.0.0", "1.5.0"))).toThrow();
  expect(() => two.remove(selectionPackage(first).manifest.id)).toThrow();
  expect(openSelectionPluginLibrary().installed.value[0]!.current).toEqual(selectionPackage(next));
});

test("keeps the previous library on quota errors and refuses to rewrite unknown entries", () => {
  const lib = openSelectionPluginLibrary();
  lib.install(first);
  const key = localStorage.key(0)!;
  const raw = localStorage.getItem(key);
  vi.stubGlobal("localStorage", {
    getItem: () => raw,
    setItem() {
      throw Error("quota");
    },
  });
  expect(() => lib.install(next)).toThrow("quota");
  expect(lib.installed.value[0]!.current).toEqual(selectionPackage(first));
  vi.unstubAllGlobals();
  const corrupt = '[["unknown"]]';
  localStorage.setItem(key, corrupt);
  expect(openSelectionPluginLibrary).toThrow();
  expect(localStorage.getItem(key)).toBe(corrupt);
});
