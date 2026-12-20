import { mount } from "@vue/test-utils";
import { effectScope, nextTick, ref } from "vue";
import { expect, onTestFinished, test, vi } from "vitest";
import { useWorkspaceLayout } from "../../../app/composables/useWorkspaceLayout";
import WorkspaceExtensionDialog from "../../../app/hosts/WorkspaceExtensionDialog.vue";
import { OFFICE_PALETTE_STORAGE_KEY } from "../../../modules/office-palette/palette-storage";
import { useOfficePaletteExtension } from "../../../modules/office-palette/useOfficePaletteExtension";
import { useProofreadingExtension } from "../../../modules/text-proofreading/useProofreadingExtension";
import { createAppI18n } from "../../../shared/i18n";

test("a damaged palette exposes removal while leaving the proofreading card available", async () => {
  localStorage.setItem(OFFICE_PALETTE_STORAGE_KEY, '{"storageVersion":1}');
  const scope = effectScope();
  const wrapper = mount(WorkspaceExtensionDialog, {
    attachTo: document.body,
    props: {
      layout: scope.run(() =>
        useWorkspaceLayout({ defer: () => false, canSwitch: () => true, notify: vi.fn() }),
      )!,
      palette: scope.run(() => useOfficePaletteExtension())!,
      proof: scope.run(useProofreadingExtension)!,
      review: { enabled: ref(false), setEnabled: vi.fn() },
      openPluginSelection: () => {
        throw new Error("selection unavailable");
      },
    },
    global: { plugins: [createAppI18n("en-US")] },
  });
  onTestFinished(() => {
    wrapper.unmount();
    scope.stop();
    localStorage.removeItem(OFFICE_PALETTE_STORAGE_KEY);
  });

  await nextTick();
  const palette = document.querySelector('[data-extension-pack="office-palette"]')!;
  const proof = document.querySelector('[data-extension-pack="proofreading"]')!;
  const check = "[data-release-check]";
  const remove = "[data-release-remove]";
  expect(palette.querySelector('[role="alert"]')?.textContent).toContain(
    "Uninstall the local package",
  );
  expect(palette.querySelector<HTMLButtonElement>(check)?.disabled).toBe(true);
  expect(proof.querySelector<HTMLButtonElement>(check)?.disabled).toBe(false);

  palette.querySelector<HTMLButtonElement>(remove)!.click();
  await nextTick();
  expect(palette.querySelector<HTMLButtonElement>(check)?.disabled).toBe(false);
  expect(palette.querySelector(remove)).toBeNull();
  expect(localStorage.getItem(OFFICE_PALETTE_STORAGE_KEY)).toBeNull();
});
