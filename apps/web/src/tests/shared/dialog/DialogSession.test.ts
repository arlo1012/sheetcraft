import { mount } from "@vue/test-utils";
import { nextTick, shallowRef } from "vue";
import { expect, test } from "vitest";
import DialogSession from "../../../shared/dialog/DialogSession.vue";

test("keeps a draft for the same dialog and discards it on replacement or close", async () => {
  const current = shallowRef<{ dialogId: number; title: string }>();
  const wrapper = mount({
    components: { DialogSession },
    setup: () => ({ current }),
    template: `<DialogSession :session="current" v-slot="{ session }">
      <input :aria-label="session.title" />
    </DialogSession>`,
  });
  try {
    expect(wrapper.find("input").exists()).toBe(false);
    current.value = { dialogId: 1, title: "First" };
    await nextTick();
    const input = () => wrapper.get<HTMLInputElement>("input");
    await input().setValue("draft");
    current.value = { dialogId: 1, title: "Edited" };
    await nextTick();
    expect(input().attributes("aria-label")).toBe("Edited");
    expect(input().element.value).toBe("draft");
    current.value = { dialogId: 2, title: "Second" };
    await nextTick();
    expect(input().element.value).toBe("");
    current.value = undefined;
    await nextTick();
    expect(wrapper.find("input").exists()).toBe(false);
  } finally {
    wrapper.unmount();
  }
});
