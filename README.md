# Foundry Profiler

A performance profiling module for **Foundry VTT v13**. It measures where your
world's time and memory actually go — across modules, asset loading, the render
loop, and the JS heap — and surfaces it in a live, in-app dashboard with
JSON/CSV export.

## What it profiles

| Area | What you get | How it's measured |
| --- | --- | --- |
| **Module / hook timing** | Per-module (and system/world/core) time spent in lifecycle hooks, with per-hook call counts, totals and worst-case durations. | `Hooks.on` is wrapped at module load; each listener is timed and attributed to its source script via the call stack. |
| **Hook diagnostics (FPS drops)** | Flags any hook listener that exceeds a threshold (default 16ms ≈ one frame), grouped by offending source+hook and as a timestamped log; plus a long-frame log and a cumulative per-hook load table (calls/s, avg, max, ms/s). | Every listener is timed; slow ones are logged independent of the aggregation mode. Long frames come from a per-frame ticker check. Correlate frame spikes with slow listeners by timestamp. |
| **Asset loading** | Every image / audio / video / font / data / script / style load, with duration, size and cache status, aggregated by category and ranked by slowest. | A `PerformanceObserver` on `resource` entries (with buffered replay), so it captures loads from any code path. |
| **Runtime / render** | Live FPS (now / avg / min / max), frame time, and optional WebGL draws-per-second. | Sampled from the canvas PIXI ticker; draw calls via an opt-in WebGL context wrap. |
| **Memory** | JS heap (used / total / limit) and estimated PIXI texture memory + texture count, both as trend sparklines. | `performance.memory` (Chromium/Electron) and a walk of PIXI's base-texture cache. |

## Opening the dashboard

Any of:

- Press **Ctrl + Shift + P** (rebindable in *Configure Controls*).
- *Game Settings → Configure Settings → Foundry Profiler → **Open Dashboard***.
- The **Profiler** button in the scene controls (best-effort).
- From a macro / console: `game.modules.get("foundry-profiler").api.open()`.

The dashboard refreshes on the configured sample interval. Use **Pause** to
freeze it, **Reset** to clear collected samples, and **JSON** / **CSV** to
export the current profile.

## API

`game.modules.get("foundry-profiler").api` (also `globalThis.FoundryProfiler`):

```js
const api = game.modules.get("foundry-profiler").api;
api.open();              // open the dashboard
api.reset();             // clear collected data
const data = api.snapshot(); // serializable profile object
api.store;               // live ProfilerStore (advanced)
```

## Settings

- **Hook Profiling Mode** — aggregation scope for the per-module/hook tables:
  `Lifecycle` (default, boot/canvas hooks only), `All` (every hook — more
  overhead), or `Off`.
- **Flag Slow Hook Listeners** *(default on)* — log listeners slower than the
  threshold, with source + timestamp. Works regardless of the aggregation mode,
  so it catches runtime hooks even in `Lifecycle`. The main tool for FPS-drop
  diagnosis (see the **Hooks** tab).
- **Slow Listener Threshold (ms)** — default 16 (≈ one frame at 60fps).
- **Flag Long Frames** *(default on)* / **Long Frame Threshold (ms)** — log
  render-frame spikes (default 50ms) to correlate with slow listeners by time.
- **Profile Asset Loading / Runtime / Memory** — toggle each collector.
- **Count WebGL Draw Calls** — opt-in; adds a tiny per-draw cost and takes
  effect after a canvas reload.
- **Sample Interval** — sampling + dashboard refresh cadence (ms).
- **Max Samples Retained** — length of the rolling runtime/memory series.

## Diagnosing FPS drops

1. Open the dashboard and go to the **Hooks** tab. Slow-listener flagging is on
   by default, so no setup is needed.
2. Reproduce the stutter, then read **Slow Listener Offenders** — listeners that
   blew the frame budget, grouped by source + hook (worst/avg/count). This points
   straight at the module and hook responsible.
3. Cross-reference **Recent Slow Listener Events** and **Long Frames** by their
   timestamps: a frame spike at time *t* next to a slow listener at *t* is your
   culprit.
4. For a fuller picture of high-frequency runtime hooks, set **Hook Profiling
   Mode** to `All` and check the **Hook Load** table (sort is by cumulative time;
   `Calls/s` × `Avg` ≈ steady main-thread load). Lower the **Slow Listener
   Threshold** to catch smaller, frequent stalls.

## Notes & limitations

- **Load order matters for module timing.** Hook listeners registered *before*
  this module's script runs cannot be attributed and are not counted. To capture
  the most, ensure the module loads early (it installs its instrumentation at
  import time). For a complete module-init picture, reload the world with the
  module already enabled.
- **JS heap requires Chromium/Electron.** `performance.memory` is unavailable in
  Firefox; texture memory is still tracked there.
- **Texture memory is an estimate** (`width × height × 4 bytes`), ignoring
  compression and mipmaps — good for trends, not exact GPU accounting.
- The profiler itself has a cost. Keep `All`-hook mode and draw-call counting off
  for normal play; enable them when actively investigating.

## Install (manual)

Copy this folder into your Foundry `Data/modules/` directory as
`foundry-profiler`, then enable it in your world. Requires Foundry VTT v13.

## Development

Requires Node 18+. There are no runtime dependencies; tooling uses only Node
built-ins.

```bash
npm test       # run the unit tests (node --test) for the pure helpers
npm run package  # build dist/module.zip + dist/module.json
```

- **Tests** live in [`tests/`](tests/) and cover the pure, browser-free helpers:
  formatting/sparklines ([format.test.mjs](tests/format.test.mjs)), asset
  categorization ([asset.test.mjs](tests/asset.test.mjs)), CSV building
  ([export.test.mjs](tests/export.test.mjs)), and the store's hook
  diagnostics/aggregation logic ([store.test.mjs](tests/store.test.mjs)). The
  instrumentation that touches Foundry/PIXI/DOM globals is intentionally not
  unit-tested here.
- **Packaging** is a self-contained, dependency-free ZIP writer
  ([tools/package.mjs](tools/package.mjs)) that always emits forward-slash entry
  names so archives extract correctly on every platform.
- **Releases** are automated by [.github/workflows/release.yml](.github/workflows/release.yml):
  publish a GitHub Release tagged `vX.Y.Z` and it runs tests, stamps the version
  and download URL into `module.json`, packages, and uploads `module.json` +
  `module.zip` to the release. The committed `manifest` URL points at
  `releases/latest`, so Foundry update checks always resolve to the newest
  release.

## License

MIT
