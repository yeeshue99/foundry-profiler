import { test } from "node:test";
import assert from "node:assert/strict";
import { categorize, shortName } from "../scripts/instrumentation/asset-profiler.js";

test("categorize classifies by file extension", () => {
  assert.equal(categorize("scene/floor.webp", "fetch"), "image");
  assert.equal(categorize("tokens/goblin.PNG", "img"), "image");
  assert.equal(categorize("music/ambient.ogg", "fetch"), "audio");
  assert.equal(categorize("video/intro.webm", "fetch"), "video");
  assert.equal(categorize("fonts/Signika.woff2", "css"), "font");
  assert.equal(categorize("data/items.db", "xmlhttprequest"), "data");
  assert.equal(categorize("module/main.js", "script"), "script");
  assert.equal(categorize("styles/theme.css", "link"), "style");
});

test("categorize ignores query strings", () => {
  assert.equal(categorize("art/map.jpg?v=12345", "fetch"), "image");
});

test("categorize falls back to initiatorType when extension is unknown", () => {
  assert.equal(categorize("https://example.com/api/data", "img"), "image");
  assert.equal(categorize("https://example.com/thing", "css"), "style");
  assert.equal(categorize("https://example.com/thing", "audio"), "audio");
  assert.equal(categorize("https://example.com/thing", "beacon"), "beacon");
  assert.equal(categorize("https://example.com/thing", ""), "other");
});

test("shortName extracts the decoded final path segment", () => {
  assert.equal(shortName("https://host/modules/foo/art/My%20Map.webp"), "My Map.webp");
  assert.equal(shortName("https://host/a/b/c.png?cache=1"), "c.png");
});

test("shortName returns the input when it is not a valid URL", () => {
  assert.equal(shortName("::::not a url::::"), "::::not a url::::");
});
