/**
 * Shared source attribution: map a stack frame or script URL back to the
 * Foundry package (module / system / world) that owns it.
 *
 * Used by the hook profiler, the LoAF profiler, and the error profiler so they
 * all attribute the same way. Frames that can't be resolved fall into an
 * explicit "unknown" bucket (NOT "core") — a listener registered before this
 * profiler installs, or minified code whose `//# sourceURL` was rewritten,
 * cannot be attributed and must not be silently blamed on Foundry core.
 */

const SOURCE_RE = /\/(modules|systems|worlds)\/([^/?#]+)\//;
const URL_RE = /(https?:\/\/[^\s)'"]+)|(\/(?:modules|systems|worlds)\/[^\s)'"]+)/;

const typeOf = (kind) => (kind === "modules" ? "module" : kind === "systems" ? "system" : "world");

/**
 * Attribute a single URL/path to a package.
 * @returns {{id: string, type: string} | null}
 */
export function attributeUrl(url) {
  if (typeof url !== "string") return null;
  const m = SOURCE_RE.exec(url);
  if (!m) return null;
  return { id: m[2], type: typeOf(m[1]) };
}

/**
 * Walk a stack string and return the first package frame that isn't `skipId`.
 * @param {string} stack       An Error().stack value.
 * @param {string} [skipId]    A module id to skip (e.g. this profiler itself).
 * @returns {{id: string, type: string}}  `{id:"unknown",type:"unknown"}` if none.
 */
export function attributeStack(stack, skipId) {
  for (const line of String(stack ?? "").split("\n")) {
    const m = SOURCE_RE.exec(line);
    if (!m) continue;
    if (skipId && m[1] === "modules" && m[2] === skipId) continue;
    return { id: m[2], type: typeOf(m[1]) };
  }
  return { id: "unknown", type: "unknown" };
}

/** First script URL/path in a stack, skipping `skipId`'s own frames. */
export function firstScriptUrl(stack, skipId) {
  for (const line of String(stack ?? "").split("\n")) {
    const u = URL_RE.exec(line);
    if (!u) continue;
    const url = u[0];
    if (skipId && url.includes(`/modules/${skipId}/`)) continue;
    return url;
  }
  return null;
}
