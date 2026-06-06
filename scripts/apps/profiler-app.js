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

  static DEFAULT_OPTIONS = {
    id: "foundry-profiler-app",
    tag: "div",
    classes: ["foundry-profiler"],
    window: {
      title: "FOUNDRY_PROFILER.app.title",
      icon: "fa-solid fa-gauge-high",
      resizable: true
    },
    position: { width: 760, height: 660 },
    actions: {
      tab: ProfilerApp.#onTab,
      pause: ProfilerApp.#onPause,
      reset: ProfilerApp.#onReset,
      exportJson: ProfilerApp.#onExportJson,
      exportCsv: ProfilerApp.#onExportCsv
    }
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
    // Restore scroll position of the scrolling body after a re-render.
    const body = this.element.querySelector(".fp-body");
    if (body) body.scrollTop = this.#scrollTop;

    if (!this.#timer) {
      this.#timer = window.setInterval(() => {
        if (this.#paused || !this.rendered) return;
        const b = this.element?.querySelector(".fp-body");
        if (b) this.#scrollTop = b.scrollTop;
        this.render();
      }, Math.max(store.config.sampleInterval, 500));
    }
  }

  _onClose(options) {
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
    super._onClose?.(options);
  }

  // --- Actions -------------------------------------------------------------

  static #onTab(event, target) {
    const tab = target.dataset.tab;
    if (tab && TABS.includes(tab)) {
      this.#activeTab = tab;
      this.#scrollTop = 0;
      this.render();
    }
  }

  static #onPause() {
    this.#paused = !this.#paused;
    this.render();
  }

  static #onReset() {
    store.reset();
    this.render();
  }

  static #onExportJson() {
    exportJSON();
  }

  static #onExportCsv() {
    exportCSV();
  }
}
