import { beforeAll, describe, expect, test, vi } from "vitest";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import {
  createWorkbook,
  createWorkbookEvaluator,
  getActiveSheet,
  setCellContent,
  setCellValue,
} from "@sheetcraft/core/workbook";
import { createAppI18n, loadLocaleMessages } from "../../shared/i18n";
import { DEFAULT_ERROR_CHECK_SETTINGS } from "../../modules/data-tools/duplicate-error-preferences";
import { useDuplicateErrorChecks } from "../../modules/data-tools/useDuplicateErrorChecks";
import {
  ERROR_CHECK_KIND_TO_SETTING,
  collectSheetErrorIssues,
  getSpillObstructingCells,
  getSpillObstructingRanges,
  pickPrimaryErrorCheckKind,
} from "../../modules/data-tools/error-check-rules";
import { describeCellErrorCheck } from "../../modules/data-tools/error-check-descriptions";

beforeAll(async () => {
  await Promise.all([loadLocaleMessages("en-US"), loadLocaleMessages("zh-CN")]);
});

function createSpillBlockedWorkbook() {
  const workbook = createWorkbook({ idFactory: createSequentialIdFactory(), sheetName: "Sheet1" });
  const sheet = getActiveSheet(workbook);
  setCellContent(
    sheet,
    { row: 0, column: 0 },
    { kind: "formula", formula: { source: "=SEQUENCE(3)" } },
  );
  setCellValue(sheet, { row: 1, column: 0 }, "blocker-1");
  setCellValue(sheet, { row: 2, column: 0 }, 99);
  const evaluator = createWorkbookEvaluator(workbook, sheet.id);
  return { workbook, sheet, evaluator };
}

describe("#SPILL! error check rule and obstructing cell quick action", () => {
  test("detects spill-error ahead of generic formula-error and resolves obstructing cells", () => {
    const { workbook, sheet, evaluator } = createSpillBlockedWorkbook();
    const issues = collectSheetErrorIssues(workbook, sheet, evaluator);
    const a1Issues = issues.filter(
      (issue) => issue.address.row === 0 && issue.address.column === 0,
    );
    expect(a1Issues.some((issue) => issue.kind === "spill-error")).toBe(true);
    expect(pickPrimaryErrorCheckKind(a1Issues)).toBe("spill-error");
    expect(ERROR_CHECK_KIND_TO_SETTING["spill-error"]).toBe("formulaError");

    const blockers = getSpillObstructingCells(evaluator, { row: 0, column: 0 });
    expect(blockers).toEqual([
      { row: 1, column: 0 },
      { row: 2, column: 0 },
    ]);
    expect(getSpillObstructingRanges(evaluator, { row: 0, column: 0 })).toEqual([
      { start: { row: 1, column: 0 }, end: { row: 1, column: 0 } },
      { start: { row: 2, column: 0 }, end: { row: 2, column: 0 } },
    ]);

    const checks = useDuplicateErrorChecks({
      getWorkbook: () => workbook,
      getSheet: () => sheet,
      getEvaluator: () => evaluator,
      getRevision: () => 0,
    });
    expect(checks.getAllErrorKinds().get("0:0")).toBe("spill-error");
    checks.applySettings({ ...DEFAULT_ERROR_CHECK_SETTINGS, formulaError: false });
    expect(checks.gridErrorCells.value.has("0:0")).toBe(false);
  });

  test("describes #SPILL! error and exposes Select obstructing cells action", () => {
    const { evaluator } = createSpillBlockedWorkbook();
    const spillRegion = evaluator.getSpillRegion?.({ row: 0, column: 0 });
    expect(spillRegion?.status).toBe("spill-error");

    const selectObstructingCells = vi.fn();
    const i18n = createAppI18n("en-US");
    const description = describeCellErrorCheck(
      "spill-error",
      (key) => i18n.global.t(key),
      {
        trimActiveSpaces: vi.fn(),
        recalculateWorkbook: vi.fn(),
        selectObstructingCells,
      },
      { locale: "en-US", spillRegion },
    );

    expect(description?.label).toContain("#SPILL!");
    expect(description?.quickAction?.id).toBe("select-obstructing-cells");
    expect(description?.quickAction?.label).toBe("Select obstructing cells");
    description?.quickAction?.run();
    expect(selectObstructingCells).toHaveBeenCalledWith([
      { row: 1, column: 0 },
      { row: 2, column: 0 },
    ]);

    const zhI18n = createAppI18n("zh-CN");
    const zhDescription = describeCellErrorCheck(
      "spill-error",
      (key) => zhI18n.global.t(key),
      {
        trimActiveSpaces: vi.fn(),
        recalculateWorkbook: vi.fn(),
        selectObstructingCells,
      },
      { locale: "zh-CN", spillRegion },
    );
    expect(zhDescription?.quickAction?.label).toBe("选择阻塞单元格");

    const edgeDescription = describeCellErrorCheck(
      "spill-error",
      (key) => i18n.global.t(key),
      {
        trimActiveSpaces: vi.fn(),
        recalculateWorkbook: vi.fn(),
        selectObstructingCells,
      },
      {
        locale: "en-US",
        spillRegion: {
          root: { row: 0, column: 0 },
          range: { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
          status: "spill-error",
          reason: "edge",
        },
      },
    );
    expect(edgeDescription?.quickAction).toBeUndefined();
  });
});
