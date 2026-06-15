/**
 * Per-module health score — a single ranked "which module is bad" leaderboard.
 *
 * Joins every signal the profiler collects (boot cost, steady-state hook load,
 * LoAF blocking time, errors, deprecations, libWrapper conflicts, registration
 * footprint, and core-compatibility) into normalized 0-100 sub-scores and a
 * weighted composite where HIGHER = more concerning. Pure read over the store +
 * live `game`; computed on demand by the dashboard.
 */

import { LIFECYCLE_HOOKS } from "./store.js";

const WEIGHTS = { jank: 0.3, errors: 0.2, steady: 0.15, boot: 0.1, deprecations: 0.1, conflicts: 0.1, surface: 0.05 };

const clamp = (v) => Math.max(0, Math.min(100, Math.round(v)));

function major(version) {
  const n = parseInt(String(version ?? ""), 10);
  return Number.isFinite(n) ? n : null;
}

/** Settings registered per namespace (module/system id). */
function countSettings() {
  const counts = new Map();
  try {
    for (const key of game.settings?.settings?.keys?.() ?? []) {
      const ns = String(key).split(".")[0];
      counts.set(ns, (counts.get(ns) || 0) + 1);
    }
  } catch {
    /* ignore */
  }
  return counts;
}

function packageMeta(id, type) {
  const out = { version: null, verified: null, outOfRange: false };
  try {
    const pkg = type === "system" ? game.system : game.modules?.get(id);
    if (!pkg) return out;
    out.version = pkg.version ?? null;
    out.verified = pkg.compatibility?.verified ?? null;
    const gv = game.version;
    const isNewer = globalThis.foundry?.utils?.isNewerVersion;
    const max = pkg.compatibility?.maximum;
    if (max && isNewer?.(gv, max)) out.outOfRange = true;
    const vMaj = major(out.verified);
    const gMaj = major(gv);
    if (vMaj != null && gMaj != null && vMaj < gMaj) out.outOfRange = true;
  } catch {
    /* ignore */
  }
  return out;
}

export function computeHealth(store) {
  const sessionSec = Math.max(store.elapsed() / 1000, 1e-6);

  // Collect every package id we have any signal for, plus active packages.
  const ids = new Map();
  const add = (id, type) => {
    if (!ids.has(id)) ids.set(id, type);
  };
  try {
    for (const m of game.modules?.filter?.((m) => m.active) ?? []) add(m.id, "module");
    if (game.system?.id) add(game.system.id, "system");
  } catch {
    /* ignore */
  }
  for (const [id, m] of store.modules) add(id, m.type);
  for (const [id, p] of store.loaf.packages) add(id, p.type);
  for (const [id, e] of store.errors.perModule) add(id, e.type);

  const settingsByNs = countSettings();
  const rows = [];

  for (const [id, type] of ids) {
    const mod = store.modules.get(id);
    let bootMs = 0;
    let steadyMs = 0;
    let hookCount = 0;
    if (mod) {
      for (const [hook, d] of mod.hooks) {
        hookCount++;
        if (LIFECYCLE_HOOKS.has(hook)) bootMs += d.totalMs;
        else steadyMs += d.totalMs;
      }
    }
    const loafMs = store.loaf.packages.get(id)?.scriptMs ?? 0;
    const err = store.errors.perModule.get(id);
    const errors = err?.error ?? 0;
    const warns = err?.warn ?? 0;
    let deps = 0;
    for (const d of store.deprecations.values()) if (d.id === id) deps += d.count;
    let conflicts = 0;
    for (const c of store.libwrapper.conflicts) if (c.module === id || c.conflicting === id) conflicts++;
    const settings = settingsByNs.get(id) ?? 0;

    const steadyPerSec = steadyMs / sessionSec;
    const loafPerSec = loafMs / sessionSec;

    const sub = {
      jank: clamp(loafPerSec * 2),
      steady: clamp(steadyPerSec * 2),
      boot: clamp(bootMs / 5),
      errors: clamp(errors * 20 + warns * 5),
      deprecations: clamp(deps * 10),
      conflicts: clamp(conflicts * 25),
      surface: clamp(hookCount * 3 + settings)
    };
    const score = clamp(
      sub.jank * WEIGHTS.jank +
        sub.errors * WEIGHTS.errors +
        sub.steady * WEIGHTS.steady +
        sub.boot * WEIGHTS.boot +
        sub.deprecations * WEIGHTS.deprecations +
        sub.conflicts * WEIGHTS.conflicts +
        sub.surface * WEIGHTS.surface
    );

    const meta = packageMeta(id, type);
    const flags = [];
    if (meta.outOfRange) flags.push(`untested on core ${game?.version ?? ""}`.trim());
    if (conflicts) flags.push(`${conflicts} libWrapper conflict(s)`);
    if (errors) flags.push(`${errors} error(s)`);
    if (deps) flags.push(`${deps} deprecated call(s)`);
    if (loafPerSec >= 5) flags.push("high jank");

    rows.push({
      id,
      type,
      label: store.moduleLabel({ id, type }),
      score,
      sub,
      version: meta.version,
      verified: meta.verified,
      outOfRange: meta.outOfRange,
      flags,
      signals: { bootMs, steadyPerSec, loafMs, loafPerSec, errors, warns, deps, conflicts, hookCount, settings }
    });
  }

  rows.sort((a, b) => b.score - a.score);
  return { sessionSec, weights: WEIGHTS, rows };
}
