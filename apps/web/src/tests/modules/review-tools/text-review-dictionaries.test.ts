import { Buffer } from "node:buffer";
import { afterEach, expect, test, vi } from "vitest";
import type {
  SpellingLanguage,
  TextReviewRequest,
  TextReviewResult,
} from "../../../modules/review-tools/text-review";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

test("reconstructs the original British Hunspell affix and dictionary byte for byte", async () => {
  const { default: regional } = await import("virtual:sheetcraft/dictionary-en-gb");
  const { default: original } = await import("dictionary-en-gb");
  expect(Buffer.compare(Buffer.from(regional.aff), original.aff)).toBe(0);
  expect(Buffer.compare(Buffer.from(regional.dic), original.dic)).toBe(0);
});

test("keeps the regional spellings distinct in the review worker without network access", async () => {
  const network = vi.fn<typeof fetch>().mockRejectedValue(new Error("Unexpected network access"));
  vi.stubGlobal("fetch", network);
  const worker = {
    onmessage: undefined as undefined | ((event: { data: TextReviewRequest }) => Promise<void>),
    postMessage: vi.fn<(message: { ok: boolean; result: TextReviewResult }) => void>(),
  };
  vi.stubGlobal("self", worker);
  await import("../../../modules/review-tools/textReview.worker");
  const misspellings = async (language: SpellingLanguage) => {
    await worker.onmessage!({
      data: {
        language,
        mode: "spelling",
        ignored: [],
        cells: [
          {
            sheetId: "sheet",
            sheetName: "Sheet",
            address: { row: 0, column: 0 },
            text: "colour color flavor flavour",
          },
        ],
      },
    });
    const result = worker.postMessage.mock.lastCall?.[0];
    expect(result?.ok).toBe(true);
    return result?.result.issues.map((issue) => issue.word);
  };
  expect(await misspellings("en-US")).toEqual(["colour", "flavour"]);
  expect(await misspellings("en-GB")).toEqual(["color", "flavor"]);
  expect(await misspellings("en-US")).toEqual(["colour", "flavour"]);
  expect(network).not.toHaveBeenCalled();
});
