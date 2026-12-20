import { effectScope, ref } from "vue";
import { describe, expect, test, vi } from "vitest";
import { createWorkbook, getActiveSheet, setCellValue } from "@sheetcraft/core/workbook";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { useWorkbookXlsxActions } from "../../../../modules/workbook-xlsx/useWorkbookXlsxActions";
import { createIndexedDbWorkbookStore } from "../../../../modules/workbook-persistence/indexedDbWorkbookStore";
import { useWorkbookPersistence } from "../../../../modules/workbook-persistence/useWorkbookPersistence";
import { prepareWorkbookBundleFile } from "../../../../modules/workbook-persistence/workbookJsonTransfer";
import { installDatabase } from "../../workbook-persistence/indexedDbWorkbookStore/fixture";
import type { XlsxWorkerFactory } from "../../../../modules/workbook-xlsx/workbookXlsxWorker";
import { createWorkerFactory, emptyReport, file, response } from "./worker-fixture";

async function mountPersistentActions(workerFactory: XlsxWorkerFactory) {
  let workbook = createWorkbook({ id: "blank", sheetId: "blank" });
  const revision = ref(1);
  const scope = effectScope();
  const store = createIndexedDbWorkbookStore();
  const download = vi.fn();
  const result = scope.run(() => {
    const getWorkbook = () => workbook;
    const getRevision = () => revision.value;
    const persistence = useWorkbookPersistence({
      store,
      getWorkbook,
      getRevision,
      replaceWorkbook(next) {
        workbook = next;
        revision.value += 1;
      },
    });
    const actions = useWorkbookXlsxActions({
      persistence,
      getWorkbook,
      getRevision,
      flushPendingEdits: () => true,
      hasPendingEdits: () => false,
      workerFactory,
      download,
    });
    return { persistence, actions, getWorkbook, revision, download, scope, store };
  })!;
  await result.persistence.ready;
  return result;
}

const worksheetLoss = {
  code: "worksheet-extension-omitted",
  severity: "warning" as const,
  count: 2,
  locations: ["Data.extLst[urn:vendor:layout]"],
};
const formulaLoss = {
  code: "formula-definition-omitted",
  severity: "warning" as const,
  count: 2,
  locations: ["WhatIf!H1.formula.legacyArray", "WhatIf!D2.formula.dataTable"],
};
const xlsxOrigin = {
  xlsxWorksheetExtensionLoss: { count: 2, locations: worksheetLoss.locations },
  xlsxFormulaDefinitionLoss: { count: 2, locations: formulaLoss.locations },
};

function workerWithSourceLoss(issues = [worksheetLoss, formulaLoss]) {
  const snapshot = serializeWorkbook(createWorkbook({ id: "source", sheetId: "data" }));
  const worker = createWorkerFactory((request, port) =>
    response(
      port,
      request.type === "decode"
        ? {
            id: request.id,
            ok: true,
            type: "decode",
            snapshot,
            report: { issues },
          }
        : {
            id: request.id,
            ok: true,
            type: "encode",
            bytes: new Uint8Array([1, 2]).buffer,
            report: emptyReport(),
          },
    ),
  );
  return { snapshot, worker };
}

describe("local XLSX source warnings", () => {
  test("keeps a formula loss visible after reload even without worksheet extensions", async () => {
    installDatabase();
    const { worker } = workerWithSourceLoss([formulaLoss]);
    const opened = await mountPersistentActions(worker);
    try {
      await opened.actions.importXlsx(file());
      await opened.actions.confirm();
      await opened.persistence.reload();
      expect(opened.persistence.getLocalMetadata(opened.getWorkbook())).toEqual({
        xlsxFormulaDefinitionLoss: xlsxOrigin.xlsxFormulaDefinitionLoss,
      });
      await opened.actions.exportXlsx();
      expect(opened.download).not.toHaveBeenCalled();
      expect(opened.actions.report.value).toEqual({ issues: [formulaLoss] });
      opened.actions.cancel();
      expect(opened.download).not.toHaveBeenCalled();
    } finally {
      opened.scope.stop();
      vi.unstubAllGlobals();
    }
  });
  test("survives auto-save and refresh, follows restored versions and never follows another document with the same ID", async () => {
    const database = installDatabase();
    const now = vi.spyOn(Date, "now").mockReturnValue(10);
    const { snapshot, worker } = workerWithSourceLoss();
    const opened = await mountPersistentActions(worker);
    let fresh: Awaited<ReturnType<typeof mountPersistentActions>> | undefined;
    try {
      await opened.actions.importXlsx(file());
      expect(await opened.store.load()).toBeUndefined();
      await opened.actions.confirm();
      expect(await opened.store.load()).toMatchObject({ localMetadata: xlsxOrigin, snapshot });
      const edit = { row: 0, column: 0 };
      setCellValue(getActiveSheet(opened.getWorkbook()), edit, "newer local edit");
      opened.revision.value += 1;
      now.mockReturnValue(10 + 5 * 60_000);
      await vi.waitFor(() => expect(opened.persistence.dirty.value).toBe(false));
      const saved = await opened.store.load();
      expect(saved?.localMetadata).toEqual(xlsxOrigin);
      expect(saved?.snapshot).toEqual(serializeWorkbook(opened.getWorkbook()));
      const [checkpoint] = await opened.store.history!.list();
      expect(checkpoint?.reason).toBe("auto");
      expect((await opened.store.history!.read(checkpoint!.id))?.localMetadata).toEqual(xlsxOrigin);
      opened.scope.stop();

      fresh = await mountPersistentActions(worker);
      await fresh.actions.exportXlsx();
      expect(fresh.actions.confirmation.value).toBe("export");
      expect(fresh.actions.report.value).toEqual({ issues: [worksheetLoss, formulaLoss] });
      expect(fresh.download).not.toHaveBeenCalled();
      await fresh.actions.confirm();
      expect(fresh.download).toHaveBeenLastCalledWith(new Uint8Array([1, 2]), "workbook-copy.xlsx");

      // An ordinary portable snapshot with the same ID cannot establish local provenance.
      const replacement = await prepareWorkbookBundleFile({
        text: async () => JSON.stringify({ ...snapshot, localMetadata: xlsxOrigin }),
      });
      await fresh.persistence.replaceDocument(replacement.workbook);
      expect((await fresh.store.load())?.localMetadata).toBeUndefined();
      expect(database.rows.get("current:meta")).not.toHaveProperty("localMetadata");
      await fresh.actions.exportXlsx();
      expect(fresh.actions.confirmation.value).toBeUndefined();
      expect(fresh.download).toHaveBeenLastCalledWith(new Uint8Array([1, 2]), "workbook.xlsx");

      const [recent] = await fresh.persistence.history!.list();
      expect(await fresh.persistence.history!.restore(recent!.id)).toBe("restored");
      expect(serializeWorkbook(fresh.getWorkbook())).toEqual(saved?.snapshot);
      expect((await fresh.store.load())?.localMetadata).toEqual(xlsxOrigin);
      await fresh.actions.exportXlsx();
      expect(fresh.actions.report.value).toEqual({ issues: [worksheetLoss, formulaLoss] });
      expect(fresh.actions.confirmation.value).toBe("export");
      fresh.actions.cancel();
      await expect(fresh.persistence.resetDocument()).resolves.toBe(true);
      expect((await fresh.store.load())?.localMetadata).toBeUndefined();
    } finally {
      fresh?.scope.stop();
      opened.scope.stop();
      now.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  test("keeps an older origin when a replacement transaction fails and bounds metadata at read", async () => {
    const { worker } = workerWithSourceLoss();
    const database = installDatabase();
    const opened = await mountPersistentActions(worker);
    try {
      await opened.actions.importXlsx(file());
      await opened.actions.confirm();
      const current = await opened.store.load();
      database.commit.mockReturnValueOnce(new DOMException("Quota", "QuotaExceededError"));
      await expect(
        opened.persistence.replaceDocument(createWorkbook({ id: "blank", sheetId: "blank" })),
      ).rejects.toMatchObject({
        code: "quota",
      });
      expect(await opened.store.load()).toEqual(current);
      expect(opened.persistence.getLocalMetadata(opened.getWorkbook())).toEqual(xlsxOrigin);

      const oversized = "x".repeat(800);
      database.rows.set("current", {
        ...current,
        localMetadata: {
          xlsxWorksheetExtensionLoss: {
            count: 40,
            locations: Array(40).fill(oversized),
            severity: "block",
          },
          trusted: true,
        },
      });
      await expect(opened.persistence.reload()).resolves.toBe(true);
      await opened.actions.exportXlsx();
      expect(opened.actions.report.value).toEqual({
        issues: [{ ...worksheetLoss, count: 40, locations: Array(10).fill("x".repeat(768)) }],
      });
      expect(opened.actions.confirmation.value).toBe("export");
      opened.actions.cancel();

      database.rows.set("current", {
        ...current,
        localMetadata: { xlsxWorksheetExtensionLoss: { count: Infinity } },
      });
      await expect(opened.persistence.reload()).resolves.toBe(true);
      expect(opened.persistence.getLocalMetadata(opened.getWorkbook())).toBeUndefined();
      expect(serializeWorkbook(opened.getWorkbook())).toEqual(current?.snapshot);
    } finally {
      opened.scope.stop();
      vi.unstubAllGlobals();
    }
  });
});
