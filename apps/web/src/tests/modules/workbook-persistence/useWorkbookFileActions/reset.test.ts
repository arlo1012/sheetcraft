import { describe, expect, test, vi } from "vitest";
import * as transfer from "../../../../modules/workbook-persistence/workbookJsonTransfer";
import { mountFileActions } from "./fixture";

describe("blank document recovery confirmation", () => {
  test("a failed reset keeps the original downloadable across feedback changes until a conflict", async () => {
    const fixture = mountFileActions();
    const download = vi.spyOn(transfer, "downloadRecoverySnapshot").mockImplementation(() => {});
    try {
      const original = { version: 999, retained: "original" };
      fixture.persistence.error.value = "invalid-snapshot";
      fixture.persistence.readRecoverySnapshot.mockResolvedValue(original);
      fixture.persistence.resetDocument.mockImplementationOnce(async () => {
        fixture.persistence.error.value = "quota";
        return false;
      });
      fixture.actions.requestReset();
      await fixture.actions.confirm();
      await fixture.actions.exportOriginal();
      expect(download).toHaveBeenCalledExactlyOnceWith(original);
      expect(fixture.actions.canReset.value).toBe(true);
      await fixture.actions.save();
      await fixture.actions.exportOriginal();
      expect(download).toHaveBeenCalledTimes(2);
      fixture.persistence.error.value = "conflict";
      expect(fixture.actions.canReset.value).toBe(false);
      fixture.persistence.error.value = "quota";
      expect(fixture.actions.canReset.value).toBe(false);
    } finally {
      download.mockRestore();
      fixture.wrapper.unmount();
    }
  });

  test("requires confirmation and leaves the stored copy untouched on cancel", async () => {
    const fixture = mountFileActions();
    fixture.persistence.error.value = "invalid-snapshot";
    fixture.actions.requestReset();
    expect(fixture.actions.confirmation.value).toBe("reset");
    expect(fixture.persistence.resetDocument).not.toHaveBeenCalled();
    fixture.actions.cancel();
    expect(fixture.persistence.resetDocument).not.toHaveBeenCalled();
    expect(fixture.actions.confirmation.value).toBeUndefined();
    fixture.actions.requestReset();
    await fixture.actions.confirm();
    expect(fixture.persistence.resetDocument).toHaveBeenCalledOnce();
    expect(fixture.actions.feedback.value).toEqual({ key: "persistence.resetDone", error: false });
    fixture.wrapper.unmount();
  });

  test("does not offer discard for an unrelated storage error", () => {
    const fixture = mountFileActions();
    for (const error of ["unavailable", "quota", "conflict"] as const) {
      fixture.persistence.error.value = error;
      fixture.actions.requestReset();
      expect(fixture.actions.canReset.value).toBe(false);
      expect(fixture.actions.confirmation.value).toBeUndefined();
    }
    fixture.wrapper.unmount();
  });

  test("withdraws the discard action once another tab has recovered the copy", async () => {
    const fixture = mountFileActions();
    fixture.persistence.error.value = "invalid-snapshot";
    fixture.actions.requestReset();
    fixture.persistence.resetDocument.mockImplementationOnce(async () => {
      fixture.persistence.error.value = "conflict";
      return false;
    });
    await fixture.actions.confirm();
    expect(fixture.actions.feedback.value).toEqual({ key: "persistence.conflict", error: true });
    expect(fixture.actions.canReset.value).toBe(false);
    fixture.actions.requestReset();
    expect(fixture.actions.confirmation.value).toBeUndefined();
    expect(fixture.persistence.resetDocument).toHaveBeenCalledOnce();
    fixture.wrapper.unmount();
  });

  test("reports reset failure honestly and keeps the retry available", async () => {
    const fixture = mountFileActions();
    fixture.persistence.error.value = "invalid-record";
    fixture.persistence.resetDocument.mockImplementation(async () => {
      fixture.persistence.error.value = "quota";
      return false;
    });
    fixture.actions.requestReset();
    await fixture.actions.confirm();
    expect(fixture.actions.feedback.value).toEqual({ key: "persistence.resetFailed", error: true });
    expect(fixture.actions.canReset.value).toBe(true);
    fixture.actions.requestReset();
    expect(fixture.actions.confirmation.value).toBe("reset");
    fixture.wrapper.unmount();
  });
});
