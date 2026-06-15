/**
 * Foundry Profiler — entry point.
 *
 * Instrumentation that must observe the rest of the boot sequence is installed
 * at import time (before our own `init` hook), so it sees module/system
 * listener registrations, early asset loads, and long animation frames during
 * boot. Per-frame / system collectors that need `game`/`canvas`/CONFIG are
 * installed during `init`/`ready`.
 *
 * Every collector and lifecycle step is installed through `safe()`: a failure
 * in one collector (e.g. an API quirk in a specific client) must never abort
 * the rest, which would leave the module with no settings/keybinding/dashboard.
 */

import { MODULE_ID, store } from "./store.js";
import { installHookProfiler } from "./instrumentation/hooks-profiler.js";
import { installAssetProfiler, installAssetExtras } from "./instrumentation/asset-profiler.js";
import { installRuntimeProfiler } from "./instrumentation/runtime-profiler.js";
import { installMemoryProfiler } from "./instrumentation/memory-profiler.js";
import { installLoafProfiler } from "./instrumentation/loaf-profiler.js";
import { installErrorProfiler } from "./instrumentation/error-profiler.js";
import { installDocProfiler } from "./instrumentation/doc-profiler.js";
import { installInputProfiler } from "./instrumentation/input-profiler.js";
import { installLibwrapperProfiler } from "./instrumentation/libwrapper-profiler.js";
import { installDnd5eProfiler } from "./instrumentation/dnd5e-profiler.js";
import { computeHealth } from "./health.js";
import { ProfilerApp } from "./apps/profiler-app.js";
import { registerSettings, applySettings } from "./util/settings.js";

/** Run a step; log (don't throw) so one failure can't take the module down. */
function safe(label, fn) {
  try {
    fn();
  } catch (err) {
    console.error(`${MODULE_ID} | "${label}" failed — continuing without it.`, err);
  }
}

// --- Install early instrumentation (import time) ---------------------------
safe("hook profiler", installHookProfiler);
safe("asset profiler", installAssetProfiler);
safe("asset extras (compendium/scene)", installAssetExtras);
safe("jank (LoAF) profiler", installLoafProfiler);
safe("error profiler", installErrorProfiler);
safe("document profiler", installDocProfiler);
safe("input-latency profiler", installInputProfiler);

// --- Boot lifecycle markers (registered as early as possible) --------------
/** Record a lifecycle marker in the timeline and emit a User Timing mark. */
function phase(name) {
  store.recordLifecycle(name);
  try {
    performance.mark(`${MODULE_ID}:${name}`);
  } catch {
    /* User Timing unavailable */
  }
}

Hooks.once("i18nInit", () => phase("i18nInit"));
Hooks.once("setup", () => phase("setup"));
Hooks.on("canvasConfig", () => phase("canvasConfig"));
Hooks.on("canvasInit", () => phase("canvasInit"));
Hooks.on("canvasReady", () => phase("canvasReady"));
Hooks.on("canvasTearDown", () => phase("canvasTearDown"));

// --- Dashboard entry point -------------------------------------------------
let appInstance = null;

function openProfiler() {
  try {
    if (!appInstance) appInstance = new ProfilerApp();
    appInstance.render(true);
  } catch (err) {
    console.error(`${MODULE_ID} | failed to open the dashboard.`, err);
    globalThis.ui?.notifications?.error("Foundry Profiler failed to open — see the console (F12) for details.");
    appInstance = null; // let the next attempt rebuild from scratch
  }
  return appInstance;
}

/** Best-effort scene-control button. Guarded for v12 (array) / v13 (record). */
function addSceneControl(controls) {
  const tool = {
    name: MODULE_ID,
    title: "FOUNDRY_PROFILER.control.title",
    icon: "fa-solid fa-gauge-high",
    button: true,
    visible: true,
    onClick: () => openProfiler(),
    onChange: () => openProfiler()
  };

  if (Array.isArray(controls)) {
    const group = controls.find((c) => c.name === "token") ?? controls[0];
    group?.tools?.push(tool);
  } else if (controls && typeof controls === "object") {
    controls[MODULE_ID] = {
      name: MODULE_ID,
      title: "FOUNDRY_PROFILER.control.group",
      icon: "fa-solid fa-gauge-high",
      order: 99,
      tools: { open: { ...tool, order: 1 } },
      activeTool: "open"
    };
  }
}

// --- Lifecycle -------------------------------------------------------------
Hooks.once("init", () => {
  safe("lifecycle marker (init)", () => phase("init"));
  safe("settings registration", () => {
    registerSettings();
    applySettings();
  });
  safe("runtime profiler", installRuntimeProfiler);
  safe("memory profiler", installMemoryProfiler);
  safe("keybinding", () =>
    game.keybindings.register(MODULE_ID, "open", {
      name: "FOUNDRY_PROFILER.keybind.open",
      editable: [{ key: "KeyP", modifiers: ["Control", "Shift"] }],
      onDown: () => {
        openProfiler();
        return true;
      }
    })
  );
});

Hooks.once("ready", () => {
  safe("lifecycle marker (ready)", () => {
    phase("ready");
    try {
      performance.measure(`${MODULE_ID}:boot`, `${MODULE_ID}:init`, `${MODULE_ID}:ready`);
    } catch {
      /* boot marks unavailable */
    }
  });
  safe("libWrapper profiler", installLibwrapperProfiler);
  safe("dnd5e profiler", installDnd5eProfiler);
  safe("expose API", () => {
    const api = {
      open: openProfiler,
      store,
      reset: () => store.reset(),
      snapshot: () => store.snapshot(),
      health: () => computeHealth(store)
    };
    const mod = game.modules.get(MODULE_ID);
    if (mod) mod.api = api;
    globalThis.FoundryProfiler = api;
    console.log(`${MODULE_ID} | ready — open with Ctrl+Shift+P or game.modules.get("${MODULE_ID}").api.open()`);
  });
});

Hooks.on("getSceneControlButtons", (controls) => {
  try {
    addSceneControl(controls);
  } catch (err) {
    console.warn(`${MODULE_ID} | failed to add scene control`, err);
  }
});
