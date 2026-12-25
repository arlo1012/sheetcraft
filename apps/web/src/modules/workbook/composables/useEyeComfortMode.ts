import { ref, watch, type Ref } from "vue";
import { getLocalStorage } from "../../../shared/storage/localStorage";

const STORAGE_KEY = "sheetcraft.eye-comfort.enabled";

function readEnabled(): boolean {
  const storage = getLocalStorage();
  if (!storage) return false;
  try {
    return storage.getItem(STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function useEyeComfortMode(): Ref<boolean> {
  const enabled = ref(readEnabled());
  watch(enabled, (value) => {
    const storage = getLocalStorage();
    if (!storage) return;
    try {
      storage.setItem(STORAGE_KEY, String(value));
    } catch {
      // Keep the toggle usable when browser storage is unavailable.
    }
  });
  return enabled;
}
