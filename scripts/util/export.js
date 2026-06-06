/** Export the collected profile to JSON or CSV files via a browser download. */

import { store } from "../store.js";

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

function download(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Escape a single CSV field per RFC 4180. */
export function csvField(value) {
  if (value == null) return "";
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows) {
  return rows.map((r) => r.map(csvField).join(",")).join("\r\n");
}

/**
 * Build a multi-section CSV string from a store snapshot: modules, asset
 * totals, and asset detail. Pure — takes the snapshot, returns a string.
 * @param {object} snapshot  Result of `store.snapshot()`.
 * @returns {string}
 */
export function buildCsv(snapshot) {
  const rows = [];

  rows.push(["# Foundry Profile", snapshot.meta.generated]);
  rows.push(["# Foundry", snapshot.meta.foundryVersion, "System", snapshot.meta.system]);
  rows.push([]);

  rows.push(["MODULES"]);
  rows.push(["id", "label", "type", "totalMs", "hookCount"]);
  for (const m of snapshot.modules) {
    rows.push([m.id, m.label, m.type, m.totalMs, m.hooks.length]);
  }
  rows.push([]);

  rows.push(["ASSET TOTALS"]);
  rows.push(["category", "count", "totalMs", "totalBytes"]);
  for (const t of snapshot.assetTotals) {
    rows.push([t.category, t.count, t.totalMs, t.totalBytes]);
  }
  rows.push([]);

  rows.push(["ASSETS"]);
  rows.push(["name", "category", "initiatorType", "durationMs", "bytes", "cached", "startTimeMs", "url"]);
  for (const a of snapshot.assets) {
    rows.push([a.name, a.category, a.type, a.duration, a.size, a.cached, a.startTime, a.url]);
  }

  return toCsv(rows);
}

export function exportJSON() {
  const data = JSON.stringify(store.snapshot(), null, 2);
  download(data, `foundry-profile-${stamp()}.json`, "application/json");
}

export function exportCSV() {
  download(buildCsv(store.snapshot()), `foundry-profile-${stamp()}.csv`, "text/csv");
}
