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
