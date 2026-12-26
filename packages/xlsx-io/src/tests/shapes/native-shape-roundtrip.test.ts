import { strFromU8, unzipSync } from "fflate/browser";
import { describe, expect, test, vi } from "vitest";
import {
  normalizeSheetDrawing,
  type SheetFramedGraphicDrawing,
} from "@sheetcraft/core/sheet-drawings";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createWorkbook, getActiveSheet } from "@sheetcraft/core/workbook";
import { decodeXlsx, encodeXlsx } from "../../index.js";
import { nativeColumnFixture } from "../charts/native-column-fixture.js";
import { webCreatedTextBox } from "../textboxes/web-created-textbox.js";

const NO_EFFECTS = {
  shadow: { kind: "none" as const },
  reflection: { kind: "none" as const },
  glow: { kind: "none" as const },
  softEdges: { kind: "none" as const },
  format3d: { kind: "none" as const },
  rotation3d: { kind: "none" as const },
};

function makeFramedShape(
  overrides: Partial<SheetFramedGraphicDrawing> = {},
): SheetFramedGraphicDrawing {
  const base: Record<string, unknown> = {
    id: "shape-1",
    kind: "shape",
    name: "Rounded Box",
    text: "",
    shape: "roundedRectangle",
    shapeGeometry: { preset: "roundRect", adjustments: { adj: 25000 } },
    fill: "#2563eb",
    stroke: "#1e3a8a",
    strokeWidth: 2,
    color: "#ffffff",
    fontSize: 12,
    bold: false,
    italic: false,
    rotation: 0,
    shapeFrame: {
      kind: "shape-frame-v1",
      anchor: { mode: "fixed", x: 40, y: 20, size: { width: 160, height: 80 } },
    },
    ...overrides,
  };
  if (overrides.shapePath !== undefined) delete base.shapeGeometry;
  return normalizeSheetDrawing(base as SheetFramedGraphicDrawing) as SheetFramedGraphicDrawing;
}

describe("native canonical preset shapes XLSX round-trip", () => {
  test.each([
    {
      name: "fixed roundRect with adjustment",
      anchor: { mode: "fixed" as const, x: 40, y: 20, size: { width: 160, height: 80 } },
      preset: "roundRect" as const,
      adjustments: { adj: 25000 },
      shape: "roundedRectangle" as const,
    },
    {
      name: "move-only star5",
      anchor: {
        mode: "move-only" as const,
        origin: { column: { index: 1, offset: 8 }, row: { index: 2, offset: 4 } },
        size: { width: 120, height: 120 },
      },
      preset: "star5" as const,
      shape: "star" as const,
    },
    {
      name: "move-and-size rightArrow",
      anchor: {
        mode: "move-and-size" as const,
        start: { column: { index: 0, offset: 0 }, row: { index: 0, offset: 0 } },
        end: { column: { index: 2, offset: 16 }, row: { index: 3, offset: 8 } },
      },
      preset: "rightArrow" as const,
      shape: "arrow" as const,
    },
  ])(
    "round-trips $name without omission warnings",
    async ({ anchor, preset, adjustments, shape }) => {
      const workbook = createWorkbook({ id: "wb-shape", sheetId: "s", sheetName: "Shapes" });
      const sheet = getActiveSheet(workbook);
      sheet.drawings = [
        makeFramedShape({
          shape,
          shapeGeometry: adjustments ? { preset, adjustments } : { preset },
          shapeFrame: { kind: "shape-frame-v1", anchor },
          shapeProperties: {
            altTitle: "Shape title",
            altDescription: "Shape description",
            lockAspectRatio: true,
            locked: false,
            printObject: false,
          },
          hidden: true,
        }),
      ];

      const before = serializeWorkbook(workbook);
      const encoded = await encodeXlsx(workbook);
      expect(serializeWorkbook(workbook)).toEqual(before);
      expect(encoded.report.issues.some((issue) => issue.code === "feature-omitted")).toBe(false);

      const entries = unzipSync(encoded.bytes);
      const drawingXml = strFromU8(entries["xl/drawings/drawing1.xml"]!);
      expect(drawingXml).toContain(`<a:prstGeom prst="${preset}">`);
      expect(drawingXml).not.toContain('txBox="1"');
      expect(drawingXml).not.toContain("<xdr:txBody>");
      if (adjustments?.adj !== undefined) {
        expect(drawingXml).toContain(`<a:gd name="adj" fmla="val ${adjustments.adj}"/>`);
      }

      const decoded = await decodeXlsx(encoded.bytes);
      const restored = getActiveSheet(decoded.workbook).drawings ?? [];
      expect(restored).toHaveLength(1);
      const item = restored[0]!;
      expect(item.kind).toBe("shape");
      if (item.kind !== "shape" || !("shapeFrame" in item))
        throw new Error("Expected framed shape");
      expect(item.shape).toBe(shape);
      expect(item.shapeGeometry?.preset).toBe(preset);
      if (adjustments) expect(item.shapeGeometry?.adjustments).toEqual(adjustments);
      expect(item.hidden).toBe(true);
      expect(item.shapeProperties).toEqual({
        altTitle: "Shape title",
        altDescription: "Shape description",
        lockAspectRatio: true,
        locked: false,
        printObject: false,
      });
      expect(item.shapeFrame.anchor.mode).toBe(anchor.mode);
    },
  );

  test("round-trips rotation, flips, dashed line, and line ends", async () => {
    const workbook = createWorkbook({ id: "wb-line", sheetId: "s", sheetName: "Lines" });
    const sheet = getActiveSheet(workbook);
    sheet.drawings = [
      makeFramedShape({
        id: "line-1",
        name: "Connector Line",
        shape: "line",
        shapeGeometry: { preset: "line" },
        fill: "transparent",
        rotation: 37,
        shapeFlipX: true,
        shapeFlipY: true,
        shapeStyle: {
          fill: { kind: "none" },
          line: {
            kind: "value",
            value: {
              paint: { kind: "solid", color: { kind: "rgb", rgb: "#dc2626" }, opacity: 1 },
              widthPt: 2,
              compound: "single",
              dash: "long-dash-dot",
              cap: "round",
              join: "miter",
              miterLimit: 8,
            },
          },
          ...NO_EFFECTS,
        },
        shapeLineEnds: {
          begin: { kind: "oval", width: "small" },
          end: { kind: "stealth", length: "large" },
        },
      }),
    ];

    const encoded = await encodeXlsx(workbook);
    const drawingXml = strFromU8(unzipSync(encoded.bytes)["xl/drawings/drawing1.xml"]!);
    expect(drawingXml).toContain('rot="2220000"');
    expect(drawingXml).toContain('flipH="1"');
    expect(drawingXml).toContain('flipV="1"');
    expect(drawingXml).toContain('<a:prstDash val="lgDashDot"/>');
    expect(drawingXml).toContain('<a:headEnd type="oval" w="sm"/>');
    expect(drawingXml).toContain('<a:tailEnd type="stealth" len="lg"/>');

    const restored = getActiveSheet((await decodeXlsx(encoded.bytes)).workbook).drawings![0]!;
    if (restored.kind !== "shape") throw new Error("Expected shape");
    expect(restored.rotation).toBe(37);
    expect(restored.shapeFlipX).toBe(true);
    expect(restored.shapeFlipY).toBe(true);
    expect(restored.shapeLineEnds).toEqual({
      begin: { kind: "oval", width: "small" },
      end: { kind: "stealth", length: "large" },
    });
    expect(restored.shapeStyle?.line).toMatchObject({
      kind: "value",
      value: { dash: "long-dash-dot", widthPt: 2, join: "miter", miterLimit: 8 },
    });
  });

  test("round-trips shape with plain text and shape with rich shapeText", async () => {
    const workbook = createWorkbook({ id: "wb-text-shape", sheetId: "s", sheetName: "Text" });
    const sheet = getActiveSheet(workbook);
    const plainShape = makeFramedShape({
      id: "plain",
      name: "Plain Shape",
      text: "Hello Shape",
      color: "#112233",
      fontSize: 16,
      bold: true,
    });
    const richShape = makeFramedShape({
      id: "rich",
      name: "Rich Shape",
      shape: "ellipse",
      shapeGeometry: { preset: "ellipse" },
      text: "First\nSecond",
      color: "#000000",
      fontSize: 12,
      shapeText: {
        layout: {
          blockAlignment: "center",
          direction: "horizontal",
          lineOrder: "ltr",
          marginsPt: { leftPt: 6, rightPt: 6, topPt: 4, bottomPt: 4 },
          wrap: true,
          overflow: false,
          autoFit: "none",
          keepFlat: false,
        },
        paragraph: {
          alignment: "center",
          beforePt: 0,
          afterPt: 0,
          lineSpacing: { kind: "normal" },
        },
        fontFamily: "Inter",
        characterRuns: [{ start: 6, end: 12, bold: true, color: "#ff0000" }],
      },
    });
    sheet.drawings = [plainShape, richShape];

    const encoded = await encodeXlsx(workbook);
    const restored = getActiveSheet((await decodeXlsx(encoded.bytes)).workbook).drawings ?? [];
    expect(restored).toHaveLength(2);
    const [first, second] = restored;
    if (first?.kind !== "shape" || second?.kind !== "shape") throw new Error("Expected shapes");
    expect(first.text).toBe("Hello Shape");
    expect(first.bold).toBe(true);
    expect(first.color).toBe("#112233");
    expect(second.text).toBe("First\nSecond");
    expect(second.shapeText?.characterRuns).toMatchObject([
      { start: 0, end: 6, bold: false, color: "#000000", fontFamily: "Inter", fontSize: 12 },
      { start: 6, end: 12, bold: true, color: "#ff0000", fontFamily: "Inter", fontSize: 12 },
    ]);
  });

  test("preserves paint order and unique object IDs across mixed chart, textBox, and shape", async () => {
    const f = nativeColumnFixture();
    const shapeA = makeFramedShape({ id: "shape-a", name: "Shape A" });
    const textA = { ...structuredClone(webCreatedTextBox), id: "text-a", name: "Text A" };
    f.drawing.name = "Chart A";
    f.sheet.drawings = [shapeA, f.drawing, textA];

    const encoded = await encodeXlsx(f.workbook);
    const drawingXml = strFromU8(unzipSync(encoded.bytes)["xl/drawings/drawing1.xml"]!);
    const names = [...drawingXml.matchAll(/<xdr:cNvPr\b[^>]*name="([^"]*)"/g)].map(
      (match) => match[1],
    );
    expect(names).toEqual(["Shape A", "Chart A", "Text A"]);
    const ids = [...drawingXml.matchAll(/<xdr:cNvPr\b[^>]*id="(\d+)"/g)].map((match) => match[1]);
    expect(new Set(ids).size).toBe(ids.length);

    const restored = getActiveSheet((await decodeXlsx(encoded.bytes)).workbook).drawings ?? [];
    expect(restored.map((d) => d.name)).toEqual(["Shape A", "Chart A", "Text A"]);
    expect(restored.map((d) => d.kind)).toEqual(["shape", "chart", "textBox"]);
  });

  test.each([
    [
      "freeform shapePath",
      makeFramedShape({
        shapePath: {
          tool: "freeform",
          viewBox: { width: 100, height: 100 },
          commands: [["M", 0, 0], ["L", 100, 0], ["L", 50, 100], ["Z"]],
        },
      }),
    ],
    [
      "wordArt shape",
      makeFramedShape({
        text: "WordArt",
        wordArt: true,
        shapeText: {
          layout: {
            blockAlignment: "center",
            direction: "horizontal",
            lineOrder: "ltr",
            marginsPt: { leftPt: 6, rightPt: 6, topPt: 4, bottomPt: 4 },
            wrap: true,
            overflow: false,
            autoFit: "none",
            keepFlat: false,
          },
          paragraph: {
            alignment: "center",
            beforePt: 0,
            afterPt: 0,
            lineSpacing: { kind: "normal" },
          },
          fontFamily: "Inter",
        },
      }),
    ],
    [
      "linear gradient fill",
      makeFramedShape({
        shapeStyle: {
          fill: {
            kind: "value",
            value: {
              kind: "linear",
              opacity: 1,
              rotateWithShape: false,
              angleDeg: 0,
              stops: [
                {
                  offset: 0,
                  color: { kind: "rgb", rgb: "#000000" },
                  opacity: 1,
                  brightness: 0,
                },
                {
                  offset: 1,
                  color: { kind: "rgb", rgb: "#ffffff" },
                  opacity: 1,
                  brightness: 0,
                },
              ],
            },
          },
          line: { kind: "none" },
          ...NO_EFFECTS,
        },
      }),
    ],
    [
      "shadow effect",
      makeFramedShape({
        shapeStyle: {
          fill: {
            kind: "value",
            value: { kind: "solid", color: { kind: "rgb", rgb: "#123456" }, opacity: 1 },
          },
          line: { kind: "none" },
          ...NO_EFFECTS,
          shadow: {
            kind: "value",
            value: {
              kind: "outer",
              color: { kind: "rgb", rgb: "#000000" },
              opacity: 0.4,
              scale: 1,
              blurPt: 4,
              distancePt: 3,
              angleDeg: 45,
              anchor: "center",
            },
          },
        },
      }),
    ],
  ])("blocks unsupported canonical %s before accessing options.images", async (_label, drawing) => {
    const workbook = createWorkbook({ id: "wb-block", sheetId: "s", sheetName: "Blocked" });
    getActiveSheet(workbook).drawings = [drawing];
    const readImages = vi.fn(() => []);
    await expect(
      encodeXlsx(workbook, Object.defineProperty({}, "images", { get: readImages })),
    ).rejects.toMatchObject({
      name: "XlsxCompatibilityError",
      report: { issues: [{ code: "feature-omitted", severity: "block" }] },
    });
    expect(readImages).not.toHaveBeenCalled();
  });
});
