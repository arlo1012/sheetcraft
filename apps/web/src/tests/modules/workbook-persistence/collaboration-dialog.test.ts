import { flushPromises, mount } from "@vue/test-utils";
import { createCollaborationOperation } from "@sheetcraft/core/collaboration";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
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
import { identifyReplica } from "../../../modules/workbook-persistence/collaboration/localReplicas";
import { createIndexedDbCollaborationJournal } from "../../../modules/workbook-persistence/collaborationJournal";
import { createAppI18n } from "../../../shared/i18n";
import { createJournalDatabase } from "./collaboration-journal-fixture";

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

test("requires an explicit saved identity to recover a local draft after a rejected token", async () => {
  const baseUrl = "http://127.0.0.1:7358";
  const documentId = "saved-book";
  const identity = { tenantId: "test-team", actorId: "test-alice" };
  const privateWorkbook = createWorkbook({ id: "private", sheetId: "sheet" });
  const workbook = createWorkbook({ id: documentId, sheetId: "sheet" });
  const baseline = { id: "known-baseline", snapshot: serializeWorkbook(workbook) };
  const device = identifyReplica(baseUrl, identity.tenantId, identity.actorId);
  const storage = createJournalDatabase();
  vi.stubGlobal("indexedDB", storage.factory);
  const journal = createIndexedDbCollaborationJournal(storage.factory);
  const edit = createCollaborationOperation(
    baseline,
    [],
    { actorId: identity.actorId, replicaId: device },
    "draft",
    {
      kind: "write-cell",
      sheetId: "sheet",
      address: { row: 0, column: 0 },
      value: "saved offline value",
    },
  );
  await journal.save({ documentId, replicaId: device }, { baseline, operations: [edit] });
  const request = vi.fn(async () => new Response('{"code":"unauthenticated"}', { status: 401 }));
  vi.stubGlobal("fetch", request);
  const wrapper = mount(CollaborationDialog, {
    props: { visible: true, workbook: privateWorkbook },
    attachTo: document.body,
    global: { plugins: [createAppI18n("en-US")] },
  });
  const button = (text: string) =>
    Array.from(document.body.querySelectorAll("button")).find(
      (item) => item.textContent?.replace(/\s+/g, " ").trim() === text,
    );
  function fill(index: number, value: string) {
    const field = document.body.querySelectorAll<HTMLInputElement>(
      ".collaboration-dialog__form input",
    )[index]!;
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  try {
    await flushPromises();
    fill(0, baseUrl);
    fill(1, "expired");
    fill(2, documentId);
    await flushPromises();
    document.body
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(request).toHaveBeenCalledOnce();
    expect(document.body.textContent).not.toContain("saved offline value");
    button("Find local copies")!.click();
    await flushPromises();
    expect(document.body.textContent).toContain("Anyone using this browser profile");
    expect(document.body.textContent).not.toContain("saved offline value");
    button("Tenant test-team · Identity test-alice")!.click();
    await flushPromises();
    expect(document.body.textContent).toContain("saved offline value");
    expect(document.body.textContent).toContain("Local recovery only");
    expect(button("Download saved workbook JSON")).toBeDefined();
    expect(button("Download original collaboration journal")).toBeDefined();
    expect(button("Save cell")).toBeUndefined();
    expect(button("Sync now")).toBeUndefined();
    window.dispatchEvent(new Event("online"));
    await flushPromises();
    expect(request).toHaveBeenCalledOnce();
  } finally {
    wrapper.unmount();
    localStorage.removeItem(
      `sheetcraft.collaboration.replica:${JSON.stringify([baseUrl, identity.tenantId, identity.actorId])}`,
    );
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
