// Run after building packages. Pass another checkout to measure its controller and renderer.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const args = process.argv.slice(2);
const checkout = args.find((arg) => arg !== "--full-scan");
const root = resolve(checkout ?? fileURLToPath(new URL("../../", import.meta.url)), "apps/web");
const vite = await createServer({
  root,
  configFile: false,
  server: { middlewareMode: true, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const load = (id) => vite.ssrLoadModule(id);
  const rendering = existsSync(resolve(root, "src/modules/sheet-rendering/canvas"))
    ? "/src/modules/sheet-rendering"
    : "/src/modules/sheet-grid";
  const { createRenderer, h, toRaw } = createRequire(resolve(root, "package.json"))("vue");
  const { createAppI18n } = await load("/src/shared/i18n/index.ts");
  const { useSpreadsheetWorkspaceController } = await load(
    "/src/app/composables/useSpreadsheetWorkspaceController.ts",
  );
  const { useSheetDisplaySnapshot } = await load(rendering + "/canvas/sheet-display-snapshot.ts");
  const { getCellValuePresentationForGrid } = await load(rendering + "/cell-value-presentation.ts");
  const { createAutoRowHeightCalculator } = await load("@sheetcraft/sheet-engine/row-height");
  const { createWorkbook, getActiveSheet, setCellContent, setCellValue } = await load(
    "@sheetcraft/core/workbook",
  );
  const { serializeWorkbook } = await load("@sheetcraft/core/serialization");
  const { createSequentialIdFactory } = await load("@sheetcraft/core/runtime");
  const renderer = createRenderer({
    createElement: () => ({}),
    insert() {},
    remove() {},
    parentNode: () => null,
    nextSibling: () => null,
  });
  const digest = (data) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
  const address = (row, column) => ({ row, column });

  function measure(cellCount, { formulas = 0, refresh = false, text = false, batch = 1 } = {}) {
    const workbook = createWorkbook({ idFactory: createSequentialIdFactory() });
    const sheet = getActiveSheet(workbook);
    for (let i = 0; i < cellCount; i++)
      setCellValue(sheet, address(Math.floor(i / 200), i % 200), text ? "Item " + i : i + 1);
    for (let i = 0; i < formulas; i++)
      setCellContent(sheet, address(i, 200), {
        kind: "formula",
        formula: { source: "=A" + (i + 1) + "*2" },
      });
    let controller;
    const app = renderer.createApp({
      setup() {
        controller = useSpreadsheetWorkspaceController({ idFactory: createSequentialIdFactory() });
        return () => h("div");
      },
    });
    app.use(createAppI18n("en-US", { "en-US": {} })).mount({});
    controller.replaceWorkbook(workbook);
    const snapshot = useSheetDisplaySnapshot({
      getSheet: () => controller.activeSheet.value,
      getEvaluator: () => controller.activeSheetEvaluator.value,
      getRevision: () => controller.workbookRevision.value,
      getStructureRevision: args.includes("--full-scan")
        ? undefined
        : () => controller.structureRevision?.value,
      getDateSystem: () => "1900",
      getTheme: () => workbook.theme,
    });
    const auto = createAutoRowHeightCalculator({ measure: () => 8 });
    const samples = [];
    const outputs = [];
    for (let i = 0; i < (refresh ? 9 : 23); i++) {
      const target = address(batch === 1 ? i % 50 : 0, 0);
      const input = String(1_000_000 + i);
      const paste = batch > 1 && {
        kind: "values",
        plan: {
          anchor: target,
          range: { start: target, end: address(batch - 1, 0) },
          values: Array.from({ length: batch }, (_, row) => [1_000_000 + i * batch + row]),
        },
      };
      const start = performance.now();
      const accepted = paste
        ? controller.pasteCells(paste).ok
        : controller.commitCell({ address: target, input: text ? "Item " + input : input });
      const values = [];
      if (formulas) {
        const evaluator = controller.activeSheetEvaluator.value;
        for (let r = 0; r < formulas; r++) values.push(evaluator.getComputedValue(address(r, 200)));
      }
      if (refresh) {
        const active = controller.activeSheet.value;
        const display = snapshot.value;
        assert.equal(display.revision, controller.workbookRevision.value);
        const heights = auto.reconcile({
          cells: display.autoRowHeightCells ?? active.cells,
          getComputedValue: display.evaluator.getComputedValue,
          formatPresentation: (at, cell, value) =>
            getCellValuePresentationForGrid(
              value,
              display.getCellStyle(at),
              "en-US",
              "1900",
              cell.content,
            ),
          getCellStyle: display.getCellStyle,
          columnWidths: active.columnWidths,
          rowCount: cellCount / 200,
          columnCount: 200,
          defaultColumnWidth: active.defaultColumnWidth,
          defaultRowHeight: active.defaultRowHeight,
        });
        values.push(display.contentExtent, [...heights], display.getComputedValue(target));
      }
      const elapsed = performance.now() - start;
      assert.equal(accepted, true);
      if (i >= 2) samples.push(elapsed);
      outputs.push(values);
    }
    const capture = () =>
      digest([
        serializeWorkbook(toRaw(controller.session.workbook)),
        controller.session.history.undoStack,
        controller.session.history.redoStack,
        controller.workbookRevision.value,
      ]);
    const final = capture();
    assert.equal(controller.undo(), true);
    const undone = capture();
    assert.equal(controller.redo(), true);
    const checksum = digest([outputs, final, undone, capture()]);
    app.unmount();
    const median = samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)];
    return { medianMs: +median.toFixed(3), digest: checksum };
  }

  console.log(
    JSON.stringify(
      {
        node: process.version,
        edit: measure(100000),
        formulas: measure(10000, { formulas: 500 }),
        refresh: measure(100000, { refresh: true }),
        textRefresh: measure(100000, { refresh: true, text: true }),
        batch64: measure(20000, { formulas: 5000, batch: 64 }),
        batch65: measure(20000, { formulas: 5000, batch: 65 }),
      },
      null,
      2,
    ),
  );
} finally {
  await vite.close();
}
