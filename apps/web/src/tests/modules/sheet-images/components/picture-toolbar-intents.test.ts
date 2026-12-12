import { pictureToolbarTestActions } from "./picture-toolbar-test-actions";
import { displayNumber, commitDisplay, captureDisplayCommit } from "./numeric-test-actions";
import MenuItem from "../../../../shared/menu/MenuItem.vue";
import RibbonButton from "../../../../shared/ribbon/RibbonButton.vue";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import { computed, defineComponent, h, ref, shallowRef } from "vue";
import NumericField from "../../../../shared/numeric-field/NumericField.vue";
import { Checkbox } from "tdesign-vue-next/es/checkbox";
import {
  createWorkbook,
  getActiveSheet,
  type FloatingImage,
  type LegacyFloatingImage,
} from "@sheetcraft/core/workbook";
import { createSheetGeometry } from "@sheetcraft/sheet-engine/geometry";
import { createRowVisibilityIndex } from "@sheetcraft/sheet-engine/visibility";
import { createSheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { createPictureViewMetrics } from "@sheetcraft/sheet-engine/picture-frame-layout";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import PictureToolbar from "../../../../modules/sheet-images/components/PictureToolbar.vue";
import PictureAppearanceTools from "../../../../modules/sheet-images/components/PictureAppearanceTools.vue";
import PictureArrangeTools from "../../../../modules/sheet-images/components/PictureArrangeTools.vue";
import PictureAssetTools from "../../../../modules/sheet-images/components/PictureAssetTools.vue";
import PictureRotationMenu from "../../../../modules/sheet-images/components/PictureRotationMenu.vue";
import PictureViewMenu from "../../../../modules/sheet-images/components/PictureViewMenu.vue";
import { createAppI18n } from "../../../../shared/i18n";
import { framedPicture } from "../framed-picture-fixture";
import { usePictureToolbarOwner } from "../../../../modules/sheet-images/usePictureToolbarOwner";
import {
  resizePictureTo,
  type PictureSizeEdit,
} from "../../../../modules/sheet-images/picture-tool-geometry";

async function arrangeEntry(wrapper: VueWrapper, label: string) {
  if (label === "Group" || label === "Align")
    return wrapper.get(`.picture-arrange [role="button"][aria-label="${label}"]`);
  const trigger = wrapper.get('.picture-arrange [role="button"][aria-label="Layer"]');
  if (trigger.attributes("aria-expanded") !== "true") await trigger.trigger("click");
  await flushPromises();
  const item = wrapper.findAllComponents(MenuItem).find((entry) => entry.text() === label);
  if (!item) throw new Error(`Missing compact layer menu entry: ${label}`);
  return item;
}

const mounted: VueWrapper[] = [];
afterEach(() => {
  mounted.splice(0).forEach((wrapper) => wrapper.unmount());
  document.body.replaceChildren();
});
function legacyPicture(): LegacyFloatingImage {
  return {
    id: "legacy",
    assetId: "asset",
    altText: "Synthetic",
    anchor: { row: 1, column: 1 },
    offsetX: 0,
    offsetY: 0,
    width: 120,
    height: 80,
  };
}
function fixture(image: FloatingImage = legacyPicture(), actions = pictureToolbarTestActions()) {
  let wrapper: VueWrapper;
  wrapper = mount(PictureToolbar, {
    attachTo: document.body,
    props: {
      image,
      actions,
      disabled: false,
      selectionCount: 1,
      previewOnDoubleClick: true,
      resizeHandler: (edit) => {
        wrapper.vm.$emit("resize", edit);
        return true;
      },
    },
    global: { plugins: [createAppI18n("en-US")] },
  });
  mounted.push(wrapper);
  return wrapper;
}
function dimension(wrapper: Pick<VueWrapper, "findAllComponents">, axis: "width" | "height") {
  return wrapper
    .findAllComponents(NumericField)
    .find((input) => input.props("contextAttributes")?.["data-picture-size"] === axis)!;
}

function ownedFixture(commitResize = false) {
  const workbook = createWorkbook({ idFactory: createSequentialIdFactory() });
  const sheet = getActiveSheet(workbook);
  sheet.floatingImages = [framedPicture(), legacyPicture()];
  const selectedIds = ref(["framed"]);
  const revision = ref(0);
  const image = computed(() => {
    void revision.value;
    return sheet.floatingImages.find((entry) => entry.id === selectedIds.value.at(-1));
  });
  const geometry = createSheetGeometry({ rowCount: 30, columnCount: 30 });
  const rows = createRowVisibilityIndex({ rowCount: 30, defaultRowHeight: 24 });
  const layout = createSheetViewportLayout({
    geometry,
    rows,
    freeze: { rows: 0, columns: 0 },
    bodyScrollPosition: { x: 0, y: 0 },
    viewportSize: { width: 800, height: 500 },
  });
  const context = shallowRef({
    layout,
    metrics: createPictureViewMetrics(sheet, geometry, rows),
  });
  const resize = vi.fn((source: FloatingImage, edit: PictureSizeEdit) => {
    if (commitResize) {
      const next = resizePictureTo(source, edit, context.value);
      if (!next) return false;
      sheet.floatingImages = sheet.floatingImages.map((entry) =>
        entry.id === source.id ? next : entry,
      );
      revision.value += 1;
    }
    return true;
  });
  const aspectRatio = vi.fn(() => true);
  const appearance = vi.fn(() => true);
  const actions = pictureToolbarTestActions();
  const Parent = defineComponent({
    setup() {
      const owner = usePictureToolbarOwner({
        getWorkbook: () => workbook,
        getSheet: () => sheet,
        getGeneration: () => 0,
        getImage: () => image.value,
        getSelectedIds: () => selectedIds.value,
        getFrameContext: () => context.value,
        isBusy: () => false,
        resize,
        aspectRatio,
        appearance,
      });
      return () =>
        h(PictureToolbar, {
          actions,
          image: image.value!,
          draftOwnerKey: owner.value?.draftKey,
          appearanceDraftKey: owner.value?.appearanceDraftKey,
          geometry: owner.value?.geometry,
          resizeHandler: owner.value?.resize,
          aspectRatioHandler: owner.value?.aspectRatio,
          appearanceHandler: owner.value?.appearance,
          disabled: false,
          selectionCount: selectedIds.value.length,
          previewOnDoubleClick: true,
        });
    },
  });
  const wrapper = mount(Parent, {
    attachTo: document.body,
    global: { plugins: [createAppI18n("en-US")] },
  });
  mounted.push(wrapper);
  return { wrapper, sheet, selectedIds, revision, image, context, resize, aspectRatio, appearance };
}

describe("picture ribbon numerical intents", () => {
  test("shows legacy derived dimensions and acknowledges pixel intents without mutating geometry", () => {
    const image = legacyPicture();
    const before = structuredClone(image);
    const wrapper = fixture(image);
    expect(displayNumber(dimension(wrapper, "width"))).toBe(90);
    expect(displayNumber(dimension(wrapper, "height"))).toBe(60);
    commitDisplay(dimension(wrapper, "width"), 150);
    commitDisplay(dimension(wrapper, "height"), 75);
    expect(wrapper.emitted("resize")).toEqual([
      [{ axis: "width", value: 200 }],
      [{ axis: "height", value: 100 }],
    ]);
    expect(wrapper.emitted("update")).toBeUndefined();
    expect(image).toEqual(before);
  });

  test("uses only derived frame dimensions and common aspect-lock state", async () => {
    const image = { ...framedPicture(), lockAspectRatio: false };
    const before = structuredClone(image);
    const actions = pictureToolbarTestActions();
    const wrapper = fixture(image, actions);
    await wrapper.setProps({ geometry: { width: 240, height: 100, angleDeg: 37 } });
    expect(displayNumber(dimension(wrapper, "width"))).toBe(180);
    expect(displayNumber(dimension(wrapper, "height"))).toBe(75);
    expect(dimension(wrapper, "width").props("disabled")).toBe(false);
    expect(wrapper.getComponent(Checkbox).props("modelValue")).toBe(false);
    commitDisplay(dimension(wrapper, "height"), 120);
    wrapper.getComponent(Checkbox).vm.$emit("update:modelValue", true);
    expect(wrapper.emitted("resize")).toEqual([[{ axis: "height", value: 160 }]]);
    expect(wrapper.emitted("aspectRatio")).toEqual([[true]]);
    expect(wrapper.emitted("update")).toBeUndefined();
    expect(image).toEqual(before);
    expect(image).not.toHaveProperty("width");
    expect(image).not.toHaveProperty("height");
  });

  test("unresolved or invalid frame geometry renders empty disabled size inputs", async () => {
    const wrapper = fixture(framedPicture());
    for (const axis of ["width", "height"] as const) {
      const input = dimension(wrapper, axis);
      expect(displayNumber(input)).toBeUndefined();
      expect(input.props("disabled")).toBe(true);
      expect((input.get("input").element as HTMLInputElement).value).toBe("");
      commitDisplay(input, 100);
    }
    await wrapper.setProps({ geometry: { width: Number.NaN, height: 80, angleDeg: 37 } });
    expect(displayNumber(dimension(wrapper, "width"))).toBeUndefined();
    expect(displayNumber(dimension(wrapper, "height"))).toBeUndefined();
    expect(wrapper.text()).not.toContain("NaN");
    expect(wrapper.emitted("resize")).toBeUndefined();
  });

  test("rejects nonnumeric and out-of-range edits and disabled or multiselection intents", async () => {
    const wrapper = fixture();
    for (const invalid of [undefined, "100", Number.NaN, Infinity, -1, 0, 0.74, 7500.01])
      commitDisplay(dimension(wrapper, "width"), invalid);
    for (const invalid of [undefined, "false", "true", 0, 1])
      wrapper.getComponent(Checkbox).vm.$emit("update:modelValue", invalid);
    expect(wrapper.emitted("resize")).toBeUndefined();
    await wrapper.setProps({ disabled: true });
    commitDisplay(dimension(wrapper, "width"), 100);
    wrapper.getComponent(Checkbox).vm.$emit("update:modelValue", false);
    await wrapper.setProps({ disabled: false, selectionCount: 2 });
    commitDisplay(dimension(wrapper, "height"), 100);
    wrapper.getComponent(Checkbox).vm.$emit("update:modelValue", false);
    expect(wrapper.emitted("resize")).toBeUndefined();
    expect(wrapper.emitted("aspectRatio")).toBeUndefined();
  });

  test("keeps valid size boundaries and the legacy default aspect lock", () => {
    const wrapper = fixture();
    expect(wrapper.getComponent(Checkbox).props("modelValue")).toBe(true);
    commitDisplay(dimension(wrapper, "width"), 0.75);
    commitDisplay(dimension(wrapper, "height"), 7500);
    wrapper.getComponent(Checkbox).vm.$emit("update:modelValue", false);
    expect(wrapper.emitted("resize")).toEqual([
      [{ axis: "width", value: 1 }],
      [{ axis: "height", value: 10000 }],
    ]);
    expect(wrapper.emitted("aspectRatio")).toEqual([[false]]);
  });

  test("shows owner-reported size errors without changing the display geometry", async () => {
    const wrapper = fixture(framedPicture());
    await wrapper.setProps({
      geometry: { width: 120, height: 80, angleDeg: 37 },
      error: "Size could not be applied",
    });
    expect(wrapper.get('[role="alert"]').text()).toBe("Size could not be applied");
    expect(displayNumber(dimension(wrapper, "width"))).toBe(90);
    expect(displayNumber(dimension(wrapper, "height"))).toBe(60);
    await wrapper.setProps({ error: undefined });
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  test("calls render-bound handlers without also emitting fallback intents", async () => {
    const wrapper = fixture();
    const resizeHandler = vi.fn(() => false);
    const aspectRatioHandler = vi.fn(() => false);
    const appearanceHandler = vi.fn(() => false);
    await wrapper.setProps({ resizeHandler, aspectRatioHandler, appearanceHandler });
    commitDisplay(dimension(wrapper, "width"), 150);
    wrapper.getComponent(Checkbox).vm.$emit("update:modelValue", false);
    wrapper.getComponent(PictureAppearanceTools).vm.$emit("change", { opacity: 0.5 });
    expect(resizeHandler).toHaveBeenCalledExactlyOnceWith({ axis: "width", value: 200 });
    expect(aspectRatioHandler).toHaveBeenCalledExactlyOnceWith(false);
    expect(appearanceHandler).toHaveBeenCalledExactlyOnceWith({ opacity: 0.5 });
    for (const event of ["resize", "aspectRatio", "appearance"])
      expect(wrapper.emitted(event)).toBeUndefined();
  });

  test("an embedding handler change rejects captured old callbacks even without a draft key", async () => {
    const wrapper = fixture();
    const first = vi.fn(() => true);
    const second = vi.fn(() => true);
    await wrapper.setProps({ resizeHandler: first });
    const oldCallback = captureDisplayCommit(dimension(wrapper, "width"));
    await wrapper.setProps({ resizeHandler: second });
    oldCallback(120);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    expect(wrapper.emitted("resize")).toBeUndefined();
    commitDisplay(dimension(wrapper, "width"), 150);
    expect(second).toHaveBeenCalledExactlyOnceWith({ axis: "width", value: 200 });
  });
});

describe("picture ribbon rendered owner identity", () => {
  test.each(["blur", "enter"] as const)(
    "typing multiple digits retains focus and commits once on %s",
    async (completion) => {
      const { wrapper, resize } = ownedFixture(true);
      const rendered = wrapper.getComponent(PictureToolbar);
      const width = dimension(rendered, "width");
      const input = width.get<HTMLInputElement>("input");
      input.element.focus();
      await input.setValue("2");
      expect(document.activeElement).toBe(input.element);
      expect(input.element.value).toBe("2");
      expect(resize).not.toHaveBeenCalled();
      await input.setValue("20");
      expect(document.activeElement).toBe(input.element);
      expect(input.element.value).toBe("20");
      expect(dimension(rendered, "width").vm.$.uid).toBe(width.vm.$.uid);
      expect(resize).not.toHaveBeenCalled();
      if (completion === "blur") input.element.blur();
      else await input.trigger("keydown", { key: "Enter" });
      await flushPromises();
      expect(resize).toHaveBeenCalledTimes(1);
      expect(resize.mock.calls[0]?.[1]).toEqual({ axis: "width", value: 80 / 3 });
      expect(dimension(rendered, "width").vm.$.uid).toBe(width.vm.$.uid);
      expect(displayNumber(dimension(rendered, "width"))).toBeCloseTo(20, 10);
      expect(input.element.value).toBe("20");
      if (completion === "enter") expect(document.activeElement).toBe(input.element);
    },
  );

  test("arrow and step-button commits preserve the current numeric control and focus", async () => {
    const { wrapper, resize } = ownedFixture(true);
    const rendered = wrapper.getComponent(PictureToolbar);
    const width = dimension(rendered, "width");
    const input = width.get<HTMLInputElement>("input");
    input.element.focus();
    await input.trigger("keydown", { key: "ArrowUp", code: "ArrowUp" });
    await input.trigger("keyup", { key: "ArrowUp", code: "ArrowUp" });
    await flushPromises();
    expect(resize).toHaveBeenCalledTimes(1);
    expect(resize.mock.calls[0]?.[1]).toEqual({ axis: "width", value: 364 / 3 });
    expect(dimension(rendered, "width").vm.$.uid).toBe(width.vm.$.uid);
    expect(document.activeElement).toBe(input.element);
    const increase = width.get<HTMLButtonElement>('button[aria-label="Width (pt) +"]');
    increase.element.focus();
    await increase.trigger("click");
    await flushPromises();
    expect(resize).toHaveBeenCalledTimes(2);
    expect(resize.mock.calls[1]?.[1]).toEqual({ axis: "width", value: 368 / 3 });
    expect(dimension(rendered, "width").vm.$.uid).toBe(width.vm.$.uid);
    expect(document.activeElement).toBe(increase.element);
  });

  test.each(["selection", "source", "context"] as const)(
    "an already-rendered toolbar rejects %s changes before Vue flushes new props",
    async (kind) => {
      const {
        wrapper,
        sheet,
        selectedIds,
        revision,
        image,
        context,
        resize,
        aspectRatio,
        appearance,
      } = ownedFixture();
      const rendered = wrapper.getComponent(PictureToolbar);
      const oldHandler = rendered.props("resizeHandler");
      const oldWidth = dimension(rendered, "width");
      const oldHeight = dimension(rendered, "height");
      const oldWidthCallback = captureDisplayCommit(oldWidth);
      const oldHeightCallback = captureDisplayCommit(oldHeight);
      const oldAppearance = rendered.getComponent(PictureAppearanceTools);
      const oldAppearanceCallback = oldAppearance.vm.$.vnode.props!.onChange as (patch: {
        opacity: number;
      }) => void;
      await oldWidth.get("input").setValue("90.");
      await oldHeight.get("input").setValue("60.");
      expect((oldWidth.get("input").element as HTMLInputElement).value).toBe("90.");
      expect((oldHeight.get("input").element as HTMLInputElement).value).toBe("60.");
      expect(resize).not.toHaveBeenCalled();
      await oldAppearance.get('[aria-label="Color adjustments"]').trigger("click");
      await flushPromises();
      if (kind === "selection") selectedIds.value = ["legacy"];
      if (kind === "source") {
        sheet.floatingImages[0] = { ...sheet.floatingImages[0]!, assetId: "replacement-asset" };
        revision.value += 1;
      }
      if (kind === "context") context.value = { ...context.value };
      expect(rendered.props("resizeHandler")).toBe(oldHandler);
      commitDisplay(dimension(rendered, "width"), 150);
      rendered.getComponent(Checkbox).vm.$emit("update:modelValue", false);
      rendered.getComponent(PictureAppearanceTools).vm.$emit("change", { opacity: 0.5 });
      expect(resize).not.toHaveBeenCalled();
      expect(aspectRatio).not.toHaveBeenCalled();
      expect(appearance).not.toHaveBeenCalled();
      for (const event of ["resize", "aspectRatio", "appearance"])
        expect(rendered.emitted(event)).toBeUndefined();

      await wrapper.vm.$nextTick();
      expect(rendered.props("resizeHandler")).not.toBe(oldHandler);
      expect(wrapper.getComponent(PictureToolbar).vm.$.uid).toBe(rendered.vm.$.uid);
      expect(rendered.getComponent(PictureAppearanceTools).vm.$.uid).not.toBe(
        oldAppearance.vm.$.uid,
      );
      expect(
        rendered
          .getComponent(PictureAppearanceTools)
          .get('[aria-label="Color adjustments"]')
          .attributes("aria-expanded"),
      ).toBe("false");
      expect(dimension(rendered, "width").vm.$.uid).not.toBe(oldWidth.vm.$.uid);
      expect(dimension(rendered, "height").vm.$.uid).not.toBe(oldHeight.vm.$.uid);
      expect((dimension(rendered, "width").get("input").element as HTMLInputElement).value).toBe(
        "90",
      );
      expect((dimension(rendered, "height").get("input").element as HTMLInputElement).value).toBe(
        "60",
      );
      commitDisplay(oldWidth, 180);
      commitDisplay(oldHeight, 120);
      oldWidthCallback(180);
      oldHeightCallback(120);
      oldAppearance.vm.$emit("change", { opacity: 0.25 });
      oldAppearanceCallback({ opacity: 0.25 });
      expect(resize).not.toHaveBeenCalled();
      expect(appearance).not.toHaveBeenCalled();
      commitDisplay(dimension(rendered, "width"), 150);
      rendered.getComponent(Checkbox).vm.$emit("update:modelValue", false);
      rendered.getComponent(PictureAppearanceTools).vm.$emit("change", { opacity: 0.5 });
      expect(resize).toHaveBeenCalledExactlyOnceWith(image.value, { axis: "width", value: 200 });
      expect(aspectRatio).toHaveBeenCalledExactlyOnceWith(image.value, false);
      expect(appearance).toHaveBeenCalledExactlyOnceWith({ opacity: 0.5 });
    },
  );

  test("own style commits keep appearance drafts open while new context discards them", async () => {
    const { wrapper, sheet, revision, appearance, context } = ownedFixture();
    const rendered = wrapper.getComponent(PictureToolbar);
    const oldAppearance = rendered.getComponent(PictureAppearanceTools);
    await oldAppearance.get('[aria-label="Color adjustments"]').trigger("click");
    await flushPromises();
    const brightness = oldAppearance.findAllComponents(NumericField)[0]!;
    commitDisplay(brightness, 125);
    expect(appearance).toHaveBeenCalledExactlyOnceWith({ brightness: 1.25 });
    sheet.floatingImages[0] = {
      ...sheet.floatingImages[0]!,
      transform: { appearance: { brightness: 1.25 } },
    };
    revision.value += 1;
    await wrapper.vm.$nextTick();
    expect(rendered.getComponent(PictureAppearanceTools).vm.$.uid).toBe(oldAppearance.vm.$.uid);
    expect(oldAppearance.get('[aria-label="Color adjustments"]').attributes("aria-expanded")).toBe(
      "true",
    );
    expect(oldAppearance.findAllComponents(NumericField)[0]!.vm.$.uid).toBe(brightness.vm.$.uid);
    commitDisplay(brightness, 150);
    expect(appearance).toHaveBeenNthCalledWith(2, { brightness: 1.5 });
    context.value = { ...context.value };
    await wrapper.vm.$nextTick();
    expect(rendered.getComponent(PictureAppearanceTools).vm.$.uid).not.toBe(oldAppearance.vm.$.uid);
    expect(
      rendered
        .getComponent(PictureAppearanceTools)
        .get('[aria-label="Color adjustments"]')
        .attributes("aria-expanded"),
    ).toBe("false");
    commitDisplay(brightness, 175);
    expect(appearance).toHaveBeenCalledTimes(2);
  });
});

describe("framed picture ribbon capability boundary", () => {
  test("disables unsupported frame consumers while keeping ready tools available", async () => {
    const image = { ...framedPicture(), groupId: "existing-group" };
    const actions = pictureToolbarTestActions();
    const wrapper = fixture(image, actions);
    await wrapper.setProps({ geometry: { width: 120, height: 80, angleDeg: 37 } });
    for (const action of ["replace", "crop", "restore", "annotate"]) {
      expect(wrapper.get(`[data-picture-tool="${action}"]`).attributes("aria-disabled")).toBe(
        "true",
      );
      await wrapper.get(`[data-picture-tool="${action}"]`).trigger("click");
    }
    expect(wrapper.getComponent(PictureAssetTools).props()).toMatchObject({
      disabled: false,
      busy: false,
      exportDisabled: false,
      printDisabled: true,
    });
    expect(wrapper.getComponent(PictureViewMenu).props()).toMatchObject({
      disabled: false,
      previewDisabled: true,
    });
    expect(wrapper.getComponent(PictureRotationMenu).props("disabled")).toBe(false);
    expect(wrapper.getComponent(PictureAppearanceTools).props("disabled")).toBe(false);
    expect(wrapper.getComponent(PictureArrangeTools).props()).toMatchObject({
      disabled: false,
      groupDisabled: false,
      alignmentDisabled: false,
      gridDisabled: false,
    });
    expect((await arrangeEntry(wrapper, "Group")).attributes("aria-disabled")).toBe("true");
    for (const label of ["Ungroup", "Align"])
      expect((await arrangeEntry(wrapper, label)).attributes("aria-disabled")).toBe("false");
    await wrapper.setProps({ selectionCount: 2 });
    await (await arrangeEntry(wrapper, "Group")).trigger("click");
    expect(actions.group).toHaveBeenCalledOnce();
    expect((await arrangeEntry(wrapper, "Bring to front")).attributes("aria-disabled")).toBe(
      "false",
    );
    expect((await arrangeEntry(wrapper, "Selection pane")).attributes("aria-disabled")).toBe(
      "false",
    );
    for (const event of ["replace", "convertToCell", "crop", "restore", "annotate"])
      expect(wrapper.emitted(event)).toBeUndefined();
    wrapper.getComponent(PictureRotationMenu).vm.$emit("rotate", 1);
    wrapper.getComponent(PictureRotationMenu).vm.$emit("flip", "horizontal");
    wrapper.getComponent(PictureAppearanceTools).vm.$emit("change", { opacity: 0.5 });
    await (await arrangeEntry(wrapper, "Bring to front")).trigger("click");
    expect(actions.rotate).toHaveBeenCalledWith(1);
    expect(actions.flip).toHaveBeenCalledWith("horizontal");
    expect(wrapper.emitted("appearance")).toEqual([[{ opacity: 0.5 }]]);
    expect(actions.layer).toHaveBeenCalledWith("front");
  });

  test("framed preview uses a captured real-source capability and rejects a later owner", async () => {
    const wrapper = fixture(framedPicture()),
      preview = vi.fn(() => true);
    await wrapper.setProps({ canPreview: true, previewHandler: preview, draftOwnerKey: 1 });
    const menu = wrapper.getComponent(PictureViewMenu);
    expect(menu.props("previewDisabled")).toBe(false);
    const old = menu.vm.$.vnode.props!.onPreview as () => void;
    menu.vm.$emit("preview");
    expect(preview).toHaveBeenCalledOnce();
    await wrapper.setProps({ draftOwnerKey: 2 });
    old();
    expect(preview).toHaveBeenCalledOnce();
    await wrapper.setProps({ canPreview: false });
    menu.vm.$emit("preview");
    expect(preview).toHaveBeenCalledOnce();
    expect(wrapper.emitted("preview")).toBeUndefined();
  });
  test("retains existing legacy tool availability", async () => {
    const wrapper = fixture({ ...legacyPicture(), groupId: "existing-group" });
    for (const action of ["replace", "convert-to-cell", "crop", "restore", "annotate"])
      expect(wrapper.get(`[data-picture-tool="${action}"]`).attributes("aria-disabled")).toBe(
        "false",
      );
    await wrapper.setProps({ selectionCount: 2 });
    expect((await arrangeEntry(wrapper, "Group")).attributes("aria-disabled")).toBe("false");
    expect((await arrangeEntry(wrapper, "Ungroup")).attributes("aria-disabled")).toBe("false");
    expect(wrapper.getComponent(PictureAssetTools).props()).toMatchObject({
      disabled: false,
      busy: false,
    });
  });
});

test("group creation permission is independent of existing ungroup and arrangement", async () => {
  const actions = pictureToolbarTestActions();
  const wrapper = fixture({ ...legacyPicture(), groupId: "existing-group" }, actions);
  await wrapper.setProps({ selectionCount: 2, groupCreateDisabled: true });
  expect((await arrangeEntry(wrapper, "Group")).attributes("aria-disabled")).toBe("true");
  for (const label of ["Ungroup", "Align", "Bring to front"])
    expect((await arrangeEntry(wrapper, label)).attributes("aria-disabled")).toBe("false");
  wrapper.getComponent(PictureArrangeTools).vm.$emit("group");
  expect(actions.group).not.toHaveBeenCalled();
  await (await arrangeEntry(wrapper, "Ungroup")).trigger("click");
  expect(actions.ungroup).toHaveBeenCalledOnce();
});

test("new framed conversion is available and old owner callbacks never retarget a replacement", async () => {
  const handler = vi.fn(() => true),
    wrapper = fixture(framedPicture());
  await wrapper.setProps({ convertHandler: handler, canConvert: true, draftOwnerKey: 1 });
  const button = wrapper.get('[data-picture-tool="convert-to-cell"]');
  const convertButton = wrapper
    .findAllComponents(RibbonButton)
    .find((component) => component.attributes("data-picture-tool") === "convert-to-cell")!;
  const old = convertButton.vm.$.vnode.props?.onActivate as () => void;
  expect(button.attributes("aria-disabled")).toBe("false");
  await button.trigger("click");
  expect(handler).toHaveBeenCalledOnce();
  await wrapper.setProps({ draftOwnerKey: 2, convertHandler: vi.fn(() => true) });
  old();
  expect(handler).toHaveBeenCalledOnce();
  await wrapper.setProps({ canConvert: false });
  await button.trigger("click");
  expect(handler).toHaveBeenCalledOnce();
  wrapper.unmount();
});

test("framed annotation requires a captured real-source capability and stale callbacks cannot retarget", async () => {
  const wrapper = fixture(framedPicture()),
    annotate = vi.fn(() => true);
  await wrapper.setProps({ canAnnotate: true, annotateHandler: annotate, draftOwnerKey: 1 });
  const annotation = wrapper
    .findAllComponents(RibbonButton)
    .find((button) => button.attributes("data-picture-tool") === "annotate")!;
  const old = annotation.vm.$.vnode.props!.onActivate as () => void;
  expect(annotation.attributes("aria-disabled")).toBe("false");
  await annotation.trigger("click");
  expect(annotate).toHaveBeenCalledOnce();
  expect(wrapper.emitted("annotate")).toBeUndefined();
  await wrapper.setProps({ draftOwnerKey: 2, annotateHandler: vi.fn(() => true) });
  old();
  expect(annotate).toHaveBeenCalledOnce();
  await wrapper.setProps({ canAnnotate: false });
  await annotation.trigger("click");
  expect(annotate).toHaveBeenCalledOnce();
});

test.each(["image", "owner", "draft", "selection"])(
  "reflection format routing rejects a stale %s",
  async (change) => {
    const image = framedPicture();
    const actions = pictureToolbarTestActions();
    const wrapper = fixture(image, actions);
    await wrapper.setProps({ draftOwnerKey: 1, appearanceDraftKey: 1 });
    const tools = wrapper.getComponent(PictureAppearanceTools);
    const old = tools.props("formatHandler");
    if (change === "image") await wrapper.setProps({ image: { ...image, assetId: "replacement" } });
    else if (change === "owner") await wrapper.setProps({ draftOwnerKey: 2 });
    else if (change === "draft") await wrapper.setProps({ appearanceDraftKey: 2 });
    else await wrapper.setProps({ selectionCount: 2 });
    old();
    expect(actions.openFormat).not.toHaveBeenCalled();
    if (change === "selection") await wrapper.setProps({ selectionCount: 1 });
    wrapper.getComponent(PictureAppearanceTools).props("formatHandler")();
    expect(actions.openFormat).toHaveBeenCalledOnce();
    expect(wrapper.emitted("appearance")).toBeUndefined();
    expect(image).toEqual(framedPicture());
  },
);

test.each(["image", "owner", "draft", "handler", "disabled"])(
  "typed effect callbacks reject stale %s and propagate rejection",
  async (change) => {
    const image = framedPicture(),
      wrapper = fixture(image),
      first = vi.fn(() => true),
      newer = vi.fn(() => true);
    await wrapper.setProps({ draftOwnerKey: 1, appearanceDraftKey: 1, effectHandler: first });
    const old = wrapper.getComponent(PictureAppearanceTools).props("effectHandler")!;
    const edit = { category: "reflection" as const, value: { kind: "none" as const } };
    if (change === "image") await wrapper.setProps({ image: { ...image, assetId: "replacement" } });
    else if (change === "owner") await wrapper.setProps({ draftOwnerKey: 2 });
    else if (change === "draft") await wrapper.setProps({ appearanceDraftKey: 2 });
    else if (change === "handler") await wrapper.setProps({ effectHandler: newer });
    else await wrapper.setProps({ disabled: true });
    expect(old(edit)).toBe(false);
    expect(first).not.toHaveBeenCalled();
    expect(newer).not.toHaveBeenCalled();
    await wrapper.setProps({ disabled: false, effectHandler: vi.fn(() => false) });
    expect(wrapper.getComponent(PictureAppearanceTools).props("effectHandler")!(edit)).toBe(false);
    expect(wrapper.emitted("appearance")).toBeUndefined();
  },
);
