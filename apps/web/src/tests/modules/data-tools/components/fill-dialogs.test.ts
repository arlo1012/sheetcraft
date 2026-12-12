import { mount } from "@vue/test-utils";
import { afterEach, expect, test, vi } from "vitest";
import { nextTick, ref } from "vue";
import { Checkbox as TCheckbox } from "tdesign-vue-next/es/checkbox";
import { DatePicker as TDatePicker } from "tdesign-vue-next/es/date-picker";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { Input as TInput } from "tdesign-vue-next/es/input";
import { InputNumber as TInputNumber } from "tdesign-vue-next/es/input-number";
import { RadioGroup as TRadioGroup } from "tdesign-vue-next/es/radio";
import FillBlanksDialog from "../../../../modules/data-tools/components/FillBlanksDialog.vue";
import FillCurrentDateDialog from "../../../../modules/data-tools/components/FillCurrentDateDialog.vue";
import FillSeriesDialog from "../../../../modules/data-tools/components/FillSeriesDialog.vue";
import FillTextDialog from "../../../../modules/data-tools/components/FillTextDialog.vue";
import { createAppI18n } from "../../../../shared/i18n";
import ActivePanel from "../../../../shared/tabs/ActivePanel.vue";

let wrapper: ReturnType<typeof mount> | undefined;
const series = () => ({
  axis: "rows" as const,
  type: "linear" as const,
  step: 1,
  stop: "",
  dateUnit: "day" as const,
  trend: false,
});

afterEach(() => {
  wrapper?.unmount();
  document.body.replaceChildren();
});

test("series accepts a negative step and clears trend for date or autofill", async () => {
  const apply = vi.fn();
  wrapper = mount(FillSeriesDialog, {
    attachTo: document.body,
    props: { initial: series(), apply, close: vi.fn() },
    global: { plugins: [createAppI18n("en-US")] },
  });
  wrapper.findComponent(TInputNumber).vm.$emit("update:modelValue", -2);
  await wrapper.vm.$nextTick();
  wrapper.findComponent(Dialog).vm.$emit("confirm");
  expect(apply).toHaveBeenNthCalledWith(1, { ...series(), step: -2 });

  wrapper.findComponent(TCheckbox).vm.$emit("update:modelValue", true);
  wrapper.findAllComponents(TRadioGroup)[1]!.vm.$emit("update:modelValue", "date");
  await wrapper.vm.$nextTick();
  expect(wrapper.findComponent(TCheckbox).props("disabled")).toBe(true);
  wrapper.findComponent(Dialog).vm.$emit("confirm");
  expect(apply).toHaveBeenNthCalledWith(2, { ...series(), step: -2, type: "date" });

  wrapper.findAllComponents(TRadioGroup)[1]!.vm.$emit("update:modelValue", "auto");
  await wrapper.vm.$nextTick();
  expect(wrapper.findComponent(TCheckbox).props("disabled")).toBe(true);
  wrapper.findComponent(Dialog).vm.$emit("confirm");
  expect(apply).toHaveBeenNthCalledWith(3, { ...series(), step: -2, type: "auto" });
  expect(apply).toHaveBeenCalledTimes(3);
});

test("series resets its draft after closing without applying", async () => {
  const activePanel = ref<"series" | undefined>("series");
  const initial = series();
  const apply = vi.fn();
  const close = vi.fn(() => {
    activePanel.value = undefined;
  });
  wrapper = mount(
    {
      components: { ActivePanel, FillSeriesDialog },
      setup: () => ({ activePanel, initial, apply, close }),
      template: `<ActivePanel :name="activePanel">
        <template #series>
          <FillSeriesDialog :initial="initial" :apply="apply" :close="close" />
        </template>
      </ActivePanel>`,
    },
    {
      attachTo: document.body,
      global: { plugins: [createAppI18n("en-US")] },
    },
  );
  wrapper.findComponent(TInputNumber).vm.$emit("update:modelValue", 7);
  await nextTick();
  expect(wrapper.findComponent(TInputNumber).props("modelValue")).toBe(7);
  wrapper.findComponent(Dialog).vm.$emit("close");
  await nextTick();
  expect(close).toHaveBeenCalledTimes(1);
  expect(apply).not.toHaveBeenCalled();
  expect(wrapper.findComponent(FillSeriesDialog).exists()).toBe(false);

  activePanel.value = "series";
  await nextTick();
  wrapper.findComponent(Dialog).vm.$emit("confirm");
  expect(apply).toHaveBeenCalledExactlyOnceWith(series());
});

test("fill blanks requires a value and applies a snapshot of the draft", async () => {
  const initial = { mode: "value" as const, value: "" };
  const apply = vi.fn();
  wrapper = mount(FillBlanksDialog, {
    attachTo: document.body,
    props: { initial, apply, close: vi.fn() },
    global: { plugins: [createAppI18n("en-US")] },
  });
  const dialog = wrapper.findComponent(Dialog);
  expect(dialog.props("visible")).toBe(true);
  dialog.vm.$emit("confirm");
  expect(apply).not.toHaveBeenCalled();

  const input = wrapper.findComponent(TInput);
  input.vm.$emit("update:modelValue", "first");
  await nextTick();
  dialog.vm.$emit("confirm");
  input.vm.$emit("update:modelValue", "next");
  await nextTick();
  expect(initial.value).toBe("");
  expect(apply).toHaveBeenCalledExactlyOnceWith({ mode: "value", value: "first" });
});

test("current date applies the selected format without changing the initial date", async () => {
  const initial = { year: 2026, month: 2, day: 8, format: "yyyy-m-d" };
  const apply = vi.fn();
  wrapper = mount(FillCurrentDateDialog, {
    attachTo: document.body,
    props: { initial, apply, close: vi.fn() },
    global: { plugins: [createAppI18n("en-US")] },
  });
  await wrapper.get('[data-option-list-value="yyyy/mm/dd"]').trigger("click");
  wrapper.findComponent(Dialog).vm.$emit("confirm");
  expect(initial.format).toBe("yyyy-m-d");
  expect(apply).toHaveBeenCalledExactlyOnceWith({ ...initial, format: "yyyy/mm/dd" });
});

test("text fill publishes index position parameters", async () => {
  const initial = { position: "start" as const, from: "left" as const, index: 0, text: "" };
  const apply = vi.fn();
  wrapper = mount(FillTextDialog, {
    attachTo: document.body,
    props: { initial, apply, close: vi.fn() },
    global: { plugins: [createAppI18n("en-US")] },
  });
  wrapper.findComponent(TInput).vm.$emit("update:modelValue", "ID-");
  wrapper.findComponent(TRadioGroup).vm.$emit("update:modelValue", "index");
  await wrapper.vm.$nextTick();
  wrapper.findAllComponents(TRadioGroup)[1]!.vm.$emit("update:modelValue", "right");
  wrapper.findComponent(TInputNumber).vm.$emit("update:modelValue", 3);
  await wrapper.vm.$nextTick();
  wrapper.findComponent(Dialog).vm.$emit("confirm");
  expect(apply).toHaveBeenCalledExactlyOnceWith({
    position: "index",
    from: "right",
    index: 3,
    text: "ID-",
  });
  expect(initial).toEqual({ position: "start", from: "left", index: 0, text: "" });
});

test("date limits switch between date, month and year panels without mixing numeric limits", async () => {
  const apply = vi.fn();
  wrapper = mount(FillSeriesDialog, {
    attachTo: document.body,
    props: {
      initial: { ...series(), type: "date", stop: "2026-09-17" },
      apply,
      close: vi.fn(),
    },
    global: { plugins: [createAppI18n("en-US")] },
  });
  expect(wrapper.findComponent(TDatePicker).props("mode")).toBe("date");
  const units = wrapper.findAllComponents(TRadioGroup)[2]!;
  units.vm.$emit("update:modelValue", "year");
  await wrapper.vm.$nextTick();
  expect(wrapper.findComponent(TDatePicker).props()).toMatchObject({
    mode: "year",
    format: "YYYY",
    valueType: "YYYY",
    value: "2026",
  });
  wrapper.findComponent(TDatePicker).vm.$emit("change", "2028");
  wrapper.findComponent(Dialog).vm.$emit("confirm");
  expect(apply).toHaveBeenNthCalledWith(1, {
    ...series(),
    type: "date",
    dateUnit: "year",
    stop: "2028",
  });
  units.vm.$emit("update:modelValue", "month");
  await wrapper.vm.$nextTick();
  expect(wrapper.findComponent(TDatePicker).props()).toMatchObject({
    mode: "month",
    format: "YYYY-MM",
    value: "2028-01",
  });
  wrapper.findComponent(TDatePicker).vm.$emit("change", "2028-02");
  wrapper.findComponent(Dialog).vm.$emit("confirm");
  expect(apply).toHaveBeenNthCalledWith(2, {
    ...series(),
    type: "date",
    dateUnit: "month",
    stop: "2028-02",
  });
  units.vm.$emit("update:modelValue", "weekday");
  await wrapper.vm.$nextTick();
  expect(wrapper.findComponent(TDatePicker).props()).toMatchObject({
    mode: "date",
    format: "YYYY-MM-DD",
    value: "2028-02-01",
  });
  wrapper.findAllComponents(TRadioGroup)[1]!.vm.$emit("update:modelValue", "linear");
  await wrapper.vm.$nextTick();
  expect(wrapper.findComponent(TDatePicker).exists()).toBe(false);
  expect(wrapper.findAllComponents(TInputNumber)[1]!.props("modelValue")).toBe("");
  expect(apply).toHaveBeenCalledTimes(2);
});

test("series keeps the date limit when initial changes to a date series", async () => {
  const apply = vi.fn();
  wrapper = mount(FillSeriesDialog, {
    attachTo: document.body,
    props: { initial: { ...series(), stop: "20" }, apply, close: vi.fn() },
    global: { plugins: [createAppI18n("en-US")] },
  });
  const initial = {
    ...series(),
    type: "date" as const,
    dateUnit: "month" as const,
    stop: "2028-02",
  };
  await wrapper.setProps({ initial });

  expect(wrapper.findComponent(TDatePicker).props()).toMatchObject({
    mode: "month",
    value: "2028-02",
  });
  wrapper.findComponent(Dialog).vm.$emit("confirm");
  expect(apply).toHaveBeenCalledExactlyOnceWith(initial);
});
