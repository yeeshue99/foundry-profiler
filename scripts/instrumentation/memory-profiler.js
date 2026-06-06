/**
 * Memory profiling.
 *
 * - JS heap: `performance.memory` (available in Chromium/Electron, which is
 *   what the Foundry desktop client and most browsers run on; null elsewhere,
 *   e.g. Firefox).
 * - GPU texture memory: estimated from PIXI's base-texture cache as
 *   width * height * 4 bytes per texture. This is an upper-bound-ish estimate
 *   and ignores compression/mipmaps, but tracks usage trends well.
 */

import { store } from "../store.js";

let sampleTimer = null;

function textureMemory() {
  let bytes = 0;
  let count = 0;
  const cache = globalThis.PIXI?.utils?.BaseTextureCache;
  if (cache) {
    for (const key in cache) {
      const bt = cache[key];
      if (!bt) continue;
      const w = bt.realWidth || bt.width || 0;
      const h = bt.realHeight || bt.height || 0;
      bytes += w * h * 4;
      count++;
    }
  }
  return { bytes, count };
}

function sample() {
  if (!store.config.enableMemory) return;
  const mem = performance.memory;
  const tex = textureMemory();
  store.pushMemory({
    t: Number(store.elapsed().toFixed(1)),
    used: mem?.usedJSHeapSize ?? null,
    total: mem?.totalJSHeapSize ?? null,
    limit: mem?.jsHeapSizeLimit ?? null,
    texBytes: tex.bytes,
    texCount: tex.count
  });
}

function start() {
  if (sampleTimer) clearInterval(sampleTimer);
  sampleTimer = setInterval(sample, store.config.sampleInterval);
  sample();
}

export function installMemoryProfiler() {
  Hooks.once("ready", start);
}

/** Re-read the sample interval after a settings change. */
export function restartMemorySampler() {
  if (sampleTimer) {
    clearInterval(sampleTimer);
    sampleTimer = null;
  }
  start();
}
