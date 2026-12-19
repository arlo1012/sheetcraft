import { mount, flushPromises } from "@vue/test-utils";
import { defineComponent, h, nextTick, ref } from "vue";
import { expect, test, vi } from "vitest";
import { createSheetGridViewState } from "@sheetcraft/sheet-engine/view-state";
import { useWorkspaceSession } from "../../app/composables/useWorkspaceSession";
import { createAppI18n } from "../../shared/i18n";
import { useWorkspaceRuntime } from "../../shared/runtime/workspace-runtime";

test("replacing a view keeps the session, edit history and scroll anchor, with one final save", async () => {
  const load = vi.fn(async () => undefined);
  const save = vi.fn(async () => ({ revision: 1, savedAt: 1 }));
  const alternate = ref(false);
  let session!: ReturnType<typeof useWorkspaceSession>;
  const views: unknown[] = [];
  const view = (tag: string) =>
    defineComponent({
      setup() {
        const runtime = useWorkspaceRuntime()!;
        views.push(runtime);
        return () => h(tag, runtime.getWorkbook().id);
      },
    });
  const original = view("main");
  const replacement = view("aside");
  const host = defineComponent({
    setup() {
      session = useWorkspaceSession({
        workbookStore: { load, save, replace: vi.fn() },
        isFileBusy: () => false,
        notify: vi.fn(),
      });
      return () => (alternate.value ? h(replacement) : h(original));
    },
  });
  const wrapper = mount(host, { global: { plugins: [createAppI18n()] } });
  await session.persistence.ready;
  const { controller: c, runtime, viewState, cellEditSession } = session;
  const cell = { row: 25, column: 3 };
  const state = createSheetGridViewState({
    selection: { active: cell, anchor: cell, focus: cell, mode: "cells" },
    scrollPosition: { x: 48, y: 420 },
  });
  c.updateActiveSheetViewState(state);
  expect(c.commitCell({ address: cell, input: "42" })).toBe(true);
  const workbook = runtime.getWorkbook();
  const editId = cellEditSession.id;
  const gridId = viewState.gridId;
  for (const active of [true, false]) {
    alternate.value = active;
    await nextTick();
    expect(wrapper.find(active ? "aside" : "main").text()).toBe(workbook.id);
    expect(views.at(-1)).toBe(runtime);
    expect(session.cellEditSession.id).toBe(editId);
    expect(session.viewState.gridId).toBe(gridId);
    expect(runtime.getWorkbook()).toBe(workbook);
    expect(c.activeSheetViewState.value).toEqual(state);
  }
  expect(load).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
  expect(runtime.undo()).toBe(true);
  expect(c.activeCellInput.value).toBe("");
  expect(runtime.redo()).toBe(true);
  expect(c.activeCellInput.value).toBe("42");
  wrapper.unmount();
  await flushPromises();
  expect(save).toHaveBeenCalledTimes(1);
});
