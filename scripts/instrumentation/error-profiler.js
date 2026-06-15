/**
 * Error / deprecation capture, attributed per package.
 *
 * "Bad module" is about stability and old-API usage as much as raw speed: a
 * module spamming errors or calling removed v13 APIs is bad even at 60fps.
 *
 * Captures, attributing each to a package by stack frame (/modules|systems/<id>/):
 *   - console.error / console.warn        (pass-through wrappers)
 *   - window "error" / "unhandledrejection" listeners
 *   - the Foundry "error" hook funnel (Hooks.onError)
 *   - foundry.utils.logCompatibilityWarning (deprecated-API usage)
 *
 * SAFETY: this never swallows anything. Wrappers always call the original; the
 * window listeners never call preventDefault. Everything is gated on config so
 * it can be turned off, and uninstall() restores the originals.
 */

import { store, MODULE_ID } from "../store.js";
import { attributeStack } from "../util/attribution.js";

let installed = false;
const originals = {};

// Re-entrancy guard: logCompatibilityWarning routes its message through
// console.warn/error, so without this a single deprecated call would be counted
// once as a deprecation AND again as a console warning.
let inDeprecation = false;

// Throttle the console hot path: a noisy loop (deprecation spam, bulk-op
// validation warnings) must not drive thousands of stack captures per second.
const MAX_CONSOLE_PER_SEC = 60;
const consoleWindow = { start: -1, count: 0 };

function underConsoleBudget() {
  const now = store.elapsed();
  if (consoleWindow.start < 0 || now - consoleWindow.start >= 1000) {
    consoleWindow.start = now;
    consoleWindow.count = 0;
  }
  if (consoleWindow.count >= MAX_CONSOLE_PER_SEC) return false;
  consoleWindow.count++;
  return true;
}

function attribute(stack) {
  return attributeStack(stack, MODULE_ID);
}

function recordFromArgs(level, args) {
  if (!store.config.enableErrors) return;
  if (inDeprecation) return; // already tallied as a deprecation
  if (!underConsoleBudget()) return; // throttle log storms
  // Prefer an Error's own stack; otherwise the call site.
  const errArg = args.find((a) => a instanceof Error);
  const stack = errArg?.stack ?? new Error().stack;
  const src = attribute(stack);
  const message = args
    .map((a) => (a instanceof Error ? a.message : typeof a === "string" ? a : safeStr(a)))
    .join(" ");
  store.recordError({ level, id: src.id, type: src.type, message });
}

function safeStr(v) {
  try {
    return typeof v === "object" ? JSON.stringify(v) : String(v);
  } catch {
    return String(v);
  }
}

function onWindowError(event) {
  if (!store.config.enableErrors) return;
  const stack = event.error?.stack ?? `${event.filename}:${event.lineno}`;
  const src = attribute(stack);
  store.recordError({ level: "error", id: src.id, type: src.type, message: event.message || "uncaught error" });
}

function onRejection(event) {
  if (!store.config.enableErrors) return;
  const reason = event.reason;
  const stack = reason?.stack ?? safeStr(reason);
  const src = attribute(stack);
  store.recordError({ level: "error", id: src.id, type: src.type, message: reason?.message ?? "unhandled rejection" });
}

function onFoundryError(...args) {
  if (!store.config.enableErrors) return;
  // Hooks.onError calls the "error" hook as (location, error, context).
  const err = args.find((a) => a instanceof Error);
  const src = attribute(err?.stack ?? new Error().stack);
  store.recordError({ level: "error", id: src.id, type: src.type, message: err?.message ?? String(args[0] ?? "error") });
}

export function installErrorProfiler() {
  if (installed) return;
  installed = true;

  // console.error / console.warn pass-through wrappers.
  for (const [level, method] of [["error", "error"], ["warn", "warn"]]) {
    const orig = console[method];
    originals[method] = orig;
    console[method] = function profiledConsole(...args) {
      try {
        recordFromArgs(level, args);
      } catch {
        /* never let instrumentation break logging */
      }
      return orig.apply(this, args);
    };
  }

  if (typeof window !== "undefined") {
    window.addEventListener("error", onWindowError, { passive: true });
    window.addEventListener("unhandledrejection", onRejection, { passive: true });
  }

  Hooks.on("error", onFoundryError);

  // Deprecated-API usage via foundry.utils.logCompatibilityWarning.
  const utils = globalThis.foundry?.utils;
  if (utils && typeof utils.logCompatibilityWarning === "function") {
    const orig = utils.logCompatibilityWarning;
    originals.logCompatibilityWarning = orig;
    utils.logCompatibilityWarning = function profiledDeprecation(message, options) {
      try {
        if (store.config.enableDeprecations) {
          const src = attribute(new Error().stack);
          store.recordDeprecation({ id: src.id, type: src.type, api: String(message ?? "").slice(0, 80), message });
        }
      } catch {
        /* ignore */
      }
      // Suppress the console double-count while the original logs the warning.
      inDeprecation = true;
      try {
        return orig.call(this, message, options);
      } finally {
        inDeprecation = false;
      }
    };
  }
}

export function uninstallErrorProfiler() {
  if (!installed) return;
  if (originals.error) console.error = originals.error;
  if (originals.warn) console.warn = originals.warn;
  if (typeof window !== "undefined") {
    window.removeEventListener("error", onWindowError);
    window.removeEventListener("unhandledrejection", onRejection);
  }
  Hooks.off("error", onFoundryError);
  const utils = globalThis.foundry?.utils;
  if (utils && originals.logCompatibilityWarning) utils.logCompatibilityWarning = originals.logCompatibilityWarning;
  installed = false;
}
