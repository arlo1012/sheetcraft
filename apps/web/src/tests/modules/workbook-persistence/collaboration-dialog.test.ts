import { flushPromises, mount } from "@vue/test-utils";
import {
  createWorkbook,
  getActiveSheet,
  setCellThreadedComments,
  setCellValue,
} from "@sheetcraft/core/workbook";
import { afterEach, expect, test, vi } from "vitest";
import { Select } from "tdesign-vue-next/es/select";
import CollaborationDialog from "../../../modules/workbook-persistence/collaboration/CollaborationDialog.vue";
import CollaborationSheet from "../../../modules/workbook-persistence/collaboration/CollaborationSheet.vue";
import { createAppI18n } from "../../../shared/i18n";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

test("renders a localized opt-in and does not contact a service just by opening or closing the dialog", async () => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  const workbook = createWorkbook({ id: "private", sheetId: "sheet" });
  const wrapper = mount(CollaborationDialog, {
    props: { visible: true, workbook },
    attachTo: document.body,
    global: { plugins: [createAppI18n("zh-CN")] },
  });
  try {
    await flushPromises();
    expect(document.body.textContent).toContain("共享当前工作簿的副本");
    expect(document.body.querySelector("input[type='password']")).not.toBeNull();
    expect(document.body.querySelector<HTMLButtonElement>("button[type='submit']")?.disabled).toBe(
      true,
    );
    await wrapper.setProps({ visible: false });
    window.dispatchEvent(new Event("online"));
    await flushPromises();
    expect(request).not.toHaveBeenCalled();
  } finally {
    wrapper.unmount();
  }
});

test("edits real cells and replies to a root in the bounded collaboration worksheet", async () => {
  const workbook = createWorkbook({ id: "shared", sheetId: "sheet" });
  const sheet = getActiveSheet(workbook);
  setCellValue(sheet, { row: 0, column: 0 }, "original");
  setCellThreadedComments(sheet, { row: 0, column: 0 }, [
    { id: "root", personId: "bob", text: "Review", createdAt: "2026-01-01T00:00:00Z" },
  ]);
  const applyEdit = vi.fn(async () => true);
  const wrapper = mount(CollaborationSheet, {
    props: {
      workbook,
      actorId: "alice",
      operations: [],
      conflicts: [],
      presence: [],
      editable: true,
      saving: false,
      applyEdit,
    },
    global: { plugins: [createAppI18n("en-US")] },
  });
  try {
    expect(wrapper.get("td button[aria-pressed=true]").text()).toBe("original");
    expect(wrapper.text()).toContain("Review");
    const button = (text: string) =>
      wrapper.findAll("button").find((candidate) => candidate.text() === text)!;
    const valueInput = wrapper
      .findAll("input")
      .find((input) => input.element.value === "original")!;
    await valueInput.setValue("=A2");
    await button("Save cell").trigger("click");
    await flushPromises();
    expect(applyEdit).toHaveBeenCalledWith({
      kind: "write-reference",
      sheetId: "sheet",
      address: { row: 0, column: 0 },
      source: "=A2",
    });
    expect(wrapper.emitted("selection")?.[0]).toEqual([{ sheetId: "sheet", row: 0, column: 0 }]);
    wrapper.findAllComponents(Select).at(-1)!.vm.$emit("update:modelValue", "root");
    await wrapper.findAll("input").at(-1)!.setValue("Confirmed");
    await button("Reply").trigger("click");
    await flushPromises();
    expect(applyEdit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "threaded-comment-reply",
        parentId: "root",
        text: "Confirmed",
        displayName: "alice",
      }),
    );
    await wrapper.setProps({ editable: false });
    expect(button("Save cell")).toBeUndefined();
    expect(wrapper.text()).toContain("original");
  } finally {
    wrapper.unmount();
  }
});
