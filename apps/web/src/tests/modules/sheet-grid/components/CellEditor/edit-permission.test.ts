import { mount } from "@vue/test-utils";
import { expect, test, vi } from "vitest";
import CellEditor from "../../../../../modules/sheet-grid/components/CellEditor.vue";
import { useCellEditing } from "../../../../../modules/sheet-grid/composables/useCellEditing";
import { useCellEditSession } from "../../../../../shared/cell-editing/useCellEditSession";
import { createAppI18n } from "../../../../../shared/i18n";

test("denied native typing and IME leave neither a draft nor visible input", async ({
  onTestFinished,
}) => {
  const canBegin = vi.fn(() => false);
  const onCommit = vi.fn();
  const session = useCellEditSession({ canBegin, onCommit });
  const editing = useCellEditing({
    session,
    getActiveCell: () => ({ row: 0, column: 0 }),
    getInputValue: () => "existing",
    onClearClipboard: () => undefined,
    onCommit,
    onSelectionChange: () => undefined,
  });
  const wrapper = mount(CellEditor, {
    global: { plugins: [createAppI18n("en-US")] },
    props: {
      editing: false,
      composing: false,
      wrapText: false,
      modelValue: "",
      displayValue: "existing",
      addressLabel: "A1",
      cellRect: { x: 0, y: 0, width: 120, height: 36 },
      viewportSize: { width: 400, height: 300 },
      editSession: session,
      "onUpdate:modelValue": editing.onInput,
      onCompositionStart: editing.onCompositionStart,
      onCompositionEnd: editing.onCompositionEnd,
    },
  });
  onTestFinished(() => wrapper.unmount());
  const input = wrapper.get<HTMLTextAreaElement>("textarea");

  await input.setValue("typed");
  expect(input.element.value).toBe("");
  expect(canBegin).toHaveBeenCalledExactlyOnceWith({
    address: { row: 0, column: 0 },
    input: "existing",
  });
  expect(session.state.active).toBe(false);

  await input.trigger("compositionstart");
  input.element.value = "字";
  input.element.dispatchEvent(new InputEvent("input", { isComposing: true, data: "字" }));
  input.element.dispatchEvent(new CompositionEvent("compositionend", { data: "字" }));
  expect(canBegin).toHaveBeenCalledTimes(2);
  expect(input.element.value).toBe("");
  expect(session.state.active).toBe(false);
  expect(onCommit).not.toHaveBeenCalled();
});
