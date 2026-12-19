import { effectScope, type EffectScope } from "vue";
import { afterEach, expect, test, vi } from "vitest";
import { useProofreadingExtension } from "../../../modules/text-proofreading/useProofreadingExtension";
import type { ProofreadingScanner } from "../../../modules/text-proofreading/proofreading-release";

const { check, start } = vi.hoisted(() => ({ check: vi.fn(), start: vi.fn() }));
vi.mock("../../../modules/text-proofreading/proofreading-release", () => ({
  checkProofreadingRelease: check,
  startProofreadingRelease: start,
}));
const release = { version: "1.0.0", sha256: "a".repeat(64) };
const owners: EffectScope[] = [];

function mountExtension() {
  const owner = effectScope();
  owners.push(owner);
  return { owner, extension: owner.run(useProofreadingExtension)! };
}
function scanner() {
  return { stop: vi.fn(), scan: vi.fn() };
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
  vi.stubGlobal("localStorage", {
    setItem() {
      throw Error("quota");
    },
  });
  await extension.install();
  vi.unstubAllGlobals();
  expect(rejected.stop).toHaveBeenCalledOnce();
  expect(extension.failed.value).toBe(true);
  expect(extension.scanner.value).toBe(original);
  let resolve!: (value: ProofreadingScanner) => void;
  start.mockReturnValueOnce(
    new Promise<ProofreadingScanner>((accept) => {
      resolve = accept;
    }),
  );
  const pending = extension.install();
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(3));
  extension.cancel();
  expect(start.mock.lastCall![1].aborted).toBe(true);
  resolve(late);
  await pending;
  expect(late.stop).toHaveBeenCalledOnce();
  expect(extension.scanner.value).toBe(original);
  expect(original.stop).not.toHaveBeenCalled();
  expect(extension.installed.value).toEqual(release);
  localStorage.setItem("sheetcraft.word-proofreading.v1", "keep");
  extension.uninstall();
  expect(localStorage.getItem("sheetcraft.word-proofreading.v1")).toBe("keep");
  expect(original.stop).toHaveBeenCalledOnce();
  expect(mountExtension().extension.installed.value).toBeUndefined();
});

test("a pending check cannot reactivate a disposed instance", async () => {
  const { owner, extension } = mountExtension();
  let finish!: (value: unknown) => void;
  check.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const pending = extension.check();
  await vi.waitFor(() => expect(check).toHaveBeenCalledOnce());
  owner.stop();
  finish(release);
  await pending;
  expect(extension.candidate.value).toBeUndefined();
  await extension.check();
  expect(check).toHaveBeenCalledOnce();
  expect(start).not.toHaveBeenCalled();
});
