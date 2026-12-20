import { createHash, webcrypto } from "node:crypto";
import { gif, jpeg, png, webp, vp8l } from "../image-assets/image-header-fixtures";
import { framedPicture } from "../sheet-images/framed-picture-fixture";
import type { PictureFrameAnchor } from "@sheetcraft/core/picture-frame";
import type { FramedFloatingImage } from "@sheetcraft/core/picture-object";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createWorkbook, getActiveSheet, setCellContent } from "@sheetcraft/core/workbook";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { ImageAsset, ImageAssetStore } from "../../../modules/image-assets/imageAssetStore";
import {
  prepareXlsxImages,
  assertXlsxPictureGeometrySupport,
} from "../../../modules/workbook-xlsx/prepareXlsxImages";

function sourceBytes(type: string, width = 80, height = 40) {
  if (type === "image/gif") return gif(width, height);
  if (type === "image/jpeg") return jpeg(width, height);
  if (type === "image/webp") return webp(vp8l(width, height));
  return png(width, height);
}

function imageAsset(id: string, mimeType = "image/png", width = 80, height = 40): ImageAsset {
  return {
    id,
    mimeType,
    width,
    height,
    blob: new Blob([sourceBytes(mimeType, width, height)], { type: mimeType }),
  };
}

function imageSnapshot() {
  const workbook = createWorkbook({
    id: "workbook",
    sheetId: "sheet",
    sheetName: "Images",
  });
  return { workbook, sheet: getActiveSheet(workbook) };
}

function store(...assets: ImageAsset[]): ImageAssetStore & { get: ReturnType<typeof vi.fn> } {
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  return {
    get: vi.fn(async (id: string) => byId.get(id)),
    put: vi.fn(async () => {}),
  };
}

function installRaster(width = 80, height = 40) {
  const context = {
    scale: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    drawImage: vi.fn(),
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => context),
    toBlob: (callback: BlobCallback) =>
      callback(new Blob([new Uint8Array([9, 8])], { type: "image/png" })),
  };
  class RasterImage {
    naturalWidth = width;
    naturalHeight = height;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      queueMicrotask(() => this.onload?.());
    }
  }
  vi.stubGlobal("Image", RasterImage);
  const createElement = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string) =>
    tag === "canvas" ? canvas : createElement(tag)) as typeof document.createElement);
  return { canvas, context };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("prepareXlsxImages", () => {
  test.each<PictureFrameAnchor>([
    { mode: "fixed", x: 140, y: 62, size: { width: 120, height: 80 } },
    {
      mode: "move-only",
      origin: { row: { index: 2, offset: 4 }, column: { index: 1, offset: 8 } },
      size: { width: 120, height: 80 },
    },
    {
      mode: "move-and-size",
      start: { row: { index: 2, offset: 4 }, column: { index: 1, offset: 8 } },
      end: { row: { index: 5, offset: 12 }, column: { index: 3, offset: 16 } },
    },
  ])(
    "preserves a basic $mode frame and original image bytes without rasterization",
    async (anchor) => {
      const { workbook, sheet } = imageSnapshot();
      const image = framedPicture();
      image.frame.angleDeg = 0;
      image.frame.anchor = anchor;
      image.transform = {
        appearance: {
          suppressThemeEffects: { shadow: true, outline: true, reflection: true, bevel: true },
        },
      };
      sheet.floatingImages = [image];
      const before = serializeWorkbook(workbook);
      const assets = store(imageAsset("asset"));
      const decode = vi.fn();
      vi.stubGlobal("Image", decode);
      const prepared = await prepareXlsxImages(before, assets);
      expect(prepared).toHaveLength(1);
      expect(prepared[0]).toMatchObject({
        assetId: "asset",
        extension: "png",
        width: 80,
        height: 40,
      });
      expect(prepared[0]?.transform).toBeUndefined();
      expect(new Uint8Array(prepared[0]!.bytes)).toEqual(png(80, 40));
      expect(decode).not.toHaveBeenCalled();
      expect(serializeWorkbook(workbook)).toEqual(before);
      expect(image.frame.anchor).toEqual(anchor);
    },
  );

  test.each([
    [
      "negative crop / padding",
      (image: FramedFloatingImage) => {
        image.frame.source.widthRatio = 0.5;
      },
    ],
    [
      "source offset",
      (image: FramedFloatingImage) => {
        image.frame.source.offsetXRatio = 0.1;
      },
    ],
    [
      "hidden",
      (image: FramedFloatingImage) => {
        image.hidden = true;
      },
    ],
    [
      "legacy group",
      (image: FramedFloatingImage) => {
        image.groupId = "group";
      },
    ],
    [
      "empty transform",
      (image: FramedFloatingImage) => {
        image.transform = {};
      },
    ],
    [
      "appearance",
      (image: FramedFloatingImage) => {
        image.transform = { appearance: { opacity: 0.5 } } as never;
      },
    ],
    [
      "object title",
      (image: FramedFloatingImage) => {
        image.altTitle = "Original title";
      },
    ],
  ] as const)("still blocks frame %s before normalization can discard it", (_name, change) => {
    const { workbook, sheet } = imageSnapshot();
    const image = framedPicture();
    image.frame.angleDeg = 0;
    change(image);
    sheet.floatingImages = [image];
    expect(() => assertXlsxPictureGeometrySupport(workbook)).toThrow();
  });

  test.each(["cell", "floating"] as const)(
    "%s object properties are blocked before asset preparation",
    async (kind) => {
      for (const field of ["altTitle", "locked", "printObject"] as const) {
        const { workbook, sheet } = imageSnapshot();
        const image = {
          id: "p",
          assetId: "a",
          altText: "",
          anchor: { row: 0, column: 0 },
          offsetX: 0,
          offsetY: 0,
          width: 80,
          height: 40,
          [field]: field === "altTitle" ? "Title" : false,
        };
        if (kind === "cell") setCellContent(sheet, { row: 0, column: 0 }, { kind: "image", image });
        else sheet.floatingImages = [image];
        const snapshot = serializeWorkbook(workbook),
          before = structuredClone(snapshot),
          assets = store(imageAsset("a"));
        await expect(prepareXlsxImages(snapshot, assets)).rejects.toMatchObject({
          name: "XlsxWorkerFailure",
          report: {
            issues: [
              {
                severity: "block",
                locations: [
                  `${kind === "cell" ? "Images!A1" : 'Images.floatingImages["p"]'}.${field}`,
                ],
              },
            ],
          },
        });
        expect(assets.get).not.toHaveBeenCalled();
        expect(snapshot).toEqual(before);
      }
    },
  );
  test.each([
    ["cell", "suppressThemeEffects"],
    ["floating", "suppressThemeEffects"],
    ["cell", "detailedStyle"],
    ["floating", "detailedStyle"],
  ] as const)(
    "%s %s blocks before asset reads or any browser image preparation",
    async (kind, field) => {
      const { workbook, sheet } = imageSnapshot();
      const transform =
        field === "detailedStyle"
          ? { appearance: { detailedStyle: { fill: { kind: "none" as const } } } }
          : { appearance: { suppressThemeEffects: { outline: true as const } } };
      if (kind === "cell")
        setCellContent(
          sheet,
          { row: 1, column: 2 },
          { kind: "image", image: { assetId: "logo", altText: "Synthetic", transform } },
        );
      else
        sheet.floatingImages = [
          {
            id: "floating",
            assetId: "logo",
            altText: "Synthetic",
            anchor: { row: 0, column: 0 },
            offsetX: 0,
            offsetY: 0,
            width: 80,
            height: 40,
            transform,
          },
        ];
      const snapshot = serializeWorkbook(workbook),
        before = structuredClone(snapshot);
      const assets = store(imageAsset("logo")),
        urls = { createObjectURL: vi.fn(), revokeObjectURL: vi.fn() };
      const decode = vi.fn();
      vi.stubGlobal("URL", urls);
      vi.stubGlobal("Image", decode);
      const create = vi.spyOn(document, "createElement");
      await expect(prepareXlsxImages(snapshot, assets)).rejects.toMatchObject({
        name: "XlsxWorkerFailure",
        report: {
          issues: [
            {
              code: "feature-omitted",
              severity: "block",
              count: 1,
              locations: [
                kind === "cell"
                  ? `Images!C2.transform.appearance.${field}`
                  : `Images.floatingImages["floating"].transform.appearance.${field}`,
              ],
            },
          ],
        },
      });
      expect(assets.get).not.toHaveBeenCalled();
      expect(urls.createObjectURL).not.toHaveBeenCalled();
      expect(decode).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
      expect(snapshot).toEqual(before);
      expect(serializeWorkbook(workbook)).toEqual(before);
    },
  );
  test("frame geometry is blocked before asset reads, decoding, URLs or raster preparation", async () => {
    const { workbook, sheet } = imageSnapshot();
    const unsupported = framedPicture();
    unsupported.frame.source.widthRatio = 0.5;
    sheet.floatingImages = [unsupported];
    const assets = store(imageAsset("asset")),
      urls = { createObjectURL: vi.fn(), revokeObjectURL: vi.fn() };
    vi.stubGlobal("URL", urls);
    await expect(prepareXlsxImages(serializeWorkbook(workbook), assets)).rejects.toMatchObject({
      name: "XlsxWorkerFailure",
      report: {
        issues: [
          {
            code: "feature-omitted",
            severity: "block",
            count: 1,
            locations: ['Images.floatingImages["framed"].frame'],
          },
        ],
      },
    });
    expect(assets.get).not.toHaveBeenCalled();
    expect(urls.createObjectURL).not.toHaveBeenCalled();
  });
  test("collects cell and floating references and deduplicates asset reads and variants", async () => {
    const { workbook, sheet } = imageSnapshot();
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "image", image: { assetId: "logo", altText: "Logo" } },
    );
    setCellContent(
      sheet,
      { row: 1, column: 0 },
      { kind: "image", image: { assetId: "logo", altText: "Logo" } },
    );
    sheet.floatingImages.push({
      id: "floating",
      assetId: "logo",
      altText: "Logo",
      anchor: { row: 2, column: 0 },
      offsetX: 0,
      offsetY: 0,
      width: 80,
      height: 40,
      transform: {
        crop: { x: 0.25, y: 0, width: 0.5, height: 1 },
        rotation: 90,
      },
    });
    const assets = store(imageAsset("logo"));
    const urls = {
      createObjectURL: vi.fn(() => "blob:logo"),
      revokeObjectURL: vi.fn(),
    };
    vi.stubGlobal("URL", urls);
    const raster = installRaster();

    const result = await prepareXlsxImages(serializeWorkbook(workbook), assets);

    expect(assets.get).toHaveBeenCalledOnce();
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      assetId: "logo",
      extension: "png",
      width: 80,
      height: 40,
    });
    expect(result[1]).toMatchObject({
      assetId: "logo",
      extension: "png",
      width: 40,
      height: 40,
    });
    expect(raster.context.drawImage).toHaveBeenCalledOnce();
    expect(urls.revokeObjectURL).toHaveBeenCalledWith("blob:logo");
  });

  test.each([
    ["image/png", "png"],
    ["image/jpeg", "jpeg"],
    ["image/gif", "gif"],
  ] as const)(
    "keeps untransformed %s bytes in their original format",
    async (mimeType, extension) => {
      const { workbook, sheet } = imageSnapshot();
      setCellContent(
        sheet,
        { row: 0, column: 0 },
        { kind: "image", image: { assetId: "asset", altText: "Asset" } },
      );
      const result = await prepareXlsxImages(
        serializeWorkbook(workbook),
        store(imageAsset("asset", mimeType)),
      );

      expect(result[0]).toMatchObject({ extension, width: 80, height: 40 });
      expect(new Uint8Array(result[0]!.bytes)).toEqual(sourceBytes(mimeType));
    },
  );

  test("bakes WebP and normalized transforms into a cropped, rotated PNG", async () => {
    const { workbook, sheet } = imageSnapshot();
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      {
        kind: "image",
        image: {
          assetId: "webp",
          altText: "WebP",
          transform: {
            crop: { x: 0.25, y: 0, width: 0.5, height: 1 },
            rotation: 90,
            flipHorizontal: true,
          },
        },
      },
    );
    const urls = {
      createObjectURL: vi.fn(() => "blob:webp"),
      revokeObjectURL: vi.fn(),
    };
    vi.stubGlobal("URL", urls);
    const raster = installRaster(100, 40);

    const result = await prepareXlsxImages(
      serializeWorkbook(workbook),
      store(imageAsset("webp", "image/webp", 100, 40)),
    );

    expect(result[0]).toMatchObject({
      extension: "png",
      width: 40,
      height: 50,
    });
    expect(result[0]?.transform).toEqual({
      crop: { x: 0.25, y: 0, width: 0.5, height: 1 },
      rotation: 90,
      flipHorizontal: true,
    });
    expect(raster.context.drawImage).toHaveBeenCalledWith(
      expect.anything(),
      25,
      0,
      50,
      40,
      0,
      0,
      50,
      40,
    );
    expect(raster.canvas).toMatchObject({ width: 0, height: 0 });
    expect(urls.revokeObjectURL).toHaveBeenCalledWith("blob:webp");
  });

  test("validates the original once when a rotated reference precedes the original", async () => {
    vi.stubGlobal("crypto", webcrypto);
    const { workbook, sheet } = imageSnapshot();
    const bytes = png(80, 40);
    const assetId = `image-${createHash("sha256").update(bytes).digest("hex")}`;
    for (const column of [0, 1]) {
      const image = {
        assetId,
        altText: "Photo",
        ...(column ? {} : { transform: { rotation: 90 as const } }),
      };
      setCellContent(sheet, { row: 0, column }, { kind: "image", image });
    }
    const snapshot = serializeWorkbook(workbook);
    const raster = installRaster();
    vi.stubGlobal("URL", { createObjectURL: () => "blob:photo", revokeObjectURL: vi.fn() });
    const asset = imageAsset(assetId);
    const replacement = new Blob([png(80, 40, [], [8, 2, 0, 0, 0])], { type: asset.mimeType });
    const failure = {
      name: "XlsxWorkerFailure",
      report: { issues: [{ severity: "block", locations: ["Images!A1.source"] }] },
    };
    await expect(
      prepareXlsxImages(snapshot, store({ ...asset, blob: replacement })),
    ).rejects.toMatchObject(failure);
    expect(raster.context.drawImage).not.toHaveBeenCalled();
    const read = vi.spyOn(asset.blob, "arrayBuffer");
    const prepared = await prepareXlsxImages(snapshot, store(asset));
    expect(read).toHaveBeenCalledOnce();
    expect(prepared).toHaveLength(2);
    expect(raster.context.drawImage).toHaveBeenCalledOnce();
    expect(new Uint8Array(prepared.find((item) => !item.transform)!.bytes)).toEqual(bytes);
  });

  test("blocks malformed or unreadable legacy bytes and preserves cancellation", async () => {
    const { workbook, sheet } = imageSnapshot();
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "image", image: { assetId: "legacy", altText: "Photo" } },
    );
    const snapshot = serializeWorkbook(workbook);
    const asset = imageAsset("legacy");
    const read = vi
      .spyOn(asset.blob, "arrayBuffer")
      .mockResolvedValueOnce(new ArrayBuffer(asset.blob.size))
      .mockRejectedValueOnce(new Error("unreadable"))
      .mockImplementationOnce(() => new Promise(() => {}));
    for (let i = 0; i < 2; i++)
      await expect(prepareXlsxImages(snapshot, store(asset))).rejects.toMatchObject({
        name: "XlsxWorkerFailure",
        report: { issues: [{ severity: "block", locations: ["Images!A1.source"] }] },
      });
    const controller = new AbortController();
    const operation = prepareXlsxImages(snapshot, store(asset), controller.signal);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
    controller.abort();
    await expect(operation).rejects.toMatchObject({ name: "AbortError" });
  });

  test("fails rather than omitting a missing store or image asset", async () => {
    const { workbook, sheet } = imageSnapshot();
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "image", image: { assetId: "missing", altText: "Missing" } },
    );
    const snapshot = serializeWorkbook(workbook);

    await expect(prepareXlsxImages(snapshot, undefined)).rejects.toThrow(
      "cannot read image assets",
    );
    await expect(prepareXlsxImages(snapshot, store())).rejects.toThrow(
      "missing image asset missing",
    );
  });

  test("rejects immediately when an asset lookup is aborted", async () => {
    const { workbook, sheet } = imageSnapshot();
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "image", image: { assetId: "slow", altText: "Slow" } },
    );
    const controller = new AbortController();
    const pending = new Promise<ImageAsset | undefined>(() => {});
    const operation = prepareXlsxImages(
      serializeWorkbook(workbook),
      { get: () => pending, put: async () => {} },
      controller.signal,
    );
    controller.abort();

    await expect(operation).rejects.toMatchObject({ name: "AbortError" });
  });

  test("prepares snapshots directly without invoking deserializeWorkbook while enforcing validation", async () => {
    vi.resetModules();
    const actualSerialization = await vi.importActual<
      typeof import("@sheetcraft/core/serialization")
    >("@sheetcraft/core/serialization");
    const deserializeSpy = vi.fn(actualSerialization.deserializeWorkbook);
    vi.doMock("@sheetcraft/core/serialization", () => ({
      ...actualSerialization,
      deserializeWorkbook: deserializeSpy,
    }));

    try {
      const { prepareXlsxImages: prepareDirect } =
        await import("../../../modules/workbook-xlsx/prepareXlsxImages");

      const { workbook, sheet } = imageSnapshot();
      const validFrame = framedPicture();
      validFrame.frame.angleDeg = 0;
      validFrame.transform = {
        appearance: {
          suppressThemeEffects: { shadow: true, outline: true, reflection: true, bevel: true },
        },
      };
      sheet.floatingImages = [validFrame];
      sheet.pageDecoration = { backgroundAssetId: "bg" };
      setCellContent(
        sheet,
        { row: 0, column: 0 },
        { kind: "image", image: { assetId: "cell-img", altText: "Cell" } },
      );
      const validSnapshot = actualSerialization.serializeWorkbook(workbook);
      const assets = store(imageAsset("asset"), imageAsset("bg"), imageAsset("cell-img"));

      const prepared = await prepareDirect(validSnapshot, assets);
      expect(prepared).toHaveLength(3);
      expect(deserializeSpy).not.toHaveBeenCalled();

      const invalidFrameSnapshot = structuredClone(validSnapshot);
      (
        invalidFrameSnapshot.sheets[0]!.floatingImages[0] as FramedFloatingImage
      ).frame.source.widthRatio = 0.5;
      const unusedAssets = store(imageAsset("asset"), imageAsset("bg"), imageAsset("cell-img"));
      await expect(prepareDirect(invalidFrameSnapshot, unusedAssets)).rejects.toMatchObject({
        name: "XlsxWorkerFailure",
        report: {
          issues: [
            {
              code: "feature-omitted",
              severity: "block",
              locations: ['Images.floatingImages["framed"].frame'],
            },
          ],
        },
      });
      expect(unusedAssets.get).not.toHaveBeenCalled();
      expect(deserializeSpy).not.toHaveBeenCalled();

      const comboChartSnapshot = structuredClone(validSnapshot);
      comboChartSnapshot.sheets[0]!.drawings = [
        {
          id: "combo-1",
          kind: "chart",
          chart: { type: "treemap" } as never,
        } as never,
      ];
      await expect(prepareDirect(comboChartSnapshot, unusedAssets)).rejects.toMatchObject({
        name: "XlsxWorkerFailure",
        report: {
          issues: [
            {
              code: "feature-omitted",
              severity: "block",
              locations: ['Images.drawings["combo-1"].chart.type'],
            },
          ],
        },
      });
      expect(unusedAssets.get).not.toHaveBeenCalled();
      expect(deserializeSpy).not.toHaveBeenCalled();

      const getter = vi.fn(() => {
        throw new Error("Must not inspect cell frame getter.");
      });
      const trappedCellSnapshot = structuredClone(validSnapshot);
      trappedCellSnapshot.sheets[0]!.cells = [
        {
          address: { row: 2, column: 1 },
          content: {
            kind: "image",
            image: Object.defineProperty({ assetId: "cell-img", altText: "Trapped" }, "frame", {
              get: getter,
            }) as never,
          },
        },
      ];
      await expect(prepareDirect(trappedCellSnapshot, unusedAssets)).rejects.toMatchObject({
        name: "XlsxWorkerFailure",
        report: {
          issues: [
            {
              code: "feature-omitted",
              severity: "block",
              locations: ["Images!B3.frame"],
            },
          ],
        },
      });
      expect(getter).not.toHaveBeenCalled();
      expect(unusedAssets.get).not.toHaveBeenCalled();
      expect(deserializeSpy).not.toHaveBeenCalled();

      const skipped = await prepareDirect(comboChartSnapshot, assets, undefined, {
        skipGeometrySupportCheck: true,
      });
      expect(skipped).toHaveLength(3);
      expect(deserializeSpy).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock("@sheetcraft/core/serialization");
      vi.resetModules();
    }
  });
});
