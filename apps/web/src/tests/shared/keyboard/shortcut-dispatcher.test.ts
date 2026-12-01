import { describe, expect, test, vi } from "vitest";
import { createShortcutDispatcher } from "../../../shared/keyboard/shortcut-dispatcher";

function makeKeyboardEvent(init: Partial<KeyboardEvent> & { key: string }): KeyboardEvent {
  return {
    key: init.key,
    ctrlKey: init.ctrlKey ?? false,
    metaKey: init.metaKey ?? false,
    altKey: init.altKey ?? false,
    shiftKey: init.shiftKey ?? false,
    repeat: init.repeat ?? false,
    isComposing: init.isComposing ?? false,
    keyCode: init.keyCode ?? 0,
  } as KeyboardEvent;
}

describe("createShortcutDispatcher", () => {
  test("dispatches handlers strictly by layer priority before lower layers", () => {
    const order: string[] = [];
    const dispatcher = createShortcutDispatcher();

    dispatcher.register({
      id: "global-handler",
      layer: "global",
      handle: () => {
        order.push("global");
        return true;
      },
    });
    dispatcher.register({
      id: "edit-handler",
      layer: "edit-session",
      handle: () => {
        order.push("edit-session");
        return true;
      },
    });
    dispatcher.register({
      id: "modal-handler",
      layer: "modal-guard",
      when: (event) => event.key === "Escape",
      handle: () => {
        order.push("modal-guard");
        return true;
      },
    });

    expect(dispatcher.dispatch(makeKeyboardEvent({ key: "Enter" }))).toBe(true);
    expect(order).toEqual(["edit-session"]);

    order.length = 0;
    expect(dispatcher.dispatch(makeKeyboardEvent({ key: "Escape" }))).toBe(true);
    expect(order).toEqual(["modal-guard"]);
  });

  test("blocks repeated and IME composing events unless explicitly allowed", () => {
    let composing = true;
    const repeatedHandler = vi.fn(() => true);
    const composingHandler = vi.fn(() => true);
    const dispatcher = createShortcutDispatcher({ isComposing: () => composing });

    dispatcher.register({
      id: "no-repeat",
      layer: "grid",
      allowRepeat: false,
      handle: repeatedHandler,
    });
    dispatcher.register({
      id: "allow-composing",
      layer: "modal-guard",
      allowComposing: true,
      allowRepeat: true,
      when: () => composing,
      handle: composingHandler,
    });

    expect(dispatcher.dispatch(makeKeyboardEvent({ key: "a", isComposing: true }))).toBe(true);
    expect(composingHandler).toHaveBeenCalledTimes(1);
    expect(repeatedHandler).not.toHaveBeenCalled();

    composing = false;
    expect(dispatcher.dispatch(makeKeyboardEvent({ key: "b", repeat: true }))).toBe(false);
    expect(repeatedHandler).not.toHaveBeenCalled();

    expect(dispatcher.dispatch(makeKeyboardEvent({ key: "b", repeat: false }))).toBe(true);
    expect(repeatedHandler).toHaveBeenCalledTimes(1);
  });
});
