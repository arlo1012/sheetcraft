import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { setCellValue } from "@sheetcraft/core/workbook";
import { mount } from "@vue/test-utils";
import { defineComponent, reactive } from "vue";
import { onTestFinished, vi } from "vitest";
import { useSpreadsheetWorkspaceController } from "../../app/composables/useSpreadsheetWorkspaceController";
import { createWorkspaceExtensions } from "../../app/workspace-extensions";
import { createAppI18n } from "../../shared/i18n";
import { createTypedEventBus } from "../../shared/runtime/typed-event-bus";
import {
  createWorkspaceRuntime,
  type WorkspaceEvents,
} from "../../shared/runtime/workspace-runtime";

const first = { row: 0, column: 0 };
const second = { row: 1, column: 0 };

function setupWorkspace() {
  const events = createTypedEventBus<WorkspaceEvents>();
  const c = useSpreadsheetWorkspaceController({ events, idFactory: createSequentialIdFactory() });
  const sheet = c.activeSheet.value;
  setCellValue(sheet, first, 3.75);
  setCellValue(sheet, second, -2.5);
  const state = reactive({ range: { start: first, end: second }, stable: true, busy: false });
  const runtime = createWorkspaceRuntime({
    events,
    getWorkbook: () => c.session.workbook,
    getActiveSheet: () => c.activeSheet.value,
    getActiveAddress: () => state.range.start,
    getSelectionRange: () => state.range,
    getEvaluator: () => c.activeSheetEvaluator.value,
    workbookGeneration: c.workbookGeneration,
    workbookRevision: c.workbookRevision,
    isBusy: () => state.busy,
    executeCommand: c.executeCommand,
    executeReplaceableCommand: c.executeReplaceableCommand,
    undo: c.undo,
    redo: c.redo,
    selectSheet: c.selectSheet,
    focusGrid: c.focusCellEditor,
    notify: vi.fn(),
  });
  const extensions = createWorkspaceExtensions(runtime, {
    hasStableSelection: () => state.stable,
    apply: c.applyExtensionEdit,
  });
  return { c, sheet, state, runtime, extensions };
}

export type Workspace = ReturnType<typeof setupWorkspace>;

export function workspace() {
  let instance!: Workspace;
  const wrapper = mount(
    defineComponent({
      setup() {
        instance = setupWorkspace();
        return () => null;
      },
    }),
    { global: { plugins: [createAppI18n()] } },
  );
  const unmount = () => {
    if (wrapper.exists()) wrapper.unmount();
  };
  onTestFinished(unmount);
  return { ...instance, unmount };
}
