# Foundry Profiler

A performance profiling module for **Foundry VTT v13**. It measures where your
world's time and memory actually go — across modules, asset loading, the render
loop, and the JS heap — and surfaces it in a live, in-app dashboard with
JSON/CSV export.

## What it profiles

| Area | What you get | How it's measured |
| --- | --- | --- |
| **Module health score** | A single ranked "which module is bad" leaderboard joining every signal below (jank, errors, steady load, boot cost, deprecations, libWrapper conflicts, footprint, core-compatibility) into a 0-100 score. | Computed on demand over the store + live package metadata. The **Health** tab. |
| **Jank attribution (FPS drops)** | The scripts/packages that caused each slow frame: per-package blocking time, per-frame owner, top invoker, layout-thrash, plus input latency. | **Long Animation Frames API** (`long-animation-frame`), attributing `PerformanceScriptTiming.sourceURL` to `/modules/<id>/` (falls back to `longtask`). The **Jank** tab. |
| **Module / hook timing** | Per-module (and system) time in hooks, per-hook counts/totals/worst, a per-phase startup breakdown, plus slow-listener flagging and a long-frame log. | `Hooks.on` wrapped at load; listeners timed and attributed via the call stack. The **Modules** + **Hooks** tabs. |
| **Document operations** | create/update/delete frequency and update round-trip latency per document type (token moves, chat spam, combat). | A curated set of `pre*`/`*` document hooks; `pre→post` span timing, sample-capped for hot hooks. The **Documents** tab. |
| **Stability** | Errors / warnings per module, recent error log, deprecated-API usage per module, and libWrapper conflicts. | Pass-through wrappers on `console.error/warn`, window `error`/`unhandledrejection`, and `foundry.utils.logCompatibilityWarning`; attributed by stack. Never swallows. The **Stability** tab. |
| **Asset loading** | Every image / audio / video / font / data / script / style load (duration, size, cache status), plus per-scene asset budgets and compendium index load times. | `PerformanceObserver` on `resource` entries; `CompendiumCollection#getIndex` wrap; canvasInit→canvasReady scene window. The **Assets** tab. |
| **Runtime / render** | Live FPS (now / avg / min / max), frame time, optional WebGL draws-per-second. | Sampled from the canvas PIXI ticker (PIXI v7 in v13); draw calls via an opt-in WebGL context wrap. |
| **Memory** | JS heap (used / total / limit) and estimated PIXI texture memory + count, as trend sparklines. | `performance.memory` (Chromium/Electron) and a walk of PIXI's base-texture cache. |
| **dnd5e (opt-in)** | Time spent in `Actor#prepareData`, per-item final-attribute prep, and activity use — the dnd5e-specific stutter sources. | Defensive runtime method wrapping (libWrapper-preferred), gated on `game.system.id === "dnd5e"`. The **System** tab. |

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
- **Profile Jank (Long Animation Frames)** *(default on)* — attribute slow
  frames to the scripts/packages that caused them (the **Jank** tab).
- **Profile Document Operations** *(default on)* / **Document Op Sample Rate** —
  document CRUD timing; the sample rate caps p95 samples/sec for hot hooks.
- **Capture Errors / Warnings** and **Capture Deprecated-API Usage** *(default
  on)* — per-module stability signals; both call-through only, never swallow.
- **Profile Input Latency** *(default on)* — slow click/keydown handlers.
- **Profile Compendium / Scene Load** *(default on)* — pack index + scene budgets.
- **Module Health Score** *(default on)* — the **Health** leaderboard.
- **Profile Game System (dnd5e)** *(default off)* — wraps dnd5e data prep / sheet
  / activity timing; adds per-call overhead, takes effect after reload.
- **Track Async Hook Listeners** *(default off)* — also time the awaited tail of
  async listeners (recorded as separate async slow events).
- **Profile Asset Loading / Runtime / Memory** — toggle each collector.
- **Count WebGL Draw Calls** — opt-in; adds a tiny per-draw cost and takes
  effect after a canvas reload.
- **Sample Interval** — sampling + dashboard refresh cadence (ms).
- **Max Samples Retained** — length of the rolling runtime/memory series.

## Diagnosing FPS drops

1. Open the dashboard and go to the **Jank** tab. Jank attribution (Long
   Animation Frames) is on by default — no setup needed.
2. Reproduce the stutter, then read **Blocking Time by Package**: the package
   whose scripts ate the most frame time is your prime suspect, with its top
   invoker and layout-thrash time. **Recent Long Frames** names an owner per
   spike so you can confirm by timestamp.
3. Open the **Health** tab for the overall "which module is bad" ranking, and
   the **Hooks** tab's **Slow Listener Offenders** for hook-level detail.
4. If the stutter happens during play, check **Documents** (e.g. `updateToken`
   storms while dragging) and **Stability** (a module throwing errors or calling
   removed APIs). On dnd5e, enable **Profile Game System** to see `prepareData`
   cost. The **Hook Load** table (set Hook Profiling Mode to `All`) shows
   steady-state per-hook load.

> Jank attribution needs the `long-animation-frame` API (the v13 desktop client
> and modern Chromium have it). Where it's unavailable the Jank tab falls back to
> `longtask` (spikes without per-package attribution) and says so.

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
