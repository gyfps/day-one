// Day One — shared logic for the browser app and the Node build scripts.
// Features describe a token using only its first 24 hours after graduating.

export const HOUR = 3600;
export const DAY = 86400;
export const round = (v, n = 4) => (v === null || v === undefined || !Number.isFinite(v) ? null : Number(v.toPrecision(n)));


export const FEATURES = [
  // key, label shown in the app, how to bucket it for base rates
  ['vol24', 'Day-one volume', [20e3, 100e3, 300e3, 1e6]],
  ['early', 'Share of day-one volume in the first 2 hours', [0.5, 0.7, 0.85, 0.95]],
  ['peak', 'Peak, as a multiple of the opening price', [1.5, 2.5, 5, 10]],
  ['fromPeak', 'Close after 24h, as a share of the peak', [0.05, 0.15, 0.3, 0.6]],
  ['net', 'Close after 24h vs. opening price', [0.1, 0.3, 0.7, 1.5]],
  ['fade', 'Volume in hours 13–24 vs. hours 1–12', [0.02, 0.1, 0.3, 1]],
  ['quiet', 'Hours with no trades', [0, 2, 5, 10]],
  ['mcap', 'Market cap after 24h', [10e3, 30e3, 100e3, 300e3]],
  ['socials', 'Social links (X, Telegram, website)', [0, 1, 2]],
];

export function features(c, info, supply) {
  const vol = c.map((k) => k.v || 0);
  const vol24 = vol.reduce((s, v) => s + v, 0);
  const open = c.find((k) => k.o)?.o;
  const highs = c.map((k) => k.h || 0);
  const peakPrice = Math.max(...highs);
  const close = c[23].c;
  const first12 = vol.slice(0, 12).reduce((s, v) => s + v, 0);
  const last12 = vol.slice(12).reduce((s, v) => s + v, 0);
  return {
    vol24: round(vol24),
    early: vol24 ? round((vol[0] + vol[1]) / vol24, 3) : null,
    peak: open ? round(peakPrice / open, 3) : null,
    fromPeak: peakPrice ? round(close / peakPrice, 3) : null,
    net: open ? round(close / open, 3) : null,
    fade: first12 ? round(last12 / first12, 3) : null,
    quiet: vol.filter((v) => v === 0).length,
    mcap: supply ? round(close * supply) : null,
    socials: info ? (info.twitter ? 1 : 0) + (info.telegram ? 1 : 0) + (info.website ? 1 : 0) : null,
  };
}


/* ----------------------------------------------------------- outcome */

// Alive at day 30: still trading (≥ $1,000 a day around day 30) and not down
// more than 90% from where it closed its first day.
export function outcome(f, c, d30) {
  const close24 = c[23].c;
  if (!d30 || d30.close === null) return { alive: false, mult: 0, why: 'no trades near day 30' };
  const mult = close24 ? d30.close / close24 : 0;
  const alive = d30.volume >= 1000 && mult >= 0.1;
  return { alive, mult: round(mult, 3), vol30: round(d30.volume), why: alive ? 'trading' : (d30.volume < 1000 ? 'volume dried up' : 'down >90%') };
}


/* ------------------------------------------------------------ the model */

// How each feature enters the model. Heavy-tailed money amounts and multiples
// are logged so one outlier doesn't dominate.
const TRANSFORM = {
  vol24: (x) => Math.log10(1 + x), early: (x) => x, peak: (x) => Math.log10(x), fromPeak: (x) => x,
  net: (x) => Math.log10(Math.max(x, 1e-4)), fade: (x) => Math.log10(0.01 + x), quiet: (x) => x,
  mcap: (x) => Math.log10(1 + x), socials: (x) => x,
};
export const MODEL_KEYS = Object.keys(TRANSFORM);

export function vectorise(f, model) {
  return MODEL_KEYS.map((k, i) => {
    const raw = f[k];
    const v = raw === null || raw === undefined ? model.mean[i] : TRANSFORM[k](raw);
    return (v - model.mean[i]) / (model.std[i] || 1);
  });
}

export function predict(f, model) {
  const x = vectorise(f, model);
  const z = model.b + x.reduce((s, xi, i) => s + xi * model.w[i], 0);
  return 1 / (1 + Math.exp(-z));
}

// Which features pushed this token's odds up or down the most.
export function reasons(f, model, n = 3) {
  const x = vectorise(f, model);
  return MODEL_KEYS.map((k, i) => ({ key: k, effect: x[i] * model.w[i] }))
    .filter((r) => f[r.key] !== null && f[r.key] !== undefined)
    .sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect)).slice(0, n);
}

export function bucketOf(key, value) {
  const edges = FEATURES.find((x) => x[0] === key)?.[2] || [];
  if (value === null || value === undefined) return null;
  let i = 0; while (i < edges.length && value > edges[i]) i++;
  return i;
}

export function bucketLabel(key, i) {
  const edges = FEATURES.find((x) => x[0] === key)?.[2] || [];
  // Whole-number features read better as counts than as ranges.
  if (key === 'socials') return ['None', 'One', 'Two', 'All three'][i] || String(i);
  if (key === 'quiet') {
    const lo = i === 0 ? 0 : edges[i - 1] + 1;
    if (i === edges.length) return `more than ${edges[edges.length - 1]} hours`;
    const hi = edges[i];
    return lo === hi ? `${hi} ${hi === 1 ? 'hour' : 'hours'}` : `${lo} to ${hi} hours`;
  }
  const fmt = (v) => fmtFeature(key, v);
  if (i === 0) return `${fmt(edges[0])} or less`;
  if (i === edges.length) return `more than ${fmt(edges[edges.length - 1])}`;
  return `${fmt(edges[i - 1])} to ${fmt(edges[i])}`;
}

export function fmtFeature(key, v) {
  if (v === null || v === undefined) return '—';
  switch (key) {
    case 'vol24': case 'mcap': return fmtUsd(v);
    case 'early': case 'fromPeak': return Math.round(v * 100) + '%';
    case 'peak': case 'net': case 'fade': return (v >= 10 ? Math.round(v) : v >= 1 ? v.toFixed(1) : v.toFixed(2)) + '×';
    case 'quiet': return v + (v === 1 ? ' hour' : ' hours');
    case 'socials': return String(v);
    default: return String(v);
  }
}

export function fmtUsd(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e9) return '$' + (a / 1e9).toFixed(1) + 'B';
  if (a >= 1e6) return '$' + (a / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
  if (a >= 1e3) return '$' + (a / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'k';
  if (a >= 1) return '$' + a.toFixed(0);
  if (a === 0) return '$0';
  return '$' + a.toPrecision(2);
}
