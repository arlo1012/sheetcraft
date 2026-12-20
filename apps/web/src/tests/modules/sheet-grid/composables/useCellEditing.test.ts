import { describe, expect, onTestFinished, test, vi } from "vitest";
import { effectScope, nextTick } from "vue";
import { createCellSelection } from "@sheetcraft/sheet-engine/selection";
import { useCellEditing } from "../../../../modules/sheet-grid/composables/useCellEditing";
import { useCellEditSession } from "../../../../shared/cell-editing/useCellEditSession";

describe("useCellEditing", () => {
  test("commits a composition before applying a deferred selection", () => {
    const commits: Array<{ address: { row: number; column: number }; input: string }> = [];
    const selections: unknown[] = [];
    const editing = useCellEditing({
      getActiveCell: () => ({ row: 2, column: 3 }),
      getInputValue: () => "",
      onClearClipboard: () => undefined,
      onCommit: (payload) => commits.push(payload),
      onSelectionChange: (selection) => selections.push(selection),
    });
    const destination = {
      active: { row: 4, column: 5 },
      anchor: { row: 4, column: 5 },
      focus: { row: 4, column: 5 },
      mode: "cells" as const,
    };

    editing.onCompositionStart();

    expect(editing.deferSelectionWhileComposing(destination)).toBe(true);

    editing.onCompositionEnd("input", { data: "input" } as CompositionEvent);

    expect(commits).toEqual([{ address: { row: 2, column: 3 }, input: "input" }]);
    expect(selections).toEqual([destination]);
    expect(editing.isEditing.value).toBe(false);
    expect(editing.isComposing.value).toBe(false);
  });

  test("retains the draft and selection when a commit is rejected", () => {
    const selections: unknown[] = [];
    const session = useCellEditSession({ onCommit: () => false });
    const editing = useCellEditing({
      session,
      getActiveCell: () => ({ row: 2, column: 3 }),
      getInputValue: () => "valid",
      onClearClipboard: () => undefined,
      onCommit: () => undefined,
      onSelectionChange: (selection) => selections.push(selection),
    });
    const destination = {
      active: { row: 4, column: 5 },
      anchor: { row: 4, column: 5 },
      focus: { row: 4, column: 5 },
      mode: "cells" as const,
    };

    editing.beginEdit("append");
    editing.onInput("invalid");
    expect(editing.finishEdit(destination)).toBe(false);

    expect(selections).toEqual([]);
    expect(editing.isEditing.value).toBe(true);
    expect(editing.editingValue.value).toBe("invalid");
    expect(session.state.owner).toEqual({ address: { row: 2, column: 3 } });
  });

  test.each(["focused", "later focus", "disposed"])(
    "completes the first async navigation once (%s)",
    async (focusState) => {
      let save!: (accepted: boolean) => void;
      const onCommit = vi.fn(() => new Promise<boolean>((resolve) => (save = resolve)));
      const session = useCellEditSession({ onCommit });
      const onSelectionChange = vi.fn();
      const scope = effectScope();
      const editing = scope.run(() =>
        useCellEditing({
          session,
          getActiveCell: () => ({ row: 2, column: 3 }),
          getInputValue: () => "",
          onClearClipboard: () => undefined,
          onCommit: () => undefined,
          onSelectionChange,
        }),
      )!;
      const input = document.createElement("textarea");
      const other = document.createElement("button");
      document.body.append(input, other);
      onTestFinished(() => {
        scope.stop();
        input.remove();
        other.remove();
      });
      const focus = vi.fn(() => input.focus());
      editing.editorRef.value = {
        focus,
        insertLineBreak: () => undefined,
        insertText: () => undefined,
        formulaReferenceEditor: null,
      };
      editing.beginEdit("replace", "draft");
      await nextTick();
      focus.mockClear();

      const destination = createCellSelection({ row: 3, column: 3 });
      expect(editing.finishEdit(destination)).toBe(false);
      const pending = session.pendingCommit;
      expect(editing.finishEdit(createCellSelection({ row: 2, column: 4 }))).toBe(false);
      editing.onBlur();
      expect(onCommit).toHaveBeenCalledTimes(1);
      expect(onSelectionChange).not.toHaveBeenCalled();
      if (focusState === "later focus") other.focus();
      if (focusState === "disposed") scope.stop();

      save(true);
      await expect(pending).resolves.toBe(true);
      await nextTick();
      if (focusState === "disposed") expect(onSelectionChange).not.toHaveBeenCalled();
      else expect(onSelectionChange).toHaveBeenCalledExactlyOnceWith(destination, false);
      expect(focus).toHaveBeenCalledTimes(focusState === "focused" ? 1 : 0);
      if (focusState === "later focus") expect(document.activeElement).toBe(other);
    },
  );

  test("distinguishes enter vs edit entry mode and switches to point mode when typing '=' after F2", () => {
    const editing = useCellEditing({
      getActiveCell: () => ({ row: 0, column: 0 }),
      getInputValue: () => "",
      onClearClipboard: () => undefined,
      onCommit: () => true,
      onSelectionChange: () => undefined,
    });

    editing.beginEdit("replace", "5");
    expect(editing.editEntryMode.value).toBe("enter");
    editing.cancelEdit(false);

    editing.beginEdit("append");
    expect(editing.editEntryMode.value).toBe("edit");
    editing.onInput("=");
    expect(editing.editSession.state.mode).toBe("point");
  });
});
