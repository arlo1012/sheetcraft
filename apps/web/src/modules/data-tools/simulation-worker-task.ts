import { previewDataTable } from "@sheetcraft/core/data-table";
import { solveGoalSeek } from "@sheetcraft/core/goal-seek";
import { solvePlanning } from "@sheetcraft/core/planning-solver";
import { deserializeWorkbook } from "@sheetcraft/core/serialization";
import type { SimulationWorkerRequest } from "./simulation-worker-protocol";

export function runSimulationTask({ kind, workbookSnapshot, request }: SimulationWorkerRequest) {
  const workbook = deserializeWorkbook(workbookSnapshot);
  switch (kind) {
    case "dataTable":
      return previewDataTable(workbook, request);
    case "goalSeek":
      return solveGoalSeek(workbook, request);
    case "planning":
      return solvePlanning(workbook, request);
  }
}
