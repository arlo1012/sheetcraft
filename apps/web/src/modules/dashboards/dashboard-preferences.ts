import { getLocalStorage } from "../../shared/storage/localStorage";

const SKIP_CREATE_KEY = "sheetcraft.dashboard.skip-create";
const SNAPSHOT_KEY = "sheetcraft.dashboard.snapshot";

export type DashboardPreferences = {
  skipCreate: boolean;
  defaultSnapshot: boolean;
};

export function readDashboardPreferences(): DashboardPreferences {
  const storage = getLocalStorage();
  if (!storage) return { skipCreate: false, defaultSnapshot: true };
  try {
    return {
      skipCreate: storage.getItem(SKIP_CREATE_KEY) === "1",
      defaultSnapshot: storage.getItem(SNAPSHOT_KEY) !== "0",
    };
  } catch {
    return { skipCreate: false, defaultSnapshot: true };
  }
}

export function writeDashboardPreferences(patch: Partial<DashboardPreferences>): boolean {
  const storage = getLocalStorage();
  if (!storage) return false;
  try {
    if (patch.skipCreate !== undefined)
      storage.setItem(SKIP_CREATE_KEY, patch.skipCreate ? "1" : "0");
    if (patch.defaultSnapshot !== undefined)
      storage.setItem(SNAPSHOT_KEY, patch.defaultSnapshot ? "1" : "0");
    return true;
  } catch {
    return false;
  }
}
