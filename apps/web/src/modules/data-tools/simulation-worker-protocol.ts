import type { DataTableRequest, previewDataTable } from "@sheetcraft/core/data-table";
import type { GoalSeekRequest, solveGoalSeek } from "@sheetcraft/core/goal-seek";
import type { PlanningRequest, solvePlanning } from "@sheetcraft/core/planning-solver";
import type { WorkbookSnapshot } from "@sheetcraft/core/serialization";

export type SimulationOperation =
  | { kind: "dataTable"; request: DataTableRequest }
  | { kind: "goalSeek"; request: GoalSeekRequest }
  | { kind: "planning"; request: PlanningRequest };

export type SimulationWorkerRequest = SimulationOperation & {
  id: number;
  workbookSnapshot: WorkbookSnapshot;
};

export type SimulationWorkerResponse = { id: number } & (
  | {
      result:
        | ReturnType<typeof previewDataTable>
        | ReturnType<typeof solveGoalSeek>
        | ReturnType<typeof solvePlanning>;
    }
  | { error: string }
);
