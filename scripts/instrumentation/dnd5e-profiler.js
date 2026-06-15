/**
 * dnd5e-specific instrumentation (opt-in: enableSystemProfile).
 *
 * The biggest dnd5e stutter sources are invisible to generic hook timing:
 *   - Actor data preparation (prepareData re-runs on every update / effect
 *     change and scales with item count)
 *   - per-item final-attribute prep
 *   - activity use (rolls / item use) end-to-end
 *
 * We feature-detect `game.system.id === "dnd5e"` and wrap the live class methods
 * with call-through timing (verified at runtime, not hard-coded), plus time the
 * activity-use span via dnd5e hooks. Installed at `ready` so the classes exist.
 * Off by default because wrapping prepareData adds per-call overhead.
 */

import { store } from "../store.js";

let installed = false;
const wrapped = [];

/** Wrap a synchronous prototype method with call-through timing. */
function timeMethod(proto, name, label, metaFn) {
  if (!proto || typeof proto[name] !== "function") return;
  const orig = proto[name];
  if (orig.__fpWrapped) return;
  const fn = function profiledSystemMethod(...args) {
    const t0 = performance.now();
    const result = orig.apply(this, args);
    try {
      store.recordDnd5e(label, performance.now() - t0, metaFn ? metaFn(this) : null);
    } catch {
      /* ignore */
    }
    return result;
  };
  fn.__fpWrapped = true;
  fn.__fpOrig = orig;
  proto[name] = fn;
  wrapped.push({ proto, name });
}

export function installDnd5eProfiler() {
  if (installed) return;
  if (game.system?.id !== "dnd5e" || !store.config.enableSystemProfile) return;
  installed = true;

  const actorProto = CONFIG.Actor?.documentClass?.prototype;
  const itemProto = CONFIG.Item?.documentClass?.prototype;

  timeMethod(actorProto, "prepareData", "Actor#prepareData", (a) => ({ n: a?.items?.size ?? 0 }));
  // dnd5e Item5e final-attribute prep (name verified by feature detection).
  timeMethod(itemProto, "prepareFinalAttributes", "Item#prepareFinalAttributes", null);

  // Activity use span (dnd5e 4.x+ activities pipeline). Keyed by activity uuid.
  const starts = new Map();
  Hooks.on("dnd5e.preUseActivity", (activity) => {
    const key = activity?.uuid ?? activity?.id ?? "activity";
    starts.set(key, performance.now());
    if (starts.size > 200) starts.clear();
  });
  Hooks.on("dnd5e.postUseActivity", (activity) => {
    const key = activity?.uuid ?? activity?.id ?? "activity";
    const t0 = starts.get(key);
    if (t0 == null) return;
    starts.delete(key);
    store.recordDnd5e("activity:use", performance.now() - t0, null);
  });
}

export function uninstallDnd5eProfiler() {
  for (const { proto, name } of wrapped) {
    if (proto[name]?.__fpOrig) proto[name] = proto[name].__fpOrig;
  }
  wrapped.length = 0;
  installed = false;
}
