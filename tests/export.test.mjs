import { test } from "node:test";
import assert from "node:assert/strict";
import { csvField, buildCsv } from "../scripts/util/export.js";

test("csvField quotes and escapes only when needed", () => {
  assert.equal(csvField(null), "");
  assert.equal(csvField(undefined), "");
  assert.equal(csvField("plain"), "plain");
  assert.equal(csvField(42), "42");
  assert.equal(csvField("a,b"), '"a,b"');
  assert.equal(csvField('he said "hi"'), '"he said ""hi"""');
  assert.equal(csvField("line1\nline2"), '"line1\nline2"');
});

const sampleSnapshot = {
  meta: { generated: "2026-06-05T00:00:00.000Z", foundryVersion: "13.300", system: "dnd5e" },
  modules: [
    { id: "alpha", label: "Alpha, Inc", type: "module", totalMs: 12.5, hooks: [{}, {}] }
  ],
  assetTotals: [{ category: "image", count: 3, totalMs: 30, totalBytes: 4096 }],
  assets: [
    { name: "map.webp", category: "image", type: "fetch", duration: 10, size: 2048, cached: false, startTime: 5, url: "https://h/map.webp" }
  ]
};

test("buildCsv emits all three sections with headers", () => {
  const csv = buildCsv(sampleSnapshot);
  assert.match(csv, /^# Foundry Profile,2026-06-05/);
  assert.match(csv, /\r\nMODULES\r\nid,label,type,totalMs,hookCount\r\n/);
  assert.match(csv, /\r\nASSET TOTALS\r\ncategory,count,totalMs,totalBytes\r\n/);
  assert.match(csv, /\r\nASSETS\r\nname,category,initiatorType,/);
});

test("buildCsv writes data rows and escapes commas in fields", () => {
  const csv = buildCsv(sampleSnapshot);
  // hookCount is the length of the hooks array (2), label has a comma -> quoted.
  assert.match(csv, /alpha,"Alpha, Inc",module,12.5,2/);
  assert.match(csv, /map\.webp,image,fetch,10,2048,false,5,https:\/\/h\/map\.webp/);
});

test("buildCsv uses CRLF line endings", () => {
  const csv = buildCsv(sampleSnapshot);
  assert.ok(csv.includes("\r\n"));
});
