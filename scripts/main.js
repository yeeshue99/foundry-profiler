/**
 * Foundry Profiler — entry point.
 *
 * Instrumentation that must observe the rest of the boot sequence is installed
 * at import time (before our own `init` hook), so it sees module/system
 * listener registrations and early asset loads.
 */

import { MODULE_ID, store } from "./store.js";
import { installHookProfiler } from "./instrumentation/hooks-profiler.js";
import { installAssetProfiler } from "./instrumentation/asset-profiler.js";
import { installRuntimeProfiler } from "./instrumentation/runtime-profiler.js";
import { installMemoryProfiler } from "./instrumentation/memory-profiler.js";
import { ProfilerApp } from "./apps/profiler-app.js";
import { registerSettings, applySettings } from "./util/settings.js";

// --- Install early instrumentation (import time) ---------------------------
installHookProfiler();
installAssetProfiler();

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
    // v12: array of control groups, each with a `tools` array.
    const group = controls.find((c) => c.name === "token") ?? controls[0];
    group?.tools?.push(tool);
  } else if (controls && typeof controls === "object") {
    // v13: record of control groups keyed by name.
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
  store.recordLifecycle("init");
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

Hooks.on("setup", () => store.recordLifecycle("setup"));
Hooks.on("canvasReady", () => store.recordLifecycle("canvasReady"));

Hooks.once("ready", () => {
  store.recordLifecycle("ready");
  const mod = game.modules.get(MODULE_ID);
  const api = { open: openProfiler, store, reset: () => store.reset(), snapshot: () => store.snapshot() };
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
