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

/** Key with the highest value in a Map (or null when empty). */
function topKey(map) {
  let best = null;
  let bestV = -Infinity;
  for (const [k, v] of map) if (v > bestV) ((bestV = v), (best = k));
  return best;
}

/** Nearest-rank percentile of a numeric array (returns 0 for empty). */
export function percentile(arr, p) {
  if (!arr || !arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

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
      trackAsyncHooks: false, // also time the awaited tail of async listeners
      enableLoaf: true, // Long Animation Frames per-script jank attribution
      maxLoafEvents: 300,
      enableDocOps: true, // document CRUD hook timing
      docOpSampleRate: 30, // max p95 samples/sec per document hook
      maxDocOpSamples: 300,
      enableErrors: true, // console/window error capture per module
      enableDeprecations: true, // deprecated-API usage capture per module
      maxErrorLog: 300,
      enableInputLatency: true, // Event Timing (slow input handlers)
      maxInputEvents: 300,
      enableCompendiumTiming: true, // compendium index + per-scene asset budgets
      enableSystemProfile: false, // dnd5e prepareData / sheet / activity timing
      enableHealthScore: true, // per-module composite health leaderboard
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

    /** LoAF attribution: per-package script blocking + recent owned frames. */
    this.loaf = { supported: false, mode: "none", frames: 0, packages: new Map(), events: [] };

    /** Document CRUD timing: hook -> { count, totalMs, maxMs, span*, samples }. */
    this.docOps = new Map();
    /** hook -> { windowStart, count } sampling window for p95 sample capping. */
    this._docRate = new Map();

    /** Error/warning capture: recent log + per-module tally. */
    this.errors = { log: [], perModule: new Map() };
    /** Deprecated-API usage: "id|api" -> { id, type, api, count, sample }. */
    this.deprecations = new Map();

    /** libWrapper snapshot (filled by the libwrapper profiler when present). */
    this.libwrapper = { active: false, conflicts: [], packages: [] };

    /** dnd5e system instrumentation: op -> { op, count, totalMs, maxMs, max }. */
    this.dnd5e = { enabled: false, ops: new Map() };

    /** Input latency (Event Timing): recent events + worst interaction. */
    this.inputEvents = [];
    this.inputWorst = null;

    /** Compendium pack index load timing: packId -> { ms, size }. */
    this.packIndexes = new Map();
    /** Per-scene asset budget snapshots: [{ t, sceneId, name, spanMs, count, bytes }]. */
    this.sceneBudgets = [];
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
    if (this.lifecycle.length > 1000) this.lifecycle.shift();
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

  /** Settlement of an async listener's returned promise (when trackAsyncHooks). */
  onHookSettle(src, hook, settleMs) {
    if (this.config.flagSlowHooks && settleMs >= this.config.slowHookThreshold) {
      this.slowHooks.push({ t: this.elapsed(), hook, id: src.id, type: src.type, duration: settleMs, async: true });
      if (this.slowHooks.length > this.config.maxSlowEvents) this.slowHooks.shift();
    }
  }

  // --- Diagnostics recorders ----------------------------------------------

  /**
   * Record one Long Animation Frame with per-script package attribution.
   * @param {{t:number, duration:number, blockingDuration:number, layoutMs:number,
   *          scripts: Array<{id:string,type:string,duration:number,forced:number,fn:string}>}} frame
   */
  recordLoaf(frame) {
    this.loaf.frames++;
    const byPkg = new Map();
    for (const s of frame.scripts) {
      let p = this.loaf.packages.get(s.id);
      if (!p) {
        p = { id: s.id, type: s.type, scriptMs: 0, forcedMs: 0, frames: 0, worstMs: 0, invokers: new Map() };
        this.loaf.packages.set(s.id, p);
      }
      p.scriptMs += s.duration;
      p.forcedMs += s.forced || 0;
      if (s.duration > p.worstMs) p.worstMs = s.duration;
      if (s.fn) {
        p.invokers.set(s.fn, (p.invokers.get(s.fn) || 0) + s.duration);
        // Bound cardinality: a misbehaving module can emit many distinct
        // anonymous-function labels. Only topKey() is consumed, so keep the top 40.
        if (p.invokers.size > 60) {
          p.invokers = new Map([...p.invokers.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40));
        }
      }
      byPkg.set(s.id, (byPkg.get(s.id) || 0) + s.duration);
    }
    let owner = "unknown";
    let ownerMs = 0;
    let ownerType = "unknown";
    for (const [id, ms] of byPkg) {
      if (ms > ownerMs) {
        ownerMs = ms;
        owner = id;
        ownerType = this.loaf.packages.get(id)?.type ?? "unknown";
      }
    }
    for (const id of byPkg.keys()) this.loaf.packages.get(id).frames++;
    this.loaf.events.push({
      t: frame.t,
      duration: frame.duration,
      blockingDuration: frame.blockingDuration,
      layoutMs: frame.layoutMs,
      owner,
      ownerType,
      ownerMs
    });
    if (this.loaf.events.length > this.config.maxLoafEvents) this.loaf.events.shift();
  }

  /**
   * Record a document-CRUD hook timing. Aggregates count/time always (cheap);
   * caps p95 samples to docOpSampleRate per second to bound hot hooks.
   * @param {string} hook        e.g. "updateToken"
   * @param {number} durationMs  synchronous listener time
   * @param {number|null} spanMs pre->post wall span (DB round-trip) if known
   */
  recordDocOp(hook, durationMs, spanMs = null) {
    let d = this.docOps.get(hook);
    if (!d) {
      d = { count: 0, totalMs: 0, maxMs: 0, spanTotalMs: 0, spanCount: 0, spanMax: 0, samples: [] };
      this.docOps.set(hook, d);
    }
    d.count++;
    d.totalMs += durationMs;
    if (durationMs > d.maxMs) d.maxMs = durationMs;
    if (spanMs != null) {
      d.spanCount++;
      d.spanTotalMs += spanMs;
      if (spanMs > d.spanMax) d.spanMax = spanMs;
    }
    const now = this.elapsed();
    let r = this._docRate.get(hook);
    if (!r || now - r.windowStart >= 1000) {
      r = { windowStart: now, count: 0 };
      this._docRate.set(hook, r);
    }
    if (r.count < this.config.docOpSampleRate) {
      r.count++;
      d.samples.push(spanMs != null ? spanMs : durationMs);
      if (d.samples.length > this.config.maxDocOpSamples) d.samples.shift();
    }
  }

  recordError({ level, id, type, message }) {
    this.errors.log.push({ t: this.elapsed(), level, id, type, message: String(message ?? "").slice(0, 300) });
    if (this.errors.log.length > this.config.maxErrorLog) this.errors.log.shift();
    let m = this.errors.perModule.get(id);
    if (!m) {
      m = { id, type, error: 0, warn: 0 };
      this.errors.perModule.set(id, m);
    }
    if (level === "error") m.error++;
    else m.warn++;
  }

  recordDeprecation({ id, type, api, message }) {
    const key = `${id}|${api ?? ""}`;
    let d = this.deprecations.get(key);
    if (!d) {
      // Bound distinct keys; fold the overflow into one bucket so a module
      // emitting endless distinct warning strings can't grow this unbounded.
      if (this.deprecations.size >= 500) {
        const ok = "(overflow)|";
        let o = this.deprecations.get(ok);
        if (!o) {
          o = { id: "(overflow)", type: "unknown", api: "(many distinct deprecations)", count: 0, sample: "" };
          this.deprecations.set(ok, o);
        }
        o.count++;
        return;
      }
      d = { id, type, api: api ?? "(unknown)", count: 0, sample: String(message ?? "").slice(0, 300) };
      this.deprecations.set(key, d);
    }
    d.count++;
  }

  recordDnd5e(op, ms, meta) {
    this.dnd5e.enabled = true;
    let o = this.dnd5e.ops.get(op);
    if (!o) {
      o = { op, count: 0, totalMs: 0, maxMs: 0, max: 0 };
      this.dnd5e.ops.set(op, o);
    }
    o.count++;
    o.totalMs += ms;
    if (ms > o.maxMs) o.maxMs = ms;
    if (meta && typeof meta.n === "number" && meta.n > o.max) o.max = meta.n;
  }

  recordInput(e) {
    const rec = { t: this.elapsed(), ...e };
    this.inputEvents.push(rec);
    if (this.inputEvents.length > this.config.maxInputEvents) this.inputEvents.shift();
    if (!this.inputWorst || e.duration > this.inputWorst.duration) this.inputWorst = rec;
  }

  recordPackIndex(packId, ms, size) {
    this.packIndexes.set(packId, { ms, size });
  }

  recordSceneBudget(b) {
    this.sceneBudgets.push({ t: this.elapsed(), ...b });
    if (this.sceneBudgets.length > 50) this.sceneBudgets.shift();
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
        case "unknown":
          return "Unknown (pre-init / minified)";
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
        duration: round(e.duration),
        async: !!e.async
      })),
      longFrames: this.longFrames.map((e) => ({ t: round(e.t, 1), frameMs: round(e.frameMs, 1) })),
      loaf: {
        mode: this.loaf.mode,
        supported: this.loaf.supported,
        frames: this.loaf.frames,
        packages: [...this.loaf.packages.values()]
          .map((p) => ({
            id: p.id,
            label: this.moduleLabel(p),
            type: p.type,
            scriptMs: round(p.scriptMs, 1),
            forcedMs: round(p.forcedMs, 1),
            frames: p.frames,
            worstMs: round(p.worstMs, 1),
            topInvoker: topKey(p.invokers)
          }))
          .sort((a, b) => b.scriptMs - a.scriptMs),
        events: this.loaf.events.map((e) => ({
          t: round(e.t, 1),
          duration: round(e.duration, 1),
          blockingDuration: round(e.blockingDuration, 1),
          layoutMs: round(e.layoutMs, 1),
          owner: e.owner,
          ownerType: e.ownerType,
          ownerLabel: this.moduleLabel({ id: e.owner, type: e.ownerType }),
          ownerMs: round(e.ownerMs, 1)
        }))
      },
      docOps: [...this.docOps.entries()]
        .map(([hook, d]) => ({
          hook,
          count: d.count,
          totalMs: round(d.totalMs),
          avgMs: round(d.totalMs / d.count),
          maxMs: round(d.maxMs),
          p95Ms: round(percentile(d.samples, 0.95)),
          spanAvgMs: d.spanCount ? round(d.spanTotalMs / d.spanCount) : null,
          spanMaxMs: d.spanCount ? round(d.spanMax) : null
        }))
        .sort((a, b) => b.totalMs - a.totalMs),
      errors: {
        perModule: [...this.errors.perModule.values()]
          .map((m) => ({ id: m.id, type: m.type, label: this.moduleLabel(m), error: m.error, warn: m.warn }))
          .sort((a, b) => b.error - a.error || b.warn - a.warn),
        log: this.errors.log.map((e) => ({ ...e, label: this.moduleLabel(e), t: round(e.t, 1) }))
      },
      deprecations: [...this.deprecations.values()]
        .map((d) => ({ id: d.id, type: d.type, label: this.moduleLabel(d), api: d.api, count: d.count, sample: d.sample }))
        .sort((a, b) => b.count - a.count),
      libwrapper: {
        active: this.libwrapper.active,
        conflicts: this.libwrapper.conflicts,
        packages: this.libwrapper.packages
      },
      dnd5e: {
        enabled: this.dnd5e.enabled,
        ops: [...this.dnd5e.ops.values()]
          .map((o) => ({ op: o.op, count: o.count, totalMs: round(o.totalMs), avgMs: round(o.totalMs / o.count), maxMs: round(o.maxMs), max: o.max }))
          .sort((a, b) => b.totalMs - a.totalMs)
      },
      input: {
        worst: this.inputWorst ? { ...this.inputWorst, t: round(this.inputWorst.t, 1) } : null,
        events: this.inputEvents.map((e) => ({ ...e, t: round(e.t, 1) }))
      },
      packIndexes: [...this.packIndexes.entries()]
        .map(([packId, v]) => ({ packId, ms: round(v.ms, 1), size: v.size }))
        .sort((a, b) => b.ms - a.ms),
      sceneBudgets: this.sceneBudgets.map((b) => ({ ...b, t: round(b.t, 1), spanMs: round(b.spanMs, 1) })),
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
    this.loaf.frames = 0;
    this.loaf.packages.clear();
    this.loaf.events = [];
    this.docOps.clear();
    this._docRate.clear();
    this.errors.log = [];
    this.errors.perModule.clear();
    this.deprecations.clear();
    this.dnd5e.ops.clear();
    this.dnd5e.enabled = false;
    this.inputEvents = [];
    this.inputWorst = null;
    this.packIndexes.clear();
    this.sceneBudgets = [];
    this.frame.lastDrawSample = this.frame.drawCallsTotal;
    this.frame.lastSampleT = performance.now();
  }
}

export const store = new ProfilerStore();
