import { mount } from "@vue/test-utils";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import ReviewToolbar from "../../../modules/review-tools/components/ReviewToolbar.vue";
import { createAppI18n, loadLocaleMessages } from "../../../shared/i18n";

function createToolbarActions() {
  return {
    spelling: vi.fn(),
    convertText: vi.fn(),
    encryptDocument: vi.fn(),
    editNote: vi.fn(),
    deleteNotes: vi.fn(),
    previousNote: vi.fn(),
    nextNote: vi.fn(),
    toggleNote: vi.fn(),
    showAllNotes: vi.fn(),
    hideAllNotes: vi.fn(),
    resetNoteBox: vi.fn(),
    toggleProtection: vi.fn(),
    toggleCellsLock: vi.fn(),
    editableRanges: vi.fn(),
    toggleWorkbookProtection: vi.fn(),
  };
}

beforeAll(async () => {
  await loadLocaleMessages("en-US");
});

let wrapper: ReturnType<typeof mount> | undefined;
afterEach(() => {
  wrapper?.unmount();
  document.body.replaceChildren();
});
function mountToolbar(readOnly = false) {
  const toolbar = mount(ReviewToolbar, {
    attachTo: document.body,
    props: {
      actions: createToolbarActions(),
      proofread: vi.fn(),
      busy: false,
      readOnly,
      hasNote: true,
      hasNotes: true,
      showActiveNote: true,
    },
    global: { plugins: [createAppI18n("en-US")] },
  });
  wrapper = toolbar;
  return toolbar;
}
async function choose(action: string) {
  const item = document.body.querySelector<HTMLElement>(`[data-review-action="${action}"]`)!;
  expect(item).not.toBeNull();
  item.click();
  await nextTick();
}
describe("review note menus", () => {
  test("allows current/all-note visibility on locked sheets while disabling reset", async () => {
    const toolbar = mountToolbar(true);
    expect(toolbar.get('[data-review-action="reset-note"]').attributes("aria-disabled")).toBe(
      "true",
    );
    await choose("note-visibility");
    expect(
      document.body.querySelector('[data-review-action="toggle-note"]')?.textContent,
    ).toContain("Hide Note");
    await choose("toggle-note");
    expect(toolbar.props("actions").toggleNote).toHaveBeenCalledExactlyOnceWith();
    await choose("note-visibility");
    await choose("show-all-notes");
    expect(toolbar.props("actions").showAllNotes).toHaveBeenCalledExactlyOnceWith();
    await choose("note-visibility");
    await choose("hide-all-notes");
    expect(toolbar.props("actions").hideAllNotes).toHaveBeenCalledExactlyOnceWith();
    await toolbar.setProps({ hasNote: false });
    await choose("note-visibility");
    expect(
      document.body
        .querySelector('[data-review-action="toggle-note"]')
        ?.getAttribute("aria-disabled"),
    ).toBe("true");
  });
  test("offers independent position and size resets and disables reset without a note", async () => {
    const toolbar = mountToolbar();
    for (const action of ["reset-note-position", "reset-note-size", "reset-note-box"]) {
      await choose("reset-note");
      await choose(action);
    }
    expect(vi.mocked(toolbar.props("actions").resetNoteBox).mock.calls).toEqual([
      ["position"],
      ["size"],
      ["all"],
    ]);
    await toolbar.setProps({ hasNote: false });
    expect(toolbar.get('[data-review-action="reset-note"]').attributes("aria-disabled")).toBe(
      "true",
    );
  });
});

test("conversion split buttons default to sheet and expose workbook conversion", async () => {
  const toolbar = mountToolbar();
  await toolbar.get('[role="button"][aria-label="Simplified to Traditional"]').trigger("click");
  expect(toolbar.props("actions").convertText).toHaveBeenCalledExactlyOnceWith(
    "to-traditional",
    "sheet",
  );
  await toolbar
    .get('[role="button"][aria-label="Traditional to Simplified · Conversion scope"]')
    .trigger("click");
  const items = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(items.map((item) => item.textContent?.trim())).toEqual(["Current sheet", "Workbook"]);
  items[1]!.click();
  await nextTick();
  expect(toolbar.props("actions").convertText).toHaveBeenLastCalledWith(
    "to-simplified",
    "workbook",
  );
  expect(document.body.querySelector('[role="menu"]')).toBeNull();
  await toolbar.get('[role="button"][aria-label="Traditional to Simplified"]').trigger("click");
  expect(toolbar.props("actions").convertText).toHaveBeenLastCalledWith("to-simplified", "sheet");
});
