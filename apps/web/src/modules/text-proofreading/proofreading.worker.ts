/// <reference lib="webworker" />
import { parseDictionary, scanWords } from "./proofreading";

const port = self as unknown as DedicatedWorkerGlobalScope;
port.onmessage = ({ data }) => {
  try {
    const result = scanWords(data.cells, parseDictionary(data.dictionary));
    port.postMessage({ id: data.id, result });
  } catch {
    port.postMessage({ id: data.id, error: true });
  }
};
