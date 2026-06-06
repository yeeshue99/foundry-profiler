/** Small, dependency-free formatting + inline-SVG sparkline helpers. */

export function fmtMs(n) {
  if (n == null || Number.isNaN(n)) return "—";
  if (n >= 1000) return `${(n / 1000).toFixed(2)} s`;
  if (n >= 100) return `${n.toFixed(0)} ms`;
  if (n >= 10) return `${n.toFixed(1)} ms`;
  return `${n.toFixed(2)} ms`;
}

export function fmtBytes(n) {
  if (n == null || Number.isNaN(n)) return "—";
  if (n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
  const v = n / 1024 ** i;
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function fmtNum(n) {
  if (n == null || Number.isNaN(n)) return "—";
  return n.toLocaleString();
}

/**
 * Build an inline SVG sparkline from a numeric series.
 * @param {Array<object|number>} series
 * @param {(d:any)=>number} accessor
 * @param {{width?:number,height?:number,stroke?:string}} [opts]
 * @returns {string} SVG markup (safe to inject; numeric content only).
 */
export function sparkline(series, accessor = (d) => d, opts = {}) {
  const { width = 240, height = 44, stroke = "var(--fp-accent, #4b8bbe)" } = opts;
  const vals = series.map(accessor).filter((v) => Number.isFinite(v));
  if (vals.length < 2) {
    return `<svg class="fp-spark" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none"></svg>`;
  }

  let min = Math.min(...vals);
  let max = Math.max(...vals);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const pad = 2;
  const stepX = (width - pad * 2) / (vals.length - 1);
  const scaleY = (height - pad * 2) / (max - min);

  const points = vals
    .map((v, i) => {
      const x = pad + i * stepX;
      const y = height - pad - (v - min) * scaleY;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const last = vals[vals.length - 1];
  const lastX = pad + (vals.length - 1) * stepX;
  const lastY = height - pad - (last - min) * scaleY;

  return (
    `<svg class="fp-spark" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">` +
    `<polyline fill="none" stroke="${stroke}" stroke-width="1.5" points="${points}" />` +
    `<circle cx="${lastX.toFixed(1)}" cy="${lastY.toFixed(1)}" r="2" fill="${stroke}" />` +
    `</svg>`
  );
}

/** min / max / avg / last over a numeric series (nulls ignored). */
export function stats(series, accessor = (d) => d) {
  const vals = series.map(accessor).filter((v) => Number.isFinite(v));
  if (!vals.length) return { min: null, max: null, avg: null, last: null };
  const sum = vals.reduce((a, b) => a + b, 0);
  return {
    min: Math.min(...vals),
    max: Math.max(...vals),
    avg: sum / vals.length,
    last: vals[vals.length - 1]
  };
}
