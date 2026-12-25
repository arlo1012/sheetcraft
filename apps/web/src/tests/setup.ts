import { enUS } from "../app/i18n/messages/en-US";
import { zhCN } from "../app/i18n/messages/zh-CN";
import { seedLocaleMessagesForTests } from "../shared/i18n";

function createMemoryStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear() {
      entries.clear();
    },
    getItem(key: string) {
      return entries.has(String(key)) ? entries.get(String(key))! : null;
    },
    key(index: number) {
      return [...entries.keys()][index] ?? null;
    },
    removeItem(key: string) {
      entries.delete(String(key));
    },
    setItem(key: string, value: string) {
      entries.set(String(key), String(value));
    },
  };
}

// Node 26 shadows happy-dom's localStorage with an experimental global that is undefined
// without --localstorage-file and rejects spies on its prototype. Always ensure a standard
// configurable Storage exists for Vitest suites under Node.
if (
  typeof globalThis.localStorage?.getItem !== "function" ||
  (typeof window !== "undefined" &&
    typeof window.localStorage?.getItem === "function" &&
    globalThis.localStorage !== window.localStorage)
) {
  const backing =
    typeof window !== "undefined" && typeof window.localStorage?.getItem === "function"
      ? window.localStorage
      : createMemoryStorage();
  Object.defineProperty(globalThis, "localStorage", {
    value: backing,
    configurable: true,
    writable: true,
  });
}

seedLocaleMessagesForTests("en-US", enUS);
seedLocaleMessagesForTests("zh-CN", zhCN);
