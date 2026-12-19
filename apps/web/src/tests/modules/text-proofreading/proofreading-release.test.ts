import { afterEach, expect, test, vi } from "vitest";
import { emptyDictionary, scanWords } from "../../../modules/text-proofreading/proofreading";
import {
  checkProofreadingRelease,
  startProofreadingRelease,
  validateRelease,
} from "../../../modules/text-proofreading/proofreading-release";

const release = {
  id: "sheetcraft.proofreading",
  version: "1.0.0",
  apiVersion: 1,
  dictionaryVersion: 3,
  entry: "proofreading-1.0.0-" + "a".repeat(12) + ".js",
  sha256: "a".repeat(64),
  permissions: ["review.dictionary", "review.text"],
  dependencies: [],
};
const signal = new AbortController().signal;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test.each([
  [{ id: "unrelated" }, "incompatible-release"],
  [{ apiVersion: 2 }, "incompatible-release"],
  [{ dictionaryVersion: 4 }, "incompatible-release"],
  [{ version: "../1" }, "incompatible-release"],
  [{ sha256: "b".repeat(64) }, "incompatible-release"],
  [{ entry: "https://example.invalid/worker.js" }, "incompatible-release"],
  [{ permissions: [...release.permissions, "workbook.edit"] }, "permission-change"],
  [{ permissions: ["review.text", "review.text"] }, "permission-change"],
  [{ dependencies: ["other"] }, "missing-dependency"],
  [{ dependencies: [release.id] }, "dependency-cycle"],
] as const)("rejects an incompatible standalone release %j", (change, reason) => {
  expect(() => validateRelease({ ...release, ...change })).toThrow(reason);
});

test("only fetches the site's descriptor, without redirects, credentials or caching", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(JSON.stringify(release)))
    .mockResolvedValueOnce(new Response("x", { headers: { "content-length": "8193" } }))
    .mockResolvedValueOnce(new Response("x".repeat(8193)))
    .mockResolvedValueOnce({ ok: true, redirected: true });
  vi.stubGlobal("fetch", fetch);
  expect(await checkProofreadingRelease(signal)).toEqual(validateRelease(release));
  expect(fetch).toHaveBeenCalledWith(
    new URL("/extensions/proofreading/release.json", location.href),
    { redirect: "error", credentials: "omit", cache: "no-store", signal },
  );
  await expect(checkProofreadingRelease(signal)).rejects.toThrow("release-unavailable");
  await expect(checkProofreadingRelease(signal)).rejects.toThrow("invalid-size");
  await expect(checkProofreadingRelease(signal)).rejects.toThrow("release-unavailable");
});

function fakeWorker(passProbe: boolean) {
  const terminate = vi.fn();
  const revokeObjectURL = vi.fn();
  const worker = {
    terminate,
    onmessage: undefined as ((event: { data: unknown }) => void) | undefined,
    postMessage: vi.fn(({ id, cells, dictionary }) => {
      if (id === 1)
        worker.onmessage?.({ data: { id, result: scanWords(passProbe ? cells : [], dictionary) } });
    }),
  };
  vi.stubGlobal("fetch", () => Promise.resolve(new Response("release")));
  vi.stubGlobal("crypto", {
    subtle: { digest: () => Promise.resolve(new Uint8Array(32).fill(170)) },
  });
  vi.stubGlobal(
    "URL",
    class extends URL {
      static override createObjectURL = () => "blob:test";
      static override revokeObjectURL = revokeObjectURL;
    },
  );
  vi.stubGlobal(
    "Worker",
    class {
      constructor() {
        return worker;
      }
    },
  );
  return { worker, terminate, revokeObjectURL };
}

test("terminates a release that passes integrity checks but fails its known-answer probe", async () => {
  const { terminate, revokeObjectURL } = fakeWorker(false);
  await expect(startProofreadingRelease(validateRelease(release), signal)).rejects.toThrow(
    "probe-failed",
  );
  expect(terminate).toHaveBeenCalledOnce();
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:test");
});

test("sends only reviewed text, rejects invalid ranges and terminates on a missed deadline", async () => {
  vi.useFakeTimers();
  const { worker, terminate } = fakeWorker(true);
  const scanner = await startProofreadingRelease(validateRelease(release), signal);
  const cells = [{ text: "再接再励", sheetId: "private", address: { row: 0, column: 1 } }];
  const dictionary = emptyDictionary();
  const pending = scanner.scan(cells, dictionary);
  expect(worker.postMessage).toHaveBeenLastCalledWith({
    id: 2,
    cells: [{ text: cells[0]!.text }],
    dictionary,
  });
  const result = scanWords(cells, dictionary);
  result.issues[0]!.end++;
  worker.onmessage?.({ data: { id: 2, result } });
  await expect(pending).rejects.toThrow("scan-failed");
  const timeout = expect(scanner.scan(cells, dictionary)).rejects.toThrow("scan-failed");
  await vi.advanceTimersByTimeAsync(15000);
  await timeout;
  await expect(scanner.scan(cells, dictionary)).rejects.toThrow("inactive");
  scanner.stop();
  expect(terminate).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
