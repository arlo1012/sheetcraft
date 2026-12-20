import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import WorkspaceSelectionPlugins from "../../../app/hosts/WorkspaceSelectionPlugins.vue";
import { openSelectionPluginLibrary } from "../../../app/selection-plugin-library";
import {
  selectionStatisticsExample,
  selectionTruncateExample,
} from "../../../modules/plugin-sandbox";
import { createAppI18n } from "../../../shared/i18n";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

test.each(["complete", "stop", "close"])(
  "a queued uninstall cannot be silently replaced (%s)",
  async (action) => {
    const library = openSelectionPluginLibrary();
    await library.install(selectionStatisticsExample);
    await library.install(selectionStatisticsExample.replace("1.0.0", "2.0.0"));
    await library.install(selectionTruncateExample);

    const ui = mount(WorkspaceSelectionPlugins, {
      props: { openSelection: vi.fn() },
      global: { plugins: [createAppI18n("en-US")] },
    });
    if (action !== "close") onTestFinished(() => ui.unmount());
    let unlock!: () => void;
    const waiting = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    const request = vi.fn(async (_key: string, _options: LockOptions, commit: () => void) => {
      await waiting;
      commit();
    });
    vi.stubGlobal("navigator", { locks: { request } });

    const buttons = ui.findAll("[data-plugin-remove]");
    expect(buttons).toHaveLength(2);
    await buttons[0]!.trigger("click");
    expect(request).toHaveBeenCalledOnce();
    for (const button of ui.findAll("button:not([data-plugin-stop])")) {
      expect((button.element as HTMLButtonElement).disabled).toBe(true);
    }
    expect(ui.find("[data-plugin-stop]").exists()).toBe(true);
    await buttons[1]!.trigger("click");
    expect(request).toHaveBeenCalledOnce();

    if (action === "stop") await ui.get("[data-plugin-stop]").trigger("click");
    if (action === "close") ui.unmount();
    unlock();
    await flushPromises();

    const remaining = openSelectionPluginLibrary().installed.value.map(
      (item) => item.current.manifest.id,
    );
    expect(remaining).toEqual(
      action === "complete"
        ? ["selection-statistics"]
        : ["selection-truncate", "selection-statistics"],
    );
    if (action === "close") return;
    expect(ui.find("[data-plugin-stop]").exists()).toBe(false);
    expect((ui.get("[data-plugin-pick]").element as HTMLButtonElement).disabled).toBe(false);
    expect(ui.find("[data-plugin-status]").exists()).toBe(action === "complete");
  },
);
