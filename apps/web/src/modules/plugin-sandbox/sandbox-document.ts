import {
  MAX_SELECTION_NUMBERS,
  PLUGIN_PROTOCOL_VERSION,
  SELECTION_PLUGIN_METRICS,
} from "./manifest";

import INTERPRETER from "./interpreter.js?raw";

export function createSandboxDocument(nonce: string, parentOrigin: string): string {
  if (
    !/^[a-f0-9]{32}$/u.test(nonce) ||
    !/^https?:\/\/[a-z0-9.:[\]-]+$/iu.test(parentOrigin) ||
    new URL(parentOrigin).origin !== parentOrigin
  )
    throw new TypeError("Invalid plug-in interpreter document parameters.");
  const policy = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "script-src-attr 'none'",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "worker-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
  ].join("; ");
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><script nonce="${nonce}" data-version="${PLUGIN_PROTOCOL_VERSION}" data-limit="${MAX_SELECTION_NUMBERS}" data-metrics="${SELECTION_PLUGIN_METRICS.join(",")}" data-parent-origin="${parentOrigin}">${INTERPRETER}</script>`;
}
