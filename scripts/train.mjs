// Fits the day-one survival model and the base-rate tables shown in the app.
// Pure functions, no network: input is the cohort, output is JSON for data/.

import { FEATURES, MODEL_KEYS, bucketOf } from '../lib/dayone.js';

const TRANSFORM_PROBE = { mean: MODEL_KEYS.map(() => 0), std: MODEL_KEYS.map(() => 1) };

function transformed(rows, vectorise) {
  return rows.map((r) => vectorise(r.f, TRANSFORM_PROBE));
}

// Plain logistic regression with L2, full-batch gradient descent.
export function fitLogistic(X, y, { l2 = 0.02, lr = 0.3, iters = 3000 } = {}) {
  const d = X[0].length, n = X.length;
  let w = new Array(d).fill(0), b = 0;
  const pos = y.reduce((s, v) => s + v, 0);
  b = Math.log((pos + 1) / (n - pos + 1));
  for (let it = 0; it < iters; it++) {
    const gw = new Array(d).fill(0); let gb = 0;
    for (let i = 0; i < n; i++) {
      const z = b + X[i].reduce((s, x, j) => s + x * w[j], 0);
      const p = 1 / (1 + Math.exp(-z));
      const e = p - y[i];
      gb += e;
      for (let j = 0; j < d; j++) gw[j] += e * X[i][j];
    }
    for (let j = 0; j < d; j++) w[j] -= lr * (gw[j] / n + l2 * w[j]);
    b -= lr * gb / n;
  }
  return { w, b };
}

export function auc(scores, y) {
  const pairs = scores.map((s, i) => [s, y[i]]).sort((a, b) => a[0] - b[0]);
  let rank = 0, sumPos = 0, nPos = 0, nNeg = 0;
  for (let i = 0; i < pairs.length; i++) {
    let j = i; while (j + 1 < pairs.length && pairs[j + 1][0] === pairs[i][0]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) { if (pairs[k][1]) { sumPos += avg; nPos++; } else nNeg++; }
    i = j;
  }
  return nPos && nNeg ? (sumPos - (nPos * (nPos + 1)) / 2) / (nPos * nNeg) : null;
}

/**
 * @param rows [{ f: features, alive: boolean, createdAt }]
 * @param vectorise from lib/dayone.js
 */
export function train(rows, vectorise) {
  const sorted = [...rows].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const raw = transformed(sorted, vectorise);
  // Missing values are filled with the column mean before scaling.
  const d = MODEL_KEYS.length;
  const mean = [], std = [];
  for (let j = 0; j < d; j++) {
    const col = raw.map((r, i) => (sorted[i].f[MODEL_KEYS[j]] === null || sorted[i].f[MODEL_KEYS[j]] === undefined ? null : r[j])).filter((v) => v !== null && Number.isFinite(v));
    const m = col.reduce((s, v) => s + v, 0) / (col.length || 1);
    const sd = Math.sqrt(col.reduce((s, v) => s + (v - m) ** 2, 0) / (col.length || 1)) || 1;
    mean.push(m); std.push(sd);
  }
  const model0 = { mean, std, w: new Array(d).fill(0), b: 0 };
  const X = sorted.map((r) => vectorise(r.f, model0));
  const y = sorted.map((r) => (r.alive ? 1 : 0));

  // Honest evaluation: train on the older 75%, test on the newest 25%.
  const cut = Math.floor(sorted.length * 0.75);
  const evalFit = fitLogistic(X.slice(0, cut), y.slice(0, cut));
  const score = (x, m) => 1 / (1 + Math.exp(-(m.b + x.reduce((s, xi, j) => s + xi * m.w[j], 0))));
  const testScores = X.slice(cut).map((x) => score(x, evalFit));
  const testY = y.slice(cut);
  const baseRate = y.reduce((s, v) => s + v, 0) / y.length;
  // Accuracy at the threshold that matches the base rate in the training set.
  const trainScores = X.slice(0, cut).map((x) => score(x, evalFit)).sort((a, b) => b - a);
  const k = Math.max(1, Math.round(baseRate * cut));
  const thr = trainScores[k - 1];
  const hits = testScores.filter((s, i) => (s >= thr ? 1 : 0) === testY[i]).length;
  const topDecile = testScores.map((s, i) => [s, testY[i]]).sort((a, b) => b[0] - a[0]).slice(0, Math.max(1, Math.round(testScores.length / 10)));

  const full = fitLogistic(X, y);
  return {
    model: {
      keys: MODEL_KEYS, mean, std, w: full.w, b: full.b, threshold: thr,
      metrics: {
        n: sorted.length, train: cut, test: sorted.length - cut, baseRate,
        testAuc: auc(testScores, testY),
        testAccuracy: hits / testY.length,
        testAlwaysDead: testY.filter((v) => !v).length / testY.length,
        topDecileAlive: topDecile.filter((p) => p[1]).length / topDecile.length,
        // Test tokens in five equal groups by score, least liked first: what the model said vs. what happened.
        quintiles: quintiles(testScores, testY),
      },
    },
    stats: baseRates(sorted),
  };
}

export function quintiles(scores, y, k = 5) {
  const rows = scores.map((s, i) => [s, y[i]]).sort((a, b) => a[0] - b[0]);
  return Array.from({ length: k }, (_, q) => {
    const g = rows.slice(Math.floor((q * rows.length) / k), Math.floor(((q + 1) * rows.length) / k));
    return { n: g.length, predicted: g.reduce((t, r) => t + r[0], 0) / g.length, alive: g.filter((r) => r[1]).length / g.length };
  });
}

export function baseRates(rows) {
  const out = { n: rows.length, alive: rows.filter((r) => r.alive).length, features: {} };
  for (const [key, label, edges] of FEATURES) {
    const buckets = Array.from({ length: edges.length + 1 }, () => ({ n: 0, alive: 0 }));
    for (const r of rows) {
      const b = bucketOf(key, r.f[key]);
      if (b === null) continue;
      buckets[b].n++; if (r.alive) buckets[b].alive++;
    }
    out.features[key] = { label, edges, buckets };
  }
  return out;
}
