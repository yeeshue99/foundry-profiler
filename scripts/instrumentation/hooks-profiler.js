/**
 * Hook / module-init timing.
 *
 * Strategy: patch `Hooks.on` (which `Hooks.once` delegates to) so every
 * registered listener is wrapped in a timing shim. The shim is a no-op fast
 * path unless `store.shouldTimeHook(hook)` is true, so high-frequency hooks
 * stay cheap unless the user opts into "all" mode.
 *
 * Listeners are attributed to a module/system/world by parsing the call stack
 * at registration time and matching the originating script URL.
 *
 * NOTE: this must run as early as possible (it is invoked at module import,
 * before our `init` hook) so it is installed before other modules register
 * their listeners. Listeners registered before us cannot be attributed.
 */

import { store, MODULE_ID } from "../store.js";

/** original listener fn -> wrapped fn, so `Hooks.off(hook, fn)` keeps working. */
const originalToWrapped = new WeakMap();

const SOURCE_RE = /\/(modules|systems|worlds)\/([^/]+)\//;

/**
 * Walk the current call stack and find the first frame that belongs to a
 * module/system/world other than this profiler. Falls back to "core".
 * @returns {{ id: string, type: string }}
 */
function resolveSource() {
  const stack = new Error().stack ?? "";
  const lines = stack.split("\n");
  for (const line of lines) {
    const m = SOURCE_RE.exec(line);
    if (!m) continue;
    const kind = m[1]; // modules | systems | worlds
    const id = m[2];
    if (kind === "modules" && id === MODULE_ID) continue; // skip our own frames
    const type = kind === "modules" ? "module" : kind === "systems" ? "system" : "world";
    return { id, type };
  }
  return { id: "core", type: "core" };
}

export function installHookProfiler() {
  if (Hooks.__foundryProfilerPatched) return;
  Hooks.__foundryProfilerPatched = true;

  const origOn = Hooks.on.bind(Hooks);
  const origOff = Hooks.off.bind(Hooks);

  Hooks.on = function patchedOn(hook, fn, options) {
    const src = resolveSource();
    const wrapped = function profiledListener(...args) {
      if (!store.shouldTimeHook(hook)) return fn.apply(this, args);
      const t0 = performance.now();
      try {
        return fn.apply(this, args);
      } finally {
        store.recordHook(src, hook, performance.now() - t0);
      }
    };
    originalToWrapped.set(fn, wrapped);
    return origOn(hook, wrapped, options);
  };

  // Translate off-by-original-function into off-by-wrapped-function.
  Hooks.off = function patchedOff(hook, fn) {
    if (typeof fn === "function" && originalToWrapped.has(fn)) {
      return origOff(hook, originalToWrapped.get(fn));
    }
    return origOff(hook, fn);
  };
}
