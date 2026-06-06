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
