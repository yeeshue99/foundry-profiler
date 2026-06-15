import { test } from "node:test";
import assert from "node:assert/strict";
import { store, LIFECYCLE_HOOKS } from "../scripts/store.js";

// The store is a singleton; reset state and apply a known config before each case.
function fresh(config = {}) {
  store.reset();
  Object.assign(
    store.config,
    {
      hookProfileMode: "lifecycle",
      flagSlowHooks: true,
      slowHookThreshold: 10,
      maxSlowEvents: 400,
      flagLongFrames: true,
      longFrameThreshold: 50,
      maxLongFrames: 400
    },
    config
  );
}

test("timingActive is true when aggregating OR flagging slow hooks", () => {
  fresh({ hookProfileMode: "off", flagSlowHooks: false });
  assert.equal(store.timingActive(), false);
  fresh({ hookProfileMode: "off", flagSlowHooks: true });
  assert.equal(store.timingActive(), true);
  fresh({ hookProfileMode: "lifecycle", flagSlowHooks: false });
  assert.equal(store.timingActive(), true);
});

test("shouldAggregate respects the mode", () => {
  fresh({ hookProfileMode: "all" });
  assert.equal(store.shouldAggregate("updateToken"), true);
  fresh({ hookProfileMode: "lifecycle" });
  assert.equal(store.shouldAggregate("ready"), LIFECYCLE_HOOKS.has("ready"));
  assert.equal(store.shouldAggregate("updateToken"), false);
  fresh({ hookProfileMode: "off" });
  assert.equal(store.shouldAggregate("ready"), false);
});

test("onHookListener flags listeners at/above the threshold only", () => {
  fresh({ hookProfileMode: "off", flagSlowHooks: true, slowHookThreshold: 10 });
  const src = { id: "mod-a", type: "module" };
  store.onHookListener(src, "updateToken", 25);
  store.onHookListener(src, "updateToken", 5); // below threshold -> ignored
  assert.equal(store.slowHooks.length, 1);
  assert.deepEqual(
    { hook: store.slowHooks[0].hook, id: store.slowHooks[0].id, duration: store.slowHooks[0].duration },
    { hook: "updateToken", id: "mod-a", duration: 25 }
  );
});

test("slow flagging works even when aggregation excludes the hook", () => {
  fresh({ hookProfileMode: "lifecycle", flagSlowHooks: true, slowHookThreshold: 8 });
  store.onHookListener({ id: "mod-c", type: "module" }, "renderChatMessage", 40);
  assert.equal(store.slowHooks.length, 1); // flagged
  assert.equal(store.modules.has("mod-c"), false); // but not aggregated (non-lifecycle)
});

test("onHookListener aggregates only in-scope hooks", () => {
  fresh({ hookProfileMode: "lifecycle", flagSlowHooks: false });
  const src = { id: "mod-b", type: "module" };
  store.onHookListener(src, "ready", 3); // lifecycle -> aggregated
  store.onHookListener(src, "updateToken", 3); // not lifecycle -> not aggregated
  const mod = store.modules.get("mod-b");
  assert.ok(mod && mod.hooks.has("ready"));
  assert.equal(mod.hooks.has("updateToken"), false);
});

test("slow-event log is a capped ring buffer", () => {
  fresh({ hookProfileMode: "off", flagSlowHooks: true, slowHookThreshold: 1, maxSlowEvents: 5 });
  for (let i = 0; i < 20; i++) store.onHookListener({ id: "m", type: "module" }, "h", 10);
  assert.equal(store.slowHooks.length, 5);
});

test("recordLongFrame respects the flag", () => {
  fresh({ flagLongFrames: true });
  store.recordLongFrame(80);
  assert.equal(store.longFrames.length, 1);
  assert.equal(store.longFrames[0].frameMs, 80);

  fresh({ flagLongFrames: false });
  store.recordLongFrame(80);
  assert.equal(store.longFrames.length, 0);
});

test("snapshot includes diagnostics; reset clears them", () => {
  fresh({ hookProfileMode: "off", flagSlowHooks: true, slowHookThreshold: 1 });
  store.onHookListener({ id: "m", type: "module" }, "h", 10);
  store.recordLongFrame(99);

  const snap = store.snapshot();
  assert.equal(snap.slowHooks.length, 1);
  assert.equal(snap.longFrames.length, 1);
  assert.equal(snap.longFrames[0].frameMs, 99);

  store.reset();
  assert.equal(store.slowHooks.length, 0);
  assert.equal(store.longFrames.length, 0);
});

test("recordLoaf aggregates per package and picks the dominant owner", () => {
  fresh();
  store.recordLoaf({
    t: 100,
    duration: 80,
    blockingDuration: 30,
    layoutMs: 5,
    scripts: [
      { id: "mod-a", type: "module", duration: 60, forced: 2, fn: "onTick" },
      { id: "mod-b", type: "module", duration: 10, forced: 0, fn: "x" }
    ]
  });
  assert.equal(store.loaf.frames, 1);
  assert.equal(store.loaf.packages.get("mod-a").scriptMs, 60);
  assert.equal(store.loaf.events[0].owner, "mod-a"); // dominant script time
  assert.equal(store.loaf.events[0].ownerMs, 60);
});

test("recordDocOp aggregates counts and pre->post spans", () => {
  fresh();
  store.recordDocOp("updateToken", 0.5, 12);
  store.recordDocOp("updateToken", 0.7, 20);
  store.recordDocOp("createChatMessage", 0, null); // count-only
  const tok = store.docOps.get("updateToken");
  assert.equal(tok.count, 2);
  assert.equal(tok.spanCount, 2);
  assert.equal(tok.spanMax, 20);
  assert.equal(store.docOps.get("createChatMessage").count, 1);
});

test("recordError tallies per module and recordDeprecation dedups by api", () => {
  fresh();
  store.recordError({ level: "error", id: "mod-x", type: "module", message: "boom" });
  store.recordError({ level: "warn", id: "mod-x", type: "module", message: "careful" });
  const m = store.errors.perModule.get("mod-x");
  assert.equal(m.error, 1);
  assert.equal(m.warn, 1);
  assert.equal(store.errors.log.length, 2);

  store.recordDeprecation({ id: "mod-y", type: "module", api: "Old.thing", message: "deprecated" });
  store.recordDeprecation({ id: "mod-y", type: "module", api: "Old.thing", message: "deprecated" });
  assert.equal(store.deprecations.size, 1);
  assert.equal(store.deprecations.get("mod-y|Old.thing").count, 2);
});

test("reset clears the new diagnostics buckets", () => {
  fresh();
  store.recordLoaf({ t: 1, duration: 60, blockingDuration: 10, layoutMs: 0, scripts: [{ id: "m", type: "module", duration: 60, forced: 0, fn: "f" }] });
  store.recordDocOp("updateActor", 1, 5);
  store.recordError({ level: "error", id: "m", type: "module", message: "e" });
  store.recordDeprecation({ id: "m", type: "module", api: "a", message: "d" });
  store.reset();
  assert.equal(store.loaf.frames, 0);
  assert.equal(store.loaf.packages.size, 0);
  assert.equal(store.docOps.size, 0);
  assert.equal(store.errors.log.length, 0);
  assert.equal(store.deprecations.size, 0);
});
