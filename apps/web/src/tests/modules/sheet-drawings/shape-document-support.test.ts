import { readWorkbookBundleFile } from "../workbook-persistence/workbook-bundle-fixture";
import { reactive } from "vue";
import { describe, expect, test, vi } from "vitest";
import { createWorkbook, getActiveSheet, createSheetSparseState } from "@sheetcraft/core/workbook";
import { serializeWorkbook, serializeSheet } from "@sheetcraft/core/serialization";
import { requireLegacySheetDrawings } from "@sheetcraft/core/sheet-drawings";
import {
  createSetSheetDrawingsCommand,
  createReplaceSheetDrawingCollectionsCommand,
  type WorkbookCommand,
} from "@sheetcraft/core/commands";
import {
  assertShapeCommandSupport,
  assertWorkbookShapeSupport,
} from "../../../modules/sheet-drawings/shape-document-support";
import { framedShape } from "./framed-shape-fixture";
import { createGraphicDrawing } from "../../../modules/sheet-drawings/drawing-defaults";
import { parseWorkbookJson } from "../../../modules/workbook-persistence/workbookJsonTransfer";
import { createMemoryImageAssetStore } from "../../../shared/image-assets/imageAssetStore";

describe("canonical shape model admission", () => {
  test("live admission preserves canonical placement while explicit legacy adapters still reject it", () => {
    const workbook = createWorkbook({ id: "incoming", sheetId: "sheet" }),
      sheet = getActiveSheet(workbook);
    const legacy = createGraphicDrawing("old", "shape", "Old", { row: 0, column: 0 });
    sheet.drawings = [legacy];
    expect(() => assertWorkbookShapeSupport(workbook)).not.toThrow();
    expect(requireLegacySheetDrawings(sheet.drawings)[0]).toBe(legacy);
    sheet.drawings.push(framedShape());
    const snapshot = serializeWorkbook(workbook);
    expect(() => assertWorkbookShapeSupport(workbook)).not.toThrow();
    expect(() => requireLegacySheetDrawings(sheet.drawings)).toThrow();
    expect(serializeWorkbook(workbook)).toEqual(snapshot);
  });
  test("content-bearing ingress validates without mutation and preserves canonical data", () => {
    const incoming = createWorkbook({ id: "incoming", sheetId: "sheet" }),
      sheet = getActiveSheet(incoming);
    sheet.drawings = [framedShape()];
    const state = createSheetSparseState(sheet),
      snapshot = serializeSheet(sheet);
    const commands: WorkbookCommand[] = [
      createSetSheetDrawingsCommand(sheet.id, sheet.drawings),
      { type: "addSheet", sheet: snapshot, index: 0, activeSheetId: sheet.id },
      { type: "restoreSheetState", sheetId: sheet.id, state },
      {
        type: "restoreCellShift",
        sheetId: sheet.id,
        state,
        direction: "right",
        range: { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
        operation: "insert",
        workbookFormulaSources: [],
        definedNames: [],
      },
      { type: "restoreTableTransaction", states: [{ sheetId: sheet.id, state }], tableStyles: [] },
    ];
    const before = serializeWorkbook(incoming);
    for (const command of commands) expect(() => assertShapeCommandSupport(command)).not.toThrow();
    expect(serializeWorkbook(incoming)).toEqual(before);
  });
  test("plain and bundled internal recovery preserve canonical placement", async () => {
    const workbook = createWorkbook({ id: "incoming", sheetId: "sheet" });
    getActiveSheet(workbook).drawings = [framedShape()];
    const snapshot = serializeWorkbook(workbook);
    expect(serializeWorkbook(parseWorkbookJson(JSON.stringify(snapshot)))).toEqual(snapshot);
    const assets = createMemoryImageAssetStore();
    const recovered = await readWorkbookBundleFile(
      {
        text: async () =>
          JSON.stringify({ format: "sheetcraft-workbook", version: 1, snapshot, images: [] }),
      },
      assets,
    );
    expect(serializeWorkbook(recovered)).toEqual(snapshot);
  });
});

test("custom array methods are rejected without calling them in an admission check", () => {
  const drawings = [framedShape()];
  drawings.filter = vi.fn(() => []);
  expect(() =>
    assertShapeCommandSupport({ type: "setSheetDrawings", sheetId: "s", drawings }),
  ).toThrow();
  expect(drawings.filter).not.toHaveBeenCalled();
  const stateful = [framedShape()];
  stateful.map = vi
    .fn()
    .mockReturnValueOnce([])
    .mockImplementation(() => [framedShape()]);
  expect(() =>
    assertShapeCommandSupport({ type: "setSheetDrawings", sheetId: "s", drawings: stateful }),
  ).toThrow();
  expect(stateful.map).not.toHaveBeenCalled();
});

test("accessor command type or shape-bearing payload cannot switch after preflight", () => {
  const command = {
    type: "setSheetDrawings" as const,
    sheetId: "s",
    drawings: [] as ReturnType<typeof framedShape>[],
  };
  const getter = vi.fn().mockReturnValueOnce([]).mockReturnValue([framedShape()]);
  Object.defineProperty(command, "drawings", { get: getter });
  expect(() => assertShapeCommandSupport(command)).toThrow(/accessors/);
  expect(getter).not.toHaveBeenCalled();
  const typed = { sheetId: "s", drawings: [framedShape()] };
  const type = vi.fn(() => "setSheetDrawings");
  Object.defineProperty(typed, "type", { get: type });
  expect(() => assertShapeCommandSupport(typed as unknown as WorkbookCommand)).toThrow(/accessors/);
  expect(type).not.toHaveBeenCalled();
});

test("legacy boundary preserves the exposed reactive owner identity for gesture CAS", () => {
  const legacy = reactive([createGraphicDrawing("old", "shape", "Old", { row: 0, column: 0 })]);
  expect(requireLegacySheetDrawings(legacy)[0]).toBe(legacy[0]);
});

test("external reference restoration admits dense ordinary arrays and rejects wrappers without invoking getters", () => {
  const workbook = createWorkbook({ id: "external-reference", sheetId: "s" });
  const state = createSheetSparseState(getActiveSheet(workbook));
  const command = {
    type: "restoreSheetState",
    sheetId: "s",
    state,
    externalDrawingCollections: [{ sheetId: "other", drawings: [framedShape()] }],
  } as const;
  expect(() => assertShapeCommandSupport(command as unknown as WorkbookCommand)).not.toThrow();
  expect(() =>
    assertShapeCommandSupport({
      ...command,
      externalDrawingCollections: [],
    } as unknown as WorkbookCommand),
  ).not.toThrow();
  const getter = vi.fn(() => [framedShape()]);
  const inherited = Object.create({
    get drawings() {
      return getter();
    },
  }) as { sheetId: string; drawings: ReturnType<typeof framedShape>[] };
  inherited.sheetId = "other";
  expect(() =>
    assertShapeCommandSupport({
      ...command,
      externalDrawingCollections: [inherited],
    } as unknown as WorkbookCommand),
  ).toThrow();
  const accessor = { sheetId: "other" };
  Object.defineProperty(accessor, "drawings", { get: getter });
  expect(() =>
    assertShapeCommandSupport({
      ...command,
      externalDrawingCollections: [accessor],
    } as unknown as WorkbookCommand),
  ).toThrow();
  expect(getter).not.toHaveBeenCalled();
});

test("owned group documents and commands pass the complete live admission without changing data", () => {
  const workbook = createWorkbook({ id: "group-test", sheetId: "s" }),
    sheet = getActiveSheet(workbook);
  const { shapeFrame, ...appearance } = framedShape();
  sheet.drawings = [
    {
      kind: "shapeGroup",
      id: "g",
      name: "Group",
      rotation: 0,
      shapeFrame,
      members: [
        {
          ...appearance,
          groupFrame: {
            kind: "shape-group-local-v1",
            rect: { xRatio: 0, yRatio: 0, widthRatio: 1, heightRatio: 1 },
          },
        },
      ],
    },
  ];
  const before = serializeWorkbook(workbook);
  expect(() => assertWorkbookShapeSupport(workbook)).not.toThrow();
  expect(() =>
    assertShapeCommandSupport(createSetSheetDrawingsCommand(sheet.id, sheet.drawings!)),
  ).not.toThrow();
  expect(serializeWorkbook(workbook)).toEqual(before);
});

test("two-sheet drawing replacements admit both forests and reject unsupported scene candidates before command consumers", () => {
  const target = framedShape();
  target.id = "target";
  target.shapeGeometry = { preset: "rect" };
  const line = framedShape();
  line.id = "connector";
  line.text = "";
  line.shapeGeometry = { preset: "line" };
  line.shapeConnector = {
    kind: "shape-connector-v1",
    begin: { kind: "site", targetId: "target", preset: "rect", siteIndex: 3 },
    end: { kind: "free", xRatio: 1, yRatio: 1 },
  };
  const command = createReplaceSheetDrawingCollectionsCommand([
    { sheetId: "source", expectedDrawings: [target, line], drawings: [] },
    { sheetId: "destination", expectedDrawings: [], drawings: [target, line] },
  ]);
  expect(() => assertShapeCommandSupport(command)).not.toThrow();
  for (const field of ["expectedDrawings", "drawings"] as const) {
    const invalid = structuredClone(command);
    const node = invalid.collections[1][field];
    if (!node.length) node.push(target, line);
    const shape = node[0]!;
    if (shape.kind !== "shape") throw Error("Expected shape");
    shape.shapeStyle = {
      rotation3d: {
        kind: "value",
        value: { xDeg: 45, yDeg: 0, zDeg: 0, projection: "parallel", distanceFromGroundPt: 0 },
      },
    };
    expect(() => assertShapeCommandSupport(invalid)).toThrow(/3D projection/);
  }
  const getter = vi.fn(() => []);
  const invalid = { ...command, collections: command.collections.map((entry) => ({ ...entry })) };
  Object.defineProperty(invalid.collections[0], "drawings", { get: getter });
  expect(() => assertShapeCommandSupport(invalid as WorkbookCommand)).toThrow();
  expect(getter).not.toHaveBeenCalled();
});
