import { vi } from "vitest";

export function createSortActions() {
  return { sortFilterColumn: vi.fn(), openFilterSort: vi.fn(), sortFilterColumnColor: vi.fn() };
}
