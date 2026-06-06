/**
 * Runtime render profiling: FPS, frame time and (optional) WebGL draw calls.
 *
 * FPS / frame time are read from the canvas PIXI ticker. Draw calls are counted
 * by wrapping the WebGL context's draw* methods with a monotonic counter; the
 * sampler converts the delta into draws-per-second. Draw-call counting is
 * opt-in (it adds a tiny cost to every GL draw) and the wrap is gated on the
 * config flag so it can be toggled without reloading.
 */

import { store } from "../store.js";

let sampleTimer = null;
let glPatched = false;
let frameCbAdded = false;
// Skip a couple of frames after the tab regains focus: the first rAF tick
// after the page was hidden reports a huge elapsedMS that is not real jank.
let skipFrames = 0;

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) skipFrames = 2;
  });
}

/** Per-frame callback: flag frames that took longer than the threshold. */
function onFrame() {
  if (!store.config.flagLongFrames) return;
  const ticker = canvas?.app?.ticker;
  if (!ticker) return;
  if (skipFrames > 0) {
    skipFrames--;
    return;
  }
  const ms = ticker.elapsedMS ?? ticker.deltaMS ?? 0;
  // Ignore absurd gaps (tab switches, breakpoints) that slip past the skip.
  if (ms >= store.config.longFrameThreshold && ms <= 2000) store.recordLongFrame(ms);
}

function patchGL(app) {
  if (glPatched) return;
  const gl = app?.renderer?.gl;
  if (!gl) return;

  const wrap = (name) => {
    const orig = gl[name];
    if (typeof orig !== "function") return;
    gl[name] = function profiledDraw(...args) {
      if (store.config.enableDrawCalls) store.frame.drawCallsTotal++;
      return orig.apply(this, args);
    };
  };
  ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"].forEach(wrap);
  glPatched = true;
}

function sample() {
  if (!store.config.enableRuntime) return;
  const app = canvas?.app;
  if (!app?.ticker) return;

  const now = performance.now();
  const dtSec = Math.max((now - store.frame.lastSampleT) / 1000, 1e-6);
  const draws = store.frame.drawCallsTotal - store.frame.lastDrawSample;
  store.frame.lastDrawSample = store.frame.drawCallsTotal;
  store.frame.lastSampleT = now;

  store.pushRuntime({
    t: Number(store.elapsed().toFixed(1)),
    fps: Math.round(app.ticker.FPS),
    frameMs: Number((app.ticker.elapsedMS ?? app.ticker.deltaMS ?? 0).toFixed(2)),
    drawsPerSec: store.config.enableDrawCalls ? Math.round(draws / dtSec) : null
  });
}

function start() {
  const app = canvas?.app;
  if (!app) return;
  if (store.config.enableDrawCalls) patchGL(app);

  // The PIXI application (and its ticker) persists across scene changes, so
  // the per-frame long-frame callback only needs to be added once.
  if (!frameCbAdded && app.ticker) {
    app.ticker.add(onFrame);
    frameCbAdded = true;
  }

  if (sampleTimer) clearInterval(sampleTimer);
  store.frame.lastSampleT = performance.now();
  store.frame.lastDrawSample = store.frame.drawCallsTotal;
  sampleTimer = setInterval(sample, store.config.sampleInterval);
}

export function installRuntimeProfiler() {
  // Canvas may already be ready by the time we register; cover both cases.
  Hooks.on("canvasReady", start);
  if (canvas?.ready) start();
}

/** Re-read the sample interval after a settings change. */
export function restartRuntimeSampler() {
  if (sampleTimer) {
    clearInterval(sampleTimer);
    sampleTimer = null;
  }
  start();
}
