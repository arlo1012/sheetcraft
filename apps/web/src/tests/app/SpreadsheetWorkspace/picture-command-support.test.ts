import { defineComponent, h, ref, toRaw } from "vue";
import { mount } from "@vue/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import {
  createSetCellContentCommand,
  createSetFloatingImageCommand,
  createSetSheetFloatingImagesCommand,
} from "@sheetcraft/core/commands";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { getCellValue, setCellContent } from "@sheetcraft/core/workbook";
import { framedCellPicture } from "../../modules/sheet-images/cell-picture-fixture";
import { framedPicture } from "../../modules/sheet-images/framed-picture-fixture";
import { pictureGroup } from "../../modules/sheet-images/picture-group-fixture";
import { useSpreadsheetWorkspaceController } from "../../../app/composables/useSpreadsheetWorkspaceController";
import { createAppI18n } from "../../../shared/i18n";

let wrapper: ReturnType<typeof mount> | undefined;
function fixture() {
  let controller!: ReturnType<typeof useSpreadsheetWorkspaceController>;
  wrapper = mount(
    defineComponent({
      setup() {
        controller = useSpreadsheetWorkspaceController({ idFactory: createSequentialIdFactory() });
        return () => h("div");
      },
    }),
    { global: { plugins: [createAppI18n("en-US")] } },
  );
  const draft = ref("uncommitted draft");
  const flushPendingEdit = vi.fn(() => {
      draft.value = "";
      return true;
    }),
    clearClipboard = vi.fn();
  controller.setGridNavigator({
    flushPendingEdit,
    clearClipboard,
    hasPendingEdit: () => Boolean(draft.value),
    navigateToCell() {},
    focusGrid() {},
  } as never);
  controller.commitCell({ address: { row: 0, column: 0 }, input: "retained" });
  controller.commitCell({ address: { row: 0, column: 1 }, input: "redo entry" });
  controller.undo();
  return { controller, draft, flushPendingEdit, clearClipboard };
}
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

describe("owned picture controller atomic outcomes", () => {
  test.each(["undo", "redo"] as const)(
    "%s checks the actual picture command after a stale history entry",
    (source) => {
      const { controller } = fixture();
      const { history, workbook } = controller.session;
      const stack = source === "undo" ? history.undoStack : history.redoStack;
      const sheet = controller.activeSheet.value;
      const before = serializeWorkbook(workbook);
      const revision = controller.workbookRevision.value;
      const blocked = createSetFloatingImageCommand(sheet.id, {
        ...framedPicture(),
        transform: { appearance: { reflection: true } },
      });
      stack.push(
        { command: blocked, operation: "cells.edit" },
        {
          command: createSetCellContentCommand(sheet.id, { row: 6, column: 0 }, null),
          operation: "cells.edit",
        },
      );
      expect(controller[source]()).toBe(false);
      expect(stack.at(-1)?.command).toEqual(blocked);
      expect(serializeWorkbook(workbook)).toEqual(before);
      expect(controller.workbookRevision.value).toBe(revision);
      expect(controller.workspaceStatusText.value).toBe(
        controller.t("picture.groupReflectionUnsupported"),
      );
    },
  );

  test("numeric edits recheck cell pictures even after changes outside the command history", () => {
    const { controller } = fixture();
    const sheet = controller.activeSheet.value;
    const address = { row: 2, column: 2 };
    const input = (value: number) =>
      createSetCellContentCommand(sheet.id, address, { kind: "literal", value });
    expect(controller.executeCommand(input(1))).toBe(true);
    const revision = controller.workbookRevision.value;
    const image = framedCellPicture();
    image.transform = { appearance: { reflection: true } };
    const picture = { row: 90, column: 18 };
    setCellContent(sheet, picture, { kind: "image", image });
    expect(controller.executeCommand(input(2))).toBe(false);
    expect(controller.executeReplaceableCommand(input(3))).toEqual({
      changed: false,
      accepted: false,
    });
    expect(getCellValue(sheet, address)).toBe(1);
    expect(controller.workbookRevision.value).toBe(revision);
    setCellContent(sheet, picture, null);
    expect(controller.executeCommand(input(4))).toBe(true);
    expect(getCellValue(sheet, address)).toBe(4);
  });

  test("numeric edits on a sheet with many plain cells do not iterate sheet.cells.values()", () => {
    const { controller } = fixture();
    const sheet = controller.activeSheet.value;
    const rawCells = toRaw(sheet).cells;
    for (let row = 0; row < 2_000; row++) {
      setCellContent(sheet, { row, column: 0 }, { kind: "literal", value: row });
    }
    const rawValuesSpy = vi.spyOn(rawCells, "values");
    const rawEntriesSpy = vi.spyOn(rawCells, "entries");
    const rawIteratorSpy = vi.spyOn(rawCells, Symbol.iterator);

    expect(
      controller.executeCommand(
        createSetCellContentCommand(
          sheet.id,
          { row: 2, column: 2 },
          { kind: "literal", value: 42 },
        ),
      ),
    ).toBe(true);
    expect(
      controller.executeReplaceableCommand(
        createSetCellContentCommand(
          sheet.id,
          { row: 2, column: 2 },
          { kind: "literal", value: 43 },
        ),
      ),
    ).toMatchObject({ changed: true, accepted: true });
    expect(rawValuesSpy).not.toHaveBeenCalled();
    expect(rawEntriesSpy).not.toHaveBeenCalled();
    expect(rawIteratorSpy).not.toHaveBeenCalled();
    expect(getCellValue(sheet, { row: 2, column: 2 })).toBe(43);

    const image = framedCellPicture();
    image.transform = { appearance: { reflection: true } };
    const picture = { row: 90, column: 18 };
    setCellContent(sheet, picture, { kind: "image", image });
    expect(
      controller.executeCommand(
        createSetCellContentCommand(
          sheet.id,
          { row: 2, column: 2 },
          { kind: "literal", value: 44 },
        ),
      ),
    ).toBe(false);
    setCellContent(sheet, picture, null);
    expect(
      controller.executeCommand(
        createSetCellContentCommand(
          sheet.id,
          { row: 2, column: 2 },
          { kind: "literal", value: 45 },
        ),
      ),
    ).toBe(true);
    expect(rawValuesSpy).not.toHaveBeenCalled();
    expect(rawEntriesSpy).not.toHaveBeenCalled();
    expect(rawIteratorSpy).not.toHaveBeenCalled();
  });

  test("supported group ingress, undo, and redo preserve snapshot48 ownership", () => {
    const { controller } = fixture();
    expect(
      controller.executeCommand(
        createSetSheetFloatingImagesCommand(controller.activeSheet.value.id, [pictureGroup()]),
      ),
    ).toBe(true);
    const grouped = serializeWorkbook(controller.session.workbook);
    expect(grouped.version).toBe(116);
    expect(controller.undo()).toBe(true);
    expect(controller.activeSheet.value.floatingImages).toEqual([]);
    expect(controller.redo()).toBe(true);
    expect(serializeWorkbook(controller.session.workbook)).toEqual(grouped);
  });

  test.each(["standalone", "owned-hidden-leaf"] as const)(
    "%s explicit reflection returns a visible rejection before history and draft changes",
    (kind) => {
      const f = fixture(),
        { controller } = f;
      const group = pictureGroup();
      group.hidden = true;
      const leaf = group.members[0]!;
      if (leaf.kind !== "grouped-picture-v1") throw new Error("Expected fixture leaf.");
      leaf.hidden = true;
      leaf.transform = { appearance: { reflection: true } };
      const image =
        kind === "standalone"
          ? { ...framedPicture(), transform: { appearance: { reflection: true } } }
          : group;
      const command = createSetFloatingImageCommand(controller.activeSheet.value.id, image);
      const before = serializeWorkbook(controller.session.workbook);
      const history = JSON.parse(JSON.stringify(controller.session.history));
      const revision = controller.workbookRevision.value,
        generation = controller.workbookGeneration.value;
      f.flushPendingEdit.mockClear();
      expect(controller.executeCommand(command)).toBe(false);
      expect(controller.executeReplaceableCommand(command)).toEqual({
        changed: false,
        accepted: false,
      });
      expect(controller.setFloatingImage(image)).toBe(false);
      expect(controller.workspaceStatusText.value).toBe(
        controller.t("picture.groupReflectionUnsupported"),
      );
      expect(serializeWorkbook(controller.session.workbook)).toEqual(before);
      expect(controller.session.history).toEqual(history);
      expect(controller.workbookRevision.value).toBe(revision);
      expect(controller.workbookGeneration.value).toBe(generation);
      expect(f.draft.value).toBe("uncommitted draft");
      expect(f.flushPendingEdit).not.toHaveBeenCalled();
      expect(f.clearClipboard).not.toHaveBeenCalled();
      expect(controller.hasPendingGridEdit()).toBe(true);
    },
  );

  test("unrelated malformed geometry remains an error and preserves the document", () => {
    const { controller } = fixture(),
      image = framedPicture();
    image.frame.angleDeg = Number.NaN;
    const before = serializeWorkbook(controller.session.workbook);
    const command = {
      type: "setFloatingImage" as const,
      sheetId: controller.activeSheet.value.id,
      image,
    };
    expect(() => controller.executeCommand(command)).toThrow(RangeError);
    expect(() => controller.executeReplaceableCommand(command)).toThrow(RangeError);
    expect(serializeWorkbook(controller.session.workbook)).toEqual(before);
    expect(controller.workspaceStatusText.value).toBe("");
  });
});
