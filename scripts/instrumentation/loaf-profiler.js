/**
 * Long Animation Frames (LoAF) profiling — the highest-value FPS-drop signal.
 *
 * A "long animation frame" is any frame whose rendering work exceeded ~50ms.
 * Unlike the ticker-based long-frame detector (which only knows a frame was
 * slow), LoAF reports the individual SCRIPTS that ran during the frame, each
 * with a `sourceURL`. For Foundry that URL contains `/modules/<id>/` or
 * `/systems/<id>/`, so we can attribute the jank to a specific package and name
 * an owner for every long frame.
 *
 * Requires Chromium ~123+ (the v13 desktop client's Electron is new enough).
 * Where `long-animation-frame` is unavailable we fall back to `longtask`, which
 * still records the spike but cannot attribute it to a package (owner =
 * "unknown"). Where neither exists, this is a no-op.
 *
 * Installed at import time so buffered entries from early boot are captured.
 */

import { store } from "../store.js";
import { attributeUrl } from "../util/attribution.js";

let observer = null;

function supports(type) {
  try {
    return PerformanceObserver.supportedEntryTypes?.includes(type);
  } catch {
    return false;
  }
}

/** Build a short, safe invoker label from a PerformanceScriptTiming. */
function invokerLabel(script) {
  const fn = script.sourceFunctionName || script.invoker || script.name || "";
  const kind = script.invokerType ? `${script.invokerType}:` : "";
  return `${kind}${fn}`.slice(0, 120);
}

function handleLoaf(entry) {
  const scripts = [];
  for (const s of entry.scripts ?? []) {
    const src = attributeUrl(s.sourceURL) ?? { id: "unknown", type: "unknown" };
    scripts.push({
      id: src.id,
      type: src.type,
      duration: s.duration || 0,
      forced: s.forcedStyleAndLayoutDuration || 0,
      fn: invokerLabel(s)
    });
  }
  // Style/layout time at the end of the frame (rendering, not script).
  const layoutMs = entry.styleAndLayoutStart
    ? Math.max(0, entry.startTime + entry.duration - entry.styleAndLayoutStart)
    : 0;
  store.recordLoaf({
    t: Math.max(0, entry.startTime - store.startTime),
    duration: entry.duration,
    blockingDuration: entry.blockingDuration || 0,
    layoutMs,
    scripts
  });
}

/** longtask fallback: record the spike with no per-script attribution. */
function handleLongTask(entry) {
  store.recordLoaf({
    t: Math.max(0, entry.startTime - store.startTime),
    duration: entry.duration,
    blockingDuration: Math.max(0, entry.duration - 50),
    layoutMs: 0,
    scripts: []
  });
}

export function installLoafProfiler() {
  if (observer) return;

  if (supports("long-animation-frame")) {
    store.loaf.supported = true;
    store.loaf.mode = "loaf";
    observer = new PerformanceObserver((list) => {
      if (!store.config.enableLoaf) return;
      for (const entry of list.getEntries()) handleLoaf(entry);
    });
    try {
      observer.observe({ type: "long-animation-frame", buffered: true });
    } catch {
      observer.observe({ entryTypes: ["long-animation-frame"] });
    }
    return;
  }

  if (supports("longtask")) {
    store.loaf.supported = true;
    store.loaf.mode = "longtask";
    observer = new PerformanceObserver((list) => {
      if (!store.config.enableLoaf) return;
      for (const entry of list.getEntries()) handleLongTask(entry);
    });
    try {
      observer.observe({ type: "longtask", buffered: true });
    } catch {
      observer.observe({ entryTypes: ["longtask"] });
    }
    return;
  }

  store.loaf.supported = false;
  store.loaf.mode = "none";
}
