import { createApp, effectScope, nextTick } from "vue";
import { createSetCellContentCommand } from "@sheetcraft/core/commands";
import { createWorkspaceExtensions } from "@observer-app/app/workspace-extensions";
import { useWorkspaceSession } from "@observer-app/app/composables/useWorkspaceSession";
import { createMemoryImageAssetStore } from "@observer-app/shared/image-assets/imageAssetStore";
import { createAppI18n } from "@observer-app/shared/i18n";
import { enUS } from "@observer-app/app/i18n/messages/en-US";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

function verify(condition, reason) {
  if (!condition) throw new Error(reason);
}

async function until(predicate, reason) {
  const deadline = performance.now() + 3000;
  while (!predicate()) {
    if (performance.now() > deadline) throw new Error(reason);
    await delay(5);
  }
}

async function openWorkspace(snapshot) {
  const host = document.createElement("section");
  document.body.append(host);
  let workspace;
  let saved = 1;
  const app = createApp({
    setup() {
      workspace = useWorkspaceSession({
        isFileBusy: () => false,
        notify: () => {},
        imageAssetStore: createMemoryImageAssetStore(),
        workbookStore: {
          load: async () => ({ snapshot, revision: saved, savedAt: 1 }),
          save: async () => ({ revision: ++saved, savedAt: Date.now() }),
          replace: async () => ({ revision: ++saved, savedAt: Date.now() }),
        },
      });
      return () => null;
    },
  });
  app.use(createAppI18n("en-US", { "en-US": enUS }));
  app.mount(host);
  await workspace.persistence.ready;
  verify(!workspace.persistence.error.value, "Synthetic workbook failed to open.");
  return {
    ...workspace,
    stop() {
      app.unmount();
      host.remove();
    },
  };
}

function subscribeWorkspace(workspace) {
  const scope = effectScope();
  const extensions = scope.run(() =>
    createWorkspaceExtensions(workspace.runtime, {
      hasStableSelection: () => true,
      apply: workspace.controller.applyExtensionEdit,
    }),
  );
  return { extensions, stop: () => scope.stop() };
}

function editCell(runtime, row, value) {
  const sheet = runtime.getActiveSheet();
  verify(
    runtime.executeCommand(
      createSetCellContentCommand(sheet.id, { row, column: 0 }, { kind: "literal", value }),
    ),
    "Production command rejected edited cell.",
  );
}

function observe(extensions, type, gate) {
  const starts = [];
  let running = 0;
  let maximum = 0;
  let rejections = 0;
  const stop = extensions.watchChanges(async (change) => {
    starts.push(change.revision);
    verify(
      Object.isFrozen(change) && Object.keys(change).sort().join(",") === "generation,revision",
      "Observer received more than the public summary.",
    );
    maximum = Math.max(maximum, ++running);
    try {
      if (type === "async") {
        if (starts.length === 1) await gate;
        await delay(25);
      } else {
        const deadline = performance.now() + 22;
        while (performance.now() < deadline) {
          /* Model a synchronous CPU-bound callback. */
        }
      }
      rejections++;
      throw new Error("Synthetic observer failure");
    } finally {
      running--;
    }
  });
  return {
    starts,
    running: () => running,
    maximum: () => maximum,
    rejections: () => rejections,
    stop,
  };
}

export async function measureObservers(snapshot, count, type, batches, batchSize) {
  const workspace = await openWorkspace(snapshot);
  const scope = subscribeWorkspace(workspace);
  const { runtime } = workspace;
  const transactions = [];
  const off = runtime.events.on("command:executed", ({ revision, source }) =>
    transactions.push({ revision, source }),
  );
  const gate = Promise.withResolvers();
  const observers = Array.from({ length: count }, () =>
    observe(scope.extensions, type, gate.promise),
  );
  const initial = runtime.workbookRevision.value;
  const commands = [];
  const frameLatencies = [];
  try {
    // Same real single-cell command for all configurations, spread across browser frames.
    for (let batch = 0; batch < batches; batch += 1) {
      await frame();
      const frameStart = performance.now();
      for (let offset = 0; offset < batchSize; offset += 1) {
        const index = batch * batchSize + offset;
        const start = performance.now();
        editCell(runtime, 10 + index, 1700 + index);
        commands.push(performance.now() - start);
      }
      await frame();
      await frame();
      frameLatencies.push(performance.now() - frameStart);
    }
    const final = runtime.workbookRevision.value;
    verify(final - initial === commands.length, "Workbook revision did not advance once per edit.");
    verify(
      transactions.length === commands.length &&
        transactions.every(
          ({ source, revision }, index) => source === "execute" && revision === initial + index + 1,
        ),
      "A committed edit was omitted or reordered.",
    );
    if (type === "async") {
      verify(
        observers.every(({ starts }) => starts.length === 1),
        "A suspended observer had overlapping deliveries.",
      );
      gate.resolve();
    }
    await until(
      () => observers.every(({ starts, running }) => starts.at(-1) === final && running() === 0),
      "Latest revision never reached one or more subscribers.",
    );
    if (type === "async") {
      verify(
        observers.every(
          ({ starts, maximum, rejections }) =>
            starts.length === 2 &&
            starts[0] === initial + batchSize &&
            maximum() === 1 &&
            rejections() === 2,
        ),
        "A slow rejecting subscriber did not retain only the final pending revision.",
      );
    }
    const endIndex = commands.length - 1;
    const row = 10 + endIndex;
    const actual = runtime.getEvaluator().getComputedValue({ row, column: 7 });
    const expected = (1700 + endIndex) * (10 + ((row * 17) % 97)) - (row % 5);
    verify(
      actual === expected,
      "The production formula evaluator did not observe the edited value.",
    );
    const delivery = observers.map(({ starts, maximum, rejections }) => ({
      callbacks: starts.length,
      first: starts[0],
      last: starts.at(-1),
      maxInFlight: maximum(),
      rejections: rejections(),
    }));
    return {
      count,
      type,
      edits: transactions.length,
      initialRevision: initial,
      finalRevision: final,
      computedLast: actual,
      commands,
      frameLatencies,
      delivery,
    };
  } finally {
    gate.resolve();
    off();
    scope.stop();
    workspace.stop();
  }
}

async function checkCallbackCollection(extensions, dedicated, stopDedicated) {
  if (typeof globalThis.gc !== "function" || typeof WeakRef !== "function") return "unavailable";
  function createHandle(api) {
    const payload = { marker: Symbol() };
    return { retainedStop: api.watchChanges(() => payload), weak: new WeakRef(payload) };
  }
  // Retain the public handles while allowing only the callback payloads to collect.
  const explicit = createHandle(extensions);
  const disposed = createHandle(dedicated);
  explicit.retainedStop();
  stopDedicated();
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await delay(0);
    globalThis.gc();
    await delay(0);
    if (explicit.weak.deref() === undefined && disposed.weak.deref() === undefined) {
      explicit.retainedStop();
      disposed.retainedStop();
      return "collected-with-handles-retained";
    }
  }
  return "collection-not-observed";
}

export async function checkObserverRelease(snapshot) {
  const workspace = await openWorkspace(snapshot);
  const scope = subscribeWorkspace(workspace);
  const collectionScope = subscribeWorkspace(workspace);
  const { runtime } = workspace;
  let beforeTurn = 0;
  const cancel = scope.extensions.watchChanges(() => beforeTurn++);
  const old = Promise.withResolvers();
  const dedicated = subscribeWorkspace(workspace);
  const cancelled = observe(scope.extensions, "async", old.promise);
  const disposed = observe(dedicated.extensions, "async", old.promise);
  try {
    editCell(runtime, 0, 8000);
    cancel();
    cancel();
    await nextTick();
    await until(
      () => cancelled.starts.length === 1 && disposed.starts.length === 1,
      "The in-flight callbacks did not start.",
    );
    for (let index = 0; index < 30; index += 1) editCell(runtime, index, 9000);
    cancelled.stop();
    cancelled.stop();
    dedicated.stop();
    editCell(runtime, 0, 9999);
    old.resolve();
    await until(
      () => cancelled.running() === 0 && disposed.running() === 0,
      "The started callbacks did not finish.",
    );
    await delay(40);
    verify(
      beforeTurn === 0 && cancelled.starts.length === 1 && disposed.starts.length === 1,
      "Stopped or disposed observers received a queued operation.",
    );
    return {
      beforeMicrotask: beforeTurn,
      afterExplicitStop: cancelled.starts.length - 1,
      afterScopeDispose: disposed.starts.length - 1,
      terminatedCallbacks: cancelled.rejections() + disposed.rejections(),
      callbackPayloads: await checkCallbackCollection(
        scope.extensions,
        collectionScope.extensions,
        collectionScope.stop,
      ),
    };
  } finally {
    old.resolve();
    scope.stop();
    dedicated.stop();
    collectionScope.stop();
    workspace.stop();
  }
}
