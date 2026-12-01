export type ShortcutLayer = "modal-guard" | "edit-session" | "floating-object" | "grid" | "global";

const LAYER_PRIORITY: Record<ShortcutLayer, number> = {
  "modal-guard": 0,
  "edit-session": 1,
  "floating-object": 2,
  grid: 3,
  global: 4,
};

export type ShortcutHandlerDescriptor = {
  id?: string;
  layer: ShortcutLayer;
  allowRepeat?: boolean;
  allowComposing?: boolean;
  when?: (event: KeyboardEvent) => boolean;
  handle: (event: KeyboardEvent) => boolean | void;
};

export type ModifierState = Readonly<{
  ctrlOrMeta: boolean;
  shift: boolean;
  alt: boolean;
  anyPrimary: boolean;
}>;

export function isComposingKeyboardEvent(event: KeyboardEvent, activeComposition = false): boolean {
  return event.isComposing || event.keyCode === 229 || activeComposition;
}

export function getKeyboardModifiers(event: KeyboardEvent): ModifierState {
  const ctrlOrMeta = event.ctrlKey || event.metaKey;
  return {
    ctrlOrMeta,
    shift: event.shiftKey,
    alt: event.altKey,
    anyPrimary: ctrlOrMeta || event.altKey,
  };
}

/**
 * Chain-of-Responsibility keyboard dispatcher ordering handlers across
 * ModalGuard -> EditSession -> FloatingObject -> Grid -> Global.
 */
export function createShortcutDispatcher(options?: { isComposing?: () => boolean }) {
  const entries: Array<ShortcutHandlerDescriptor & { order: number }> = [];
  let sequence = 0;

  function sortEntries(): void {
    entries.sort(
      (left, right) =>
        LAYER_PRIORITY[left.layer] - LAYER_PRIORITY[right.layer] || left.order - right.order,
    );
  }

  function register(descriptor: ShortcutHandlerDescriptor): () => void {
    const entry = { ...descriptor, order: ++sequence };
    entries.push(entry);
    sortEntries();
    return () => {
      const index = entries.indexOf(entry);
      if (index >= 0) {
        entries.splice(index, 1);
      }
    };
  }

  function dispatch(event: KeyboardEvent): boolean {
    if (event.defaultPrevented) {
      return false;
    }
    const composing = isComposingKeyboardEvent(event, options?.isComposing?.() ?? false);
    for (const entry of entries) {
      if (event.repeat && !entry.allowRepeat) {
        continue;
      }
      if (composing && !entry.allowComposing) {
        continue;
      }
      if (entry.when && !entry.when(event)) {
        continue;
      }
      if (entry.handle(event) === true) {
        return true;
      }
    }
    return false;
  }

  return {
    register,
    dispatch,
  };
}
