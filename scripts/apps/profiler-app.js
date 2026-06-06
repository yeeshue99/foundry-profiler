/**
 * Foundry Profiler dashboard — ApplicationV2 + Handlebars.
 *
 * A tabbed, live-updating window. Tabs are handled manually (no AppV2 tab
 * boilerplate): the active tab is kept on the instance and re-applied on each
 * render. While open and not paused, the window re-renders on a timer; tab and
 * scroll position are preserved across re-renders.
 */

import { MODULE_ID, store } from "../store.js";
import { fmtMs, fmtBytes, fmtNum, sparkline, stats } from "../util/format.js";
import { exportJSON, exportCSV } from "../util/export.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const TABS = ["overview", "modules", "assets", "runtime", "memory"];

export class ProfilerApp extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @type {string} */
  #activeTab = "overview";
  /** @type {boolean} */
  #paused = false;
  /** @type {number|null} */
  #timer = null;
  /** @type {number} */
  #scrollTop = 0;
  /** @type {Set<string>} ids of <details> module rows the user has expanded */
  #openModules = new Set();

  static DEFAULT_OPTIONS = {
    id: "foundry-profiler-app",
    tag: "div",
    classes: ["foundry-profiler"],
    window: {
      title: "FOUNDRY_PROFILER.app.title",
      icon: "fa-solid fa-gauge-high",
      resizable: true
    },
    position: { width: 760, height: 660 }
  };

  static PARTS = {
    main: { template: `modules/${MODULE_ID}/templates/profiler-app.hbs` }
  };

  // --- Context -------------------------------------------------------------

  async _prepareContext() {
    const active = (tab) => this.#activeTab === tab;
    return {
      paused: this.#paused,
      activeTab: this.#activeTab,
      isActive: Object.fromEntries(TABS.map((t) => [t, active(t)])),
      overview: this.#overviewContext(),
      modules: this.#modulesContext(),
      assets: this.#assetsContext(),
      runtime: this.#runtimeContext(),
      memory: this.#memoryContext()
    };
  }

  #overviewContext() {
    const fps = stats(store.runtimeSeries, (s) => s.fps);
    const lastMem = store.memorySeries.at(-1);
    const totalAssetBytes = [...store.assetTotals.values()].reduce((a, t) => a + t.totalBytes, 0);
    const assetCount = store.assets.length;
    return {
      sessionMs: fmtMs(store.elapsed()),
      foundryVersion: game?.version ?? "—",
      system: game?.system?.id ?? "—",
      moduleCount: store.modules.size,
      fpsNow: fps.last == null ? "—" : Math.round(fps.last),
      fpsAvg: fps.avg == null ? "—" : Math.round(fps.avg),
      memUsed: fmtBytes(lastMem?.used),
      texBytes: fmtBytes(lastMem?.texBytes),
      assetCount: fmtNum(assetCount),
      assetBytes: fmtBytes(totalAssetBytes),
      timeline: store.lifecycle.map((e) => ({ name: e.name, t: fmtMs(e.t) }))
    };
  }

  #modulesContext() {
    const rows = [...store.modules.values()]
      .map((m) => ({
        id: m.id,
        label: store.moduleLabel(m),
        type: m.type,
        totalMs: m.totalMs,
        totalMsLabel: fmtMs(m.totalMs),
        hooks: [...m.hooks.entries()]
          .map(([hook, d]) => ({
            hook,
            count: d.count,
            totalMsLabel: fmtMs(d.totalMs),
            maxMsLabel: fmtMs(d.maxMs)
          }))
          .sort((a, b) => b.count - a.count)
      }))
      .sort((a, b) => b.totalMs - a.totalMs);
    return {
      rows,
      empty: rows.length === 0,
      mode: store.config.hookProfileMode
    };
  }

  #assetsContext() {
    const totals = [...store.assetTotals.entries()]
      .map(([category, t]) => ({
        category,
        count: t.count,
        totalMsLabel: fmtMs(t.totalMs),
        avgMsLabel: fmtMs(t.count ? t.totalMs / t.count : 0),
        bytesLabel: fmtBytes(t.totalBytes)
      }))
      .sort((a, b) => b.count - a.count);

    const byDuration = [...store.assets].sort((a, b) => b.duration - a.duration).slice(0, 25);
    const slowest = byDuration.map((a) => ({
      name: a.name,
      category: a.category,
      durationLabel: fmtMs(a.duration),
      sizeLabel: fmtBytes(a.size),
      cached: a.cached
    }));

    return {
      totals,
      slowest,
      empty: store.assets.length === 0,
      enabled: store.config.enableAssets
    };
  }

  #runtimeContext() {
    const rt = store.runtimeSeries;
    const fps = stats(rt, (s) => s.fps);
    const frame = stats(rt, (s) => s.frameMs);
    const draws = stats(rt, (s) => s.drawsPerSec);
    return {
      enabled: store.config.enableRuntime,
      empty: rt.length === 0,
      fpsNow: fps.last == null ? "—" : Math.round(fps.last),
      fpsAvg: fps.avg == null ? "—" : Math.round(fps.avg),
      fpsMin: fps.min == null ? "—" : Math.round(fps.min),
      fpsMax: fps.max == null ? "—" : Math.round(fps.max),
      frameNow: fmtMs(frame.last),
      frameMax: fmtMs(frame.max),
      drawCalls: store.config.enableDrawCalls,
      drawsNow: draws.last == null ? "—" : fmtNum(Math.round(draws.last)),
      drawsAvg: draws.avg == null ? "—" : fmtNum(Math.round(draws.avg)),
      fpsSpark: sparkline(rt, (s) => s.fps, { stroke: "#5fb85f" }),
      frameSpark: sparkline(rt, (s) => s.frameMs, { stroke: "#d08a3e" })
    };
  }

  #memoryContext() {
    const mem = store.memorySeries;
    const last = mem.at(-1);
    const heapAvailable = last && last.used != null;
    return {
      enabled: store.config.enableMemory,
      empty: mem.length === 0,
      heapAvailable,
      used: fmtBytes(last?.used),
      total: fmtBytes(last?.total),
      limit: fmtBytes(last?.limit),
      texBytes: fmtBytes(last?.texBytes),
      texCount: fmtNum(last?.texCount ?? 0),
      heapSpark: sparkline(mem, (s) => s.used, { stroke: "#9a6fd0" }),
      texSpark: sparkline(mem, (s) => s.texBytes, { stroke: "#4b8bbe" })
    };
  }

  // --- Render lifecycle ----------------------------------------------------

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    if (!root) return;

    // Restore transient UI state lost when the part HTML was replaced.
    const body = root.querySelector(".fp-body");
    if (body) body.scrollTop = this.#scrollTop;
    for (const d of root.querySelectorAll(".fp-module")) {
      if (this.#openModules.has(d.dataset.moduleId)) d.open = true;
    }

    this.#attachListeners(root);
    this.#startRefresh();
  }

  _onClose(options) {
    this.#stopRefresh();
    super._onClose?.(options);
  }

  // --- Interaction (explicit listeners, not the AppV2 action system) -------

  #attachListeners(root) {
    // Tabs switch instantly via CSS class toggle — no re-render required, so
    // switching works regardless of refresh timing or action-target quirks.
    for (const btn of root.querySelectorAll(".fp-tab")) {
      btn.addEventListener("click", (e) => this.#selectTab(e.currentTarget.dataset.tab));
    }
    const on = (sel, fn) => root.querySelector(sel)?.addEventListener("click", fn);
    on('[data-act="pause"]', () => this.#togglePause());
    on('[data-act="reset"]', () => {
      store.reset();
      this.#openModules.clear();
      this.refresh();
    });
    on('[data-act="exportJson"]', () => exportJSON());
    on('[data-act="exportCsv"]', () => exportCSV());
  }

  #selectTab(tab) {
    if (!tab || !TABS.includes(tab)) return;
    this.#activeTab = tab;
    this.#scrollTop = 0;
    const root = this.element;
    if (!root) return;
    for (const b of root.querySelectorAll(".fp-tab")) b.classList.toggle("active", b.dataset.tab === tab);
    for (const p of root.querySelectorAll(".fp-pane")) p.classList.toggle("active", p.dataset.pane === tab);
    const body = root.querySelector(".fp-body");
    if (body) body.scrollTop = 0;
  }

  #togglePause() {
    this.#paused = !this.#paused;
    const btn = this.element?.querySelector('[data-act="pause"]');
    if (!btn) return;
    const key = this.#paused ? "resume" : "pause";
    const icon = this.#paused ? "fa-play" : "fa-pause";
    btn.innerHTML = `<i class="fa-solid ${icon}"></i> ${game.i18n.localize(`FOUNDRY_PROFILER.actions.${key}`)}`;
  }

  // --- Live refresh --------------------------------------------------------

  /** Capture transient UI state, then re-render with the latest data. */
  refresh() {
    this.#captureState();
    this.render();
  }

  #captureState() {
    const root = this.element;
    if (!root) return;
    const body = root.querySelector(".fp-body");
    if (body) this.#scrollTop = body.scrollTop;
    this.#openModules = new Set(
      [...root.querySelectorAll(".fp-module[open]")].map((d) => d.dataset.moduleId).filter(Boolean)
    );
  }

  #startRefresh() {
    if (this.#timer) return;
    const interval = Math.max(store.config.sampleInterval, 500);
    this.#timer = window.setInterval(() => {
      // _onClose stops the timer, so reaching here means the app is still open.
      if (this.#paused || !this.element?.isConnected) return;
      this.refresh();
    }, interval);
  }

  #stopRefresh() {
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
  }
}
