/**
 * Central data store for Foundry Profiler.
 *
 * A single shared singleton (`store`) that every instrumentation module writes
 * into and the dashboard reads from. Kept dependency-free so it can be imported
 * at module load time, before `game`/`canvas` exist.
 */

export const MODULE_ID = "foundry-profiler";

/**
 * Hooks that are timed per-listener when `hookProfileMode === "lifecycle"`.
 * These fire a small number of times and are where most module setup cost lives.
 */
export const LIFECYCLE_HOOKS = new Set([
  "init",
  "i18nInit",
  "setup",
  "ready",
  "canvasConfig",
  "canvasInit",
  "canvasReady",
  "canvasTearDown",
  "renderSceneNavigation"
]);

const round = (n, d = 3) => (typeof n === "number" ? Number(n.toFixed(d)) : n);

class ProfilerStore {
  constructor() {
    /** High-resolution timestamp captured as early as possible. */
    this.startTime = performance.now();

    /** Runtime configuration, hydrated from settings during `init`. */
    this.config = {
      hookProfileMode: "lifecycle", // "off" | "lifecycle" | "all"
      enableAssets: true,
      enableRuntime: true,
      enableMemory: true,
      enableDrawCalls: false,
      sampleInterval: 1000,
      maxSamples: 600,
      maxAssets: 3000
    };

    /** Lifecycle timeline: [{ name, t }] where t is ms since startTime. */
    this.lifecycle = [];

    /** id -> { id, type, totalMs, hooks: Map<hook, { count, totalMs, maxMs }> }. */
    this.modules = new Map();

    /** Flat list of observed assets (capped at config.maxAssets). */
    this.assets = [];

    /** category -> { count, totalMs, totalBytes }. */
    this.assetTotals = new Map();

    /** Time series: [{ t, fps, frameMs, drawsPerSec }]. */
    this.runtimeSeries = [];

    /** Time series: [{ t, used, total, limit, texBytes, texCount }]. */
    this.memorySeries = [];

    /** Monotonic counters used by the runtime sampler. */
    this.frame = { drawCallsTotal: 0, lastDrawSample: 0, lastSampleT: this.startTime };
  }

  /** Milliseconds since the store (≈ page) started. */
  elapsed() {
    return performance.now() - this.startTime;
  }

  /** Whether a given hook should be timed under the current configuration. */
  shouldTimeHook(hook) {
    const mode = this.config.hookProfileMode;
    if (mode === "off") return false;
    if (mode === "all") return true;
    return LIFECYCLE_HOOKS.has(hook);
  }

  // --- Recording -----------------------------------------------------------

  recordLifecycle(name) {
    this.lifecycle.push({ name, t: this.elapsed() });
  }

  /**
   * @param {{id: string, type: string}} src  Resolved source of the listener.
   * @param {string} hook                      Hook name.
   * @param {number} duration                  Listener duration in ms.
   */
  recordHook(src, hook, duration) {
    let mod = this.modules.get(src.id);
    if (!mod) {
      mod = { id: src.id, type: src.type, totalMs: 0, hooks: new Map() };
      this.modules.set(src.id, mod);
    }
    mod.totalMs += duration;

    let h = mod.hooks.get(hook);
    if (!h) {
      h = { count: 0, totalMs: 0, maxMs: 0 };
      mod.hooks.set(hook, h);
    }
    h.count++;
    h.totalMs += duration;
    if (duration > h.maxMs) h.maxMs = duration;
  }

  recordAsset(asset) {
    this.assets.push(asset);
    if (this.assets.length > this.config.maxAssets) this.assets.shift();

    let t = this.assetTotals.get(asset.category);
    if (!t) {
      t = { count: 0, totalMs: 0, totalBytes: 0 };
      this.assetTotals.set(asset.category, t);
    }
    t.count++;
    t.totalMs += asset.duration;
    t.totalBytes += asset.size;
  }

  pushRuntime(sample) {
    this.runtimeSeries.push(sample);
    if (this.runtimeSeries.length > this.config.maxSamples) this.runtimeSeries.shift();
  }

  pushMemory(sample) {
    this.memorySeries.push(sample);
    if (this.memorySeries.length > this.config.maxSamples) this.memorySeries.shift();
  }

  // --- Derived data --------------------------------------------------------

  moduleLabel(mod) {
    try {
      switch (mod.type) {
        case "module":
          return game.modules?.get(mod.id)?.title ?? mod.id;
        case "system":
          return game.system?.title ?? mod.id;
        case "world":
          return game.world?.title ?? mod.id;
        case "core":
          return "Foundry Core";
        default:
          return mod.id;
      }
    } catch {
      return mod.id;
    }
  }

  /** Serializable snapshot of everything collected, for export. */
  snapshot() {
    return {
      meta: {
        module: MODULE_ID,
        generated: new Date().toISOString(),
        foundryVersion: globalThis.game?.version ?? null,
        system: globalThis.game?.system?.id ?? null,
        sessionMs: round(this.elapsed(), 1),
        config: { ...this.config }
      },
      lifecycle: this.lifecycle.map((e) => ({ name: e.name, t: round(e.t, 1) })),
      modules: [...this.modules.values()]
        .map((m) => ({
          id: m.id,
          label: this.moduleLabel(m),
          type: m.type,
          totalMs: round(m.totalMs),
          hooks: [...m.hooks.entries()].map(([hook, d]) => ({
            hook,
            count: d.count,
            totalMs: round(d.totalMs),
            maxMs: round(d.maxMs)
          }))
        }))
        .sort((a, b) => b.totalMs - a.totalMs),
      assetTotals: [...this.assetTotals.entries()]
        .map(([category, t]) => ({
          category,
          count: t.count,
          totalMs: round(t.totalMs),
          totalBytes: t.totalBytes
        }))
        .sort((a, b) => b.totalMs - a.totalMs),
      assets: this.assets.map((a) => ({ ...a, duration: round(a.duration) })),
      runtime: this.runtimeSeries,
      memory: this.memorySeries
    };
  }

  /** Wipe all collected samples (keeps configuration and start time baseline). */
  reset() {
    this.lifecycle = [];
    this.modules.clear();
    this.assets = [];
    this.assetTotals.clear();
    this.runtimeSeries = [];
    this.memorySeries = [];
    this.frame.lastDrawSample = this.frame.drawCallsTotal;
    this.frame.lastSampleT = performance.now();
  }
}

export const store = new ProfilerStore();
