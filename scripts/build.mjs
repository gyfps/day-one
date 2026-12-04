#!/usr/bin/env node
// Builds data/cohort.json, data/model.json and data/stats.json.
//
//   COINGECKO_API_KEY=CG-... node scripts/build.mjs
//
// Optional: COINGECKO_PLAN=pro|demo (default pro; the hackathon Analyst key is a
// Pro key), FROM_DAYS / TO_DAYS (pool age window, default 35–95), PAGES (20
// pools per page per day, default 2), RPM (default 400).
//
// The run is incremental: tokens already in data/cohort.json are kept and only
// new graduations are fetched, so the daily GitHub Action stays cheap.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { makeCg, samplePools, dayOneCandles, dayThirty, tokenInfo, tokensMulti } from './cohort.mjs';
import { features, outcome, vectorise, round } from '../lib/dayone.js';
import { train } from './train.mjs';

const env = process.env;
const key = env.COINGECKO_API_KEY;
if (!key) { console.error('Set COINGECKO_API_KEY (see .env.example).'); process.exit(1); }

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const cg = makeCg({ key, plan: env.COINGECKO_PLAN || 'pro', rpm: Number(env.RPM || 400), log });
const FROM = Number(env.FROM_DAYS || 35), TO = Number(env.TO_DAYS || 95), PAGES = Number(env.PAGES || 4);

await mkdir(new URL('../data/', import.meta.url), { recursive: true });
const path = (f) => new URL(`../data/${f}`, import.meta.url);
let cohort = [];
try { cohort = JSON.parse(await readFile(path('cohort.json'), 'utf8')).tokens; } catch { /* first run */ }
// PumpSwap also lists pools for tokens that never came from pump.fun; pump.fun mints end in "pump".
const isPumpFun = (mint) => mint.endsWith('pump');
cohort = cohort.filter((t) => isPumpFun(t.mint));
const known = new Set(cohort.map((t) => t.pool));
log(`cohort on disk: ${cohort.length}`);

const sampled = await samplePools(cg, { fromDays: FROM, toDays: TO, pages: PAGES, log });
const fresh = sampled.filter((p) => !known.has(p.pool) && isPumpFun(p.mint));
log(`sampled ${sampled.length}, new ${fresh.length}`);

const multi = await tokensMulti(cg, fresh.map((p) => p.mint));
let done = 0, skipped = 0;
for (const p of fresh) {
  try {
    const candles = await dayOneCandles(cg, p.pool, p.createdAt);
    if (!candles) { skipped++; continue; }
    const [d30, info] = await Promise.all([dayThirty(cg, p.pool, p.createdAt), tokenInfo(cg, p.mint)]);
    const f = features(candles, info, multi.get(p.mint)?.supply);
    const o = outcome(f, candles, d30);
    cohort.push({
      pool: p.pool, mint: p.mint, name: p.name, symbol: p.symbol, image: p.image && p.image !== 'missing.png' ? p.image : null,
      createdAt: p.createdAt, f, alive: o.alive, mult: o.mult, vol30: o.vol30 ?? null, why: o.why,
      auth: info ? [info.mintAuthority ? 1 : 0, info.freezeAuthority ? 1 : 0] : null,
      // 24 hourly [close, volume] pairs, enough to redraw the day-one chart.
      c: candles.map((k) => [round(k.c, 4), round(k.v, 3)]), o: round(candles[0].o, 4),
    });
  } catch (e) { log(`skip ${p.symbol}: ${e.message}`); skipped++; }
  if (++done % 50 === 0) log(`${done}/${fresh.length} processed, ${cg.calls()} API calls`);
}
log(`processed ${done}, skipped ${skipped}, cohort now ${cohort.length}`);

cohort.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
const usable = cohort.filter((t) => t.f.vol24 > 0);
const { model, stats } = train(usable.map((t) => ({ f: t.f, alive: t.alive, createdAt: t.createdAt })), vectorise);
const meta = { builtAt: new Date().toISOString(), window: [FROM, TO], source: 'CoinGecko API (onchain)', apiCalls: cg.calls() };

await writeFile(path('cohort.json'), JSON.stringify({ meta, tokens: cohort }));
await writeFile(path('model.json'), JSON.stringify({ meta, ...model }, null, 1));
await writeFile(path('stats.json'), JSON.stringify({ meta, ...stats }, null, 1));
log('model', JSON.stringify(model.metrics));
