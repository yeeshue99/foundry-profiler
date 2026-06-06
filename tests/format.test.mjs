import { test } from "node:test";
import assert from "node:assert/strict";
import { fmtMs, fmtBytes, fmtNum, sparkline, stats } from "../scripts/util/format.js";

test("fmtMs formats by magnitude and handles nullish", () => {
  assert.equal(fmtMs(null), "—");
  assert.equal(fmtMs(NaN), "—");
  assert.equal(fmtMs(1.234), "1.23 ms");
  assert.equal(fmtMs(42.5), "42.5 ms");
  assert.equal(fmtMs(250), "250 ms");
  assert.equal(fmtMs(1500), "1.50 s");
});

test("fmtBytes scales through units", () => {
  assert.equal(fmtBytes(null), "—");
  assert.equal(fmtBytes(0), "0 B");
  assert.equal(fmtBytes(512), "512 B");
  assert.equal(fmtBytes(1024), "1.0 KB");
  assert.equal(fmtBytes(1536), "1.5 KB");
  assert.equal(fmtBytes(5 * 1024 * 1024), "5.0 MB");
  assert.equal(fmtBytes(2 * 1024 ** 3), "2.0 GB");
});

test("fmtNum localizes and handles nullish", () => {
  assert.equal(fmtNum(null), "—");
  assert.equal(fmtNum(1234), (1234).toLocaleString());
});

test("stats computes min/max/avg/last and ignores non-finite", () => {
  const s = stats([{ v: 2 }, { v: 4 }, { v: null }, { v: 6 }], (d) => d.v);
  assert.equal(s.min, 2);
  assert.equal(s.max, 6);
  assert.equal(s.avg, 4);
  assert.equal(s.last, 6);
});

test("stats returns nulls for empty series", () => {
  assert.deepEqual(stats([], (d) => d), { min: null, max: null, avg: null, last: null });
});

test("sparkline returns empty svg for <2 points", () => {
  const svg = sparkline([1], (d) => d);
  assert.match(svg, /<svg/);
  assert.doesNotMatch(svg, /<polyline/);
});

test("sparkline plots a polyline with one point per value", () => {
  const svg = sparkline([1, 2, 3, 4], (d) => d);
  assert.match(svg, /<polyline/);
  const points = svg.match(/points="([^"]+)"/)[1].trim().split(/\s+/);
  assert.equal(points.length, 4);
  // Ends with a marker circle at the last value.
  assert.match(svg, /<circle/);
});

test("sparkline handles a flat series without dividing by zero", () => {
  const svg = sparkline([5, 5, 5], (d) => d);
  assert.match(svg, /<polyline/);
  assert.doesNotMatch(svg, /NaN/);
});
