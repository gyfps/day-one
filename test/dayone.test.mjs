import { test } from 'node:test';
import assert from 'node:assert/strict';
import { features, outcome, predict, bucketOf, vectorise, MODEL_KEYS } from '../lib/dayone.js';
import { train, auc } from '../scripts/train.mjs';

const candles = (closes, vols) => closes.map((c, i) => ({ t: i * 3600, o: i ? closes[i - 1] : 1, h: Math.max(c, i ? closes[i - 1] : 1), l: Math.min(c, i ? closes[i - 1] : 1), c, v: vols[i] }));

test('features read only the first 24 hours', () => {
  const closes = Array.from({ length: 24 }, (_, i) => (i < 3 ? 1 + i : 3 - i * 0.1));
  const vols = Array.from({ length: 24 }, (_, i) => (i < 2 ? 1000 : i < 12 ? 100 : 0));
  const f = features(candles(closes, vols), { twitter: true, telegram: false, website: true }, 1e9);
  assert.equal(f.vol24, 3000);
  assert.equal(f.early, 0.667);
  assert.equal(f.peak, 3);
  assert.equal(f.quiet, 12);
  assert.equal(f.socials, 2);
  assert.equal(f.fade, 0);
  assert.ok(Math.abs(f.mcap - closes[23] * 1e9) / f.mcap < 1e-3);
});

test('outcome: alive needs volume and no 90% crash', () => {
  const c = candles(Array(24).fill(1), Array(24).fill(10));
  assert.equal(outcome({}, c, { close: 0.5, volume: 5000 }).alive, true);
  assert.equal(outcome({}, c, { close: 0.05, volume: 5000 }).alive, false);
  assert.equal(outcome({}, c, { close: 0.5, volume: 200 }).alive, false);
  assert.equal(outcome({}, c, null).alive, false);
});

test('buckets are inclusive on the upper edge', () => {
  assert.equal(bucketOf('early', 0.5), 0);
  assert.equal(bucketOf('early', 0.51), 1);
  assert.equal(bucketOf('early', 0.99), 4);
  assert.equal(bucketOf('early', null), null);
});

test('auc of a perfect ranking is 1 and of a reversed one is 0', () => {
  assert.equal(auc([0.1, 0.2, 0.8, 0.9], [0, 0, 1, 1]), 1);
  assert.equal(auc([0.9, 0.8, 0.2, 0.1], [0, 0, 1, 1]), 0);
});

test('the model learns a planted signal and predicts in [0,1]', () => {
  let s = 7; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const rows = [];
  for (let i = 0; i < 800; i++) {
    const f = { vol24: 10 ** (3 + r() * 3), early: r(), peak: 1 + r() * 5, fromPeak: r(), net: 0.3 + r() * 2, fade: r(), quiet: Math.floor(r() * 10), mcap: 10 ** (5 + r() * 2), socials: Math.floor(r() * 4) };
    const z = -2 + 3 * (f.fromPeak - 0.5) + 0.8 * (f.socials - 1.5);
    rows.push({ f, alive: r() < 1 / (1 + Math.exp(-z)), createdAt: new Date(1.7e12 + i * 3.6e6).toISOString() });
  }
  const { model, stats } = train(rows, vectorise);
  assert.equal(model.w.length, MODEL_KEYS.length);
  assert.ok(model.metrics.testAuc > 0.75, `auc ${model.metrics.testAuc}`);
  const p = predict(rows[0].f, model);
  assert.ok(p > 0 && p < 1);
  assert.equal(stats.n, 800);
});
