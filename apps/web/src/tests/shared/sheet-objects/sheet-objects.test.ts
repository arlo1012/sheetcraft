import { mount } from "@vue/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import FloatingObjectHandles from "../../../shared/sheet-objects/FloatingObjectHandles.vue";
import {
  directionalResizeCursor,
  nudgeRotationFromKey,
} from "../../../shared/sheet-objects/handle-geometry";
import { computeSmartGuides } from "../../../shared/sheet-objects/smart-guides";
import SheetObjectSelectionPane from "../../../shared/sheet-objects/SheetObjectSelectionPane.vue";
import type {
  SheetObjectSelectionLabels,
  SheetObjectSelectionRow,
} from "../../../shared/sheet-objects/selection-pane-model";

const mounted: Array<{ unmount(): void }> = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
});

const labels: SheetObjectSelectionLabels = {
  selectionPane: "Selection Pane",
  close: "Close",
  order: "Order",
  bringForward: "Bring Forward",
  sendBackward: "Send Backward",
  bringFront: "Bring to Front",
  sendBack: "Send to Back",
  showAll: "Show All",
  hideAll: "Hide All",
  selectionHint: "",
  empty: "Empty",
  select: "Select",
  name: "Name",
  hide: "Hide",
  show: "Show",
  inheritedHidden: "Inherited hidden",
  rejected: "Rejected",
  selectRejected: "Select rejected",
  renameRejected: "Rename rejected",
  nameRequired: "Name required",
  visibilityRejected: "Visibility rejected",
  expandGroup: "Expand group",
  collapseGroup: "Collapse group",
  kinds: {
    shape: "Shape",
    textBox: "Text Box",
    equation: "Equation",
    shapeGroup: "Group",
    picture: "Picture",
    pictureGroup: "Picture Group",
    chart: "Chart",
    slicer: "Slicer",
    control: "Control",
    camera: "Camera",
    attachment: "Attachment",
  },
};

describe("shared sheet-objects primitives", () => {
  test("computeSmartGuides snaps to sibling edges/centers and gridlines unless disabled", () => {
    const moving = { x: 103, y: 52, width: 80, height: 40 };
    const siblings = [{ id: "sib-1", rect: { x: 100, y: 120, width: 80, height: 40 } }];
    const result = computeSmartGuides(moving, siblings, { gridY: [50], threshold: 5 });
    expect(result.dx).toBe(-3);
    expect(result.dy).toBe(-2);
    expect(result.guides.some((g) => g.orientation === "vertical" && g.kind === "object")).toBe(
      true,
    );
    expect(result.guides.some((g) => g.orientation === "horizontal" && g.kind === "grid")).toBe(
      true,
    );
    expect(computeSmartGuides(moving, siblings, { disabled: true })).toEqual({
      dx: 0,
      dy: 0,
      guides: [],
    });
  });

  test("directionalResizeCursor rotates sectors with object angle and nudgeRotationFromKey supports Shift 15deg", () => {
    expect(directionalResizeCursor("e", 0)).toBe("ew-resize");
    expect(directionalResizeCursor("e", 90)).toBe("ns-resize");
    expect(directionalResizeCursor("e", 45)).toBe("nwse-resize");
    expect(
      nudgeRotationFromKey(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: false })),
    ).toBe(1);
    expect(
      nudgeRotationFromKey(new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true })),
    ).toBe(-15);
  });

  test("FloatingObjectHandles renders focusable rotate handle and keyboard nudges", async () => {
    const wrapper = mount(FloatingObjectHandles, {
      props: {
        attrKind: "image",
        angleDeg: 90,
        resizeHandles: [{ direction: "n", left: 50, top: 0, ariaLabel: "Resize top" }],
        rotateHandle: { left: 50, top: -24, ariaLabel: "Rotate" },
      },
    });
    mounted.push(wrapper);
    expect(wrapper.get('[data-image-resize="n"]').attributes("style")).toContain("ew-resize");
    const rotateBtn = wrapper.get("[data-image-rotate]");
    expect(rotateBtn.attributes("tabindex")).toBe("0");
    await rotateBtn.trigger("keydown", { key: "ArrowRight", shiftKey: true });
    expect(wrapper.emitted("rotateKey")?.[0]?.[0]).toBe(15);
  });

  test("SheetObjectSelectionPane renders multi-kind rows and collapses expandable groups", async () => {
    const rows: SheetObjectSelectionRow[] = [
      {
        path: ["grp-1"],
        name: "Group 1",
        kind: "shapeGroup",
        depth: 0,
        selected: false,
        canEdit: true,
      },
      {
        path: ["grp-1", "child-1"],
        name: "Child Shape",
        kind: "shape",
        depth: 1,
        selected: false,
        canEdit: true,
      },
      {
        path: ["chart-1"],
        name: "Sales Chart",
        kind: "chart",
        depth: 0,
        selected: true,
        canEdit: true,
      },
      {
        path: ["slicer-1"],
        name: "Region Slicer",
        kind: "slicer",
        depth: 0,
        selected: false,
        canEdit: true,
      },
    ];
    const orderHandler = vi.fn(() => true);
    const wrapper = mount(SheetObjectSelectionPane, {
      props: {
        rows,
        ownerKey: "owner-1",
        disabled: false,
        labels,
        selectHandler: () => true,
        renameHandler: () => true,
        orderHandler,
        closeHandler: () => true,
        shapeDomHooks: true,
      },
    });
    mounted.push(wrapper);
    expect(wrapper.findAll("[data-shape-pane-path]")).toHaveLength(4);
    await wrapper.get('[aria-label="Collapse group"]').trigger("click");
    expect(wrapper.findAll("[data-shape-pane-path]")).toHaveLength(3);
    await wrapper.get('[data-shape-pane-order="bring-forward"]').trigger("click");
    expect(orderHandler).toHaveBeenCalledWith("bring-forward");
  });
});
