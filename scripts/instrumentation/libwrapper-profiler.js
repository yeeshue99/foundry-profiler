/**
 * libWrapper-aware attribution.
 *
 * Modules that wrap/override hot core methods are a top cause of slowdowns and
 * conflicts, which directly answers "which module is bad". When the lib-wrapper
 * module is active we subscribe to its conflict feed.
 *
 * NOTE: libWrapper does not expose a public API for already-accumulated
 * conflicts (its `LibWrapperStats` is internal and not on the public object),
 * so we can only capture conflicts DETECTED after we subscribe. The
 * `libWrapper.ConflictDetected` hook is called with POSITIONAL arguments
 * (package_id, conflicting_id, wrapper_name, target_strings) — not a single
 * object. No-op when lib-wrapper isn't active.
 */

import { store } from "../store.js";

let installed = false;

export function installLibwrapperProfiler() {
  if (installed) return;
  const active = !!globalThis.libWrapper && !!game.modules?.get("lib-wrapper")?.active;
  store.libwrapper.active = active;
  if (!active) return;
  installed = true;

  // Positional signature per the libWrapper docs. Do NOT return false here —
  // returning false would suppress libWrapper's own user-facing conflict notice.
  Hooks.on("libWrapper.ConflictDetected", (packageId, conflictingId, wrapperName, targets) => {
    try {
      store.libwrapper.conflicts.push({
        module: packageId ?? "unknown",
        conflicting: conflictingId ?? "",
        target: Array.isArray(targets) ? targets.join(", ") : (wrapperName ?? "")
      });
      if (store.libwrapper.conflicts.length > 200) store.libwrapper.conflicts.shift();
    } catch {
      /* never interfere with libWrapper */
    }
  });
}
