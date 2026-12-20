import { describe, expect, test, vi } from "vitest";
import { useCellEditSession } from "../../../shared/cell-editing/useCellEditSession";

const firstTarget = { sheetId: "sheet-a", address: { row: 2, column: 3 } };

describe("useCellEditSession", () => {
  test.each([false, true])("draft history restores the input origin with redo=%s", (redo) => {
    const commits: unknown[] = [];
    const session = useCellEditSession({
      onCommit: (payload) => {
        commits.push(payload);
      },
    });
    session.begin({ ...firstTarget, input: "" }, { surface: "grid", mode: "replace" });
    session.setDraft("2026-12-20");
    session.markPasted();
    session.setDraft("pasted");
    expect(session.undoDraft()).toBe(true);
    if (redo) expect(session.redoDraft()).toBe(true);
    expect(session.finish()).toBe(true);
    expect(commits).toEqual([
      redo
        ? { ...firstTarget, input: "pasted", inputOrigin: "paste" }
        : { ...firstTarget, input: "2026-12-20" },
    ]);
  });
  test("native paste origin survives surface changes and rejected commits but resets after success", () => {
    const commits: unknown[] = [];
    let accepted = false;
    const session = useCellEditSession({
      onCommit: (payload) => {
        commits.push(payload);
        return accepted;
      },
    });
    session.begin({ ...firstTarget, input: "" }, { surface: "grid", mode: "replace" });
    session.markPasted();
    session.setDraft("=B3*2");
    session.activateSurface("formula-bar");
    expect(session.finish()).toBe(false);
    expect(session.state.draft).toBe("=B3*2");
    accepted = true;
    expect(session.flush()).toBe(true);
    session.setDraft("=B3*3");
    expect(session.finish()).toBe(true);
    expect(commits).toEqual([
      { ...firstTarget, input: "=B3*2", inputOrigin: "paste" },
      { ...firstTarget, input: "=B3*2", inputOrigin: "paste" },
      { ...firstTarget, input: "=B3*3" },
    ]);
  });

  test("cancel discards native paste origin before a new manual edit", () => {
    const commits: unknown[] = [];
    const session = useCellEditSession({
      onCommit: (payload) => {
        commits.push(payload);
      },
    });
    session.begin({ ...firstTarget, input: "" }, { surface: "grid", mode: "replace" });
    session.markPasted();
    session.setDraft("=B3");
    session.cancel();
    session.begin({ ...firstTarget, input: "" }, { surface: "grid", mode: "replace" });
    session.setDraft("=B3");
    session.finish();
    expect(commits).toEqual([{ ...firstTarget, input: "=B3" }]);
  });
  test("transfers a same-owner session between surfaces without changing its draft or caret", () => {
    const session = useCellEditSession({ onCommit: () => undefined });
    session.begin({ ...firstTarget, input: "before" }, { surface: "grid", mode: "append" });
    session.setDraft("after");
    session.setSelection(1, 4, "forward");

    expect(
      session.begin(
        { ...firstTarget, input: "ignored" },
        { surface: "formula-bar", mode: "replace" },
      ),
    ).toBe(true);
    expect(session.state).toMatchObject({
      active: true,
      surface: "formula-bar",
      source: "before",
      draft: "after",
      selection: { start: 1, end: 4, direction: "forward" },
      mode: "edit",
    });
  });

  test("rejects a different owner until the caller explicitly finishes", () => {
    const session = useCellEditSession({ onCommit: () => undefined });
    session.begin({ ...firstTarget, input: "one" }, { surface: "grid", mode: "append" });

    expect(
      session.begin(
        { sheetId: "sheet-b", address: { row: 2, column: 3 }, input: "two" },
        { surface: "formula-bar", mode: "append" },
      ),
    ).toBe(false);
    expect(session.state.owner).toEqual(firstTarget);
    expect(session.state.draft).toBe("one");
  });

  test("keeps independent sessions isolated", () => {
    const first = useCellEditSession({ onCommit: () => undefined });
    const second = useCellEditSession({ onCommit: () => undefined });
    first.begin({ ...firstTarget, input: "first" }, { surface: "grid", mode: "append" });

    expect(first.state.active).toBe(true);
    expect(second.state.active).toBe(false);
    expect(second.hasPendingEdit()).toBe(false);
  });

  test("flushes each changed draft once, snapshots the owner, and finish closes the session", () => {
    const commits: unknown[] = [];
    const session = useCellEditSession({
      onCommit: (payload) => {
        commits.push(payload);
      },
    });
    const context = { ...firstTarget, input: "old" };
    session.begin(context, { surface: "grid", mode: "append" });
    context.address.row = 99;
    session.setDraft("new");

    expect(session.flush()).toBe(true);
    expect(session.flush()).toBe(true);
    expect(commits).toEqual([{ sheetId: "sheet-a", address: { row: 2, column: 3 }, input: "new" }]);
    expect(session.hasPendingEdit()).toBe(false);
    expect(session.finish()).toBe(true);
    expect(session.state.active).toBe(false);
  });

  test("clamps selection and completes a formula while closing", () => {
    const commits: unknown[] = [];
    const session = useCellEditSession({
      onCommit: (payload) => {
        commits.push(payload);
      },
    });
    session.begin(
      { ...firstTarget, input: "" },
      { surface: "formula-bar", mode: "replace", initialValue: "=SUM(A1" },
    );
    session.setSelection(-4, 100, "backward");

    expect(session.state.selection).toEqual({ start: 0, end: 7, direction: "backward" });
    expect(session.finish({ complete: true })).toBe(true);
    expect(commits).toEqual([{ ...firstTarget, input: "=SUM(A1)" }]);
    expect(session.state.active).toBe(false);
  });

  test("blocks flush during IME composition, then accepts its result", () => {
    const commits: unknown[] = [];
    const session = useCellEditSession({
      onCommit: (payload) => {
        commits.push(payload);
      },
    });
    session.begin({ ...firstTarget, input: "" }, { surface: "grid", mode: "replace" });
    session.startComposition();

    expect(session.flush({ end: true })).toBe(false);
    expect(session.state.active).toBe(true);
    session.endComposition("input");
    expect(session.finish()).toBe(true);
    expect(commits).toEqual([{ ...firstTarget, input: "input" }]);
  });

  test("retains an invalid draft and its owner until the commit is accepted", () => {
    let accept = false;
    const session = useCellEditSession({ onCommit: () => accept });
    session.begin(
      { sheetId: "sheet-a", address: { row: 0, column: 0 }, input: "valid" },
      { surface: "grid", mode: "append" },
    );
    session.setDraft("invalid");

    expect(session.finish()).toBe(false);
    expect(session.state).toMatchObject({
      active: true,
      source: "valid",
      draft: "invalid",
      owner: { sheetId: "sheet-a", address: { row: 0, column: 0 } },
    });
    expect(session.hasPendingEdit()).toBe(true);
    accept = true;
    expect(session.finish()).toBe(true);
    expect(session.state.active).toBe(false);
  });

  test("waits for a finish once and closes only after its commit is accepted", async () => {
    let save!: (accepted: boolean) => void;
    const onCommit = vi.fn(() => new Promise<boolean>((resolve) => (save = resolve)));
    const session = useCellEditSession({ onCommit });
    session.begin({ ...firstTarget, input: "before" }, { surface: "grid", mode: "append" });
    session.setDraft("after");

    expect(session.finish()).toBe(false);
    const pending = session.pendingCommit;
    expect(session.flush()).toBe(false);
    expect(session.pendingCommit).toBe(pending);
    expect(onCommit).toHaveBeenCalledExactlyOnceWith({ ...firstTarget, input: "after" });
    expect(session.state.active).toBe(true);

    save(true);
    await expect(pending).resolves.toBe(true);
    expect(session.pendingCommit).toBeUndefined();
    expect(session.state.active).toBe(false);
  });

  test("a rejected async fill preserves its draft and requires an explicit retry", async () => {
    const onCommit = vi.fn().mockRejectedValueOnce(new Error("storage")).mockResolvedValue(true);
    const session = useCellEditSession({ onCommit });
    session.begin({ ...firstTarget, input: "" }, { surface: "grid", mode: "append" });
    session.setDraft("fill");

    expect(session.finish({ fillSelection: true })).toBe(false);
    await expect(session.pendingCommit).resolves.toBe(false);
    expect(session.state.draft).toBe("fill");
    expect(session.finish()).toBe(false);
    expect(onCommit).toHaveBeenCalledTimes(1);

    expect(session.finish({ fillSelection: true })).toBe(false);
    await expect(session.pendingCommit).resolves.toBe(true);
    expect(session.state.active).toBe(false);
  });

  test("a synchronous commit failure keeps the draft retryable", () => {
    const onCommit = vi.fn().mockImplementationOnce(() => {
      throw new Error("storage");
    });
    const session = useCellEditSession({ onCommit });
    session.begin({ ...firstTarget, input: "before" }, { surface: "grid", mode: "append" });
    session.setDraft("after");

    expect(session.finish()).toBe(false);
    expect(session.state.draft).toBe("after");
    expect(session.finish()).toBe(true);
  });

  test("an earlier save keeps the newer draft and tracks what reached storage", async () => {
    let save!: (accepted: boolean) => void;
    const onCommit = vi
      .fn()
      .mockImplementationOnce(() => new Promise<boolean>((resolve) => (save = resolve)));
    const session = useCellEditSession({ onCommit });
    session.begin({ ...firstTarget, input: "before" }, { surface: "grid", mode: "append" });
    session.setDraft("after");
    session.finish();
    const pending = session.pendingCommit;
    session.setDraft("before");

    save(true);
    await expect(pending).resolves.toBe(false);
    expect(session.state).toMatchObject({ active: true, draft: "before", source: "after" });
    expect(session.finish()).toBe(true);
    expect(onCommit).toHaveBeenLastCalledWith({ ...firstTarget, input: "before" });
  });

  test("a composition invalidates an in-flight finish even when its value stays the same", async () => {
    let save!: (accepted: boolean) => void;
    const session = useCellEditSession({
      onCommit: () => new Promise<boolean>((resolve) => (save = resolve)),
    });
    session.begin({ ...firstTarget, input: "" }, { surface: "grid", mode: "append" });
    session.setDraft("draft");
    session.finish();
    const pending = session.pendingCommit;
    session.startComposition();
    session.endComposition("draft");

    save(true);
    await expect(pending).resolves.toBe(false);
    expect(session.state).toMatchObject({ active: true, draft: "draft" });
  });

  test("a canceled commit cannot settle a later edit of the same cell", async () => {
    let save!: (accepted: boolean) => void;
    const session = useCellEditSession({
      onCommit: () => new Promise<boolean>((resolve) => (save = resolve)),
    });
    const context = { ...firstTarget, input: "before" };
    session.begin(context, { surface: "grid", mode: "append" });
    session.setDraft("first");
    session.finish();
    const pending = session.pendingCommit;
    session.cancel();
    session.begin(context, { surface: "grid", mode: "append" });
    session.setDraft("second");

    save(true);
    await expect(pending).resolves.toBe(false);
    expect(session.state).toMatchObject({ active: true, draft: "second", source: "before" });
  });

  test("forwards warning confirmation only for that finish attempt", () => {
    const commits: unknown[] = [];
    const session = useCellEditSession({
      onCommit: (payload) => {
        commits.push(payload);
      },
    });

    session.begin({ ...firstTarget, input: "old" }, { surface: "grid", mode: "append" });
    session.setDraft("confirmed");
    expect(session.finish({ confirmPendingWarning: true })).toBe(true);

    session.begin({ ...firstTarget, input: "old" }, { surface: "grid", mode: "append" });
    session.setDraft("ordinary");
    expect(session.finish()).toBe(true);

    expect(commits).toEqual([
      { ...firstTarget, input: "confirmed", confirmPendingWarning: true },
      { ...firstTarget, input: "ordinary" },
    ]);
  });

  test("cancel clears an uncommitted edit", () => {
    const commits: unknown[] = [];
    const session = useCellEditSession({
      onCommit: (payload) => {
        commits.push(payload);
      },
    });
    session.begin({ ...firstTarget, input: "before" }, { surface: "grid", mode: "append" });
    session.setDraft("discard me");

    session.cancel();
    expect(commits).toEqual([]);
    expect(session.state).toMatchObject({ active: false, owner: null, draft: "", source: "" });
  });
});
