import { effectScope, ref } from "vue";
import { describe, expect, test, vi } from "vitest";
import { createWorkbook, type Workbook } from "@sheetcraft/core/workbook";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { useWorkbookXlsxActions } from "../../../modules/workbook-xlsx/useWorkbookXlsxActions";
import {
  WorkbookStoreError,
  type WorkbookLocalMetadata,
} from "../../../modules/workbook-persistence/workbookStore";
import type {
  XlsxWorkerFactory,
  XlsxWorkerPort,
} from "../../../modules/workbook-xlsx/workbookXlsxWorker";
import type { XlsxWorkerRequest } from "../../../modules/workbook-xlsx/xlsxWorkerProtocol";
import {
  createWorkerFactory,
  emptyReport,
  file,
  response,
} from "./useWorkbookXlsxActions/worker-fixture";

function createTestWorkbook() {
  return createWorkbook({ idFactory: createSequentialIdFactory() });
}

function mountActions(factory: XlsxWorkerFactory, options: { timeoutMs?: number } = {}) {
  const scope = effectScope();
  let workbook = createTestWorkbook();
  let revision = 1;
  let localMetadata: WorkbookLocalMetadata | undefined;
  const replaceDocument = vi.fn(
    async (next: Workbook, replacement?: { localMetadata?: WorkbookLocalMetadata }) => {
      workbook = next;
      localMetadata = replacement?.localMetadata;
      revision += 1;
    },
  );
  const persistence = {
    loading: ref(false),
    error: ref<string>(),
    replaceDocument,
    getLocalMetadata: (current: Workbook) => (current === workbook ? localMetadata : undefined),
  };
  const download = vi.fn();
  const actions = scope.run(() =>
    useWorkbookXlsxActions({
      persistence: persistence as never,
      getWorkbook: () => workbook,
      getRevision: () => revision,
      flushPendingEdits: () => true,
      hasPendingEdits: () => false,
      workerFactory: factory,
      download,
      ...options,
    }),
  );
  if (!actions) throw new Error("Could not create XLSX actions.");
  return {
    actions,
    download,
    getRevision: () => revision,
    getWorkbook: () => workbook,
    replaceDocument,
    persistence,
    scope,
    setRevision: (next: number) => (revision = next),
  };
}

describe("useWorkbookXlsxActions", () => {
  test.each([true, false])(
    "preserves the document and shows numeric-total locations for a blocked export (worker failure=%s)",
    async (failed) => {
      const report = {
        issues: [
          {
            code: "table-totals-numeric-constant",
            severity: "block" as const,
            count: 2,
            locations: ["Sheet1!E7 (Sales[Constant])", "Sheet2!B4 (Other[Net])"],
          },
        ],
      };
      const fixture = mountActions(
        createWorkerFactory((request, worker) =>
          response(
            worker,
            failed
              ? {
                  id: request.id,
                  ok: false,
                  error: { message: "Unsupported totals", report },
                }
              : { id: request.id, ok: true, type: "encode", bytes: new ArrayBuffer(0), report },
          ),
        ),
      );
      const workbook = fixture.getWorkbook();
      const before = serializeWorkbook(workbook);
      await fixture.actions.exportXlsx();
      expect(fixture.actions.feedback.value).toEqual({
        key: "xlsx.feedback.numericTableTotals",
        error: true,
        locations: "Sheet1!E7 (Sales[Constant]); Sheet2!B4 (Other[Net])",
      });
      expect(fixture.actions.busy.value).toBe(false);
      expect(fixture.getWorkbook()).toBe(workbook);
      expect(serializeWorkbook(fixture.getWorkbook())).toEqual(before);
      expect(fixture.getRevision()).toBe(1);
      expect(fixture.download).not.toHaveBeenCalled();
      expect(fixture.replaceDocument).not.toHaveBeenCalled();
      fixture.actions.dismissFeedback();
      expect(fixture.actions.feedback.value).toBeUndefined();
      fixture.scope.stop();
    },
  );
  test("always confirms a decoded import and leaves the workbook unchanged when cancelled", async () => {
    const snapshot = serializeWorkbook(createTestWorkbook());
    const fixture = mountActions(
      createWorkerFactory((request, worker) =>
        response(worker, {
          id: request.id,
          ok: true,
          type: "decode",
          snapshot,
          report: emptyReport(),
        }),
      ),
    );

    await fixture.actions.importXlsx(file());
    expect(fixture.actions.confirmation.value).toBe("import");
    expect(fixture.replaceDocument).not.toHaveBeenCalled();

    fixture.actions.cancel();
    expect(fixture.actions.confirmation.value).toBeUndefined();
    expect(fixture.replaceDocument).not.toHaveBeenCalled();
    fixture.scope.stop();
  });

  test("confirms the loss of a worksheet extension before downloading a separate copy", async () => {
    const imported = serializeWorkbook(
      createWorkbook({ id: "import-with-extension", sheetId: "data" }),
    );
    const originalBytes = new Uint8Array([7, 8, 9]);
    const report = {
      issues: [
        {
          code: "worksheet-extension-omitted",
          severity: "warning" as const,
          count: 1,
          locations: ["Data.extLst[urn:vendor:config].state → xl/worksheets/vendor.xml"],
        },
      ],
    };
    const fixture = mountActions(
      createWorkerFactory((request, worker) => {
        response(
          worker,
          request.type === "decode"
            ? { id: request.id, ok: true, type: "decode", snapshot: imported, report }
            : {
                id: request.id,
                ok: true,
                type: "encode",
                bytes: new Uint8Array([1, 2]).buffer,
                report: emptyReport(),
              },
        );
      }),
    );
    await fixture.actions.importXlsx({
      size: originalBytes.byteLength,
      arrayBuffer: async () => originalBytes.slice().buffer,
    });
    expect(fixture.actions.report.value).toEqual(report);
    await fixture.actions.confirm();
    const current = serializeWorkbook(fixture.getWorkbook());
    expect(current.id).toBe(imported.id);

    await fixture.actions.exportXlsx();
    expect(fixture.actions.confirmation.value).toBe("export");
    expect(fixture.actions.report.value).toEqual(report);
    expect(fixture.download).not.toHaveBeenCalled();
    fixture.actions.cancel();
    expect(fixture.download).not.toHaveBeenCalled();
    expect(serializeWorkbook(fixture.getWorkbook())).toEqual(current);
    expect(originalBytes).toEqual(new Uint8Array([7, 8, 9]));

    await fixture.actions.exportXlsx();
    await fixture.actions.confirm();
    expect(fixture.download).toHaveBeenCalledExactlyOnceWith(
      new Uint8Array([1, 2]),
      "workbook-copy.xlsx",
    );

    const another = createWorkbook({ id: imported.id, sheetId: "unrelated" });
    await fixture.replaceDocument(another);
    await fixture.actions.exportXlsx();
    expect(fixture.actions.confirmation.value).toBeUndefined();
    expect(fixture.download).toHaveBeenLastCalledWith(new Uint8Array([1, 2]), "workbook.xlsx");
    fixture.scope.stop();
  });

  test("rejects a stale decoded import before it can replace the document", async () => {
    const snapshot = serializeWorkbook(createTestWorkbook());
    const fixture = mountActions(
      createWorkerFactory((request, worker) => {
        fixture.setRevision(2);
        response(worker, {
          id: request.id,
          ok: true,
          type: "decode",
          snapshot,
          report: {
            issues: [{ code: "style-omitted", severity: "warning", count: 1, locations: ["A1"] }],
          },
        });
      }),
    );

    await fixture.actions.importXlsx(file());
    expect(fixture.actions.confirmation.value).toBeUndefined();
    expect(fixture.actions.report.value).toBeUndefined();
    expect(fixture.actions.feedback.value).toEqual({
      key: "xlsx.feedback.stale",
      error: true,
    });
    expect(fixture.replaceDocument).not.toHaveBeenCalled();
    fixture.scope.stop();
  });

  test("keeps the current document when inspection identifies a macro-enabled source", async () => {
    const report = {
      issues: [
        {
          code: "macro-content",
          severity: "block" as const,
          count: 1,
          locations: ["[Content_Types].xml"],
        },
      ],
    };
    const fixture = mountActions(
      createWorkerFactory((request, worker) => {
        response(worker, {
          id: request.id,
          ok: false,
          error: { message: "Blocked macro-enabled workbook", report },
        });
      }),
    );
    const current = fixture.getWorkbook();
    await fixture.actions.importXlsx(file());
    expect(fixture.actions.confirmation.value).toBeUndefined();
    expect(fixture.actions.feedback.value).toEqual({ key: "xlsx.feedback.blocked", error: true });
    expect(fixture.actions.report.value).toEqual(report);
    await fixture.actions.confirm();
    expect(fixture.getWorkbook()).toBe(current);
    expect(fixture.replaceDocument).not.toHaveBeenCalled();
    expect(fixture.download).not.toHaveBeenCalled();
    fixture.scope.stop();
  });

  test("rejects oversized files before allocating their bytes", async () => {
    const factory = vi.fn(
      createWorkerFactory(() => {
        throw new Error("Worker should not be created.");
      }),
    );
    const fixture = mountActions(factory);
    const oversized = { size: 25 * 1024 * 1024 + 1, arrayBuffer: vi.fn() };

    await fixture.actions.importXlsx(oversized);
    expect(oversized.arrayBuffer).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
    expect(fixture.actions.feedback.value).toEqual({
      key: "xlsx.feedback.tooLarge",
      error: true,
    });
    expect(fixture.replaceDocument).not.toHaveBeenCalled();
    fixture.scope.stop();
  });

  test("clears busy state when reading a file fails or is cancelled", async () => {
    const rejected = mountActions(createWorkerFactory(() => undefined));
    await rejected.actions.importXlsx({
      size: 1,
      arrayBuffer: async () => Promise.reject(new Error("read failed")),
    });
    expect(rejected.actions.busy.value).toBe(false);
    expect(rejected.actions.confirmation.value).toBeUndefined();
    expect(rejected.actions.feedback.value).toEqual({
      key: "xlsx.feedback.failed",
      error: true,
    });
    rejected.scope.stop();

    let resolveRead: (bytes: ArrayBuffer) => void = () => undefined;
    const cancelled = mountActions(createWorkerFactory(() => undefined));
    const importPromise = cancelled.actions.importXlsx({
      size: 1,
      arrayBuffer: () =>
        new Promise<ArrayBuffer>((resolve) => {
          resolveRead = resolve;
        }),
    });
    cancelled.actions.cancel();
    resolveRead(new ArrayBuffer(0));
    await importPromise;
    expect(cancelled.actions.busy.value).toBe(false);
    expect(cancelled.actions.confirmation.value).toBeUndefined();
    cancelled.scope.stop();
  });

  test.each(["image-omitted", "style-omitted"] as const)(
    "requires confirmation of export %s before downloading",
    async (code) => {
      const fixture = mountActions(
        createWorkerFactory((request, worker) =>
          response(worker, {
            id: request.id,
            ok: true,
            type: "encode",
            bytes: new Uint8Array([1, 2]).buffer,
            report: {
              issues: [
                {
                  code,
                  severity: "warning",
                  count: 1,
                  locations: ['Sheet1.floatingImages["plain"].inheritedThemeEffects'],
                },
              ],
            },
          }),
        ),
      );

      await fixture.actions.exportXlsx();
      expect(fixture.actions.confirmation.value).toBe("export");
      expect(fixture.actions.report.value?.issues[0]).toEqual({
        code,
        severity: "warning",
        count: 1,
        locations: ['Sheet1.floatingImages["plain"].inheritedThemeEffects'],
      });
      expect(fixture.download).not.toHaveBeenCalled();
      await fixture.actions.exportXlsx();
      expect(fixture.download).not.toHaveBeenCalled();
      await fixture.actions.confirm();
      expect(fixture.actions.confirmation.value).toBeUndefined();
      expect(fixture.actions.report.value).toBeUndefined();
      expect(fixture.actions.feedback.value).toEqual({
        key: "xlsx.feedback.exported",
        error: false,
      });
      expect(fixture.download).toHaveBeenCalledWith(new Uint8Array([1, 2]), "workbook.xlsx");
      expect(fixture.download).toHaveBeenCalledOnce();
      expect(fixture.replaceDocument).not.toHaveBeenCalled();
      expect(fixture.getRevision()).toBe(1);
      await fixture.actions.confirm();
      expect(fixture.download).toHaveBeenCalledOnce();
      fixture.scope.stop();
    },
  );

  test.each(["image-omitted", "style-omitted"] as const)(
    "cancels a lossy %s export and clears its report without downloading",
    async (code) => {
      const fixture = mountActions(
        createWorkerFactory((request, worker) =>
          response(worker, {
            id: request.id,
            ok: true,
            type: "encode",
            bytes: new ArrayBuffer(1),
            report: {
              issues: [{ code, severity: "warning", count: 3, locations: ["Sheet1!A1"] }],
            },
          }),
        ),
      );
      await fixture.actions.exportXlsx();
      fixture.actions.dismissFeedback();
      expect(fixture.actions.confirmation.value).toBe("export");
      fixture.actions.cancel();
      await fixture.actions.confirm();
      expect(fixture.actions.confirmation.value).toBeUndefined();
      expect(fixture.actions.report.value).toBeUndefined();
      expect(fixture.download).not.toHaveBeenCalled();
      fixture.scope.stop();
    },
  );

  test("reports a concurrent local save separately from XLSX decoding failures", async () => {
    const fixture = mountActions(
      createWorkerFactory((request, worker) =>
        response(worker, {
          id: request.id,
          ok: true,
          type: "decode",
          snapshot: serializeWorkbook(createTestWorkbook()),
          report: emptyReport(),
        }),
      ),
    );
    const prior = fixture.getWorkbook();
    fixture.replaceDocument.mockRejectedValueOnce(new WorkbookStoreError("conflict"));
    await fixture.actions.importXlsx(file());
    await fixture.actions.confirm();
    expect(fixture.actions.feedback.value).toEqual({ key: "persistence.conflict", error: true });
    expect(fixture.actions.confirmation.value).toBeUndefined();
    expect(fixture.getWorkbook()).toBe(prior);
    fixture.scope.stop();
  });

  test("reports a confirmed import that is open but could not be saved", async () => {
    const fixture = mountActions(
      createWorkerFactory((request, worker) =>
        response(worker, {
          id: request.id,
          ok: true,
          type: "decode",
          snapshot: serializeWorkbook(createTestWorkbook()),
          report: {
            issues: [{ code: "style-omitted", severity: "warning", count: 1, locations: ["A1"] }],
          },
        }),
      ),
    );
    fixture.replaceDocument.mockImplementationOnce(async () => {
      fixture.persistence.error.value = "quota";
    });
    await fixture.actions.importXlsx(file());
    expect(fixture.actions.report.value?.issues).toHaveLength(1);
    await fixture.actions.confirm();
    expect(fixture.actions.report.value).toBeUndefined();
    expect(fixture.actions.feedback.value).toEqual({
      key: "xlsx.feedback.importedUnsaved",
      error: true,
    });
    expect(fixture.actions.confirmation.value).toBeUndefined();
    fixture.scope.stop();
  });

  test("keeps a warning-bearing import pending until replacement is confirmed", async () => {
    const snapshot = serializeWorkbook(createTestWorkbook());
    const fixture = mountActions(
      createWorkerFactory((request, worker) =>
        response(worker, {
          id: request.id,
          ok: true,
          type: "decode",
          snapshot,
          report: {
            issues: [{ code: "image-omitted", severity: "warning", count: 1, locations: ["A1"] }],
          },
        }),
      ),
    );

    await fixture.actions.importXlsx(file());
    expect(fixture.actions.confirmation.value).toBe("import");
    expect(fixture.actions.report.value?.issues[0]?.locations).toEqual(["A1"]);
    expect(fixture.replaceDocument).not.toHaveBeenCalled();
    fixture.actions.dismissFeedback();
    expect(fixture.actions.confirmation.value).toBe("import");
    await fixture.actions.confirm();
    expect(fixture.actions.confirmation.value).toBeUndefined();
    expect(fixture.actions.report.value).toBeUndefined();
    expect(fixture.actions.feedback.value).toEqual({
      key: "xlsx.feedback.imported",
      error: false,
    });
    expect(fixture.replaceDocument).toHaveBeenCalledOnce();
    expect(fixture.download).not.toHaveBeenCalled();
    fixture.scope.stop();
  });

  test("clears warning reports on stale confirmation and across subsequent clean or failed operations", async () => {
    const snapshot = serializeWorkbook(createTestWorkbook());
    let mode: "decode-warning" | "encode-block" | "encode-clean" | "worker-fail" = "decode-warning";
    const fixture = mountActions(
      createWorkerFactory((request, worker) => {
        if (mode === "decode-warning" && request.type === "decode") {
          response(worker, {
            id: request.id,
            ok: true,
            type: "decode",
            snapshot,
            report: {
              issues: [{ code: "style-omitted", severity: "warning", count: 2, locations: ["B2"] }],
            },
          });
          return;
        }
        if (mode === "encode-block" && request.type === "encode") {
          response(worker, {
            id: request.id,
            ok: true,
            type: "encode",
            bytes: new ArrayBuffer(0),
            report: {
              issues: [{ code: "archive-limit", severity: "block", count: 1, locations: [] }],
            },
          });
          return;
        }
        if (mode === "encode-clean" && request.type === "encode") {
          response(worker, {
            id: request.id,
            ok: true,
            type: "encode",
            bytes: new Uint8Array([1]).buffer,
            report: emptyReport(),
          });
          return;
        }
        response(worker, {
          id: request.id,
          ok: false,
          error: {
            message: "bad archive",
            report: {
              issues: [{ code: "style-omitted", severity: "warning", count: 1, locations: ["A1"] }],
            },
          },
        });
      }),
    );

    await fixture.actions.importXlsx(file());
    expect(fixture.actions.report.value?.issues).toHaveLength(1);
    fixture.setRevision(2);
    await fixture.actions.confirm();
    expect(fixture.actions.feedback.value).toEqual({ key: "xlsx.feedback.stale", error: true });
    expect(fixture.actions.report.value).toBeUndefined();
    expect(fixture.actions.confirmation.value).toBeUndefined();

    mode = "encode-block";
    await fixture.actions.exportXlsx();
    expect(fixture.actions.report.value?.issues[0]?.code).toBe("archive-limit");

    mode = "encode-clean";
    await fixture.actions.exportXlsx();
    expect(fixture.actions.report.value).toBeUndefined();
    expect(fixture.actions.feedback.value).toEqual({
      key: "xlsx.feedback.exported",
      error: false,
    });

    mode = "encode-block";
    await fixture.actions.exportXlsx();
    expect(fixture.actions.report.value?.issues[0]?.code).toBe("archive-limit");

    mode = "worker-fail";
    await fixture.actions.importXlsx(file());
    expect(fixture.actions.feedback.value).toEqual({ key: "xlsx.feedback.failed", error: true });
    expect(fixture.actions.report.value).toBeUndefined();

    mode = "encode-block";
    await fixture.actions.exportXlsx();
    expect(fixture.actions.report.value?.issues[0]?.code).toBe("archive-limit");
    fixture.persistence.error.value = "unsupported-picture-frame";
    await fixture.actions.importXlsx(file());
    expect(fixture.actions.feedback.value).toEqual({ key: "xlsx.feedback.blocked", error: true });
    expect(fixture.actions.report.value).toBeUndefined();
    fixture.scope.stop();
  });

  test("dismisses an error without replacing or downloading the document", async () => {
    const fixture = mountActions(createWorkerFactory(() => undefined));
    await fixture.actions.importXlsx(file(25 * 1024 * 1024 + 1));
    expect(fixture.actions.feedback.value?.error).toBe(true);

    fixture.actions.dismissFeedback();
    expect(fixture.actions.feedback.value).toBeUndefined();
    expect(fixture.replaceDocument).not.toHaveBeenCalled();
    expect(fixture.download).not.toHaveBeenCalled();
    fixture.scope.stop();
  });

  test.each(["encode", "decode"] as const)("still rejects a blocking %s result", async (type) => {
    const fixture = mountActions(
      createWorkerFactory((request, worker) =>
        response(worker, {
          id: request.id,
          ok: true,
          type,
          bytes: new Uint8Array([1]).buffer,
          snapshot: serializeWorkbook(createTestWorkbook()),
          report: {
            issues: [{ code: "archive-limit", severity: "block", count: 1, locations: [] }],
          },
        }),
      ),
    );
    if (type === "encode") await fixture.actions.exportXlsx();
    else await fixture.actions.importXlsx(file());
    expect(fixture.actions.feedback.value).toEqual({ key: "xlsx.feedback.blocked", error: true });
    expect(fixture.actions.report.value?.issues[0]?.code).toBe("archive-limit");
    expect(fixture.actions.confirmation.value).toBeUndefined();
    expect(fixture.download).not.toHaveBeenCalled();
    expect(fixture.replaceDocument).not.toHaveBeenCalled();
    fixture.scope.stop();
  });

  test("contains persistence and download failures while clearing confirmation", async () => {
    const snapshot = serializeWorkbook(createTestWorkbook());
    const imported = mountActions(
      createWorkerFactory((request, worker) =>
        response(worker, {
          id: request.id,
          ok: true,
          type: "decode",
          snapshot,
          report: emptyReport(),
        }),
      ),
    );
    imported.replaceDocument.mockRejectedValueOnce(new Error("storage unavailable"));
    await imported.actions.importXlsx(file());
    await imported.actions.confirm();
    expect(imported.actions.confirmation.value).toBeUndefined();
    expect(imported.actions.feedback.value).toEqual({
      key: "xlsx.feedback.failed",
      error: true,
    });
    imported.scope.stop();

    const exported = mountActions(
      createWorkerFactory((request, worker) =>
        response(worker, {
          id: request.id,
          ok: true,
          type: "encode",
          bytes: new Uint8Array([1]).buffer,
          report: emptyReport(),
        }),
      ),
    );
    exported.download.mockRejectedValueOnce(new Error("download denied"));
    await exported.actions.exportXlsx();
    expect(exported.actions.feedback.value).toEqual({
      key: "xlsx.feedback.failed",
      error: true,
    });
    exported.scope.stop();
  });

  test("surfaces worker errors and terminates workers on timeout", async () => {
    const failed = mountActions(
      createWorkerFactory((request, worker) =>
        response(worker, {
          id: request.id,
          ok: false,
          error: { message: "bad archive", report: emptyReport() },
        }),
      ),
    );
    await failed.actions.importXlsx(file());
    expect(failed.actions.feedback.value).toEqual({
      key: "xlsx.feedback.failed",
      error: true,
    });
    failed.scope.stop();

    let worker: XlsxWorkerPort | undefined;
    const timedOut = mountActions(
      createWorkerFactory((_request, current) => {
        worker = current;
      }),
      { timeoutMs: 1 },
    );
    await timedOut.actions.exportXlsx();
    expect(timedOut.actions.feedback.value).toEqual({
      key: "xlsx.feedback.timeout",
      error: true,
    });
    expect(worker?.terminate).toHaveBeenCalledOnce();
    timedOut.scope.stop();
  });

  test("aborts an active worker when its owner scope is disposed", async () => {
    let worker: XlsxWorkerPort | undefined;
    const fixture = mountActions(
      createWorkerFactory((_request, current) => {
        worker = current;
      }),
    );

    const exportPromise = fixture.actions.exportXlsx();
    await vi.waitFor(() => expect(worker).toBeDefined());
    fixture.scope.stop();
    await exportPromise;
    expect(worker?.terminate).toHaveBeenCalledOnce();
  });
});

describe("encrypted XLSX actions", () => {
  test("retries passwords without replacing the document until confirmation", async () => {
    const requests: XlsxWorkerRequest[] = [];
    const fixture = mountActions(
      createWorkerFactory((request, worker) => {
        requests.push(request);
        if (request.type !== "decode") throw new Error("unexpected request");
        if (request.password !== "correct")
          response(worker, {
            id: request.id,
            ok: false,
            error: {
              message: "password",
              code: request.password ? "incorrect-password" : "password-required",
            },
          });
        else
          response(worker, {
            id: request.id,
            ok: true,
            type: "decode",
            snapshot: serializeWorkbook(createTestWorkbook()),
            report: emptyReport(),
          });
      }),
    );
    await fixture.actions.importXlsx(file());
    expect(fixture.actions.passwordRequired.value).toBe(true);
    await fixture.actions.submitPassword("wrong");
    expect(fixture.actions.passwordError.value).toBe(true);
    expect(fixture.replaceDocument).not.toHaveBeenCalled();
    await fixture.actions.submitPassword("correct");
    expect(fixture.actions.passwordRequired.value).toBe(false);
    expect(fixture.actions.confirmation.value).toBe("import");
    expect(requests).toHaveLength(3);
    await fixture.actions.confirm();
    expect(fixture.replaceDocument).toHaveBeenCalledOnce();
    fixture.scope.stop();
  });
  test("rejects a password retry after document edits and releases it on cancellation", async () => {
    const fixture = mountActions(
      createWorkerFactory((request, worker) =>
        response(worker, {
          id: request.id,
          ok: false,
          error: { message: "password", code: "password-required" },
        }),
      ),
    );
    await fixture.actions.importXlsx(file());
    fixture.setRevision(2);
    await fixture.actions.submitPassword("correct");
    expect(fixture.actions.passwordRequired.value).toBe(false);
    expect(fixture.actions.feedback.value?.key).toBe("xlsx.feedback.stale");
    await fixture.actions.importXlsx(file());
    fixture.actions.cancel();
    expect(fixture.actions.passwordRequired.value).toBe(false);
    fixture.scope.stop();
  });
  test("passes an export password only to the worker and names the encrypted download", async () => {
    const fixture = mountActions(
      createWorkerFactory((request, worker) => {
        if (request.type !== "encode") throw new Error("Expected an XLSX encode request.");
        expect(request.password).toBe("private");
        expect(JSON.stringify(request.snapshot)).not.toContain("private");
        expect(request.filename).toBe("workbook-encrypted.xlsx");
        response(worker, {
          id: request.id,
          ok: true,
          type: "encode",
          bytes: new Uint8Array([1]).buffer,
          report: emptyReport(),
        });
      }),
    );
    await fixture.actions.exportXlsx("private");
    expect(fixture.download).toHaveBeenCalledWith(new Uint8Array([1]), "workbook-encrypted.xlsx");
    fixture.scope.stop();
  });
  test("reports exact locations when shapeFrame drawings block XLSX export", async () => {
    const report = {
      issues: [
        {
          code: "feature-omitted",
          severity: "block" as const,
          count: 1,
          locations: ['Sheet1.drawings["shape-1"].shapeFrame'],
        },
      ],
    };
    const fixture = mountActions(
      createWorkerFactory((request, worker) =>
        response(worker, {
          id: request.id,
          ok: false,
          error: { message: "Unsupported shape", report },
        }),
      ),
    );
    await fixture.actions.exportXlsx();
    expect(fixture.download).not.toHaveBeenCalled();
    expect(fixture.actions.report.value).toEqual(report);
    expect(fixture.actions.feedback.value).toEqual({
      key: "xlsx.feedback.shapeExportBlocked",
      error: true,
      locations: 'Sheet1.drawings["shape-1"].shapeFrame',
    });
    fixture.scope.stop();
  });
});
