import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

// The handoff manifest pins the published artifacts, including their original whitespace.
test("the October handoff still matches all published artifact digests", () => {
  const base = new URL("../../docs/handoff/2026-10-10/", import.meta.url);
  const root = new URL("evidence/", base);
  const { entries } = JSON.parse(readFileSync(new URL("evidence-manifest.json", base), "utf8"));
  assert.equal(entries.length, 56);
  assert.equal(new Set(entries.map((row) => row.path)).size, entries.length);
  for (const { path, publishedBytes, publishedSha256 } of entries) {
    const file = new URL(path, base);
    assert.ok(file.href.startsWith(root.href), path);
    const data = readFileSync(file);
    assert.equal(data.length, publishedBytes, path);
    assert.equal(createHash("sha256").update(data).digest("hex"), publishedSha256, path);
  }
});
