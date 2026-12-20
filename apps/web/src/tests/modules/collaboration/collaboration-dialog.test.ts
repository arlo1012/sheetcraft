import { flushPromises, mount } from "@vue/test-utils";
import { createCollaborationOperation, replayCollaboration } from "@sheetcraft/core/collaboration";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import {
  createWorkbook,
  getActiveSheet,
  setCellThreadedComments,
  setCellContent,
  setCellValue,
} from "@sheetcraft/core/workbook";
import { afterEach, expect, test, vi } from "vitest";
import { Select } from "tdesign-vue-next/es/select";
import CollaborationDialog from "../../../modules/collaboration/CollaborationDialog.vue";
import CollaborationSheet from "../../../modules/collaboration/CollaborationSheet.vue";
import { identifyReplica } from "../../../modules/collaboration/localReplicas";
import { createIndexedDbCollaborationJournal } from "../../../modules/collaboration/collaborationJournal";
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

test("uses the shared grid, saves against the original journal and replies to a root", async () => {
  const workbook = createWorkbook({ id: "shared", sheetId: "sheet" });
  const sheet = getActiveSheet(workbook);
  setCellValue(sheet, { row: 0, column: 0 }, "original");
  setCellThreadedComments(sheet, { row: 0, column: 0 }, [
    { id: "root", personId: "bob", text: "Review", createdAt: "2026-01-01T00:00:00Z" },
  ]);
  const journal = {
    baseline: { id: "baseline", snapshot: serializeWorkbook(workbook) },
    operations: [],
    revision: 1,
  };
  const applyEdit = vi.fn(async () => true);
  const wrapper = mount(CollaborationSheet, {
    props: {
      workbook,
      actorId: "alice",
      journal,
      conflicts: [],
      presence: [],
      editable: true,
      saving: false,
      applyEdit,
    },
    global: { plugins: [createAppI18n("en-US")] },
  });
  try {
    expect(wrapper.get('[data-collaboration-cell="A1"]').text()).toBe("A1 original");
    expect(wrapper.get(".sheet-grid").attributes("role")).toBe("grid");
    expect(wrapper.text()).toContain("Review");
    const button = (text: string) =>
      wrapper.findAll("button").find((candidate) => candidate.text() === text)!;
    const valueInput = wrapper
      .findAll("input")
      .find((input) => input.element.value === "original")!;
    await valueInput.setValue("=A2");
    await button("Save cell").trigger("click");
    await flushPromises();
    expect(applyEdit).toHaveBeenCalledWith(
      {
        kind: "write-reference",
        sheetId: "sheet",
        address: { row: 0, column: 0 },
        source: "=A2",
      },
      journal,
    );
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
      journal,
    );
    await wrapper.findAll("input").at(-1)!.setValue("Unsent reply");
    await wrapper.setProps({ editable: false });
    expect(button("Save cell")).toBeUndefined();
    const pending = wrapper
      .findAll("input")
      .find((input) => input.element.value === "Unsent reply");
    expect(pending?.element.readOnly).toBe(true);
    expect(button("Reply").element.disabled).toBe(true);
    await button("Discard draft").trigger("click");
    expect(button("Reply")).toBeUndefined();
    expect(wrapper.text()).toContain("original");
  } finally {
    wrapper.unmount();
  }
});

test("shows where a conflict came from, separates its two actions and keeps resolved values in history", async () => {
  const workbook = createWorkbook({ id: "shared", sheetId: "sheet", sheetName: "Data" });
  const baseline = { id: "baseline", snapshot: serializeWorkbook(workbook) };
  const address = { row: 1, column: 0 };
  const author = { actorId: "alice", replicaId: "laptop" };
  const left = createCollaborationOperation(baseline, [], author, "left", {
    kind: "write-cell",
    sheetId: "sheet",
    address,
    value: "first value",
  });
  const right = createCollaborationOperation(
    baseline,
    [],
    { actorId: "bob", replicaId: "desktop" },
    "right",
    {
      kind: "write-cell",
      sheetId: "sheet",
      address,
      value: "second value",
    },
  );
  const projection = replayCollaboration(baseline, [left, right]);
  const applyEdit = vi.fn(async () => true);
  const wrapper = mount(CollaborationSheet, {
    props: {
      ...projection,
      actorId: "alice",
      journal: { baseline, operations: [left, right], revision: 1 },
      presence: [],
      editable: true,
      saving: false,
      applyEdit,
    },
    global: { plugins: [createAppI18n("en-US")] },
  });
  try {
    expect(wrapper.text()).toContain("Data · A2");
    const candidate = () =>
      wrapper
        .findAll(".collaboration-sheet__tools")
        .find((item) => item.text().includes("alice · laptop · first value"))!;
    const action = (label: string) =>
      candidate()
        .findAll("button")
        .find((item) => item.text() === label)!;
    await action("Use in original cell").trigger("click");
    expect(applyEdit).toHaveBeenLastCalledWith({
      kind: "restore-original",
      sourceOperationId: left.id,
    });
    await action("Copy into selected cell").trigger("click");
    expect(applyEdit).toHaveBeenLastCalledWith({
      kind: "restore-write",
      sheetId: "sheet",
      address: { row: 0, column: 0 },
      sourceOperationId: left.id,
    });
    applyEdit.mockClear();
    setCellContent(
      getActiveSheet(wrapper.props("workbook")),
      { row: 0, column: 0 },
      { kind: "literal", value: "rich", fontRuns: [{ start: 0, end: 1, bold: true }] },
    );
    await action("Copy into selected cell").trigger("click");
    expect(applyEdit).not.toHaveBeenCalled();
    expect(wrapper.get('[role="alert"]').text()).toContain("unlocked plain cell");
    const resolution = createCollaborationOperation(baseline, [left, right], author, "resolve", {
      kind: "restore-original",
      sourceOperationId: left.id,
    });
    const resolved = replayCollaboration(baseline, [left, right, resolution]);
    await wrapper.setProps({
      ...resolved,
      journal: { baseline, operations: [left, right, resolution], revision: 2 },
    });
    expect(wrapper.text()).not.toContain("Conflicting edits");
    expect(wrapper.text()).not.toContain("second value");
    await wrapper
      .findAll("button")
      .find((item) => item.text() === "Show resolved conflicts")!
      .trigger("click");
    expect(wrapper.text()).toContain("Resolved conflicts in this log");
    expect(wrapper.text()).toContain("bob · desktop · second value");
    await action("Use in original cell").trigger("click");
    expect(applyEdit).toHaveBeenLastCalledWith({
      kind: "restore-original",
      sourceOperationId: left.id,
    });
    const removal = createCollaborationOperation(baseline, [], author, "remove", {
      kind: "delete-rows",
      sheetId: "sheet",
      index: 1,
      count: 1,
    });
    const deleted = replayCollaboration(baseline, [removal, right]);
    await wrapper.setProps({
      ...deleted,
      journal: { baseline, operations: [removal, right], revision: 3 },
    });
    expect(wrapper.text()).toContain("Data · Deleted row near A2");
    expect(wrapper.text()).toContain("Copy into selected cell");
    expect(wrapper.text()).not.toContain("Use in original cell");
  } finally {
    wrapper.unmount();
  }
});

test("archives require explicit loading and formula text is never executed as an edit", async () => {
  const workbook = createWorkbook({ id: "shared", sheetId: "sheet", sheetName: "New sheet" });
  const applyEdit = vi.fn(async () => true);
  const copyArchiveValue = vi.fn(async () => true);
  const clipboard = vi.fn(async () => {});
  const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: clipboard },
  });
  const wrapper = mount(CollaborationSheet, {
    props: {
      workbook,
      actorId: "alice",
      journal: {
        baseline: { id: "baseline", snapshot: serializeWorkbook(workbook) },
        operations: [],
        revision: 1,
      },
      conflicts: [],
      presence: [],
      editable: true,
      saving: false,
      applyEdit,
      archive: { status: "hidden" },
      canCopyArchive: true,
      copyArchiveValue,
    },
    global: { plugins: [createAppI18n("en-US")] },
  });
  const button = (label: string) =>
    wrapper.findAll("button").find((item) => item.text() === label)!;
  try {
    expect(wrapper.text()).not.toContain("The service has no archived conflicts");
    await button("Load archived conflicts").trigger("click");
    expect(wrapper.emitted("openArchive")).toHaveLength(1);
    await wrapper.setProps({ archive: { status: "unsupported" } });
    expect(wrapper.text()).toContain("This service does not support conflict archiving yet.");
    await wrapper.setProps({
      archive: {
        status: "available",
        result: {
          documentId: "shared",
          actorId: "alice",
          tenantId: "team",
          baselineId: "current",
          records: [
            {
              id: "archived",
              baselineId: "old",
              checkpointCursor: 5,
              archivedRevision: 7,
              sheetName: "Source sheet",
              sheetId: "sheet",
              address: { row: 1, column: 3 },
              sourceDeleted: false,
              candidates: [
                {
                  id: "old-number",
                  actorId: "bob",
                  replicaId: "desktop",
                  value: { kind: "literal", value: 17 },
                },
                {
                  id: "old-formula",
                  actorId: "alice",
                  replicaId: "laptop",
                  value: { kind: "formula", source: "=$B$4" },
                },
              ],
            },
          ],
        },
      },
    });
    expect(wrapper.text()).toContain("Source sheet · D2 · Checkpoint revision 7");
    await button("Copy formula text").trigger("click");
    expect(clipboard).toHaveBeenCalledWith("=$B$4");
    expect(applyEdit).not.toHaveBeenCalled();
    await button("Copy into selected cell").trigger("click");
    expect(copyArchiveValue).toHaveBeenCalledExactlyOnceWith(
      {
        id: "old-number",
        actorId: "bob",
        replicaId: "desktop",
        value: { kind: "literal", value: 17 },
      },
      "sheet",
      { row: 0, column: 0 },
    );
    expect(applyEdit).not.toHaveBeenCalled();
    setCellContent(
      getActiveSheet(wrapper.props("workbook")),
      { row: 0, column: 0 },
      { kind: "literal", value: "rich", fontRuns: [{ start: 0, end: 1, bold: true }] },
    );
    await button("Copy into selected cell").trigger("click");
    expect(copyArchiveValue).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[role="alert"]').text()).toContain("unlocked plain cell");
    await wrapper.setProps({ canCopyArchive: false });
    expect(button("Copy into selected cell")).toBeUndefined();
    expect(button("Copy formula text")).toBeDefined();
    await button("Close archived conflicts").trigger("click");
    expect(wrapper.emitted("closeArchive")).toHaveLength(1);
  } finally {
    wrapper.unmount();
    if (previous) Object.defineProperty(navigator, "clipboard", previous);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});
