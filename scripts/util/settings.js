/** Settings + settings-menu registration. */

import { MODULE_ID, store } from "../store.js";
import { ProfilerApp } from "../apps/profiler-app.js";
import { restartRuntimeSampler } from "../instrumentation/runtime-profiler.js";
import { restartMemorySampler } from "../instrumentation/memory-profiler.js";

const L = (key) => `FOUNDRY_PROFILER.settings.${key}`;

export function registerSettings() {
  // Button in Configure Settings → Module Settings that opens the dashboard.
  game.settings.registerMenu(MODULE_ID, "open", {
    name: "FOUNDRY_PROFILER.menu.name",
    label: "FOUNDRY_PROFILER.menu.label",
    hint: "FOUNDRY_PROFILER.menu.hint",
    icon: "fa-solid fa-gauge-high",
    type: ProfilerApp,
    restricted: false
  });

  const reg = (key, data) =>
    game.settings.register(MODULE_ID, key, { scope: "client", config: true, ...data });

  reg("hookProfileMode", {
    name: L("hookProfileMode.name"),
    hint: L("hookProfileMode.hint"),
    type: String,
    choices: {
      off: L("hookProfileMode.off"),
      lifecycle: L("hookProfileMode.lifecycle"),
      all: L("hookProfileMode.all")
    },
    default: "lifecycle",
    onChange: (v) => (store.config.hookProfileMode = v)
  });

  reg("flagSlowHooks", {
    name: L("flagSlowHooks.name"),
    hint: L("flagSlowHooks.hint"),
    type: Boolean,
    default: true,
    onChange: (v) => (store.config.flagSlowHooks = v)
  });

  reg("slowHookThreshold", {
    name: L("slowHookThreshold.name"),
    hint: L("slowHookThreshold.hint"),
    type: Number,
    range: { min: 1, max: 200, step: 1 },
    default: 16,
    onChange: (v) => (store.config.slowHookThreshold = v)
  });

  reg("flagLongFrames", {
    name: L("flagLongFrames.name"),
    hint: L("flagLongFrames.hint"),
    type: Boolean,
    default: true,
    onChange: (v) => (store.config.flagLongFrames = v)
  });

  reg("longFrameThreshold", {
    name: L("longFrameThreshold.name"),
    hint: L("longFrameThreshold.hint"),
    type: Number,
    range: { min: 16, max: 1000, step: 1 },
    default: 50,
    onChange: (v) => (store.config.longFrameThreshold = v)
  });

  reg("enableLoaf", {
    name: L("enableLoaf.name"),
    hint: L("enableLoaf.hint"),
    type: Boolean,
    default: true,
    onChange: (v) => (store.config.enableLoaf = v)
  });

  reg("enableDocOps", {
    name: L("enableDocOps.name"),
    hint: L("enableDocOps.hint"),
    type: Boolean,
    default: true,
    onChange: (v) => (store.config.enableDocOps = v)
  });

  reg("docOpSampleRate", {
    name: L("docOpSampleRate.name"),
    hint: L("docOpSampleRate.hint"),
    type: Number,
    range: { min: 5, max: 240, step: 5 },
    default: 30,
    onChange: (v) => (store.config.docOpSampleRate = v)
  });

  reg("enableErrors", {
    name: L("enableErrors.name"),
    hint: L("enableErrors.hint"),
    type: Boolean,
    default: true,
    onChange: (v) => (store.config.enableErrors = v)
  });

  reg("enableDeprecations", {
    name: L("enableDeprecations.name"),
    hint: L("enableDeprecations.hint"),
    type: Boolean,
    default: true,
    onChange: (v) => (store.config.enableDeprecations = v)
  });

  reg("enableInputLatency", {
    name: L("enableInputLatency.name"),
    hint: L("enableInputLatency.hint"),
    type: Boolean,
    default: true,
    onChange: (v) => (store.config.enableInputLatency = v)
  });

  reg("enableCompendiumTiming", {
    name: L("enableCompendiumTiming.name"),
    hint: L("enableCompendiumTiming.hint"),
    type: Boolean,
    default: true,
    onChange: (v) => (store.config.enableCompendiumTiming = v)
  });

  reg("enableSystemProfile", {
    name: L("enableSystemProfile.name"),
    hint: L("enableSystemProfile.hint"),
    type: Boolean,
    default: false,
    onChange: (v) => (store.config.enableSystemProfile = v)
  });

  reg("enableHealthScore", {
    name: L("enableHealthScore.name"),
    hint: L("enableHealthScore.hint"),
    type: Boolean,
    default: true,
    onChange: (v) => (store.config.enableHealthScore = v)
  });

  reg("trackAsyncHooks", {
    name: L("trackAsyncHooks.name"),
    hint: L("trackAsyncHooks.hint"),
    type: Boolean,
    default: false,
    onChange: (v) => (store.config.trackAsyncHooks = v)
  });

  reg("enableAssets", {
    name: L("enableAssets.name"),
    hint: L("enableAssets.hint"),
    type: Boolean,
    default: true,
    onChange: (v) => (store.config.enableAssets = v)
  });

  reg("enableRuntime", {
    name: L("enableRuntime.name"),
    hint: L("enableRuntime.hint"),
    type: Boolean,
    default: true,
    onChange: (v) => (store.config.enableRuntime = v)
  });

  reg("enableMemory", {
    name: L("enableMemory.name"),
    hint: L("enableMemory.hint"),
    type: Boolean,
    default: true,
    onChange: (v) => (store.config.enableMemory = v)
  });

  reg("enableDrawCalls", {
    name: L("enableDrawCalls.name"),
    hint: L("enableDrawCalls.hint"),
    type: Boolean,
    default: false,
    onChange: (v) => (store.config.enableDrawCalls = v)
  });

  reg("sampleInterval", {
    name: L("sampleInterval.name"),
    hint: L("sampleInterval.hint"),
    type: Number,
    range: { min: 250, max: 5000, step: 250 },
    default: 1000,
    onChange: (v) => {
      store.config.sampleInterval = v;
      restartRuntimeSampler();
      restartMemorySampler();
    }
  });

  reg("maxSamples", {
    name: L("maxSamples.name"),
    hint: L("maxSamples.hint"),
    type: Number,
    range: { min: 60, max: 5000, step: 60 },
    default: 600,
    onChange: (v) => (store.config.maxSamples = v)
  });
}

/** Pull current setting values into the live store config. */
export function applySettings() {
  const g = (k) => game.settings.get(MODULE_ID, k);
  store.config.hookProfileMode = g("hookProfileMode");
  store.config.flagSlowHooks = g("flagSlowHooks");
  store.config.slowHookThreshold = g("slowHookThreshold");
  store.config.flagLongFrames = g("flagLongFrames");
  store.config.longFrameThreshold = g("longFrameThreshold");
  store.config.enableLoaf = g("enableLoaf");
  store.config.enableDocOps = g("enableDocOps");
  store.config.docOpSampleRate = g("docOpSampleRate");
  store.config.enableErrors = g("enableErrors");
  store.config.enableDeprecations = g("enableDeprecations");
  store.config.enableInputLatency = g("enableInputLatency");
  store.config.enableCompendiumTiming = g("enableCompendiumTiming");
  store.config.enableSystemProfile = g("enableSystemProfile");
  store.config.enableHealthScore = g("enableHealthScore");
  store.config.trackAsyncHooks = g("trackAsyncHooks");
  store.config.enableAssets = g("enableAssets");
  store.config.enableRuntime = g("enableRuntime");
  store.config.enableMemory = g("enableMemory");
  store.config.enableDrawCalls = g("enableDrawCalls");
  store.config.sampleInterval = g("sampleInterval");
  store.config.maxSamples = g("maxSamples");
}
