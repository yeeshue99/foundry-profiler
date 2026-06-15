/**
 * Foundry Profiler — entry point.
 *
 * Instrumentation that must observe the rest of the boot sequence is installed
 * at import time (before our own `init` hook), so it sees module/system
 * listener registrations, early asset loads, and long animation frames during
 * boot. Per-frame / system collectors that need `game`/`canvas`/CONFIG are
 * installed during `init`/`ready`.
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

// --- Install early instrumentation (import time) ---------------------------
installHookProfiler();
installAssetProfiler();
installAssetExtras();
installLoafProfiler();
installErrorProfiler();
installDocProfiler();
installInputProfiler();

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
  if (!appInstance) appInstance = new ProfilerApp();
  appInstance.render(true);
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
  phase("init");
  registerSettings();
  applySettings();
  installRuntimeProfiler();
  installMemoryProfiler();

  game.keybindings.register(MODULE_ID, "open", {
    name: "FOUNDRY_PROFILER.keybind.open",
    editable: [{ key: "KeyP", modifiers: ["Control", "Shift"] }],
    onDown: () => {
      openProfiler();
      return true;
    }
  });
});

Hooks.once("ready", () => {
  phase("ready");
  try {
    performance.measure(`${MODULE_ID}:boot`, `${MODULE_ID}:init`, `${MODULE_ID}:ready`);
  } catch {
    /* boot marks unavailable */
  }

  installLibwrapperProfiler();
  installDnd5eProfiler();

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

Hooks.on("getSceneControlButtons", (controls) => {
  try {
    addSceneControl(controls);
  } catch (err) {
    console.warn(`${MODULE_ID} | failed to add scene control`, err);
  }
});
