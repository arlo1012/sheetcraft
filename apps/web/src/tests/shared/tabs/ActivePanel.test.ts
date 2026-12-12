import { mount } from "@vue/test-utils";
import { nextTick, ref } from "vue";
import { expect, test, vi } from "vitest";
import ActivePanel from "../../../shared/tabs/ActivePanel.vue";

test("renders only the active slot and resets controls when the mode changes", async () => {
  const mode = ref<"series" | "rank">();
  const renderTitle = vi.fn((title: string) => title);
  const wrapper = mount({
    components: { ActivePanel },
    setup: () => ({ mode, renderTitle }),
    template: `<ActivePanel :name="mode">
      <template #series><input :title="renderTitle('series')" /></template>
      <template #rank><input :title="renderTitle('rank')" /></template>
    </ActivePanel>`,
  });
  try {
    expect(renderTitle).not.toHaveBeenCalled();
    mode.value = "series";
    await nextTick();
    expect(renderTitle.mock.calls).toEqual([["series"]]);
    await wrapper.get("input").setValue("unfinished");
    mode.value = "rank";
    await nextTick();
    expect(wrapper.findAll("input")).toHaveLength(1);
    expect(wrapper.get<HTMLInputElement>("input").element.value).toBe("");
    expect(wrapper.get("input").attributes("title")).toBe("rank");
    mode.value = undefined;
    await nextTick();
    expect(wrapper.find("input").exists()).toBe(false);
  } finally {
    wrapper.unmount();
  }
});
