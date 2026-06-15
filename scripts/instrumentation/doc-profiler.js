/**
 * Document-CRUD timing.
 *
 * In-play stutter usually lives in document writes: dragging a token fires
 * `updateToken` storms, rolling fires `createChatMessage`, combat fires
 * `updateCombat`/`updateActor`. This collector counts those operations and, for
 * updates, times the end-to-end span between the `pre*` hook (fired on the
 * initiating client before the DB request) and the matching `*` hook (fired
 * when the change is applied) — i.e. the perceived round-trip latency.
 *
 * Aggregation is independent of `hookProfileMode`: these are always tracked
 * (when enableDocOps) since they are the point of this view. Per-frame hooks
 * like `updateToken` are sample-capped in the store to avoid self-jank.
 */

import { store } from "../store.js";

// Curated document types worth watching. Hooks fire as `create<Type>` /
// `update<Type>` / `delete<Type>` (+ `pre` variants). Registering a hook that
// never fires (a type absent in this world/system) is harmless.
const DOC_TYPES = [
  "Actor", "Item", "ActiveEffect", "Token", "Combat", "Combatant", "ChatMessage",
  "Scene", "Wall", "Tile", "Drawing", "MeasuredTemplate", "AmbientLight",
  "AmbientSound", "Note", "JournalEntry", "Macro", "Playlist", "RollTable",
  "Card", "Cards", "User"
];

let installed = false;
const pending = new Map(); // `uuid` -> performance.now() at preUpdate

function installed_guard() {
  return store.config.enableDocOps;
}

export function installDocProfiler() {
  if (installed) return;
  installed = true;

  for (const type of DOC_TYPES) {
    // Update: time the pre -> post span on the initiating client.
    Hooks.on(`preUpdate${type}`, (doc) => {
      if (!installed_guard()) return;
      if (doc?.uuid) {
        pending.set(doc.uuid, performance.now());
        // Bounded FIFO: evict only the oldest entry so a burst doesn't zero out
        // the span metric for the following batch (Map preserves insertion order).
        if (pending.size > 1000) pending.delete(pending.keys().next().value);
      }
    });
    Hooks.on(`update${type}`, (doc) => {
      if (!installed_guard()) return;
      let span = null;
      if (doc?.uuid && pending.has(doc.uuid)) {
        span = performance.now() - pending.get(doc.uuid);
        pending.delete(doc.uuid);
      }
      store.recordDocOp(`update${type}`, span ?? 0, span);
    });

    // Create / delete: frequency is the signal (chat spam, mass deletes).
    Hooks.on(`create${type}`, () => {
      if (!installed_guard()) return;
      store.recordDocOp(`create${type}`, 0, null);
    });
    Hooks.on(`delete${type}`, () => {
      if (!installed_guard()) return;
      store.recordDocOp(`delete${type}`, 0, null);
    });
  }
}
