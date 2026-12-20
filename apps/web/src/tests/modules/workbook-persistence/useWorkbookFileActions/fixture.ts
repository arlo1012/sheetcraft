import { defineComponent, h, ref } from "vue";
import { mount } from "@vue/test-utils";
import { vi } from "vitest";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { createWorkbook, type Workbook } from "@sheetcraft/core/workbook";
import { useWorkbookFileActions } from "../../../../modules/workbook-persistence/useWorkbookFileActions";
import type { WorkbookLocalMetadata } from "../../../../modules/workbook-persistence/workbookStore";
import type {
  WorkbookPersistenceError,
  useWorkbookPersistence,
} from "../../../../modules/workbook-persistence/useWorkbookPersistence";

type Persistence = ReturnType<typeof useWorkbookPersistence>;

export function deferred<T>() {
  let resolve: (value: T) => void;
  let reject: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve: resolve!, reject: reject! };
}

export function createWorkbookFile(text: () => Promise<string>): Pick<File, "text"> {
  return { text };
}

export function mountFileActions(options?: {
  workbook?: Workbook;
  localMetadata?: WorkbookLocalMetadata;
  flushPendingEdits?: () => boolean;
  hasPendingEdits?: () => boolean;
  isBlocked?: () => boolean;
  ownsSaveShortcut?: () => boolean;
}) {
  const workbook = options?.workbook ?? createWorkbook({ idFactory: createSequentialIdFactory() });
  const loading = ref(false);
  const dirty = ref(false);
  const error = ref<WorkbookPersistenceError>();
  const resetDocument = vi.fn(async () => true);
  const readRecoverySnapshot = vi.fn<Persistence["readRecoverySnapshot"]>();
  const saveNow = vi.fn(async () => true);
  const reload = vi.fn(async () => false);
  const replaceDocument = vi.fn(async (_workbook: Workbook) => {});
  const getLocalMetadata = vi.fn((_workbook: Workbook) => options?.localMetadata);
  const persistence = {
    loading,
    error,
    resetDocument,
    readRecoverySnapshot,
    dirty,
    saveNow,
    reload,
    replaceDocument,
    getLocalMetadata,
  } as unknown as Persistence;
  const flushPendingEdits = vi.fn(options?.flushPendingEdits ?? (() => true));
  const hasPendingEdits = vi.fn(options?.hasPendingEdits ?? (() => false));
  let actions: ReturnType<typeof useWorkbookFileActions> | undefined;
  const wrapper = mount(
    defineComponent({
      setup() {
        actions = useWorkbookFileActions({
          persistence,
          getWorkbook: () => workbook,
          flushPendingEdits,
          hasPendingEdits,
          isBlocked: options?.isBlocked,
          ownsSaveShortcut: options?.ownsSaveShortcut,
        });
        return () => h("div");
      },
    }),
  );
  if (!actions) {
    throw new Error("Workbook file actions did not initialize.");
  }

  return {
    actions,
    dirty,
    flushPendingEdits,
    hasPendingEdits,
    persistence: {
      loading,
      error,
      resetDocument,
      readRecoverySnapshot,
      saveNow,
      reload,
      replaceDocument,
      getLocalMetadata,
    },
    workbook,
    wrapper,
  };
}
