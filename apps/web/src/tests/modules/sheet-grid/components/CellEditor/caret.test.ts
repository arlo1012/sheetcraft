import { mount } from "@vue/test-utils";
import { afterEach, expect, test, vi } from "vitest";
import CellEditor from "../../../../../modules/sheet-grid/components/CellEditor.vue";
import { invalidateCellTextFontMetrics } from "../../../../../shared/cell-text/text-metrics";
import { createAppI18n } from "../../../../../shared/i18n";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("native grid focus reuses the current line and measures again for zoom, font and draft changes", async ({
  onTestFinished,
}) => {
  vi.stubGlobal("CanvasRenderingContext2D", class {});
  const measureText = vi.fn((text: string) => ({ width: Array.from(text).length * 10 }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    font: "",
    measureText,
  } as unknown as CanvasRenderingContext2D);
  const wrapper = mount(CellEditor, {
    attachTo: document.body,
    global: { plugins: [createAppI18n("en-US")] },
    props: {
      editing: true,
      composing: false,
      wrapText: false,
      modelValue: "Ae\u0301中",
      displayValue: "",
      addressLabel: "A1",
      cellRect: { x: 0, y: 0, width: 120, height: 36 },
      viewportSize: { width: 400, height: 300 },
      scale: 1,
      style: { paddingLeft: "4px" },
    },
  });
  onTestFinished(() => wrapper.unmount());
  const input = wrapper.get<HTMLTextAreaElement>("textarea").element;
  vi.spyOn(input, "getBoundingClientRect").mockReturnValue(new DOMRect(80, 60, 120, 36));
  const editor = wrapper.vm as unknown as { focus: (options: { clientX: number }) => void };
  const focus = (scale: number) => editor.focus({ clientX: 80 + 34 * scale });

  focus(1);
  expect(input.selectionStart).toBe(3);
  measureText.mockClear();
  focus(1);
  expect(input.selectionStart).toBe(3);
  expect(measureText).toHaveBeenCalledExactlyOnceWith("Ae\u0301中");

  await wrapper.setProps({ scale: 1.25 });
  focus(1.25);
  expect(input.selectionStart).toBe(3);
  expect(measureText).toHaveBeenCalledWith("Ae\u0301");

  measureText.mockClear();
  invalidateCellTextFontMetrics();
  focus(1.25);
  expect(measureText).toHaveBeenCalledWith("Ae\u0301");

  measureText.mockClear();
  await wrapper.setProps({ modelValue: "A👩‍💻中" });
  focus(1.25);
  expect(input.selectionStart).toBe(6);
  expect(measureText).toHaveBeenCalledWith("A👩‍💻");
});
