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
      hookProfileMode: "lifecycle", // "off" | "lifecycle" | "all" (aggregation scope)
      flagSlowHooks: true, // log any listener slower than slowHookThreshold
      slowHookThreshold: 16, // ms; ~one frame budget at 60fps
      maxSlowEvents: 400,
      flagLongFrames: true, // log frames longer than longFrameThreshold
      longFrameThreshold: 50, // ms; ≈ a dip below 20fps for that frame
      maxLongFrames: 400,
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

    /** Rolling log of slow listener invocations: [{ t, hook, id, type, duration }]. */
    this.slowHooks = [];

    /** Rolling log of long frames: [{ t, frameMs }]. */
    this.longFrames = [];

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

  /**
   * Whether any timing should happen at all. Timing is needed when we either
   * aggregate hook stats OR flag slow listeners — so slow-hook detection works
   * even when aggregation mode is "lifecycle" or "off".
   */
  timingActive() {
    return this.config.hookProfileMode !== "off" || this.config.flagSlowHooks;
  }

  /** Whether a hook's per-listener stats are rolled into the module aggregates. */
  shouldAggregate(hook) {
    const mode = this.config.hookProfileMode;
    if (mode === "all") return true;
    if (mode === "lifecycle") return LIFECYCLE_HOOKS.has(hook);
    return false;
  }

  // --- Recording -----------------------------------------------------------

  recordLifecycle(name) {
    this.lifecycle.push({ name, t: this.elapsed() });
  }

  /**
   * Called for every timed hook listener. Updates aggregates (when in scope)
   * and flags the invocation as slow when it exceeds the threshold.
   * @param {{id: string, type: string}} src  Resolved source of the listener.
   * @param {string} hook                      Hook name.
   * @param {number} duration                  Listener duration in ms.
   */
  onHookListener(src, hook, duration) {
    if (this.shouldAggregate(hook)) this.recordHook(src, hook, duration);
    if (this.config.flagSlowHooks && duration >= this.config.slowHookThreshold) {
      this.slowHooks.push({ t: this.elapsed(), hook, id: src.id, type: src.type, duration });
      if (this.slowHooks.length > this.config.maxSlowEvents) this.slowHooks.shift();
    }
  }

  recordLongFrame(frameMs) {
    if (!this.config.flagLongFrames) return;
    this.longFrames.push({ t: this.elapsed(), frameMs });
    if (this.longFrames.length > this.config.maxLongFrames) this.longFrames.shift();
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
      slowHooks: this.slowHooks.map((e) => ({
        t: round(e.t, 1),
        hook: e.hook,
        id: e.id,
        type: e.type,
        label: this.moduleLabel(e),
        duration: round(e.duration)
      })),
      longFrames: this.longFrames.map((e) => ({ t: round(e.t, 1), frameMs: round(e.frameMs, 1) })),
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
    this.slowHooks = [];
    this.longFrames = [];
    this.runtimeSeries = [];
    this.memorySeries = [];
    this.frame.lastDrawSample = this.frame.drawCallsTotal;
    this.frame.lastSampleT = performance.now();
  }
}

export const store = new ProfilerStore();
