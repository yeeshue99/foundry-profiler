/**
 * Hook / module timing.
 *
 * Strategy: patch `Hooks.on` (which `Hooks.once` delegates to internally, so a
 * separate `once` patch would double-wrap) so every registered listener is
 * wrapped in a timing shim. The shim is a no-op fast path unless
 * `store.timingActive()` is true. When active it times every listener so slow
 * ones can be flagged (FPS-drop diagnostics); whether the timing is rolled into
 * the per-module aggregates depends on `store.shouldAggregate(hook)`.
 *
 * Listeners are attributed to a package by parsing the call stack at
 * registration time (see util/attribution.js). Two coverage limits, by design:
 *   - Listeners registered in esmodule top-level code that ran BEFORE this
 *     profiler's import-time patch installed (including `library:true` modules,
 *     which load first) cannot be wrapped at all.
 *   - Minified/bundled code whose stack frame lacks a `/modules/<id>/` segment
 *     resolves to the explicit "unknown" bucket, never to Foundry core.
 *
 * Async listeners: hooks are never awaited, so the synchronous timing below is
 * only the part before the first `await`. When `trackAsyncHooks` is enabled we
 * additionally time the returned promise to settlement and record it separately.
 */

import { store, MODULE_ID } from "../store.js";
import { attributeStack } from "../util/attribution.js";

/** original listener fn -> wrapped fn, so `Hooks.off(hook, fn)` keeps working. */
const originalToWrapped = new WeakMap();

export function installHookProfiler() {
  if (Hooks.__foundryProfilerPatched) return;
  Hooks.__foundryProfilerPatched = true;

  const origOn = Hooks.on.bind(Hooks);
  const origOff = Hooks.off.bind(Hooks);

  Hooks.on = function patchedOn(hook, fn, options) {
    const src = attributeStack(new Error().stack, MODULE_ID);
    const wrapped = function profiledListener() {
      // Use `arguments` + apply to avoid allocating a rest array on every hook
      // invocation (hot hooks like updateToken/refreshToken fire constantly).
      if (!store.timingActive()) return fn.apply(this, arguments);
      const t0 = performance.now();
      let result;
      try {
        result = fn.apply(this, arguments);
      } catch (err) {
        store.onHookListener(src, hook, performance.now() - t0);
        throw err;
      }
      store.onHookListener(src, hook, performance.now() - t0);
      // Optionally measure the awaited tail of an async listener.
      if (store.config.trackAsyncHooks && result && typeof result.then === "function") {
        const settle = () => store.onHookSettle(src, hook, performance.now() - t0);
        result.then(settle, settle);
      }
      return result;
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
