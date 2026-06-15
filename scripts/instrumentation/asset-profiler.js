/**
 * Asset / network load profiling.
 *
 * Uses a `PerformanceObserver` on "resource" entries, which captures every
 * network-loaded asset (images, audio, video, fonts, JSON, scripts, styles)
 * regardless of which loader fetched it — covering Foundry's TextureLoader,
 * AudioHelper, and ad-hoc `fetch`/`<img>` loads alike.
 *
 * `buffered: true` replays entries that completed before the observer was
 * attached, so loads during early page boot are still captured.
 */

import { store } from "../store.js";

let observer = null;

const EXT_CATEGORY = [
  [/\.(png|jpe?g|webp|gif|bmp|svg|avif|ktx2?|basis)(\?|$)/i, "image"],
  [/\.(webm|mp4|m4v|ogv|mov)(\?|$)/i, "video"],
  [/\.(ogg|mp3|wav|flac|m4a|opus|aac)(\?|$)/i, "audio"],
  [/\.(woff2?|ttf|otf|eot)(\?|$)/i, "font"],
  [/\.(json|db)(\?|$)/i, "data"],
  [/\.(m?js)(\?|$)/i, "script"],
  [/\.css(\?|$)/i, "style"]
];

export function categorize(name, initiatorType) {
  for (const [re, cat] of EXT_CATEGORY) if (re.test(name)) return cat;
  // Fall back to the browser's initiatorType bucket.
  switch (initiatorType) {
    case "img":
      return "image";
    case "css":
    case "link":
      return "style";
    case "script":
      return "script";
    case "audio":
      return "audio";
    case "video":
      return "video";
    default:
      return initiatorType || "other";
  }
}

export function shortName(url) {
  try {
    const base = typeof window !== "undefined" ? window.location?.href : undefined;
    const u = new URL(url, base);
    return decodeURIComponent(u.pathname.split("/").pop() || u.pathname);
  } catch {
    return url;
  }
}

function toAsset(entry) {
  const encoded = entry.encodedBodySize || 0;
  const decoded = entry.decodedBodySize || 0;
  const transfer = entry.transferSize || 0;
  // transferSize 0 with a non-zero body usually means a cache hit.
  const cached = transfer === 0 && (encoded > 0 || decoded > 0);
  return {
    name: shortName(entry.name),
    url: entry.name,
    type: entry.initiatorType,
    category: categorize(entry.name, entry.initiatorType),
    duration: entry.duration,
    size: transfer || encoded || decoded || 0,
    decodedSize: decoded,
    cached,
    startTime: Number(entry.startTime.toFixed(1))
  };
}

export function installAssetProfiler() {
  if (typeof PerformanceObserver === "undefined") return;
  if (observer) return;

  observer = new PerformanceObserver((list) => {
    if (!store.config.enableAssets) return;
    for (const entry of list.getEntries()) {
      store.recordAsset(toAsset(entry));
    }
  });

  try {
    observer.observe({ type: "resource", buffered: true });
  } catch {
    // Older engines: no `buffered` support on typed observe.
    observer.observe({ entryTypes: ["resource"] });
  }
}

// --- Compendium index timing + per-scene asset budget ----------------------

let sceneWindow = null;

/** Wrap CompendiumCollection#getIndex to time per-pack index loads. */
function wrapGetIndex() {
  const proto = globalThis.foundry?.documents?.collections?.CompendiumCollection?.prototype;
  if (!proto || typeof proto.getIndex !== "function" || proto.getIndex.__fpWrapped) return;
  const orig = proto.getIndex;
  const fn = async function profiledGetIndex(...args) {
    if (!store.config.enableCompendiumTiming) return orig.apply(this, args);
    const t0 = performance.now();
    const result = await orig.apply(this, args);
    try {
      const id = this.metadata?.id ?? this.collection ?? "pack";
      store.recordPackIndex(id, performance.now() - t0, this.index?.size ?? result?.size ?? 0);
    } catch {
      /* ignore */
    }
    return result;
  };
  fn.__fpWrapped = true;
  fn.__fpOrig = orig;
  proto.getIndex = fn;
}

/**
 * Bound each scene's asset cost by the canvasInit -> canvasReady span and the
 * resource entries that landed within it. Computed after a short delay so
 * late-arriving texture loads are included.
 */
function installSceneBudget() {
  Hooks.on("canvasInit", () => {
    if (!store.config.enableCompendiumTiming) return;
    sceneWindow = { t0: performance.now(), id: canvas?.scene?.id, name: canvas?.scene?.name };
  });
  Hooks.on("canvasReady", () => {
    if (!store.config.enableCompendiumTiming || !sceneWindow) return;
    const t1 = performance.now();
    const w = sceneWindow;
    sceneWindow = null;
    setTimeout(() => {
      const inWin = store.assets.filter((a) => a.startTime >= w.t0 && a.startTime <= t1);
      const bytes = inWin.reduce((s, a) => s + (a.size || 0), 0);
      store.recordSceneBudget({ sceneId: w.id, name: w.name || "(scene)", spanMs: t1 - w.t0, count: inWin.length, bytes });
    }, 2000);
  });
}

/** Install the compendium + scene-budget extensions (call once, after core loads). */
export function installAssetExtras() {
  wrapGetIndex();
  installSceneBudget();
}
