import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { describe, expect, test } from "vitest";
import FormulaInputAssist from "../../../shared/formula-editing/FormulaInputAssist.vue";
import { createAppI18nAsync, loadFormulaFunctionMessages } from "../../../shared/i18n";

type AssistHandle = {
  handleKeydown(event: KeyboardEvent): boolean;
  canPickReference(): boolean;
  pickReference(
    range: {
      start: { row: number; column: number };
      end: { row: number; column: number };
    },
    phase: "start" | "update" | "end",
  ): boolean;
  readonly referenceActive: boolean;
  readonly inputAria: Readonly<Record<string, string | boolean | undefined>>;
};

async function mountAssist(value = "=s", composing = false) {
  const host = document.createElement("div");
  document.body.append(host);
  const input = document.createElement("textarea");
  input.value = value;
  input.setSelectionRange(value.length, value.length);
  document.body.append(input);
  const i18n = await createAppI18nAsync("en-US");
  await loadFormulaFunctionMessages("en-US");
  const wrapper = mount(FormulaInputAssist, {
    attachTo: host,
    global: { plugins: [i18n] },
    props: { value, input, active: true, composing },
  });
  return {
    wrapper,
    input,
    dispose: () => {
      wrapper.unmount();
      host.remove();
      input.remove();
    },
  };
}

describe("FormulaInputAssist", () => {
  test("hides dismissed nested candidates and removes help outside the active formula edit", async () => {
    const fixture = await mountAssist("=SUM(s");
    await nextTick();
    expect(document.querySelector('[role="option"]')).not.toBeNull();
    const assist = fixture.wrapper.vm as unknown as AssistHandle;
    expect(assist.handleKeydown(new KeyboardEvent("keydown", { key: "Escape" }))).toBe(true);
    await nextTick();
    expect(document.querySelector('[role="option"]')).toBeNull();
    expect(document.querySelector("[data-formula-help]")).not.toBeNull();
    await fixture.wrapper.setProps({ active: false });
    expect(document.querySelector(".formula-input-assist")).toBeNull();
    await fixture.wrapper.setProps({ active: true, composing: true });
    expect(document.querySelector(".formula-input-assist")).toBeNull();
    await fixture.wrapper.setProps({ composing: false, value: "SUM(" });
    expect(document.querySelector(".formula-input-assist")).toBeNull();
    fixture.dispose();
  });

  test("handles completion keys before the owning editor", async () => {
    const fixture = await mountAssist();
    await nextTick();
    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    expect((fixture.wrapper.vm as unknown as AssistHandle).handleKeydown(event)).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    expect(fixture.wrapper.emitted("textEdit")).toEqual([[{ value: "=SUM(", caret: 5 }]]);
    fixture.dispose();
  });

  test("does not handle candidates while composing and keeps help after completion", async () => {
    const fixture = await mountAssist("=s", true);
    await nextTick();
    expect(
      (fixture.wrapper.vm as unknown as AssistHandle).handleKeydown(
        new KeyboardEvent("keydown", { key: "Enter" }),
      ),
    ).toBe(false);
    await fixture.wrapper.setProps({ composing: false, value: "=SUM(" });
    fixture.input.value = "=SUM(";
    fixture.input.setSelectionRange(5, 5);
    fixture.input.dispatchEvent(new Event("select"));
    await nextTick();
    expect(document.querySelector("[data-formula-help]")?.textContent).toContain("SUM argument 1");
    expect(
      document.querySelector(".formula-input-assist")?.classList.contains("is-help-only"),
    ).toBe(true);
    fixture.dispose();
  });

  test("chooses with pointer without moving focus away from the textarea", async () => {
    const fixture = await mountAssist();
    fixture.input.focus();
    await nextTick();
    const option = document.querySelector<HTMLButtonElement>("[data-formula-suggestion='SUM']");
    expect(option).not.toBeNull();
    option?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    await nextTick();
    expect(document.activeElement).toBe(fixture.input);
    expect(fixture.wrapper.emitted("textEdit")?.[0]).toEqual([{ value: "=SUM(", caret: 5 }]);
    fixture.dispose();
  });

  test("keeps keyboard focus and active-descendant navigation on the input until Tab completes", async () => {
    const fixture = await mountAssist("=if");
    try {
      fixture.input.focus();
      await nextTick();
      const assist = fixture.wrapper.vm as unknown as AssistHandle;
      const options = Array.from(
        document.querySelectorAll<HTMLButtonElement>("[data-formula-suggestion]"),
      );
      expect(options.length).toBeGreaterThan(1);
      expect(options.every((option) => option.tabIndex === -1)).toBe(true);
      const initialId = assist.inputAria["aria-activedescendant"];
      expect(initialId).toBe(options[0]?.id);

      const down = new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true });
      expect(assist.handleKeydown(down)).toBe(true);
      await nextTick();
      expect(down.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(fixture.input);
      expect(assist.inputAria["aria-activedescendant"]).toBe(options[1]?.id);
      expect(options[1]?.getAttribute("aria-selected")).toBe("true");

      const tab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      expect(assist.handleKeydown(tab)).toBe(true);
      await nextTick();
      expect(tab.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(fixture.input);
      const name = options[1]?.getAttribute("data-formula-suggestion");
      expect(fixture.wrapper.emitted("textEdit")?.at(-1)).toEqual([
        { value: `=${name}(`, caret: name!.length + 2 },
      ]);
      expect(assist.inputAria["aria-expanded"]).toBe(false);
    } finally {
      fixture.dispose();
    }
  });

  test("uses the first registered candidate by keyboard and lets a pointer choose its own candidate", async () => {
    const fixture = await mountAssist("=if");
    await nextTick();
    const assist = fixture.wrapper.vm as unknown as AssistHandle;
    expect(assist.handleKeydown(new KeyboardEvent("keydown", { key: "Enter" }))).toBe(true);
    expect(fixture.wrapper.emitted("textEdit")?.at(-1)).toEqual([{ value: "=IF(", caret: 4 }]);
    fixture.dispose();

    const pointerFixture = await mountAssist("=if");
    await nextTick();
    const option = document.querySelector<HTMLButtonElement>("[data-formula-suggestion='IFERROR']");
    option?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    await nextTick();
    expect(pointerFixture.wrapper.emitted("textEdit")?.at(-1)).toEqual([
      { value: "=IFERROR(", caret: 9 },
    ]);
    pointerFixture.dispose();
  });

  test("keeps one replacement span across dragged references and cycles F4", async () => {
    const fixture = await mountAssist("=SUM(");
    const assist = fixture.wrapper.vm as unknown as AssistHandle;
    expect(assist.canPickReference()).toBe(true);
    expect(
      assist.pickReference({ start: { row: 0, column: 0 }, end: { row: 0, column: 0 } }, "start"),
    ).toBe(true);
    const first = fixture.wrapper.emitted("textEdit")?.at(-1)?.[0] as {
      value: string;
      caret: number;
    };
    await fixture.wrapper.setProps({ value: first.value });
    fixture.input.value = first.value;
    fixture.input.setSelectionRange(first.caret, first.caret);
    expect(
      assist.pickReference({ start: { row: 0, column: 0 }, end: { row: 1, column: 1 } }, "update"),
    ).toBe(true);
    const second = fixture.wrapper.emitted("textEdit")?.at(-1)?.[0] as {
      value: string;
      caret: number;
    };
    expect(second.value).toBe("=SUM(A1:B2");
    await fixture.wrapper.setProps({ value: second.value });
    fixture.input.value = second.value;
    fixture.input.setSelectionRange(second.caret, second.caret);
    const f4 = new KeyboardEvent("keydown", { key: "F4", cancelable: true });
    expect(assist.handleKeydown(f4)).toBe(true);
    expect(f4.defaultPrevented).toBe(true);
    const f4Edit = fixture.wrapper.emitted("textEdit")?.at(-1)?.[0] as
      | { value: string }
      | undefined;
    expect(f4Edit?.value).toBe("=SUM($A$1:$B$2");
    expect(assist.referenceActive).toBe(true);
    fixture.dispose();
  });

  test("uses the latest emitted source when drag update and end are synchronous", async () => {
    const fixture = await mountAssist("=SUM(B1)+2");
    fixture.input.setSelectionRange(6, 6);
    const assist = fixture.wrapper.vm as unknown as AssistHandle;
    expect(
      assist.pickReference({ start: { row: 0, column: 0 }, end: { row: 0, column: 0 } }, "start"),
    ).toBe(true);
    expect(
      assist.pickReference({ start: { row: 0, column: 0 }, end: { row: 1, column: 1 } }, "update"),
    ).toBe(true);
    expect(
      assist.pickReference({ start: { row: 0, column: 0 }, end: { row: 1, column: 1 } }, "end"),
    ).toBe(true);
    expect(
      (fixture.wrapper.emitted("textEdit")?.at(-1)?.[0] as { value: string } | undefined)?.value,
    ).toBe("=SUM(A1:B2)+2");
    fixture.dispose();
  });

  test("highlights the active argument parameter in bold", async () => {
    const fixture = await mountAssist("=IF(A1, ");
    await nextTick();
    expect(document.querySelector("[data-active-formula-param]")?.textContent).toBe(
      "value if true",
    );
    fixture.dispose();
  });
});
