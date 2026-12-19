import { effectScope, nextTick, ref } from "vue";
import { expect, onTestFinished, test, vi } from "vitest";
import { useWorkspaceLayout, workspaceLayout } from "../../app/composables/useWorkspaceLayout";

function fixture() {
  const deferred = ref(false);
  const stable = ref(true);
  const notify = vi.fn();
  const preload = vi.fn(async () => {});
  const owner = effectScope();
  const ui = owner.run(() =>
    useWorkspaceLayout({
      defer: () => deferred.value,
      canSwitch: () => stable.value,
      preload,
      notify,
    }),
  )!;
  onTestFinished(() => owner.stop());
  return { deferred, stable, notify, preload, owner, ui };
}

test("a failed offline load keeps the previous mix and a crashed panel restores the defaults", async () => {
  const { ui, preload, notify } = fixture();
  const menu = { ...workspaceLayout(false), menu: true };
  expect(await ui.apply(menu)).toBe(true);
  expect(ui.current.value).toEqual(menu);
  preload.mockRejectedValueOnce(new Error("offline"));
  expect(await ui.apply(workspaceLayout(true))).toBe(false);
  expect(ui.current.value).toEqual(menu);
  expect(notify).toHaveBeenLastCalledWith("failed");
  ui.recover();
  expect(ui.current.value).toEqual(workspaceLayout(false));
  expect(notify).toHaveBeenLastCalledWith("restored");
  expect(ui.active.value).toBe(false);
});

test.each(["composition", "crop"])(
  "defers during %s and checks for untransferable drafts before switching",
  async () => {
    const { ui, stable, deferred, notify } = fixture();
    deferred.value = true;
    expect(await ui.apply(workspaceLayout(true))).toBe(true);
    expect(ui.active.value).toBe(false);
    expect(notify).toHaveBeenLastCalledWith("deferred");
    stable.value = false;
    deferred.value = false;
    await nextTick();
    expect(notify).toHaveBeenLastCalledWith("blocked");
    expect(ui.active.value).toBe(false);
    stable.value = true;
    deferred.value = true;
    await ui.apply(workspaceLayout(true));
    deferred.value = false;
    await nextTick();
    expect(ui.current.value).toEqual(workspaceLayout(true));
  },
);

test.each(["cancel", "newer", "dispose"])(
  "a late module load cannot replace the active surface after %s",
  async (reason) => {
    const { ui, preload, owner } = fixture();
    let finish!: () => void;
    preload.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const stale = ui.apply(workspaceLayout(true));
    expect(ui.busy.value).toBe(true);
    if (reason === "cancel") ui.cancel();
    if (reason === "newer") await ui.apply(workspaceLayout(false));
    if (reason === "dispose") owner.stop();
    finish();
    expect(await stale).toBe(false);
    expect(ui.busy.value).toBe(false);
    expect(ui.current.value).toEqual(workspaceLayout(false));
  },
);
