import { createHash, webcrypto } from "node:crypto";
import { readWorkbookBundleFile } from "../workbook-bundle-fixture";
import { createGraphicDrawing } from "../../../../modules/sheet-drawings/drawing-defaults";
import { pictureGroup } from "../../sheet-images/picture-group-fixture";
import {
  createWorkbook,
  getActiveSheet,
  getCellValue,
  setCellContent,
  setCellValue,
} from "@sheetcraft/core/workbook";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  WorkbookFileError,
  downloadWorkbookJson,
  downloadWorkbookBundle,
  parseWorkbookJson,
  readWorkbookFile,
} from "../../../../modules/workbook-persistence/workbookJsonTransfer";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { DEFAULT_SHEET_WATERMARK } from "@sheetcraft/core/page-decoration";
import { createMemoryImageAssetStore } from "../../../../modules/image-assets/imageAssetStore";
import { actualPng, pngChunk } from "../../image-assets/image-header-fixtures";

function createTestWorkbook() {
  const workbook = createWorkbook({ id: "workbook", sheetId: "sheet", sheetName: "Budget" });
  setCellValue(getActiveSheet(workbook), { row: 0, column: 0 }, "January");
  return workbook;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("workbook JSON transfer", () => {
  test("owned trees parse intact but a portable import requires all resources", async () => {
    const workbook = createTestWorkbook();
    const image = pictureGroup();
    image.hidden = true;
    getActiveSheet(workbook).floatingImages = [image];
    const snapshot = serializeWorkbook(workbook);
    expect(serializeWorkbook(parseWorkbookJson(JSON.stringify(snapshot)))).toEqual(snapshot);
    const assetStore = { get: vi.fn(async () => undefined), put: vi.fn(async () => {}) };
    await expect(
      readWorkbookBundleFile(
        {
          text: async () =>
            JSON.stringify({
              format: "sheetcraft-workbook",
              version: 1,
              snapshot,
              images: [],
            }),
        },
        assetStore,
      ),
    ).rejects.toMatchObject({ code: "missing-image" });
    expect(assetStore.get).not.toHaveBeenCalled();
    expect(assetStore.put).not.toHaveBeenCalled();
    expect(serializeWorkbook(workbook)).toEqual(snapshot);
  });
  test("parses a current workbook snapshot through Core", () => {
    const workbook = createTestWorkbook();

    const parsed = parseWorkbookJson(JSON.stringify(serializeWorkbook(workbook)));

    expect(parsed.id).toBe("workbook");
    expect(getActiveSheet(parsed).name).toBe("Budget");
    expect(getCellValue(getActiveSheet(parsed), { row: 0, column: 0 })).toBe("January");
  });

  test("rejects legacy version 1 workbook snapshots unsupported by Core", () => {
    expect(() =>
      parseWorkbookJson(
        JSON.stringify({
          version: 1,
          id: "legacy-workbook",
          activeSheetId: "legacy-sheet",
          sheets: [
            {
              id: "legacy-sheet",
              name: "Legacy",
              cells: [{ address: { row: 0, column: 0 }, value: "Imported" }],
              rowHeights: [],
              columnWidths: [],
            },
          ],
        }),
      ),
    ).toThrow(expect.objectContaining({ code: "invalid-snapshot" }) as WorkbookFileError);
  });

  test("classifies malformed JSON, invalid snapshots, and file-read failures", async () => {
    expect(() => parseWorkbookJson("{")).toThrow(
      expect.objectContaining({ code: "invalid-json" }) as WorkbookFileError,
    );
    expect(() => parseWorkbookJson(JSON.stringify({ version: 2 }))).toThrow(
      expect.objectContaining({ code: "invalid-snapshot" }) as WorkbookFileError,
    );
    await expect(
      readWorkbookFile({ text: async () => Promise.reject(new Error("denied")) }),
    ).rejects.toMatchObject({
      code: "read-failed",
    });
  });

  test("reads a file without touching persistence", async () => {
    const workbook = createTestWorkbook();
    vi.stubGlobal("indexedDB", undefined);

    const parsed = await readWorkbookFile({
      text: async () => JSON.stringify(serializeWorkbook(workbook)),
    });

    expect(parsed.id).toBe(workbook.id);
  });

  test("derives imported image identity and dimensions from real PNG bytes", async () => {
    const workbook = createTestWorkbook();
    workbook.watermarkPresets = [
      {
        id: "logo-preset",
        name: "Logo",
        watermark: {
          ...DEFAULT_SHEET_WATERMARK,
          image: { assetId: "untrusted-id", scale: null, washout: true, angle: 0 },
        },
      },
    ];
    getActiveSheet(workbook).pageDecoration = {
      watermark: {
        ...DEFAULT_SHEET_WATERMARK,
        image: { assetId: "untrusted-id", scale: null, washout: true, angle: 0 },
      },
    };
    setCellContent(
      getActiveSheet(workbook),
      { row: 1, column: 1 },
      { kind: "image", image: { assetId: "untrusted-id", altText: "logo" } },
    );
    const glyph = createGraphicDrawing("glyph", "textBox", "", { row: 2, column: 2 });
    const paint = {
      kind: "picture" as const,
      assetId: "untrusted-id",
      opacity: 1,
      rotateWithShape: true,
      layout: {
        kind: "stretch" as const,
        offsetXRatio: 0,
        offsetYRatio: 0,
        widthRatio: 1,
        heightRatio: 1,
      },
    };
    glyph.shapeText!.style = {
      fill: { kind: "value", value: paint },
      line: {
        kind: "value",
        value: {
          paint,
          widthPt: 1,
          compound: "single",
          dash: "solid",
          cap: "butt",
          join: "miter",
          miterLimit: 4,
        },
      },
    };
    getActiveSheet(workbook).drawings = [glyph];
    const snapshot = serializeWorkbook(workbook);
    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9JZ4sAAAAASUVORK5CYII=";
    const url = { createObjectURL: vi.fn(() => "blob:png"), revokeObjectURL: vi.fn() };
    vi.stubGlobal("URL", url);
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = 1;
        naturalHeight = 1;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_value: string) {
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    const imported = await readWorkbookBundleFile(
      {
        text: async () =>
          JSON.stringify({
            format: "sheetcraft-workbook",
            version: 1,
            snapshot,
            images: [
              { id: "untrusted-id", mimeType: "image/jpeg", width: 999, height: 999, data: png },
            ],
          }),
      },
      createMemoryImageAssetStore(),
    );
    const content = getActiveSheet(imported).cells.get("1:1")?.content;
    expect(content).toMatchObject({
      kind: "image",
      image: { assetId: expect.stringMatching(/^image-/) },
    });
    expect((content as { kind: "image"; image: { assetId: string } }).image.assetId).not.toBe(
      "untrusted-id",
    );
    expect(getActiveSheet(imported).pageDecoration?.watermark?.image?.assetId).toBe(
      (content as { kind: "image"; image: { assetId: string } }).image.assetId,
    );
    const glyphImported = getActiveSheet(imported).drawings![0]!;
    if (glyphImported.kind !== "textBox") throw new Error("Expected text box");
    expect(glyphImported.shapeText!.style).toMatchObject({
      fill: {
        value: {
          assetId: (content as { kind: "image"; image: { assetId: string } }).image.assetId,
        },
      },
      line: {
        value: {
          paint: {
            assetId: (content as { kind: "image"; image: { assetId: string } }).image.assetId,
          },
        },
      },
    });
    expect(imported.watermarkPresets?.[0]?.watermark.image?.assetId).toBe(
      (content as { kind: "image"; image: { assetId: string } }).image.assetId,
    );
  });

  test("rejects a plain image snapshot without bundled image bytes", async () => {
    const workbook = createTestWorkbook();
    setCellContent(
      getActiveSheet(workbook),
      { row: 0, column: 1 },
      { kind: "image", image: { assetId: "missing", altText: "" } },
    );
    await expect(
      readWorkbookBundleFile(
        { text: async () => JSON.stringify(serializeWorkbook(workbook)) },
        createMemoryImageAssetStore(),
      ),
    ).rejects.toMatchObject({ code: "missing-image" });
  });

  test("classifies image storage, missing assets and unreadable bytes before download", async () => {
    const workbook = createTestWorkbook();
    setCellContent(
      getActiveSheet(workbook),
      { row: 1, column: 1 },
      {
        kind: "image",
        image: { assetId: "image-test", altText: "test" },
      },
    );
    const createObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
    const cause = new Error("private storage detail");
    const store = createMemoryImageAssetStore();
    await expect(downloadWorkbookBundle(workbook, store)).rejects.toMatchObject({
      code: "missing-image",
    });
    await expect(
      downloadWorkbookBundle(workbook, {
        ...store,
        get: async () => {
          throw cause;
        },
      }),
    ).rejects.toMatchObject({ code: "image-storage-unavailable", cause });
    const blob = new Blob(["image"]);
    vi.spyOn(blob, "arrayBuffer").mockRejectedValue(cause);
    await store.put({ id: "image-test", mimeType: "image/png", width: 1, height: 1, blob });
    await expect(downloadWorkbookBundle(workbook, store)).rejects.toMatchObject({
      code: "image-read-failed",
      cause,
    });
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  test("does not download a multi-image backup if one asset is unreadable or has different bytes", async () => {
    const workbook = createTestWorkbook();
    const id = `image-${createHash("sha256").update(actualPng).digest("hex")}`;
    for (const [column, assetId] of ["legacy", id].entries()) {
      setCellContent(
        getActiveSheet(workbook),
        { row: 1, column },
        {
          kind: "image",
          image: { assetId, altText: "test" },
        },
      );
    }
    const createObjectURL = vi.fn((_blob: Blob) => "blob:verified-backup");
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
    vi.stubGlobal("crypto", webcrypto);
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const store = createMemoryImageAssetStore();
    const original = {
      id,
      mimeType: "image/png",
      width: 1,
      height: 1,
      blob: new Blob([actualPng]),
    };
    await store.put({ ...original, id: "legacy" });
    const otherPng = new Uint8Array([
      ...actualPng.slice(0, -12),
      ...pngChunk("tEXt", new TextEncoder().encode("Comment\0different bytes")),
      ...actualPng.slice(-12),
    ]);
    for (const damaged of [
      { ...original, blob: new Blob([otherPng]) },
      { ...original, blob: new Blob(["broken image"]) },
      { ...original, width: 0 },
    ]) {
      await store.put(damaged);
      await expect(downloadWorkbookBundle(workbook, store)).rejects.toMatchObject({
        code: "image-read-failed",
      });
      expect(await store.get(id)).toBe(damaged);
    }
    expect(click).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();

    await store.put(original);
    await downloadWorkbookBundle(workbook, store);
    expect(click).toHaveBeenCalledOnce();
    const backup = createObjectURL.mock.calls[0]![0];
    const { images } = JSON.parse(await backup.text());
    expect(images.map(({ id, data }: { id: string; data: string }) => [id, data])).toEqual([
      ["legacy", Buffer.from(actualPng).toString("base64")],
      [id, Buffer.from(actualPng).toString("base64")],
    ]);
  });

  test("backs up exact legacy SVG bytes even when the display source needs a viewport", async () => {
    const workbook = createTestWorkbook();
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 4"><path d="M0 0H8V4Z"/></svg>';
    const id = "old-svg";
    setCellContent(
      getActiveSheet(workbook),
      { row: 1, column: 0 },
      {
        kind: "image",
        image: { assetId: id, altText: "" },
      },
    );
    const store = createMemoryImageAssetStore();
    await store.put({ id, mimeType: "image/svg+xml", width: 8, height: 4, blob: new Blob([svg]) });
    const createObjectURL = vi.fn((_blob: Blob) => "blob:legacy-svg-backup");
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
    vi.stubGlobal("crypto", undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    await downloadWorkbookBundle(workbook, store);
    const backup = createObjectURL.mock.calls[0]![0];
    expect(JSON.parse(await backup.text()).images).toMatchObject([
      { id, mimeType: "image/svg+xml", data: btoa(svg) },
    ]);
  });

  test.each(["url", "click"])("classifies %s download failures and cleans up", (stage) => {
    vi.useFakeTimers();
    const cause = new Error("private download detail");
    const createObjectURL = vi.fn(() => {
      if (stage === "url") throw cause;
      return "blob:failed-download";
    });
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
      throw cause;
    });
    expect(() => downloadWorkbookJson(createTestWorkbook())).toThrow(WorkbookFileError);
    try {
      downloadWorkbookJson(createTestWorkbook());
    } catch (error) {
      expect(error).toMatchObject({ code: "download-failed", cause });
    }
    expect(document.querySelector('a[download="sheetcraft-workbook.json"]')).toBeNull();
    vi.runAllTimers();
    if (stage === "click") expect(revokeObjectURL).toHaveBeenCalledWith("blob:failed-download");
    else expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  test("downloads a fixed JSON filename and revokes its object URL", () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn(() => "blob:sheetcraft-workbook");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    downloadWorkbookJson(createTestWorkbook());

    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    expect((click.mock.instances[0] as HTMLAnchorElement | undefined)?.download).toBe(
      "sheetcraft-workbook.json",
    );
    expect(document.querySelector('a[download="sheetcraft-workbook.json"]')).toBeNull();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:sheetcraft-workbook");
  });
});
