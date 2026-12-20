import { loadWorkspaceView } from "../workspace-view-loader";
import { computed, onScopeDispose, readonly, ref, shallowRef, watch } from "vue";

export type WorkspaceLayout = Readonly<{
  toolbar: boolean;
  menu: boolean;
  formula: boolean;
  watch: boolean;
  status: boolean;
  sheetTabs: boolean;
}>;

export function workspaceLayout(compact: boolean): WorkspaceLayout {
  return Object.freeze({
    toolbar: compact,
    menu: compact,
    formula: compact,
    watch: compact,
    status: compact,
    sheetTabs: compact,
  });
}

async function preload(layout: WorkspaceLayout) {
  await Promise.all([
    layout.toolbar &&
      loadWorkspaceView("compact-toolbar", () => import("../compact/CompactToolbar.vue")),
    layout.menu &&
      loadWorkspaceView("compact-menu", () => import("../compact/CompactFileCommands.vue")),
    layout.formula &&
      loadWorkspaceView("compact-formula", () => import("../compact/CompactFormulaControls.vue")),
    layout.watch &&
      loadWorkspaceView("compact-watch", () => import("../compact/CompactWatchWindow.vue")),
    layout.status &&
      loadWorkspaceView("compact-status", () => import("../compact/CompactStatusControls.vue")),
  ]);
}

export function useWorkspaceLayout(options: {
  defer: () => boolean;
  canSwitch: () => boolean;
  notify: (reason: "failed" | "deferred" | "blocked" | "restored") => void;
  preload?: (layout: WorkspaceLayout) => Promise<void>;
}) {
  const current = shallowRef(workspaceLayout(false));
  const active = computed(() => Object.values(current.value).some(Boolean));
  const busy = ref(false);
  let pending: WorkspaceLayout | undefined;
  let generation = 0;
  let disposed = false;

  function cancel() {
    generation++;
    pending = undefined;
    busy.value = false;
  }

  async function apply(layout: WorkspaceLayout) {
    if (disposed) return false;
    cancel();
    const requested = Object.freeze({ ...layout });
    const request = generation;
    busy.value = true;
    try {
      if (Object.values(requested).some(Boolean)) await (options.preload ?? preload)(requested);
      if (disposed || request !== generation) return false;
      if (options.defer()) {
        pending = requested;
        options.notify("deferred");
        return true;
      }
      if (!options.canSwitch()) {
        options.notify("blocked");
        return false;
      }
      current.value = requested;
      return true;
    } catch {
      if (request === generation) options.notify("failed");
      return false;
    } finally {
      if (request === generation) busy.value = false;
    }
  }

  watch(
    options.defer,
    (deferred) => {
      if (deferred || !pending) return;
      const layout = pending;
      pending = undefined;
      if (options.canSwitch()) current.value = layout;
      else options.notify("blocked");
    },
    { flush: "post" },
  );

  function recover() {
    if (disposed) return;
    cancel();
    if (!active.value) return;
    // Only optional controls are unmounted. The grid and cell editor stay in the host.
    current.value = workspaceLayout(false);
    options.notify("restored");
  }
  onScopeDispose(() => {
    disposed = true;
    cancel();
  });
  return { current: readonly(current), active, busy: readonly(busy), cancel, apply, recover };
}
