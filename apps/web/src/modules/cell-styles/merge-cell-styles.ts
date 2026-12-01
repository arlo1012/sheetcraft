import {
  cloneCellStyleDefinition as cloneDefinition,
  type CellStyleDefinition,
} from "@sheetcraft/core/cell-styles";
import { createWorkbookXlsxWorker, runXlsxWorker } from "../workbook-xlsx/workbookXlsxWorker";
import { readWorkbookFile } from "../workbook-persistence/workbookJsonTransfer";

export function cloneCellStyleDefinition(style: CellStyleDefinition): CellStyleDefinition {
  return cloneDefinition(style);
}

export function mergeCellStyleDefinitions(
  existing: readonly CellStyleDefinition[],
  incoming: readonly CellStyleDefinition[],
  replaceExisting: boolean,
  createId: () => string,
): CellStyleDefinition[] {
  const next = existing.map(cloneCellStyleDefinition);
  const byName = new Map(
    next.map((style, index) => [style.name.trim().toLocaleLowerCase(), index]),
  );
  const usedIds = new Set(next.map((style) => style.id));

  for (const source of incoming) {
    const style = cloneCellStyleDefinition(source);
    const name = style.name.trim().toLocaleLowerCase();
    const currentIndex = byName.get(name);
    if (currentIndex !== undefined) {
      if (replaceExisting) {
        const current = next[currentIndex]!;
        next[currentIndex] = { ...style, id: current.id };
      }
      continue;
    }

    if (usedIds.has(style.id)) {
      let id = createId();
      while (usedIds.has(id)) id = createId();
      style.id = id;
    }
    usedIds.add(style.id);
    byName.set(name, next.length);
    next.push(style);
  }
  return next;
}

function isXlsx(file: Pick<File, "name" | "type">): boolean {
  return (
    file.name.toLocaleLowerCase().endsWith(".xlsx") ||
    file.type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
}

export async function readCellStylesFile(
  file: Pick<File, "name" | "type" | "text" | "arrayBuffer">,
): Promise<CellStyleDefinition[]> {
  if (isXlsx(file)) {
    return (await readXlsxCellStyles(file)).map(cloneCellStyleDefinition);
  }
  const workbook = await readWorkbookFile(file);
  return (workbook.cellStyles ?? []).map(cloneCellStyleDefinition);
}

let nextWorkerRequestId = 0;

async function readXlsxCellStyles(
  file: Pick<File, "arrayBuffer">,
): Promise<readonly CellStyleDefinition[]> {
  // Decode XLSX files inside the dedicated XLSX worker so @sheetcraft/xlsx-io stays out of the main bundle.
  const bytes = await file.arrayBuffer();
  const response = await runXlsxWorker(
    createWorkbookXlsxWorker,
    { id: `cell-styles-${++nextWorkerRequestId}`, type: "decode", bytes },
    { timeoutMs: 60_000 },
  );
  if (response.type !== "decode") return [];
  return response.snapshot.cellStyles ?? [];
}
