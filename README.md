# Foundry Profiler

A performance profiling module for **Foundry VTT v13**. It measures where your
world's time and memory actually go — across modules, asset loading, the render
loop, and the JS heap — and surfaces it in a live, in-app dashboard with
JSON/CSV export.

## What it profiles

| Area | What you get | How it's measured |
| --- | --- | --- |
| **Module / hook timing** | Per-module (and system/world/core) time spent in lifecycle hooks, with per-hook call counts, totals and worst-case durations. | `Hooks.on` is wrapped at module load; each listener is timed and attributed to its source script via the call stack. |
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

- **Hook Profiling Mode** — `Lifecycle` (default, boot/canvas hooks only),
  `All` (every hook — more overhead), or `Off`.
- **Profile Asset Loading / Runtime / Memory** — toggle each collector.
- **Count WebGL Draw Calls** — opt-in; adds a tiny per-draw cost and takes
  effect after a canvas reload.
- **Sample Interval** — sampling + dashboard refresh cadence (ms).
- **Max Samples Retained** — length of the rolling runtime/memory series.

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
  categorization ([asset.test.mjs](tests/asset.test.mjs)), and CSV building
  ([export.test.mjs](tests/export.test.mjs)). The instrumentation that touches
  Foundry/PIXI/DOM globals is intentionally not unit-tested here.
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
